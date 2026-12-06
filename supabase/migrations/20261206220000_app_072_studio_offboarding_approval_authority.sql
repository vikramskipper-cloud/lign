-- Drafting an approval request and sending it to the client are separate capabilities.
create or replace function public.lign_has_capability(
  p_project_id uuid,
  p_workspace_id uuid,
  p_capability_key text
)
returns boolean
language plpgsql
stable parallel safe security definer
set search_path = ''
as $$
declare
  v_project_ok boolean;
  v_role       text;
begin
  -- APP 010: notification.view + notification.manage are PERSONAL capabilities
  -- granted to every authenticated user regardless of project scope. Recipient
  -- enforcement lives in the RPC/RLS layer via recipient_profile_id = auth.uid().
  -- Answer these keys BEFORE the project-scope validation so that workspace-scoped
  -- notification reads (which pass project_id = NULL) resolve true.
  if p_capability_key in ('notification.view', 'notification.manage') then
    return auth.uid() is not null;
  end if;

  -- APP 010: 6 RESERVED capability keys — name-only registration; zero grants in v1.
  if p_capability_key in (
    'notification.view_any',
    'notification.announce',
    'notification.ai_prioritize',
    'notification.ai_summarize',
    'notification.ai_digest',
    'notification.preference'
  ) then
    return false;
  end if;

  -- ---------------------------------------------------------------------
  -- APP 013: workspace-scoped access capabilities.
  --
  -- Answered BEFORE the project-scope validation below, because these are
  -- workspace-level concerns and their callers pass p_project_id = NULL.
  -- Same shape as APP 010's notification keys for the same reason.
  --
  -- lign_is_workspace_admin covers role in ('owner','admin') with an active
  -- membership. Owner-only restrictions (granting or revoking the owner role,
  -- removing the last owner) are NOT expressible here -- a capability answers
  -- "may this class of user act", not "may they act on this specific row".
  -- Those invariants live in the RPC bodies.
  -- ---------------------------------------------------------------------
  if p_capability_key in (
    'member.invite',
    'member.remove',
    'member.change_role',
    'stakeholder.invite',
    'stakeholder.revoke',
    'workspace.manage'
  ) then
    return public.lign_is_workspace_admin(p_workspace_id);
  end if;

  -- ---------------------------------------------------------------------
  -- Below is byte-identical to the frozen APP 009 lign_has_capability body
  -- (20260814180000_app_009_releases_authz_and_rpcs.sql L39–161).
  -- ---------------------------------------------------------------------

  select exists (
    select 1
      from public.projects
     where id = p_project_id
       and workspace_id = p_workspace_id
  ) into v_project_ok;

  if not v_project_ok then
    return false;
  end if;

  -- Reads, people, requirements and brief collaboration remain available.
  if p_capability_key = any(array[
    'collection.create','collection.edit','collection.archive',
    'asset.create','asset.edit','asset.archive','asset.set_current',
    'version.upload','version.publish','version.discard_draft',
    'file.upload','file.attach','review.create','review.participate','review.complete','review.coordinate','review.reopen',
    'approval.request','approval.send','approval.respond','approval.cancel','approval.veto','approval.expire','approval.supersede',
    'release.create','release.finalize','release.withdraw','requirement.assess'
  ]) and not public.lign_project_ready_for_design(p_project_id) then return false; end if;

  -- The same active workspace leadership check includes studio owners/admins.
  if p_capability_key in ('approval.request','approval.send','release.finalize')
    and public.lign_is_workspace_admin(p_workspace_id) then
    return true;
  end if;

  if p_capability_key = any (array[
    'project.view','project.edit','project.manage_access','project.archive',
    'collection.view','collection.archive',
    'asset.view','asset.archive',
    'version.view','review.view','comment.view','annotation.view',
    'change.view','decision.view','approval.view','release.view',
    'file.download','activity.view',
    'requirement.view'
  ]) then
    if public.lign_is_workspace_admin(p_workspace_id) then
      return true;
    end if;
  end if;

  v_role := public.lign_project_role(p_project_id);
  if v_role is null then
    return false;
  end if;

  return case v_role
    when 'lead' then p_capability_key = any (array[
      'project.view','project.edit','project.manage_access','project.archive',
      'collection.view','collection.create','collection.edit','collection.archive',
      'asset.view','asset.create','asset.edit','asset.archive','asset.set_current',
      'version.view','version.upload','version.publish','version.discard_draft',
      'review.view','review.create','review.complete',
      'comment.view','comment.create','comment.edit_own','comment.resolve',
      'annotation.view','annotation.create','annotation.resolve',
      'change.view','change.create','change.resolve',
      'decision.view','decision.create',
      'approval.view','approval.request','approval.send','approval.cancel',
      'release.view','release.create','release.finalize','release.withdraw',
      'file.upload','file.attach','file.download','file.remove_orphaned',
      'activity.view',
      'requirement.view','requirement.create','requirement.edit',
      'requirement.archive','requirement.assess'
    ])
    when 'contributor' then p_capability_key = any (array[
      'project.view',
      'collection.view','collection.create','collection.edit','collection.archive',
      'asset.view','asset.create','asset.edit','asset.archive','asset.set_current',
      'version.view','version.upload','version.publish','version.discard_draft',
      'review.view','review.create','review.complete',
      'comment.view','comment.create','comment.edit_own','comment.resolve',
      'annotation.view','annotation.create','annotation.resolve',
      'change.view','change.create','change.resolve',
      'decision.view','decision.create',
      'approval.view','approval.request','approval.cancel',
      'release.view','release.create',
      'file.upload','file.attach','file.download',
      'activity.view',
      'requirement.view','requirement.create','requirement.edit','requirement.assess'
    ])
    when 'reviewer' then p_capability_key = any (array[
      'project.view',
      'collection.view','asset.view','version.view',
      'review.view','review.participate',
      'comment.view','comment.create','comment.edit_own',
      'annotation.view','annotation.create',
      'change.view','change.create',
      'decision.view',
      'approval.view',
      'release.view',
      'file.download',
      'activity.view',
      'requirement.view','requirement.assess'
    ])
    when 'approver' then p_capability_key = any (array[
      'project.view',
      'collection.view','asset.view','version.view',
      'review.view',
      'comment.view','comment.create','comment.edit_own',
      'annotation.view','annotation.create',
      'change.view','change.create',
      'decision.view',
      'approval.view','approval.respond',
      'release.view',
      'file.download',
      'activity.view',
      'requirement.view','requirement.assess'
    ])
    when 'observer' then p_capability_key = any (array[
      'project.view',
      'collection.view','asset.view','version.view',
      'review.view','comment.view','annotation.view',
      'change.view','decision.view','approval.view','release.view',
      'file.download','activity.view',
      'requirement.view'
    ])
    else false
  end;
