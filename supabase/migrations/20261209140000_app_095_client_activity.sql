alter table public.crm_clients
  add column address text check(length(address)<=2000),
  add column industry text check(industry in ('Café/Restaurant','Clinic/Healthcare','Retail','Office/Workplace','Hospitality','Residential','Other')),
  add column relationship_lead_id uuid references public.profiles(id) on delete set null,
  add column client_since date;
alter table public.crm_contacts add column last_active_at timestamptz,
  add column invite_status text not null default 'not_invited' check(invite_status in ('not_invited','invited','joined'));
-- Stakeholders can read other people on shared projects. Keep CRM timestamps in a private relation.
create table public.crm_stakeholder_activity (
  stakeholder_id uuid primary key references public.stakeholders(id) on delete cascade,
  last_active_at timestamptz not null
);
alter table public.crm_stakeholder_activity enable row level security;
revoke all on public.crm_stakeholder_activity from public,anon,authenticated;

create table public.crm_client_notes (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.crm_clients(id) on delete cascade,
  author_id uuid references public.profiles(id) on delete set null,
  body text not null check(length(btrim(body)) > 0 and (legacy or length(body)<=5000)),
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  is_pinned boolean not null default false,
  legacy boolean not null default false
);
create unique index crm_client_notes_one_pin on public.crm_client_notes(client_id) where is_pinned;
create index crm_client_notes_timeline on public.crm_client_notes(client_id,created_at desc,id);
insert into public.crm_client_notes(client_id,author_id,body,created_at,legacy)
  select id,created_by,notes,updated_at,length(notes)>5000 from public.crm_clients where nullif(btrim(notes),'') is not null;
comment on column public.crm_clients.notes is 'Deprecated legacy source. Client notes are managed in crm_client_notes.';

