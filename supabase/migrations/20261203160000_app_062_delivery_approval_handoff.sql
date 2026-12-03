-- Ignore unsent drafts and resolve approval from the most recently sent request.
create function public.latest_sent_design_approval(p_version_id uuid)
returns public.approval_requests
language sql stable security definer set search_path = ''
as $$
  select request.* from public.approval_requests request
  where request.version_id = p_version_id and request.sent_at is not null
    and request.status <> 'draft'
  order by request.sent_at desc, request.created_at desc, request.id desc
  limit 1;
$$;

create or replace function public.get_approval_readiness(p_version_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  request public.approval_requests;
  visible boolean;
begin
  if auth.uid() is null then raise exception 'Approval access required' using errcode = '42501'; end if;
  request := public.latest_sent_design_approval(p_version_id);
  visible := request.id is not null
    and public.lign_can_read_design_approval(request.id)
    and public.lign_has_capability(request.project_id, request.workspace_id, 'approval.view');
  return jsonb_build_object(
    'has_approved', visible and request.status = 'approved',
    'latest_outcome', case when visible and request.outcome_at is not null then jsonb_build_object(
      'request_id', request.id, 'status', request.status, 'outcome_at', request.outcome_at
    ) end,
    'blocking_requests', case when visible and request.status in ('pending', 'in_progress', 'rejected')
      then jsonb_build_array(request.id) else '[]'::jsonb end
  );
end;
$$;

create function public.list_client_approved_design_versions(p_asset_id uuid)
returns table(version_id uuid)
language sql stable security definer set search_path = ''
as $$
  select version.id from public.asset_versions version
  cross join lateral public.latest_sent_design_approval(version.id) request
  where version.design_asset_id = p_asset_id and request.status = 'approved'
    and public.lign_has_capability(request.project_id, request.workspace_id, 'approval.view')
    and public.lign_can_read_design_version(version.id)
    and public.lign_can_read_design_approval(request.id);
$$;

revoke all on function public.latest_sent_design_approval(uuid),
  public.list_client_approved_design_versions(uuid) from public, anon, authenticated;
grant execute on function public.list_client_approved_design_versions(uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.get_release_readiness_for_publish(p_design_asset_id uuid, p_version_id uuid, p_release_type text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_ws uuid; v_pj uuid; v_approval jsonb; v_req jsonb;
  v_review_count int; v_blockers jsonb := '[]'::jsonb; v_can boolean := true;
begin
  select workspace_id, project_id into v_ws, v_pj from public.vp_read_design_assets design_assets where id = p_design_asset_id;
  if v_ws is null then
    return jsonb_build_object('can_publish', false,
      'blocking_conditions', jsonb_build_array(jsonb_build_object('code','asset_not_found','message','Design asset not found','source','evidence')),
      'approval_evidence', null, 'requirement_evidence', null, 'review_evidence', null);
  end if;
  if not public.lign_has_capability(v_pj, v_ws, 'release.view') then
    raise exception 'get_release_readiness_for_publish: forbidden (release.view)' using errcode='42501';
  end if;
  if not exists (
    select 1 from public.asset_versions version where version.id = p_version_id
      and version.design_asset_id = p_design_asset_id
      and public.lign_can_read_design_version(version.id)
  ) then
    raise exception 'The revision must belong to the selected design and be accessible.' using errcode = '42501';
  end if;
  if p_release_type in ('final', 'regulatory') and not public.design_approval_version_is_latest(p_version_id) then
    v_can := false;
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code', 'outdated_delivery_revision',
      'message', 'Final delivery requires the latest published drawing revision.',
      'source', 'approval'));
  end if;
  v_approval := public.get_approval_readiness(p_version_id);
  v_req := public.get_release_readiness_for_version(p_version_id);
  select count(*)::int into v_review_count
    from public.vp_read_reviews rv where rv.version_id = p_version_id and rv.status = 'completed';
  if v_approval is null or coalesce((v_approval->>'has_approved')::boolean, false) is not true then
    v_can := false;
    v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
      'code','no_approved_request',
      'message','The latest approval request for this revision must be approved.',
      'source','approval'));
  end if;
  if p_release_type in ('regulatory','final') then
    if v_req is not null and coalesce((v_req->>'critical_unsatisfied_count')::int, 0) > 0 then
      v_can := false;
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code','critical_requirements_unsatisfied',
        'message','Regulatory / final releases require zero critical unsatisfied requirements.',
        'source','requirement'));
    end if;
    if v_req is not null and coalesce((v_req->>'critical_unassessed_count')::int, 0) > 0 then
      v_can := false;
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code','critical_requirements_unassessed',
        'message','Regulatory / final releases require zero critical unassessed requirements.',
        'source','requirement'));
    end if;
  elsif p_release_type = 'client' then
    if v_req is not null and coalesce((v_req->>'critical_unsatisfied_count')::int, 0) > 0 then
      v_blockers := v_blockers || jsonb_build_array(jsonb_build_object(
        'code','client_release_has_critical_unsat',
        'message','Client release has critical unsatisfied requirements (soft warning).',
        'source','requirement'));
    end if;
  end if;
  return jsonb_build_object(
    'can_publish', v_can,
    'blocking_conditions', v_blockers,
    'approval_evidence', v_approval,
    'requirement_evidence', v_req,
    'review_evidence', jsonb_build_object('completed_review_count', v_review_count)
  );
