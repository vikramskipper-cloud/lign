-- Store contact information where it is today, and expose it only to the
-- internal members who work on the project or administer its workspace.
create function public.can_read_project_client_contact(p_project_id uuid, p_workspace_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.workspaces w
    where w.id = p_workspace_id and public.lign_is_org_member(w.organization_id)
      and (
        public.lign_is_workspace_admin(w.id)
        or exists (
          select 1 from public.project_participants pp
          join public.workspace_members wm on wm.id = pp.workspace_member_id
            and wm.workspace_id = w.id and wm.status = 'active'
          where pp.project_id = p_project_id and pp.workspace_id = w.id
            and pp.status = 'active' and wm.user_id = auth.uid()
        )
      )
  );
$$;

-- The view's owner can read the private columns. The security barrier and
-- explicit row check preserve projects_select even when accessed directly.
create view public.project_directory with (security_barrier = true) as
select p.id, p.workspace_id, p.name, p.slug, p.status, p.description, p.code, p.client_company,
  case when contact.allowed then p.client_contact_name end as client_contact_name,
  case when contact.allowed then p.client_email end as client_email,
  case when contact.allowed then p.client_phone end as client_phone,
  p.archived_at, p.created_at, p.updated_at
from public.projects p
cross join lateral (select public.can_read_project_client_contact(p.id, p.workspace_id) as allowed) contact
where auth.uid() is not null and (
  public.lign_is_workspace_admin(p.workspace_id)
  or public.lign_has_capability(p.id, p.workspace_id, 'project.view')
);

revoke all on function public.can_read_project_client_contact(uuid, uuid) from public, anon, authenticated;
grant execute on function public.can_read_project_client_contact(uuid, uuid) to authenticated;
revoke all on public.project_directory from public, anon, authenticated;
grant select on public.project_directory to authenticated;
notify pgrst, 'reload schema';
