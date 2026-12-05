-- Explicit applicability keeps its existing precedence over implicit scope.
create function public.design_space_requirement_ids(p_asset_id uuid)
returns table(requirement_id uuid, source text)
language sql stable security definer set search_path = ''
as $$
  with asset as (
    select * from public.design_assets where id = p_asset_id and archived_at is null and status <> 'archived'
  ), ancestors as (
    select distinct unnest(path.ancestor_ids) id
    from asset
    join public.design_asset_areas link on link.design_asset_id = asset.id
    join lateral public.project_area_paths(asset.project_id) path on path.id = link.area_id and not path.archived
  ), roots as (
    select req.id, asset.scope_proposal_revision_id, asset.accepted_requirement_ids,
      exists (select 1 from public.requirement_design_assets x where x.requirement_id = req.id and x.design_asset_id = asset.id) as direct,
      exists (select 1 from public.requirement_collections x where x.requirement_id = req.id and x.collection_id = asset.collection_id) as collection,
      exists (select 1 from public.requirement_design_assets x where x.requirement_id = req.id)
        or exists (select 1 from public.requirement_collections x where x.requirement_id = req.id) as explicit,
      exists (select 1 from public.requirement_areas x where x.requirement_id = req.id) as area_scoped,
      exists (select 1 from public.requirement_areas x join ancestors p on p.id = x.area_id where x.requirement_id = req.id) as matching_area
    from asset join public.requirements req on req.project_id = asset.project_id
    where req.parent_requirement_id is null and req.status in ('draft','active')
  )
  select req.id, case when r.direct then 'explicit' when r.collection then 'collection' when r.area_scoped then 'space' else 'project' end
  from roots r
  join public.requirements req on coalesce(req.parent_requirement_id, req.id) = r.id
  where req.status in ('draft','active')
    and (r.scope_proposal_revision_id is null or r.id = any(r.accepted_requirement_ids) or req.id = any(r.accepted_requirement_ids))
    and (r.direct or r.collection or (not r.explicit and (not r.area_scoped or r.matching_area)));
$$;

create function public.design_requirement_check_context(p_requirement_id uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'code', req.code, 'title', req.title, 'status', req.status,
    'check', public.requirement_acceptance_text(req.description),
    'content', public.brief_requirement_content(req.id),
    'areas', coalesce((
      select jsonb_agg(jsonb_build_object('id', path.id, 'path', path.path) order by path.path, path.id)
      from public.requirement_areas link
      join public.project_area_paths(req.project_id) path on path.id = link.area_id
      where link.requirement_id = coalesce(req.parent_requirement_id, req.id)
    ), '[]'::jsonb),
    'brief', (select jsonb_build_object(
      'revisionId', revision.id, 'number', revision.number, 'itemId', b.item_id,
      'changed', coalesce(b.applied_content, b.source_content) is distinct from public.brief_requirement_content(req.id)
    ) from public.requirement_brief_baselines b
      join public.project_brief_revisions revision on revision.id = b.revision_id
      where b.requirement_id = req.id and public.brief_item_is_accepted(req.project_id, b.revision_id, b.item_id, false)
      order by revision.number desc limit 1)
  )
  from public.requirements req where req.id = p_requirement_id;
$$;

create function public.set_design_spaces(p_asset_id uuid, p_area_ids uuid[], p_expected_area_ids uuid[])
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  asset public.design_assets;
  existing uuid[];
  wanted uuid[];
begin
  select * into asset from public.design_assets where id = p_asset_id and archived_at is null and status <> 'archived'
  for update;
  if asset.id is null or not public.lign_design_team(asset.project_id)
     or not public.lign_has_capability(asset.project_id, asset.workspace_id, 'asset.edit')
     or not exists (select 1 from public.projects p where p.id = asset.project_id and p.archived_at is null and p.status <> 'archived') then
    raise exception 'Design editing access required.' using errcode = '42501';
  end if;
  select coalesce(array_agg(area_id order by area_id), '{}'::uuid[]) into existing
    from public.design_asset_areas where design_asset_id = asset.id;
  if existing is distinct from array(select distinct id from unnest(p_expected_area_ids) id order by id) then
    raise exception 'The spaces changed. Reload and try again.' using errcode = 'PT409';
  end if;
  wanted := array(select distinct id from unnest(p_area_ids) id order by id);
  if cardinality(wanted) > 200 or exists (
    select 1 from unnest(wanted) selected(area_id) where not exists (
      select 1 from public.project_areas area where area.id = selected.area_id
        and area.project_id = asset.project_id and area.archived_at is null
    )
  ) then
    raise exception 'Choose active spaces in this project.' using errcode = '23514';
  end if;
  delete from public.design_asset_areas link where link.design_asset_id = asset.id and not (link.area_id = any(wanted));
  insert into public.design_asset_areas(design_asset_id, area_id, project_id, workspace_id)
    select asset.id, id, asset.project_id, asset.workspace_id from unnest(wanted) id
    on conflict do nothing;
