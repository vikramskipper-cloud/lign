alter table public.crm_intake_links add column enabled boolean not null default true;

create function public.crm_studio_today(p_org uuid) returns date
language sql stable set search_path='' as $$
  select (now() at time zone coalesce((
    select zone.name from public.organizations o join pg_catalog.pg_timezone_names zone
      on zone.name=o.settings->'regional'->>'timeZone' where o.id=p_org
  ),'UTC'))::date
$$;

create function public.crm_lost_follow_up(p_enquiry uuid) returns jsonb
language sql stable set search_path='' as $$
  with loss as (
    select h.id,h.created_at from public.crm_history h
    where h.enquiry_id=p_enquiry and h.event='stage_changed' and h.detail->>'to'='lost'
    order by h.id desc limit 1
  )
  select h.detail from loss join public.crm_history h
    on h.enquiry_id=p_enquiry and h.created_at=loss.created_at and h.id>loss.id
    and h.event='follow_up_cleared'
  where h.id < coalesce((select min(s.id) from public.crm_history s
    where s.enquiry_id=p_enquiry and s.id>loss.id and s.event='stage_changed'),9223372036854775807)
  order by h.id limit 1
$$;

revoke all on function public.crm_studio_today(uuid),public.crm_lost_follow_up(uuid) from public,anon,authenticated;
grant execute on function public.crm_lost_follow_up(uuid) to authenticated;

