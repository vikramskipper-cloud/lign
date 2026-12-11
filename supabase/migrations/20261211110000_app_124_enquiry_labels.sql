-- Keep stored titles searchable and accept explicit titles from older callers.
-- Current CRM screens identify an enquiry by the contact or company and its context.
create function public.crm_enquiry_label(p_enquiry public.crm_enquiries)
returns text language sql stable set search_path='' as $$
  select concat_ws(' · ',
    coalesce(nullif(btrim(p_enquiry.company),''),nullif(btrim(p_enquiry.name),''),'Enquiry'),
    coalesce(nullif(btrim(p_enquiry.intake_location),''),case when length(needs)>64 then rtrim(left(needs,63))||'…' else nullif(needs,'') end),
    coalesce(nullif(btrim(p_enquiry.intake_project_type),''),
      public.crm_website_form_disciplines(p_enquiry.organization_id)->>p_enquiry.project_type))
  from (select regexp_replace(btrim(p_enquiry.requirements),'[[:space:]]+',' ','g') as needs) context
$$;

revoke all on function public.crm_enquiry_label(public.crm_enquiries) from public,anon,authenticated;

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
  title_value:=coalesce(nullif(title_value,''),left(coalesce(contact_company,contact_name),120));
  if contact_name is null or length(title_value) not between 1 and 120
    or source_value not in ('call','email','whatsapp','referral','walk_in','website','other') then
    raise exception 'Enter a name and a valid enquiry source. Keep any supplied label to 120 characters.' using errcode='22023';
  end if;
  select coalesce(nullif(o.settings->'regional'->>'currency',''),'USD') into studio_currency from public.organizations o where o.id=p_org;
  insert into public.crm_enquiries(organization_id,workspace_id,client_id,contact_id,title,status,name,company,email,phone,
    requirements,project_type,estimated_value,currency,follow_up_on,source,assigned_member_id,assigned_user_id,timeline,created_by,creation_request_id,intake_location)
    values(p_org,requested_workspace,requested_client,requested_contact,title_value,'new',contact_name,contact_company,contact_email,contact_phone,
      btrim(coalesce(p_data->>'requirements','')),discipline,nullif(p_data->>'estimated_value','')::numeric,studio_currency,
      nullif(p_data->>'follow_up_on','')::date,source_value,assigned_member,assigned_user,nullif(btrim(p_data->>'timeline'),''),auth.uid(),p_request,nullif(btrim(p_data->>'location'),''))
    returning id into enquiry_id;
  return enquiry_id;
end $$;

