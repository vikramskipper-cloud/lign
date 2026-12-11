-- Share the minimum intake context with studio project editors, outside the brief document.
create function public.crm_project_brief_enquiry(p_project uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'request',nullif(btrim(e.requirements),''),
    'location',nullif(btrim(e.intake_location),''),
    'clientBudget',nullif(btrim(e.budget),''),
    'targetTiming',nullif(btrim(e.timeline),'')
  )
  from public.projects p
  join public.workspaces w on w.id=p.workspace_id
  join public.crm_enquiries e on e.project_id=p.id and e.organization_id=w.organization_id
  where p.id=p_project
    and public.crm_module_enabled(w.organization_id)
    and public.lign_is_org_member(w.organization_id)
    and public.lign_has_capability(p.id,p.workspace_id,'project.edit')
  order by e.converted_at desc nulls last,e.id
  limit 1
$$;

revoke all on function public.crm_project_brief_enquiry(uuid) from public,anon,authenticated;
grant execute on function public.crm_project_brief_enquiry(uuid) to authenticated;
notify pgrst, 'reload schema';
