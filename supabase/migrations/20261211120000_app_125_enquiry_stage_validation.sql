-- Stages describe recorded intake, contact and project events.
alter table public.crm_enquiries add column stage_review_reason text;

create function public.crm_linked_enquiry_stage(p_project uuid)
returns text language sql stable set search_path='' as $$
  select case
    when p.status='accepted' then 'won'
    when p.status='awaiting_acceptance' and p.current_revision_id is not null then 'proposal_sent'
    else 'scoping' end
  from public.project_briefs b left join public.project_proposals p on p.project_id=b.project_id
  where b.project_id=p_project
$$;

create function public.crm_assert_proposal_resolved(p_project uuid)
returns void language plpgsql stable set search_path='' as $$
begin
  if exists(select 1 from public.project_proposals p where p.project_id=p_project and p.status='awaiting_acceptance') then
    raise exception 'Return the proposal to draft before marking this enquiry Lost.' using errcode='22023';
  end if;
end $$;

revoke all on function public.crm_linked_enquiry_stage(uuid),public.crm_assert_proposal_resolved(uuid)
  from public,anon,authenticated;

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
  stage text:=nullif(p_data->>'status','');
  decision_note text:=nullif(btrim(p_data->>'stage_note'),'');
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
  stage:=coalesce(stage,old_record.status,'new');
  if p_id is null and stage<>'new' then
    raise exception 'Start the enquiry in New before recording a stage change.' using errcode='22023';
  end if;
  if stage='reopen' then
    if old_record.status<>'lost' and (old_record.status<>'won' or old_record.converted_at is not null or old_record.project_id is not null) then
      raise exception 'Reopen an enquiry marked Lost or an unlinked enquiry marked Won.' using errcode='22023';
    end if;
    if not (p_data ? 'reschedule_on_reopen') or jsonb_typeof(p_data->'reschedule_on_reopen')<>'boolean'
      or (p_data->>'reschedule_on_reopen')::boolean and next_date is null then
      raise exception 'Choose a follow-up date or No follow-up planned to reopen the enquiry.' using errcode='22023';
    end if;
    reopening:=true;
    reason:=null;
    if not (p_data->>'reschedule_on_reopen')::boolean then
      next_date:=null;
      next_action:=null;
    end if;
    if old_record.project_id is not null then
      if not exists(select 1 from public.projects p where p.id=old_record.project_id
        and p.status not in ('closed','archived') and p.archived_at is null) then
        raise exception 'Reopen the linked project before reopening this enquiry.' using errcode='22023';
      end if;
      stage:=public.crm_linked_enquiry_stage(old_record.project_id);
      if stage is null then
        raise exception 'Save the linked project’s brief before reopening this enquiry.' using errcode='22023';
      end if;
    else
      select h.detail->>'from' into previous_open_stage
      from public.crm_history h where h.enquiry_id=p_id and h.event='stage_changed'
        and h.detail->>'to'=old_record.status
      order by h.id desc limit 1;
      stage:=case
        when previous_open_stage='contacted' then 'contacted'
        when previous_open_stage in ('scoping','proposal_sent') and exists(
          select 1 from public.crm_history h where h.enquiry_id=p_id and h.event='contact_logged'
            and h.detail->>'outcome' in ('spoke','callback_requested','portfolio_requested','details_received')
        ) then 'contacted'
        else 'new' end;
    end if;
  elsif p_id is not null and stage is distinct from old_record.status then
    if old_record.status in ('won','lost') then
      raise exception 'Use Reopen to change a closed enquiry.' using errcode='22023';
    end if;
    case stage
      when 'lost' then
        perform public.crm_assert_proposal_resolved(old_record.project_id);
      when 'won' then
        if old_record.project_id is not null or old_record.converted_at is not null then
          raise exception 'The linked project proposal must be accepted to mark this enquiry Won.' using errcode='22023';
        end if;
        if decision_note is null or length(decision_note)>500 then
          raise exception 'Describe how the client accepted outside LIGN (up to 500 characters).' using errcode='22023';
        end if;
      when 'new' then
        if (old_record.status<>'contacted' and old_record.stage_review_reason is null)
          or old_record.project_id is not null or old_record.converted_at is not null then
          raise exception 'This enquiry cannot be corrected to New.' using errcode='22023';
        end if;
        if decision_note is null or length(decision_note)>500 then
          raise exception 'Give a reason for correcting the enquiry to New (up to 500 characters).' using errcode='22023';
        end if;
      when 'contacted' then
        raise exception 'Log a conversation or client reply to move this enquiry to Contacted.' using errcode='22023';
      when 'scoping' then
        raise exception 'Start and save a project brief to move this enquiry to Scoping.' using errcode='22023';
      when 'proposal_sent' then
        raise exception 'Send the linked project proposal to the client to move this enquiry to Proposal sent.' using errcode='22023';
      else
        raise exception 'Choose a valid enquiry stage.' using errcode='22023';
    end case;
  elsif stage='lost' then
    reason:=old_record.lost_reason;
  end if;
  if old_record.converted_at is not null then
    linked_client:=old_record.client_id;
    p_workspace:=old_record.workspace_id;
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
      stage_review_reason=case when stage is distinct from old_record.status then null else old_record.stage_review_reason end,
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
    if not reopening and stage is distinct from old_record.status and stage in ('won','new') then
      insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
        values(org,enquiry,auth.uid(),case when stage='won' then 'won_outside_lign' else 'stage_corrected' end,
          jsonb_build_object('note',decision_note));
    end if;
    if not reopening and stage not in ('won','lost') and next_date is not null
      and old_record.assigned_user_id is null and old_record.assigned_member_id is null
      and (next_date is distinct from old_record.follow_up_on
        or (p_data ? 'next_follow_up_action' and next_action is distinct from old_record.next_follow_up_action)) then
      perform public.crm_pick_up_enquiry(enquiry);
    end if;
  end if;
  return enquiry;
