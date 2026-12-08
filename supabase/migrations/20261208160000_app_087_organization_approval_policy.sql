-- Preserve the default independent review and explicit client sharing safeguards.
create function public.studio_approval_policy(p_project uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(o.settings->'approval_preferences','{}'::jsonb)
  from public.projects p join public.workspaces w on w.id = p.workspace_id
  join public.organizations o on o.id = w.organization_id where p.id = p_project;
$$;

create function public.lign_can_send_studio_designs(p_project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.lign_manage_project_brief(p_project) or (
    coalesce(public.studio_approval_policy(p_project)->>'clientSenders' = 'contributors', false)
    and public.lign_project_role(p_project) = 'contributor'
    and public.lign_design_team(p_project)
  );
$$;
revoke all on function public.studio_approval_policy(uuid), public.lign_can_send_studio_designs(uuid) from public, anon, authenticated;

alter table public.asset_versions add column studio_review_waived boolean not null default false;

create or replace function public.lign_version_internally_approved(p_version_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.design_version_reviews r where r.version_id = p_version_id
    and r.stage = 'approved' and r.reviewed_by is not null and r.author_id is not null and r.reviewed_by <> r.author_id)
    or exists(select 1 from public.asset_versions v where v.id = p_version_id and (
      v.studio_review_waived or (v.status = 'draft' and public.studio_approval_policy(v.project_id)->>'internalReview' = 'false')
    ));
$$;

create function public.record_studio_review_waiver()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then new.studio_review_waived := false;
  else
    new.studio_review_waived := old.studio_review_waived or (
      old.status = 'draft' and new.status = 'published'
      and coalesce(public.studio_approval_policy(old.project_id)->>'internalReview' = 'false', false)
    );
  end if;
  return new;
end;
$$;
revoke all on function public.record_studio_review_waiver() from public, anon, authenticated;
create trigger studio_review_waiver before insert or update on public.asset_versions
for each row execute function public.record_studio_review_waiver();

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

  if v_role = 'contributor' and p_capability_key = 'approval.send'
    and public.lign_can_send_studio_designs(p_project_id) then return true; end if;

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

create or replace function public.share_design_version(p_version_id uuid,p_participant_ids uuid[])
returns void language plpgsql security definer set search_path=''
as $$ declare v public.asset_versions%rowtype;x uuid;begin
 select * into v from public.asset_versions where id=p_version_id for update;
 if v.id is null or not public.lign_design_team(v.project_id) or not public.lign_can_send_studio_designs(v.project_id) then raise exception 'Studio approval policy restricts who can share designs' using errcode='42501';end if;
 if p_participant_ids is null or cardinality(p_participant_ids) not between 1 and 100 then raise exception 'Select 1–100 active recipients' using errcode='22023';end if;
 foreach x in array p_participant_ids loop perform public.grant_design_version_share(v.id,x);end loop;end; $$;

create or replace function public.get_design_version_access(p_version_id uuid)
returns jsonb language plpgsql stable security definer set search_path=''
as $$ declare v public.asset_versions%rowtype;r public.design_version_reviews%rowtype;team boolean;begin
 select * into v from public.asset_versions where id=p_version_id;
 if v.id is null or not public.lign_can_read_design_version(v.id) then raise exception 'Shared version access required' using errcode='42501';end if;
 team:=public.lign_design_team(v.project_id);select * into r from public.design_version_reviews where version_id=v.id;
 return jsonb_build_object('internal',team,'stage',coalesce(r.stage,'draft'),'version',coalesce(r.edit_version,0),'authorId',coalesce(r.author_id,v.author_profile_id),'canReview',team and public.lign_manage_project_brief(v.project_id) and coalesce(r.author_id,v.author_profile_id) is distinct from auth.uid() and not exists(select 1 from public.version_files vf join public.files f on f.id=vf.file_id where vf.asset_version_id=v.id and f.uploaded_by_profile_id=auth.uid()),
 'canPublish',team and public.lign_version_internally_approved(v.id) and (public.lign_manage_project_brief(v.project_id) or public.lign_has_capability(v.project_id,v.workspace_id,'version.publish')),'canRevoke',team and public.lign_manage_project_brief(v.project_id),'canShare',team and public.lign_can_send_studio_designs(v.project_id) and v.status<>'draft' and public.lign_version_internally_approved(v.id),'note',case when team then coalesce(r.note,'') else '' end,
 'recipients',case when team and public.lign_can_send_studio_designs(v.project_id) then (select coalesce(jsonb_agg(jsonb_build_object('id',pp.id,'name',coalesce(p.display_name,sh.display_name,sh.email::text),'role',pp.role,'shared',exists(select 1 from public.design_version_shares x where x.version_id=v.id and x.participant_id=pp.id and x.revoked_at is null)) order by pp.id),'[]'::jsonb) from public.project_participants pp left join public.workspace_members wm on wm.id=pp.workspace_member_id and wm.status='active' left join public.stakeholders sh on sh.id=pp.stakeholder_id and sh.status in ('active','invited') left join public.profiles p on p.id=coalesce(wm.user_id,sh.user_id) where pp.project_id=v.project_id and pp.status='active' and (wm.id is not null or sh.id is not null)) else '[]'::jsonb end,
 'history',case when team then (select coalesce(jsonb_agg(to_jsonb(e) order by e.created_at desc),'[]'::jsonb) from (select e.action,e.note,e.created_at,p.display_name as name from public.design_version_review_events e join public.profiles p on p.id=e.actor_id where e.version_id=v.id order by e.created_at desc limit 30)e) else '[]'::jsonb end);end; $$;

create or replace function public.send_design_signoff_package(p_project_id uuid,p_title text,p_deliverable_ids uuid[],p_approver_id uuid,p_expected jsonb)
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
  if project.id is null or not public.lign_can_send_studio_designs(project.id)
    or not public.lign_has_capability(project.id,project.workspace_id,'approval.send')
  then raise exception 'Studio approval policy restricts who can send this package.' using errcode = '42501'; end if;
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

create or replace function public.submit_partial_brief_review(p_project_id uuid,p_revision_id uuid,p_expected_version bigint,p_note text)
returns void language plpgsql security definer set search_path='' as $$
#variable_conflict use_column
declare b public.project_briefs%rowtype;v record;begin
 if public.studio_approval_policy(p_project_id)->>'partialBrief' = 'false' then
   raise exception 'Partial brief approval is disabled for this studio.' using errcode = '23514';
 end if;
 perform 1 from public.projects where id=p_project_id for no key update;select * into b from public.project_briefs where project_id=p_project_id for update;
 if b.id is null or not public.lign_has_capability(p_project_id,b.workspace_id,'project.view') or public.brief_current_approver(p_project_id,p_revision_id) is null then raise exception 'Assigned client access required' using errcode='42501';end if;
 if b.edit_version is distinct from p_expected_version or b.current_revision_id is distinct from p_revision_id then raise exception 'The brief changed. Reload before sending feedback.' using errcode='PT409';end if;
 if not exists(select 1 from public.brief_item_decisions d where d.revision_id=p_revision_id and d.decision='agreed' and d.sequence=(select max(x.sequence) from public.brief_item_decisions x where x.revision_id=d.revision_id and x.item_id=d.item_id)) then raise exception 'Agree at least one item for a partial review' using errcode='23514';end if;
 if not exists(select 1 from jsonb_array_elements((select document from public.project_brief_revisions where id=p_revision_id)->'items') x where x->>'kind' in ('mandatory','preference') and not public.brief_item_is_accepted(p_project_id,p_revision_id,x->>'id')) then raise exception 'All items are agreed; finalize this revision or record the item changes required' using errcode='23514';end if;
 if p_note is null or length(trim(p_note)) not between 1 and 5000 then raise exception 'Describe what remains to be reworked or reviewed' using errcode='22023';end if;
 perform public.respond_project_brief(p_project_id,p_revision_id,'changes_requested',trim(p_note));
 for v in select distinct on(item_id) * from public.brief_item_decisions where revision_id=p_revision_id order by item_id,sequence desc loop
 if v.decision='changes_requested' then perform public.add_brief_feedback_item(p_project_id,p_revision_id,v.note,'item',v.item_id);end if;end loop;
end; $$;

create or replace function public.brief_partial_proposal_scope(p_project_id uuid,p_revision_id uuid,p_document jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
#variable_conflict use_column
declare b public.project_briefs%rowtype;r public.project_brief_revisions%rowtype;ids jsonb;begin
 select * into r from public.project_brief_revisions where id=p_revision_id and project_id=p_project_id;
 if r.id is null then raise exception 'Choose a valid agreed or accepted partial brief baseline' using errcode='23514';end if;
 if exists(select 1 from public.project_brief_decisions where revision_id=r.id and decision='agreed') then return null;end if;
 if public.studio_approval_policy(p_project_id)->>'partialBrief' = 'false' then
   raise exception 'A fully agreed brief is required by this studio.' using errcode = '23514';
 end if;
 select * into b from public.project_briefs where project_id=p_project_id;
 if b.current_revision_id is distinct from r.id or jsonb_array_length(p_document->'requirementIds')=0 then raise exception 'Select activated accepted requirements from the current partial brief' using errcode='23514';end if;
 if exists(select 1 from jsonb_array_elements_text(p_document->'requirementIds') q where not exists(select 1 from public.brief_item_activation_evidence e join public.requirements req on req.id=e.requirement_id where e.project_id=p_project_id and e.revision_id=r.id and e.requirement_id=q::uuid and req.status='active' and public.brief_item_is_eligible(p_project_id,r.id,e.item_id))) then raise exception 'Partial proposals can only include activated accepted requirements with accepted dependencies' using errcode='23514';end if;
 if exists(select 1 from jsonb_array_elements_text(p_document->'referenceIds') q where not exists(select 1 from jsonb_array_elements(coalesce(r.document->'referenceSelection','[]')) ref where ref->>'id'=q)) then raise exception 'Use references included in this accepted brief context' using errcode='23514';end if;
 select jsonb_agg(distinct i->>'id') into ids from public.brief_item_activation_evidence e cross join lateral jsonb_array_elements(public.brief_item_closure(r.document,e.item_id)) i where e.revision_id=r.id and e.requirement_id in(select q::uuid from jsonb_array_elements_text(p_document->'requirementIds') q);
 return jsonb_build_object('enabled',true,'itemIds',ids,'requirementIds',p_document->'requirementIds','excludedCount',(select count(*) from jsonb_array_elements(r.document->'items') i where i->>'kind' in ('mandatory','preference') and not(ids ? (i->>'id'))),'decisions',(select jsonb_agg(to_jsonb(d) order by d.item_id) from public.brief_item_decisions d where d.revision_id=r.id and ids ? d.item_id and d.sequence=(select max(x.sequence) from public.brief_item_decisions x where x.revision_id=d.revision_id and x.item_id=d.item_id)));
end; $$;

create or replace function public.lign_project_has_partial_brief(p_project_id uuid)
returns boolean language sql stable security definer set search_path='' as $$ select coalesce(public.studio_approval_policy(p_project_id)->>'partialBrief' <> 'false', true) and exists(select 1 from public.project_briefs b cross join lateral jsonb_array_elements(b.document->'items') i where b.project_id=p_project_id and public.brief_item_is_eligible(p_project_id,b.current_revision_id,i->>'id')); $$;

-- Reuse the original recipient-scoped notification and deep link once per decision.
create function public.enqueue_studio_approval_reminders()
returns void language sql security definer set search_path = '' as $$
  insert into public.notifications (
    workspace_id, project_id, recipient_profile_id, source_event_id, event_type,
    notification_type, category, subject_kind, subject_id, subject_label, actor_profile_id, payload
  )
  select distinct on (a.id, n.recipient_profile_id)
    n.workspace_id, n.project_id, n.recipient_profile_id, n.source_event_id, n.event_type,
    'approval.reminder', 'assigned_to_me', n.subject_kind, n.subject_id, n.subject_label, n.actor_profile_id, n.payload
  from public.approval_requests a
  join public.notifications n on n.subject_id = a.id and n.subject_kind = 'approval_request'
    and n.event_type in ('approval.sent','approval.requested') and n.notification_type <> 'approval.reminder'
  join public.projects p on p.id = a.project_id and p.archived_at is null and p.status not in ('archived','closed')
  join public.workspaces w on w.id = a.workspace_id and w.status = 'active'
  join public.organizations o on o.id = w.organization_id and o.status = 'active'
  where a.status in ('pending','in_progress') and (a.expires_at is null or a.expires_at > now())
    and o.settings->'approval_preferences'->>'reminderDays' in ('3','7')
    and a.sent_at <= now() - make_interval(days => (o.settings->'approval_preferences'->>'reminderDays')::int)
    and exists (
      select 1 from public.approval_request_approvers slot
      left join public.workspace_members wm on wm.id = slot.workspace_member_id and wm.status = 'active'
      left join public.stakeholders sh on sh.id = slot.stakeholder_id and sh.status = 'active'
      where slot.approval_request_id = a.id and slot.removed_at is null
        and coalesce(wm.user_id,sh.user_id) = n.recipient_profile_id
    )
    and not exists (select 1 from public.approval_responses r
      where r.approval_request_id = a.id and r.responder_profile_id = n.recipient_profile_id)
    and not exists (select 1 from public.notifications reminder
      where reminder.subject_kind = 'approval_request' and reminder.subject_id = a.id
      and reminder.recipient_profile_id = n.recipient_profile_id and reminder.notification_type = 'approval.reminder')
  order by a.id, n.recipient_profile_id, n.created_at
  on conflict do nothing;
$$;
revoke all on function public.enqueue_studio_approval_reminders() from public, anon, authenticated;
do $$
begin
  if exists(select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('lign-approval-reminders', '17 * * * *', 'select public.enqueue_studio_approval_reminders()');
  end if;
end;
$$;

create or replace function public.get_project_design_plan(p_project_id uuid)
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
    'canSend',team and public.lign_can_send_studio_designs(p_project_id) and public.lign_has_capability(p_project_id,workspace,'approval.send'),
    'canCancel',team and public.lign_has_capability(p_project_id,workspace,'approval.cancel'),
    'rows',rows,'packages',packages,'people',case when team then (
      select coalesce(jsonb_agg(jsonb_build_object('id',pp.id,'name',pr.display_name,'role',pp.role) order by pr.display_name, pp.id),'[]')
      from public.project_participants pp join public.profiles pr on pr.id = public.lign_design_participant_user(pp.id,p_project_id)
      where pp.project_id = p_project_id and pp.role in ('lead','contributor','approver')
    ) else '[]'::jsonb end
  );
end;
$$;

create or replace function public.decide_brief_item(p_project_id uuid,p_revision_id uuid,p_item_id text,p_expected_sequence integer,p_fingerprint text,p_decision text,p_note text default '',p_confirm_context boolean default false)
returns void language plpgsql security definer set search_path='' as $$
#variable_conflict use_column
declare b public.project_briefs%rowtype;r public.project_brief_revisions%rowtype;v_seq integer;v_person uuid;v_aggregate integer;begin
 perform 1 from public.projects where id=p_project_id for no key update;
 select * into b from public.project_briefs where project_id=p_project_id for update;
 select * into r from public.project_brief_revisions where id=p_revision_id and project_id=p_project_id;
 v_person:=public.brief_current_approver(p_project_id,p_revision_id);
 if v_person is null then raise exception 'Only an independent selected approver can decide these items' using errcode='42501';end if;
 if b.status<>'awaiting_agreement' or b.current_revision_id is distinct from p_revision_id then raise exception 'This request is no longer current' using errcode='PT409';end if;
 if not exists(select 1 from public.projects where id=p_project_id and archived_at is null and status<>'archived') then raise exception 'Archived projects cannot receive decisions' using errcode='23514';end if;
 if p_decision is null or p_decision not in ('agreed','changes_requested') or p_note is null or length(p_note)>5000 or (p_decision='changes_requested' and length(trim(p_note))=0) or (p_decision='agreed' and not coalesce(p_confirm_context,false)) then raise exception 'Confirm the shared context when agreeing, or describe the changes requested' using errcode='22023';end if;
 if not exists(select 1 from jsonb_array_elements(r.document->'items') i where i->>'id'=p_item_id and i->>'kind' in ('mandatory','preference')) then raise exception 'Choose a requirement or preference from this revision' using errcode='23503';end if;
 select greatest(coalesce((select max(sequence) from public.brief_item_decisions where revision_id=p_revision_id and item_id=p_item_id),0),coalesce(max(sequence),0)) into v_seq from public.brief_item_approver_votes where revision_id=p_revision_id and item_id=p_item_id;
 if v_seq is distinct from p_expected_sequence or public.brief_item_fingerprint(r.document,r.attachments,p_item_id) is distinct from p_fingerprint then raise exception 'This item decision changed. Reload before deciding.' using errcode='PT409';end if;
 if public.studio_approval_policy(p_project_id)->>'partialBrief' = 'false' then
   raise exception 'Partial brief approval is disabled for this studio.' using errcode = '23514';
 end if;
 insert into public.brief_item_approver_votes(revision_id,project_id,participant_id,item_id,sequence,actor_id,decision,fingerprint,note) values(p_revision_id,p_project_id,v_person,p_item_id,v_seq+1,auth.uid(),p_decision,p_fingerprint,trim(p_note));
 if p_decision='changes_requested' or not exists(select 1 from public.brief_revision_approvers a where a.revision_id=p_revision_id and not exists(select 1 from public.brief_approver_responses d where d.revision_id=a.revision_id and d.participant_id=a.participant_id and d.decision='agreed') and coalesce((select v.decision from public.brief_item_approver_votes v where v.revision_id=a.revision_id and v.participant_id=a.participant_id and v.item_id=p_item_id and v.fingerprint=p_fingerprint order by v.sequence desc limit 1),'pending')<>'agreed') then
  select coalesce(max(sequence),0)+1 into v_aggregate from public.brief_item_decisions where revision_id=p_revision_id and item_id=p_item_id;
  insert into public.brief_item_decisions(project_id,revision_id,item_id,sequence,decision,fingerprint,note,actor_id,recorded_by,origin) values(p_project_id,p_revision_id,p_item_id,v_aggregate,p_decision,p_fingerprint,trim(p_note),auth.uid(),auth.uid(),'client');
 end if;
 update public.project_briefs set edit_version=edit_version+1,updated_at=now() where id=b.id;
 insert into public.activity_events(workspace_id,project_id,event_type,actor_profile_id,actor_kind,subject_kind,subject_id,subject_label,payload) values(b.workspace_id,p_project_id,'brief.item_decided',auth.uid(),'user','project',p_project_id,'Brief item decision',jsonb_build_object('revision_id',p_revision_id,'item_id',p_item_id,'decision',p_decision));end; $$;

create or replace function public.get_project_studio_brand(p_project uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('name', o.name, 'logoPath', o.logo_path,
    'partialBrief', coalesce(o.settings->'approval_preferences'->>'partialBrief' <> 'false', true))
  from public.projects p join public.workspaces w on w.id = p.workspace_id
  join public.organizations o on o.id = w.organization_id
  where p.id = p_project and public.lign_has_capability(p.id,w.id,'project.view');
$$;
