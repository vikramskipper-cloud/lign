alter table public.crm_enquiries
  add column project_type text check(length(project_type)<=160),
  add column contact_id uuid,
  add column assigned_user_id uuid references public.profiles(id) on delete set null,
  add column creation_request_id uuid,
  add check (contact_id is null or client_id is not null),
  add foreign key(client_id,contact_id) references public.crm_client_contacts(client_id,contact_id) on delete set null (contact_id);
update public.crm_enquiries e set assigned_user_id=m.user_id
  from public.workspace_members m where m.id=e.assigned_member_id and m.status='active';
create unique index crm_enquiry_creation_request on public.crm_enquiries(organization_id,created_by,creation_request_id)
  where creation_request_id is not null;

create function public.crm_clear_unlinked_enquiry_contact()
returns trigger language plpgsql set search_path='' as $$
begin
  if new.client_id is null then new.contact_id:=null; end if;
  return new;
end $$;
create trigger crm_clear_unlinked_enquiry_contact before update of client_id on public.crm_enquiries
  for each row execute function public.crm_clear_unlinked_enquiry_contact();
revoke all on function public.crm_clear_unlinked_enquiry_contact() from public,anon,authenticated;

-- Keep the original budget available to the conversion flow and preserve it as a dated note.
insert into public.crm_history(organization_id,enquiry_id,event,detail,created_at)
  select organization_id,id,'budget_note',jsonb_build_object('body','Estimated budget: '||btrim(budget)),created_at
  from public.crm_enquiries where nullif(btrim(budget),'') is not null;

