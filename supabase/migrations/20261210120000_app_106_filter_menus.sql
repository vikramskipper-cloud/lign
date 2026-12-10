-- Filter the full result before counting or paginating. Keep the existing RPC
-- signatures for clients still running the previous deployment.
create or replace function public.crm_list_filtered(p_org uuid,p_workspace uuid,p_tab text,p_search text,p_status text,p_assignee text,p_due date,p_page integer,p_sources text[])
returns jsonb language sql stable set search_path='' as $$
  with people as materialized (
    select (person->>'id')::uuid as id,person->>'name' as name
    from jsonb_array_elements(public.crm_enquiry_assignees(p_org)) person where p_tab='enquiries'
  ), records as materialized (
    select to_jsonb(e)||jsonb_build_object('assignee_name',person.name,
      'assignee_user_id',coalesce(e.assigned_user_id,m.user_id)) as row,e.updated_at as sort_date,e.id
    from public.crm_enquiries e left join lateral (
      select m.user_id from public.workspace_members m where m.id=e.assigned_member_id and m.status='active' limit 1
    ) m on true
    left join people person on person.id=coalesce(e.assigned_user_id,m.user_id)
    where p_tab='enquiries' and e.organization_id=p_org and (p_workspace is null or e.workspace_id=p_workspace)
      and (p_status='' or e.status=p_status) and (p_assignee='' or (p_assignee='unassigned' and coalesce(e.assigned_user_id,m.user_id) is null)
      or (p_assignee in ('mine','me') and coalesce(e.assigned_user_id,m.user_id)=auth.uid()) or coalesce(e.assigned_user_id,m.user_id)::text=p_assignee or e.assigned_member_id::text=p_assignee)
      and (coalesce(cardinality(p_sources),0)=0 or
        (case when e.source='form' then 'website'
              when e.source in ('call','email','whatsapp','referral','walk_in','website') then e.source
              else 'other' end)=any(p_sources))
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
    || case when p_tab='enquiries' then jsonb_build_object('values',coalesce((
      select jsonb_agg(v order by v.currency) from (
        select row->>'currency' as currency,sum((row->>'estimated_value')::numeric) as amount
        from records where row->>'estimated_value' is not null group by row->>'currency'
      ) v
    ),'[]')) else '{}'::jsonb end
$$;

revoke all on function public.crm_list_filtered(uuid,uuid,text,text,text,text,date,integer,text[]) from public,anon,authenticated;
grant execute on function public.crm_list_filtered(uuid,uuid,text,text,text,text,date,integer,text[]) to authenticated,service_role;

create or replace function public.crm_list(p_org uuid,p_workspace uuid,p_tab text,p_search text,p_status text,p_assignee text,p_due date,p_page integer)
returns jsonb language sql stable set search_path='' as $$
  select public.crm_list_filtered(p_org,p_workspace,p_tab,p_search,p_status,p_assignee,p_due,p_page,null)
$$;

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
    or source_value not in ('call','email','whatsapp','referral','walk_in','website','other') then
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

create or replace function public.crm_save_enquiry(p_workspace uuid,p_id uuid,p_data jsonb,p_expected timestamptz default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  old_record public.crm_enquiries; org uuid; enquiry uuid; linked_client uuid;
  assigned_user uuid;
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
  if p_data ? 'assigned_user_id' and (p_data->>'assigned_user_id' is not null or assignee is null) then
    assigned_user:=nullif(p_data->>'assigned_user_id','')::uuid;
    if assigned_user is not null and not exists(select 1 from public.organization_members om
       where om.organization_id=org and om.user_id=assigned_user and om.status='active') then
      raise exception 'Choose an active studio member.' using errcode='22023';
    end if;
    select m.id into assignee from public.workspace_members m where m.workspace_id=p_workspace
      and m.user_id=assigned_user and m.status='active';
  elsif assignee is not null then
    select m.user_id into assigned_user from public.workspace_members m
      join public.organization_members om on om.organization_id=org and om.user_id=m.user_id and om.status='active'
      where m.id=assignee and m.workspace_id=p_workspace and m.status='active';
    if not found then raise exception 'Choose an active workspace member.' using errcode='22023'; end if;
  end if;
  linked_client:=case when p_data ? 'client_id' then nullif(p_data->>'client_id','')::uuid else old_record.client_id end;
  if linked_client is not null and not exists(select 1 from public.crm_clients c where c.id=linked_client and c.organization_id=org) then
    raise exception 'Choose a client in this studio.' using errcode='22023';
  end if;
  if old_record.converted_at is not null then stage:='won'; linked_client:=old_record.client_id; p_workspace:=old_record.workspace_id; end if;
  if old_record.intake_channel='form' then source_value:='form'; end if;
  if source_value not in ('form','manual','call','email','whatsapp','referral','walk_in','website','other') then source_value:='other'; end if;
  if stage not in ('new','contacted','proposal_sent','won','lost') or coalesce(length(title_value),0) not between 1 and 120
    or (stage='lost' and (reason is null or length(reason)>500)) then
    raise exception 'Provide a title, valid stage and a short reason when marking an enquiry Lost.' using errcode='22023';
  end if;
  if p_id is null then
    insert into public.crm_enquiries(organization_id,workspace_id,title,status,name,company,email,phone,requirements,budget,timeline,
      source,notes,follow_up_on,assigned_member_id,assigned_user_id,client_id,lost_reason,estimated_value,currency,created_by)
    values(org,p_workspace,title_value,stage,btrim(p_data->>'name'),nullif(btrim(p_data->>'company'),''),
      nullif(lower(btrim(p_data->>'email')),''),nullif(btrim(p_data->>'phone'),''),coalesce(p_data->>'requirements',''),
      nullif(btrim(p_data->>'budget'),''),nullif(btrim(p_data->>'timeline'),''),source_value,coalesce(p_data->>'notes',''),
      nullif(p_data->>'follow_up_on','')::date,assignee,assigned_user,linked_client,reason,nullif(p_data->>'estimated_value','')::numeric,
      nullif(upper(btrim(p_data->>'currency')),''),auth.uid()) returning id into enquiry;
  else
    update public.crm_enquiries set workspace_id=p_workspace,title=title_value,status=stage,name=btrim(p_data->>'name'),
      company=nullif(btrim(p_data->>'company'),''),email=nullif(lower(btrim(p_data->>'email')),''),phone=nullif(btrim(p_data->>'phone'),''),
      requirements=coalesce(p_data->>'requirements',''),budget=nullif(btrim(p_data->>'budget'),''),timeline=nullif(btrim(p_data->>'timeline'),''),
      source=source_value,notes=coalesce(p_data->>'notes',''),follow_up_on=nullif(p_data->>'follow_up_on','')::date,
      assigned_member_id=assignee,assigned_user_id=assigned_user,client_id=linked_client,
      contact_id=case when old_record.client_id is not distinct from linked_client then old_record.contact_id end,lost_reason=reason,estimated_value=nullif(p_data->>'estimated_value','')::numeric,
      currency=nullif(upper(btrim(p_data->>'currency')),''),updated_at=clock_timestamp() where id=p_id returning id into enquiry;
  end if;
  return enquiry;
end $$;

create or replace function public.list_studio_projects_filtered(
  p_org_id uuid,p_workspace_id uuid,p_status text,p_search text,p_page integer,p_lead uuid,p_type text
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  page_size constant integer := 15;
  requested_page integer := greatest(coalesce(p_page, 1), 1);
  needle text := lower(btrim(coalesce(p_search, '')));
  result jsonb;
begin
  if auth.uid() is null or not public.lign_is_org_member(p_org_id) then
    raise exception 'Organisation access required.' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('active', 'on_hold', 'closed', 'all', 'archived') then
    raise exception 'Unknown project status.' using errcode = '22023';
  end if;

  with visible_workspaces as materialized (
    select w.id, w.name from public.workspaces w
    where w.organization_id = p_org_id and w.status = 'active'
      and public.lign_is_workspace_member(w.id)
  ), visible as materialized (
    select p.id, p.name, p.code, p.workspace_id, w.name as workspace_name, p.updated_at,
      case when p.archived_at is not null then 'archived' else p.status end as status,
      lead.id as lead_id,lead.name as lead_name,b.document->'disciplines' as disciplines
    from public.projects p
    join public.workspaces w on w.id = p.workspace_id
    left join public.project_briefs b on b.project_id=p.id
    left join lateral (
      select coalesce(wm.user_id,s.user_id,s.id) as id,
        coalesce(nullif(pr.display_name,''),nullif(s.display_name,''),pr.email::text,s.email::text,'Project lead') as name
      from public.project_participants pp
      left join public.workspace_members wm on wm.id=pp.workspace_member_id and wm.status='active'
      left join public.stakeholders s on s.id=pp.stakeholder_id and s.status='active'
      left join public.profiles pr on pr.id=coalesce(wm.user_id,s.user_id)
      where pp.project_id=p.id and pp.status='active' and pp.role='lead'
        and coalesce(wm.user_id,s.user_id,s.id) is not null
      order by pp.added_at,pp.id
      limit 1
    ) lead on true
    where w.organization_id = p_org_id and w.status = 'active'
      and (p_workspace_id is null or p.workspace_id = p_workspace_id)
      and public.lign_has_capability(p.id, p.workspace_id, 'project.view')
      and ((p.archived_at is null and p.status <> 'archived')
        or public.lign_has_capability(p.id, p.workspace_id, 'project.archive'))
  ), matching as materialized (
    select id,name,code,workspace_id,workspace_name,updated_at,status from visible
    where (needle='' or strpos(lower(name || ' ' || coalesce(code,'')),needle)>0)
      and (p_lead is null or lead_id=p_lead)
      and (nullif(p_type,'') is null or disciplines ? p_type)
  ), counts as (
    select count(*) filter (where status in ('draft', 'active')) as active,
      count(*) filter (where status = 'on_hold') as on_hold,
      count(*) filter (where status = 'closed') as closed,
      count(*) filter (where status <> 'archived') as "all",
      count(*) filter (where status = 'archived') as archived
    from matching
  ), selected as (
    select to_jsonb(counts) as totals, (to_jsonb(counts)->>p_status)::integer as total from counts
  ), pagination as (
    select totals, total, greatest(1, (total + page_size - 1) / page_size) as pages,
      least(requested_page, greatest(1, (total + page_size - 1) / page_size)) as page
    from selected
  ), rows as (
    select * from matching
    where case p_status
      when 'active' then status in ('draft', 'active')
      when 'all' then status <> 'archived'
      else status = p_status
    end
    order by updated_at desc, id
    limit page_size offset (select (page - 1) * page_size from pagination)
  )
  select jsonb_build_object(
    'rows', coalesce((select jsonb_agg(to_jsonb(r) order by r.updated_at desc, r.id) from rows r), '[]'),
    'workspaces', coalesce((select jsonb_agg(to_jsonb(w) order by w.name, w.id) from visible_workspaces w), '[]'),
    'filters',jsonb_build_object(
      'leads',coalesce((select jsonb_agg(x order by x.name,x.id) from (
        select distinct lead_id as id,lead_name as name from visible where lead_id is not null
      ) x),'[]'::jsonb),
      'types',coalesce((select jsonb_agg(x.value order by x.value) from (
        select distinct t.value from visible v cross join lateral jsonb_array_elements_text(
          case when jsonb_typeof(v.disciplines)='array' then v.disciplines else '[]'::jsonb end
        ) t
      ) x),'[]'::jsonb)
    ),
    'counts', totals, 'total', total, 'pages', pages, 'page', page
  ) into result from pagination;
  return result;
end;
$$;

revoke all on function public.list_studio_projects_filtered(uuid,uuid,text,text,integer,uuid,text) from public,anon,authenticated;
grant execute on function public.list_studio_projects_filtered(uuid,uuid,text,text,integer,uuid,text) to authenticated,service_role;

create or replace function public.list_studio_projects(
  p_org_id uuid,p_workspace_id uuid default null,p_status text default 'active',p_search text default '',p_page integer default 1
)
returns jsonb language sql stable security definer set search_path='' as $$
  select public.list_studio_projects_filtered(p_org_id,p_workspace_id,p_status,p_search,p_page,null,null)-'filters'
$$;
