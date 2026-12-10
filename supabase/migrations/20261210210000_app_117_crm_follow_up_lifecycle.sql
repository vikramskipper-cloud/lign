alter table public.crm_enquiries add column follow_up_set_by_touchpoint_id bigint;
alter table public.crm_history
  add column follow_up_state text check (follow_up_state in ('current','completed','superseded','cleared')),
  add column superseded_at timestamptz,
  add column superseded_by_touchpoint_id bigint,
  add column completed_at timestamptz;

create function public.crm_follow_up_replay(p_enquiry uuid,p_time_zone text)
returns jsonb language plpgsql set search_path='' as $$
declare
  event_row public.crm_history;
  setter_id bigint;
  setter_at timestamptz;
  due_date date;
  next_action text;
  closing boolean;
  completed boolean;
begin
  update public.crm_history set follow_up_state=null,superseded_at=null,superseded_by_touchpoint_id=null,completed_at=null
    where enquiry_id=p_enquiry and event='contact_logged' and follow_up_state is not null;

  for event_row in
    select * from public.crm_history h where h.enquiry_id=p_enquiry and
      (h.event in ('contact_logged','follow_up_changed','follow_up_baseline','follow_up_cleared')
        or (h.event='follow_up_logged' and not h.detail ? 'scheduleHandled')
        or (h.event='stage_changed' and h.detail->>'to' in ('won','lost')))
    order by h.id
  loop
    closing:=event_row.event in ('stage_changed','follow_up_cleared')
      or coalesce(event_row.detail->>'kind'='closed',false);
    if setter_id is not null then
      -- An explicit cancellation retires the old plan even when contact was made before its deadline.
      completed:=event_row.event='contact_logged' and event_row.detail->>'followUp'<>'none'
        and due_date is not null and event_row.created_at>setter_at
        and (event_row.created_at at time zone p_time_zone)::date<=due_date+1;
      update public.crm_history set
        follow_up_state=case when closing then 'cleared' when completed then 'completed' else 'superseded' end,
        superseded_at=case when not coalesce(completed,false) then event_row.created_at end,
        superseded_by_touchpoint_id=case when event_row.event='contact_logged' and not coalesce(completed,false) then event_row.id end,
        completed_at=case when completed then event_row.created_at end
        where id=setter_id;
    end if;
    setter_id:=case when event_row.event='contact_logged' then event_row.id end;
    setter_at:=event_row.created_at;
    due_date:=case when not closing then (event_row.detail->>'nextDate')::date end;
    next_action:=case when due_date is not null then event_row.detail->>'nextAction' end;
  end loop;

  if setter_id is not null then
    update public.crm_history set follow_up_state='current' where id=setter_id;
  end if;
  return jsonb_build_object('date',due_date,'action',next_action,'setter',setter_id);
end $$;

create function public.crm_follow_up_time_zone(p_org uuid)
returns text language sql stable set search_path='' as $$
  select coalesce((
    select zone.name from public.organizations o join pg_catalog.pg_timezone_names zone
      on zone.name=o.settings->'regional'->>'timeZone' where o.id=p_org
  ),'UTC')
$$;

-- Replay historical contacts without adding visible activity. Preserve an existing
-- manual schedule whenever older activity did not record that change.
do $$
declare e public.crm_enquiries; snapshot jsonb;
begin
  for e in select * from public.crm_enquiries order by id for update loop
    snapshot:=public.crm_follow_up_replay(e.id,public.crm_follow_up_time_zone(e.organization_id));
    if (e.follow_up_on,e.next_follow_up_action) is distinct from ((snapshot->>'date')::date,snapshot->>'action')
      or (e.status in ('won','lost') and snapshot->>'setter' is not null) then
      insert into public.crm_history(organization_id,enquiry_id,event,detail,created_at)
        values(e.organization_id,e.id,'follow_up_baseline',jsonb_build_object(
          'nextDate',case when e.status not in ('won','lost') then e.follow_up_on end,
          'nextAction',case when e.status not in ('won','lost') then e.next_follow_up_action end,
          'kind',case when e.status in ('won','lost') then 'closed' else 'manual' end
        ),e.updated_at);
      snapshot:=public.crm_follow_up_replay(e.id,public.crm_follow_up_time_zone(e.organization_id));
    end if;
    update public.crm_enquiries set follow_up_on=(snapshot->>'date')::date,next_follow_up_action=snapshot->>'action',
      follow_up_set_by_touchpoint_id=(snapshot->>'setter')::bigint where id=e.id;
  end loop;
