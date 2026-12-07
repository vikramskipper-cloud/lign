-- The project directory is the only authenticated read surface for contact
-- fields. Keep direct SELECT on ordinary project fields for existing callers.
revoke select on public.projects from public, anon, authenticated;
revoke select (client_contact_name, client_email, client_phone) on public.projects from public, anon, authenticated;
grant select (
  id, workspace_id, name, slug, description, status, code, created_by_profile_id,
  archived_at, created_at, updated_at, client_company, archived_from_status
) on public.projects to authenticated;

-- Stakeholder records survive revocation so they can be safely reused when the
-- person is invited again. Workspace visibility comes from a current grant.
create function public.can_read_workspace_from_project_grant(p_workspace_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1 from public.stakeholders s
    join public.workspaces w on w.id = s.workspace_id and w.status = 'active'
    where s.workspace_id = p_workspace_id and s.user_id = auth.uid() and s.status = 'active'
      and (
        exists (
          select 1 from public.project_participants pp
          join public.projects p on p.id = pp.project_id and p.workspace_id = s.workspace_id
            and p.archived_at is null and p.status <> 'archived'
          where pp.stakeholder_id = s.id and pp.workspace_id = s.workspace_id
            and pp.status = 'active'
        )
        or exists (
          select 1 from public.final_delivery_guest_recipients recipient
          join public.releases r on r.id = recipient.release_id and r.workspace_id = s.workspace_id
            and r.status = 'released' and r.release_type = 'final'
          join public.projects p on p.id = r.project_id and p.workspace_id = r.workspace_id
            and p.archived_at is null and p.status <> 'archived'
          where recipient.stakeholder_id = s.id
        )
      )
  );
$$;

revoke all on function public.can_read_workspace_from_project_grant(uuid) from public, anon, authenticated;
grant execute on function public.can_read_workspace_from_project_grant(uuid) to authenticated;
alter policy workspaces_select_member_or_stakeholder on public.workspaces using (
  public.lign_is_workspace_member(id) or public.can_read_workspace_from_project_grant(id)
);

-- Studio overview and project index are studio-member surfaces. Shared-project
-- and individual project APIs keep their existing per-project grants.
create or replace function public.get_overview_hub(p_organization_id uuid,p_workspace_id uuid default null,p_personal boolean default false)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare projects jsonb;workspaces jsonb;library jsonb;
begin
 if auth.uid() is null or p_personal is null then raise exception 'Authentication required' using errcode='42501';end if;
 if p_workspace_id is not null and not exists(select 1 from public.workspaces w where w.id=p_workspace_id and w.organization_id=p_organization_id and w.status='active') then raise exception 'Workspace does not belong to this organisation' using errcode='42501';end if;
 if not p_personal then
  if not coalesce(case when p_workspace_id is null then public.lign_is_org_admin(p_organization_id) else public.lign_is_workspace_admin(p_workspace_id) end,false) then raise exception 'Leadership access required' using errcode='42501';end if;
 elsif not public.lign_is_org_member(p_organization_id) then raise exception 'Organisation membership required' using errcode='42501';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'code',p.code,'status',p.status,'workspaceId',w.id,'workspaceName',w.name,'summary',public.get_project_overview(p.id)) order by p.name),'[]'::jsonb) into projects
 from public.projects p join public.workspaces w on w.id=p.workspace_id where w.organization_id=p_organization_id and w.status='active' and p.archived_at is null and p.status<>'archived'
 and (p_workspace_id is null or w.id=p_workspace_id) and public.lign_has_capability(p.id,w.id,'project.view');
 select coalesce(jsonb_agg(jsonb_build_object('id',w.id,'name',w.name,'lead',
  (select string_agg(pr.display_name,', ' order by pr.display_name) from public.workspace_members wm join public.profiles pr on pr.id=wm.user_id where wm.workspace_id=w.id and wm.status='active' and wm.role in ('owner','admin'))
 ) order by w.name),'[]'::jsonb) into workspaces from public.workspaces w where w.organization_id=p_organization_id and w.status='active' and (p_workspace_id is null or w.id=p_workspace_id)
 and (public.lign_is_org_admin(p_organization_id) or public.lign_has_capability(null,w.id,'workspace.view'));
 select coalesce(jsonb_agg(jsonb_build_object('id','library-'||c.id,'kind','library','title','Review library submission · '||c.title,'to','/org/'||p_organization_id||'/library?collection='||c.id,'responsible','Organisation owner or admin','canAct',true,'audience','team','since',coalesce((select max(e.created_at) from public.library_review_events e where e.collection_id=c.id and e.action='submit'),c.created_at),'dueAt',null) order by c.created_at),'[]'::jsonb) into library
 from public.library_collections c where c.organization_id=p_organization_id and c.status='in_review' and c.archived_at is null and public.lign_is_org_admin(p_organization_id) and p_workspace_id is null;
 return jsonb_build_object('organizationId',p_organization_id,'organizationName',(select name from public.organizations where id=p_organization_id),'projects',projects,'workspaces',workspaces,'library',library);
end; $$;

create or replace function public.list_studio_projects(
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
  if auth.uid() is null or not public.lign_is_org_member(p_org_id) then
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
create or replace function public.get_studio_project_list_details(p_org_id uuid, p_project_ids uuid[])
returns jsonb
language sql stable security definer set search_path = ''
as $$
  with permitted as materialized (
    select p.id, p.workspace_id, p.status, p.archived_at from public.projects p
    join public.workspaces w on w.id = p.workspace_id
    where auth.uid() is not null and w.organization_id = p_org_id and w.status = 'active'
      and public.lign_is_org_member(p_org_id)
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

notify pgrst, 'reload schema';
