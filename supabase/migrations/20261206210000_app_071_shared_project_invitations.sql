-- Delivery recipients use workspace-scoped identities without a project participant role.
create table public.final_delivery_guest_recipients (
  release_id uuid not null references public.releases(id) on delete cascade,
  stakeholder_id uuid not null references public.stakeholders(id) on delete cascade,
  primary key (release_id, stakeholder_id)
);
create index final_delivery_guest_stakeholder_idx on public.final_delivery_guest_recipients(stakeholder_id);
alter table public.final_delivery_guest_recipients enable row level security;
revoke all on public.final_delivery_guest_recipients from public, anon, authenticated;

create function public.clear_revoked_delivery_guest_recipients()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.final_delivery_guest_recipients where stakeholder_id = new.id;
  return new;
end;
$$;

create trigger clear_revoked_delivery_guest_recipients
after update of status on public.stakeholders for each row
when (new.status = 'revoked' and old.status is distinct from new.status)
execute function public.clear_revoked_delivery_guest_recipients();

revoke all on function public.clear_revoked_delivery_guest_recipients() from public, anon, authenticated;

create function public.invite_external_project_identity(
 p_workspace_id uuid,p_email text,p_project_id uuid,p_role text default 'reviewer',
 p_display_name text default null,p_expires_in_days integer default 14
)
returns table(out_invitation_id uuid,out_stakeholder_id uuid,out_token text,out_expires_at timestamptz)
language plpgsql security definer set search_path=''
as $$
declare
 caller uuid:=auth.uid(); email_text text:=lower(trim(coalesce(p_email,'')));
 sh public.stakeholders%rowtype; invitation public.invitations%rowtype;
 workspace_admin boolean; existing_role text; token text; expiry timestamptz;
begin
 if caller is null then raise exception 'Authentication required' using errcode='42501';end if;
 if p_workspace_id is null or p_project_id is null then raise exception 'Workspace and project are required' using errcode='22004';end if;
 if p_role is null or p_role not in ('lead','contributor','reviewer','approver','observer','delivery') then raise exception 'Invalid project role' using errcode='23514';end if;
 workspace_admin:=public.lign_is_workspace_admin(p_workspace_id);
 if not workspace_admin then
  if not public.lign_has_capability(p_project_id,p_workspace_id,'project.manage_access') then raise exception 'Only workspace leadership or this project lead can invite external participants' using errcode='42501';end if;
  if p_role not in ('reviewer','approver','delivery') then raise exception 'Project leads can invite external reviewers and approvers or share an issued package' using errcode='42501';end if;
 end if;
 if not exists(select 1 from public.projects p where p.id=p_project_id and p.workspace_id=p_workspace_id) then raise exception 'Project is not in this workspace' using errcode='23503';end if;
 if length(email_text)>254 or email_text !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then raise exception 'Enter a valid email address' using errcode='22023';end if;
 -- Shared with claim_stakeholder_invitation. Serialises creation/reuse/acceptance per identity.
 perform pg_advisory_xact_lock(hashtextextended('lign:stakeholder:'||p_workspace_id||':'||email_text,39));
 select * into sh from public.stakeholders s where s.workspace_id=p_workspace_id and lower(s.email::text)=email_text for update;
 if sh.id is null then
  insert into public.stakeholders(workspace_id,email,display_name,status)
  values(p_workspace_id,email_text::extensions.citext,nullif(trim(coalesce(p_display_name,'')),''),'invited') returning * into sh;
 else
  if not workspace_admin and sh.status='revoked' then raise exception 'Ask workspace leadership to restore this external participant' using errcode='42501';end if;
  if workspace_admin then
   update public.stakeholders s set status=case when s.status='revoked' then 'invited' else s.status end,
    revoked_at=case when s.status='revoked' then null else s.revoked_at end,
    display_name=coalesce(nullif(trim(coalesce(p_display_name,'')),''),s.display_name)
   where s.id=sh.id returning * into sh;
  end if;
 end if;
 if p_role <> 'delivery' then
  select pp.role into existing_role from public.project_participants pp where pp.project_id=p_project_id and pp.stakeholder_id=sh.id and pp.status='active' for update;
  if existing_role is not null and existing_role<>p_role then raise exception 'This person already has a different project role. Update it through Project people.' using errcode='23514';end if;
  if existing_role is null then perform public.add_project_participant(p_project_id,null,sh.id,p_role);end if;
 end if;
 update public.invitations i set status='expired' where i.workspace_id=p_workspace_id and lower(i.email::text)=email_text and i.kind='stakeholder' and i.status='sent' and i.expires_at<=now();
 if sh.status='active' and sh.user_id is not null then
  return query select null::uuid,sh.id,null::text,null::timestamptz;
  return;
 end if;
 select * into invitation from public.invitations i where i.workspace_id=p_workspace_id and lower(i.email::text)=email_text and i.kind='stakeholder' and i.status='sent' and i.expires_at>now() for update;
 if invitation.id is not null then
  -- Plaintext tokens are deliberately unrecoverable. Do not rotate an earlier link.
  return query select invitation.id,sh.id,null::text,invitation.expires_at;
  return;
 end if;
 token:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
 expiry:=now()+make_interval(days=>greatest(1,coalesce(p_expires_in_days,14)));
 insert into public.invitations(workspace_id,email,kind,role,invited_by_profile_id,status,token_hash,expires_at)
 values(p_workspace_id,email_text::extensions.citext,'stakeholder',p_role,caller,'sent',encode(extensions.digest(token::bytea,'sha256'),'hex'),expiry) returning * into invitation;
 insert into public.activity_events(workspace_id,project_id,occurred_at,event_type,actor_profile_id,actor_kind,subject_kind,subject_id,subject_label,subject_snapshot,payload)
 values(p_workspace_id,p_project_id,now(),'stakeholder.invited',caller,'user','stakeholder',sh.id,email_text,
  jsonb_build_object('email',email_text,'project_id',p_project_id,'role',p_role,'invitation_id',invitation.id),'{}'::jsonb);
 return query select invitation.id,sh.id,token,expiry;
