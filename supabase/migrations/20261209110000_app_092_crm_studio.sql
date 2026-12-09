-- Studio-scoped CRM. Existing workspace IDs are retained as historical context.
create function public.crm_module_enabled(p_org uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce((o.settings->>'crm_enabled')::boolean,true) from public.organizations o where o.id=p_org
$$;
create function public.crm_org_access(p_org uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(public.crm_module_enabled(p_org) and public.lign_is_org_member(p_org) and
    (public.lign_is_org_admin(p_org) or o.settings->>'crm_access'='all_members'),false)
  from public.organizations o where o.id=p_org
$$;
create function public.crm_get_module(p_org uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('enabled',public.crm_module_enabled(o.id),'access',coalesce(o.settings->>'crm_access','owners_admins'),
    'allowed',public.crm_org_access(o.id),'canManage',public.lign_is_org_admin(o.id))
  from public.organizations o where o.id=p_org and public.lign_is_org_member(o.id)
$$;
create function public.crm_set_module(p_org uuid,p_enabled boolean,p_access text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not public.lign_is_org_admin(p_org) then raise exception 'Studio leadership required' using errcode='42501'; end if;
  if p_enabled is null or p_access is null or p_access not in ('owners_admins','all_members') then
    raise exception 'Choose valid CRM settings.' using errcode='22023';
  end if;
  update public.organizations set settings=settings||jsonb_build_object('crm_enabled',p_enabled,'crm_access',p_access) where id=p_org;
end $$;
revoke all on function public.crm_module_enabled(uuid),public.crm_org_access(uuid),public.crm_get_module(uuid),public.crm_set_module(uuid,boolean,text) from public,anon;
grant execute on function public.crm_org_access(uuid),public.crm_get_module(uuid),public.crm_set_module(uuid,boolean,text) to authenticated;

alter table public.crm_clients add column organization_id uuid references public.organizations(id),
  add column website text, add column created_by uuid references public.profiles(id) on delete set null;
alter table public.crm_enquiries add column organization_id uuid references public.organizations(id),
  add column title text, add column lost_reason text,
  add column estimated_value numeric check(estimated_value>=0), add column currency text check(currency ~ '^[A-Z]{3}$'),
  add column created_by uuid references public.profiles(id) on delete set null,
  add column converted_at timestamptz, add column converted_by uuid references public.profiles(id) on delete set null;
update public.crm_clients c set organization_id=w.organization_id from public.workspaces w where w.id=c.workspace_id;
update public.crm_enquiries e set organization_id=w.organization_id,title=coalesce(e.company,e.name),
  converted_at=case when e.status='converted' then e.updated_at end
  from public.workspaces w where w.id=e.workspace_id;
alter table public.crm_clients alter column organization_id set not null, alter column workspace_id drop not null;
alter table public.crm_enquiries alter column organization_id set not null, alter column workspace_id drop not null,
  alter column title set not null, alter column title set default '',
  drop constraint crm_enquiries_status_check, drop constraint crm_enquiries_check, drop constraint crm_enquiries_project_id_fkey,
  add foreign key (project_id) references public.projects(id) on delete set null;
alter table public.crm_clients drop constraint crm_clients_kind_check;
update public.crm_clients set kind='company' where kind='business';
alter table public.crm_clients add check(kind in ('individual','company'));
alter table public.crm_project_clients drop constraint crm_project_clients_project_id_fkey,
  add foreign key (project_id) references public.projects(id) on delete cascade;
alter table public.projects add column client_id uuid references public.crm_clients(id);
create index projects_client_id_idx on public.projects(client_id) where client_id is not null;
create index crm_clients_org_name_idx on public.crm_clients(organization_id,lower(name));
create index crm_enquiries_org_stage_idx on public.crm_enquiries(organization_id,status);

create table public.crm_contacts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  name text not null check (length(btrim(name)) between 1 and 254),
  email text check (length(email)<=254 and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  phone text check (length(phone)<=40), title text check (length(title)<=120),
  unique(organization_id,email), check (email is null or email=lower(btrim(email)))
);
create table public.crm_client_contacts (
  client_id uuid not null references public.crm_clients(id) on delete cascade,
  contact_id uuid not null references public.crm_contacts(id),
  is_primary boolean not null default false,
  needs_review boolean not null default false,
  primary key(client_id,contact_id)
);
create unique index crm_one_primary on public.crm_client_contacts(client_id) where is_primary;
create index crm_client_contacts_by_contact on public.crm_client_contacts(contact_id);
alter table public.stakeholders add column crm_contact_id uuid references public.crm_contacts(id);
alter table public.crm_contacts enable row level security;
alter table public.crm_client_contacts enable row level security;
create policy crm_contacts_read on public.crm_contacts for select to authenticated using(public.crm_org_access(organization_id));
create policy crm_client_contacts_read on public.crm_client_contacts for select to authenticated
  using(exists(select 1 from public.crm_clients c where c.id=client_id and public.crm_org_access(c.organization_id)));
revoke all on public.crm_contacts,public.crm_client_contacts from anon,authenticated;
grant select on public.crm_contacts,public.crm_client_contacts to authenticated;

create table public.crm_history (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id),
  enquiry_id uuid references public.crm_enquiries(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  event text not null, detail jsonb not null default '{}', created_at timestamptz not null default now()
);
create index crm_history_enquiry on public.crm_history(enquiry_id,created_at);
alter table public.crm_history enable row level security;
create policy crm_history_read on public.crm_history for select to authenticated using(public.crm_org_access(organization_id));
revoke all on public.crm_history from anon,authenticated;
grant select on public.crm_history to authenticated;
insert into public.crm_history(organization_id,enquiry_id,event,detail)
  select organization_id,id,'stage_changed',jsonb_build_object('from',status,'to',case when status='converted' then 'won' else 'contacted' end)
  from public.crm_enquiries where status in ('in_discussion','converted');
update public.crm_enquiries set status=case status when 'converted' then 'won' when 'in_discussion' then 'contacted' else status end,
  source=case lower(source) when 'website form' then 'form' when 'manual' then 'manual' when 'referral' then 'referral' else 'other' end;
alter table public.crm_enquiries add check(status in ('new','contacted','proposal_sent','won','lost'));

create or replace function public.crm_can_access(p_workspace uuid,p_assignee uuid default null)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce((select public.crm_org_access(w.organization_id) from public.workspaces w where w.id=p_workspace),false)
$$;
drop policy crm_client_read on public.crm_clients;
drop policy crm_enquiry_read on public.crm_enquiries;
create policy crm_client_read on public.crm_clients for select to authenticated using(public.crm_org_access(organization_id));
create policy crm_enquiry_read on public.crm_enquiries for select to authenticated using(public.crm_org_access(organization_id));

-- Idempotent contact discovery, shared by conversion, backfill and project invitations.
create function public.crm_upsert_contact(p_org uuid,p_name text,p_email text,p_phone text)
returns uuid language plpgsql security definer set search_path='' as $$
declare contact uuid; email_value text := nullif(lower(btrim(p_email)),'');
begin
  insert into public.crm_contacts(organization_id,name,email,phone)
  values(p_org,left(coalesce(nullif(btrim(p_name),''),email_value,'Unknown contact'),254),email_value,nullif(btrim(p_phone),''))
  on conflict(organization_id,email) do update set phone=coalesce(crm_contacts.phone,excluded.phone)
  returning id into contact;
  return contact;
end $$;
create function public.crm_attach_contact(p_client uuid,p_contact uuid,p_review boolean default false)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.crm_clients c join public.crm_contacts t on t.organization_id=c.organization_id
    where c.id=p_client and t.id=p_contact for update of c;
  if not found then raise exception 'Contact and client must belong to the same studio' using errcode='23514'; end if;
  insert into public.crm_client_contacts(client_id,contact_id,is_primary,needs_review)
  values(p_client,p_contact,not exists(select 1 from public.crm_client_contacts where client_id=p_client),p_review)
  on conflict(client_id,contact_id) do nothing;
end $$;
create function public.crm_find_contact_client(p_org uuid,p_email text)
returns uuid language sql stable security definer set search_path='' as $$
  select l.client_id from public.crm_contacts t join public.crm_client_contacts l on l.contact_id=t.id
    where t.organization_id=p_org and t.email=lower(btrim(p_email))
    order by l.needs_review,l.is_primary desc,l.client_id limit 1
$$;
create function public.crm_legacy_client(p_org uuid,p_workspace uuid,p_company text,p_person text,p_email text,p_phone text)
returns uuid language plpgsql security definer set search_path='' as $$
declare client uuid; contact uuid; existing uuid; company text:=nullif(btrim(p_company),'');
begin
  if nullif(btrim(p_person),'') is null and nullif(btrim(p_email),'') is null and company is null and nullif(btrim(p_phone),'') is null then return null; end if;
  existing := public.crm_find_contact_client(p_org,p_email);
  if company is null then client:=existing;
  else
    select (array_agg(c.id))[1] into client from public.crm_clients c
    where c.organization_id=p_org and c.kind='company' and lower(c.name)=lower(company)
    having count(*)=1;
  end if;
  if client is null then
    insert into public.crm_clients(organization_id,workspace_id,kind,name,contact_name,email,phone)
    values(p_org,p_workspace,case when company is null then 'individual' else 'company' end,
      left(coalesce(company,nullif(btrim(p_person),''),nullif(btrim(p_email),''),p_phone),160),p_person,nullif(lower(btrim(p_email)),''),p_phone)
    returning id into client;
  end if;
  if nullif(btrim(p_email),'') is not null or not exists(select 1 from public.crm_client_contacts where client_id=client) then
    contact:=public.crm_upsert_contact(p_org,coalesce(nullif(btrim(p_person),''),company),p_email,p_phone);
    perform public.crm_attach_contact(client,contact,existing is not null and existing<>client);
  end if;
  return client;
end $$;

create function public.crm_sync_project_client()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.client_id is not null and not exists(select 1 from public.crm_clients c join public.workspaces w on w.organization_id=c.organization_id where w.id=new.workspace_id and c.id=new.client_id)
  then raise exception 'Client must belong to the project studio' using errcode='23514'; end if;
  return new;
end $$;
create trigger crm_validate_project_client before insert or update of client_id,workspace_id on public.projects
  for each row execute function public.crm_sync_project_client();
create function public.crm_copy_project_link()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  update public.projects set client_id=new.client_id where id=new.project_id and client_id is distinct from new.client_id;
  return new;
end $$;
create trigger crm_copy_project_link after insert or update of client_id on public.crm_project_clients
  for each row execute function public.crm_copy_project_link();

do $$
declare client_row record; project_row record; stakeholder_row record; contact uuid; client uuid;
begin
  for client_row in select * from public.crm_clients order by created_at,id loop
    contact:=public.crm_upsert_contact(client_row.organization_id,coalesce(client_row.contact_name,client_row.name),client_row.email,client_row.phone);
    perform public.crm_attach_contact(client_row.id,contact,exists(select 1 from public.crm_client_contacts l where l.contact_id=contact and l.client_id<>client_row.id));
  end loop;
  update public.projects p set client_id=l.client_id from public.crm_project_clients l where p.id=l.project_id;
  for project_row in select p.*,w.organization_id from public.projects p join public.workspaces w on w.id=p.workspace_id
    where p.client_id is null and w.organization_id is not null and coalesce(p.client_company,p.client_contact_name,p.client_email,p.client_phone) is not null order by p.created_at,p.id loop
    client:=public.crm_legacy_client(project_row.organization_id,project_row.workspace_id,project_row.client_company,project_row.client_contact_name,project_row.client_email,project_row.client_phone);
    if client is not null then insert into public.crm_project_clients(project_id,client_id) values(project_row.id,client) on conflict do nothing; end if;
  end loop;
  for stakeholder_row in select s.*,w.organization_id from public.stakeholders s join public.workspaces w on w.id=s.workspace_id
    where s.email is not null and w.organization_id is not null order by s.created_at,s.id loop
    contact:=public.crm_upsert_contact(stakeholder_row.organization_id,stakeholder_row.display_name,stakeholder_row.email::text,null);
    update public.stakeholders set crm_contact_id=contact where id=stakeholder_row.id;
    for client in select distinct p.client_id from public.project_participants pp join public.projects p on p.id=pp.project_id
      where pp.stakeholder_id=stakeholder_row.id and p.client_id is not null loop
      perform public.crm_attach_contact(client,contact,exists(select 1 from public.crm_client_contacts l where l.contact_id=contact and l.client_id<>client));
    end loop;
    if not exists(select 1 from public.crm_client_contacts l where l.contact_id=contact) then
      perform public.crm_legacy_client(stakeholder_row.organization_id,stakeholder_row.workspace_id,null,stakeholder_row.display_name,stakeholder_row.email::text,null);
    end if;
  end loop;
end $$;
comment on column public.projects.client_company is 'Deprecated CRM snapshot. Use client_id.';
comment on column public.projects.client_contact_name is 'Deprecated CRM snapshot. Use client_id.';
comment on column public.projects.client_email is 'Deprecated CRM snapshot. Use client_id.';
comment on column public.projects.client_phone is 'Deprecated CRM snapshot. Use client_id.';

create function public.crm_link_project_contact()
returns trigger language plpgsql security definer set search_path='' as $$
declare s public.stakeholders; client uuid; org uuid; contact uuid;
begin
  if new.stakeholder_id is null or new.status<>'active' then return new; end if;
  select p.client_id,w.organization_id into client,org from public.projects p join public.workspaces w on w.id=p.workspace_id where p.id=new.project_id;
  if client is null then return new; end if;
  select * into s from public.stakeholders where id=new.stakeholder_id;
  contact:=public.crm_upsert_contact(org,s.display_name,s.email::text,null);
  perform public.crm_attach_contact(client,contact);
  update public.stakeholders set crm_contact_id=contact where id=s.id and crm_contact_id is distinct from contact;
  return new;
end $$;
create trigger crm_link_project_contact after insert or update of status on public.project_participants
  for each row execute function public.crm_link_project_contact();
revoke all on function public.crm_upsert_contact(uuid,text,text,text),public.crm_attach_contact(uuid,uuid,boolean),
  public.crm_find_contact_client(uuid,text),public.crm_legacy_client(uuid,uuid,text,text,text,text),
  public.crm_link_project_contact(),public.crm_sync_project_client(),public.crm_copy_project_link() from public,anon,authenticated;

create or replace function public.crm_save_client(p_workspace uuid,p_id uuid,p_data jsonb,p_expected timestamptz default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  org uuid; client uuid; contact uuid; name_value text:=btrim(p_data->>'name');
  email_value text:=nullif(lower(btrim(p_data->>'email')),'');
  kind_value text:=case p_data->>'kind' when 'business' then 'company' else p_data->>'kind' end;
  website_value text:=nullif(btrim(p_data->>'website'),'');
begin
  select w.organization_id into org from public.workspaces w where w.id=p_workspace;
  org:=coalesce(org,nullif(p_data->>'organization_id','')::uuid);
  if public.crm_org_access(org) is not true then raise exception 'CRM access required' using errcode='42501'; end if;
  if kind_value not in ('company','individual') or coalesce(length(name_value),0) not between 1 and 160
    or (website_value is not null and (length(website_value)>300 or website_value !~* '^https?://[^[:space:]]+$')) then
    raise exception 'Enter a valid client name, type and website.' using errcode='22023';
  end if;
  if p_id is null then
    perform pg_advisory_xact_lock(hashtextextended(org::text||':'||lower(name_value),92));
    if coalesce(p_data->>'allow_duplicate','false')<>'true' and exists(select 1 from public.crm_clients c where c.organization_id=org and lower(c.name)=lower(name_value)) then
      raise exception 'A client called % already exists.',name_value using errcode='PT409',detail='client_name';
    end if;
    insert into public.crm_clients(organization_id,workspace_id,kind,name,website,notes,created_by)
      values(org,p_workspace,kind_value,name_value,website_value,coalesce(p_data->>'notes',''),auth.uid()) returning id into client;
    contact:=public.crm_upsert_contact(org,coalesce(nullif(btrim(p_data->>'contact_name'),''),name_value),email_value,p_data->>'phone');
    perform public.crm_attach_contact(client,contact);
  else
    update public.crm_clients set kind=kind_value,name=name_value,website=website_value,
      notes=coalesce(p_data->>'notes',''),updated_at=clock_timestamp()
      where id=p_id and organization_id=org and updated_at=p_expected returning id into client;
    if client is null then raise exception 'This client changed. Reload and try again.' using errcode='PT409'; end if;
  end if;
  return client;
end $$;

create or replace function public.crm_save_enquiry(p_workspace uuid,p_id uuid,p_data jsonb,p_expected timestamptz default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  old_record public.crm_enquiries; org uuid; enquiry uuid; linked_client uuid;
  assignee uuid:=nullif(p_data->>'assigned_member_id','')::uuid;
  stage text:=coalesce(p_data->>'status','new');
  reason text:=nullif(btrim(p_data->>'lost_reason'),'');
  source_value text:=lower(coalesce(p_data->>'source','manual'));
  title_value text:=btrim(coalesce(nullif(p_data->>'title',''),p_data->>'name'));
begin
  if p_id is not null then
    select * into old_record from public.crm_enquiries e where e.id=p_id for update;
    if not found or public.crm_org_access(old_record.organization_id) is not true then raise exception 'Enquiry access required' using errcode='42501'; end if;
    if old_record.updated_at is distinct from p_expected then raise exception 'This enquiry changed. Reload and try again.' using errcode='PT409'; end if;
    org:=old_record.organization_id;
  else
    select w.organization_id into org from public.workspaces w where w.id=p_workspace;
    org:=coalesce(org,nullif(p_data->>'organization_id','')::uuid);
  end if;
  if public.crm_org_access(org) is not true then raise exception 'CRM access required' using errcode='42501'; end if;
  if p_workspace is not null and not exists(select 1 from public.workspaces w where w.id=p_workspace and w.organization_id=org and w.status='active')
  then raise exception 'Choose a workspace in this studio.' using errcode='22023'; end if;
  if assignee is not null and not exists(select 1 from public.workspace_members m
    join public.organization_members om on om.organization_id=org and om.user_id=m.user_id and om.status='active'
    where m.id=assignee and m.workspace_id=p_workspace and m.status='active') then raise exception 'Choose an active workspace member.' using errcode='22023'; end if;
  linked_client:=case when p_data ? 'client_id' then nullif(p_data->>'client_id','')::uuid else old_record.client_id end;
  if linked_client is not null and not exists(select 1 from public.crm_clients c where c.id=linked_client and c.organization_id=org) then
    raise exception 'Choose a client in this studio.' using errcode='22023';
  end if;
  if old_record.converted_at is not null then stage:='won'; linked_client:=old_record.client_id; p_workspace:=old_record.workspace_id; end if;
  if old_record.intake_channel='form' then source_value:='form'; end if;
  if source_value not in ('form','manual','referral','other') then source_value:='other'; end if;
  if stage not in ('new','contacted','proposal_sent','won','lost') or coalesce(length(title_value),0) not between 1 and 120
    or (stage='lost' and (reason is null or length(reason)>500)) then
    raise exception 'Provide a title, valid stage and a short reason when marking an enquiry Lost.' using errcode='22023';
  end if;
  if p_id is null then
    insert into public.crm_enquiries(organization_id,workspace_id,title,status,name,company,email,phone,requirements,budget,timeline,
      source,notes,follow_up_on,assigned_member_id,client_id,lost_reason,estimated_value,currency,created_by)
    values(org,p_workspace,title_value,stage,btrim(p_data->>'name'),nullif(btrim(p_data->>'company'),''),
      nullif(lower(btrim(p_data->>'email')),''),nullif(btrim(p_data->>'phone'),''),coalesce(p_data->>'requirements',''),
      nullif(btrim(p_data->>'budget'),''),nullif(btrim(p_data->>'timeline'),''),source_value,coalesce(p_data->>'notes',''),
      nullif(p_data->>'follow_up_on','')::date,assignee,linked_client,reason,nullif(p_data->>'estimated_value','')::numeric,
      nullif(upper(btrim(p_data->>'currency')),''),auth.uid()) returning id into enquiry;
  else
    update public.crm_enquiries set workspace_id=p_workspace,title=title_value,status=stage,name=btrim(p_data->>'name'),
      company=nullif(btrim(p_data->>'company'),''),email=nullif(lower(btrim(p_data->>'email')),''),phone=nullif(btrim(p_data->>'phone'),''),
      requirements=coalesce(p_data->>'requirements',''),budget=nullif(btrim(p_data->>'budget'),''),timeline=nullif(btrim(p_data->>'timeline'),''),
      source=source_value,notes=coalesce(p_data->>'notes',''),follow_up_on=nullif(p_data->>'follow_up_on','')::date,
      assigned_member_id=assignee,client_id=linked_client,lost_reason=reason,estimated_value=nullif(p_data->>'estimated_value','')::numeric,
      currency=nullif(upper(btrim(p_data->>'currency')),''),updated_at=clock_timestamp() where id=p_id returning id into enquiry;
  end if;
  return enquiry;
end $$;

create or replace function public.crm_create_project(
  p_workspace uuid,p_name text,p_code text,p_lead uuid,p_client uuid,p_enquiry uuid,p_request uuid,p_brief jsonb,p_expected timestamptz default null
)
returns uuid language plpgsql security definer set search_path='' as $$
declare enquiry public.crm_enquiries; org uuid; client uuid:=p_client; project uuid;
begin
  select w.organization_id into org from public.workspaces w where w.id=p_workspace and w.status='active';
  perform 1 from public.organizations o where o.id=org for share;
  if public.crm_module_enabled(org) is false then raise exception 'CRM is turned off for this studio.' using errcode='22023'; end if;
  if p_request is null or public.crm_org_access(org) is not true or not public.lign_has_capability(null,p_workspace,'workspace.manage') then
    raise exception 'Workspace project creation access required' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request::text,82));
  if p_enquiry is not null then
    select * into enquiry from public.crm_enquiries e where e.id=p_enquiry and e.organization_id=org for update;
    if not found then raise exception 'Enquiry unavailable' using errcode='42501'; end if;
  end if;
  select l.project_id into project from public.crm_project_clients l join public.projects p on p.id=l.project_id
    where l.request_id=p_request and p.workspace_id=p_workspace and (p_enquiry is null or l.project_id=enquiry.project_id);
  if project is not null then return project; end if;
  if p_enquiry is not null then
    if enquiry.converted_at is not null then raise exception 'This enquiry has already been converted.' using errcode='22023'; end if;
    if enquiry.updated_at is distinct from p_expected then raise exception 'This enquiry changed. Reload before converting.' using errcode='PT409'; end if;
    if enquiry.status='lost' then raise exception 'Reopen this enquiry before converting it.' using errcode='22023'; end if;
    client:=coalesce(enquiry.client_id,p_client);
    if client is null then
      perform pg_advisory_xact_lock(hashtextextended(org::text||':'||coalesce(enquiry.email,enquiry.id::text),93));
      client:=coalesce(public.crm_find_contact_client(org,enquiry.email),
        public.crm_legacy_client(org,p_workspace,enquiry.company,enquiry.name,enquiry.email,enquiry.phone));
    end if;
  end if;
  if not exists(select 1 from public.crm_clients c where c.id=client and c.organization_id=org) then
    raise exception 'Choose a client in this studio.' using errcode='42501'; end if;
  select out_project_id into project from public.create_project_with_client(
    p_workspace_id=>p_workspace,p_name=>p_name,p_code=>p_code,p_lead_member_id=>p_lead);
  perform public.save_project_brief_with_approvers(project,p_brief,0,'{}');
  insert into public.crm_project_clients(project_id,client_id,request_id) values(project,client,p_request);
  if p_enquiry is not null then
    update public.crm_enquiries set status='won',client_id=client,project_id=project,
      converted_at=now(),converted_by=auth.uid(),updated_at=clock_timestamp() where id=p_enquiry;
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(org,p_enquiry,auth.uid(),'converted',jsonb_build_object('projectId',project,'projectName',p_name));
    insert into public.activity_events(workspace_id,project_id,actor_profile_id,actor_kind,event_type,subject_kind,subject_id,subject_label)
      values(p_workspace,project,auth.uid(),'user','crm.enquiry_converted','project',project,'Converted from enquiry '||enquiry.title);
  end if;
  return project;
end $$;

create function public.crm_log_enquiry() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.status is distinct from new.status then
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(new.organization_id,new.id,auth.uid(),'stage_changed',jsonb_build_object('from',old.status,'to',new.status,'reason',new.lost_reason));
  end if;
  if old.project_id is not null and new.project_id is null then
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(new.organization_id,new.id,auth.uid(),'project_removed',jsonb_build_object('projectId',old.project_id));
  end if;
  return new;
end $$;
create trigger crm_log_enquiry after update of status,project_id on public.crm_enquiries for each row execute function public.crm_log_enquiry();
revoke all on function public.crm_log_enquiry() from public,anon,authenticated;

create or replace function public.crm_list(p_org uuid,p_workspace uuid,p_tab text,p_search text,p_status text,p_assignee text,p_due date,p_page integer)
returns jsonb language sql stable set search_path='' as $$
  with records as materialized (
    select to_jsonb(e)||jsonb_build_object('assignee_name',profile.display_name) as row,e.updated_at as sort_date,e.id
    from public.crm_enquiries e left join public.workspace_members m on m.id=e.assigned_member_id and m.status='active'
    left join public.profiles profile on profile.id=m.user_id
    where p_tab='enquiries' and e.organization_id=p_org and (p_workspace is null or e.workspace_id=p_workspace)
      and (p_status='' or e.status=p_status) and (p_assignee='' or (p_assignee='unassigned' and e.assigned_member_id is null)
      or (p_assignee='mine' and m.user_id=auth.uid()) or e.assigned_member_id::text=p_assignee)
      and (p_due is null or (e.follow_up_on<=p_due and e.status not in ('won','lost')))
      and strpos(lower(concat_ws(' ',e.title,e.name,e.company,e.email,e.phone,e.requirements,e.source)),lower(btrim(p_search)))>0
    union all
    select to_jsonb(c)||jsonb_build_object('email',t.email,'phone',t.phone,'contact_name',t.name),c.updated_at,c.id
    from public.crm_clients c left join public.crm_client_contacts l on l.client_id=c.id and l.is_primary
    left join public.crm_contacts t on t.id=l.contact_id
    where p_tab='clients' and c.organization_id=p_org and (strpos(lower(c.name),lower(btrim(p_search)))>0 or exists(
      select 1 from public.crm_client_contacts x join public.crm_contacts m on m.id=x.contact_id where x.client_id=c.id
      and strpos(lower(concat_ws(' ',m.name,m.email,m.phone)),lower(btrim(p_search)))>0))
  ), page as (select * from records order by sort_date desc,id limit 25 offset 25 * greatest(0,least(p_page,10000)))
  select jsonb_build_object('total',(select count(*) from records),'rows',coalesce((select jsonb_agg(row order by sort_date desc,id) from page),'[]'))
$$;

create or replace function public.crm_client_options(p_workspace uuid,p_studio_wide boolean,p_search text,p_selected uuid)
returns table(id uuid,name text,email text,workspace_id uuid) language sql stable set search_path='' as $$
  select c.id,c.name,t.email,c.workspace_id from public.crm_clients c
    join public.workspaces w on w.organization_id=c.organization_id and w.id=p_workspace
    left join public.crm_client_contacts l on l.client_id=c.id and l.is_primary
    left join public.crm_contacts t on t.id=l.contact_id
    where c.id=p_selected or strpos(lower(concat_ws(' ',c.name,t.email)),lower(btrim(p_search)))>0
    order by (c.id is not distinct from p_selected) desc,c.name,c.id limit 40
$$;

create or replace function public.crm_related_projects(p_client uuid)
returns table(id uuid,name text,workspace_id uuid,status text) language sql stable security definer set search_path='' as $$
  select p.id,p.name,p.workspace_id,p.status from public.projects p join public.crm_clients c on c.id=p.client_id
    where c.id=p_client and public.crm_org_access(c.organization_id) order by p.updated_at desc,p.id
$$;

create function public.crm_project_client(p_project uuid)
returns table(id uuid,name text,organization_id uuid) language sql stable security definer set search_path='' as $$
  select c.id,c.name,c.organization_id from public.projects p join public.crm_clients c on c.id=p.client_id where p.id=p_project
    and public.crm_org_access(c.organization_id) and public.lign_has_capability(p.id,p.workspace_id,'project.view')
$$;

create function public.crm_client_details(p_client uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('contacts',coalesce((
    select jsonb_agg(to_jsonb(t)||jsonb_build_object('is_primary',l.is_primary,'needs_review',l.needs_review,'projects',coalesce((
      select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'role',pp.role))
      from public.stakeholders s join public.project_participants pp on pp.stakeholder_id=s.id and pp.status='active'
      join public.projects p on p.id=pp.project_id where s.crm_contact_id=t.id and p.client_id=c.id
      and s.status in ('active','invited')
    ),'[]'::jsonb)) order by l.is_primary desc,t.name)
    from public.crm_client_contacts l join public.crm_contacts t on t.id=l.contact_id where l.client_id=c.id
  ),'[]'::jsonb),'projects',coalesce((select jsonb_agg(p) from public.crm_related_projects(c.id) p),'[]'::jsonb),
  'enquiries',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'name',e.title,'status',e.status))
      from public.crm_enquiries e where e.client_id=c.id),'[]'::jsonb))
  from public.crm_clients c where c.id=p_client and public.crm_org_access(c.organization_id)