end $$;

create or replace function public.enforce_design_approval_send_readiness()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  readiness jsonb;
begin
  if old.status <> 'draft' or new.status <> 'pending' then return new; end if;
  if not public.lign_has_capability(new.project_id, new.workspace_id, 'approval.send') then
    raise exception 'Project or studio leadership must send client approval requests.' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.approval_request_approvers a
    where a.approval_request_id = new.id and a.removed_at is null
      and not public.is_active_design_approver(new.project_id, a.workspace_member_id, a.stakeholder_id)
  ) then
    raise exception 'Replace approvers who no longer have active project approval access.' using errcode = '23514';
  end if;
  readiness := public.get_release_readiness_for_version(new.version_id);
  if (readiness->>'critical_unassessed_count')::integer > 0
    or (readiness->>'critical_unsatisfied_count')::integer > 0 then
    raise exception 'Check or resolve outstanding critical requirements on this revision before sending for sign-off.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

-- Keep the existing membership-only operation for explicit removal of studio authority.
-- Offboarding is a studio-scoped transaction and reuses the owner/lead protections.
create function public.offboard_studio_person(p_organization_id uuid, p_user_id uuid, p_email text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  target_user uuid := p_user_id;
  target_email text;
  studio_member uuid;
  member record;
begin
  if auth.uid() is null or not public.lign_is_org_admin(p_organization_id) then
    raise exception 'Studio leadership is required to offboard someone.' using errcode = '42501';
  end if;

  if target_user is not null then
    select lower(u.email::text) into target_email from auth.users u where u.id = target_user;
  else
    target_email := nullif(lower(trim(p_email)), '');
    select u.id into target_user from auth.users u where lower(u.email::text) = target_email;
  end if;
  if target_email is null then
    raise exception 'Select a person to remove.' using errcode = '22023';
  end if;
  if target_user = auth.uid() then
    raise exception 'You cannot remove your own studio access.' using errcode = '42501';
  end if;

  perform 1 from public.organizations where id = p_organization_id for update;
  perform 1 from public.workspaces where organization_id = p_organization_id order by id for no key update;
  if not public.lign_is_org_admin(p_organization_id) then
    raise exception 'Studio leadership is required to offboard someone.' using errcode = '42501';
  end if;

  select id into studio_member from public.organization_members
    where organization_id = p_organization_id and user_id = target_user and status <> 'removed' for update;
  if studio_member is not null then
    perform public.remove_org_member(studio_member);
  end if;

  -- Claims and invitations use this same workspace/email lock.
  perform pg_advisory_xact_lock(hashtextextended('lign:stakeholder:' || w.id || ':' || target_email, 39))
    from public.workspaces w where w.organization_id = p_organization_id order by w.id;

  for member in
    select s.id from public.stakeholders s
    join public.workspaces w on w.id = s.workspace_id
    where w.organization_id = p_organization_id and s.status <> 'revoked'
      and (s.user_id = target_user or (s.user_id is null and lower(s.email::text) = target_email))
    order by s.workspace_id, s.id
  loop
    perform public.revoke_stakeholder(member.id);
  end loop;

  for member in
    select m.id from public.workspace_members m
    join public.workspaces w on w.id = m.workspace_id
    where w.organization_id = p_organization_id and m.user_id = target_user and m.status <> 'removed'
    order by m.workspace_id, m.id
  loop
    perform public.remove_workspace_member(member.id);
  end loop;

  update public.organization_invitations set status = 'revoked'
    where organization_id = p_organization_id and lower(email::text) = target_email and status = 'sent';

  update public.invitations i set status = 'revoked'
    from public.workspaces w
    where i.workspace_id = w.id and w.organization_id = p_organization_id
      and lower(i.email::text) = target_email and i.status = 'sent';
end;
$$;

revoke all on function public.offboard_studio_person(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.offboard_studio_person(uuid, uuid, text) to authenticated;
-- Serialize activation with removal. The existing claim implementations
-- recheck the pending invitation after the parent lock has been acquired.
alter function public.accept_org_invitation(text) rename to accept_org_invitation_before_offboarding;
alter function public.accept_invitation(text) rename to accept_invitation_before_offboarding;
revoke all on function public.accept_org_invitation_before_offboarding(text),
  public.accept_invitation_before_offboarding(text) from public, anon, authenticated, service_role;

create function public.accept_org_invitation(p_token text)
returns uuid language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is not null then
    perform 1 from public.organizations o
      join public.organization_invitations i on i.organization_id = o.id
      where i.token_hash = encode(extensions.digest(p_token::bytea, 'sha256'), 'hex')
        and i.status = 'sent' and i.expires_at > now()
        and lower(i.email::text) = (select lower(u.email::text) from auth.users u where u.id = auth.uid())
      for update of o;
  end if;
  return public.accept_org_invitation_before_offboarding(p_token);
end;
$$;

create function public.accept_invitation(p_token text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  studio uuid;
  workspace uuid;
begin
  if auth.uid() is not null then
    select w.organization_id, w.id into studio, workspace
      from public.workspaces w join public.invitations i on i.workspace_id = w.id
      where i.token_hash = encode(extensions.digest(p_token::bytea, 'sha256'), 'hex')
        and i.kind = 'workspace_member' and i.status = 'sent' and i.expires_at > now()
        and lower(i.email::text) = (select lower(u.email::text) from auth.users u where u.id = auth.uid());
    perform 1 from public.organizations where id = studio for update;
    perform 1 from public.workspaces where id = workspace for update;
  end if;
  return public.accept_invitation_before_offboarding(p_token);
end;
$$;

revoke all on function public.accept_org_invitation(text), public.accept_invitation(text) from public, anon, authenticated, service_role;
grant execute on function public.accept_org_invitation(text), public.accept_invitation(text) to authenticated, service_role;
notify pgrst, 'reload schema';
