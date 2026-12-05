create function public.update_planned_design_work(
  p_project_id uuid, p_deliverable_id uuid, p_expected_version bigint,
  p_owner_id uuid, p_due_on date, p_progress text, p_blocked_reason text, p_asset_ids uuid[]
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  item public.planned_design_deliverables;
  assets uuid[];
begin
  perform 1 from public.projects p where p.id = p_project_id and p.archived_at is null and p.status <> 'archived'
    for no key update;
  if not found or not public.lign_design_team(p_project_id) or not public.lign_prepare_proposal(p_project_id) then
    raise exception 'Project design team access required.' using errcode = '42501';
  end if;
  select * into item from public.planned_design_deliverables
    where project_id = p_project_id and id = p_deliverable_id and removed_at is null for update;
  if item.id is null or item.edit_version is distinct from p_expected_version then
    raise exception 'This deliverable changed. Reload the register before saving.' using errcode = 'PT409';
  end if;
  if p_owner_id is not null and not exists (
    select 1 from public.project_participants pp where pp.id = p_owner_id and pp.project_id = p_project_id
      and pp.role in ('lead','contributor') and public.lign_design_participant_user(pp.id,p_project_id) is not null
  ) then raise exception 'Choose an active project lead or contributor.' using errcode = '23514'; end if;
  if coalesce(p_progress,'') not in ('planned','in_progress','blocked')
     or length(coalesce(p_blocked_reason,'')) > 2000
     or (p_progress = 'blocked' and trim(coalesce(p_blocked_reason,'')) = '') then
    raise exception 'Choose a work status and record the blocker when work is blocked.' using errcode = '23514';
  end if;
  assets := array(select distinct id from unnest(p_asset_ids) id order by id);
  if cardinality(assets) > 100 or exists (
    select 1 from unnest(assets) selected(asset_id)
    where not exists (select 1 from public.design_assets a where a.id = selected.asset_id
      and a.project_id = p_project_id and a.archived_at is null and a.status <> 'archived')
  ) then raise exception 'Select up to 100 active designs in this project.' using errcode = '23514'; end if;

  update public.planned_design_deliverables set owner_participant_id = p_owner_id, due_on = p_due_on,
    progress = p_progress, blocked_reason = case when p_progress = 'blocked' then trim(p_blocked_reason) else '' end,
    edit_version = edit_version + 1 where id = item.id and project_id = p_project_id;
  delete from public.planned_deliverable_designs link where link.project_id = p_project_id
    and link.deliverable_id = item.id and not (link.design_asset_id = any(assets));
  insert into public.planned_deliverable_designs(deliverable_id,design_asset_id,project_id,workspace_id)
    select item.id,id,p_project_id,item.workspace_id from unnest(assets) id on conflict do nothing;
  perform public.planning_event(p_project_id,'deliverable.work_updated',item.id);
end;
$$;

-- Resolve the latest version of every linked design, even when the viewer sees
-- only a previously shared revision. External callers receive a redacted result.
create function public.planned_design_versions(p_project_id uuid,p_deliverable_id uuid)
returns table(asset_id uuid,name text,version_id uuid,sequence integer,status text,linked_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select a.id,a.name,v.id,v.sequence,v.status,l.linked_at
  from public.planned_deliverable_designs l
  join public.design_assets a on a.id = l.design_asset_id and a.archived_at is null and a.status <> 'archived'
  left join lateral (select id,sequence,status from public.asset_versions where design_asset_id = a.id order by sequence desc limit 1) v on true
  where l.project_id = p_project_id and l.deliverable_id = p_deliverable_id;
$$;

create function public.design_signoff_package_is_current(p_package_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.design_signoff_packages p where p.id = p_package_id
      and exists (select 1 from public.projects pr where pr.id = p.project_id and pr.archived_at is null and pr.status <> 'archived')
      and public.lign_brief_respondent_user(p.approver_id,p.project_id) = p.approver_user_id
      and not exists (
        select 1 from jsonb_array_elements(p.snapshot) entry
        left join public.planned_design_deliverables d on d.id = (entry->>'id')::uuid and d.project_id = p.project_id
        where d.id is null or d.removed_at is not null or d.scope is distinct from entry->'scope'
          or (select coalesce(jsonb_agg(jsonb_build_object('assetId',v.asset_id,'versionId',v.version_id,'linkedAt',v.linked_at)
              order by v.asset_id),'[]') from public.planned_design_versions(p.project_id,d.id) v)
            is distinct from entry->'links'
      )
      and not exists (
        select 1 from public.design_signoff_package_requests l join public.approval_requests r on r.id = l.approval_id
        where l.package_id = p.id and (
          r.status not in ('pending','in_progress') or not public.design_approval_version_is_latest(r.version_id)
          or not (public.lign_design_team_for(p.project_id,p.approver_user_id)
            or public.lign_shared_design_for_user(r.version_id,p.approver_user_id))
        )
      )
  );
$$;

create function public.design_plan_version_signoff(p_project_id uuid,p_version_id uuid,p_signoff text,p_since timestamptz)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  request public.approval_requests;
begin
  if p_version_id is null then return 'not_added'; end if;
  if p_signoff = 'consultant' then
    if exists (
      select 1 from public.reviews r join public.review_participants rp on rp.review_id = r.id
      join public.project_participants pp on pp.project_id = r.project_id and pp.role = 'reviewer'
        and (pp.workspace_member_id = rp.workspace_member_id or pp.stakeholder_id = rp.stakeholder_id)
      where r.version_id = p_version_id and r.status = 'completed' and rp.status = 'signed_off'
        and rp.removed_at is null and rp.responded_at >= p_since
        and not exists (select 1 from public.review_participants other where other.review_id = r.id
          and other.removed_at is null and other.required and other.status <> 'signed_off')
    ) then return 'signed_off'; end if;
    if not public.lign_version_internally_approved(p_version_id) then return 'internal_review'; end if;
    return 'consultant_review';
  end if;
  if p_signoff = 'internal' then
    if exists (select 1 from public.design_version_reviews r where r.version_id = p_version_id
      and r.reviewed_at >= p_since and public.lign_version_internally_approved(r.version_id))
    then return 'signed_off'; end if;
    return 'internal_review';
  end if;

  if not public.lign_version_internally_approved(p_version_id) then
    if exists (select 1 from public.design_version_reviews r where r.version_id = p_version_id and r.stage = 'submitted')
      then return 'internal_review'; end if;
    return 'in_design';
  end if;
  if not public.design_approval_version_is_latest(p_version_id) then return 'in_design'; end if;
  request := public.latest_sent_design_approval(p_version_id);
  if request.id is null or request.sent_at < p_since then return 'ready'; end if;
  -- The request must include a designated client approver. Internal-only
  -- requests never satisfy a client deliverable.
  if not exists (
    select 1 from public.approval_request_approvers slot
    join public.project_participants pp on pp.project_id = p_project_id and pp.role = 'approver'
      and (pp.workspace_member_id = slot.workspace_member_id or pp.stakeholder_id = slot.stakeholder_id)
    left join public.approval_responses answer on answer.approver_slot_id = slot.id
    where slot.approval_request_id = request.id and slot.removed_at is null
      and (request.status <> 'approved' or answer.decision = 'approved')
  ) then return 'ready'; end if;
  if request.status = 'approved' then return 'signed_off'; end if;
  if request.status = 'rejected' then return 'changes_requested'; end if;
  if request.status in ('pending','in_progress') then
    if exists (select 1 from public.design_signoff_package_requests link where link.approval_id = request.id
      and not public.design_signoff_package_is_current(link.package_id)) then return 'ready'; end if;
    return 'waiting';
  end if;
  return 'ready';
end;
$$;

create function public.get_project_design_plan(p_project_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  workspace uuid;
  team boolean;
  plan_exists boolean;
  rows jsonb;
  packages jsonb;
begin
  select p.workspace_id into workspace from public.projects p where p.id = p_project_id;
  if workspace is null or not public.lign_has_capability(p_project_id,workspace,'project.view') then
    raise exception 'Project access required.' using errcode = '42501';
  end if;
  team := public.lign_design_team(p_project_id);
  if not team and not exists (
    select 1 from public.project_participants pp where pp.project_id = p_project_id and pp.role = 'approver'
      and public.lign_brief_respondent_user(pp.id,p_project_id) = auth.uid()
  ) then return null; end if;
  select exists (
    select 1 from public.proposal_revisions r join public.proposal_decisions d on d.revision_id = r.id
    where r.project_id = p_project_id and d.decision = 'accepted' and r.document ? 'deliverables'
  ) into plan_exists;
  with entries as (
    select item.*, coalesce(data.designs,'[]') designs,
      case
        when item.removed_at is not null then 'removed'
        when data.amount > 0 and data.all_signed_off then 'signed_off'
        when team and item.progress = 'blocked' then 'blocked'
        when data.amount = 0 or data.all_missing then 'not_added'
        when data.changes then 'changes_requested'
        when data.waiting then 'waiting'
        when data.all_ready then 'ready'
        when data.consultant then 'consultant_review'
        when data.internal then 'internal_review'
        else 'in_design'
      end status
    from public.planned_design_deliverables item
    cross join lateral (
      select count(*) amount,
        bool_and(state = 'signed_off') all_signed_off,
        bool_and(state = 'not_added') all_missing,
        bool_and(state in ('ready','signed_off')) all_ready,
        bool_or(state = 'changes_requested') changes,
        bool_or(state = 'waiting') waiting,
        bool_or(state = 'consultant_review') consultant,
        bool_or(state = 'internal_review') internal,
        jsonb_agg(jsonb_build_object('assetId',v.asset_id,'name',v.name,'versionId',v.version_id,'sequence',v.sequence)
          order by v.name,v.asset_id)
          filter (where team or public.lign_can_read_design_version(v.version_id)) designs
      from public.planned_design_versions(p_project_id,item.id) v
      cross join lateral public.design_plan_version_signoff(p_project_id,v.version_id,item.scope->>'signoff',greatest(v.linked_at,item.scope_updated_at)) state
    ) data
    where item.project_id = p_project_id and (team or item.scope->>'signoff' = 'client')
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',e.id,'scope',e.scope,'status',case when not team and e.status in ('internal_review','consultant_review','ready') then 'in_design' else e.status end,
    'designs',e.designs,'removedAt',e.removed_at,
    'ownerId',case when team then e.owner_participant_id end,
    'owner',case when team then profile.display_name end,
    'dueOn',case when team then e.due_on end,
    'progress',case when team then e.progress end,
    'blockedReason',case when team then e.blocked_reason end,
    'version',case when team then e.edit_version end
  ) order by e.removed_at nulls first,e.scope->>'title',e.id),'[]') into rows
  from entries e left join public.profiles profile on profile.id = public.lign_design_participant_user(e.owner_participant_id,p_project_id);

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',p.id,'title',p.title,'sentAt',p.sent_at,
    'state',case when d.decision is not null then d.decision when public.design_signoff_package_is_current(p.id) then 'waiting' else 'outdated' end,
    'note',d.note,'approver',profile.display_name,
    'rows',(select jsonb_agg(jsonb_build_object('id',item->'id','title',item->'scope'->'title','drawings',
      coalesce((select jsonb_agg(file) from jsonb_array_elements(item->'drawings') file
        where team or public.lign_can_read_design_version((file->>'versionId')::uuid)),'[]')))
      from jsonb_array_elements(p.snapshot) item),
    'canRespond',d.package_id is null and p.approver_user_id = auth.uid() and public.design_signoff_package_is_current(p.id)
  ) order by p.sent_at desc,p.id),'[]') into packages
  from public.design_signoff_packages p left join public.design_signoff_package_decisions d on d.package_id = p.id
  join public.profiles profile on profile.id = p.approver_user_id
  where p.project_id = p_project_id and (team or p.approver_user_id = auth.uid());

  return jsonb_build_object('agreed',plan_exists,'team',team,
    'canEdit',team and public.lign_prepare_proposal(p_project_id),
    'canSend',team and public.lign_manage_project_brief(p_project_id) and public.lign_has_capability(p_project_id,workspace,'approval.request'),
    'canCancel',team and public.lign_has_capability(p_project_id,workspace,'approval.cancel'),
    'rows',rows,'packages',packages,'people',case when team then (
      select coalesce(jsonb_agg(jsonb_build_object('id',pp.id,'name',pr.display_name,'role',pp.role) order by pr.display_name, pp.id),'[]')
      from public.project_participants pp join public.profiles pr on pr.id = public.lign_design_participant_user(pp.id,p_project_id)
      where pp.project_id = p_project_id and pp.role in ('lead','contributor','approver')
    ) else '[]'::jsonb end
  );
end;
$$;

revoke all on function public.update_planned_design_work(uuid,uuid,bigint,uuid,date,text,text,uuid[]),
  public.planned_design_versions(uuid,uuid), public.design_signoff_package_is_current(uuid),
  public.design_plan_version_signoff(uuid,uuid,text,timestamptz), public.get_project_design_plan(uuid)
  from public, anon, authenticated;
grant execute on function public.update_planned_design_work(uuid,uuid,bigint,uuid,date,text,text,uuid[]),
  public.get_project_design_plan(uuid) to authenticated;
