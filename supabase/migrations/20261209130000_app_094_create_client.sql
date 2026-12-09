-- A company can start without a contact. Once contacts exist, exactly one is primary.
create or replace function public.crm_check_primary_contact()
returns trigger language plpgsql security definer set search_path='' as $$
declare client uuid;
begin
  if tg_table_name='crm_clients' then client:=new.id;
  elsif tg_op='DELETE' then client:=old.client_id;
  else client:=new.client_id;
  end if;
  if exists(select 1 from public.crm_client_contacts l where l.client_id=client)
     and not exists(select 1 from public.crm_client_contacts l where l.client_id=client and l.is_primary) then
    raise exception 'A client with contacts must have one primary contact.' using errcode='23514';
  end if;
  return null;
end $$;

create function public.crm_normalize_client_name(p_name text)
returns text language sql immutable set search_path='' as $$
  select regexp_replace(
    regexp_replace(btrim(regexp_replace(lower(p_name),'[^[:alnum:]]+',' ','g')),
      '[[:space:]]+((p[[:space:]]*v[[:space:]]*t[[:space:]]+)?l[[:space:]]*t[[:space:]]*d|l[[:space:]]*l[[:space:]]*c|i[[:space:]]*n[[:space:]]*c)$',''),
    '[[:space:]]+','','g')
$$;

create function public.crm_client_duplicate(p_org uuid,p_name text,p_email text,p_client uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  matched record;
  normalized text:=public.crm_normalize_client_name(p_name);
begin
  if public.crm_org_access(p_org) is not true then raise exception 'CRM access required' using errcode='42501'; end if;
  if nullif(btrim(p_email),'') is not null then
    select t.id as contact_id,t.name as contact_name,t.email,c.id as client_id,c.name as client_name,c.kind as client_kind
      into matched
      from public.crm_contacts t
      left join public.crm_client_contacts l on l.contact_id=t.id
      left join public.crm_clients c on c.id=l.client_id and c.organization_id=p_org
      where t.organization_id=p_org and t.email=lower(btrim(p_email))
      order by (l.client_id is not distinct from p_client) desc,l.needs_review,l.is_primary desc,c.id limit 1;
    if found then
      return jsonb_build_object('kind','email','contactId',matched.contact_id,'contactName',matched.contact_name,'email',matched.email,
        'clientId',matched.client_id,'clientName',matched.client_name,'clientKind',matched.client_kind);
    end if;
  end if;
  if p_client is not null or nullif(btrim(p_name),'') is null then return null; end if;
  select c.id,c.name,c.kind into matched from public.crm_clients c where c.organization_id=p_org and
    (lower(c.name)=lower(btrim(p_name)) or (normalized<>'' and public.crm_normalize_client_name(c.name)=normalized))
    order by (lower(c.name)=lower(btrim(p_name))) desc,c.created_at,c.id limit 1;
  if not found then return null; end if;
  return jsonb_build_object('kind','name','clientId',matched.id,'clientName',matched.name,'clientKind',matched.kind,'contactCount',
    (select count(*) from public.crm_client_contacts l where l.client_id=matched.id));
end $$;

-- Create and link the client in the same transaction when starting from an enquiry.
create function public.crm_create_client(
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

    insert into public.crm_clients(organization_id,workspace_id,kind,name,created_by)
      values(p_org,p_workspace,kind_value,name_value,auth.uid()) returning id into client;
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

-- Stage the contact for an invite without granting project access or altering other client links.
create function public.crm_add_invite_contact(p_org uuid,p_client uuid,p_data jsonb,p_existing_contact uuid default null)
returns text language plpgsql security definer set search_path='' as $$
declare
  contact uuid:=p_existing_contact;
  name_value text:=nullif(btrim(p_data->>'name'),'');
  email_value text:=nullif(lower(btrim(p_data->>'email')),'');
  phone_value text:=nullif(btrim(p_data->>'phone'),'');
begin
  if public.crm_org_access(p_org) is not true or not exists(select 1 from public.crm_clients c
    where c.id=p_client and c.organization_id=p_org) then
    raise exception 'CRM access required' using errcode='42501';
  end if;
  if contact is not null then
    select t.email into email_value from public.crm_contacts t where t.id=contact and t.organization_id=p_org;
    if not found then raise exception 'Contact access required' using errcode='42501'; end if;
  elsif name_value is null or length(name_value)>160 or length(phone_value)>40 then
    raise exception 'Enter a valid contact name and phone.' using errcode='22023';
  end if;
  if email_value is null or length(email_value)>254 or email_value !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'Enter a valid email address to invite this contact.' using errcode='22023';
  end if;
  if contact is null then contact:=public.crm_upsert_contact(p_org,name_value,email_value,phone_value); end if;
  perform public.crm_attach_contact(p_client,contact);
  return email_value;
end $$;

revoke all on function public.crm_normalize_client_name(text),public.crm_client_duplicate(uuid,text,text,uuid),
  public.crm_create_client(uuid,uuid,jsonb,uuid,timestamptz,uuid),public.crm_add_invite_contact(uuid,uuid,jsonb,uuid) from public,anon;
grant execute on function public.crm_client_duplicate(uuid,text,text,uuid),
  public.crm_create_client(uuid,uuid,jsonb,uuid,timestamptz,uuid),public.crm_add_invite_contact(uuid,uuid,jsonb,uuid) to authenticated;

-- Preserve one primary when the destination company has no contact yet.
create or replace function public.crm_manage_record(p_org uuid,p_kind text,p_id uuid,p_action text,p_target uuid default null)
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
        select p_target,source.contact_id,source.is_primary and not exists(
          select 1 from public.crm_client_contacts target where target.client_id=p_target),false
        from public.crm_client_contacts source where source.client_id=p_id on conflict do nothing;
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

notify pgrst, 'reload schema';
