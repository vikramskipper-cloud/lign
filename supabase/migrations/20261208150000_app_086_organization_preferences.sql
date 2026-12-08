-- Preferences belong to the organisation; existing studios retain their defaults.
alter table public.organizations add column logo_path text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('studio-logos', 'studio-logos', true, 3145728, array['image/png','image/jpeg','image/webp']);

create policy studio_logos_upload on storage.objects for insert to authenticated
with check (bucket_id = 'studio-logos' and case
  when (storage.foldername(name))[1] ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
  then public.lign_is_org_admin(((storage.foldername(name))[1])::uuid)
  else false end);

create function public.get_organization_preferences(p_org uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'name', o.name, 'logoPath', o.logo_path, 'website', o.settings->>'website',
    'regional', coalesce(o.settings->'regional', '{}'::jsonb),
    'questions', coalesce(o.settings->'brief_questions', '{}'::jsonb),
    'approvals', coalesce(o.settings->'approval_preferences', '{}'::jsonb),
    'deletionRequested', o.settings ? 'deletion_request',
    'version', coalesce((o.settings->>'preferences_version')::bigint, 0),
    'canManage', public.lign_is_org_admin(o.id), 'isOwner', public.lign_is_org_owner(o.id)
  ) from public.organizations o where o.id = p_org and public.lign_is_org_member(o.id);
$$;

create function public.save_organization_preferences(p_org uuid, p_section text, p_value jsonb, p_expected bigint)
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
       or coalesce(p_value->>'units','') not in ('metric','imperial')
       or coalesce(p_value->>'dateFormat','') not in ('day-first','month-first','numeric')
       or not exists (select 1 from pg_catalog.pg_timezone_names where name = p_value->>'timeZone') then
      raise exception 'Choose a valid currency, measurement system, time zone and date format.' using errcode = '22023';
    end if;
    update public.organizations set settings = jsonb_set(jsonb_set(settings,'{regional}',
      jsonb_build_object('currency',p_value->>'currency','units',p_value->>'units','timeZone',p_value->>'timeZone',
        'dateFormat',p_value->>'dateFormat')), '{preferences_version}',to_jsonb(v_version + 1)) where id = p_org;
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