$$;

create function public.crm_change_contact(p_client uuid,p_contact uuid,p_data jsonb,p_action text)
returns uuid language plpgsql security definer set search_path='' as $$
declare org uuid; contact uuid:=p_contact; primary_contact boolean; email_value text:=nullif(lower(btrim(p_data->>'email')),'');
begin
  select c.organization_id into org from public.crm_clients c where c.id=p_client for update;
  if public.crm_org_access(org) is not true then raise exception 'CRM access required' using errcode='42501'; end if;
  if p_contact is not null then
    select l.is_primary into primary_contact from public.crm_client_contacts l where l.client_id=p_client and l.contact_id=p_contact;
    if not found then raise exception 'Contact unavailable' using errcode='42501'; end if;
  end if;
  if p_action='remove' and p_contact is not null then
    if exists(select 1 from public.project_participants pp join public.stakeholders s on s.id=pp.stakeholder_id
      where s.crm_contact_id=p_contact and pp.status='active' and s.status in ('active','invited'))
    then raise exception 'Remove active project access before deleting this contact.' using errcode='22023'; end if;
    if (select count(*) from public.crm_client_contacts where client_id=p_client)<=1 then
      raise exception 'Keep at least one contact on the client.' using errcode='22023'; end if;
    delete from public.crm_client_contacts where client_id=p_client and contact_id=p_contact;
    if not exists(select 1 from public.crm_client_contacts where contact_id=p_contact) then
      update public.stakeholders set crm_contact_id=null where crm_contact_id=p_contact;
      delete from public.crm_contacts where id=p_contact;
    end if;
    if primary_contact then update public.crm_client_contacts set is_primary=true where client_id=p_client and contact_id=(
      select contact_id from public.crm_client_contacts where client_id=p_client order by contact_id limit 1); end if;
  elsif p_action='save' and coalesce(length(btrim(p_data->>'name')),0)>0 then
    if contact is null then
      contact:=public.crm_upsert_contact(org,p_data->>'name',email_value,p_data->>'phone');
      perform public.crm_attach_contact(p_client,contact);
    else
      if email_value is null and exists(select 1 from public.stakeholders where crm_contact_id=contact) then
        raise exception 'An email is required for a contact linked to project access.' using errcode='22023'; end if;
      if exists(select 1 from public.stakeholders s join auth.users u on lower(u.email)=email_value
        where s.crm_contact_id=contact and s.user_id is not null and s.user_id<>u.id) then
        raise exception 'This email belongs to another account.' using errcode='22023'; end if;
      -- Pending links still address the former email and cannot be reused.
      update public.invitations i set status='revoked' from public.stakeholders s
        where s.crm_contact_id=contact and i.workspace_id=s.workspace_id and i.email=s.email
        and i.kind='stakeholder' and i.status='sent' and lower(i.email::text) is distinct from email_value;
      update public.crm_contacts set name=btrim(p_data->>'name'),email=email_value,phone=nullif(btrim(p_data->>'phone'),'') where id=contact;
      update public.stakeholders set email=email_value::extensions.citext where crm_contact_id=contact and email::text is distinct from email_value;
      update public.crm_client_contacts set needs_review=false where client_id=p_client and contact_id=contact;
    end if;
    update public.crm_contacts set title=nullif(btrim(p_data->>'title'),'') where id=contact;
    if p_data->>'is_primary'='true' then
      update public.crm_client_contacts set is_primary=false where client_id=p_client and is_primary and contact_id<>contact;
      update public.crm_client_contacts set is_primary=true where client_id=p_client and contact_id=contact;
    end if;
  else raise exception 'Choose a contact and valid action.' using errcode='22023'; end if;
  return contact;