create or replace function public.crm_manage_intake(p_workspace uuid,p_channel text,p_action text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_token text;
  v_link public.crm_intake_links;
  already_live boolean;
  publication_recorded boolean;
  first_publish boolean:=false;
begin
  if not public.lign_is_workspace_admin(p_workspace) or public.crm_can_access(p_workspace) is not true then raise exception 'Workspace leadership required' using errcode='42501'; end if;
  if p_channel is null or p_channel not in ('form','webhook') or p_action is null or p_action not in ('status','rotate','revoke','pause','resume')
    or (p_action in ('pause','resume') and p_channel<>'form') then
    raise exception 'Invalid intake action' using errcode='22023';
  end if;
  if p_channel='form' and p_action<>'status' then
    perform pg_advisory_xact_lock(hashtextextended('crm:website-form:'||p_workspace,0));
    already_live:=exists(select 1 from public.crm_intake_links where workspace_id=p_workspace and channel='form');
    if already_live or p_action in ('rotate','resume') then
      -- Settings made through the page already have a row. Legacy direct callers route to the anchor.
      insert into public.crm_website_form_settings as config(anchor_workspace_id,settings,first_published_at)
        values(p_workspace,jsonb_build_object('destination',p_workspace),clock_timestamp())
        on conflict(anchor_workspace_id) do update set first_published_at=excluded.first_published_at
        where config.first_published_at is null
        returning true into publication_recorded;
      first_publish:=p_action in ('rotate','resume') and not already_live and coalesce(publication_recorded,false)
        and not exists(select 1 from public.crm_enquiries where intake_workspace_id=p_workspace and intake_channel='form');
    end if;
  end if;
  if p_action='revoke' then
    delete from public.crm_intake_links where workspace_id=p_workspace and channel=p_channel;
  elsif p_action='pause' then
    update public.crm_intake_links set enabled=false where workspace_id=p_workspace and channel=p_channel returning * into v_link;
  elsif p_action='resume' and already_live then
    update public.crm_intake_links set enabled=true where workspace_id=p_workspace and channel=p_channel returning * into v_link;
  elsif p_action in ('rotate','resume') then
    v_token := encode(extensions.gen_random_bytes(32),'hex');
    insert into public.crm_intake_links(workspace_id,channel,token_hash,public_token)
      values(p_workspace,p_channel,extensions.digest(v_token,'sha256'),case when p_channel='form' then v_token end)
      on conflict(workspace_id,channel) do update set token_hash=excluded.token_hash,
        public_token=excluded.public_token,enabled=true,created_at=now()
      returning * into v_link;
  else
    select * into v_link from public.crm_intake_links where workspace_id=p_workspace and channel=p_channel;
  end if;
  return jsonb_build_object('enabled',coalesce(v_link.enabled,false),'token',case when v_link.enabled then coalesce(v_token,v_link.public_token) end)
    || case when first_publish then jsonb_build_object('firstPublished',true) else '{}'::jsonb end;
end $$;

create or replace function public.crm_website_form_settings_for_studio(p_org uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('anchor',w.id,'settings',public.crm_website_form_defaults(p_org)||coalesce(s.settings,case when f.workspace_id is not null then jsonb_build_object('destination',w.id) else '{}'::jsonb end),
    'token',case when f.enabled then f.public_token end,'webhookEnabled',h.workspace_id is not null)
  from public.workspaces w
  left join public.crm_website_form_settings s on s.anchor_workspace_id=w.id
  left join public.crm_intake_links f on f.workspace_id=w.id and f.channel='form'
  left join public.crm_intake_links h on h.workspace_id=w.id and h.channel='webhook'
  where w.organization_id=p_org and w.status='active' and w.archived_at is null
    and public.crm_org_access(p_org) and public.lign_is_workspace_admin(w.id)
  order by (s.anchor_workspace_id is not null) desc,(f.workspace_id is not null) desc,
    (w.id=public.organization_default_workspace(p_org)) desc,(h.workspace_id is not null) desc,w.created_at,w.id
  limit 1
$$;

create or replace function public.crm_public_website_form(p_token text)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('fields',config.settings - array['destination','assignee','emailAssignee','emailLeadership','thanks'],
    'thanks',config.settings->>'thanks','disciplines',public.crm_website_form_disciplines(w.organization_id))
  from public.crm_intake_links l join public.workspaces w on w.id=l.workspace_id
  left join public.crm_website_form_settings s on s.anchor_workspace_id=w.id
  cross join lateral (select public.crm_website_form_defaults(w.organization_id)||coalesce(s.settings,'{}') as settings) config
  where p_token ~ '^[a-f0-9]{64}$' and l.enabled and l.channel='form' and l.token_hash=extensions.digest(p_token,'sha256')
    and w.status='active' and w.archived_at is null and public.crm_module_enabled(w.organization_id)
$$;

create or replace function public.crm_submit_intake(
  p_channel text,p_token text,p_idempotency text,p_data jsonb,p_fingerprint text
)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_link public.crm_intake_links;
  v_bucket timestamptz := date_trunc('minute',now());
  v_name text := btrim(coalesce(p_data->>'name',''));
  v_email text := nullif(lower(btrim(p_data->>'email')),'');
  v_phone text := nullif(btrim(p_data->>'phone'),'');
  v_requirements text := btrim(coalesce(p_data->>'requirements',''));
  v_source text;
  v_id uuid;
  v_count integer;
  v_org uuid;
  form_config jsonb;
  destination_id uuid;
  assignee_id uuid;
  type_id text;
  type_label text;
  location_value text;
begin
  if p_channel is null or p_channel not in ('form','webhook') or p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'Intake link unavailable' using errcode='42501';
  end if;
  select l.* into v_link from public.crm_intake_links l join public.workspaces w on w.id=l.workspace_id
    where l.token_hash=extensions.digest(p_token,'sha256') and l.channel=p_channel and l.enabled and w.status='active' and w.archived_at is null for share of l;
  if v_link.workspace_id is null then raise exception 'Intake link unavailable' using errcode='42501'; end if;
  select organization_id into v_org from public.workspaces where id=v_link.workspace_id;
  perform 1 from public.organizations where id=v_org for share;
  if public.crm_module_enabled(v_org) is not true then raise exception 'Intake link unavailable' using errcode='42501'; end if;
  if p_idempotency is null or p_idempotency !~ '^[A-Za-z0-9:_-]{8,120}$'
    or v_name='' or (p_channel='form' and v_email is null)
    or (p_channel='webhook' and (v_requirements='' or (v_email is null and v_phone is null))) then
    raise exception 'Required enquiry fields are missing' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_link.workspace_id::text||':'||p_channel||':'||p_idempotency,83));
  select id into v_id from public.crm_enquiries where intake_workspace_id=v_link.workspace_id and intake_channel=p_channel
    and intake_id=p_idempotency;
  if v_id is not null then return v_id; end if;

  -- The workspace limit holds even when a client changes the apparent address.
  insert into public.crm_intake_rates(workspace_id,channel,bucket,scope_hash,submissions)
    values(v_link.workspace_id,p_channel,v_bucket,'workspace',1)
    on conflict(workspace_id,channel,bucket,scope_hash) do update set submissions=crm_intake_rates.submissions+1
    returning submissions into v_count;
  if v_count>60 then raise exception 'Too many submissions. Try again shortly.' using errcode='PT429'; end if;
  if p_channel='form' and p_fingerprint ~ '^[0-9a-f]{64}$' then
    insert into public.crm_intake_rates(workspace_id,channel,bucket,scope_hash,submissions)
      values(v_link.workspace_id,p_channel,v_bucket,p_fingerprint,1)
      on conflict(workspace_id,channel,bucket,scope_hash) do update set submissions=crm_intake_rates.submissions+1
      returning submissions into v_count;
    if v_count>5 then raise exception 'Too many submissions. Try again shortly.' using errcode='PT429'; end if;
  end if;
  delete from public.crm_intake_rates where bucket<now()-interval '1 day'
    and (workspace_id,channel,bucket,scope_hash) in (
      select workspace_id,channel,bucket,scope_hash from public.crm_intake_rates where bucket<now()-interval '1 day'
        order by bucket limit 50 for update skip locked
    );
  destination_id:=v_link.workspace_id;
  if p_channel='form' then
    form_config:=public.crm_website_form_defaults(v_org)||(coalesce((select s.settings from public.crm_website_form_settings s
      where s.anchor_workspace_id=v_link.workspace_id),'{}'::jsonb));
    -- Existing links without saved routing keep their original workspace.
    if exists(select 1 from public.crm_website_form_settings s where s.anchor_workspace_id=v_link.workspace_id) then
      destination_id:=(form_config->>'destination')::uuid;
    end if;
    if destination_id is not null and not exists(select 1 from public.workspaces w where w.id=destination_id
      and w.organization_id=v_org and w.status='active' and w.archived_at is null) then destination_id:=null; end if;
    select m.id into assignee_id from public.workspace_members m join public.organization_members om on om.user_id=m.user_id
      join public.organizations o on o.id=v_org
      where m.id=(form_config->>'assignee')::uuid and m.workspace_id=destination_id and m.status='active'
        and om.organization_id=v_org and om.status='active' and (om.role in ('owner','admin') or o.settings->>'crm_access'='all_members');
    if not (form_config->>'company')::boolean then p_data:=p_data-'company'; end if;
    if not (form_config->>'phone')::boolean then v_phone:=null; end if;
    if not (form_config->>'budget')::boolean then p_data:=p_data-'budget'; end if;
    if not (form_config->>'timeline')::boolean then p_data:=p_data-'timeline'; end if;
    if not (form_config->>'message')::boolean then v_requirements:=''; end if;
    if (form_config->>'projectType')::boolean and nullif(p_data->>'projectType','') is not null then
      type_id:=p_data->>'projectType';
      type_label:=public.crm_website_form_disciplines(v_org)->>type_id;
      if type_label is null then raise exception 'Choose an available project type.' using errcode='22023'; end if;
    end if;
    if (form_config->>'location')::boolean then location_value:=nullif(btrim(p_data->>'location'),''); end if;
  end if;
  v_source:=case when p_channel='form' then 'form' else 'other' end;
  insert into public.crm_enquiries(organization_id,title,workspace_id,name,company,email,phone,requirements,budget,timeline,source,
    intake_channel,intake_id,intake_workspace_id,assigned_member_id,project_type,intake_project_type,intake_location)
    values(v_org,left(coalesce(nullif(btrim(p_data->>'title'),''),v_name),120),destination_id,v_name,nullif(btrim(p_data->>'company'),''),
      v_email,v_phone,v_requirements,nullif(btrim(p_data->>'budget'),''),nullif(btrim(p_data->>'timeline'),''),v_source,
      p_channel,p_idempotency,v_link.workspace_id,assignee_id,type_id,type_label,location_value)
    returning id into v_id;
  if p_channel='form' then perform public.crm_queue_website_form_notices(v_id,form_config); end if;
  return v_id;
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
  if new.status in ('won','lost') and old.follow_up_on is not null and new.follow_up_on is null then
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(new.organization_id,new.id,auth.uid(),'follow_up_cleared',jsonb_build_object('previousDate',old.follow_up_on,'previousAction',old.next_follow_up_action));
  end if;
  return new;