create or replace function public.crm_save_enquiry(p_workspace uuid,p_id uuid,p_data jsonb,p_expected timestamptz default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  old_record public.crm_enquiries; org uuid; enquiry uuid; linked_client uuid;
  assigned_user uuid;
  reopening boolean:=false;
  previous_open_stage text;
  next_action text:=nullif(btrim(p_data->>'next_follow_up_action'),'');
  next_date date:=nullif(p_data->>'follow_up_on','')::date;
  discipline text;
  close_linked_project boolean:=coalesce((p_data->>'close_linked_project')::boolean,false);
  next_phone text:=nullif(btrim(p_data->>'phone'),'');
  assignee uuid:=nullif(p_data->>'assigned_member_id','')::uuid;
  stage text:=coalesce(p_data->>'status','new');
  reason text:=nullif(btrim(p_data->>'lost_reason'),'');
  source_value text:=lower(coalesce(p_data->>'source','manual'));
  title_value text:=nullif(btrim(p_data->>'title'),'');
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
  if p_id is not null and not (p_data ? 'assigned_user_id' or p_data ? 'assigned_member_id') then
    assigned_user:=coalesce(old_record.assigned_user_id,
      (select user_id from public.workspace_members where id=old_record.assigned_member_id));
    select m.id into assignee from public.workspace_members m where m.workspace_id=p_workspace
      and m.user_id=assigned_user and m.status='active';
  elsif p_data ? 'assigned_user_id' and (p_data->>'assigned_user_id' is not null or assignee is null) then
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
  if (old_record.status='lost' and stage in ('reopen','new','contacted','scoping','proposal_sent'))
    or (old_record.status='won' and stage='reopen' and old_record.converted_at is null) then
    select h.detail->>'from' into previous_open_stage
    from public.crm_history h
    where h.enquiry_id=p_id and h.event='stage_changed'
      and h.detail->>'to'=old_record.status
      and h.detail->>'from' in ('new','contacted','scoping','proposal_sent')
    order by h.id desc limit 1;
    stage:=coalesce(previous_open_stage,'new');
    reason:=null;
    reopening:=true;
    if not coalesce((p_data->>'reschedule_on_reopen')::boolean,false) then
      next_date:=null;
      next_action:=null;
    end if;
  elsif stage='reopen' then
    raise exception 'Reopen an enquiry marked Lost or an unconverted enquiry marked Won.' using errcode='22023';
  end if;
  if old_record.converted_at is not null then
    linked_client:=old_record.client_id;
    p_workspace:=old_record.workspace_id;
    if not old_record.proposal_managed then
      stage:='won';
    elsif reopening and old_record.project_id is not null then
      if not exists(select 1 from public.projects p where p.id=old_record.project_id
        and p.status not in ('closed','archived') and p.archived_at is null) then
        raise exception 'Reopen the linked project before reopening this enquiry.' using errcode='22023';
      end if;
      if exists(select 1 from public.project_proposals p where p.project_id=old_record.project_id and p.status='accepted') then
        stage:='won';
      elsif stage='proposal_sent' or exists(select 1 from public.proposal_revisions r where r.project_id=old_record.project_id) then
        stage:='proposal_sent';
      else
        stage:='scoping';
      end if;
    elsif stage is distinct from old_record.status then
      if not reopening and (old_record.status='won' or stage<>'lost') then
        raise exception 'The linked project proposal controls this enquiry stage.' using errcode='22023';
      end if;
    end if;
  end if;
  if close_linked_project then
    if stage<>'lost' or old_record.status in ('won','lost') or not coalesce(old_record.proposal_managed,false)
      or old_record.project_id is null then
      raise exception 'Close the project when marking an open linked enquiry as lost.' using errcode='22023';
    end if;
    perform public.crm_change_linked_project_status(old_record.project_id,'closed');
  end if;
  if old_record.intake_channel='form' then source_value:='form'; end if;
  if source_value not in ('form','manual','call','email','whatsapp','referral','walk_in','website','other') then source_value:='other'; end if;
  title_value:=coalesce(title_value,nullif(old_record.title,''),
    left(coalesce(nullif(btrim(p_data->>'company'),''),nullif(btrim(p_data->>'name'),'')),120));
  if stage not in ('new','contacted','scoping','proposal_sent','won','lost') or coalesce(length(title_value),0) not between 1 and 120
    or (stage='lost' and (reason is null or length(reason)>500)) then
    raise exception 'Enter a contact name, a valid stage and a short reason when marking an enquiry Lost.' using errcode='22023';
  end if;
  if p_id is not null and stage not in ('won','lost')
    and next_date is distinct from old_record.follow_up_on and next_date<public.crm_studio_today(org) then
    raise exception 'Choose a follow-up date today or later.' using errcode='22023';
  end if;
  if length(next_action)>160 then raise exception 'Keep the next action to 160 characters.' using errcode='22023'; end if;
  discipline:=case when p_data ? 'project_type' then nullif(p_data->>'project_type','') else old_record.project_type end;
  if discipline is distinct from old_record.project_type and discipline is not null
    and not (public.crm_website_form_disciplines(org) ? discipline) then
    raise exception 'Choose an available project type.' using errcode='22023';
  end if;
  if next_phone is not null and (p_id is null or next_phone is distinct from old_record.phone)
    and (next_phone !~ '^\+?[0-9 .()\-]+( ext\. [0-9]{1,6})?$'
      or length(regexp_replace(split_part(next_phone,' ext. ',1),'[^0-9]','','g')) not between 7 and 15) then
    raise exception 'Enter a valid phone number with its country code.' using errcode='22023';
  end if;
  if p_id is null then
    insert into public.crm_enquiries(organization_id,workspace_id,title,status,name,company,email,phone,requirements,budget,timeline,
      source,notes,follow_up_on,assigned_member_id,assigned_user_id,client_id,lost_reason,estimated_value,currency,created_by,intake_location,project_type)
    values(org,p_workspace,title_value,stage,btrim(p_data->>'name'),nullif(btrim(p_data->>'company'),''),
      nullif(lower(btrim(p_data->>'email')),''),nullif(btrim(p_data->>'phone'),''),coalesce(p_data->>'requirements',''),
      nullif(btrim(p_data->>'budget'),''),nullif(btrim(p_data->>'timeline'),''),source_value,coalesce(p_data->>'notes',''),
      nullif(p_data->>'follow_up_on','')::date,assignee,assigned_user,linked_client,reason,nullif(p_data->>'estimated_value','')::numeric,
      nullif(upper(btrim(p_data->>'currency')),''),auth.uid(),nullif(btrim(p_data->>'location'),''),discipline) returning id into enquiry;
  else
    update public.crm_enquiries set workspace_id=p_workspace,title=title_value,status=stage,name=btrim(p_data->>'name'),
      company=nullif(btrim(p_data->>'company'),''),email=nullif(lower(btrim(p_data->>'email')),''),phone=nullif(btrim(p_data->>'phone'),''),
      requirements=coalesce(p_data->>'requirements',''),budget=nullif(btrim(p_data->>'budget'),''),timeline=nullif(btrim(p_data->>'timeline'),''),
      source=source_value,notes=coalesce(p_data->>'notes',''),
      follow_up_on=next_date,
      next_follow_up_action=case when next_date is not null then
        case when p_data ? 'next_follow_up_action' then next_action
          when not reopening then old_record.next_follow_up_action end
      end,
      assigned_member_id=assignee,assigned_user_id=assigned_user,client_id=linked_client,
      contact_id=case when old_record.client_id is not distinct from linked_client then old_record.contact_id end,lost_reason=reason,estimated_value=nullif(p_data->>'estimated_value','')::numeric,
      currency=nullif(upper(btrim(p_data->>'currency')),''),
      project_type=discipline,
      intake_project_type=case when discipline is not distinct from old_record.project_type then old_record.intake_project_type
        else public.crm_website_form_disciplines(org)->>discipline end,
      intake_location=case when p_data ? 'location' then nullif(btrim(p_data->>'location'),'') else old_record.intake_location end,
      updated_at=clock_timestamp() where id=p_id returning id into enquiry;
    if not reopening and stage not in ('won','lost') and next_date is not null
      and old_record.assigned_user_id is null and old_record.assigned_member_id is null
      and (next_date is distinct from old_record.follow_up_on
        or (p_data ? 'next_follow_up_action' and next_action is distinct from old_record.next_follow_up_action)) then
      perform public.crm_pick_up_enquiry(enquiry);
    end if;
  end if;
  return enquiry;
end $$;

create or replace function public.crm_client_details(p_client uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('contacts',coalesce((
    select jsonb_agg(to_jsonb(t)||jsonb_build_object('is_primary',l.is_primary,'needs_review',l.needs_review,'invite_status',public.crm_contact_invite_status(t.id),'projects',coalesce((
      select jsonb_agg(to_jsonb(access)) from (
      select p.id,p.name,pp.role
      from public.stakeholders s join public.project_participants pp on pp.stakeholder_id=s.id and pp.status='active'
      join public.projects p on p.id=pp.project_id where s.crm_contact_id=t.id and p.client_id=c.id
      and s.status in ('active','invited')
      union
      select p.id,p.name,'delivery' from public.final_delivery_guest_recipients g
      join public.stakeholders s on s.id=g.stakeholder_id join public.releases r on r.id=g.release_id
      join public.projects p on p.id=r.project_id where s.crm_contact_id=t.id and p.client_id=c.id
      ) access
    ),'[]'::jsonb)) order by l.is_primary desc,t.name)
    from public.crm_client_contacts l join public.crm_contacts t on t.id=l.contact_id where l.client_id=c.id
  ),'[]'::jsonb),'projects',coalesce((select jsonb_agg(p) from public.crm_related_projects(c.id) p),'[]'::jsonb),
  'enquiries',coalesce((select jsonb_agg(jsonb_build_object('id',e.id,'name',public.crm_enquiry_label(e),'status',e.status))
      from public.crm_enquiries e where e.client_id=c.id),'[]'::jsonb))
  from public.crm_clients c where c.id=p_client and public.crm_org_access(c.organization_id)
$$;

create or replace function public.crm_client_timeline(p_client uuid,p_filter text default 'all',p_page integer default 0)
returns jsonb language sql stable security definer set search_path='' as $$
  with client as materialized (
    select id,organization_id from public.crm_clients where id=p_client and public.crm_org_access(organization_id)
  ), projects as materialized (
    select p.*,'/workspace/'||p.workspace_id||'/project/'||p.id as root from public.projects p join client c on c.id=p.client_id
    where public.lign_has_capability(p.id,p.workspace_id,'project.view')
  ), project_events as (
    select e.id::text as key,e.actor_profile_id as actor,
      case when event.kind='approval.responded' then case e.subject_label
        when 'approved' then 'approval.contact_approved' when 'rejected' then 'approval.contact_rejected' else 'approval.responded' end
      else event.kind end as type,p.id as project_id,p.name as project_name,
      e.occurred_at as at,
      case
        when event.kind='project.created' then p.name
        when event.kind like 'brief.%' then 'Project brief'||coalesce(' V'||br.number,'')
        when event.kind like 'proposal.%' then 'Design proposal'||coalesce(' V'||pr.number,'')
        when v.id is not null then da.name||' V'||v.sequence
        else coalesce(nullif(r.name,''),nullif(e.subject_label,''),p.name)
      end as label,
      p.root||case
        when event.kind like 'brief.%' then '/brief'
        when event.kind like 'proposal.%' then '/proposal'
        when v.id is not null then '/asset/'||da.id||'/v/'||v.id
        when r.id is not null then '/release/'||r.id
        else '/overview' end as path,
      event.kind in ('brief.agreed','brief.approver_responded','brief.changes_requested','proposal.accepted','proposal.changes_requested',
        'approval.approved','approval.rejected','approval.responded') as decision
    from projects p join public.activity_events e on e.project_id=p.id
    cross join lateral (select case when e.event_type='project.updated' then e.payload->>'planning_action' else e.event_type end as kind) event
    left join public.project_brief_revisions br on event.kind like 'brief.%' and br.project_id=p.id
      and (br.id=e.subject_id or br.id::text=e.payload->>'revision_id')
    left join public.proposal_revisions pr on event.kind like 'proposal.%' and pr.project_id=p.id
      and (pr.id=e.subject_id or pr.id::text=coalesce(e.payload->>'revision_id',e.payload->>'subject_id'))
    left join public.approval_responses response on e.subject_kind='approval_response' and response.id=e.subject_id
    left join public.approval_requests a on a.id=case when e.subject_kind='approval_request' then e.subject_id else response.approval_request_id end
      and a.project_id=p.id
    left join public.asset_versions v on v.id=case when e.subject_kind in ('asset_version','version') then e.subject_id else a.version_id end
      and public.lign_can_read_design_version(v.id)
    left join public.design_assets da on da.id=v.design_asset_id and da.project_id=p.id
    left join public.releases r on e.subject_kind='release' and r.id=e.subject_id and r.project_id=p.id
    where event.kind in ('project.created','brief.request_agreement','brief.agreed','brief.approver_responded','brief.changes_requested',
      'proposal.accepted','proposal.changes_requested','proposal.request_acceptance','version.published','version.shared',
      'approval.sent','approval.approved','approval.rejected','approval.responded','release.created','release.finalized','release.released','release.published')
      and (event.kind not like 'approval.%' or v.id is not null)
      and (event.kind not like 'version.%' or v.id is not null)
      and (event.kind not like 'release.%' or public.lign_has_capability(p.id,p.workspace_id,'release.view'))
      and (event.kind<>'approval.responded' or e.subject_label in ('approved','rejected','changes_requested'))
  ), design_shares as (
    select s.id::text as key,s.actor_id as actor,'version.shared'::text as type,p.id as project_id,p.name as project_name,s.created_at as at,
      d.name||' V'||v.sequence as label,p.root||'/asset/'||d.id||'/v/'||v.id as path,false as decision
    from projects p join public.asset_versions v on v.project_id=p.id
    join public.design_assets d on d.id=v.design_asset_id
    join public.design_share_events s on s.version_id=v.id and s.action='shared'
    join public.project_participants pp on pp.id=s.participant_id and pp.stakeholder_id is not null
    where public.lign_can_read_design_version(v.id)
  ), delivered as (
    select p.id::text||':delivered' as key,r.actor as actor,'project.delivered'::text as type,p.id as project_id,p.name as project_name,
      r.released_at as at,p.name as label,p.root||'/delivery' as path,false as decision
    from projects p join lateral (
      select r.released_at,coalesce(r.published_by_profile_id,e.actor_profile_id) as actor from public.releases r
      left join lateral (select a.actor_profile_id from public.activity_events a where a.project_id=p.id and a.subject_kind='release'
        and a.subject_id=r.id and a.event_type in ('release.finalized','release.released','release.published') order by a.occurred_at desc limit 1) e on true
      where r.project_id=p.id and r.release_type='final' and r.status='released'
      order by r.released_at desc nulls last,r.id limit 1
    ) r on r.released_at is not null
    cross join lateral (select public.get_project_scope_milestones(p.id) as milestone) scope
    where (scope.milestone->>'deliveryVisible')::boolean and (
      scope.milestone->>'mode'='legacy' or (scope.milestone->>'mode'='agreed' and
        (scope.milestone->>'issued')::int>0 and (scope.milestone->>'issued')::int=
        (select count(*) from jsonb_array_elements(coalesce(nullif(scope.milestone->'statuses','null'::jsonb),'[]'::jsonb)) s where s->>'status'<>'removed'))
    )
  ), events as (
    select e.*,null::text as body,null::timestamptz as edited,false as pinned from project_events e
    union all
    select e.*,null,null,false from delivered e
    union all
    select e.*,null,null,false from design_shares e
    union all
    select e.id::text,e.actor_id,e.event_type,e.project_id,p.name,e.created_at,e.label,
      coalesce(e.object_path,'#client-contacts'),false,null,null,false
    from client c join public.crm_client_events e on e.client_id=c.id left join projects p on p.id=e.project_id
    where e.project_id is null or p.id is not null
    union all
    select e.id::text,e.created_by,'enquiry.created',null,null,e.created_at,public.crm_enquiry_label(e),'/crm/enquiries/'||e.id||'?org='||c.organization_id,false,null,null,false
    from client c join public.crm_enquiries e on e.client_id=c.id
    union all
    select 'enquiry:'||h.id,h.actor_id,'enquiry.'||h.event,p.id,p.name,h.created_at,
      public.crm_enquiry_label(e)||case when h.event='stage_changed' then ' · '||case h.detail->>'to'
        when 'new' then 'New' when 'contacted' then 'Contacted' when 'scoping' then 'Scoping' when 'proposal_sent' then 'Proposal sent'
        when 'won' then 'Won' when 'lost' then 'Lost' else 'Stage updated' end else '' end,
      '/crm/enquiries/'||e.id||'?org='||c.organization_id,false,null,null,false
    from client c join public.crm_enquiries e on e.client_id=c.id join public.crm_history h on h.enquiry_id=e.id
    left join projects p on p.id::text=h.detail->>'projectId' where h.event in ('stage_changed','converted')
    union all
    select n.id::text,n.author_id,'note',null,null,n.created_at,'Note','#client-note-'||n.id,false,n.body,n.edited_at,n.is_pinned
    from client c join public.crm_client_notes n on n.client_id=c.id
  ), page as (
    select e.*,coalesce(nullif(pr.display_name,''),pr.email::text,'System') as actor_name,
      e.type='note' and e.actor=auth.uid() as can_edit,
      e.type='note' and (e.actor=auth.uid() or public.lign_is_org_admin(c.organization_id)) as can_delete
    from events e cross join client c left join public.profiles pr on pr.id=e.actor
    where p_filter='all' or (p_filter='decisions' and e.decision) or (p_filter='notes' and e.type='note')
    order by e.pinned desc,e.at desc,e.key desc limit 21 offset (20::bigint*greatest(0,p_page))
  )
  select jsonb_build_object('rows',coalesce((select jsonb_agg(to_jsonb(q) order by q.pinned desc,q.at desc,q.key desc)
    from (select * from page limit 20) q),'[]'::jsonb),'hasMore',(select count(*)>20 from page))
$$;

create or replace function public.crm_project_open_enquiry(p_project uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id',e.id,'title',public.crm_enquiry_label(e))
    from public.crm_enquiries e join public.projects p on p.id=e.project_id
    where p.id=p_project and e.proposal_managed and e.status in ('new','contacted','scoping','proposal_sent')
      and public.crm_org_access(e.organization_id)
      and public.lign_has_capability(p.id,p.workspace_id,'project.edit')
    order by e.id limit 1
$$;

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
      status=case when enquiry.status in ('new','contacted') then 'scoping' else enquiry.status end,
      converted_at=now(),converted_by=auth.uid(),updated_at=clock_timestamp() where id=p_enquiry;
    perform public.crm_pick_up_enquiry(p_enquiry);
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(org,p_enquiry,auth.uid(),'converted',jsonb_build_object('projectId',project,'projectName',p_name));
    insert into public.activity_events(workspace_id,project_id,actor_profile_id,actor_kind,event_type,subject_kind,subject_id,subject_label)
      values(p_workspace,project,auth.uid(),'user','crm.enquiry_converted','project',project,p_name);
  end if;
  return project;
end $$;

create or replace function public.crm_notify_enquiry(p_enquiry uuid,p_event text)
returns void language plpgsql security definer set search_path='' as $$
declare
  e public.crm_enquiries; workspace uuid; source uuid; recipient uuid; recipients uuid[]; actor uuid:=auth.uid(); label text;
begin
  select * into e from public.crm_enquiries where id=p_enquiry;
  if not found or public.crm_module_enabled(e.organization_id) is not true then return; end if;
  if p_event='crm.follow_up_due' and (e.status in ('won','lost') or e.follow_up_on is null
    or e.follow_up_on>public.crm_studio_today(e.organization_id)) then return; end if;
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
  label:=public.crm_enquiry_label(e);
  insert into public.notifications(workspace_id,recipient_profile_id,source_event_id,event_type,notification_type,category,subject_kind,subject_id,subject_label,payload)
    select workspace,u,source,p_event,p_event,case when p_event='crm.follow_up_due' then 'deadlines' else 'assigned_to_me' end,
      'crm_enquiry',e.id,label,jsonb_build_object('object_name',label,'deep_link',jsonb_build_object('kind','crm_enquiry','id',e.id,'workspace_id',workspace))
      || case when p_event='crm.follow_up_due' then jsonb_build_object('follow_up_on',e.follow_up_on) else '{}'::jsonb end
    from unnest(recipients) u;
end $$;

notify pgrst, 'reload schema';
