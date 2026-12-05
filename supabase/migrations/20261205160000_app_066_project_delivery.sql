-- Delivery aggregates the exact revisions eligible under the existing release rules.
create function public.get_project_delivery(p_project_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  workspace uuid;
  drawings jsonb := '[]';
  drafts jsonb;
  issued jsonb;
begin
  select workspace_id into workspace from public.projects where id = p_project_id;
  if auth.uid() is null or workspace is null
    or not public.lign_has_capability(p_project_id, workspace, 'release.view') then
    raise exception 'Delivery access required.' using errcode = '42501';
  end if;
  -- Working revisions and release records are internal under the design visibility rules.
  if not public.lign_design_team(p_project_id) then return null; end if;

  if public.lign_has_capability(p_project_id, workspace, 'requirement.view') then
    with latest as (
      select a.id as asset_id, a.name, v.id as version_id, v.sequence, v.status
      from public.vp_read_design_assets a
      left join lateral (
        select id, sequence, status
        from public.asset_versions
        where design_asset_id = a.id
        order by sequence desc limit 1
      ) v on true
      where a.project_id = p_project_id and a.archived_at is null
        and (v.id is null or public.lign_can_read_design_version(v.id))
        and not exists (
          select 1 from public.release_items ri join public.releases r on r.id = ri.release_id
          where ri.version_id = v.id and r.status = 'released' and r.release_type = 'final'
        )
    ), assessed as materialized (
      select latest.*, case when status = 'published'
        then public.get_release_readiness_for_publish(asset_id, version_id, 'final') end as readiness
      from latest
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'assetId', asset_id, 'name', name, 'versionId', version_id, 'sequence', sequence,
      'ready', coalesce((readiness->>'can_publish')::boolean, false),
      'approvalId', readiness->'approval_evidence'->'latest_outcome'->>'request_id',
      'blockers', case
        when version_id is null then jsonb_build_array('no_revision')
        when status <> 'published' then jsonb_build_array('revision_unpublished')
        else (select coalesce(jsonb_agg(condition->>'code'), '[]'::jsonb)
          from jsonb_array_elements(readiness->'blocking_conditions') as conditions(condition))
      end
    ) order by lower(name), asset_id), '[]'::jsonb)
    into drawings from assessed;
  end if;

  with packages as (
    select r.*, pr.display_name as publisher
    from public.vp_read_releases r
    left join public.profiles pr on pr.id = r.published_by_profile_id
    where r.project_id = p_project_id
      and (r.status in ('released', 'superseded') or (r.status = 'draft' and r.release_type = 'final'))
  ), summary as (
    select r.status, coalesce(r.released_at, r.created_at) as at, r.id, jsonb_build_object(
      'id', r.id, 'name', r.name, 'code', r.code, 'type', r.release_type, 'status', r.status,
      'issuedAt', r.released_at, 'publisher', r.publisher,
      'drawings', (select coalesce(jsonb_agg(jsonb_build_object(
        'assetId', ri.design_asset_id, 'versionId', ri.version_id,
        'name', coalesce(snapshot.item->>'design_asset_name', a.name),
        'sequence', coalesce((snapshot.item->>'version_sequence')::integer, v.sequence)
      ) order by ri.sort_order), '[]'::jsonb)
      from public.vp_read_release_items ri
      join public.design_assets a on a.id = ri.design_asset_id
      join public.asset_versions v on v.id = ri.version_id
      left join lateral (
        select item from jsonb_array_elements(coalesce(r.evidence_snapshot->'items', '[]'::jsonb)) items(item)
        where item->>'release_item_id' = ri.id::text limit 1
      ) snapshot on true
      where ri.release_id = r.id and public.lign_can_read_design_version(v.id))
    ) as package
    from packages r
  )
  select
    coalesce(jsonb_agg(package order by at desc, id) filter (where status = 'draft'), '[]'::jsonb),
    coalesce(jsonb_agg(package order by at desc, id) filter (where status <> 'draft'), '[]'::jsonb)
  into drafts, issued from summary;
  return jsonb_build_object('drawings', drawings, 'drafts', drafts, 'issued', issued);