end $$;

create function public.crm_manage_record(p_org uuid,p_kind text,p_id uuid,p_action text,p_target uuid default null)
returns void language plpgsql security definer set search_path='' as $$
declare c public.crm_clients; e public.crm_enquiries;
begin
  if public.crm_org_access(p_org) is not true then raise exception 'CRM access required' using errcode='42501'; end if;
  if p_kind='enquiry' and p_action='delete' then
    select * into e from public.crm_enquiries where id=p_id and organization_id=p_org for update;
    if not found or (not public.lign_is_org_admin(p_org) and e.created_by is distinct from auth.uid()) then
      raise exception 'Only the enquiry creator or studio leadership can delete it.' using errcode='42501'; end if;
    delete from public.crm_enquiries where id=p_id;
  elsif p_kind='client' and public.lign_is_org_admin(p_org) then
    perform 1 from public.crm_clients where organization_id=p_org and id in (p_id,p_target) order by id for update;
    select * into c from public.crm_clients where id=p_id and organization_id=p_org;
    if not found then raise exception 'Client unavailable' using errcode='42501'; end if;
    if p_action='merge' then
      if p_target=p_id or not exists(select 1 from public.crm_clients where id=p_target and organization_id=p_org) then
        raise exception 'Choose another client from this studio.' using errcode='22023'; end if;
      insert into public.crm_client_contacts(client_id,contact_id,is_primary,needs_review)
        select p_target,contact_id,false,false from public.crm_client_contacts where client_id=p_id on conflict do nothing;
      update public.crm_project_clients set client_id=p_target where client_id=p_id;
      update public.projects set client_id=p_target where client_id=p_id;
      update public.crm_enquiries set client_id=p_target,updated_at=clock_timestamp() where client_id=p_id;
      insert into public.crm_history(organization_id,actor_id,event,detail)
        values(p_org,auth.uid(),'clients_merged',jsonb_build_object('from',p_id,'fromName',c.name,'to',p_target));
    elsif p_action='delete' then
      if exists(select 1 from public.projects where client_id=p_id) then
        raise exception 'Unlink or reassign this client’s projects first.' using errcode='22023'; end if;
      update public.crm_enquiries set client_id=null,updated_at=clock_timestamp() where client_id=p_id;
    else raise exception 'Choose a client action.' using errcode='22023'; end if;
    delete from public.crm_clients where id=p_id;
  else raise exception 'Studio leadership required' using errcode='42501'; end if;
