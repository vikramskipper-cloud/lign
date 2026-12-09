-- Keep directory eligibility independent of enquiry stage or client activity.
-- Older clients with an ambiguous origin remain visible for compatibility.
alter table public.crm_clients add column created_manually boolean not null default true;

-- Legacy enquiry conversions created the client and converted the enquiry in the same transaction.
update public.crm_clients c
set created_manually=false
where c.created_by is null and exists (
  select 1 from public.crm_enquiries e where e.client_id=c.id and e.converted_at=c.created_at
);

create or replace function public.crm_legacy_client(p_org uuid,p_workspace uuid,p_company text,p_person text,p_email text,p_phone text)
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

create or replace function public.crm_create_client(
  p_org uuid,p_workspace uuid,p_data jsonb,p_enquiry uuid default null,
  p_enquiry_expected timestamptz default null,p_existing_client uuid default null
)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  client uuid:=p_existing_client;
  enquiry public.crm_enquiries;
  contact uuid;
  kind_value text:=p_data->>'kind';
  name_value text:=nullif(btrim(p_data->>'name'),'');
  contact_name text:=nullif(btrim(p_data->>'contact_name'),'');
  email_value text:=nullif(lower(btrim(p_data->>'email')),'');
  phone_value text:=nullif(btrim(p_data->>'phone'),'');
begin
  if public.crm_org_access(p_org) is not true then raise exception 'CRM access required' using errcode='42501'; end if;
  if p_workspace is not null and not exists(select 1 from public.workspaces w
    where w.id=p_workspace and w.organization_id=p_org and w.status='active') then
    raise exception 'Choose a workspace in this studio.' using errcode='22023';
  end if;
  if p_enquiry is not null then
    select * into enquiry from public.crm_enquiries e where e.id=p_enquiry and e.organization_id=p_org for update;
    if not found then raise exception 'Enquiry access required' using errcode='42501'; end if;
    if enquiry.updated_at is distinct from p_enquiry_expected or enquiry.client_id is not null or enquiry.converted_at is not null then
      raise exception 'This enquiry changed. Reload and try again.' using errcode='PT409';
    end if;
  end if;
  if client is not null then
    if p_enquiry is null or not exists(select 1 from public.crm_clients c where c.id=client and c.organization_id=p_org) then
      raise exception 'Choose a client in this studio.' using errcode='22023';
    end if;
  else
    if kind_value is null or kind_value not in ('company','individual') or name_value is null or length(name_value)>160
      or (kind_value='company' and length(contact_name)>120) or length(phone_value)>40 then
      raise exception 'Enter a valid client name and contact details.' using errcode='22023';
    end if;
    if email_value is not null and (length(email_value)>254 or email_value !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') then
      raise exception 'Enter a valid email address.' using errcode='22023';
    end if;

    insert into public.crm_clients(organization_id,workspace_id,kind,name,created_by,created_manually)
      values(p_org,p_workspace,kind_value,name_value,auth.uid(),p_enquiry is null) returning id into client;
    if kind_value='individual' or coalesce(contact_name,email_value,phone_value) is not null then
      if kind_value='individual' then contact_name:=name_value;
      else contact_name:=coalesce(contact_name,email_value,name_value); end if;
      contact:=public.crm_upsert_contact(p_org,contact_name,email_value,phone_value);
      perform public.crm_attach_contact(client,contact);
    end if;
  end if;
  if p_enquiry is not null then
    update public.crm_enquiries set client_id=client,updated_at=clock_timestamp() where id=p_enquiry;
  end if;
  return client;
end $$;

notify pgrst, 'reload schema';
