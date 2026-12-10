-- Keep the contact log and follow-up lifecycle as the source for typed touchpoints.
create function public.crm_touchpoint_when(p_data jsonb,p_time_zone text)
returns timestamptz language plpgsql set search_path='' as $$
declare
  occurred_at timestamptz;
begin
  if nullif(p_data->>'date','') is null and nullif(p_data->>'time','') is null then return clock_timestamp(); end if;
  if coalesce(p_data->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or coalesce(p_data->>'time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'Choose a contact date and enter a time in HH:MM format.' using errcode='22023';
  end if;
  occurred_at:=((p_data->>'date')::date+(p_data->>'time')::time) at time zone p_time_zone;
  if occurred_at>clock_timestamp() then raise exception 'Contact time cannot be in the future.' using errcode='22023'; end if;
  return occurred_at;
end $$;

create function public.crm_log_enquiry_touchpoint(p_enquiry uuid,p_expected timestamptz,p_data jsonb)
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
  snapshot:=public.crm_follow_up_replay(e.id,time_zone);
  perform set_config('lign.crm_follow_up_replay',e.id::text,true);
  update public.crm_enquiries set last_follow_up_at=recorded_at,last_contact_outcome=p_outcome,
    follow_up_on=(snapshot->>'date')::date,next_follow_up_action=snapshot->>'action',
    follow_up_set_by_touchpoint_id=(snapshot->>'setter')::bigint,updated_at=recorded_at,
    status=case when e.status='new' and coalesce((p_data->>'advanceStage')::boolean,true) and p_outcome in ('spoke','callback_requested','portfolio_requested','details_received')
      then 'contacted' else e.status end
    where id=e.id;
  perform set_config('lign.crm_follow_up_replay','',true);
end $$;

create or replace function public.crm_log_contact(p_enquiry uuid,p_expected timestamptz,p_outcome text,p_note text,
  p_portfolio_url text,p_follow_up text,p_next_date date,p_next_action text)
returns void language sql security definer set search_path='' as $$
  select public.crm_log_enquiry_touchpoint(p_enquiry,p_expected,jsonb_build_object(
    'outcome',p_outcome,'note',p_note,'portfolioUrl',p_portfolio_url,'followUp',p_follow_up,
    'nextDate',p_next_date,'nextAction',p_next_action))
$$;

-- Preserve the original text as a single editable note in the timeline.
insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail,created_at)
  select organization_id,id,created_by,'enquiry_note',
    jsonb_build_object('kind','note','note',notes,'occurredAt',updated_at),updated_at
  from public.crm_enquiries where nullif(btrim(notes),'') is not null;
update public.crm_enquiries set notes='' where nullif(btrim(notes),'') is not null;

create or replace function public.crm_change_touchpoint(p_enquiry uuid,p_expected timestamptz,p_touchpoint bigint,p_change text,p_data jsonb)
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
      occurred_at:=case when p_data ? 'date' then public.crm_touchpoint_when(p_data,time_zone)
        else coalesce((contact.detail->>'occurredAt')::timestamptz,contact.created_at) end;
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
    occurred_at:=case when p_data ? 'date' then public.crm_touchpoint_when(p_data,time_zone)
      else coalesce((contact.detail->>'occurredAt')::timestamptz,contact.created_at) end;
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

  select * into latest from public.crm_history where enquiry_id=e.id and event='contact_logged' order by id desc limit 1;
  perform set_config('lign.crm_follow_up_replay',e.id::text,true);
  update public.crm_enquiries set follow_up_on=case when current_setter then (snapshot->>'date')::date else e.follow_up_on end,
    next_follow_up_action=case when current_setter then snapshot->>'action' else e.next_follow_up_action end,
    follow_up_set_by_touchpoint_id=case when current_setter then (snapshot->>'setter')::bigint else e.follow_up_set_by_touchpoint_id end,
    last_contact_outcome=latest.detail->>'outcome',last_follow_up_at=latest.created_at,updated_at=recorded_at
    where id=e.id;
  perform set_config('lign.crm_follow_up_replay','',true);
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

revoke all on function public.crm_touchpoint_when(jsonb,text),
  public.crm_log_enquiry_touchpoint(uuid,timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.crm_log_enquiry_touchpoint(uuid,timestamptz,jsonb) to authenticated;

notify pgrst, 'reload schema';
