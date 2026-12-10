-- A named company takes precedence over an email shared with another CRM client.
create function public.crm_match_existing_client(p_org uuid,p_company text,p_email text)
returns uuid language plpgsql stable security definer set search_path='' as $$
declare existing uuid; company_name text:=nullif(btrim(p_company),'');
begin
  if company_name is null then return public.crm_find_contact_client(p_org,p_email); end if;
  select (array_agg(c.id))[1] into existing from public.crm_clients c
    where c.organization_id=p_org and c.kind='company' and lower(c.name)=lower(company_name)
    having count(*)=1;
  return existing;
end $$;

create function public.crm_enquiry_existing_client(p_enquiry uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare e public.crm_enquiries; matched_client uuid;
begin
  select * into e from public.crm_enquiries where id=p_enquiry;
  if not found or public.crm_org_access(e.organization_id) is not true then
    raise exception 'Enquiry access required.' using errcode='42501';
  end if;

  matched_client:=coalesce(e.client_id,public.crm_match_existing_client(e.organization_id,e.company,e.email));
  return (select jsonb_build_object('id',c.id,'name',c.name) from public.crm_clients c
    where c.id=matched_client and c.organization_id=e.organization_id);
end $$;

revoke all on function public.crm_match_existing_client(uuid,text,text),public.crm_enquiry_existing_client(uuid)
  from public,anon,authenticated;
grant execute on function public.crm_enquiry_existing_client(uuid) to authenticated;

create or replace function public.crm_legacy_client(p_org uuid,p_workspace uuid,p_company text,p_person text,p_email text,p_phone text)
returns uuid language plpgsql security definer set search_path='' as $$
declare client uuid; contact uuid; existing uuid; company text:=nullif(btrim(p_company),'');
begin
  if nullif(btrim(p_person),'') is null and nullif(btrim(p_email),'') is null and company is null and nullif(btrim(p_phone),'') is null then return null; end if;
  existing := public.crm_find_contact_client(p_org,p_email);
  client:=public.crm_match_existing_client(p_org,company,p_email);
  if client is null then
    insert into public.crm_clients(organization_id,workspace_id,kind,name,contact_name,email,phone,created_manually)
    values(p_org,p_workspace,case when company is null then 'individual' else 'company' end,
      left(coalesce(company,nullif(btrim(p_person),''),nullif(btrim(p_email),''),p_phone),160),p_person,nullif(lower(btrim(p_email)),''),p_phone,false)
    returning id into client;
  end if;
  if nullif(btrim(p_email),'') is not null or not exists(select 1 from public.crm_client_contacts where client_id=client) then
    contact:=public.crm_upsert_contact(p_org,coalesce(nullif(btrim(p_person),''),company),p_email,p_phone);
    perform public.crm_attach_contact(client,contact,existing is not null and existing<>client);
  end if;
  return client;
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
    if enquiry.project_id is not null and enquiry.project_workspace_id=p_workspace then
      return enquiry.project_id;
    end if;
    if enquiry.converted_at is not null then
      raise exception 'This enquiry has already been linked to a project.' using errcode='22023';
    end if;
    if enquiry.updated_at is distinct from p_expected then raise exception 'This enquiry changed. Reload before converting.' using errcode='PT409'; end if;
    if enquiry.status='lost' then raise exception 'Reopen this enquiry before converting it.' using errcode='22023'; end if;
    client:=coalesce(enquiry.client_id,p_client);
    if client is null then
      perform pg_advisory_xact_lock(hashtextextended(org::text||':'||coalesce(
        'company:'||nullif(lower(btrim(enquiry.company)),''),
        'email:'||nullif(lower(btrim(enquiry.email)),''),
        enquiry.id::text
      ),93));
      client:=public.crm_legacy_client(org,p_workspace,enquiry.company,enquiry.name,enquiry.email,enquiry.phone);
    end if;
  end if;
  if not exists(select 1 from public.crm_clients c where c.id=client and c.organization_id=org) then
    raise exception 'Choose a client in this studio.' using errcode='42501'; end if;
  select out_project_id into project from public.create_project_with_client(
    p_workspace_id=>p_workspace,p_name=>p_name,p_code=>p_code,p_lead_member_id=>p_lead);
  perform public.save_project_brief_with_approvers(project,p_brief,0,'{}');
  insert into public.crm_project_clients(project_id,client_id,request_id) values(project,client,p_request);
  if p_enquiry is not null then
    update public.crm_enquiries set client_id=client,project_id=project,proposal_managed=(enquiry.status<>'won'),
      converted_at=now(),converted_by=auth.uid(),updated_at=clock_timestamp() where id=p_enquiry;
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(org,p_enquiry,auth.uid(),'converted',jsonb_build_object('projectId',project,'projectName',p_name));
    insert into public.activity_events(workspace_id,project_id,actor_profile_id,actor_kind,event_type,subject_kind,subject_id,subject_label)
      values(p_workspace,project,auth.uid(),'user','crm.enquiry_converted','project',project,'Converted from enquiry '||enquiry.title);
  end if;
  return project;
end $$;

notify pgrst, 'reload schema';
