-- Validate contacts on manual enquiry creation. Public intake and linked clients use their existing rules.
create or replace function public.crm_create_enquiry(p_org uuid,p_data jsonb,p_request uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  enquiry_id uuid;
  client public.crm_clients;
  contact public.crm_contacts;
  requested_workspace uuid:=nullif(p_data->>'workspace_id','')::uuid;
  requested_client uuid:=nullif(p_data->>'client_id','')::uuid;
  requested_contact uuid:=nullif(p_data->>'contact_id','')::uuid;
  assigned_user uuid:=case when p_data ? 'assigned_user_id' then nullif(p_data->>'assigned_user_id','')::uuid else auth.uid() end;
  assigned_member uuid;
  discipline text:=nullif(p_data->>'project_type','');
  source_value text:=coalesce(p_data->>'source','call');
  title_value text:=btrim(coalesce(p_data->>'title',''));
  contact_name text:=nullif(btrim(p_data->>'name'),'');
  contact_company text:=nullif(btrim(p_data->>'company'),'');
  contact_email text:=nullif(lower(btrim(p_data->>'email')),'');
  contact_phone text:=nullif(btrim(p_data->>'phone'),'');
  studio_currency text;
  phone_digits text;
begin
  if public.crm_org_access(p_org) is not true then raise exception 'CRM access required' using errcode='42501'; end if;
  if p_request is null then raise exception 'A request ID is required.' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('crm:enquiry:'||p_org||':'||p_request,0));
  select id into enquiry_id from public.crm_enquiries where organization_id=p_org and created_by=auth.uid() and creation_request_id=p_request;
  if found then return enquiry_id; end if;
  if requested_workspace is not null and not exists(select 1 from public.workspaces w where w.id=requested_workspace
    and w.organization_id=p_org and w.status='active' and w.archived_at is null) then
    raise exception 'Choose an active workspace in this studio.' using errcode='22023';
  end if;
  if requested_contact is not null and requested_client is null then raise exception 'Choose a client for this contact.' using errcode='22023'; end if;
  if requested_client is null then
    if contact_name is null or contact_name !~ '[[:alpha:]]' or contact_name ~ '[0-9]' then
      raise exception 'Enter the person’s name using letters.' using errcode='22023';
    end if;
    if contact_email is not null and contact_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
      raise exception 'Enter a valid email address.' using errcode='22023';
    end if;
    if contact_phone is not null then
      phone_digits:=regexp_replace(
        regexp_replace(contact_phone,'(ext\.?|x|#)[[:space:]]*[0-9]+$','','i'),'[^0-9]','','g');
      if contact_phone !~* '^\+?[0-9[:space:]().-]+([[:space:]]*(ext\.?|x|#)[[:space:]]*[0-9]+)?$'
        or length(phone_digits) not between 7 and 15 then
        raise exception 'Enter a valid phone number with 7 to 15 digits.' using errcode='22023';
      end if;
    end if;
    if contact_email is null and contact_phone is null and (
      select count(*) from regexp_split_to_table(contact_name,'[[:space:]]+') part where part ~ '[[:alpha:]]'
    ) < 2 then
      raise exception 'Enter a full name, or add an email or phone for someone with one name.' using errcode='22023';
    end if;
  end if;
  if requested_client is not null then
    select * into client from public.crm_clients c where c.id=requested_client and c.organization_id=p_org for share;
    if not found then raise exception 'Choose a client in this studio.' using errcode='22023'; end if;
    if requested_contact is not null then
      select t.* into contact from public.crm_client_contacts l join public.crm_contacts t on t.id=l.contact_id
        where l.client_id=client.id and t.id=requested_contact and t.organization_id=p_org;
      if not found then raise exception 'Choose a contact linked to this client.' using errcode='22023'; end if;
    end if;
    contact_name:=left(coalesce(contact.name,client.name),120);
    contact_company:=case when client.kind='company' then client.name end;
    contact_email:=contact.email;
    contact_phone:=contact.phone;
  end if;
  if assigned_user is not null then
    if not exists(select 1 from public.organization_members m join public.profiles p on p.id=m.user_id and p.status='active'
      where m.organization_id=p_org and m.user_id=assigned_user and m.status='active') then
      raise exception 'Choose an active studio member.' using errcode='22023';
    end if;
    select id into assigned_member from public.workspace_members m
      where m.workspace_id=requested_workspace and m.user_id=assigned_user and m.status='active';
  end if;
  if discipline is not null and not (public.crm_website_form_disciplines(p_org) ? discipline) then
    raise exception 'Choose a project type enabled for this studio.' using errcode='22023';
  end if;
  if contact_name is null or length(title_value) not between 1 and 120
    or source_value not in ('call','email','referral','walk_in','website','other') then
    raise exception 'Add a name, title and valid source.' using errcode='22023';
  end if;
  select coalesce(nullif(o.settings->'regional'->>'currency',''),'USD') into studio_currency from public.organizations o where o.id=p_org;
  insert into public.crm_enquiries(organization_id,workspace_id,client_id,contact_id,title,status,name,company,email,phone,
    requirements,project_type,estimated_value,currency,follow_up_on,source,assigned_member_id,assigned_user_id,timeline,created_by,creation_request_id)
    values(p_org,requested_workspace,requested_client,requested_contact,title_value,'new',contact_name,contact_company,contact_email,contact_phone,
      btrim(coalesce(p_data->>'requirements','')),discipline,nullif(p_data->>'estimated_value','')::numeric,studio_currency,
      nullif(p_data->>'follow_up_on','')::date,source_value,assigned_member,assigned_user,nullif(btrim(p_data->>'timeline'),''),auth.uid(),p_request)
    returning id into enquiry_id;
  return enquiry_id;
end $$;