end $$;

create function public.crm_record_manual_follow_up()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  recorded_at timestamptz:=clock_timestamp();
  closed boolean:=new.status in ('won','lost') and old.status not in ('won','lost');
  reopened boolean:=old.status in ('won','lost') and new.status not in ('won','lost');
begin
  if current_setting('lign.crm_follow_up_replay',true)=new.id::text then return new; end if;
  if not (closed or reopened)
    and (new.follow_up_on,new.next_follow_up_action) is not distinct from (old.follow_up_on,old.next_follow_up_action) then return new; end if;

  update public.crm_history set follow_up_state=case when closed then 'cleared' else 'superseded' end,
    superseded_at=recorded_at,superseded_by_touchpoint_id=null,completed_at=null
    where id=old.follow_up_set_by_touchpoint_id;
  new.follow_up_set_by_touchpoint_id:=null;
  insert into public.crm_history(organization_id,enquiry_id,event,detail,created_at)
    values(new.organization_id,new.id,case when closed then 'follow_up_cleared' else 'follow_up_changed' end,jsonb_build_object(
      'previousDate',old.follow_up_on,'previousAction',old.next_follow_up_action,
      'kind',case when closed then 'closed' when reopened then 'reopened' else 'manual' end,
      'closedStage',case when closed then new.status end,
      'nextDate',new.follow_up_on,'nextAction',new.next_follow_up_action
    ),recorded_at);
  return new;
end $$;

-- Run after the existing closure normalizer so that Won/Lost events see the cleared schedule.
create trigger zz_crm_record_manual_follow_up before update of follow_up_on,next_follow_up_action,status
  on public.crm_enquiries for each row execute function public.crm_record_manual_follow_up();

create function public.crm_record_initial_follow_up()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.follow_up_on is not null then
    insert into public.crm_history(organization_id,enquiry_id,event,detail,created_at)
    values(new.organization_id,new.id,'follow_up_baseline',
      jsonb_build_object('nextDate',new.follow_up_on,'nextAction',new.next_follow_up_action),new.created_at);
  end if;
  return new;
end $$;
create trigger crm_record_initial_follow_up after insert on public.crm_enquiries
  for each row execute function public.crm_record_initial_follow_up();

create function public.crm_archive_stale_follow_up_reminders()
returns trigger language plpgsql security definer set search_path='' as $$
declare prior_gate text:=coalesce(current_setting('lign.allow_notification_rpc_write',true),'false');
begin
  perform set_config('lign.allow_notification_rpc_write','true',true);
  update public.notifications n set archived_at=clock_timestamp(),read_at=coalesce(n.read_at,clock_timestamp())
    where n.subject_id=new.id and n.event_type='crm.follow_up_due' and n.archived_at is null;
  perform set_config('lign.allow_notification_rpc_write',prior_gate,true);
  return new;
end $$;
create trigger crm_archive_stale_follow_up_reminders after update of follow_up_on,next_follow_up_action
  on public.crm_enquiries for each row when (
    (old.follow_up_on,old.next_follow_up_action) is distinct from (new.follow_up_on,new.next_follow_up_action)
  ) execute function public.crm_archive_stale_follow_up_reminders();

create function public.crm_contact_detail(p_outcome text,p_note text,p_portfolio_url text,
  p_follow_up text,p_next_date date,p_next_action text,p_earliest date)
returns jsonb language plpgsql set search_path='' as $$
declare
  note_value text:=nullif(btrim(p_note),'');
  link_value text:=nullif(btrim(p_portfolio_url),'');
  action_value text:=nullif(btrim(p_next_action),'');
