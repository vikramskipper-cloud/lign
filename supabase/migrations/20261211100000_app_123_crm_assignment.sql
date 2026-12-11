-- Assign enquiries in the same transaction as intake or the action that picks them up.
alter table public.crm_enquiries add column assignee_picked_up_at timestamptz;

create function public.crm_sole_enquiry_assignee(p_org uuid)
returns uuid language sql stable set search_path='' as $$
  select (array_agg(m.user_id))[1]
  from public.organization_members m join public.profiles p on p.id=m.user_id
  where m.organization_id=p_org and m.status='active' and p.status='active'
  having count(*)=1
$$;

create function public.crm_enquiry_assignment_options(p_org uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('assignees',public.crm_enquiry_assignees(p_org),
    'soleAssigneeId',case when public.crm_org_access(p_org) then public.crm_sole_enquiry_assignee(p_org) end)
$$;

create function public.crm_default_enquiry_assignee()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.assigned_user_id is null and new.assigned_member_id is null then
    new.assigned_user_id:=public.crm_sole_enquiry_assignee(new.organization_id);
    if new.assigned_user_id is not null then
      select id into new.assigned_member_id from public.workspace_members
      where workspace_id=new.workspace_id and user_id=new.assigned_user_id and status='active';
    end if;
  end if;
  return new;
end $$;

create trigger crm_default_enquiry_assignee before insert or update of assigned_user_id,assigned_member_id
  on public.crm_enquiries for each row execute function public.crm_default_enquiry_assignee();

create function public.crm_pick_up_enquiry(p_enquiry uuid)
returns void language sql set search_path='' as $$
  update public.crm_enquiries e set assigned_user_id=auth.uid(),
    assigned_member_id=(select m.id from public.workspace_members m
      where m.workspace_id=e.workspace_id and m.user_id=auth.uid() and m.status='active'),
    assignee_picked_up_at=clock_timestamp(),updated_at=clock_timestamp()
    where e.id=p_enquiry and e.assigned_user_id is null and e.assigned_member_id is null
      and auth.uid() is not null and public.crm_org_access(e.organization_id)
$$;

revoke all on function public.crm_sole_enquiry_assignee(uuid),public.crm_default_enquiry_assignee(),
  public.crm_pick_up_enquiry(uuid),public.crm_enquiry_assignment_options(uuid) from public,anon,authenticated;
grant execute on function public.crm_enquiry_assignment_options(uuid) to authenticated;

create or replace function public.crm_log_enquiry() returns trigger language plpgsql security definer set search_path='' as $$
declare
  before_row jsonb;
  after_row jsonb;
  changes jsonb;
  previous_assignee uuid;
  current_assignee uuid;
  change_kind text;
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
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(new.organization_id,new.id,auth.uid(),'stage_changed',jsonb_build_object('from',old.status,'to',new.status,'reason',new.lost_reason));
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

drop trigger crm_log_enquiry on public.crm_enquiries;
create trigger crm_log_enquiry after insert or update of status,project_id,follow_up_on,title,name,company,email,phone,
  project_type,requirements,budget,timeline,source,notes,workspace_id,intake_location,estimated_value,currency,
  assigned_user_id,assigned_member_id,client_id
  on public.crm_enquiries for each row execute function public.crm_log_enquiry();

create or replace function public.crm_queue_website_form_notices(p_enquiry uuid,p_settings jsonb)
returns void language sql security definer set search_path='' as $$
  insert into public.email_outbox(to_email,template,payload,dedupe_key)
  select p.email,'crm_website_enquiry',jsonb_build_object('enquiry_id',e.id,'org_id',e.organization_id,'studio',o.name),
    'crm-website-enquiry:'||e.id||':'||p.id
  from public.crm_enquiries e join public.organizations o on o.id=e.organization_id
  join public.organization_members m on m.organization_id=o.id and m.status='active'
  join public.profiles p on p.id=m.user_id and p.status='active'
  left join public.workspace_members wm on wm.id=e.assigned_member_id and wm.status='active'
  where e.id=p_enquiry and (m.role in ('owner','admin') or o.settings->>'crm_access'='all_members')
    and (((p_settings->>'emailLeadership')::boolean and m.role in ('owner','admin'))
      or ((p_settings->>'emailAssignee')::boolean and m.user_id=coalesce(e.assigned_user_id,wm.user_id)))
  on conflict(dedupe_key) where dedupe_key is not null do nothing
$$;

create or replace function public.crm_touchpoint_when(p_data jsonb,p_time_zone text)
returns timestamptz language plpgsql set search_path='' as $$
declare
  occurred_at timestamptz;
begin
  if nullif(p_data->>'occurredAt','') is not null then
    if (p_data->>'occurredAt') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' then
      raise exception 'Choose a valid contact date and time.' using errcode='22023';
    end if;
    occurred_at:=(p_data->>'occurredAt')::timestamptz;
    if occurred_at>clock_timestamp() then raise exception 'Contact time cannot be in the future.' using errcode='22023'; end if;
    return occurred_at;
  end if;
  if nullif(p_data->>'date','') is null and nullif(p_data->>'time','') is null then return clock_timestamp(); end if;
  if coalesce(p_data->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or coalesce(p_data->>'time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'Choose a contact date and enter a time in HH:MM format.' using errcode='22023';
  end if;
  occurred_at:=((p_data->>'date')::date+(p_data->>'time')::time) at time zone p_time_zone;
  if occurred_at>clock_timestamp() then raise exception 'Contact time cannot be in the future.' using errcode='22023'; end if;
  return occurred_at;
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
  if p_outcome<>'no_answer' or p_follow_up='schedule' then
    perform public.crm_pick_up_enquiry(e.id);
  end if;
end $$;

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
      occurred_at:=case when p_data ? 'occurredAt' or p_data ? 'date' then public.crm_touchpoint_when(p_data,time_zone)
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
    occurred_at:=case when p_data ? 'occurredAt' or p_data ? 'date' then public.crm_touchpoint_when(p_data,time_zone)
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
    if not reopening and stage not in ('won','lost') and next_date is not null
      and old_record.assigned_user_id is null and old_record.assigned_member_id is null
      and (next_date is distinct from old_record.follow_up_on
        or (p_data ? 'next_follow_up_action' and next_action is distinct from old_record.next_follow_up_action)) then
      perform public.crm_pick_up_enquiry(enquiry);
    end if;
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
    perform public.crm_pick_up_enquiry(p_enquiry);
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(org,p_enquiry,auth.uid(),'converted',jsonb_build_object('projectId',project,'projectName',p_name));
    insert into public.activity_events(workspace_id,project_id,actor_profile_id,actor_kind,event_type,subject_kind,subject_id,subject_label)
      values(p_workspace,project,auth.uid(),'user','crm.enquiry_converted','project',project,'Converted from enquiry '||enquiry.title);
  end if;
  return project;
end $$;

-- Run existing assignment notifications and audit for the remaining member if a studio becomes solo.
create function public.crm_assign_solo_studio_queue()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.status='active' and (tg_op='DELETE' or new.status is distinct from old.status)
    and public.crm_sole_enquiry_assignee(old.organization_id) is not null then
    update public.crm_enquiries set assigned_user_id=null,updated_at=clock_timestamp()
    where organization_id=old.organization_id and assigned_user_id is null and assigned_member_id is null;
  end if;
  return null;
end $$;

revoke all on function public.crm_assign_solo_studio_queue() from public,anon,authenticated;
create trigger crm_assign_solo_studio_queue after delete or update of status on public.organization_members
  for each row execute function public.crm_assign_solo_studio_queue();

-- Historical assignments appear in Activity without flooding the notification inbox.
alter table public.crm_enquiries disable trigger crm_emit_enquiry_notifications;
with solo_studios as materialized (
  select id from public.organizations where public.crm_sole_enquiry_assignee(id) is not null
)
update public.crm_enquiries e set assigned_user_id=null,updated_at=clock_timestamp()
from solo_studios s where e.organization_id=s.id and e.assigned_user_id is null and e.assigned_member_id is null;
alter table public.crm_enquiries enable trigger crm_emit_enquiry_notifications;

notify pgrst, 'reload schema';
