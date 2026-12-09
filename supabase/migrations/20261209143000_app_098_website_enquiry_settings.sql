create table public.crm_website_form_settings (
  anchor_workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  settings jsonb not null default '{}'::jsonb
);
alter table public.crm_website_form_settings enable row level security;
revoke all on public.crm_website_form_settings from public,anon,authenticated;

alter table public.crm_enquiries add column intake_workspace_id uuid references public.workspaces(id),
  add column intake_project_type text check(length(intake_project_type)<=160),
  add column intake_location text check(length(intake_location)<=160);
update public.crm_enquiries set intake_workspace_id=workspace_id where intake_id is not null;
drop index public.crm_intake_submission_key;
create unique index crm_intake_submission_key on public.crm_enquiries(intake_workspace_id,intake_channel,intake_id)
  where intake_id is not null;

create function public.crm_website_form_defaults(p_org uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('phone',true,'company',true,'projectType',true,'location',true,'budget',true,
    'timeline',true,'message',true,'thanks','Thanks! We''ll be in touch within 2 working days.',
    'destination',public.organization_default_workspace(p_org),'assignee',null,
    'emailAssignee',false,'emailLeadership',true)
$$;

create function public.crm_website_form_settings_for_studio(p_org uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('anchor',w.id,'settings',public.crm_website_form_defaults(p_org)||coalesce(s.settings,case when f.workspace_id is not null then jsonb_build_object('destination',w.id) else '{}'::jsonb end),
    'token',f.public_token,'webhookEnabled',h.workspace_id is not null)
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

create function public.crm_save_website_form_settings(p_workspace uuid,p_patch jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare org uuid; current_settings jsonb; updated jsonb; entry record; destination_id uuid; assignee_id uuid;
begin
  select w.organization_id into org from public.workspaces w where w.id=p_workspace and w.status='active' and w.archived_at is null;
  if org is null or public.crm_org_access(org) is not true or public.lign_is_workspace_admin(p_workspace) is not true then
    raise exception 'Workspace leadership required' using errcode='42501';
  end if;
  if jsonb_typeof(p_patch) is distinct from 'object' then raise exception 'Invalid form settings' using errcode='22023'; end if;
  for entry in select * from jsonb_each(p_patch) loop
    case
      when entry.key in ('phone','company','projectType','location','budget','timeline','message','emailAssignee','emailLeadership') then
        if jsonb_typeof(entry.value)<>'boolean' then raise exception 'Choose on or off.' using errcode='22023'; end if;
      when entry.key='thanks' then
        if jsonb_typeof(entry.value)<>'string' or length(btrim(entry.value #>> '{}')) not between 1 and 300 then
          raise exception 'Enter a thank-you message up to 300 characters.' using errcode='22023';
        end if;
      when entry.key in ('destination','assignee') then
        if jsonb_typeof(entry.value) not in ('string','null') then raise exception 'Choose a valid destination or team member.' using errcode='22023'; end if;
      else raise exception 'Unknown website form setting.' using errcode='22023';
    end case;
  end loop;
  insert into public.crm_website_form_settings(anchor_workspace_id,settings)
    values(p_workspace,case when exists(select 1 from public.crm_intake_links where workspace_id=p_workspace and channel='form')
      then jsonb_build_object('destination',p_workspace) else '{}'::jsonb end) on conflict do nothing;
  select settings into current_settings from public.crm_website_form_settings where anchor_workspace_id=p_workspace for update;
  updated:=public.crm_website_form_defaults(org)||current_settings||p_patch;
  destination_id:=(updated->>'destination')::uuid;
  if p_patch ? 'destination' and destination_id is not null and not exists(
    select 1 from public.workspaces w where w.id=destination_id and w.organization_id=org
      and w.status='active' and w.archived_at is null and public.lign_is_workspace_admin(w.id)
  ) then raise exception 'Choose a workspace you manage.' using errcode='42501'; end if;
  if p_patch ? 'destination' and (current_settings->>'destination') is distinct from updated->>'destination' and not (p_patch ? 'assignee') then
    p_patch:=p_patch||jsonb_build_object('assignee',null);
    updated:=updated||jsonb_build_object('assignee',null);
  end if;
  assignee_id:=(updated->>'assignee')::uuid;
  if p_patch ? 'assignee' and assignee_id is not null and not exists(
    select 1 from public.workspace_members m join public.organization_members om on om.user_id=m.user_id and om.organization_id=org
    join public.organizations o on o.id=org
    where m.id=assignee_id and m.workspace_id=destination_id and m.status='active' and om.status='active'
      and (om.role in ('owner','admin') or o.settings->>'crm_access'='all_members')
  ) then raise exception 'Choose a team member with CRM access in that workspace.' using errcode='22023'; end if;
  update public.crm_website_form_settings set settings=current_settings||p_patch where anchor_workspace_id=p_workspace;
  return updated;
end $$;

create function public.crm_website_form_assignees(p_workspace uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'name',coalesce(nullif(p.display_name,''),p.email::text))
    order by p.display_name,m.id),'[]'::jsonb)
  from public.workspaces w join public.organizations o on o.id=w.organization_id
  join public.workspace_members m on m.workspace_id=w.id and m.status='active'
  join public.organization_members om on om.organization_id=o.id and om.user_id=m.user_id and om.status='active'
  join public.profiles p on p.id=m.user_id and p.status='active'
  where w.id=p_workspace and public.crm_org_access(o.id) and public.lign_is_workspace_admin(w.id)
    and (om.role in ('owner','admin') or o.settings->>'crm_access'='all_members')
$$;

create function public.crm_website_form_disciplines(p_org uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  with catalog as (
    select * from (values ('interiors','Interior design'),('architecture','Architecture'),('landscaping','Landscape design'),
      ('structures','Structural engineering'),('building_services','Building services (MEP)'),('construction','Construction coordination')) as d(id,label)
    union all
    select c->>'id',c->>'label' from public.organizations o
    cross join lateral jsonb_array_elements(coalesce(o.settings->'custom_disciplines','[]'::jsonb)) c where o.id=p_org
  )
  select coalesce(jsonb_object_agg(c.id,c.label),'{}')
  from catalog c join public.organizations o on o.id=p_org
  where (to_jsonb(o.design_disciplines)||coalesce(o.settings->'enabled_custom_disciplines','[]'::jsonb)) ? c.id
    or (coalesce(cardinality(o.design_disciplines),0)=0 and coalesce(jsonb_array_length(o.settings->'enabled_custom_disciplines'),0)=0
      and c.id in ('interiors','architecture','landscaping'))
$$;

create function public.crm_public_website_form(p_token text)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('fields',config.settings - array['destination','assignee','emailAssignee','emailLeadership','thanks'],
    'thanks',config.settings->>'thanks','disciplines',public.crm_website_form_disciplines(w.organization_id))
  from public.crm_intake_links l join public.workspaces w on w.id=l.workspace_id
  left join public.crm_website_form_settings s on s.anchor_workspace_id=w.id
  cross join lateral (select public.crm_website_form_defaults(w.organization_id)||coalesce(s.settings,'{}') as settings) config
  where p_token ~ '^[a-f0-9]{64}$' and l.channel='form' and l.token_hash=extensions.digest(p_token,'sha256')
    and w.status='active' and w.archived_at is null and public.crm_module_enabled(w.organization_id)
$$;

create function public.crm_queue_website_form_notices(p_enquiry uuid,p_settings jsonb)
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
      or ((p_settings->>'emailAssignee')::boolean and m.user_id=wm.user_id))
  on conflict(dedupe_key) where dedupe_key is not null do nothing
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
  type_label text;
  location_value text;
begin
  if p_channel is null or p_channel not in ('form','webhook') or p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'Intake link unavailable' using errcode='42501';
  end if;
  select l.* into v_link from public.crm_intake_links l join public.workspaces w on w.id=l.workspace_id
    where l.token_hash=extensions.digest(p_token,'sha256') and l.channel=p_channel and w.status='active' for share of l;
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
      type_label:=public.crm_website_form_disciplines(v_org)->>(p_data->>'projectType');
      if type_label is null then raise exception 'Choose an available project type.' using errcode='22023'; end if;
    end if;
    if (form_config->>'location')::boolean then location_value:=nullif(btrim(p_data->>'location'),''); end if;
  end if;
  v_source:=case when p_channel='form' then 'form' else 'other' end;
  insert into public.crm_enquiries(organization_id,title,workspace_id,name,company,email,phone,requirements,budget,timeline,source,
    intake_channel,intake_id,intake_workspace_id,assigned_member_id,intake_project_type,intake_location)
    values(v_org,left(coalesce(nullif(btrim(p_data->>'title'),''),v_name),120),destination_id,v_name,nullif(btrim(p_data->>'company'),''),
      v_email,v_phone,v_requirements,nullif(btrim(p_data->>'budget'),''),nullif(btrim(p_data->>'timeline'),''),v_source,
      p_channel,p_idempotency,v_link.workspace_id,assignee_id,type_label,location_value)
    returning id into v_id;
  if p_channel='form' then perform public.crm_queue_website_form_notices(v_id,form_config); end if;
  return v_id;
end $$;


revoke all on function public.crm_website_form_defaults(uuid),public.crm_website_form_settings_for_studio(uuid),
  public.crm_save_website_form_settings(uuid,jsonb),public.crm_website_form_assignees(uuid),public.crm_website_form_disciplines(uuid),
  public.crm_public_website_form(text),public.crm_queue_website_form_notices(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.crm_website_form_settings_for_studio(uuid),public.crm_save_website_form_settings(uuid,jsonb),
  public.crm_website_form_assignees(uuid) to authenticated;
grant execute on function public.crm_public_website_form(text) to anon,authenticated;
create or replace function public.claim_crm_reminder_batch()
returns setof public.email_outbox
language plpgsql security definer set search_path = ''
as $$
begin
  update public.email_outbox
    set status = 'failed', locked_until = null, lock_token = null, last_error = 'Delivery attempts exhausted'
    where template in ('crm_approval_reminder','crm_website_enquiry')
      and status = 'queued' and attempts >= 5 and (locked_until is null or locked_until < now());
  return query
  with jobs as (
    select id from public.email_outbox
    where template in ('crm_approval_reminder','crm_website_enquiry')
      and status = 'queued' and attempts < 5 and (locked_until is null or locked_until < now())
    order by created_at, id limit 10 for update skip locked
  )
  update public.email_outbox q
    set locked_until = now() + interval '10 minutes', lock_token = gen_random_uuid(), attempts = q.attempts + 1
    from jobs where q.id = jobs.id returning q.*;
end;
$$;

notify pgrst, 'reload schema';