create function public.get_project_studio_brand(p_project uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', o.name, 'logoPath', o.logo_path)
  from public.projects p join public.workspaces w on w.id = p.workspace_id
  join public.organizations o on o.id = w.organization_id
  where p.id = p_project and public.lign_has_capability(p.id,w.id,'project.view');
$$;

create function public.transfer_studio_ownership(p_org uuid, p_member uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.organizations where id = p_org for update;
  if not public.lign_is_org_owner(p_org) then raise exception 'Studio owner access required.' using errcode = '42501'; end if;
  if p_member = auth.uid() then raise exception 'Choose another active studio member.' using errcode = '22023'; end if;
  update public.organization_members set role = 'owner'
  where organization_id = p_org and user_id = p_member and status = 'active';
  if not found then raise exception 'Choose another active studio member.' using errcode = '22023'; end if;
  update public.organization_members set role = 'admin'
  where organization_id = p_org and user_id = auth.uid() and status = 'active' and role = 'owner';
end;
$$;

revoke all on function public.get_organization_preferences(uuid), public.save_organization_preferences(uuid,text,jsonb,bigint),
  public.get_project_studio_brand(uuid), public.transfer_studio_ownership(uuid,uuid) from public, anon, authenticated;
grant execute on function public.get_organization_preferences(uuid), public.save_organization_preferences(uuid,text,jsonb,bigint),
  public.get_project_studio_brand(uuid), public.transfer_studio_ownership(uuid,uuid) to authenticated, service_role;

alter table public.projects add column regional_defaults jsonb;

create function public.seed_project_regional_defaults()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  select o.settings->'regional' into new.regional_defaults
  from public.workspaces w join public.organizations o on o.id = w.organization_id
  where w.id = new.workspace_id;
  return new;
end;
$$;
revoke all on function public.seed_project_regional_defaults() from public, anon, authenticated;
create trigger seed_project_regional_defaults before insert on public.projects
for each row execute function public.seed_project_regional_defaults();

-- Any selected discipline can be the starting brief.
create or replace function public.get_organization_design_profile(p_organization_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.lign_is_org_member(p_organization_id) then
    raise exception 'Organisation membership required' using errcode = '42501';
  end if;

  return (
    select jsonb_build_object(
      'name', name,
      'disciplines', design_disciplines,
      'configured', design_profile_configured,
      'version', design_profile_version,
      'canManage', public.lign_is_org_admin(id),
      'defaultStartingBrief', case
        when settings->>'default_starting_brief' in ('interiors', 'architecture', 'landscaping', 'structures', 'building_services', 'construction')
          and settings->>'default_starting_brief' = any(design_disciplines)
        then settings->>'default_starting_brief'
      end
    )
    from public.organizations
    where id = p_organization_id
  );
end;
$$;

create or replace function public.save_organization_brief_defaults(
  p_organization_id uuid, p_disciplines text[], p_expected_version bigint, p_starting_brief text
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(cardinality(p_disciplines), 0) < 1 then
    raise exception 'Select at least one discipline.' using errcode = '22023';
  end if;
  -- This also locks the studio row and checks owner/admin access and version.
  perform public.save_organization_design_profile(p_organization_id, p_disciplines, p_expected_version);

  if p_starting_brief is not null and (
    p_starting_brief not in ('interiors', 'architecture', 'landscaping', 'structures', 'building_services', 'construction')
    or not (p_starting_brief = any(p_disciplines))
  ) then
    raise exception 'Choose a starting brief from the studio’s selected disciplines.' using errcode = '22023';
  end if;

  update public.organizations
  set settings = case
    when p_starting_brief is null then settings - 'default_starting_brief'
    else jsonb_set(settings, '{default_starting_brief}', to_jsonb(p_starting_brief))
  end
  where id = p_organization_id;
end;
$$;


-- Workspace and audit-history references restrict direct deletion. Record an owner-authorised removal request.
create function public.request_organization_deletion(p_org uuid, p_typed_name text)
returns void language plpgsql security definer set search_path = '' as $$
declare o public.organizations%rowtype;
begin
  select * into o from public.organizations where id = p_org for update;
  if not public.lign_is_org_owner(p_org) then raise exception 'Studio owner access required.' using errcode = '42501'; end if;
  if o.name is distinct from p_typed_name then raise exception 'Enter the exact studio name.' using errcode = '22023'; end if;
  if o.settings ? 'deletion_request' then return; end if;
  update public.organizations set settings = jsonb_set(settings,'{deletion_request}',
    jsonb_build_object('requestedAt',now(),'requestedBy',auth.uid())) where id = p_org;
end;
$$;
revoke all on function public.request_organization_deletion(uuid,text) from public, anon, authenticated;
grant execute on function public.request_organization_deletion(uuid,text) to authenticated, service_role;

create or replace function public.get_project_invitation_context(p_invitation_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('studio', coalesce(o.name, w.name), 'logoPath', o.logo_path, 'projects', coalesce((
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

create or replace view public.project_directory with (security_barrier = true) as
select p.id, p.workspace_id, p.name, p.slug, p.status, p.description, p.code, p.client_company,
  case when contact.allowed then p.client_contact_name end as client_contact_name,
  case when contact.allowed then p.client_email end as client_email,
  case when contact.allowed then p.client_phone end as client_phone,
  p.archived_at, p.created_at, p.updated_at, p.regional_defaults
from public.projects p
cross join lateral (select public.can_read_project_client_contact(p.id, p.workspace_id) as allowed) contact
where auth.uid() is not null and (
  public.lign_is_workspace_admin(p.workspace_id)
  or public.lign_has_capability(p.id, p.workspace_id, 'project.view')
);
notify pgrst, 'reload schema';
