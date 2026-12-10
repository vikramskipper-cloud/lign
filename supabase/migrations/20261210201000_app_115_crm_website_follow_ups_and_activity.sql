create or replace function public.crm_public_website_form(p_token text)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('fields',config.settings - array['destination','assignee','emailAssignee','emailLeadership','thanks'],
    'thanks',config.settings->>'thanks','studioName',o.name,'logoPath',o.logo_path,'disciplines',public.crm_website_form_disciplines(w.organization_id))
  from public.crm_intake_links l join public.workspaces w on w.id=l.workspace_id
  join public.organizations o on o.id=w.organization_id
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
  follow_up_date date;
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
    select day into follow_up_date
    from (select public.crm_studio_today(v_org)+offset_days as day from generate_series(1,4) offset_days) calendar
    where extract(isodow from day)<6 order by day offset 1 limit 1;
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
    intake_channel,intake_id,intake_workspace_id,assigned_member_id,project_type,intake_project_type,intake_location,follow_up_on)
    values(v_org,left(coalesce(nullif(btrim(p_data->>'title'),''),v_name),120),destination_id,v_name,nullif(btrim(p_data->>'company'),''),
      v_email,v_phone,v_requirements,nullif(btrim(p_data->>'budget'),''),nullif(btrim(p_data->>'timeline'),''),v_source,
      p_channel,p_idempotency,v_link.workspace_id,assignee_id,type_id,type_label,location_value,follow_up_date)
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

drop trigger crm_log_enquiry on public.crm_enquiries;
create trigger crm_log_enquiry after update of status,project_id,follow_up_on,title,name,company,email,phone,
  requirements,budget,timeline,source,notes,workspace_id,intake_location,estimated_value,currency,assigned_user_id,assigned_member_id
  on public.crm_enquiries for each row execute function public.crm_log_enquiry();

notify pgrst, 'reload schema';
