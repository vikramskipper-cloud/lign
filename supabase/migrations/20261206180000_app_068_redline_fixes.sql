-- Assignment metadata stays internal, even when the underlying markup is shared.
create table public.design_redline_fixes (
  annotation_id uuid primary key references public.annotations(id) on delete cascade,
  project_id uuid not null,
  workspace_id uuid not null,
  assignee_id uuid not null,
  due_on date,
  edit_token uuid not null default gen_random_uuid(),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  foreign key (assignee_id, project_id, workspace_id)
    references public.project_participants(id, project_id, workspace_id) on delete restrict
);
create index design_redline_fixes_project on public.design_redline_fixes(project_id);
alter table public.design_redline_fixes enable row level security;
revoke all on public.design_redline_fixes from public, anon, authenticated;

create function public.design_redline_assignees(p_project_id uuid)
returns table(id uuid, name text)
language sql stable security definer set search_path = ''
as $$
  select pp.id, coalesce(profile.display_name, 'Project team member')
  from public.project_participants pp
  join public.workspace_members member on member.id = pp.workspace_member_id and member.status = 'active'
  join public.profiles profile on profile.id = member.user_id
  where pp.project_id = p_project_id and pp.status = 'active' and pp.role in ('lead', 'contributor')
    and public.lign_design_team_for(pp.project_id, member.user_id);
$$;

create function public.get_design_redline_fixes(p_version_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  target public.asset_versions%rowtype;
begin
  select * into target from public.asset_versions where id = p_version_id;
  if auth.uid() is null or target.id is null or not public.lign_can_read_design_version(target.id)
    or not public.lign_has_capability(target.project_id, target.workspace_id, 'annotation.view') then
    raise exception 'Access to the drawing revision is required.' using errcode = '42501';
  end if;
  if not public.lign_design_team(target.project_id) then return null; end if;

  return jsonb_build_object(
    'canAssign', public.lign_has_capability(target.project_id, target.workspace_id, 'comment.resolve')
      and exists (
        select 1 from public.projects p where p.id = target.project_id
          and p.archived_at is null and p.status <> 'archived'
      ),
    'people', (
      select coalesce(jsonb_agg(to_jsonb(person) order by person.name, person.id), '[]'::jsonb)
      from public.design_redline_assignees(target.project_id) person
    ),
    'fixes', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'annotationId', a.id, 'assigneeId', f.assignee_id, 'dueOn', f.due_on, 'token', f.edit_token
      )), '[]'::jsonb)
      from public.design_redline_fixes f
      join public.annotations a on a.id = f.annotation_id and a.status <> 'archived'
      join public.asset_versions v on v.id = a.asset_version_id
      where f.project_id = target.project_id and v.design_asset_id = target.design_asset_id
        and v.sequence <= target.sequence and public.lign_can_read_design_version(v.id)
    )
  );
end;
$$;

create function public.save_design_redline_fix(
  p_annotation_id uuid, p_assignee_id uuid, p_due_on date, p_expected_token uuid
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  target public.asset_versions%rowtype;
  existing_token uuid;
begin
  select v.* into target
  from public.annotations a
  join public.asset_versions v on v.id = a.asset_version_id
  join public.projects p on p.id = v.project_id
  where a.id = p_annotation_id and a.status <> 'archived' and a.version_file_id is not null
    and a.anchor_kind in ('point', 'region', 'page_point', 'page_region')
    and p.archived_at is null and p.status <> 'archived';
  if auth.uid() is null or target.id is null or not public.lign_design_team(target.project_id)
    or not public.lign_can_read_design_version(target.id)
    or not public.lign_has_capability(target.project_id, target.workspace_id, 'annotation.view')
    or not public.lign_has_capability(target.project_id, target.workspace_id, 'comment.resolve') then
    raise exception 'Access to assign redlines for this drawing is required.' using errcode = '42501';
  end if;
  if p_assignee_id is not null and not exists (
    select 1 from public.design_redline_assignees(target.project_id) person where person.id = p_assignee_id
  ) then
    raise exception 'Select an active project lead or contributor.' using errcode = '23514';
  end if;
  if p_due_on is not null and not isfinite(p_due_on) then
    raise exception 'Choose a valid due date.' using errcode = '23514';
  end if;

  -- Serialize assignment changes, including two people claiming an unassigned mark.
  perform 1 from public.annotations where id = p_annotation_id and status <> 'archived' for update;
  if not found then raise exception 'This redline is no longer available.' using errcode = 'PT409'; end if;
  select edit_token into existing_token from public.design_redline_fixes where annotation_id = p_annotation_id;
  if p_expected_token is distinct from existing_token then
    raise exception 'This assignment changed. Open it again to see the latest details.' using errcode = 'PT409';
  end if;
  if p_assignee_id is null then
    delete from public.design_redline_fixes where annotation_id = p_annotation_id;
  else
    insert into public.design_redline_fixes (annotation_id, project_id, workspace_id, assignee_id, due_on, updated_by)
    values (p_annotation_id, target.project_id, target.workspace_id, p_assignee_id, p_due_on, auth.uid())
    on conflict (annotation_id) do update
      set assignee_id = excluded.assignee_id, due_on = excluded.due_on,
        edit_token = gen_random_uuid(), updated_by = excluded.updated_by, updated_at = now();
  end if;
end;
$$;

revoke all on function public.design_redline_assignees(uuid), public.get_design_redline_fixes(uuid),
  public.save_design_redline_fix(uuid, uuid, date, uuid) from public, anon, authenticated;
grant execute on function public.get_design_redline_fixes(uuid), public.save_design_redline_fix(uuid, uuid, date, uuid)
  to authenticated;
notify pgrst, 'reload schema';