create table public.crm_client_events (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.crm_clients(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  event_type text not null,
  label text not null,
  project_id uuid references public.projects(id) on delete set null,
  object_path text,
  created_at timestamptz not null default clock_timestamp()
);
create index crm_client_events_timeline on public.crm_client_events(client_id,created_at desc,id);
alter table public.crm_client_notes enable row level security;
alter table public.crm_client_events enable row level security;
revoke all on public.crm_client_notes,public.crm_client_events from public,anon,authenticated;

create function public.crm_client_profile(p_client uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'clientSince',coalesce(c.client_since,least(c.created_at,
      (select min(p.created_at) from public.projects p where p.client_id=c.id),
      (select min(e.created_at) from public.crm_enquiries e where e.client_id=c.id))::date),
    'leadName',member.display_name,
    'members',coalesce((select jsonb_agg(jsonb_build_object('id',pr.id,'name',coalesce(nullif(pr.display_name,''),pr.email::text)) order by pr.display_name,pr.id)
      from public.organization_members m join public.profiles pr on pr.id=m.user_id where m.organization_id=c.organization_id and m.status='active'),'[]'::jsonb)
  ) from public.crm_clients c
    left join public.organization_members m on m.organization_id=c.organization_id and m.user_id=c.relationship_lead_id and m.status='active'
    left join public.profiles member on member.id=m.user_id
  where c.id=p_client and public.crm_org_access(c.organization_id)
$$;

create function public.crm_update_client_profile(p_client uuid,p_expected timestamptz,p_data jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  client public.crm_clients;
  name_value text:=nullif(btrim(p_data->>'name'),'');
  website_value text:=nullif(btrim(p_data->>'website'),'');
  lead_id uuid:=nullif(p_data->>'relationship_lead_id','')::uuid;
  kind_value text:=p_data->>'kind';
begin
  select * into client from public.crm_clients where id=p_client for update;
  if not found or public.crm_org_access(client.organization_id) is not true then raise exception 'CRM access required' using errcode='42501'; end if;
  if client.updated_at is distinct from p_expected then raise exception 'This client changed. Reload and try again.' using errcode='PT409'; end if;
  if name_value is null or length(name_value)>160 or kind_value is null or kind_value not in ('company','individual')
     or (website_value is not null and (length(website_value)>300 or website_value !~* '^https?://[^[:space:]]+$')) then
    raise exception 'Enter a valid client name, type and website.' using errcode='22023';
  end if;
  if lead_id is not null and not exists(select 1 from public.organization_members m
    where m.organization_id=client.organization_id and m.user_id=lead_id and m.status='active') then
    raise exception 'Choose an active studio member as relationship lead.' using errcode='22023';
  end if;
  update public.crm_clients set name=name_value,kind=kind_value,website=website_value,address=nullif(btrim(p_data->>'address'),''),
    industry=nullif(p_data->>'industry',''),relationship_lead_id=lead_id,client_since=nullif(p_data->>'client_since','')::date,
    updated_at=clock_timestamp() where id=p_client;
  return p_client;
end $$;

create function public.crm_change_client_note(p_client uuid,p_note uuid,p_action text,p_body text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  org uuid;
  note public.crm_client_notes;
  result uuid:=p_note;
  body_value text:=nullif(btrim(p_body),'');
  actor uuid:=auth.uid();
begin
  select organization_id into org from public.crm_clients where id=p_client for update;
  if public.crm_org_access(org) is not true then raise exception 'CRM access required' using errcode='42501'; end if;
  if p_action='add' then
    if body_value is null or length(body_value)>5000 then raise exception 'Enter a note of up to 5,000 characters.' using errcode='22023'; end if;
    insert into public.crm_client_notes(client_id,author_id,body) values(p_client,actor,body_value) returning id into result;
    return result;
  end if;
  select * into note from public.crm_client_notes where id=p_note and client_id=p_client for update;
  if not found then raise exception 'Note unavailable' using errcode='42501'; end if;
  if p_action='edit' then
    if note.author_id is distinct from actor then raise exception 'Only the author can edit a note.' using errcode='42501'; end if;
    if body_value is null or length(body_value)>5000 then raise exception 'Enter a note of up to 5,000 characters.' using errcode='22023'; end if;
    update public.crm_client_notes set body=body_value,edited_at=clock_timestamp(),legacy=false where id=p_note;
  elsif p_action='delete' then
    if note.author_id is distinct from actor and not public.lign_is_org_admin(org) then
      raise exception 'Only the author or studio leadership can delete a note.' using errcode='42501';
    end if;
    delete from public.crm_client_notes where id=p_note;
  elsif p_action='pin' then
    if note.author_id is distinct from actor and not public.lign_is_org_admin(org) then
      raise exception 'Only the author or studio leadership can pin a note.' using errcode='42501';
    end if;
    update public.crm_client_notes set is_pinned=false where client_id=p_client and is_pinned;
    if not note.is_pinned then update public.crm_client_notes set is_pinned=true where id=p_note; end if;
  else raise exception 'Invalid note action.' using errcode='22023';
  end if;
  return result;
end $$;

create function public.crm_record_contact_link()
returns trigger language plpgsql security definer set search_path='' as $$
declare target uuid:=case when tg_op='DELETE' then old.client_id else new.client_id end;
  contact uuid:=case when tg_op='DELETE' then old.contact_id else new.contact_id end;
begin
  insert into public.crm_client_events(client_id,actor_id,event_type,label)
    select c.id,auth.uid(),case when tg_op='DELETE' then 'contact.removed' else 'contact.added' end,t.name
    from public.crm_clients c join public.crm_contacts t on t.id=contact where c.id=target;
  return null;
end $$;
create trigger crm_record_contact_link after insert or delete on public.crm_client_contacts
  for each row execute function public.crm_record_contact_link();

create function public.crm_record_contact_access()
returns trigger language plpgsql security definer set search_path='' as $$
declare event text;
begin
  if new.stakeholder_id is null then return null; end if;
  if new.status='active' and (tg_op='INSERT' or old.status is distinct from 'active') then event:='access.given';
  elsif tg_op='UPDATE' and old.status='active' and new.status<>'active' then event:='access.removed';
  elsif tg_op='UPDATE' and new.status='active' and old.role is distinct from new.role then event:='access.changed';
  else return null; end if;
  insert into public.crm_client_events(client_id,actor_id,event_type,label,project_id,object_path)
    select p.client_id,auth.uid(),event,coalesce(nullif(s.display_name,''),s.email::text),p.id,
      '/workspace/'||p.workspace_id||'/project/'||p.id||'/people'
    from public.projects p join public.stakeholders s on s.id=new.stakeholder_id
    join public.crm_client_contacts l on l.client_id=p.client_id and l.contact_id=s.crm_contact_id
    where p.id=new.project_id;
  return null;
end $$;
-- CRM contact linking runs earlier in the same trigger phase.
create trigger zz_crm_record_contact_access after insert or update of status,role on public.project_participants
  for each row execute function public.crm_record_contact_access();

create function public.crm_touch_contact(p_project uuid default null)
returns void language plpgsql security definer set search_path='' as $$
declare stamp timestamptz:=clock_timestamp(); actor uuid:=auth.uid();
begin
  if actor is null then return; end if;
  with touched as (
    insert into public.crm_stakeholder_activity(stakeholder_id,last_active_at)
    select s.id,stamp from public.stakeholders s
    where s.user_id=actor and s.status='active' and s.crm_contact_id is not null and (
      p_project is null or exists(select 1 from public.project_participants pp
        where pp.project_id=p_project and pp.stakeholder_id=s.id and pp.status='active'
          and public.lign_has_capability(pp.project_id,pp.workspace_id,'project.view'))
      or exists(select 1 from public.final_delivery_guest_recipients g join public.releases r on r.id=g.release_id
        where g.stakeholder_id=s.id and r.project_id=p_project and r.status='released'))
    on conflict(stakeholder_id) do update set last_active_at=excluded.last_active_at
      where public.crm_stakeholder_activity.last_active_at<stamp-interval '10 seconds'
    returning stakeholder_id
  )
  update public.crm_contacts c set last_active_at=stamp
    where (c.last_active_at is null or c.last_active_at<stamp) and c.id in (
      select s.crm_contact_id from touched t join public.stakeholders s on s.id=t.stakeholder_id
    );
end $$;

create function public.crm_touch_on_project_event()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.project_id is not null and auth.uid()=new.actor_profile_id
     and (new.event_type like 'comment.%' or new.event_type like 'annotation.%'
          or new.event_type like 'approval.%' or new.event_type like 'brief.%'
          or new.event_type like 'proposal.%' or new.event_type like 'review.%'
          or (new.event_type='project.updated' and new.payload->>'planning_action' in ('proposal.accepted','proposal.changes_requested'))
          or new.event_type like 'design.discussion_%') then
    perform public.crm_touch_contact(new.project_id);
  end if;
  return null;
end $$;
create trigger crm_touch_on_project_event after insert on public.activity_events for each row execute function public.crm_touch_on_project_event();

create function public.crm_touch_on_comment()
returns trigger language plpgsql security definer set search_path='' as $$
declare project uuid;
begin
  if tg_table_name='project_brief_notes' then
    if auth.uid() is distinct from new.author_id then return null; end if;
    project:=new.project_id;
  else
    if auth.uid() is distinct from new.author_profile_id then return null; end if;
    project:=public.lign_resolve_comment_target_project(new.target_version_id,new.target_review_id,new.target_annotation_id,
      new.target_change_id,new.target_decision_id,new.target_design_asset_id,new.target_approval_request_id);
  end if;
  if project is not null then perform public.crm_touch_contact(project); end if;
  return null;
end $$;
create trigger crm_touch_on_comment after insert on public.comments for each row execute function public.crm_touch_on_comment();
create trigger crm_touch_on_brief_note after insert on public.project_brief_notes for each row execute function public.crm_touch_on_comment();

create function public.crm_contact_invite_status(p_contact uuid)
returns text language sql stable security definer set search_path='' as $$
  with assigned as (
    select s.* from public.stakeholders s where s.crm_contact_id=p_contact and (
      exists(select 1 from public.project_participants where stakeholder_id=s.id and status='active')
      or exists(select 1 from public.final_delivery_guest_recipients where stakeholder_id=s.id)
    )
  )
  select case
    when exists(select 1 from assigned s where s.status='active' and s.user_id is not null) then 'joined'
    when exists(select 1 from assigned s
      join public.invitations i on i.workspace_id=s.workspace_id and i.email=s.email and i.kind='stakeholder'
      where s.status='invited' and i.status='sent' and i.expires_at>now()) then 'invited'
    else 'not_invited' end
$$;

create function public.crm_refresh_contact_invite_status(p_contact uuid)
returns void language sql security definer set search_path='' as $$
  update public.crm_contacts c set invite_status=x.status
  from (select public.crm_contact_invite_status(p_contact) as status) x
  where c.id=p_contact and c.invite_status<>x.status
$$;

create function public.crm_sync_contact_invite_status()
returns trigger language plpgsql security definer set search_path='' as $$
declare contact uuid; stakeholder uuid;
begin
  if tg_table_name='stakeholders' then
    perform public.crm_refresh_contact_invite_status(new.crm_contact_id);
    if tg_op='UPDATE' and old.crm_contact_id is distinct from new.crm_contact_id then
      perform public.crm_refresh_contact_invite_status(old.crm_contact_id);
    end if;
  elsif tg_table_name='invitations' then
    if new.kind='stakeholder' then
      for contact in select s.crm_contact_id from public.stakeholders s where s.workspace_id=new.workspace_id and s.email=new.email loop
        perform public.crm_refresh_contact_invite_status(contact);
      end loop;
    end if;
  else
    stakeholder:=case when tg_op='DELETE' then old.stakeholder_id else new.stakeholder_id end;
    select crm_contact_id into contact from public.stakeholders where id=stakeholder;
    perform public.crm_refresh_contact_invite_status(contact);
  end if;
  return null;
end $$;

create trigger zz_crm_invite_status_participant after insert or update of status or delete on public.project_participants
  for each row execute function public.crm_sync_contact_invite_status();
create trigger crm_invite_status_stakeholder after insert or update of status,user_id,crm_contact_id on public.stakeholders
  for each row execute function public.crm_sync_contact_invite_status();
create trigger crm_invite_status_invitation after insert or update of status,expires_at on public.invitations
  for each row execute function public.crm_sync_contact_invite_status();

create function public.crm_record_delivery_contact()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  target_project record;
  person public.stakeholders;
  contact uuid;
begin
  select p.id,p.client_id,p.workspace_id,w.organization_id into target_project
    from public.releases r join public.projects p on p.id=r.project_id join public.workspaces w on w.id=p.workspace_id
    where r.id=case when tg_op='DELETE' then old.release_id else new.release_id end;
  if target_project.client_id is null then return null; end if;
  select * into person from public.stakeholders where id=case when tg_op='DELETE' then old.stakeholder_id else new.stakeholder_id end;
  if person.id is null then return null; end if;
  if tg_op='INSERT' then
    contact:=public.crm_upsert_contact(target_project.organization_id,person.display_name,person.email::text,null);
    perform public.crm_attach_contact(target_project.client_id,contact);
    update public.stakeholders set crm_contact_id=contact where id=person.id and crm_contact_id is distinct from contact;
  else contact:=person.crm_contact_id; end if;
  perform public.crm_refresh_contact_invite_status(contact);
  insert into public.crm_client_events(client_id,actor_id,event_type,label,project_id,object_path)
    values(target_project.client_id,auth.uid(),case when tg_op='INSERT' then 'access.given' else 'access.removed' end,
      coalesce(nullif(person.display_name,''),person.email::text),target_project.id,
      '/workspace/'||target_project.workspace_id||'/project/'||target_project.id||'/delivery');
  return null;
end $$;
create trigger crm_record_delivery_contact after insert or delete on public.final_delivery_guest_recipients
  for each row execute function public.crm_record_delivery_contact();

update public.crm_contacts c set invite_status=public.crm_contact_invite_status(c.id);

revoke all on function public.crm_client_profile(uuid),public.crm_update_client_profile(uuid,timestamptz,jsonb),
  public.crm_change_client_note(uuid,uuid,text,text),public.crm_touch_contact(uuid),public.crm_contact_invite_status(uuid),
  public.crm_record_contact_link(),public.crm_record_contact_access(),public.crm_touch_on_project_event(),
  public.crm_refresh_contact_invite_status(uuid),public.crm_sync_contact_invite_status(),public.crm_record_delivery_contact(),
  public.crm_touch_on_comment() from public,anon,authenticated;
grant execute on function public.crm_client_profile(uuid),public.crm_update_client_profile(uuid,timestamptz,jsonb),
  public.crm_change_client_note(uuid,uuid,text,text),public.crm_touch_contact(uuid) to authenticated;