end $$;

create or replace function public.crm_close_project_and_lose_enquiry(p_project uuid,p_enquiry uuid,p_status text,p_reason text)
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
  perform public.crm_assert_proposal_resolved(p_project);
  perform public.crm_change_linked_project_status(p_project,p_status);
  update public.crm_enquiries set status='lost',stage_review_reason=null,lost_reason=trim(p_reason),updated_at=clock_timestamp() where id=enquiry.id;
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
      status=case when enquiry.status='won' then 'won' else 'scoping' end,stage_review_reason=null,
      converted_at=now(),converted_by=auth.uid(),updated_at=clock_timestamp() where id=p_enquiry;
    perform public.crm_pick_up_enquiry(p_enquiry);
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(org,p_enquiry,auth.uid(),'converted',jsonb_build_object('projectId',project,'projectName',p_name));
    insert into public.activity_events(workspace_id,project_id,actor_profile_id,actor_kind,event_type,subject_kind,subject_id,subject_label)
      values(p_workspace,project,auth.uid(),'user','crm.enquiry_converted','project',project,p_name);
  end if;
  return project;
end $$;

create or replace function public.crm_log_enquiry_touchpoint(p_enquiry uuid,p_expected timestamptz,p_data jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  e public.crm_enquiries;
  kind text:=coalesce(p_data->>'kind','call');
  p_outcome text:=p_data->>'outcome';
  p_note text:=p_data->>'note';
  p_portfolio_url text:=p_data->>'portfolioUrl';
  p_follow_up text:=p_data->>'followUp';
  p_next_date date:=nullif(p_data->>'nextDate','')::date;
  p_next_action text:=p_data->>'nextAction';
  occurred_at timestamptz;
  recorded_at timestamptz:=clock_timestamp();
  time_zone text;
  new_detail jsonb;
  snapshot jsonb;
  advances_to_contacted boolean;
begin
  select * into e from public.crm_enquiries where id=p_enquiry for update;
  if not found or public.crm_org_access(e.organization_id) is not true then
    raise exception 'Enquiry access required.' using errcode='42501';
  end if;
  if e.updated_at is distinct from p_expected then
    raise exception 'This enquiry changed. Reload and try again.' using errcode='PT409';
  end if;
  time_zone:=public.crm_follow_up_time_zone(e.organization_id);
  occurred_at:=public.crm_touchpoint_when(p_data,time_zone);
  if kind not in ('call','whatsapp','email','meeting','site_visit','note') then
    raise exception 'Choose a contact type.' using errcode='22023';
  end if;
  if kind='note' then
    if length(btrim(coalesce(p_note,''))) not between 1 and 10000 then
      raise exception 'Enter a note of up to 10,000 characters.' using errcode='22023';
    end if;
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail,created_at)
      values(e.organization_id,e.id,auth.uid(),'enquiry_note',jsonb_build_object('kind','note','note',btrim(p_note),'occurredAt',occurred_at),recorded_at);
    update public.crm_enquiries set updated_at=recorded_at where id=e.id;
    return;
  end if;
  if e.status in ('won','lost') then raise exception 'Reopen this enquiry to log contact.' using errcode='22023'; end if;
  if p_follow_up='keep' then
    p_next_date:=e.follow_up_on;
    p_next_action:=e.next_follow_up_action;
  end if;
  time_zone:=public.crm_follow_up_time_zone(e.organization_id);
  new_detail:=public.crm_contact_detail(p_outcome,p_note,p_portfolio_url,p_follow_up,p_next_date,p_next_action,
    (recorded_at at time zone time_zone)::date)
    || jsonb_build_object('kind',kind,'occurredAt',occurred_at);
  insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail,created_at)
    values(e.organization_id,e.id,auth.uid(),'contact_logged',new_detail,recorded_at);
  advances_to_contacted:=(e.status='new' or e.stage_review_reason is not null)
    and e.project_id is null and e.converted_at is null
    and coalesce((p_data->>'advanceStage')::boolean,true)
    and p_outcome in ('spoke','callback_requested','portfolio_requested','details_received');
  snapshot:=public.crm_follow_up_replay(e.id,time_zone);
  perform set_config('lign.crm_follow_up_replay',e.id::text,true);
  update public.crm_enquiries set last_follow_up_at=recorded_at,last_contact_outcome=p_outcome,
    follow_up_on=(snapshot->>'date')::date,next_follow_up_action=snapshot->>'action',
    follow_up_set_by_touchpoint_id=(snapshot->>'setter')::bigint,updated_at=recorded_at,
    status=case when advances_to_contacted then 'contacted' else e.status end,
    stage_review_reason=case when advances_to_contacted then null else e.stage_review_reason end
    where id=e.id;
  perform set_config('lign.crm_follow_up_replay','',true);
  if p_outcome<>'no_answer' or p_follow_up='schedule' then
    perform public.crm_pick_up_enquiry(e.id);
  end if;