end;
$$;

create function public.get_design_requirement_checklist(p_version_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  version public.asset_versions;
begin
  select * into version from public.asset_versions where id = p_version_id;
  if version.id is null or not public.lign_design_team(version.project_id)
     or not public.lign_can_read_design_version(version.id)
     or not public.lign_has_capability(version.project_id, version.workspace_id, 'requirement.view') then
    raise exception 'Design and requirement access required.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'areaIds', coalesce((select jsonb_agg(link.area_id order by link.area_id)
      from public.design_asset_areas link where link.design_asset_id = version.design_asset_id), '[]'::jsonb),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', row.requirement_id, 'context', row.context - 'content',
        'token', md5(row.context::text),
        'result', case when assessment.id is not null then jsonb_build_object(
          'status', assessment.status, 'note', assessment.note, 'at', assessment.assessed_at,
          'needsRecheck', evidence.context is distinct from row.context or evidence.assessed_at is distinct from assessment.assessed_at,
          'annotationId', evidence.annotation_id
        ) end
      ) order by row.context->>'code')
      from (select scope.*, public.design_requirement_check_context(scope.requirement_id) context
        from public.design_space_requirement_ids(version.design_asset_id) scope) row
      left join public.version_requirement_assessments assessment on assessment.asset_version_id = version.id and assessment.requirement_id = row.requirement_id
      left join lateral (select * from public.design_requirement_check_evidence e where e.assessment_id = assessment.id order by e.id desc limit 1) evidence on true
    ), '[]'::jsonb),
    'history', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', evidence.id::text, 'context', evidence.context - 'content', 'status', evidence.status,
        'note', evidence.note, 'at', evidence.assessed_at, 'annotationId', evidence.annotation_id
      ) order by evidence.id desc)
      from public.version_requirement_assessments assessment
      join public.design_requirement_check_evidence evidence on evidence.assessment_id = assessment.id
      where assessment.asset_version_id = version.id
    ), '[]'::jsonb)
  );
end;
$$;

