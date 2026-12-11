-- Contact recency uses studio calendar days with a deterministic save-order tie break.
create function public.crm_latest_enquiry_contact(p_enquiry uuid,p_time_zone text)
returns table(outcome text,occurred_at timestamptz)
language sql stable set search_path='' as $$
  select h.detail->>'outcome',coalesce((h.detail->>'occurredAt')::timestamptz,h.created_at)
  from public.crm_history h where h.enquiry_id=p_enquiry and h.event='contact_logged'
  order by (coalesce((h.detail->>'occurredAt')::timestamptz,h.created_at) at time zone p_time_zone)::date desc,
    h.created_at desc,h.id desc limit 1
$$;

create function public.crm_validate_contact_day(p_created timestamptz,p_occurred timestamptz,p_zone text,p_viewer_zone text)
returns void language plpgsql set search_path='' as $$
declare zone text:=coalesce((select name from pg_catalog.pg_timezone_names where name=p_viewer_zone),p_zone);
begin
  if (p_occurred at time zone zone)::date<(p_created at time zone zone)::date then
    raise exception 'Choose a contact date on or after the enquiry was received.' using errcode='22023';
  end if;
end $$;

create function public.crm_validate_contact_outcome(p_kind text,p_outcome text)
returns void language plpgsql immutable set search_path='' as $$
begin
  if not coalesce(case p_kind
    when 'call' then p_outcome in ('no_answer','spoke','callback_requested')
    when 'whatsapp' then p_outcome in ('sent','replied','no_reply')
    when 'email' then p_outcome in ('sent','replied','no_reply')
    when 'meeting' then p_outcome in ('held','rescheduled','no_show')
    when 'site_visit' then p_outcome in ('held','rescheduled','no_show')
    else false end,false) then
    raise exception 'Choose an outcome for this contact type.' using errcode='22023';
  end if;
end $$;

revoke all on function public.crm_latest_enquiry_contact(uuid,text),
  public.crm_validate_contact_day(timestamptz,timestamptz,text,text),
  public.crm_validate_contact_outcome(text,text) from public,anon,authenticated;


create or replace function public.crm_contact_detail(p_outcome text,p_note text,p_portfolio_url text,
  p_follow_up text,p_next_date date,p_next_action text,p_earliest date)
returns jsonb language plpgsql set search_path='' as $$
declare
  note_value text:=nullif(btrim(p_note),'');
  link_value text:=nullif(btrim(p_portfolio_url),'');
  action_value text:=nullif(btrim(p_next_action),'');
begin
  if p_outcome is null or p_outcome not in ('no_answer','spoke','callback_requested','portfolio_requested','portfolio_shared','details_received','sent','replied','no_reply','held','rescheduled','no_show') then
    raise exception 'Choose a contact outcome.' using errcode='22023';
  end if;
  if length(note_value)>1000 then raise exception 'Keep the note to 1,000 characters.' using errcode='22023'; end if;
  if link_value is not null and (length(link_value)>2000
      or link_value !~* '^https?://[^[:space:]/?#]+[^[:space:]]*$') then
    raise exception 'Enter a portfolio link starting with https:// or http://.' using errcode='22023';
  end if;
  if p_follow_up='schedule' then
    if p_next_date is null or p_next_date<p_earliest or coalesce(length(action_value),0) not between 1 and 160 then
      raise exception 'Enter a next action and choose today or a future follow-up date.' using errcode='22023';
    end if;
  elsif p_follow_up='none' then
    p_next_date:=null;
    action_value:=null;
  elsif p_follow_up is distinct from 'keep' or p_next_date is null then
    raise exception 'Choose what to do about the next follow-up.' using errcode='22023';
  end if;
  return jsonb_strip_nulls(jsonb_build_object('outcome',p_outcome,'note',note_value,'portfolioUrl',link_value,
    'followUp',p_follow_up,'nextDate',p_next_date,'nextAction',action_value));
end $$;

create or replace function public.crm_log_enquiry() returns trigger language plpgsql security definer set search_path='' as $$
declare
  before_row jsonb;
  after_row jsonb;
  changes jsonb;
  previous_assignee uuid;
  current_assignee uuid;
  change_kind text;
  auto_contact jsonb;
