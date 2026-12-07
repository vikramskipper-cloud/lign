-- Reopening a project changes its operational state and records why in the same
-- transaction. Delivery packages, design revisions and decisions are untouched.
create function public.reopen_project(p_project_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  project public.projects%rowtype;
  reason text := pg_catalog.btrim(p_reason, E' \t\r\n');
begin
  select p.* into project
  from public.projects p
  join public.workspaces w on w.id = p.workspace_id and w.status = 'active'
  where p.id = p_project_id and auth.uid() is not null
    and public.lign_has_capability(p.id, p.workspace_id, 'project.edit')
  for update of p;

  if not found then
    raise exception 'Project edit access is required.' using errcode = '42501';
  end if;
  if project.status <> 'closed' or project.archived_at is not null then
    raise exception 'Only a closed project can be reopened.' using errcode = '23514';
  end if;
  if reason is null or char_length(reason) not between 1 and 500 then
    raise exception 'Enter a reason for reopening (1 to 500 characters).' using errcode = '22023';
  end if;

  update public.projects set status = 'active' where id = project.id;
  insert into public.activity_events (
    workspace_id, project_id, event_type, actor_profile_id, actor_kind,
    subject_kind, subject_id, subject_label, payload
  ) values (
    project.workspace_id, project.id, 'project.reopened', auth.uid(), 'user',
    'project', project.id, project.name, jsonb_build_object('reason', reason)
  );
end;
$$;

-- Project details and existing status controls still use ordinary project edits.
-- Authenticated callers must reopen through the operation that records a reason.
create function public.guard_project_reopen_transition()
returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  if current_user = 'authenticated'
    and old.status = 'closed' and old.archived_at is null
    and new.status not in ('closed', 'archived') then
    raise exception 'Reopen the closed project with a reason.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger projects_reopen_transition before update of status
on public.projects for each row execute function public.guard_project_reopen_transition();

revoke all on function public.reopen_project(uuid, text),
  public.guard_project_reopen_transition() from public, anon, authenticated;
grant execute on function public.reopen_project(uuid, text) to authenticated;

notify pgrst, 'reload schema';