end;
$$;

-- Compose the selected, still-eligible revisions in one transaction.
create function public.create_final_delivery_draft(p_project_id uuid, p_name text, p_version_ids uuid[])
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  workspace uuid;
  release_id uuid;
  drawing record;
  selected integer := cardinality(p_version_ids);
begin
  select workspace_id into workspace from public.projects
    where id = p_project_id and archived_at is null and status <> 'archived';
  if auth.uid() is null or workspace is null or not public.lign_design_team(p_project_id)
    or not public.lign_has_capability(p_project_id, workspace, 'release.create')
    or not public.lign_has_capability(p_project_id, workspace, 'release.view')
    or not public.lign_has_capability(p_project_id, workspace, 'requirement.view') then
    raise exception 'Project delivery access required.' using errcode = '42501';
  end if;
  if not public.lign_project_ready_for_design(p_project_id) then
    raise exception 'Accept the design proposal before preparing a final package.' using errcode = '23514';
  end if;
  if p_name is null or char_length(btrim(p_name)) not between 1 and 200 then
    raise exception 'Enter a package name of up to 200 characters.' using errcode = '23514';
  end if;
  if selected is null or selected not between 1 and 100 or selected <> (
    select count(distinct id) from unnest(p_version_ids) as versions(id)
  ) then
    raise exception 'Select between 1 and 100 distinct drawing revisions.' using errcode = '23514';
  end if;

  -- Use the existing release-code lock and the asset lock order used by publishing.
  perform pg_advisory_xact_lock(hashtext('release_code:' || p_project_id::text));
  perform 1 from public.design_assets a where a.project_id = p_project_id and exists (
    select from public.asset_versions v where v.design_asset_id = a.id and v.id = any(p_version_ids)
  ) order by a.id for update of a;
  if selected <> (
    select count(*) from public.asset_versions v join public.design_assets a on a.id = v.design_asset_id
    where v.id = any(p_version_ids) and v.project_id = p_project_id and a.archived_at is null
      and public.lign_can_read_design_version(v.id)
  ) then
    raise exception 'One or more drawings are unavailable in this project.' using errcode = '23514';
  end if;

  for drawing in
    select v.id, v.design_asset_id, a.name
    from public.asset_versions v join public.design_assets a on a.id = v.design_asset_id
    where v.id = any(p_version_ids)
  loop
    if exists (
      select 1 from public.release_items ri join public.releases r on r.id = ri.release_id
      where ri.version_id = drawing.id and r.status = 'released' and r.release_type = 'final'
    ) or (public.get_release_readiness_for_publish(drawing.design_asset_id, drawing.id, 'final')->>'can_publish')
        is distinct from 'true' then
      raise exception '% is no longer ready to issue. Refresh the drawing list.', drawing.name using errcode = '23514';
    end if;
  end loop;

  select r.id into release_id from public.vp_read_releases r
  where r.project_id = p_project_id and r.status = 'draft' and r.release_type = 'final'
    and (select array_agg(ri.version_id order by ri.version_id) from public.release_items ri where ri.release_id = r.id)
      = array(select id from unnest(p_version_ids) as versions(id) order by id)
  order by r.created_at desc limit 1;
  if release_id is not null then return release_id; end if;

  release_id := public.create_release_draft(p_project_id, btrim(p_name), null, null, 'final');
  for drawing in
    select v.id, v.design_asset_id, selected_version.ordinality
    from unnest(p_version_ids) with ordinality as selected_version(id, ordinality)
    join public.asset_versions v on v.id = selected_version.id
    order by selected_version.ordinality
  loop
    perform public.add_release_item(release_id, drawing.design_asset_id, drawing.id);
  end loop;
  return release_id;
end;
$$;

revoke all on function public.get_project_delivery(uuid), public.create_final_delivery_draft(uuid, text, uuid[])
  from public, anon, authenticated;
grant execute on function public.get_project_delivery(uuid), public.create_final_delivery_draft(uuid, text, uuid[])
  to authenticated;
notify pgrst, 'reload schema';
