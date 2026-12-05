create function public.send_design_signoff_package(p_project_id uuid,p_title text,p_deliverable_ids uuid[],p_approver_id uuid,p_expected jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  project public.projects;
  approver public.project_participants;
  approver_user uuid;
  package uuid;
  request_id uuid;
  ids uuid[];
  snapshot jsonb;
  drawing record;
begin
  select * into project from public.projects where id = p_project_id and archived_at is null and status <> 'archived' for no key update;
  if project.id is null or not public.lign_manage_project_brief(project.id)
    or not public.lign_has_capability(project.id,project.workspace_id,'approval.request')
  then raise exception 'Project leadership with approval access is required.' using errcode = '42501'; end if;
  ids := array(select distinct id from unnest(p_deliverable_ids) id order by id);
  if length(trim(coalesce(p_title,''))) not between 1 and 200 or cardinality(ids) not between 1 and 30 then
    raise exception 'Name the package and select up to 30 deliverables.' using errcode = '22023';
  end if;
  select * into approver from public.project_participants where id = p_approver_id and project_id = project.id;
  approver_user := public.lign_brief_respondent_user(approver.id,project.id);
  if approver_user is null or approver_user = auth.uid() then
    raise exception 'Choose an independent client approver with active project access.' using errcode = '23514';
  end if;
  if (select count(*) from public.planned_design_deliverables d where d.project_id = project.id
       and d.id = any(ids) and d.removed_at is null and d.scope->>'signoff' = 'client' and d.progress <> 'blocked') <> cardinality(ids)
  then raise exception 'Choose agreed, unblocked deliverables requiring client sign-off.' using errcode = '23514'; end if;

  perform 1 from public.design_assets a where exists (
    select 1 from public.planned_deliverable_designs l where l.project_id = project.id
      and l.deliverable_id = any(ids) and l.design_asset_id = a.id
  ) order by a.id for update of a;

  if exists (
    select 1 from unnest(ids) selected(id)
    where not exists (select 1 from public.planned_design_versions(project.id,selected.id))
      or exists (
        select 1 from public.planned_design_versions(project.id,selected.id) v
        where not public.design_approval_version_is_latest(v.version_id)
          or not public.lign_version_internally_approved(v.version_id)
      )
  ) then raise exception 'Every included design needs its latest revision published and internally reviewed.' using errcode = '23514'; end if;

  if p_expected is distinct from (
    select jsonb_object_agg(d.id::text,jsonb_build_object(
      'editVersion',d.edit_version,
      'versions',(select jsonb_object_agg(v.asset_id::text,v.version_id) from public.planned_design_versions(project.id,d.id) v)
    )) from public.planned_design_deliverables d where d.project_id = project.id and d.id = any(ids)
  ) then raise exception 'The package scope or drawing versions changed. Review the latest list before sending.' using errcode = 'PT409'; end if;

  select jsonb_agg(jsonb_build_object('id',d.id,'scope',d.scope,
    'links',(select jsonb_agg(jsonb_build_object('assetId',v.asset_id,'versionId',v.version_id,'linkedAt',v.linked_at) order by v.asset_id)
      from public.planned_design_versions(project.id,d.id) v),
    'drawings',(select jsonb_agg(jsonb_build_object('assetId',v.asset_id,'versionId',v.version_id,'name',v.name,'sequence',v.sequence) order by v.name,v.asset_id)
      from public.planned_design_versions(project.id,d.id) v)) order by d.scope->>'title',d.id)
    into snapshot from public.planned_design_deliverables d where d.project_id = project.id and d.id = any(ids);
  if (select count(distinct encoded->>'versionId') from jsonb_array_elements(snapshot) item
    cross join lateral jsonb_array_elements(item->'links') encoded) > 100 then
    raise exception 'A sign-off package may contain up to 100 drawing revisions.' using errcode = '23514';
  end if;
  insert into public.design_signoff_packages(project_id,workspace_id,title,approver_id,approver_user_id,sent_by,snapshot)
    values(project.id,project.workspace_id,trim(p_title),approver.id,approver_user,auth.uid(),snapshot) returning id into package;

  for drawing in
    select distinct (encoded->>'assetId')::uuid asset_id, (encoded->>'versionId')::uuid version_id
    from jsonb_array_elements(snapshot) item cross join lateral jsonb_array_elements(item->'links') encoded
    order by asset_id
  loop
    request_id := public.create_approval_draft(p_project_id => project.id,p_design_asset_id => drawing.asset_id,
      p_version_id => drawing.version_id,p_policy => 'single',
      p_approver_wm_ids => array_remove(array[approver.workspace_member_id],null),
      p_approver_sh_ids => array_remove(array[approver.stakeholder_id],null),p_title => trim(p_title),
      p_description => 'Decision requested as part of a design sign-off package.');
    insert into public.design_signoff_package_requests(approval_id,package_id,workspace_id) values(request_id,package,project.workspace_id);
    perform public.send_approval_request(request_id);
  end loop;
  perform public.planning_event(project.id,'deliverable.package_sent',package);
  return package;
end;
$$;

create function public.guard_design_package_approval()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  request_id uuid;
  package uuid;
  action text;
begin
  if tg_table_name = 'approval_request_approvers' then
    if tg_op = 'INSERT' then request_id := new.approval_request_id;
    else request_id := old.approval_request_id; end if;
    if exists (select 1 from public.design_signoff_package_requests where approval_id = request_id) then
      raise exception 'Withdraw and resend the package to change its approver.' using errcode = '23514';
    end if;
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_table_name = 'approval_responses' then
    request_id := new.approval_request_id;
    action := new.decision;
  else
    if new.status = old.status or new.status not in ('cancelled','expired','superseded') then return new; end if;
    request_id := new.id;
    action := new.status;
  end if;
  select package_id into package from public.design_signoff_package_requests where approval_id = request_id;
  if package is not null and not exists (
    select 1 from public.design_signoff_package_decisions d
    where d.package_id = package and d.actor_id = auth.uid() and d.decision = action
  ) then raise exception 'Record the decision from the design sign-off package.' using errcode = '23514'; end if;
  return new;
end;
$$;
create trigger aa_design_package_roster before insert or update or delete on public.approval_request_approvers
for each row execute function public.guard_design_package_approval();
create trigger aa_design_package_response before insert on public.approval_responses
for each row execute function public.guard_design_package_approval();
create trigger aa_design_package_request_status before update of status on public.approval_requests
for each row execute function public.guard_design_package_approval();

create function public.decide_design_signoff_package(p_package_id uuid,p_decision text,p_note text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  package public.design_signoff_packages;
  request_row record;
  pid uuid;
  slot_id uuid;
begin
  select p.project_id into pid from public.design_signoff_packages p where p.id = p_package_id;
  perform 1 from public.projects where id = pid and archived_at is null and status <> 'archived' for no key update;
  if not found then raise exception 'Active project access required.' using errcode = '42501'; end if;
  select * into package from public.design_signoff_packages where id = p_package_id for update;
  if auth.uid() is null or (p_decision = 'cancelled' and (not public.lign_design_team(package.project_id)
        or not public.lign_has_capability(package.project_id,package.workspace_id,'approval.cancel')))
    or (p_decision is distinct from 'cancelled' and (package.approver_user_id is distinct from auth.uid()
        or public.lign_brief_respondent_user(package.approver_id,package.project_id) is distinct from auth.uid()))
  then raise exception 'This package is assigned to another participant.' using errcode = '42501'; end if;
  if coalesce(p_decision,'') not in ('approved','rejected','cancelled') or length(trim(coalesce(p_note,''))) not between 3 and 2000
    then raise exception 'Choose a decision and add a note of 3–2,000 characters.' using errcode = '22023'; end if;
  if exists (select 1 from public.design_signoff_package_decisions where package_id = package.id) then
    raise exception 'A decision is already recorded for this package.' using errcode = 'PT409';
  end if;
  -- Request rows precede asset locks, matching the single-drawing response path.
  perform 1 from public.approval_requests r
    join public.design_signoff_package_requests l on l.approval_id = r.id
    where l.package_id = package.id order by r.id for update of r;
  perform 1 from public.design_assets a where exists (
    select 1 from public.design_signoff_package_requests l join public.approval_requests r on r.id = l.approval_id
    where l.package_id = package.id and r.design_asset_id = a.id
  ) order by a.id for update of a;
  if p_decision <> 'cancelled' and not public.design_signoff_package_is_current(package.id) then
    raise exception 'This package is outdated. Ask the project team for a new package.' using errcode = 'PT409';
  end if;
  insert into public.design_signoff_package_decisions(package_id,actor_id,decision,note)
    values(package.id,auth.uid(),p_decision,trim(p_note));
  for request_row in select r.* from public.approval_requests r
    join public.design_signoff_package_requests l on l.approval_id = r.id where l.package_id = package.id order by r.id
  loop
    if p_decision = 'cancelled' then
      if request_row.status in ('pending','in_progress') then
        perform public.cancel_approval(request_row.id,p_note,p_note);
      end if;
    else
      select slot.id into strict slot_id from public.approval_request_approvers slot
      where slot.approval_request_id = request_row.id and slot.removed_at is null;
      perform public.respond_to_approval(slot_id,p_decision,trim(p_note),false);
    end if;
  end loop;
  perform public.planning_event(package.project_id,'deliverable.package_'||p_decision,package.id);
end;
$$;

create function public.get_design_signoff_package_for_request(p_approval_id uuid)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select l.package_id from public.design_signoff_package_requests l
  join public.design_signoff_packages p on p.id = l.package_id
  where l.approval_id = p_approval_id and public.lign_can_read_design_approval(p_approval_id)
    and (public.lign_design_team(p.project_id) or p.approver_user_id = auth.uid());
$$;

revoke all on function public.send_design_signoff_package(uuid,text,uuid[],uuid,jsonb), public.guard_design_package_approval(),
  public.decide_design_signoff_package(uuid,text,text), public.get_design_signoff_package_for_request(uuid)
  from public, anon, authenticated;
grant execute on function public.send_design_signoff_package(uuid,text,uuid[],uuid,jsonb),
  public.decide_design_signoff_package(uuid,text,text), public.get_design_signoff_package_for_request(uuid) to authenticated;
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
    and public.design_approval_version_is_latest(r.version_id)
    and not exists (select 1 from public.design_signoff_package_requests link where link.approval_id = r.id);

  select actions || coalesce(jsonb_agg(jsonb_build_object(
    'id','design-package-'||pkg.id,'kind','approval','title','Design approval · '||pkg.title,
    'to',base||'design-plan?package='||pkg.id,
    'responsible',coalesce(profile.display_name,'Client approver'),
    'canAct',pkg.approver_user_id = auth.uid(),
    'audience','client','since',pkg.sent_at,'dueAt',null
  ) order by pkg.sent_at),'[]'::jsonb) into actions
  from public.design_signoff_packages pkg
  join public.profiles profile on profile.id = pkg.approver_user_id
  where pkg.project_id = p.id and (team or pkg.approver_user_id = auth.uid())
    and not exists (select 1 from public.design_signoff_package_decisions decision where decision.package_id = pkg.id)
    and public.design_signoff_package_is_current(pkg.id);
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

notify pgrst,'reload schema';