end; $$;

revoke all on function public.invite_external_project_identity(uuid,text,uuid,text,text,integer) from public, anon, authenticated;

create or replace function public.invite_stakeholder(
 p_workspace_id uuid,p_email text,p_project_id uuid,p_role text default 'reviewer',
 p_display_name text default null,p_expires_in_days integer default 14
)
returns table(out_invitation_id uuid,out_stakeholder_id uuid,out_token text,out_expires_at timestamptz)
language plpgsql security definer set search_path=''
as $$
begin
  if p_role = 'delivery' then
    raise exception 'Invite delivery recipients from an issued package.' using errcode = '23514';
  end if;
  return query select * from public.invite_external_project_identity(
    p_workspace_id,p_email,p_project_id,p_role,p_display_name,p_expires_in_days
  );
end;
$$;

create function public.invite_final_delivery_recipient(p_release_id uuid, p_email text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  package public.releases;
  invitation record;
begin
  if not public.can_manage_final_delivery_recipients(p_release_id) then
    raise exception 'Project leadership can share issued final packages.' using errcode = '42501';
  end if;
  select * into package from public.releases where id = p_release_id for update;
  if not public.can_manage_final_delivery_recipients(p_release_id) then
    raise exception 'Project leadership can share issued final packages.' using errcode = '42501';
  end if;
  select * into invitation from public.invite_external_project_identity(
    package.workspace_id, p_email, package.project_id, 'delivery', null, 14
  );
  insert into public.final_delivery_guest_recipients(release_id, stakeholder_id)
  values (p_release_id, invitation.out_stakeholder_id) on conflict do nothing;
  if invitation.out_token is not null then
    perform public.queue_invitation_email(invitation.out_token);
  end if;
  return jsonb_build_object('token', invitation.out_token, 'pending', invitation.out_invitation_id is not null);
end;
$$;

create function public.revoke_final_delivery_recipient(p_release_id uuid, p_stakeholder_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.can_manage_final_delivery_recipients(p_release_id) then
    raise exception 'Project leadership can manage issued package access.' using errcode = '42501';
  end if;
  perform 1 from public.releases where id = p_release_id for update;
  if not public.can_manage_final_delivery_recipients(p_release_id) then
    raise exception 'Project leadership can manage issued package access.' using errcode = '42501';
  end if;
  delete from public.final_delivery_guest_recipients
  where release_id = p_release_id and stakeholder_id = p_stakeholder_id;
end;
$$;

create or replace function public.can_read_shared_final_delivery(p_release_id uuid, p_project_id uuid, p_workspace_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and (
    (public.lign_has_capability(p_project_id, p_workspace_id, 'release.view') and exists (
      select 1 from public.final_delivery_recipients recipient where recipient.release_id = p_release_id
        and public.lign_design_participant_user(recipient.participant_id, p_project_id) = auth.uid()
    ))
    or exists (
      select 1 from public.final_delivery_guest_recipients recipient
      join public.stakeholders s on s.id = recipient.stakeholder_id
      join public.projects p on p.id = p_project_id and p.workspace_id = s.workspace_id
      join public.workspaces w on w.id = s.workspace_id and w.status = 'active'
      where recipient.release_id = p_release_id and s.workspace_id = p_workspace_id
        and p.archived_at is null and p.status <> 'archived'
        and s.status = 'active' and s.user_id = auth.uid()
    )
  );
$$;

revoke all on function public.invite_final_delivery_recipient(uuid, text),
  public.revoke_final_delivery_recipient(uuid, uuid) from public, anon, authenticated;
grant execute on function public.invite_final_delivery_recipient(uuid, text),
  public.revoke_final_delivery_recipient(uuid, uuid) to authenticated;

create or replace function public.get_final_delivery_recipients(p_release_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  project uuid;
begin
  if not public.can_manage_final_delivery_recipients(p_release_id) then
    raise exception 'Project leadership can share issued final packages.' using errcode = '42501';
  end if;
  select project_id into project from public.releases where id = p_release_id;
  return jsonb_build_object(
    'selected', array(select participant_id from public.final_delivery_recipients
      where release_id = p_release_id order by participant_id),
    'deliveryPeople', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'name', coalesce(s.display_name, s.email::text), 'pending', s.status <> 'active' or s.user_id is null
      ) order by coalesce(s.display_name, s.email::text), s.id)
      from public.final_delivery_guest_recipients recipient
      join public.stakeholders s on s.id = recipient.stakeholder_id
      where recipient.release_id = p_release_id
    ), '[]'::jsonb),
    'people', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pp.id, 'name', coalesce(profile.display_name, sh.display_name, sh.email::text, profile.email::text),
        'role', pp.role
      ) order by coalesce(profile.display_name, sh.display_name, sh.email::text, profile.email::text), pp.id)
      from public.project_participants pp
      left join public.stakeholders sh on sh.id = pp.stakeholder_id
      join public.profiles profile on profile.id = public.lign_design_participant_user(pp.id, project)
      where pp.project_id = project
    ), '[]'::jsonb)
  );
