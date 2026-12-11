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
  if old.status is distinct from new.status
    and not (new.status='new' and coalesce(current_setting('lign.crm_stage_correction',true),'')=new.id::text)
  then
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
    if not reopening and stage='new' and stage is distinct from old_record.status then
      -- This RPC writes the reasoned stage correction below.
      perform set_config('lign.crm_stage_correction',p_id::text,true);
    end if;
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
    if not reopening and stage='new' and stage is distinct from old_record.status then
      perform set_config('lign.crm_stage_correction','',true);
    end if;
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

notify pgrst, 'reload schema';
