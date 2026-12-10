-- Restore the last recorded open stage using the existing enquiry activity.
create or replace function public.crm_save_enquiry(p_workspace uuid,p_id uuid,p_data jsonb,p_expected timestamptz default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  old_record public.crm_enquiries; org uuid; enquiry uuid; linked_client uuid;
  assigned_user uuid;
  reopening boolean:=false;
  previous_open_stage text;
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
  if old_record.status='lost' and stage in ('reopen','new','contacted','proposal_sent') then
    select h.detail->>'from' into previous_open_stage
    from public.crm_history h
    where h.enquiry_id=p_id and h.event='stage_changed'
      and h.detail->>'to' in ('won','lost')
      and h.detail->>'from' in ('new','contacted','proposal_sent')
    order by h.id desc limit 1;
    stage:=coalesce(previous_open_stage,'new');
    reason:=null;
    reopening:=true;
  elsif stage='reopen' then
    raise exception 'Only a lost enquiry can be reopened.' using errcode='22023';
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
      follow_up_on=case when not reopening then nullif(p_data->>'follow_up_on','')::date end,
      assigned_member_id=assignee,assigned_user_id=assigned_user,client_id=linked_client,
      contact_id=case when old_record.client_id is not distinct from linked_client then old_record.contact_id end,lost_reason=reason,estimated_value=nullif(p_data->>'estimated_value','')::numeric,
      currency=nullif(upper(btrim(p_data->>'currency')),''),
      intake_location=case when p_data ? 'location' then nullif(btrim(p_data->>'location'),'') else old_record.intake_location end,
      updated_at=clock_timestamp() where id=p_id returning id into enquiry;
  end if;
  return enquiry;
end $$;

notify pgrst, 'reload schema';