end;
$$;

-- Invite mail context is accessible only to the server-side email worker.
create function public.get_project_invitation_context(p_invitation_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('studio', coalesce(o.name, w.name), 'projects', coalesce((
    select jsonb_agg(jsonb_build_object('id', assignment.id, 'name', assignment.name, 'role', assignment.role)
      order by lower(assignment.name), assignment.id, assignment.role)
    from (
      select p.id, p.name, pp.role
      from public.stakeholders s
      join public.project_participants pp on pp.stakeholder_id = s.id and pp.status = 'active'
      join public.projects p on p.id = pp.project_id and p.workspace_id = w.id
      where s.workspace_id = w.id and lower(s.email::text) = lower(i.email::text)
        and s.status in ('active', 'invited') and p.archived_at is null and p.status <> 'archived'
      union
      select p.id, p.name, 'delivery'
      from public.stakeholders s
      join public.final_delivery_guest_recipients g on g.stakeholder_id = s.id
      join public.releases r on r.id = g.release_id and r.workspace_id = w.id
      join public.projects p on p.id = r.project_id
      where s.workspace_id = w.id and lower(s.email::text) = lower(i.email::text)
        and s.status in ('active', 'invited') and r.status = 'released' and r.release_type = 'final'
        and p.archived_at is null and p.status <> 'archived'
    ) assignment
  ), '[]'::jsonb))
  from public.invitations i
  join public.workspaces w on w.id = i.workspace_id
  left join public.organizations o on o.id = w.organization_id
  where i.id = p_invitation_id and i.kind = 'stakeholder'
    and i.status = 'sent' and i.expires_at > now();
$$;

-- Enumerate the caller's invitations without granting studio membership.
create function public.list_my_shared_projects(p_include_actions boolean default true)
returns table(
  project_id uuid, project_name text, workspace_id uuid, workspace_name text,
  organization_id uuid, organization_name text, project_role text,
  pending_review bigint, pending_approval bigint, issued_packages bigint
)
language sql stable security definer set search_path = ''
as $$
  with my_identities as materialized (
    select id, workspace_id from public.stakeholders where user_id = auth.uid() and status = 'active'
  ), grants as (
    select pp.project_id, s.id as stakeholder_id, pp.role
    from my_identities s
    join public.project_participants pp on pp.stakeholder_id = s.id and pp.status = 'active'
    where public.lign_has_capability(pp.project_id, s.workspace_id, 'project.view')
    union
    select r.project_id, s.id, 'delivery'
    from my_identities s
    join public.final_delivery_guest_recipients g on g.stakeholder_id = s.id
    join public.releases r on r.id = g.release_id and r.workspace_id = s.workspace_id
    where r.status = 'released' and r.release_type = 'final'
  ), chosen as (
    select distinct on (project_id) project_id, stakeholder_id, role
    from grants
    order by project_id, (role = 'delivery'), stakeholder_id
  )
  select p.id, p.name, w.id, w.name, o.id, coalesce(o.name, w.name), a.role,
    (select count(*) from jsonb_array_elements(actions.items) action
      where action->>'kind' = 'review' and action->'canAct' = 'true'::jsonb),
    (select count(*) from jsonb_array_elements(actions.items) action
      where action->>'kind' in ('brief', 'proposal', 'approval')
        and action->>'audience' = 'client' and action->'canAct' = 'true'::jsonb),
    case when p_include_actions then (select count(*) from public.releases r where r.project_id = p.id
      and r.status = 'released' and r.release_type = 'final' and public.can_read_shared_final_delivery(r.id, p.id, w.id))
      else 0 end
  from chosen a
  join public.projects p on p.id = a.project_id
  join public.workspaces w on w.id = p.workspace_id and w.status = 'active'
  left join public.organizations o on o.id = w.organization_id
  cross join lateral (select case when p_include_actions and a.role in ('reviewer', 'approver')
    then public.get_project_overview(p.id)->'actions' else '[]'::jsonb end as items) actions
  where p.archived_at is null and p.status <> 'archived'
  order by lower(coalesce(o.name, w.name)), lower(p.name), p.id;
$$;

-- This schedule can process invitations without releasing older access-request receipts.
create function public.claim_invitation_email_batch()
returns setof public.email_outbox
language plpgsql security definer set search_path = ''
as $$
begin
  update public.email_outbox
    set status = 'failed', locked_until = null, lock_token = null, last_error = 'Delivery attempts exhausted'
    where template in ('org_invitation', 'workspace_member_invitation', 'stakeholder_invitation')
      and status = 'queued' and attempts >= 5 and (locked_until is null or locked_until < now());
  return query
  with jobs as (
    select id from public.email_outbox
    where template in ('org_invitation', 'workspace_member_invitation', 'stakeholder_invitation')
      and status = 'queued' and attempts < 5 and (locked_until is null or locked_until < now())
    order by created_at, id limit 10 for update skip locked
  )
  update public.email_outbox q
    set locked_until = now() + interval '10 minutes', lock_token = gen_random_uuid(), attempts = q.attempts + 1
    from jobs where q.id = jobs.id returning q.*;
end;
$$;

revoke all on function public.get_project_invitation_context(uuid), public.claim_invitation_email_batch() from public, anon, authenticated;
grant execute on function public.get_project_invitation_context(uuid), public.claim_invitation_email_batch() to service_role;
revoke all on function public.list_my_shared_projects(boolean) from public, anon, authenticated;
grant execute on function public.list_my_shared_projects(boolean) to authenticated;
notify pgrst, 'reload schema';
