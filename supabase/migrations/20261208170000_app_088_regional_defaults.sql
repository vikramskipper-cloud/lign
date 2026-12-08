-- Preserve legacy display fields while editing currency and time zone.
create or replace function public.save_organization_preferences(p_org uuid, p_section text, p_value jsonb, p_expected bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare
  o public.organizations%rowtype;
  v_version bigint;
  v_name text;
  v_logo text;
  v_site text;
  v_questions jsonb;
begin
  if not public.lign_is_org_admin(p_org) then
    raise exception 'Organisation owner or administrator access required' using errcode = '42501';
  end if;
  select * into o from public.organizations where id = p_org for update;
  v_version := coalesce((o.settings->>'preferences_version')::bigint, 0);
  if p_expected is distinct from v_version then
    raise exception 'Settings changed. Reload before saving.' using errcode = 'PT409';
  end if;
  if jsonb_typeof(p_value) is distinct from 'object' then
    raise exception 'Choose valid settings.' using errcode = '22023';
  end if;

  if p_section = 'profile' then
    v_name := regexp_replace(coalesce(p_value->>'name', ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
    v_site := nullif(trim(p_value->>'website'), '');
    v_logo := nullif(p_value->>'logoPath', '');
    if char_length(v_name) not between 1 and 120 then
      raise exception 'Enter a studio name of up to 120 characters.' using errcode = '22023';
    end if;
    if v_site is not null and (char_length(v_site) > 300 or v_site !~* '^https?://[a-z0-9][a-z0-9.-]*([:/?#][^[:space:]]*)?$') then
      raise exception 'Enter a valid website URL.' using errcode = '22023';
    end if;
    if v_logo is not null and (v_logo !~ ('^' || p_org::text || '/[a-f0-9-]+[.](png|jpg|webp)$')
       or not exists (select 1 from storage.objects where bucket_id = 'studio-logos' and name = v_logo)) then
      raise exception 'Choose a logo uploaded to this studio.' using errcode = '22023';
    end if;
    update public.organizations set name = v_name, logo_path = v_logo,
      settings = jsonb_set(jsonb_set(settings, '{website}', coalesce(to_jsonb(v_site), 'null'::jsonb)),
        '{preferences_version}', to_jsonb(v_version + 1)) where id = p_org;
  elsif p_section = 'regional' then
    if coalesce(p_value->>'currency','') !~ '^[A-Z]{3}$'
       or not exists(select 1 from pg_catalog.pg_timezone_names where name = p_value->>'timeZone') then
      raise exception 'Choose a valid currency and time zone.' using errcode = '22023';
    end if;
    update public.organizations set settings = jsonb_set(jsonb_set(settings,'{regional}',
      coalesce(settings->'regional','{}'::jsonb) ||
      jsonb_build_object('currency',p_value->>'currency','timeZone',p_value->>'timeZone')),
      '{preferences_version}',to_jsonb(v_version + 1)) where id = p_org;
  elsif p_section = 'questions' then
    v_questions := p_value->'questions';
    if not coalesce((p_value->>'discipline') = any(o.design_disciplines),false)
       or jsonb_typeof(v_questions) is distinct from 'array' then
      raise exception 'Choose questions for a selected discipline.' using errcode = '22023';
    end if;
    if jsonb_array_length(v_questions) > 20 or exists (
      select 1 from jsonb_array_elements(v_questions) q
      where jsonb_typeof(q) <> 'object' or coalesce(length(trim(q->>'label')),0) not between 1 and 160
        or coalesce(length(q->>'help'),0) > 600 or coalesce(q->>'id','') !~ '^[a-z0-9_-]{1,80}$'
    ) or jsonb_array_length(v_questions) <> (select count(distinct q->>'id') from jsonb_array_elements(v_questions) q) then
      raise exception 'Use up to 20 unique questions with a title.' using errcode = '22023';
    end if;
    update public.organizations set settings = jsonb_set(jsonb_set(settings,'{brief_questions}',
      coalesce(settings->'brief_questions','{}'::jsonb) ||
        jsonb_build_object(p_value->>'discipline', v_questions)), '{preferences_version}',to_jsonb(v_version + 1)) where id = p_org;
  elsif p_section = 'approvals' then
    if jsonb_typeof(p_value->'internalReview') is distinct from 'boolean'
       or jsonb_typeof(p_value->'partialBrief') is distinct from 'boolean'
       or coalesce(p_value->>'clientSenders','') not in ('leads','contributors')
       or coalesce(p_value->>'reminderDays','') not in ('0','3','7') then
      raise exception 'Choose valid approval preferences.' using errcode = '22023';
    end if;
    update public.organizations set settings = jsonb_set(jsonb_set(settings,'{approval_preferences}',
      jsonb_build_object('internalReview',p_value->'internalReview','partialBrief',p_value->'partialBrief',
        'clientSenders',p_value->>'clientSenders','reminderDays',(p_value->>'reminderDays')::int)),
      '{preferences_version}',to_jsonb(v_version + 1)) where id = p_org;
  else
    raise exception 'Unknown settings section.' using errcode = '22023';
  end if;
end;
$$;

create or replace function public.get_project_invitation_context(p_invitation_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('studio', coalesce(o.name, w.name), 'logoPath', o.logo_path, 'website', o.settings->>'website', 'projects', coalesce((
    select jsonb_agg(jsonb_build_object('id', assignment.id, 'name', assignment.name, 'role', assignment.role)
      order by lower(assignment.name), assignment.id, assignment.role)
    from (
      select p.id, p.name, pp.role
      from public.stakeholders s
      join public.project_participants pp on pp.stakeholder_id = s.id and pp.status = 'active'
      join public.projects p on p.id = pp.project_id and p.workspace_id = w.id
      where s.workspace_id = w.id and lower(s.email::text) = lower(i.email::text)
        and s.status in ('active', 'invited') and p.archived_at is null and p.status <> 'archived'
      union
      select p.id, p.name, 'delivery'
      from public.stakeholders s
      join public.final_delivery_guest_recipients g on g.stakeholder_id = s.id
      join public.releases r on r.id = g.release_id and r.workspace_id = w.id
      join public.projects p on p.id = r.project_id
      where s.workspace_id = w.id and lower(s.email::text) = lower(i.email::text)
        and s.status in ('active', 'invited') and r.status = 'released' and r.release_type = 'final'
        and p.archived_at is null and p.status <> 'archived'
    ) assignment
  ), '[]'::jsonb))
  from public.invitations i
  join public.workspaces w on w.id = i.workspace_id
  left join public.organizations o on o.id = w.organization_id
  where i.id = p_invitation_id and i.kind = 'stakeholder'
    and i.status = 'sent' and i.expires_at > now();
$$;

-- Seed the owner's browser defaults once, in the same transaction as onboarding.
create function public.seed_owner_regional_defaults(p_workspace uuid, p_time_zone text, p_currency text)
returns void language plpgsql security definer set search_path = '' as $$
declare studio uuid;
begin
  select organization_id into studio from public.workspaces where id = p_workspace;
  if studio is null or not public.lign_is_org_owner(studio) then return; end if;
  if coalesce(p_currency,'') !~ '^[A-Z]{3}$'
     or not exists(select 1 from pg_catalog.pg_timezone_names where name = p_time_zone) then return; end if;
  update public.organizations set settings = jsonb_set(jsonb_set(settings, '{regional}',
    jsonb_build_object('timeZone',p_time_zone,'currency',p_currency)),
    '{preferences_version}',to_jsonb(coalesce((settings->>'preferences_version')::bigint,0)+1))
  where id=studio and not (settings ? 'regional');
end;
$$;

create function public.complete_approved_access_profile(p_disciplines text[], p_time_zone text, p_currency text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare ws uuid;
begin
  ws := public.complete_approved_access_profile(p_disciplines);
  if p_disciplines is not null then perform public.seed_owner_regional_defaults(ws, p_time_zone, p_currency); end if;
  return ws;
end;
$$;

create function public.create_workspace_with_design_profile(p_name text,p_slug text,p_disciplines text[],p_time_zone text,p_currency text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare ws uuid;
begin
  ws := public.create_workspace_with_design_profile(p_name,p_slug,p_disciplines);
  perform public.seed_owner_regional_defaults(ws,p_time_zone,p_currency);
  return ws;
end;
$$;

revoke all on function public.seed_owner_regional_defaults(uuid,text,text) from public, anon, authenticated;
revoke all on function public.complete_approved_access_profile(text[],text,text), public.create_workspace_with_design_profile(text,text,text[],text,text) from public, anon, authenticated;
grant execute on function public.complete_approved_access_profile(text[],text,text), public.create_workspace_with_design_profile(text,text,text[],text,text) to authenticated, service_role;

-- Project overrides are saved atomically with the existing project detail fields.
create function public.update_project_details(
  p_project_id uuid,p_name text,p_code text,p_description text,
  p_client_company text,p_client_contact_name text,p_client_email text,p_client_phone text,
  p_time_zone text,p_currency text
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(p_currency,'') !~ '^[A-Z]{3}$'
     or not exists(select 1 from pg_catalog.pg_timezone_names where name = p_time_zone) then
    raise exception 'Choose a valid project currency and time zone.' using errcode = '22023';
  end if;
  perform public.update_project_details(p_project_id,p_name,p_code,p_description,
    p_client_company,p_client_contact_name,p_client_email,p_client_phone);
  update public.projects set regional_defaults = coalesce(regional_defaults,'{}'::jsonb) ||
    jsonb_build_object('timeZone',p_time_zone,'currency',p_currency) where id = p_project_id;
end;
$$;
revoke all on function public.update_project_details(uuid,text,text,text,text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.update_project_details(uuid,text,text,text,text,text,text,text,text,text) to authenticated,service_role;

create or replace function public.enqueue_studio_approval_reminders()
returns void language sql security definer set search_path = '' as $$
  insert into public.notifications (
    workspace_id, project_id, recipient_profile_id, source_event_id, event_type,
    notification_type, category, subject_kind, subject_id, subject_label, actor_profile_id, payload
  )
  select distinct on (a.id, n.recipient_profile_id)
    n.workspace_id, n.project_id, n.recipient_profile_id, n.source_event_id, n.event_type,
    'approval.reminder', 'assigned_to_me', n.subject_kind, n.subject_id, n.subject_label, n.actor_profile_id, n.payload
  from public.approval_requests a
  join public.notifications n on n.subject_id = a.id and n.subject_kind = 'approval_request'
    and n.event_type in ('approval.sent','approval.requested') and n.notification_type <> 'approval.reminder'
  join public.projects p on p.id = a.project_id and p.archived_at is null and p.status not in ('archived','closed')
  join public.workspaces w on w.id = a.workspace_id and w.status = 'active'
  join public.organizations o on o.id = w.organization_id and o.status = 'active'
  where a.status in ('pending','in_progress') and (a.expires_at is null or a.expires_at > now())
    and o.settings->'approval_preferences'->>'reminderDays' in ('3','7')
    and (a.sent_at at time zone coalesce(p.regional_defaults->>'timeZone',o.settings->'regional'->>'timeZone','UTC')) <=
      (now() at time zone coalesce(p.regional_defaults->>'timeZone',o.settings->'regional'->>'timeZone','UTC')) - make_interval(days => (o.settings->'approval_preferences'->>'reminderDays')::int)
    and exists (
      select 1 from public.approval_request_approvers slot
      left join public.workspace_members wm on wm.id = slot.workspace_member_id and wm.status = 'active'
      left join public.stakeholders sh on sh.id = slot.stakeholder_id and sh.status = 'active'
      where slot.approval_request_id = a.id and slot.removed_at is null
        and coalesce(wm.user_id,sh.user_id) = n.recipient_profile_id
    )
    and not exists (select 1 from public.approval_responses r
      where r.approval_request_id = a.id and r.responder_profile_id = n.recipient_profile_id)
    and not exists (select 1 from public.notifications reminder
      where reminder.subject_kind = 'approval_request' and reminder.subject_id = a.id
      and reminder.recipient_profile_id = n.recipient_profile_id and reminder.notification_type = 'approval.reminder')
  order by a.id, n.recipient_profile_id, n.created_at
  on conflict do nothing;
$$;
notify pgrst, 'reload schema';