begin
  current_assignee:=coalesce(new.assigned_user_id,
    (select user_id from public.workspace_members where id=new.assigned_member_id));
  if tg_op='UPDATE' then
    previous_assignee:=coalesce(old.assigned_user_id,
      (select user_id from public.workspace_members where id=old.assigned_member_id));
  end if;
  if previous_assignee is distinct from current_assignee then
    change_kind:=case
      when current_assignee is null then 'returned'
      when previous_assignee is not null then 'reassigned'
      when tg_op='UPDATE' and old.assignee_picked_up_at is distinct from new.assignee_picked_up_at then 'picked_up'
      else 'assigned' end;
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(new.organization_id,new.id,auth.uid(),'assignee_changed',jsonb_build_object(
        'assignment',change_kind,
        'assignedBy',(select coalesce(nullif(display_name,''),email::text) from public.profiles where id=auth.uid()),
        'previousAssignee',(select coalesce(nullif(display_name,''),email::text) from public.profiles where id=previous_assignee),
        'assignee',(select coalesce(nullif(display_name,''),email::text) from public.profiles where id=current_assignee)));
  end if;
  if tg_op='INSERT' then return new; end if;
  if old.status is distinct from new.status then
    auto_contact:=nullif(current_setting('lign.crm_stage_contact',true),'')::jsonb;
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(new.organization_id,new.id,auth.uid(),'stage_changed',jsonb_build_object('from',old.status,'to',new.status,'reason',new.lost_reason)
        || case when new.status='contacted' and auto_contact->>'enquiry'=new.id::text then auto_contact-'enquiry'
          when pg_trigger_depth()>1 and new.status in ('scoping','proposal_sent','won') then jsonb_build_object('automatic',true)
          else '{}'::jsonb end);
  end if;
  if old.project_id is not null and new.project_id is null then
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(new.organization_id,new.id,auth.uid(),'project_removed',jsonb_build_object('projectId',old.project_id));
  end if;
  if auth.uid() is null then return new; end if;

  before_row:=to_jsonb(old);
  after_row:=to_jsonb(new);
  select jsonb_agg(jsonb_build_object('field',fields.key,'before',before_row->fields.key,'after',after_row->fields.key)
    order by fields.position) into changes
    from unnest(array['title','name','company','email','phone','project_type','requirements','intake_location',
      'budget','timeline','source','workspace_id','client_id','notes'])
      with ordinality fields(key,position)
    where before_row->fields.key is distinct from after_row->fields.key;

  if (old.estimated_value,old.currency) is distinct from (new.estimated_value,new.currency) then
    changes:=coalesce(changes,'[]'::jsonb)||jsonb_build_array(jsonb_build_object(
      'field','estimated_value',
      'before',jsonb_build_object('amount',old.estimated_value,'currency',old.currency),
      'after',jsonb_build_object('amount',new.estimated_value,'currency',new.currency)
    ));
  end if;
  if changes is null then return new; end if;

  -- Snapshot readable names so the audit still makes sense if a record is renamed later.
  select jsonb_agg(
    case change->>'field'
      when 'workspace_id' then change||jsonb_build_object(
        'before',coalesce((select name from public.workspaces where id=old.workspace_id and organization_id=new.organization_id),''),
        'after',coalesce((select name from public.workspaces where id=new.workspace_id and organization_id=new.organization_id),''))
      when 'client_id' then change||jsonb_build_object(
        'before',coalesce((select name from public.crm_clients where id=old.client_id and organization_id=new.organization_id),''),
        'after',coalesce((select name from public.crm_clients where id=new.client_id and organization_id=new.organization_id),''))
      when 'project_type' then change||jsonb_build_object(
        'before',coalesce(old.intake_project_type,public.crm_website_form_disciplines(new.organization_id)->>old.project_type,old.project_type),
        'after',coalesce(new.intake_project_type,public.crm_website_form_disciplines(new.organization_id)->>new.project_type,new.project_type))
      else change end order by position) into changes
    from jsonb_array_elements(changes) with ordinality items(change,position);

  insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
    values(new.organization_id,new.id,auth.uid(),'details_edited',jsonb_build_object('changes',changes));
  return new;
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
  latest record;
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
  perform public.crm_validate_contact_day(e.created_at,occurred_at,time_zone,p_data->>'timeZone');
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
  -- Existing callers without a kind may still submit historical outcome codes.
  if p_data ? 'kind' then perform public.crm_validate_contact_outcome(kind,p_outcome); end if;
  new_detail:=public.crm_contact_detail(p_outcome,p_note,p_portfolio_url,p_follow_up,p_next_date,p_next_action,
    (recorded_at at time zone time_zone)::date)
    || jsonb_build_object('kind',kind,'occurredAt',occurred_at);
  insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail,created_at)
    values(e.organization_id,e.id,auth.uid(),'contact_logged',new_detail,recorded_at);
  advances_to_contacted:=(e.status='new' or e.stage_review_reason is not null)
    and e.project_id is null and e.converted_at is null
    and coalesce((p_data->>'advanceStage')::boolean,true)
    and p_outcome in ('spoke','replied','held');
  snapshot:=public.crm_follow_up_replay(e.id,time_zone);
  perform set_config('lign.crm_follow_up_replay',e.id::text,true);
  select * into latest from public.crm_latest_enquiry_contact(e.id,time_zone);
  if advances_to_contacted then
    perform set_config('lign.crm_stage_contact',jsonb_build_object('enquiry',e.id,'automatic',true,'kind',kind,'outcome',p_outcome)::text,true);
  end if;
  update public.crm_enquiries set last_follow_up_at=latest.occurred_at,last_contact_outcome=latest.outcome,
    follow_up_on=(snapshot->>'date')::date,next_follow_up_action=snapshot->>'action',
    follow_up_set_by_touchpoint_id=(snapshot->>'setter')::bigint,updated_at=recorded_at,
    status=case when advances_to_contacted then 'contacted' else e.status end,
    stage_review_reason=case when advances_to_contacted then null else e.stage_review_reason end
    where id=e.id;
  perform set_config('lign.crm_stage_contact','',true);
  perform set_config('lign.crm_follow_up_replay','',true);
  if p_outcome in ('spoke','replied','held','callback_requested','portfolio_requested','details_received') or p_follow_up='schedule' then
    perform public.crm_pick_up_enquiry(e.id);
  end if;