end $$;

create function public.crm_assign_project_client(p_project uuid,p_client uuid)
returns void language plpgsql security definer set search_path='' as $$
declare p public.projects; org uuid;
begin
  select * into p from public.projects where id=p_project for update;
  select organization_id into org from public.workspaces where id=p.workspace_id;
  if public.crm_org_access(org) is not true or not public.lign_has_capability(p.id,p.workspace_id,'project.manage_access') then
    raise exception 'Project management access required' using errcode='42501'; end if;
  if p_client is null then
    delete from public.crm_project_clients where project_id=p_project;
    update public.projects set client_id=null where id=p_project;
  elsif exists(select 1 from public.crm_clients c where c.id=p_client and c.organization_id=org) then
    insert into public.crm_project_clients(project_id,client_id) values(p_project,p_client)
      on conflict(project_id) do update set client_id=excluded.client_id;
    update public.project_participants set status=status where project_id=p_project and stakeholder_id is not null and status='active';
  else raise exception 'Choose a client in this studio.' using errcode='22023'; end if;
end $$;

revoke all on function public.crm_project_client(uuid),public.crm_client_details(uuid),public.crm_change_contact(uuid,uuid,jsonb,text),
  public.crm_manage_record(uuid,text,uuid,text,uuid),public.crm_assign_project_client(uuid,uuid) from public,anon;