end $function$;

-- Lock the same asset rows as review responses and new draft creation. The
-- explicit order also lets two multi-drawing delivery packages serialize safely.
create function public.lock_release_drawing_assets(p_release_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.design_assets asset
  where exists (select 1 from public.release_items item
    where item.release_id = p_release_id and item.design_asset_id = asset.id)
  order by asset.id for update of asset;
end;
$$;

create or replace function public.enforce_release_finalization_prerequisites()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.status <> 'released' then return new; end if;
  if tg_op = 'UPDATE' then
    if old.status = 'released' then return new; end if;
  end if;

  perform public.lock_release_drawing_assets(new.id);
  if not exists (select 1 from public.release_items where release_id = new.id) then
    raise exception 'Add at least one drawing to the delivery package.' using errcode = '23514';
  end if;
  if new.release_type in ('final', 'regulatory') and exists (
    select 1 from public.release_items item where item.release_id = new.id
      and not public.design_approval_version_is_latest(item.version_id)
  ) then
    raise exception 'Final delivery requires the latest published drawing revision.' using errcode = '23514';
  end if;
  if exists (
    select 1 from public.release_items item where item.release_id = new.id
      and (public.latest_sent_design_approval(item.version_id)).status is distinct from 'approved'
  ) then
    raise exception 'The latest approval request for each drawing revision must be approved.' using errcode = '23514';
  end if;
  return new;
end;
$$;

comment on function public.enforce_release_finalization_prerequisites() is
  'Requires an effective approval for every item and the latest published revisions for final or regulatory delivery.';

-- Serialize approval cancellations and expiry with the delivery evidence check.
create or replace function public.require_latest_design_approval_version()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  target_id uuid;
  check_latest boolean := true;
begin
  if tg_table_name = 'approval_requests' then
    if tg_op = 'UPDATE' then
      if old.status = new.status then return new; end if;
      check_latest := old.status = 'draft' and new.status = 'pending';
    end if;
    target_id := new.version_id;
  else
    select version_id into target_id from public.approval_requests
    where id = new.approval_request_id;
  end if;

  -- Version creation locks the same asset before allocating its sequence.
  perform 1 from public.design_assets asset
  join public.asset_versions target on target.design_asset_id = asset.id
  where target.id = target_id for update of asset;
  if check_latest and not public.design_approval_version_is_latest(target_id) then
    raise exception 'This drawing revision is no longer eligible for approval. Use the latest published revision after internal sign-off.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

-- Take the same locks before existing publish/finalize functions capture evidence.
create function public.lock_draft_release_for_finalization(p_release_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.releases release where release.id = p_release_id and release.status = 'draft'
    and public.lign_has_capability(release.project_id, release.workspace_id, 'release.finalize')
  for update of release;
  if found then perform public.lock_release_drawing_assets(p_release_id); end if;
end;
$$;

alter function public.publish_release(uuid, text) rename to publish_release_app009;
alter function public.finalize_release(uuid, text) rename to finalize_release_app009;
revoke all on function public.publish_release_app009(uuid, text), public.finalize_release_app009(uuid, text),
  public.lock_release_drawing_assets(uuid), public.lock_draft_release_for_finalization(uuid)
  from public, anon, authenticated, service_role;

create function public.publish_release(p_release_id uuid, p_release_type text default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.lock_draft_release_for_finalization(p_release_id);
  return public.publish_release_app009(p_release_id, p_release_type);
end;
$$;

create function public.finalize_release(p_release_id uuid, p_release_type text default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.lock_draft_release_for_finalization(p_release_id);
  return public.finalize_release_app009(p_release_id, p_release_type);
end;
$$;

revoke all on function public.publish_release(uuid, text), public.finalize_release(uuid, text) from public, anon, authenticated;
grant execute on function public.publish_release(uuid, text), public.finalize_release(uuid, text) to authenticated, service_role;

create or replace function public.get_project_overview(p_project_id uuid)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare
 p public.projects%rowtype; b public.project_briefs%rowtype; proposal public.project_proposals%rowtype;
 team boolean; manage boolean; brief_ready boolean; design_ready boolean; base text;
 actions jsonb := '[]'; shared jsonb; activity jsonb; lead_names text; respondent text; act boolean;
begin
 select * into p from public.projects where id=p_project_id;
 if auth.uid() is null or p.id is null or not public.lign_has_capability(p.id,p.workspace_id,'project.view') then
  raise exception 'Project access required' using errcode='42501'; end if;
 team:=public.lign_design_team(p.id); manage:=team and public.lign_manage_project_brief(p.id);
 brief_ready:=public.lign_project_has_agreed_brief(p.id); design_ready:=public.lign_project_ready_for_design(p.id);
 base:='/workspace/'||p.workspace_id||'/project/'||p.id||'/';
 select string_agg(coalesce(pr.display_name,sh.display_name,sh.email::text),', ' order by pp.id) into lead_names
 from public.project_participants pp left join public.workspace_members wm on wm.id=pp.workspace_member_id and wm.status='active'
 left join public.stakeholders sh on sh.id=pp.stakeholder_id and sh.status='active'
 left join public.profiles pr on pr.id=coalesce(wm.user_id,sh.user_id)
 where pp.project_id=p.id and pp.status='active' and pp.role='lead';
 select * into b from public.project_briefs where project_id=p.id;
 select * into proposal from public.project_proposals where project_id=p.id;
 if p.archived_at is null and p.status<>'archived' then
  -- Unpublished brief/proposal work is surfaced to the internal team only.
  -- Named respondents see only their own pending decision/edit opportunity.
  if not brief_ready or b.status in ('submitted','awaiting_agreement') then
   act:=coalesce(public.lign_brief_respondent_user(b.respondent_participant_id,p.id)=auth.uid(),false);
   if team or (act and b.status in ('draft','awaiting_agreement')) then
    select coalesce(pr.display_name,sh.display_name,sh.email::text) into respondent from public.project_participants pp
    left join public.workspace_members wm on wm.id=pp.workspace_member_id left join public.stakeholders sh on sh.id=pp.stakeholder_id
    left join public.profiles pr on pr.id=coalesce(wm.user_id,sh.user_id) where pp.id=b.respondent_participant_id;
    actions:=actions||jsonb_build_array(jsonb_build_object('id','brief-'||p.id,'kind','brief',
     'title',case b.status when 'awaiting_agreement' then 'Agree the project brief' when 'submitted' then 'Review the brief and request agreement' else 'Gather requirements and references' end,
     'to',base||'brief','responsible',case when b.status='awaiting_agreement' then coalesce(respondent,'Assigned approver') else coalesce(lead_names,'Project leadership') end,
     'canAct',case when b.status='awaiting_agreement' then act when b.status='submitted' then manage else manage or coalesce(public.lign_edit_project_brief(p.id),false) end,
     'audience',case when b.status='awaiting_agreement' then 'client' else 'team' end,'since',coalesce(b.updated_at,p.created_at),'dueAt',null));
   end if;
  end if;
  if brief_ready and (not design_ready or proposal.status in ('submitted','awaiting_acceptance')) then
   act:=coalesce(proposal.status='awaiting_acceptance' and public.lign_can_read_proposal_revision(proposal.current_revision_id)
     and public.lign_brief_respondent_user(proposal.respondent_id,p.id)=auth.uid()
     and exists(select 1 from public.proposal_revisions r where r.id=proposal.current_revision_id and r.reviewed_by<>auth.uid()),false);
   if team or act then
    select coalesce(pr.display_name,sh.display_name,sh.email::text) into respondent from public.project_participants pp
    left join public.workspace_members wm on wm.id=pp.workspace_member_id left join public.stakeholders sh on sh.id=pp.stakeholder_id
    left join public.profiles pr on pr.id=coalesce(wm.user_id,sh.user_id) where pp.id=proposal.respondent_id;
    actions:=actions||jsonb_build_array(jsonb_build_object('id','proposal-'||p.id,'kind','proposal',
     'title',case proposal.status when 'awaiting_acceptance' then 'Accept the design proposal' when 'submitted' then 'Review the proposal before sending to client' else 'Prepare the design proposal' end,
     'to',base||'proposal','responsible',case proposal.status when 'awaiting_acceptance' then coalesce(respondent,'Assigned approver') when 'submitted' then 'A different project or studio leader' else coalesce(lead_names,'Project team') end,
     'canAct',case proposal.status when 'awaiting_acceptance' then act when 'submitted' then manage and proposal.created_by<>auth.uid() else public.lign_prepare_proposal(p.id) end,
     'audience',case when proposal.status='awaiting_acceptance' then 'client' else 'team' end,'since',coalesce(proposal.updated_at,b.updated_at,p.created_at),'dueAt',null));
   end if;
  end if;
  if team and design_ready then
   select actions||coalesce(jsonb_agg(jsonb_build_object('id','version-'||v.id,'kind','internal_signoff',
    'title',case when ds.stage='submitted' then 'Review consultant submission' else case r.stage when 'submitted' then 'Internal sign-off' when 'approved' then 'Publish approved design' else 'Address internal feedback' end end||' · '||a.name||' · v'||v.sequence,
    'to',case when ds.id is not null then base||'deliverable/'||ds.id else base||'asset/'||a.id||'/v/'||v.id end,'responsible',case r.stage when 'submitted' then 'A different project or studio leader' when 'approved' then coalesce(lead_names,'Project leadership') else coalesce(pr.display_name,'Version author') end,
    'canAct',case r.stage when 'submitted' then manage and r.author_id is distinct from auth.uid() and not exists(select 1 from public.version_files vf join public.files f on f.id=vf.file_id where vf.asset_version_id=v.id and f.uploaded_by_profile_id=auth.uid()) when 'approved' then manage or public.lign_has_capability(p.id,p.workspace_id,'version.publish') else (case when ds.id is not null then ds.author_id=auth.uid() and public.lign_can_submit_deliverables(p.id) else r.author_id=auth.uid() or manage end) and public.lign_has_capability(p.id,p.workspace_id,'version.upload') end,
    'audience','team','since',coalesce(case when r.stage='submitted' then r.submitted_at else r.reviewed_at end,v.created_at),'dueAt',null) order by r.submitted_at nulls last),'[]'::jsonb) into actions
   from public.design_version_reviews r join public.asset_versions v on v.id=r.version_id join public.design_assets a on a.id=v.design_asset_id
   left join public.profiles pr on pr.id=r.author_id
   left join public.deliverable_submissions ds on ds.asset_version_id=v.id and ds.stage<>'accepted'
   where v.project_id=p.id and v.status='draft' and a.archived_at is null and (ds.id is null or ds.stage in ('submitted','changes_requested')) and r.stage in ('submitted','approved','changes_requested');
  end if;
  if not team and public.lign_can_submit_deliverables(p.id) then
   select actions||coalesce(jsonb_agg(jsonb_build_object('id','submission-'||s.id,'kind','submission',
    'title',case s.stage when 'submitted' then 'Submission awaiting internal sign-off' when 'changes_requested' then 'Address submission feedback' else 'Prepare your submission' end||' · '||s.title,
    'to',base||'deliverable/'||s.id,'responsible',case when s.stage='submitted' then 'Project leadership' else 'You' end,
    'canAct',s.stage<>'submitted','audience','team','since',s.updated_at,'dueAt',null)),'[]'::jsonb) into actions
   from public.deliverable_submissions s where s.project_id=p.id and s.author_id=auth.uid() and s.stage in ('draft','changes_requested','submitted') and public.lign_can_read_design_version(s.asset_version_id);
  end if;
  -- Pending formal requests include only rosters visible under APP 036.
  select actions||coalesce(jsonb_agg(jsonb_build_object('id','review-'||r.id,'kind','review','title','Design review · '||r.title,
   'to',base||'review/'||r.id,'responsible',case when not team then 'Assigned reviewers' else coalesce((select string_agg(coalesce(pr.display_name,sh.display_name,sh.email::text),', ' order by rp.id)
     from public.review_participants rp left join public.workspace_members wm on wm.id=rp.workspace_member_id left join public.stakeholders sh on sh.id=rp.stakeholder_id left join public.profiles pr on pr.id=coalesce(wm.user_id,sh.user_id)
     where rp.review_id=r.id and rp.removed_at is null and rp.responded_at is null),'Assigned reviewers') end,
   'canAct',public.lign_has_capability(p.id,p.workspace_id,'review.participate') and exists(select 1 from public.review_participants rp left join public.workspace_members wm on wm.id=rp.workspace_member_id and wm.status='active' left join public.stakeholders sh on sh.id=rp.stakeholder_id and sh.status='active' where rp.review_id=r.id and rp.removed_at is null and rp.responded_at is null and coalesce(wm.user_id,sh.user_id)=auth.uid()),
   'audience','reviewers','since',r.created_at,'dueAt',r.due_at) order by r.created_at),'[]'::jsonb) into actions
  from public.vp_read_reviews r where r.project_id=p.id and r.status in ('open','in_progress','waiting');
  select actions||coalesce(jsonb_agg(jsonb_build_object('id','approval-'||r.id,'kind','approval','title','Design approval · '||coalesce(r.title,'Approval request'),
   'to',base||'approval/'||r.id,'responsible',case when not team then 'Assigned approvers' else coalesce((select string_agg(coalesce(pr.display_name,sh.display_name,sh.email::text),', ' order by rp.id)
     from public.approval_request_approvers rp left join public.workspace_members wm on wm.id=rp.workspace_member_id left join public.stakeholders sh on sh.id=rp.stakeholder_id left join public.profiles pr on pr.id=coalesce(wm.user_id,sh.user_id)
     where rp.approval_request_id=r.id and rp.removed_at is null and not exists(select 1 from public.approval_responses ar where ar.approver_slot_id=rp.id)),'Assigned approvers') end,
   'canAct',public.lign_has_capability(p.id,p.workspace_id,'approval.respond') and exists(select 1 from public.approval_request_approvers rp left join public.workspace_members wm on wm.id=rp.workspace_member_id and wm.status='active' left join public.stakeholders sh on sh.id=rp.stakeholder_id and sh.status='active' where rp.approval_request_id=r.id and rp.removed_at is null and coalesce(wm.user_id,sh.user_id)=auth.uid() and not exists(select 1 from public.approval_responses ar where ar.approver_slot_id=rp.id) and (r.policy<>'sequential' or not exists(select 1 from public.approval_request_approvers prior left join public.approval_responses answer on answer.approver_slot_id=prior.id where prior.approval_request_id=r.id and prior.removed_at is null and prior.sort_order<rp.sort_order and (answer.decision is null or answer.decision<>'approved')))),
   'audience','client','since',coalesce(r.sent_at,r.created_at),'dueAt',r.due_at) order by r.created_at),'[]'::jsonb) into actions
  from public.vp_read_approval_requests r
  where r.project_id=p.id and r.status in ('pending','in_progress')
    and public.design_approval_version_is_latest(r.version_id);
 end if;
 -- An external recipient sees their own shared revisions, never the team's working list or other recipients.
 select coalesce(jsonb_agg(x.item order by x.at desc),'[]'::jsonb) into shared from (
  select max(s.shared_at) at,jsonb_build_object('id',v.id,'name',a.name,'revision',v.sequence,'to',base||'asset/'||a.id||'/v/'||v.id,
   'decisionStatus',(select ar.status from public.vp_read_approval_requests ar where ar.version_id=v.id order by ar.created_at desc limit 1),'at',max(s.shared_at),'recipients',case when manage then string_agg(distinct coalesce(pr.display_name,sh.display_name,sh.email::text),', ') else null end) item
  from public.design_version_shares s join public.asset_versions v on v.id=s.version_id join public.design_assets a on a.id=v.design_asset_id
  join public.project_participants pp on pp.id=s.participant_id and pp.status='active'
  left join public.workspace_members wm on wm.id=pp.workspace_member_id and wm.status='active' left join public.stakeholders sh on sh.id=pp.stakeholder_id and sh.status in ('active','invited')
  left join public.profiles pr on pr.id=coalesce(wm.user_id,sh.user_id)
  where v.project_id=p.id and s.revoked_at is null and public.lign_can_read_design_version(v.id)
   and (team or public.lign_design_participant_user(pp.id,p.id)=auth.uid())
  group by v.id,a.id order by max(s.shared_at) desc limit 6
 )x;
 select coalesce(jsonb_agg(x.item order by x.at desc),'[]'::jsonb) into activity from (
  select e.occurred_at at,jsonb_build_object('id',e.id,'eventType',e.event_type,'subject',e.subject_label,'actor',coalesce(pr.display_name,'System'),'at',e.occurred_at) item
  from public.vp_read_activity_events e left join public.profiles pr on pr.id=e.actor_profile_id where e.project_id=p.id
   and e.event_type !~ '(attached|presence|participant_access|participant_removed)'
  order by e.occurred_at desc limit 5
 )x;
 return jsonb_build_object('projectId',p.id,'workspaceId',p.workspace_id,'internal',team,'lead',coalesce(lead_names,'Not assigned'),
  'phase',case when design_ready then 'Detailed design' when brief_ready then 'Design proposal' else 'Requirements & references' end,
  'briefReady',brief_ready,'designReady',design_ready,'actions',actions,'shared',shared,'activity',activity,
  'accepted',jsonb_build_object('brief',brief_ready,'proposal',design_ready,
   'briefRevision',(select jsonb_build_object('id',r.id,'number',r.number) from public.project_brief_revisions r join public.project_brief_decisions d on d.revision_id=r.id where r.project_id=p.id and d.decision='agreed' order by r.number desc limit 1),
   'proposalRevision',(select jsonb_build_object('id',r.id,'number',r.number) from public.vp_read_proposal_revisions r join public.vp_read_proposal_decisions d on d.revision_id=r.id where r.project_id=p.id and d.decision='accepted' order by r.number desc limit 1)));
end; $$;

notify pgrst, 'reload schema';