create function public.record_design_requirement_check(
  p_version_id uuid, p_requirement_id uuid, p_expected_context text, p_expected_assessed_at timestamptz,
  p_status text, p_note text, p_annotation_id uuid default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  version public.asset_versions;
  context jsonb;
  assessment public.version_requirement_assessments;
  assessment_id uuid;
begin
  select * into version from public.asset_versions where id = p_version_id;
  if version.id is null or not public.lign_design_team(version.project_id)
     or not public.lign_can_read_design_version(version.id)
     or not public.lign_has_capability(version.project_id, version.workspace_id, 'requirement.assess')
     or not exists (select 1 from public.projects p where p.id = version.project_id and p.archived_at is null and p.status <> 'archived') then
    raise exception 'Design assessment access required.' using errcode = '42501';
  end if;
  perform 1 from public.design_assets where id = version.design_asset_id for update;
  perform 1 from public.requirements where id = p_requirement_id and project_id = version.project_id for no key update;
  if not exists (select 1 from public.design_space_requirement_ids(version.design_asset_id) where requirement_id = p_requirement_id) then
    raise exception 'This requirement does not apply to this design.' using errcode = '23514';
  end if;
  context := public.design_requirement_check_context(p_requirement_id);
  if context->>'status' <> 'active' or p_status is null or length(coalesce(p_note, '')) > 4000 then
    raise exception 'Choose an active requirement, a check result, and a note up to 4,000 characters.' using errcode = '23514';
  end if;
  select * into assessment from public.version_requirement_assessments
    where asset_version_id = p_version_id and requirement_id = p_requirement_id for update;
  if md5(context::text) is distinct from p_expected_context or assessment.assessed_at is distinct from p_expected_assessed_at then
    raise exception 'The requirement or check changed. Reload before recording a result.' using errcode = 'PT409';
  end if;
  if p_annotation_id is not null and not exists (
    select 1 from public.annotations mark where mark.id = p_annotation_id
      and mark.asset_version_id = version.id and mark.workspace_id = version.workspace_id
      and mark.version_file_id is not null and mark.status <> 'archived'
      and public.lign_design_row_visible('annotations', to_jsonb(mark))
  ) then
    raise exception 'Choose a visible markup on this revision.' using errcode = '23514';
  end if;
  select out_assessment_id into assessment_id from public.assess_version_requirement(p_version_id, p_requirement_id, p_status, p_note);
  insert into public.design_requirement_check_evidence(assessment_id, context, status, note, annotation_id, assessed_at, assessed_by)
    select a.id, context, a.status, a.note, p_annotation_id, a.assessed_at, auth.uid()
    from public.version_requirement_assessments a where a.id = assessment_id;
end;
$$;

create function public.get_space_design_coverage(p_project_id uuid, p_area_id uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  ws uuid;
begin
  select workspace_id into ws from public.projects where id = p_project_id;
  if ws is null or not public.lign_has_capability(p_project_id, ws, 'requirement.view') then
    raise exception 'Requirement access required.' using errcode = '42501';
  end if;
  if not public.lign_design_team(p_project_id) then return null; end if;
  return (
    with paths as (
      select * from public.project_area_paths(p_project_id) where not archived
    ), selected as (
      select ancestor_ids from paths where id = p_area_id
    ), requirements as (
      select req.id
      from public.requirements req
      where req.project_id = p_project_id and req.status = 'active'
        and (p_area_id is null
          or not exists (select 1 from public.requirement_areas link where link.requirement_id = coalesce(req.parent_requirement_id, req.id))
          or exists (select 1 from public.requirement_areas link join paths path on path.id = link.area_id cross join selected
            where link.requirement_id = coalesce(req.parent_requirement_id, req.id)
              and (link.area_id = any(selected.ancestor_ids) or p_area_id = any(path.ancestor_ids))))
    ), assets as (
      select asset.id, asset.name, latest.id version_id, latest.sequence,
        exists (select 1 from public.design_asset_areas link join paths path on path.id = link.area_id
          where link.design_asset_id = asset.id) as has_spaces,
        exists (select 1 from public.design_asset_areas link join paths path on path.id = link.area_id
          where link.design_asset_id = asset.id and (p_area_id is null or p_area_id = any(path.ancestor_ids))) as in_space
      from public.design_assets asset
      left join lateral (select id, sequence from public.asset_versions
        where design_asset_id = asset.id order by sequence desc limit 1) latest on true
      where asset.project_id = p_project_id and asset.archived_at is null and asset.status <> 'archived'
    ), matches as (
      select scope.requirement_id, asset.*,
        assessment.status = 'satisfied'
          and evidence.context = public.design_requirement_check_context(assessment.requirement_id)
          and evidence.assessed_at = assessment.assessed_at as verified
      from assets asset
      cross join lateral public.design_space_requirement_ids(asset.id) scope
      join requirements req on req.id = scope.requirement_id
      left join public.version_requirement_assessments assessment on assessment.asset_version_id = asset.version_id and assessment.requirement_id = req.id
      left join lateral (select * from public.design_requirement_check_evidence e where e.assessment_id = assessment.id order by e.id desc limit 1) evidence on true
      where p_area_id is null or asset.in_space
        or (not asset.has_spaces and scope.source in ('explicit','collection'))
    ), coverage as (
      select requirement_id, count(*) designs, count(*) filter (where verified) verified
      from matches group by requirement_id
    )
    select jsonb_build_object(
      'summary', (select jsonb_build_object(
        'total', (select count(*) from requirements), 'linked', count(*),
        'verified', count(*) filter (where designs = verified)
      ) from coverage),
      'requirements', coalesce((select jsonb_object_agg(requirement_id, jsonb_build_object('designs', designs, 'verified', verified)) from coverage), '{}'::jsonb),
      'designs', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'versionId', a.version_id, 'sequence', a.sequence) order by name, id)
        from assets a where a.in_space or exists(select 1 from matches m where m.id = a.id and (p_area_id is null or exists (
          select 1 from public.requirement_areas link join public.requirements req
            on coalesce(req.parent_requirement_id, req.id) = link.requirement_id
          join paths path on path.id = link.area_id
          where req.id = m.requirement_id and p_area_id = any(path.ancestor_ids)
        )))), '[]'::jsonb)
    )
  );
end;
$$;

revoke all on function public.design_space_requirement_ids(uuid), public.design_requirement_check_context(uuid),
  public.set_design_spaces(uuid, uuid[], uuid[]), public.get_design_requirement_checklist(uuid),
  public.record_design_requirement_check(uuid, uuid, text, timestamptz, text, text, uuid), public.get_space_design_coverage(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.set_design_spaces(uuid, uuid[], uuid[]), public.get_design_requirement_checklist(uuid),
  public.record_design_requirement_check(uuid, uuid, text, timestamptz, text, text, uuid), public.get_space_design_coverage(uuid, uuid)
  to authenticated;
notify pgrst, 'reload schema';