begin
  if p_outcome is null or p_outcome not in ('no_answer','spoke','callback_requested','portfolio_requested','portfolio_shared','details_received') then
    raise exception 'Choose a contact outcome.' using errcode='22023';
  end if;
  if length(note_value)>1000 then raise exception 'Keep the note to 1,000 characters.' using errcode='22023'; end if;
  if link_value is not null and (p_outcome<>'portfolio_shared' or length(link_value)>2000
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

create or replace function public.crm_log_contact(p_enquiry uuid,p_expected timestamptz,p_outcome text,p_note text,
  p_portfolio_url text,p_follow_up text,p_next_date date,p_next_action text)
returns void language plpgsql security definer set search_path='' as $$
declare
  e public.crm_enquiries;
  recorded_at timestamptz:=clock_timestamp();
  time_zone text;
  new_detail jsonb;
  snapshot jsonb;
begin
  select * into e from public.crm_enquiries where id=p_enquiry for update;
  if not found or public.crm_org_access(e.organization_id) is not true then
    raise exception 'Enquiry access required.' using errcode='42501';
  end if;
  if e.updated_at is distinct from p_expected then
    raise exception 'This enquiry changed. Reload and try again.' using errcode='PT409';
  end if;
  if e.status in ('won','lost') then raise exception 'Reopen this enquiry to log contact.' using errcode='22023'; end if;
  if p_follow_up='keep' then
    p_next_date:=e.follow_up_on;
    p_next_action:=e.next_follow_up_action;
  end if;
  time_zone:=public.crm_follow_up_time_zone(e.organization_id);
  new_detail:=public.crm_contact_detail(p_outcome,p_note,p_portfolio_url,p_follow_up,p_next_date,p_next_action,
    (recorded_at at time zone time_zone)::date);
  insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail,created_at)
    values(e.organization_id,e.id,auth.uid(),'contact_logged',new_detail,recorded_at);
  snapshot:=public.crm_follow_up_replay(e.id,time_zone);
  perform set_config('lign.crm_follow_up_replay',e.id::text,true);
  update public.crm_enquiries set last_follow_up_at=recorded_at,last_contact_outcome=p_outcome,
    follow_up_on=(snapshot->>'date')::date,next_follow_up_action=snapshot->>'action',
    follow_up_set_by_touchpoint_id=(snapshot->>'setter')::bigint,updated_at=recorded_at,
    status=case when e.status='new' and p_outcome in ('spoke','callback_requested','portfolio_requested','details_received')
      then 'contacted' else e.status end
    where id=e.id;
  perform set_config('lign.crm_follow_up_replay','',true);
end $$;

