-- Carry workspace selections on studio invitations without sending a second invitation.
alter table public.organization_invitations add column workspace_ids uuid[] not null default '{}';

create function public.create_workspace_with_invite_selection(
  p_organization_id uuid, p_name text, p_lead_user_id uuid,
  p_member_user_ids uuid[], p_invitation_ids uuid[]
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  invitation_id uuid;
  invitation public.organization_invitations%rowtype;
  members uuid[] := coalesce(p_member_user_ids, '{}');
  workspace uuid;
  invitee uuid;
begin
  if not public.lign_is_org_admin(p_organization_id) then
    raise exception 'Studio ownership or administration required' using errcode = '42501';
  end if;
  if p_name is null or length(btrim(p_name)) not between 1 and 40 then
    raise exception 'Workspace name must contain 1 to 40 characters.' using errcode = '22023';
  end if;

  -- The acceptance flow takes this same studio lock.
  perform 1 from public.organizations where id = p_organization_id for update;
  if exists (select 1 from public.workspaces w where w.organization_id = p_organization_id
    and w.status = 'active' and w.archived_at is null and lower(btrim(w.name)) = lower(btrim(p_name))) then
    raise exception 'A workspace called % already exists', btrim(p_name) using errcode = '23505';
  end if;

  for invitation_id in select distinct id from unnest(p_invitation_ids) i(id) order by id loop
    select * into invitation from public.organization_invitations i
      where i.id = invitation_id and i.organization_id = p_organization_id for update;
    if not found or (invitation.status <> 'accepted' and
      (invitation.status <> 'sent' or invitation.expires_at <= now())) then
      raise exception 'A selected invitation is no longer available. Clear it from the team and try again.' using errcode = '22023';
    end if;
    if invitation.status = 'accepted' then
      select m.user_id into invitee
        from public.organization_members m join auth.users u on u.id = m.user_id
        where m.organization_id = p_organization_id and m.status = 'active'
          and lower(u.email) = lower(invitation.email::text);
      if invitee is null then
        raise exception 'A selected invitee is no longer on the studio team. Clear them from the team and try again.' using errcode = '22023';
      end if;
      if not invitee = any(members) then members := array_append(members, invitee); end if;
    end if;
  end loop;

  workspace := public.create_workspace_team(p_organization_id, p_name, p_lead_user_id, members);
  update public.organization_invitations i
    set workspace_ids = array_append(i.workspace_ids, workspace)
    where i.organization_id = p_organization_id and i.id = any(p_invitation_ids) and i.status = 'sent';
  return workspace;
end;
$$;

create function public.activate_workspace_invite_selection()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  with activated as (
    insert into public.workspace_members (workspace_id, user_id, role, status, invited_at, activated_at)
    select w.id, auth.uid(), 'member', 'active', new.created_at, now()
      from public.workspaces w
      join public.organization_members m on m.organization_id = w.organization_id
        and m.user_id = auth.uid() and m.status = 'active'
      join auth.users u on u.id = m.user_id and lower(u.email) = lower(new.email::text)
      where w.id = any(new.workspace_ids) and w.organization_id = new.organization_id
        and w.status = 'active' and w.archived_at is null
    on conflict (workspace_id, user_id) do nothing
    returning id, workspace_id, user_id
  )
  insert into public.activity_events (
    workspace_id, event_type, actor_profile_id, actor_kind, subject_kind, subject_id, subject_label, payload
  )
  select workspace_id, 'workspace.member.activated', user_id, 'user', 'workspace_member', id, new.email::text,
    jsonb_build_object('role', 'member', 'organization_invitation_id', new.id)
  from activated;
  return new;
end;
$$;
create trigger activate_workspace_invite_selection
after update of status on public.organization_invitations
for each row when (old.status = 'sent' and new.status = 'accepted' and cardinality(new.workspace_ids) > 0)
execute function public.activate_workspace_invite_selection();

revoke all on function public.create_workspace_with_invite_selection(uuid,text,uuid,uuid[],uuid[]),
  public.activate_workspace_invite_selection() from public, anon, authenticated;
grant execute on function public.create_workspace_with_invite_selection(uuid,text,uuid,uuid[],uuid[]) to authenticated, service_role;
notify pgrst, 'reload schema';
