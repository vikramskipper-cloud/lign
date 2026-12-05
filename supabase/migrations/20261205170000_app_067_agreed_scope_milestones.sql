-- Registered scope uses the same status evidence as the design register.
-- Keep the previous milestone behavior for projects predating the rollout
-- that have never agreed a deliverables register.
create function public.get_project_scope_milestones(p_project_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  project public.projects%rowtype;
  mode text;
  plan jsonb;
  statuses jsonb;
  issued_count integer;
  delivery_visible boolean;
begin
  select * into project from public.projects where id = p_project_id;
  if auth.uid() is null or project.id is null
    or not public.lign_has_capability(project.id, project.workspace_id, 'project.view') then
    raise exception 'Project access required.' using errcode = '42501';
  end if;

  mode := case
    when exists (
      select 1 from public.proposal_revisions r
      join public.proposal_decisions d on d.revision_id = r.id
      where r.project_id = project.id and d.decision = 'accepted' and r.document ? 'deliverables'
    ) then 'agreed'
    when project.created_at < timestamptz '2026-12-05 11:23:36+00' then 'legacy'
    else 'unplanned'
  end;

  delivery_visible := public.lign_design_team(project.id)
    and public.lign_has_capability(project.id, project.workspace_id, 'release.view');
  if mode = 'agreed' then
    plan := public.get_project_design_plan(project.id);
    if plan is not null then
      select coalesce(jsonb_agg(jsonb_build_object('status', entry->>'status')), '[]'::jsonb)
        into statuses
      from jsonb_array_elements(plan->'rows') as rows(entry);
    end if;

    if delivery_visible then
      with issued_versions as materialized (
        select distinct item.version_id::text as version_id
        from public.release_items item join public.releases release on release.id = item.release_id
        where item.project_id = project.id and release.release_type = 'final' and release.status = 'released'
      )
      select count(*) into issued_count
      from jsonb_array_elements(plan->'rows') as rows(entry)
      where entry->>'status' <> 'removed'
        and jsonb_array_length(entry->'designs') > 0
        -- An archived linked design must be resolved in the register before issue.
        and jsonb_array_length(entry->'designs') = (
          select count(*) from public.planned_deliverable_designs link
          where link.project_id = project.id and link.deliverable_id = (entry->>'id')::uuid
        )
        and not exists (
          select 1 from jsonb_array_elements(entry->'designs') as drawings(drawing)
          where not exists (
            select 1 from issued_versions issued where issued.version_id = drawing->>'versionId'
          )
        );
    end if;
  end if;

  return jsonb_build_object(
    'mode', mode, 'statuses', statuses,
    'issued', issued_count, 'deliveryVisible', delivery_visible
  );
end;
$$;

revoke all on function public.get_project_scope_milestones(uuid) from public, anon, authenticated;
grant execute on function public.get_project_scope_milestones(uuid) to authenticated;
notify pgrst, 'reload schema';