create function public.crm_enquiry_assignees(p_org uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',coalesce(nullif(p.display_name,''),p.email::text)) order by p.display_name,p.id),'[]')
  from public.organization_members m join public.profiles p on p.id=m.user_id
  where m.organization_id=p_org and m.status='active' and p.status='active' and public.crm_org_access(p_org)
$$;

create function public.crm_enquiry_people(p_org uuid,p_search text default '',p_client uuid default null)
returns jsonb language sql stable security definer set search_path='' as $$
  with matches as materialized (
    select c.id,c.name,c.kind from public.crm_clients c where c.organization_id=p_org and public.crm_org_access(p_org)
      and (c.id=p_client or (p_client is null and strpos(lower(c.name),lower(btrim(p_search)))>0))
    order by c.name,c.id limit 16
  ), contacts as (
    select c.id as "clientId",c.name as "clientName",c.kind as "clientKind",t.id,t.name,t.email,l.is_primary
    from public.crm_client_contacts l join public.crm_contacts t on t.id=l.contact_id
    join public.crm_clients c on c.id=l.client_id
    where c.organization_id=p_org and public.crm_org_access(p_org) and (
      (p_client is not null and c.id=p_client) or
      (p_client is null and length(btrim(p_search))>0 and strpos(lower(concat_ws(' ',t.name,t.email)),lower(btrim(p_search)))>0))
    order by l.is_primary desc,t.name,t.id,c.id limit 40
  )
  select jsonb_build_object('clients',coalesce((select jsonb_agg(to_jsonb(c)||jsonb_build_object('contactCount',
    (select count(*) from public.crm_client_contacts l where l.client_id=c.id)) order by c.name,c.id) from matches c),'[]'),
    'contacts',coalesce((select jsonb_agg(to_jsonb(t) order by t.is_primary desc,t.name,t.id,t."clientId") from contacts t),'[]'))
$$;

create function public.crm_create_enquiry(p_org uuid,p_data jsonb,p_request uuid)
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

revoke all on function public.crm_enquiry_assignees(uuid),public.crm_enquiry_people(uuid,text,uuid),
  public.crm_create_enquiry(uuid,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.crm_enquiry_assignees(uuid),public.crm_enquiry_people(uuid,text,uuid),
  public.crm_create_enquiry(uuid,jsonb,uuid) to authenticated;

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
  if source_value not in ('form','manual','call','email','referral','walk_in','website','other') then source_value:='other'; end if;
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


create or replace function public.crm_list(p_org uuid,p_workspace uuid,p_tab text,p_search text,p_status text,p_assignee text,p_due date,p_page integer)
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
      or (p_assignee='mine' and coalesce(e.assigned_user_id,m.user_id)=auth.uid()) or coalesce(e.assigned_user_id,m.user_id)::text=p_assignee or e.assigned_member_id::text=p_assignee)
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


create or replace function public.crm_notify_enquiry(p_enquiry uuid,p_event text)
returns void language plpgsql security definer set search_path='' as $$
declare
  e public.crm_enquiries; workspace uuid; source uuid; recipient uuid; recipients uuid[]; actor uuid:=auth.uid();
begin
  select * into e from public.crm_enquiries where id=p_enquiry;
  if not found or public.crm_module_enabled(e.organization_id) is not true then return; end if;
  workspace:=coalesce(e.workspace_id,(select w.id from public.workspaces w where w.organization_id=e.organization_id and w.status='active' order by w.id limit 1));
  if workspace is null then return; end if;
  recipient:=coalesce(e.assigned_user_id,(select m.user_id from public.workspace_members m
    where m.id=e.assigned_member_id and m.status='active'));
  select array_agg(om.user_id) into recipients
  from public.organization_members om join public.organizations o on o.id=om.organization_id
  where om.organization_id=e.organization_id and om.status='active'
    and (om.role in ('admin','owner') or o.settings->>'crm_access'='all_members')
    and (om.user_id=recipient or (p_event='crm.enquiry_received' and recipient is null and om.role in ('owner','admin')))
    and (p_event<>'crm.enquiry_assigned' or om.user_id is distinct from actor);
  if coalesce(cardinality(recipients),0)=0 then return; end if;
  insert into public.activity_events(workspace_id,actor_profile_id,actor_kind,event_type,subject_kind,subject_id,subject_label)
    values(workspace,actor,case when actor is null then 'system' else 'user' end,p_event,'crm_enquiry',e.id,'Enquiry update') returning id into source;
  insert into public.notifications(workspace_id,recipient_profile_id,source_event_id,event_type,notification_type,category,subject_kind,subject_id,subject_label,payload)
    select workspace,u,source,p_event,p_event,case when p_event='crm.follow_up_due' then 'deadlines' else 'assigned_to_me' end,
      'crm_enquiry',e.id,e.title,jsonb_build_object('object_name',e.title,'deep_link',jsonb_build_object('kind','crm_enquiry','id',e.id,'workspace_id',workspace))
    from unnest(recipients) u;
end $$;
create or replace function public.crm_emit_enquiry_notifications()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' and new.intake_channel='form' then
    perform public.crm_notify_enquiry(new.id,'crm.enquiry_received');
  elsif (new.assigned_user_id is not null or new.assigned_member_id is not null) and
    (tg_op='INSERT' or (old.assigned_user_id,old.assigned_member_id) is distinct from (new.assigned_user_id,new.assigned_member_id)) then
    perform public.crm_notify_enquiry(new.id,'crm.enquiry_assigned');
  end if;
  return new;
end $$;
drop trigger crm_emit_enquiry_notifications on public.crm_enquiries;
create trigger crm_emit_enquiry_notifications after insert or update of assigned_member_id,assigned_user_id on public.crm_enquiries
  for each row execute function public.crm_emit_enquiry_notifications();

create or replace function public.crm_enqueue_follow_ups()
returns void language plpgsql security definer set search_path='' as $$
declare record_id uuid;
begin
  if not pg_try_advisory_xact_lock(2026120912) then return; end if;
  for record_id in select e.id from public.crm_enquiries e join public.organizations o on o.id=e.organization_id
    left join public.workspace_members w on w.id=e.assigned_member_id and w.status='active'
    where coalesce(e.assigned_user_id,w.user_id) is not null and e.status not in ('won','lost') and public.crm_module_enabled(o.id)
    and e.follow_up_on=(now() at time zone coalesce(o.settings->'regional'->>'timeZone','UTC'))::date
    and not exists(select 1 from public.notifications n where n.subject_id=e.id and n.recipient_profile_id=coalesce(e.assigned_user_id,w.user_id)
      and n.event_type='crm.follow_up_due' and (n.created_at at time zone coalesce(o.settings->'regional'->>'timeZone','UTC'))::date=e.follow_up_on)
  loop
    perform public.crm_notify_enquiry(record_id,'crm.follow_up_due');
  end loop;
end $$;

notify pgrst, 'reload schema';
