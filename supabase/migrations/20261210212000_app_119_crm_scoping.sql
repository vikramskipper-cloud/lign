alter table public.crm_enquiries drop constraint crm_enquiries_status_check;
alter table public.crm_enquiries add constraint crm_enquiries_status_check
  check (status in ('new','contacted','scoping','proposal_sent','won','lost'));

-- Both closure paths use the existing project capabilities and lifecycle triggers.
create function public.crm_change_linked_project_status(p_project uuid,p_status text)
returns void language plpgsql set search_path='' as $$
declare project public.projects;
begin
  if p_status is null or p_status not in ('closed','archived') then
    raise exception 'Choose a valid project status.' using errcode='22023';
  end if;
  select * into project from public.projects where id=p_project for update;
  if not found or auth.uid() is null
    or not public.lign_has_capability(project.id,project.workspace_id,'project.edit')
    or (p_status='archived' and not public.lign_has_capability(project.id,project.workspace_id,'project.archive')) then
    raise exception 'Project status access is required.' using errcode='42501';
  end if;
  if project.archived_at is not null or project.status='archived' or (p_status='closed' and project.status='closed') then
    raise exception 'The project status changed. Reload and try again.' using errcode='PT409';
  end if;
  update public.projects set status=p_status,archived_at=case when p_status='archived' then now() end where id=project.id;
end $$;

create function public.crm_can_close_enquiry_project(p_enquiry uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.crm_enquiries e join public.projects p on p.id=e.project_id
    where e.id=p_enquiry and e.proposal_managed and e.status in ('new','contacted','scoping','proposal_sent')
      and public.crm_org_access(e.organization_id)
      and p.status not in ('closed','archived') and p.archived_at is null
      and public.lign_has_capability(p.id,p.workspace_id,'project.edit'))
$$;

create function public.crm_project_open_enquiry(p_project uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id',e.id,'title',e.title)
    from public.crm_enquiries e join public.projects p on p.id=e.project_id
    where p.id=p_project and e.proposal_managed and e.status in ('new','contacted','scoping','proposal_sent')
      and public.crm_org_access(e.organization_id)
      and public.lign_has_capability(p.id,p.workspace_id,'project.edit')
    order by e.id limit 1
$$;

create function public.crm_close_project_and_lose_enquiry(p_project uuid,p_enquiry uuid,p_status text,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare enquiry public.crm_enquiries;
begin
  select * into enquiry from public.crm_enquiries where id=p_enquiry and project_id=p_project for update;
  if not found or public.crm_org_access(enquiry.organization_id) is not true then
    raise exception 'Enquiry access required.' using errcode='42501';
  end if;
  if not enquiry.proposal_managed or enquiry.status not in ('new','contacted','scoping','proposal_sent') then
    raise exception 'The enquiry stage changed. Reload and review it before closing.' using errcode='PT409';
  end if;
  if length(trim(coalesce(p_reason,''))) not between 1 and 500 then
    raise exception 'Provide a reason for marking the enquiry Lost.' using errcode='22023';
  end if;
  perform public.crm_change_linked_project_status(p_project,p_status);
  update public.crm_enquiries set status='lost',lost_reason=trim(p_reason),updated_at=clock_timestamp() where id=enquiry.id;
end $$;

revoke all on function public.crm_change_linked_project_status(uuid,text),
  public.crm_can_close_enquiry_project(uuid),public.crm_project_open_enquiry(uuid),
  public.crm_close_project_and_lose_enquiry(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.crm_can_close_enquiry_project(uuid),public.crm_project_open_enquiry(uuid),
  public.crm_close_project_and_lose_enquiry(uuid,uuid,text,text) to authenticated;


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
  if stage not in ('new','contacted','scoping','proposal_sent','won','lost') or coalesce(length(title_value),0) not between 1 and 120
    or (stage='lost' and (reason is null or length(reason)>500)) then
    raise exception 'Provide a title, valid stage and a short reason when marking an enquiry Lost.' using errcode='22023';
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
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(org,p_enquiry,auth.uid(),'converted',jsonb_build_object('projectId',project,'projectName',p_name));
    insert into public.activity_events(workspace_id,project_id,actor_profile_id,actor_kind,event_type,subject_kind,subject_id,subject_label)
      values(p_workspace,project,auth.uid(),'user','crm.enquiry_converted','project',project,'Converted from enquiry '||enquiry.title);
  end if;
  return project;
end $$;

create or replace function public.crm_sync_enquiry_proposal()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.status='awaiting_acceptance' then
    update public.crm_enquiries
    set status='proposal_sent', updated_at=clock_timestamp()
    where project_id=new.project_id and proposal_managed and status in ('new','contacted','scoping');
  elsif new.status='accepted' then
    update public.crm_enquiries
    set status='won', lost_reason=null, updated_at=clock_timestamp()
    where project_id=new.project_id and proposal_managed and status in ('new','contacted','scoping','proposal_sent');
  end if;
  return new;
end $$;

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
    select e.id::text,e.created_by,'enquiry.created',null,null,e.created_at,e.title,'/crm/enquiries/'||e.id||'?org='||c.organization_id,false,null,null,false
    from client c join public.crm_enquiries e on e.client_id=c.id
    union all
    select 'enquiry:'||h.id,h.actor_id,'enquiry.'||h.event,p.id,p.name,h.created_at,
      e.title||case when h.event='stage_changed' then ' · '||case h.detail->>'to'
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

-- Existing linked briefs already in progress enter Scoping. Shared proposals
-- stay ahead of Scoping, including proposals returned for revision.
update public.crm_enquiries e set status=case
  when exists(select 1 from public.project_proposals p where p.project_id=e.project_id and p.status='accepted') then 'won'
  when exists(select 1 from public.proposal_revisions r where r.project_id=e.project_id) then 'proposal_sent'
  else 'scoping' end,updated_at=clock_timestamp()
  where e.proposal_managed and e.project_id is not null and e.status in ('new','contacted');

notify pgrst, 'reload schema';