grant execute on function public.crm_project_client(uuid),public.crm_client_details(uuid),public.crm_change_contact(uuid,uuid,jsonb,text),
  public.crm_manage_record(uuid,text,uuid,text,uuid),public.crm_assign_project_client(uuid,uuid) to authenticated;

create or replace function public.crm_submit_intake(
  p_channel text,p_token text,p_idempotency text,p_data jsonb,p_fingerprint text
)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_link public.crm_intake_links;
  v_bucket timestamptz := date_trunc('minute',now());
  v_name text := btrim(coalesce(p_data->>'name',''));
  v_email text := nullif(lower(btrim(p_data->>'email')),'');
  v_phone text := nullif(btrim(p_data->>'phone'),'');
  v_requirements text := btrim(coalesce(p_data->>'requirements',''));
  v_source text;
  v_id uuid;
  v_count integer;
  v_org uuid;
begin
  if p_channel is null or p_channel not in ('form','webhook') or p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'Intake link unavailable' using errcode='42501';
  end if;
  select l.* into v_link from public.crm_intake_links l join public.workspaces w on w.id=l.workspace_id
    where l.token_hash=extensions.digest(p_token,'sha256') and l.channel=p_channel and w.status='active' for share of l;
  if v_link.workspace_id is null then raise exception 'Intake link unavailable' using errcode='42501'; end if;
  select organization_id into v_org from public.workspaces where id=v_link.workspace_id;
  perform 1 from public.organizations where id=v_org for share;
  if public.crm_module_enabled(v_org) is not true then raise exception 'Intake link unavailable' using errcode='42501'; end if;
  if p_idempotency is null or p_idempotency !~ '^[A-Za-z0-9:_-]{8,120}$'
    or v_name='' or v_requirements='' or (v_email is null and v_phone is null) then
    raise exception 'Name, project requirements, and an email or phone are required' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_link.workspace_id::text||':'||p_channel||':'||p_idempotency,83));
  select id into v_id from public.crm_enquiries where workspace_id=v_link.workspace_id and intake_channel=p_channel
    and intake_id=p_idempotency;
  if v_id is not null then return v_id; end if;

  -- The workspace limit holds even when a client changes the apparent address.
  insert into public.crm_intake_rates(workspace_id,channel,bucket,scope_hash,submissions)
    values(v_link.workspace_id,p_channel,v_bucket,'workspace',1)
    on conflict(workspace_id,channel,bucket,scope_hash) do update set submissions=crm_intake_rates.submissions+1
    returning submissions into v_count;
  if v_count>60 then raise exception 'Too many submissions. Try again shortly.' using errcode='PT429'; end if;
  if p_channel='form' and p_fingerprint ~ '^[0-9a-f]{64}$' then
    insert into public.crm_intake_rates(workspace_id,channel,bucket,scope_hash,submissions)
      values(v_link.workspace_id,p_channel,v_bucket,p_fingerprint,1)
      on conflict(workspace_id,channel,bucket,scope_hash) do update set submissions=crm_intake_rates.submissions+1
      returning submissions into v_count;
    if v_count>5 then raise exception 'Too many submissions. Try again shortly.' using errcode='PT429'; end if;
  end if;
  delete from public.crm_intake_rates where bucket<now()-interval '1 day'
    and (workspace_id,channel,bucket,scope_hash) in (
      select workspace_id,channel,bucket,scope_hash from public.crm_intake_rates where bucket<now()-interval '1 day'
        order by bucket limit 50 for update skip locked
    );
  v_source:=case when p_channel='form' then 'form'
    else 'other' end;
  insert into public.crm_enquiries(organization_id,title,workspace_id,name,company,email,phone,requirements,budget,timeline,source,intake_channel,intake_id)
    values(v_org,left(coalesce(nullif(btrim(p_data->>'title'),''),v_name),120),v_link.workspace_id,v_name,nullif(btrim(p_data->>'company'),''),v_email,v_phone,v_requirements,
      nullif(btrim(p_data->>'budget'),''),nullif(btrim(p_data->>'timeline'),''),v_source,p_channel,p_idempotency)
    returning id into v_id;
  return v_id;
end $$;

notify pgrst, 'reload schema';