end $$;

create or replace function public.crm_change_touchpoint(p_enquiry uuid,p_expected timestamptz,p_touchpoint bigint,p_change text,p_data jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  e public.crm_enquiries;
  contact public.crm_history;
  latest record;
  recorded_at timestamptz:=clock_timestamp();
  time_zone text;
  follow_up text;
  new_detail jsonb;
  snapshot jsonb;
  current_setter boolean;
  kind text;
  occurred_at timestamptz;
begin
  select * into e from public.crm_enquiries where id=p_enquiry for update;
  if not found or public.crm_org_access(e.organization_id) is not true then
    raise exception 'Enquiry access required.' using errcode='42501';
  end if;
  if e.updated_at is distinct from p_expected then
    raise exception 'This enquiry changed. Reload and try again.' using errcode='PT409';
  end if;
  select * into contact from public.crm_history where id=p_touchpoint and enquiry_id=e.id and event in ('contact_logged','enquiry_note');
  if not found or (contact.actor_id is distinct from auth.uid() and not public.lign_is_org_admin(e.organization_id)) then
    raise exception 'Contact access required.' using errcode='42501';
  end if;
  time_zone:=public.crm_follow_up_time_zone(e.organization_id);
  if contact.event='enquiry_note' then
    if p_change='delete' then
      delete from public.crm_history where id=contact.id;
    elsif p_change='edit' then
      if length(btrim(coalesce(p_data->>'note',''))) not between 1 and 10000 then
        raise exception 'Enter a note of up to 10,000 characters.' using errcode='22023';
      end if;
      occurred_at:=case when p_data ? 'occurredAt' or p_data ? 'date' then public.crm_touchpoint_when(p_data,time_zone)
        else coalesce((contact.detail->>'occurredAt')::timestamptz,contact.created_at) end;
      if p_data ? 'occurredAt' or p_data ? 'date' then
        perform public.crm_validate_contact_day(e.created_at,occurred_at,time_zone,p_data->>'timeZone');
      end if;
      update public.crm_history set detail=jsonb_build_object('kind','note','note',btrim(p_data->>'note'),'occurredAt',occurred_at)
        where id=contact.id;
    else raise exception 'Choose a valid contact action.' using errcode='22023';
    end if;
    update public.crm_enquiries set updated_at=recorded_at where id=e.id;
    return;
  end if;
  current_setter:=coalesce(e.follow_up_set_by_touchpoint_id=contact.id,false) and e.status not in ('won','lost');
  if p_change='delete' then
    delete from public.crm_history where id=contact.id;
  elsif p_change='edit' then
    follow_up:=p_data->>'followUp';
    if follow_up='keep' then
      p_data:=p_data||jsonb_build_object('nextDate',contact.detail->>'nextDate','nextAction',contact.detail->>'nextAction');
    end if;
    new_detail:=public.crm_contact_detail(p_data->>'outcome',p_data->>'note',p_data->>'portfolioUrl',follow_up,
      (p_data->>'nextDate')::date,p_data->>'nextAction',
      (case when p_data->>'nextDate' is not distinct from contact.detail->>'nextDate' then contact.created_at else recorded_at end at time zone time_zone)::date);
    kind:=coalesce(p_data->>'kind',contact.detail->>'kind','call');
    if kind not in ('call','whatsapp','email','meeting','site_visit') then
      raise exception 'Choose a contact type.' using errcode='22023';
    end if;
    occurred_at:=case when p_data ? 'occurredAt' or p_data ? 'date' then public.crm_touchpoint_when(p_data,time_zone)
      else coalesce((contact.detail->>'occurredAt')::timestamptz,contact.created_at) end;
    if kind is distinct from coalesce(contact.detail->>'kind','call')
      or p_data->>'outcome' is distinct from contact.detail->>'outcome' then
      perform public.crm_validate_contact_outcome(kind,p_data->>'outcome');
    end if;
    if p_data ? 'occurredAt' or p_data ? 'date' then
      perform public.crm_validate_contact_day(e.created_at,occurred_at,time_zone,p_data->>'timeZone');
    end if;
    new_detail:=new_detail||jsonb_build_object('kind',kind,'occurredAt',occurred_at);
    update public.crm_history set detail=new_detail where id=contact.id;
  else raise exception 'Choose a valid contact action.' using errcode='22023';
  end if;

  snapshot:=public.crm_follow_up_replay(e.id,time_zone);
  if current_setter then
    if snapshot->>'setter' is null then
      insert into public.crm_history(organization_id,enquiry_id,event,detail,created_at)
        values(e.organization_id,e.id,'follow_up_baseline','{}',recorded_at);
      snapshot:='{}';
    end if;
    insert into public.crm_history(organization_id,enquiry_id,event,detail,created_at)
      values(e.organization_id,e.id,'follow_up_recalculated',jsonb_build_object('change',p_change),recorded_at);
  end if;

  select * into latest from public.crm_latest_enquiry_contact(e.id,time_zone);
  perform set_config('lign.crm_follow_up_replay',e.id::text,true);
  update public.crm_enquiries set follow_up_on=case when current_setter then (snapshot->>'date')::date else e.follow_up_on end,
    next_follow_up_action=case when current_setter then snapshot->>'action' else e.next_follow_up_action end,
    follow_up_set_by_touchpoint_id=case when current_setter then (snapshot->>'setter')::bigint else e.follow_up_set_by_touchpoint_id end,
    last_contact_outcome=latest.outcome,last_follow_up_at=latest.occurred_at,updated_at=recorded_at
    where id=e.id;
  perform set_config('lign.crm_follow_up_replay','',true);
end $$;

create or replace function public.notification_drawer_items(p_org uuid)
returns table (
  notification public.notifications, kind text, project_name text, object_name text,
  object_key text, version_id uuid, version_number integer, outcome text, excerpt text, action_required boolean
)
language sql stable security definer set search_path = '' as $$
  with personal as materialized (
    select n, p.name as project_name, w.name as workspace_name, w.organization_id, e.payload as event_data,
      e.subject_snapshot as event_subject,
      case
        when n.event_type in ('chat.mentioned','design.discussion_mentioned','comment.mentioned','brief.mentioned') then 'mentions'
        when n.event_type in ('review.opened','review.participant_added','design.internal_review_requested','brief.submit','proposal.submit') then 'reviews'
        when n.event_type like 'crm.%' or n.event_type='brief.assigned' then 'assignments'
        when n.event_type in ('approval.sent','approval.requested','brief.request_agreement','proposal.request_acceptance',
          'approval.approved','approval.rejected','approval.responded','design.internal_review_decided',
          'brief.agreed','brief.changes_requested','proposal.accepted','proposal.changes_requested') then 'approvals'
        when n.event_type in ('review.completed','review.reviewer_responded','comment.on_your_work') then 'reviews'
        when n.event_type in ('project.participant.added','project.participant.role_changed') and
          coalesce(e.subject_snapshot->>'to_role',e.subject_snapshot->>'role',e.payload->>'role')='lead' then 'assignments'
        when n.event_type in ('project.participant.added','workspace.member.invited','stakeholder.invited') then 'invitations'
      end as kind
    from public.notifications n
    join public.workspaces w on w.id=n.workspace_id and w.status='active'
    left join public.projects p on p.id=n.project_id
    left join public.activity_events e on e.id=n.source_event_id
    where n.recipient_profile_id=auth.uid() and (p_org is null or w.organization_id=p_org)
      and n.dismissed_at is null
      and (n.event_type not like 'crm.%' or public.crm_can_access(n.workspace_id))
      and (
        public.lign_design_row_visible('notifications',to_jsonb(n))
        or public.notification_drawer_recipient_access(n.recipient_profile_id,n.notification_type,n.event_type,n.project_id,n.workspace_id)
      )
  )
  select x.n, x.kind, coalesce(x.project_name, x.workspace_name),
    coalesce(nullif(btrim(enquiry.company),''),nullif(btrim(enquiry.name),''),
      a.name,nullif((x.n).payload->>'object_name',''),
      case
        when (x.n).event_type like 'brief.%' or (x.n).event_type like 'proposal.%' or x.kind in ('invitations','assignments')
        then coalesce(x.project_name, x.workspace_name)
        else nullif((x.n).subject_label,'')
      end,
      x.project_name, x.workspace_name),
    coalesce(a.id::text, c.target_design_asset_id::text,
      case when (x.n).event_type like 'crm.%' then (x.n).subject_id::text
        when (x.n).event_type='brief.assigned' then (x.n).payload->>'item_id'
        when x.kind in ('invitations','assignments') or (x.n).event_type like 'brief.%' or (x.n).event_type like 'proposal.%'
        then coalesce((x.n).project_id,(x.n).workspace_id)::text end,
      (x.n).subject_id::text, (x.n).project_id::text, (x.n).workspace_id::text),
    v.id, v.sequence,
    coalesce(x.event_data->>'review_action', x.event_subject->>'decision', x.event_data->>'decision',
      case when (x.n).event_type='approval.responded' then (x.n).subject_label end),
    case when x.kind='mentions' then left(coalesce(
      m.body, case when c.deleted_at is null then c.body end,
      nullif((x.n).payload->>'excerpt','')
    ), 240) end,
    case
      when (x.n).event_type in ('approval.sent','approval.requested') then
        ar.id is null or (ar.status in ('pending','in_progress') and not exists(
          select 1 from public.approval_responses response
          where response.approval_request_id=ar.id and response.responder_profile_id=auth.uid()))
      when (x.n).event_type in ('review.opened','review.participant_added') then
        r.id is null or (r.status in ('open','in_progress') and exists(
          select 1 from public.review_participants slot
          left join public.workspace_members wm on wm.id=slot.workspace_member_id
          left join public.stakeholders sh on sh.id=slot.stakeholder_id
          where slot.review_id=r.id and slot.removed_at is null
            and coalesce(wm.user_id,sh.user_id)=auth.uid() and slot.status in ('pending','commented')))
      when (x.n).event_type='design.internal_review_requested' then
        v.id is null or exists(select 1 from public.design_version_reviews d where d.version_id=v.id and d.stage='submitted')
      when (x.n).event_type='brief.submit' then exists(
        select 1 from public.project_briefs b where b.project_id=(x.n).project_id and b.status='submitted')
      when (x.n).event_type='brief.request_agreement' then exists(
        select 1 from public.project_briefs b where b.project_id=(x.n).project_id and b.status='awaiting_agreement'
          and b.current_revision_id::text=x.event_data->>'revision_id'
          and not exists(select 1 from public.brief_approver_responses response
            where response.revision_id=b.current_revision_id and response.actor_id=auth.uid()))
      when (x.n).event_type in ('proposal.submit','proposal.request_acceptance') then exists(
        select 1 from public.project_proposals p where p.project_id=(x.n).project_id
          and p.status=case when (x.n).event_type='proposal.submit' then 'submitted' else 'awaiting_acceptance' end
          and ((x.n).event_type='proposal.submit' or p.current_revision_id::text=x.event_data->>'revision_id'))
      when (x.n).event_type='brief.assigned' then exists(
        select 1 from public.project_briefs b cross join lateral jsonb_array_elements(b.document->'items') item
        where b.project_id=(x.n).project_id and item->>'id'=(x.n).payload->>'item_id'
          and item->>'ownerProfileId'=auth.uid()::text)
      when x.kind='assignments' then exists(
        select 1 from public.project_participants pp where pp.id=(x.n).subject_id and pp.status='active' and pp.role='lead')
      else false
    end
  from personal x
  left join public.crm_enquiries enquiry on (x.n).event_type like 'crm.%'
    and enquiry.id=(x.n).subject_id and enquiry.organization_id=x.organization_id
  left join public.review_participants rp on (x.n).subject_kind='review_participant' and rp.id=(x.n).subject_id
  left join public.reviews r on r.id=coalesce(rp.review_id,case when (x.n).subject_kind='review' then (x.n).subject_id end)
  left join public.approval_requests ar on ar.id=coalesce(
    case when (x.n).subject_kind='approval_request' then (x.n).subject_id end,
    case when x.event_subject->>'approval_request_id' ~ '^[a-fA-F0-9-]{36}$'
      then (x.event_subject->>'approval_request_id')::uuid end)
  left join public.comments c on (x.n).subject_kind='comment' and c.id=(x.n).subject_id
  left join public.chat_messages m on (x.n).event_type='chat.mentioned'
    and m.id::text=(x.n).payload#>>'{deep_link,id}' and m.workspace_id=(x.n).workspace_id
    and m.project_id is not distinct from (x.n).project_id
  left join public.asset_versions v on v.id=coalesce(r.version_id, ar.version_id, c.target_version_id,
      case when (x.n).subject_kind='asset_version' then (x.n).subject_id end)
    and public.lign_can_read_design_version(v.id)
  left join public.design_assets a on a.id=coalesce(v.design_asset_id,c.target_design_asset_id)
    and public.lign_can_read_design_asset(a.id)
  where x.kind is not null;
$$;

-- Existing follow-up schedules and history stay as recorded.
with touches as materialized (
  select h.enquiry_id,h.organization_id,h.id,h.created_at,h.detail->>'outcome' as outcome,
    coalesce((h.detail->>'occurredAt')::timestamptz,h.created_at) as occurred_at
  from public.crm_history h where h.event='contact_logged'
), zones as materialized (
  select organization_id,public.crm_follow_up_time_zone(organization_id) as zone
  from (select distinct organization_id from touches) studios
), candidates as (
  select distinct on (t.enquiry_id) t.enquiry_id as id,t.outcome,t.occurred_at
  from touches t join zones z using (organization_id)
  order by t.enquiry_id,(t.occurred_at at time zone z.zone)::date desc,t.created_at desc,t.id desc
)
update public.crm_enquiries e set last_contact_outcome=c.outcome,last_follow_up_at=c.occurred_at
from candidates c where e.id=c.id and (e.last_contact_outcome,e.last_follow_up_at)
  is distinct from (c.outcome,c.occurred_at);

notify pgrst, 'reload schema';