end $$;

create or replace function public.crm_sync_enquiry_proposal()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  target_stage text;
  change_reason text;
begin
  if new.status in ('awaiting_acceptance','accepted') then
    perform 1 from public.crm_enquiries e where e.project_id=new.project_id and e.proposal_managed
      order by e.id for update;
    if exists(select 1 from public.crm_enquiries e where e.project_id=new.project_id and e.proposal_managed and e.status='lost') then
      raise exception 'Reopen the linked enquiry before sending or accepting this proposal.' using errcode='22023';
    end if;
    target_stage:=case when new.status='accepted' then 'won' else 'proposal_sent' end;
  elsif old.status='awaiting_acceptance' and new.status='draft' then
    target_stage:='scoping';
    change_reason:=case when exists(select 1 from public.proposal_decisions d
      where d.revision_id=old.current_revision_id and d.decision='changes_requested')
      then 'Client requested changes' else 'Proposal returned to draft' end;
  else
    return new;
  end if;
  with moved as (
    update public.crm_enquiries e set status=target_stage,stage_review_reason=null,
      lost_reason=null,updated_at=clock_timestamp()
    where e.project_id=new.project_id and e.proposal_managed
      and e.status in ('new','contacted','scoping','proposal_sent') and e.status<>target_stage
    returning e.organization_id,e.id
  )
  insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
    select m.organization_id,m.id,auth.uid(),'proposal_returned_to_scoping',jsonb_build_object('reason',change_reason)
    from moved m where change_reason is not null;
  return new;
end $$;

-- Correct stages backed by recorded events. Mark unresolved cases for review.
with candidates as materialized (
  select e.id,
    case when e.project_id is not null then public.crm_linked_enquiry_stage(e.project_id)
      when exists(select 1 from public.crm_history h where h.enquiry_id=e.id and h.event='contact_logged'
        and h.detail->>'outcome' in ('spoke','callback_requested','portfolio_requested','details_received')) then 'contacted'
    end as verified_stage,
    case when e.project_id is null then 'No linked project brief or recorded client contact'
      else 'The linked project has no saved brief' end as review_reason
  from public.crm_enquiries e where e.status in ('scoping','proposal_sent')
)
update public.crm_enquiries e
set status=coalesce(c.verified_stage,e.status), stage_review_reason=case when c.verified_stage is null then c.review_reason end,
    updated_at=clock_timestamp()
from candidates c where e.id=c.id and c.verified_stage is distinct from e.status;

notify pgrst, 'reload schema';