create function public.crm_change_touchpoint(p_enquiry uuid,p_expected timestamptz,p_touchpoint bigint,p_change text,p_data jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  e public.crm_enquiries;
  contact public.crm_history;
  latest public.crm_history;
  recorded_at timestamptz:=clock_timestamp();
  time_zone text;
  follow_up text;
  new_detail jsonb;
  snapshot jsonb;
  current_setter boolean;
begin
  select * into e from public.crm_enquiries where id=p_enquiry for update;
  if not found or public.crm_org_access(e.organization_id) is not true then
    raise exception 'Enquiry access required.' using errcode='42501';
  end if;
  if e.updated_at is distinct from p_expected then
    raise exception 'This enquiry changed. Reload and try again.' using errcode='PT409';
  end if;
  select * into contact from public.crm_history where id=p_touchpoint and enquiry_id=e.id and event='contact_logged';
  if not found or (contact.actor_id is distinct from auth.uid() and not public.lign_is_org_admin(e.organization_id)) then
    raise exception 'Contact access required.' using errcode='42501';
  end if;
  time_zone:=public.crm_follow_up_time_zone(e.organization_id);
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

  select * into latest from public.crm_history where enquiry_id=e.id and event='contact_logged' order by id desc limit 1;
  perform set_config('lign.crm_follow_up_replay',e.id::text,true);
  update public.crm_enquiries set follow_up_on=case when current_setter then (snapshot->>'date')::date else e.follow_up_on end,
    next_follow_up_action=case when current_setter then snapshot->>'action' else e.next_follow_up_action end,
    follow_up_set_by_touchpoint_id=case when current_setter then (snapshot->>'setter')::bigint else e.follow_up_set_by_touchpoint_id end,
    last_contact_outcome=latest.detail->>'outcome',last_follow_up_at=latest.created_at,updated_at=recorded_at
    where id=e.id;
  perform set_config('lign.crm_follow_up_replay','',true);
end $$;

revoke all on function public.crm_follow_up_replay(uuid,text),public.crm_follow_up_time_zone(uuid),
  public.crm_record_manual_follow_up(),public.crm_record_initial_follow_up(),public.crm_archive_stale_follow_up_reminders(),
  public.crm_contact_detail(text,text,text,text,date,text,date),
  public.crm_change_touchpoint(uuid,timestamptz,bigint,text,jsonb) from public,anon,authenticated;
grant execute on function public.crm_change_touchpoint(uuid,timestamptz,bigint,text,jsonb) to authenticated;

create or replace function public.crm_save_enquiry(p_workspace uuid,p_id uuid,p_data jsonb,p_expected timestamptz default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  old_record public.crm_enquiries; org uuid; enquiry uuid; linked_client uuid;
  assigned_user uuid;
  reopening boolean:=false;
  previous_open_stage text;
  next_action text:=nullif(btrim(p_data->>'next_follow_up_action'),'');
  next_date date:=nullif(p_data->>'follow_up_on','')::date;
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
  if (old_record.status='lost' and stage in ('reopen','new','contacted','proposal_sent'))
    or (old_record.status='won' and stage='reopen' and old_record.converted_at is null) then
    select h.detail->>'from' into previous_open_stage
    from public.crm_history h
    where h.enquiry_id=p_id and h.event='stage_changed'
      and h.detail->>'to'=old_record.status
      and h.detail->>'from' in ('new','contacted','proposal_sent')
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
    elsif stage is distinct from old_record.status then
      if not reopening and (old_record.status='won' or stage<>'lost') then
        raise exception 'The linked project proposal controls this enquiry stage.' using errcode='22023';
      end if;
    end if;
  end if;
  if old_record.intake_channel='form' then source_value:='form'; end if;
  if source_value not in ('form','manual','call','email','whatsapp','referral','walk_in','website','other') then source_value:='other'; end if;
  if stage not in ('new','contacted','proposal_sent','won','lost') or coalesce(length(title_value),0) not between 1 and 120
    or (stage='lost' and (reason is null or length(reason)>500)) then
    raise exception 'Provide a title, valid stage and a short reason when marking an enquiry Lost.' using errcode='22023';
  end if;
  if p_id is not null and stage not in ('won','lost')
    and next_date is distinct from old_record.follow_up_on and next_date<public.crm_studio_today(org) then
    raise exception 'Choose a follow-up date today or later.' using errcode='22023';
  end if;
  if length(next_action)>160 then raise exception 'Keep the next action to 160 characters.' using errcode='22023'; end if;
  if next_phone is not null and (p_id is null or next_phone is distinct from old_record.phone)
    and (next_phone !~ '^\+?[0-9 .()\-]+( ext\. [0-9]{1,6})?$'
      or length(regexp_replace(split_part(next_phone,' ext. ',1),'[^0-9]','','g')) not between 7 and 15) then
    raise exception 'Enter a valid phone number with its country code.' using errcode='22023';
  end if;
  if p_id is null then
    insert into public.crm_enquiries(organization_id,workspace_id,title,status,name,company,email,phone,requirements,budget,timeline,
      source,notes,follow_up_on,assigned_member_id,assigned_user_id,client_id,lost_reason,estimated_value,currency,created_by,intake_location)
    values(org,p_workspace,title_value,stage,btrim(p_data->>'name'),nullif(btrim(p_data->>'company'),''),
      nullif(lower(btrim(p_data->>'email')),''),nullif(btrim(p_data->>'phone'),''),coalesce(p_data->>'requirements',''),
      nullif(btrim(p_data->>'budget'),''),nullif(btrim(p_data->>'timeline'),''),source_value,coalesce(p_data->>'notes',''),
      nullif(p_data->>'follow_up_on','')::date,assignee,assigned_user,linked_client,reason,nullif(p_data->>'estimated_value','')::numeric,
      nullif(upper(btrim(p_data->>'currency')),''),auth.uid(),nullif(btrim(p_data->>'location'),'')) returning id into enquiry;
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
      intake_location=case when p_data ? 'location' then nullif(btrim(p_data->>'location'),'') else old_record.intake_location end,
      updated_at=clock_timestamp() where id=p_id returning id into enquiry;
  end if;
  return enquiry;
end $$;

create or replace function public.crm_log_enquiry() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.status is distinct from new.status then
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(new.organization_id,new.id,auth.uid(),'stage_changed',jsonb_build_object('from',old.status,'to',new.status,'reason',new.lost_reason));
  end if;
  if old.project_id is not null and new.project_id is null then
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(new.organization_id,new.id,auth.uid(),'project_removed',jsonb_build_object('projectId',old.project_id));
  end if;
  if auth.uid() is not null and row(old.title,old.name,old.company,old.email,old.phone,
    old.requirements,old.budget,old.timeline,old.source,old.notes,old.workspace_id,old.intake_location,
    old.estimated_value,old.currency,old.assigned_user_id,old.assigned_member_id)
    is distinct from row(new.title,new.name,new.company,new.email,new.phone,
    new.requirements,new.budget,new.timeline,new.source,new.notes,new.workspace_id,new.intake_location,
    new.estimated_value,new.currency,new.assigned_user_id,new.assigned_member_id) then
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(new.organization_id,new.id,auth.uid(),'details_edited','{}'::jsonb);
  end if;
  return new;
end $$;

create or replace function public.crm_log_follow_up(p_enquiry uuid,p_expected timestamptz,p_follow_up_on date,p_note text)
returns void language plpgsql security definer set search_path='' as $$
declare e public.crm_enquiries; event_at timestamptz:=clock_timestamp();
begin
  select * into e from public.crm_enquiries where id=p_enquiry for update;
  if not found or public.crm_org_access(e.organization_id) is not true then
    raise exception 'Enquiry access required' using errcode='42501';
  end if;
  if e.updated_at is distinct from p_expected then
    raise exception 'This enquiry changed. Reload and try again.' using errcode='PT409';
  end if;
  if e.status in ('won','lost') then raise exception 'Reopen this enquiry to log a follow-up.' using errcode='22023'; end if;
  if length(coalesce(p_note,''))>1000 then raise exception 'Keep the note to 1,000 characters.' using errcode='22023'; end if;
  if p_follow_up_on<public.crm_studio_today(e.organization_id) then
    raise exception 'Choose a follow-up date today or later.' using errcode='22023';
  end if;
  update public.crm_enquiries set last_follow_up_at=event_at,follow_up_on=p_follow_up_on,updated_at=event_at where id=p_enquiry;
  insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail,created_at)
    values(e.organization_id,e.id,auth.uid(),'follow_up_logged',
      jsonb_build_object('note',nullif(btrim(p_note),''),'nextDate',p_follow_up_on,'scheduleHandled',true),event_at);
end $$;

create or replace function public.crm_notify_enquiry(p_enquiry uuid,p_event text)
returns void language plpgsql security definer set search_path='' as $$
declare
  e public.crm_enquiries; workspace uuid; source uuid; recipient uuid; recipients uuid[]; actor uuid:=auth.uid();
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
  insert into public.notifications(workspace_id,recipient_profile_id,source_event_id,event_type,notification_type,category,subject_kind,subject_id,subject_label,payload)
    select workspace,u,source,p_event,p_event,case when p_event='crm.follow_up_due' then 'deadlines' else 'assigned_to_me' end,
      'crm_enquiry',e.id,e.title,jsonb_build_object('object_name',e.title,'deep_link',jsonb_build_object('kind','crm_enquiry','id',e.id,'workspace_id',workspace))
      || case when p_event='crm.follow_up_due' then jsonb_build_object('follow_up_on',e.follow_up_on) else '{}'::jsonb end
    from unnest(recipients) u;
end $$;

create or replace function public.crm_enqueue_follow_ups()
returns void language plpgsql security definer set search_path='' as $$
declare record_id uuid;
begin
  if not pg_try_advisory_xact_lock(2026120912) then return; end if;
  for record_id in select e.id from public.crm_enquiries e join public.organizations o on o.id=e.organization_id
    left join public.workspace_members w on w.id=e.assigned_member_id and w.status='active'
    where coalesce(e.assigned_user_id,w.user_id) is not null and e.status not in ('won','lost') and public.crm_module_enabled(o.id)
    and e.follow_up_on<=public.crm_studio_today(e.organization_id)
    and not exists(select 1 from public.notifications n where n.subject_id=e.id and n.recipient_profile_id=coalesce(e.assigned_user_id,w.user_id)
      and n.event_type='crm.follow_up_due' and coalesce((n.payload->>'follow_up_on')::date,
        (n.created_at at time zone public.crm_follow_up_time_zone(e.organization_id))::date)=e.follow_up_on)
    for update of e skip locked
  loop
    perform public.crm_notify_enquiry(record_id,'crm.follow_up_due');
  end loop;
end $$;

-- Existing read/unread reminders for replaced dates belong in the archive.
do $$
begin
  perform set_config('lign.allow_notification_rpc_write','true',true);
  update public.notifications n set archived_at=clock_timestamp(),read_at=coalesce(n.read_at,clock_timestamp())
    from public.crm_enquiries e where n.subject_id=e.id and n.event_type='crm.follow_up_due' and n.archived_at is null
      and (e.status in ('won','lost') or e.follow_up_on is distinct from
        (n.created_at at time zone public.crm_follow_up_time_zone(e.organization_id))::date);
  perform set_config('lign.allow_notification_rpc_write','false',true);
end $$;

notify pgrst, 'reload schema';