end $$;

create or replace function public.crm_save_enquiry(p_workspace uuid,p_id uuid,p_data jsonb,p_expected timestamptz default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  old_record public.crm_enquiries; org uuid; enquiry uuid; linked_client uuid;
  assigned_user uuid;
  reopening boolean:=false;
  previous_open_stage text;
  previous_follow_up jsonb;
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
    previous_follow_up:=public.crm_lost_follow_up(p_id);
    if not coalesce((p_data->>'reschedule_on_reopen')::boolean,false) then
      next_date:=(previous_follow_up->>'previousDate')::date;
      if next_date<public.crm_studio_today(org) then next_date:=null; end if;
    end if;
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
  if p_id is not null and stage not in ('won','lost')
    and next_date is distinct from old_record.follow_up_on and next_date<public.crm_studio_today(org) then
    raise exception 'Choose a follow-up date today or later.' using errcode='22023';
  end if;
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
      next_follow_up_action=case when reopening then
        case when next_date is not null then previous_follow_up->>'previousAction' end
        when next_date is not null then old_record.next_follow_up_action end,
      assigned_member_id=assignee,assigned_user_id=assigned_user,client_id=linked_client,
      contact_id=case when old_record.client_id is not distinct from linked_client then old_record.contact_id end,lost_reason=reason,estimated_value=nullif(p_data->>'estimated_value','')::numeric,
      currency=nullif(upper(btrim(p_data->>'currency')),''),
      intake_location=case when p_data ? 'location' then nullif(btrim(p_data->>'location'),'') else old_record.intake_location end,
      updated_at=clock_timestamp() where id=p_id returning id into enquiry;
  end if;
  return enquiry;
end $$;

notify pgrst, 'reload schema';
