-- Fetch one page of project records independently of heavier workflow details.
create function public.list_studio_projects(
  p_org_id uuid, p_workspace_id uuid default null, p_status text default 'active',
  p_search text default '', p_page integer default 1
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  page_size constant integer := 15;
  requested_page integer := greatest(coalesce(p_page, 1), 1);
  needle text := lower(btrim(coalesce(p_search, '')));
  result jsonb;
begin
  if auth.uid() is null or p_org_id is null then
    raise exception 'Organisation access required.' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('active', 'on_hold', 'closed', 'all', 'archived') then
    raise exception 'Unknown project status.' using errcode = '22023';
  end if;

  with visible_workspaces as materialized (
    select w.id, w.name from public.workspaces w
    where w.organization_id = p_org_id and w.status = 'active'
      and public.lign_is_workspace_member(w.id)
  ), matching as materialized (
    select p.id, p.name, p.code, p.workspace_id, w.name as workspace_name, p.updated_at,
      case when p.archived_at is not null then 'archived' else p.status end as status
    from public.projects p
    join public.workspaces w on w.id = p.workspace_id
    where w.organization_id = p_org_id and w.status = 'active'
      and (p_workspace_id is null or p.workspace_id = p_workspace_id)
      and (needle = '' or strpos(lower(p.name || ' ' || coalesce(p.code, '')), needle) > 0)
      and public.lign_has_capability(p.id, p.workspace_id, 'project.view')
      and ((p.archived_at is null and p.status <> 'archived')
        or public.lign_has_capability(p.id, p.workspace_id, 'project.archive'))
  ), counts as (
    select count(*) filter (where status in ('draft', 'active')) as active,
      count(*) filter (where status = 'on_hold') as on_hold,
      count(*) filter (where status = 'closed') as closed,
      count(*) filter (where status <> 'archived') as "all",
      count(*) filter (where status = 'archived') as archived
    from matching
  ), selected as (
    select to_jsonb(counts) as totals, (to_jsonb(counts)->>p_status)::integer as total from counts
  ), pagination as (
    select totals, total, greatest(1, (total + page_size - 1) / page_size) as pages,
      least(requested_page, greatest(1, (total + page_size - 1) / page_size)) as page
    from selected
  ), rows as (
    select * from matching
    where case p_status
      when 'active' then status in ('draft', 'active')
      when 'all' then status <> 'archived'
      else status = p_status
    end
    order by updated_at desc, id
    limit page_size offset (select (page - 1) * page_size from pagination)
  )
  select jsonb_build_object(
    'rows', coalesce((select jsonb_agg(to_jsonb(r) order by r.updated_at desc, r.id) from rows r), '[]'),
    'workspaces', coalesce((select jsonb_agg(to_jsonb(w) order by w.name, w.id) from visible_workspaces w), '[]'),
    'counts', totals, 'total', total, 'pages', pages, 'page', page
  ) into result from pagination;
  return result;
end;
$$;

-- The list can render immediately. Resolve workflow details for only its visible rows.
create function public.get_studio_project_list_details(p_org_id uuid, p_project_ids uuid[])
returns jsonb
language sql stable security definer set search_path = ''
as $$
  with permitted as materialized (
    select p.id, p.workspace_id, p.status, p.archived_at from public.projects p
    join public.workspaces w on w.id = p.workspace_id
    where auth.uid() is not null and w.organization_id = p_org_id and w.status = 'active'
      and cardinality(p_project_ids) <= 15 and p.id = any(p_project_ids)
      and public.lign_has_capability(p.id, p.workspace_id, 'project.view')
      and ((p.archived_at is null and p.status <> 'archived')
        or public.lign_has_capability(p.id, p.workspace_id, 'project.archive'))
  ), evidence as materialized (
    select p.*,
      public.get_project_overview(p.id) as overview,
      public.get_project_scope_milestones(p.id) as milestones
    from permitted p
  ), progress as (
    select e.*, tally.required, tally.signed_off
    from evidence e cross join lateral (
      select count(*) filter (where item->>'status' <> 'removed') as required,
        count(*) filter (where item->>'status' = 'signed_off') as signed_off
      from jsonb_array_elements(
        case when jsonb_typeof(e.milestones->'statuses') = 'array' then e.milestones->'statuses' else '[]'::jsonb end
      ) as statuses(item)
    ) tally
  )
  select coalesce(jsonb_object_agg(p.id::text, jsonb_build_object(
    'lead', p.overview->>'lead',
    'phase', case
      when p.required > 0 and p.signed_off = p.required then
        case when (p.milestones->>'issued')::integer = p.required then 'Delivered' else 'Design signed off' end
      when p.milestones->>'mode' = 'legacy' and (p.milestones->>'deliveryVisible')::boolean
        and exists (select 1 from public.releases r where r.project_id = p.id and r.status = 'released' and r.release_type = 'final')
        then 'Delivered'
      else p.overview->>'phase'
    end,
    'actions', p.overview->'actions',
    'readyToIssue', p.archived_at is null and p.status in ('draft', 'active')
      and p.required > 0 and p.signed_off = p.required and (p.milestones->>'issued')::integer < p.required,
    'canIssue', public.lign_has_capability(p.id, p.workspace_id, 'release.finalize')
  )), '{}') from progress p;
$$;

alter table public.projects add column archived_from_status text
  check (archived_from_status in ('draft', 'active', 'on_hold', 'closed'));

create function public.guard_project_archive_transition()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  was_archived boolean := old.status = 'archived' or old.archived_at is not null;
  will_archive boolean := new.status = 'archived' or new.archived_at is not null;
begin
  if was_archived <> will_archive and auth.uid() is not null
    and not public.lign_has_capability(old.id, old.workspace_id, 'project.archive') then
    raise exception 'Project archive access is required.' using errcode = '42501';
  end if;
  new.archived_from_status := old.archived_from_status;
  if not was_archived and will_archive then
    new.archived_from_status := old.status;
    new.status := 'archived';
    new.archived_at := coalesce(new.archived_at, now());
  elsif was_archived and not will_archive then
    new.status := coalesce(old.archived_from_status, 'active');
    new.archived_from_status := null;
  elsif was_archived then
    new.status := 'archived';
    new.archived_at := coalesce(old.archived_at, new.archived_at, now());
  end if;
  return new;
end;
$$;

create trigger projects_archive_transition before update of status, archived_at, archived_from_status
on public.projects for each row execute function public.guard_project_archive_transition();

create function public.restore_archived_project(p_project_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  p public.projects%rowtype;
  candidate text;
  suffix text;
  violated_constraint text;
begin
  select project.* into p from public.projects project
  join public.workspaces w on w.id = project.workspace_id and w.status = 'active'
  where project.id = p_project_id for update of project;
  if auth.uid() is null or not found or not public.lign_has_capability(p.id, p.workspace_id, 'project.archive') then
    raise exception 'Project archive access is required.' using errcode = '42501';
  end if;
  if p.status <> 'archived' and p.archived_at is null then
    return jsonb_build_object('code', p.code, 'codeChanged', false);
  end if;

  -- Archived project codes can be reused. Keep the old code if possible and
  -- only allocate a numbered code when the unique index rejects it.
  candidate := p.code;
  for attempt in 1..100 loop
    begin
      update public.projects set status = 'active', archived_at = null, code = candidate
      where id = p.id;
      return jsonb_build_object('code', candidate, 'codeChanged', candidate is distinct from p.code);
    exception when unique_violation then
      get stacked diagnostics violated_constraint = constraint_name;
      if violated_constraint <> 'projects_workspace_code_active_key' then raise; end if;
    end;
    suffix := (attempt + 1)::text;
    candidate := left(p.code, 16 - length(suffix)) || suffix;
  end loop;
  raise exception 'No available project code could be assigned.' using errcode = '22023';
end;
$$;

revoke all on function public.list_studio_projects(uuid, uuid, text, text, integer),
  public.get_studio_project_list_details(uuid, uuid[]), public.restore_archived_project(uuid),
  public.guard_project_archive_transition() from public, anon, authenticated;
grant execute on function public.list_studio_projects(uuid, uuid, text, text, integer),
  public.get_studio_project_list_details(uuid, uuid[]), public.restore_archived_project(uuid) to authenticated;
notify pgrst, 'reload schema';
