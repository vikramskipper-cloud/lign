-- Delivery uses the same active requirements and check evidence as Design.
create or replace function public.get_release_readiness_for_version(p_asset_version_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  revision public.asset_versions;
  readiness jsonb;
begin
  select v.* into revision from public.asset_versions v where v.id = p_asset_version_id;
  if auth.uid() is null or revision.id is null
    or not public.lign_can_read_design_version(revision.id)
    or not public.lign_has_capability(revision.project_id, revision.workspace_id, 'requirement.view') then
    raise exception 'Design and requirement access required.' using errcode = '42501';
  end if;

  with checks as (
    select requirement.priority,
      case when evidence.context = public.design_requirement_check_context(requirement.id)
        and evidence.assessed_at = assessment.assessed_at then assessment.status end as status,
      assessment.id is not null and (
        evidence.context is distinct from public.design_requirement_check_context(requirement.id)
        or evidence.assessed_at is distinct from assessment.assessed_at
      ) as needs_recheck
    from public.design_space_requirement_ids(revision.design_asset_id) scope
    join public.requirements requirement on requirement.id = scope.requirement_id and requirement.status = 'active'
    left join public.version_requirement_assessments assessment
      on assessment.asset_version_id = revision.id and assessment.requirement_id = requirement.id
    left join lateral (
      select e.context, e.assessed_at from public.design_requirement_check_evidence e
      where e.assessment_id = assessment.id order by e.id desc limit 1
    ) evidence on true
  )
  select jsonb_build_object(
    'applicable_count', count(*),
    'satisfied_count', count(*) filter (where status = 'satisfied'),
    'partial_count', count(*) filter (where status = 'partial'),
    'not_satisfied_count', count(*) filter (where status = 'not_satisfied'),
    'unassessed_count', count(*) filter (where status is null),
    'critical_unsatisfied_count', count(*) filter (where priority = 'critical' and status in ('partial', 'not_satisfied')),
    'critical_unassessed_count', count(*) filter (where priority = 'critical' and status is null),
    'critical_recheck_count', count(*) filter (where priority = 'critical' and needs_recheck)
  ) into readiness from checks;
  return readiness;
end;
$$;

create function public.is_active_design_approver(p_project_id uuid, p_member_id uuid, p_stakeholder_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.project_participants p
    where p.project_id = p_project_id and p.role = 'approver'
      and p.workspace_member_id is not distinct from p_member_id
      and p.stakeholder_id is not distinct from p_stakeholder_id
      and public.lign_design_participant_user(p.id, p_project_id) is not null
  );
$$;

create function public.enforce_design_approver_assignment()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  project uuid;
begin
  if new.removed_at is not null then return new; end if;
  select project_id into project from public.approval_requests where id = new.approval_request_id;
  if not public.is_active_design_approver(project, new.workspace_member_id, new.stakeholder_id) then
    raise exception 'Choose an active project approver who can respond.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger enforce_design_approver_assignment
before insert or update of approval_request_id, workspace_member_id, stakeholder_id, removed_at
on public.approval_request_approvers
for each row execute function public.enforce_design_approver_assignment();

create function public.enforce_design_approval_send_readiness()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  readiness jsonb;
begin
  if old.status <> 'draft' or new.status <> 'pending' then return new; end if;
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

create trigger enforce_design_approval_send_readiness
before update of status on public.approval_requests
for each row execute function public.enforce_design_approval_send_readiness();

revoke all on function public.is_active_design_approver(uuid, uuid, uuid),
  public.enforce_design_approver_assignment(), public.enforce_design_approval_send_readiness()
from public, anon, authenticated;
