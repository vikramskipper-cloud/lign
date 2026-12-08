create table public.crm_clients (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  kind text not null check (kind in ('individual','business')),
  name text not null check (length(btrim(name)) between 1 and 160),
  contact_name text check (length(contact_name)<=120),
  email text check (length(email)<=254 and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  phone text check (length(phone)<=40),
  notes text not null default '' check (length(notes)<=10000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default clock_timestamp()
);

create table public.crm_enquiries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id),
  status text not null default 'new' check (status in ('new','contacted','in_discussion','proposal_sent','converted','lost')),
  name text not null check (length(btrim(name)) between 1 and 120),
  company text check (length(company)<=160),
  email text check (length(email)<=254 and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  phone text check (length(phone)<=40),
  requirements text not null default '' check (length(requirements)<=5000),
  budget text check (length(budget)<=120),
  timeline text check (length(timeline)<=200),
  source text not null check (length(btrim(source)) between 1 and 80),
  notes text not null default '' check (length(notes)<=10000),
  follow_up_on date,
  assigned_member_id uuid references public.workspace_members(id),
  client_id uuid references public.crm_clients(id),
  project_id uuid unique references public.projects(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default clock_timestamp(),
  check (status <> 'converted' or (project_id is not null and client_id is not null)),
  unique (id,workspace_id)
);

create table public.crm_project_clients (
  project_id uuid primary key references public.projects(id),
  client_id uuid not null references public.crm_clients(id),
  request_id uuid unique
);
create index crm_project_clients_by_client on public.crm_project_clients(client_id);
create index crm_clients_workspace on public.crm_clients(workspace_id,name,id);
create index crm_enquiries_workspace_status on public.crm_enquiries(workspace_id,status,updated_at desc,id);
create index crm_enquiries_follow_up on public.crm_enquiries(workspace_id,follow_up_on) where follow_up_on is not null;
create index crm_enquiries_assigned on public.crm_enquiries(assigned_member_id);
create index crm_enquiries_by_client on public.crm_enquiries(client_id);

create function public.crm_can_access(p_workspace uuid,p_assignee uuid default null)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.workspaces w
    where w.id=p_workspace and w.status='active'
      and public.lign_is_org_member(w.organization_id)
      and (public.lign_is_workspace_admin(w.id) or exists (
        select 1 from public.workspace_members m where m.id=p_assignee
          and m.workspace_id=w.id and m.user_id=auth.uid() and m.status='active'
      ))
  )
$$;
revoke all on function public.crm_can_access(uuid,uuid) from public,anon;
grant execute on function public.crm_can_access(uuid,uuid) to authenticated;

alter table public.crm_clients enable row level security;
alter table public.crm_enquiries enable row level security;
alter table public.crm_project_clients enable row level security;
revoke all on public.crm_clients,public.crm_enquiries,public.crm_project_clients from public,anon,authenticated;
grant select on public.crm_clients,public.crm_enquiries,public.crm_project_clients to authenticated;
create policy crm_client_read on public.crm_clients for select to authenticated
  using (public.crm_can_access(workspace_id));
create policy crm_enquiry_read on public.crm_enquiries for select to authenticated
  using (public.crm_can_access(workspace_id,assigned_member_id));
create policy crm_project_client_read on public.crm_project_clients for select to authenticated using (
  exists (select 1 from public.crm_clients c where c.id=client_id)
  and exists (select 1 from public.project_directory p where p.id=project_id)
);

create function public.crm_save_client(p_workspace uuid,p_id uuid,p_data jsonb,p_expected timestamptz default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_id uuid;
begin
  if not public.crm_can_access(p_workspace) then raise exception 'Workspace leadership required' using errcode='42501'; end if;
  if p_id is null then
    insert into public.crm_clients(workspace_id,kind,name,contact_name,email,phone,notes)
    values(p_workspace,p_data->>'kind',btrim(p_data->>'name'),nullif(btrim(p_data->>'contact_name'),''),
      nullif(lower(btrim(p_data->>'email')),''),nullif(btrim(p_data->>'phone'),''),coalesce(p_data->>'notes',''))
    returning id into v_id;
  else
    update public.crm_clients set kind=p_data->>'kind',name=btrim(p_data->>'name'),
      contact_name=nullif(btrim(p_data->>'contact_name'),''),email=nullif(lower(btrim(p_data->>'email')),''),
      phone=nullif(btrim(p_data->>'phone'),''),notes=coalesce(p_data->>'notes',''),updated_at=clock_timestamp()
      where id=p_id and workspace_id=p_workspace and updated_at=p_expected returning id into v_id;
    if v_id is null then raise exception 'This client changed. Reload and try again.' using errcode='PT409'; end if;
  end if;
  return v_id;
end $$;
revoke all on function public.crm_save_client(uuid,uuid,jsonb,timestamptz) from public,anon;
grant execute on function public.crm_save_client(uuid,uuid,jsonb,timestamptz) to authenticated;

create function public.crm_save_enquiry(p_workspace uuid,p_id uuid,p_data jsonb,p_expected timestamptz default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_old public.crm_enquiries;
  v_admin boolean := public.crm_can_access(p_workspace);
  v_assignee uuid;
  v_id uuid;
  v_status text := coalesce(p_data->>'status','new');
begin
  if p_id is null then
    select m.id into v_assignee from public.workspace_members m where m.workspace_id=p_workspace
      and m.user_id=auth.uid() and m.status='active';
    if not v_admin and not public.crm_can_access(p_workspace,v_assignee) then
      raise exception 'Workspace membership required' using errcode='42501';
    end if;
  else
    select * into v_old from public.crm_enquiries where id=p_id and workspace_id=p_workspace for update;
    if v_old.id is null or not public.crm_can_access(p_workspace,v_old.assigned_member_id) then
      raise exception 'Enquiry access required' using errcode='42501';
    end if;
    if v_old.updated_at is distinct from p_expected then raise exception 'This enquiry changed. Reload and try again.' using errcode='PT409'; end if;
    v_assignee := v_old.assigned_member_id;
  end if;
  if v_admin then
    v_assignee := nullif(p_data->>'assigned_member_id','')::uuid;
    if v_assignee is not null and not exists(select 1 from public.workspace_members m join public.workspaces w on w.id=m.workspace_id
      join public.organization_members o on o.organization_id=w.organization_id and o.user_id=m.user_id
      where m.id=v_assignee and m.workspace_id=p_workspace and m.status='active' and o.status='active') then
      raise exception 'Choose an active workspace member' using errcode='22023';
    end if;
  end if;
  if v_old.status='converted' then v_status := 'converted';
  elsif v_status='converted' then raise exception 'Use Convert to project to convert an enquiry' using errcode='22023';
  end if;
  if p_id is null then
    insert into public.crm_enquiries(workspace_id,status,name,company,email,phone,requirements,budget,timeline,source,notes,follow_up_on,assigned_member_id)
    values(p_workspace,v_status,btrim(p_data->>'name'),nullif(btrim(p_data->>'company'),''),nullif(lower(btrim(p_data->>'email')),''),
      nullif(btrim(p_data->>'phone'),''),coalesce(p_data->>'requirements',''),nullif(btrim(p_data->>'budget'),''),
      nullif(btrim(p_data->>'timeline'),''),coalesce(nullif(btrim(p_data->>'source'),''),'Manual'),coalesce(p_data->>'notes',''),
      nullif(p_data->>'follow_up_on','')::date,v_assignee) returning id into v_id;
  else
    update public.crm_enquiries set status=v_status,name=btrim(p_data->>'name'),company=nullif(btrim(p_data->>'company'),''),
      email=nullif(lower(btrim(p_data->>'email')),''),phone=nullif(btrim(p_data->>'phone'),''),requirements=coalesce(p_data->>'requirements',''),
      budget=nullif(btrim(p_data->>'budget'),''),timeline=nullif(btrim(p_data->>'timeline'),''),
      source=coalesce(nullif(btrim(p_data->>'source'),''),'Manual'),notes=coalesce(p_data->>'notes',''),
      follow_up_on=nullif(p_data->>'follow_up_on','')::date,assigned_member_id=v_assignee,updated_at=clock_timestamp()
      where id=p_id returning id into v_id;
  end if;
  return v_id;
end $$;
revoke all on function public.crm_save_enquiry(uuid,uuid,jsonb,timestamptz) from public,anon;
grant execute on function public.crm_save_enquiry(uuid,uuid,jsonb,timestamptz) to authenticated;

-- This operation owns the transaction. The existing project and brief routines
-- still own permission checks, code uniqueness, validation and workflow defaults.
create function public.crm_create_project(
  p_workspace uuid,p_name text,p_code text,p_lead uuid,p_client uuid,
  p_enquiry uuid,p_request uuid,p_brief jsonb,p_expected timestamptz default null
)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_enquiry public.crm_enquiries;
  v_client public.crm_clients;
  v_project uuid;
  v_org uuid;
  v_client_id uuid := p_client;
begin
  if p_request is null or not public.crm_can_access(p_workspace)
    or not public.lign_has_capability(null,p_workspace,'workspace.manage') then
    raise exception 'Workspace project creation access required' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request::text,82));
  if p_enquiry is not null then
    select * into v_enquiry from public.crm_enquiries where id=p_enquiry and workspace_id=p_workspace for update;
    if v_enquiry.id is null then raise exception 'Enquiry unavailable' using errcode='42501'; end if;
    if v_enquiry.project_id is not null then return v_enquiry.project_id; end if;
    if v_enquiry.updated_at is distinct from p_expected then
      raise exception 'This enquiry changed. Reload before converting.' using errcode='PT409';
    end if;
    if v_enquiry.status='lost' then raise exception 'Reopen this enquiry before converting it' using errcode='22023'; end if;
  end if;
  select link.project_id into v_project from public.crm_project_clients link join public.projects p on p.id=link.project_id
    where link.request_id=p_request and p.workspace_id=p_workspace and (p_enquiry is null or link.project_id=v_enquiry.project_id);
  if v_project is not null then return v_project; end if;
  select organization_id into v_org from public.workspaces where id=p_workspace;
  if v_client_id is null and v_enquiry.id is not null then
    v_client_id := public.crm_save_client(p_workspace,null,jsonb_build_object(
      'kind',case when v_enquiry.company is null then 'individual' else 'business' end,
      'name',coalesce(v_enquiry.company,v_enquiry.name),'contact_name',case when v_enquiry.company is not null then v_enquiry.name end,
      'email',v_enquiry.email,'phone',v_enquiry.phone));
  end if;
  select c.* into v_client from public.crm_clients c join public.workspaces w on w.id=c.workspace_id
    where c.id=v_client_id and w.organization_id=v_org and public.crm_can_access(c.workspace_id)
      and (c.workspace_id=p_workspace or public.lign_is_org_admin(v_org));
  if v_client.id is null then raise exception 'Choose a client you can manage in this studio' using errcode='42501'; end if;

  -- CRM data stays behind the private link. Only the reviewed brief is copied.
  select out_project_id into v_project from public.create_project_with_client(
    p_workspace_id=>p_workspace,p_name=>p_name,p_code=>p_code,p_lead_member_id=>p_lead);
  perform public.save_project_brief_with_approvers(v_project,p_brief,0,'{}');
  insert into public.crm_project_clients(project_id,client_id,request_id) values(v_project,v_client.id,p_request);
  if v_enquiry.id is not null then
    update public.crm_enquiries set status='converted',client_id=v_client.id,project_id=v_project,
      follow_up_on=null,updated_at=clock_timestamp() where id=v_enquiry.id;
  end if;
  return v_project;
end $$;
revoke all on function public.crm_create_project(uuid,text,text,uuid,uuid,uuid,uuid,jsonb,timestamptz) from public,anon;
grant execute on function public.crm_create_project(uuid,text,text,uuid,uuid,uuid,uuid,jsonb,timestamptz) to authenticated;

create table public.crm_enquiry_files (
  id uuid primary key default gen_random_uuid(),
  enquiry_id uuid not null,
  workspace_id uuid not null,
  path text not null unique,
  name text not null check (length(name) between 1 and 180),
  mime_type text not null,
  bytes bigint not null check (bytes between 1 and 20971520),
  uploader uuid not null references public.profiles(id),
  completed boolean not null default false,
  created_at timestamptz not null default now(),
  foreign key(enquiry_id,workspace_id) references public.crm_enquiries(id,workspace_id)
);
alter table public.crm_enquiry_files enable row level security;
revoke all on public.crm_enquiry_files from public,anon,authenticated;
grant select on public.crm_enquiry_files to authenticated;
create index crm_files_by_enquiry on public.crm_enquiry_files(enquiry_id);
create policy crm_file_read on public.crm_enquiry_files for select to authenticated using (
  (completed or uploader=auth.uid()) and exists (select 1 from public.crm_enquiries e where e.id=enquiry_id)
);

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
  values('crm-references','crm-references',false,20971520,array['application/pdf','image/png','image/jpeg','image/webp']);
create policy crm_storage_read on storage.objects for select to authenticated using (
  bucket_id='crm-references' and exists(select 1 from public.crm_enquiry_files f where f.path=storage.objects.name and (f.completed or f.uploader=auth.uid()))
);
create policy crm_storage_upload on storage.objects for insert to authenticated with check (
  bucket_id='crm-references' and exists(select 1 from public.crm_enquiry_files f where f.path=storage.objects.name and f.uploader=auth.uid()
    and not f.completed and f.created_at>now()-interval '1 hour')
);
create policy crm_storage_remove on storage.objects for delete to authenticated using (
  bucket_id='crm-references' and exists(select 1 from public.crm_enquiry_files f join public.crm_enquiries e on e.id=f.enquiry_id
    where f.path=storage.objects.name and (f.uploader=auth.uid() or public.crm_can_access(e.workspace_id)))
);

create function public.crm_reserve_file(p_enquiry uuid,p_name text,p_mime text,p_bytes bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare e public.crm_enquiries; f uuid:=gen_random_uuid(); object_path text;
begin
  select * into e from public.crm_enquiries where id=p_enquiry for update;
  if e.id is null or not public.crm_can_access(e.workspace_id,e.assigned_member_id) then
    raise exception 'Enquiry access required' using errcode='42501'; end if;
  if p_mime is null or p_mime not in ('application/pdf','image/png','image/jpeg','image/webp') then
    raise exception 'Choose a PDF or image' using errcode='22023'; end if;
  if (select count(*) from public.crm_enquiry_files where enquiry_id=e.id and (completed or created_at>now()-interval '1 hour'))>=20 then
    raise exception 'Use at most 20 references per enquiry' using errcode='23514'; end if;
  object_path:=e.workspace_id::text||'/'||e.id::text||'/'||f::text;
  insert into public.crm_enquiry_files(id,enquiry_id,workspace_id,path,name,mime_type,bytes,uploader)
    values(f,e.id,e.workspace_id,object_path,btrim(p_name),p_mime,p_bytes,auth.uid());
  return jsonb_build_object('id',f,'path',object_path);
end $$;
create function public.crm_finish_file(p_file uuid,p_remove boolean default false)
returns void language plpgsql security definer set search_path='' as $$
declare f public.crm_enquiry_files; e public.crm_enquiries;
begin
  select * into f from public.crm_enquiry_files where id=p_file for update;
  if f.id is null and p_remove then return; end if;
  select * into e from public.crm_enquiries where id=f.enquiry_id;
  if e.id is null or not public.crm_can_access(e.workspace_id,e.assigned_member_id)
    or (f.uploader is distinct from auth.uid() and (not p_remove or not public.crm_can_access(e.workspace_id))) then
    raise exception 'File access required' using errcode='42501'; end if;
  if p_remove then
    if exists(select 1 from storage.objects where bucket_id='crm-references' and name=f.path) then
      raise exception 'Remove the stored file first' using errcode='23514'; end if;
    delete from public.crm_enquiry_files where id=f.id;
  else
    if not exists(select 1 from storage.objects where bucket_id='crm-references' and name=f.path
      and metadata->>'mimetype'=f.mime_type and metadata->>'size'=f.bytes::text) then
      raise exception 'The uploaded file does not match the reservation' using errcode='22023'; end if;
    update public.crm_enquiry_files set completed=true where id=f.id;
  end if;
end $$;
revoke all on function public.crm_reserve_file(uuid,text,text,bigint),public.crm_finish_file(uuid,boolean) from public,anon;
grant execute on function public.crm_reserve_file(uuid,text,text,bigint),public.crm_finish_file(uuid,boolean) to authenticated;

create function public.crm_list(
  p_org uuid,p_workspace uuid,p_tab text,p_search text,p_status text,p_assignee text,p_due date,p_page integer
)
returns jsonb language sql stable set search_path='' as $$
  with eligible as (
    select w.id from public.workspaces w
    where w.organization_id=p_org and w.status='active' and (p_workspace is null or w.id=p_workspace)
  ), records as materialized (
    select to_jsonb(e)||jsonb_build_object('assignee_name',profile.display_name) as row,e.updated_at as sort_date,e.id
    from public.crm_enquiries e join eligible w on w.id=e.workspace_id
    left join public.workspace_members member on member.id=e.assigned_member_id and member.status='active'
    left join public.profiles profile on profile.id=member.user_id
    where p_tab='enquiries' and (p_status='' or e.status=p_status)
      and (p_assignee='' or (p_assignee='unassigned' and e.assigned_member_id is null)
        or (p_assignee='mine' and exists(select 1 from public.workspace_members m where m.id=e.assigned_member_id and m.user_id=auth.uid() and m.status='active'))
        or e.assigned_member_id::text=p_assignee)
      and (p_due is null or (e.follow_up_on<=p_due and e.status not in ('converted','lost')))
      and strpos(lower(concat_ws(' ',e.name,e.company,e.email,e.phone,e.requirements,e.source)),lower(btrim(p_search)))>0
    union all
    select to_jsonb(c),c.updated_at,c.id from public.crm_clients c join eligible w on w.id=c.workspace_id
    where p_tab='clients' and strpos(lower(concat_ws(' ',c.name,c.contact_name,c.email,c.phone)),lower(btrim(p_search)))>0
  ), page as (
    select * from records order by sort_date desc,id limit 25 offset 25 * greatest(0,least(p_page,10000))
  )
  select jsonb_build_object('total',(select count(*) from records),
    'rows',coalesce((select jsonb_agg(row order by sort_date desc,id) from page),'[]'))
$$;
revoke all on function public.crm_list(uuid,uuid,text,text,text,text,date,integer) from public,anon;
grant execute on function public.crm_list(uuid,uuid,text,text,text,text,date,integer) to authenticated;

create function public.crm_client_options(p_workspace uuid,p_studio_wide boolean,p_search text,p_selected uuid)
returns table (id uuid,name text,email text,workspace_id uuid)
language sql stable set search_path='' as $$
  with scope as (
    select w.organization_id from public.workspaces w where w.id=p_workspace and public.crm_can_access(w.id)
  )
  select c.id,c.name,c.email,c.workspace_id from public.crm_clients c
    join public.workspaces w on w.id=c.workspace_id join scope on scope.organization_id=w.organization_id
    where (w.id=p_workspace or (p_studio_wide and public.lign_is_org_admin(w.organization_id)))
      and (c.id=p_selected or strpos(lower(concat_ws(' ', c.name,c.email)),lower(btrim(p_search)))>0)
    order by (c.id is not distinct from p_selected) desc,c.name,c.id limit 40
$$;
revoke all on function public.crm_client_options(uuid,boolean,text,uuid) from public,anon;
grant execute on function public.crm_client_options(uuid,boolean,text,uuid) to authenticated;

create function public.crm_related_projects(p_client uuid)
returns table (id uuid,name text,workspace_id uuid,status text)
language sql stable set search_path='' as $$
  select p.id,p.name,p.workspace_id,p.status from public.crm_project_clients link
    join public.project_directory p on p.id=link.project_id
    where link.client_id=p_client
    order by p.updated_at desc,p.id
$$;
revoke all on function public.crm_related_projects(uuid) from public,anon;
grant execute on function public.crm_related_projects(uuid) to authenticated;
