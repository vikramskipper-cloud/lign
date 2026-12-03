create or replace function public.lign_can_read_design_feedback(p_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.design_feedback_resolutions r join public.comments c on c.id=r.root_comment_id where r.id=p_id and public.lign_can_read_design_version(r.source_version_id) and public.lign_can_read_design_version(r.target_version_id) and c.deleted_at is null and public.lign_design_row_visible('comments',to_jsonb(c))); $$;
create policy design_feedback_resolutions_read on public.design_feedback_resolutions for select to authenticated using(public.lign_can_read_design_feedback(id));
create policy design_feedback_events_read on public.design_feedback_events for select to authenticated using(public.lign_can_read_design_feedback(resolution_id));
create or replace function public.preserve_design_feedback()
returns trigger language plpgsql set search_path='' as $$begin raise exception 'Design feedback history is immutable' using errcode='23514';end; $$;
create trigger design_feedback_resolutions_immutable before update or delete on public.design_feedback_resolutions for each row execute function public.preserve_design_feedback();
create trigger design_feedback_events_immutable before update or delete on public.design_feedback_events for each row execute function public.preserve_design_feedback();
create or replace function public.transition_design_feedback(p_comment_id uuid,p_target_version_id uuid,p_expected_event_id uuid,p_action text,p_note text)
returns void language plpgsql security definer set search_path='' as $$declare c public.comments%rowtype;s public.asset_versions%rowtype;t public.asset_versions%rowtype;r public.design_feedback_resolutions%rowtype;e public.design_feedback_events%rowtype;v_source uuid;v_reviewer boolean;begin
 select * into c from public.comments where id=p_comment_id and parent_comment_id is null and deleted_at is null;
 select coalesce(c.target_version_id,a.asset_version_id) into v_source from (select 1) dummy left join public.annotations a on a.id=c.target_annotation_id;
 select * into s from public.asset_versions where id=v_source;
 select * into t from public.asset_versions where id=p_target_version_id;
 perform 1 from public.projects where id=t.project_id for no key update;
 if c.id is null or s.id is null or t.id is null or auth.uid() is null or not public.lign_can_read_design_version(s.id) or not public.lign_can_read_design_version(t.id) or not public.lign_design_row_visible('comments',to_jsonb(c)) then raise exception 'Access to the feedback and both versions required' using errcode='42501';end if;
 if s.design_asset_id<>t.design_asset_id or s.project_id<>t.project_id or t.sequence<=s.sequence then raise exception 'Choose a later version of the same design' using errcode='23514';end if;
 if not exists(select 1 from public.projects where id=t.project_id and archived_at is null and status<>'archived') then raise exception 'Archived projects cannot change feedback' using errcode='23514';end if;
 if p_action is null or p_action not in ('addressed','verified','reopened') or p_note is null or length(trim(p_note)) not between 1 and 3000 then raise exception 'Choose a feedback action and add a note up to 3000 characters' using errcode='22023';end if;
 select * into r from public.design_feedback_resolutions where root_comment_id=c.id and target_version_id=t.id for update;
 if r.id is not null then select * into e from public.design_feedback_events where resolution_id=r.id order by sequence desc limit 1;end if;
 if e.id is distinct from p_expected_event_id then raise exception 'This feedback changed. Reload before continuing.' using errcode='PT409';end if;
 v_reviewer:=public.lign_has_capability(t.project_id,t.workspace_id,'comment.create') and (c.author_profile_id=auth.uid() or public.lign_manage_project_brief(t.project_id));
 if p_action='addressed' then
  if not public.lign_design_team(t.project_id) or not public.lign_has_capability(t.project_id,t.workspace_id,'version.upload') then raise exception 'A project designer must record the fix' using errcode='42501';end if;
  if e.action in ('addressed','verified') then raise exception 'This version is already addressed or verified' using errcode='23514';end if;
 elsif p_action='verified' then
  if not coalesce(v_reviewer,false) or e.actor_id=auth.uid() then raise exception 'The feedback author or independent project leadership must verify the fix' using errcode='42501';end if;
  if e.action is distinct from 'addressed' then raise exception 'A designer must address this feedback first' using errcode='23514';end if;
 else
  if not coalesce(v_reviewer,false) then raise exception 'The feedback author or project leadership must reopen feedback' using errcode='42501';end if;
  if e.action is null or e.action='reopened' then raise exception 'This feedback is already open' using errcode='23514';end if;
 end if;
 if r.id is null then insert into public.design_feedback_resolutions(workspace_id,project_id,design_asset_id,root_comment_id,source_version_id,target_version_id) values(t.workspace_id,t.project_id,t.design_asset_id,c.id,s.id,t.id) returning * into r;end if;
 insert into public.design_feedback_events(resolution_id,project_id,workspace_id,sequence,action,note,actor_id) values(r.id,t.project_id,t.workspace_id,coalesce(e.sequence,0)+1,p_action,trim(p_note),auth.uid());
 insert into public.activity_events(workspace_id,project_id,event_type,actor_profile_id,actor_kind,subject_kind,subject_id,subject_label,payload) values(t.workspace_id,t.project_id,'design.feedback_'||p_action,auth.uid(),'user','asset_version',t.id,'Design feedback '||p_action,jsonb_build_object('source_version_id',s.id,'comment_id',c.id,'resolution_id',r.id));
end; $$;
create or replace function public.get_design_revision_feedback(p_version_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$declare t public.asset_versions%rowtype;rows jsonb;begin
 select * into t from public.asset_versions where id=p_version_id;
 if t.id is null or not public.lign_can_read_design_version(t.id) then raise exception 'Access to this design version required' using errcode='42501';end if;
 select coalesce(jsonb_agg(jsonb_build_object('commentId',c.id,'body',c.body,'authorName',p.display_name,'sourceVersionId',s.id,'sourceSequence',s.sequence,'annotationId',a.id,'page',a.page_number,'fileId',vf.file_id,
 'state',coalesce(e.action,'open'),'eventId',e.id,'targetVersionId',r.target_version_id,'targetSequence',v.sequence,'note',e.note,'actorName',actor.display_name,'at',e.created_at,
 'canAddress',public.lign_design_team(t.project_id) and public.lign_has_capability(t.project_id,t.workspace_id,'version.upload') and coalesce(e.action,'open')<>'verified' and (e.action is distinct from 'addressed' or r.target_version_id<>t.id),
 'canVerify',e.action='addressed' and e.actor_id<>auth.uid() and public.lign_has_capability(t.project_id,t.workspace_id,'comment.create') and (c.author_profile_id=auth.uid() or public.lign_manage_project_brief(t.project_id)),
 'canReopen',e.action in ('addressed','verified') and public.lign_has_capability(t.project_id,t.workspace_id,'comment.create') and (c.author_profile_id=auth.uid() or public.lign_manage_project_brief(t.project_id))) order by s.sequence desc,c.created_at,c.id),'[]'::jsonb) into rows
 from public.comments c left join public.annotations a on a.id=c.target_annotation_id left join public.version_files vf on vf.id=a.version_file_id join public.asset_versions s on s.id=coalesce(c.target_version_id,a.asset_version_id) and s.design_asset_id=t.design_asset_id and s.sequence<t.sequence left join public.profiles p on p.id=c.author_profile_id
 left join lateral(select r.* from public.design_feedback_resolutions r join public.asset_versions v on v.id=r.target_version_id where r.root_comment_id=c.id and v.sequence<=t.sequence and public.lign_can_read_design_feedback(r.id) order by v.sequence desc limit 1)r on true
 left join lateral(select e.* from public.design_feedback_events e where e.resolution_id=r.id order by sequence desc limit 1)e on true
 left join public.asset_versions v on v.id=r.target_version_id left join public.profiles actor on actor.id=e.actor_id
 where c.parent_comment_id is null and c.deleted_at is null and (c.resolved_at is null or r.id is not null) and public.lign_can_read_design_version(s.id) and public.lign_design_row_visible('comments',to_jsonb(c));
 return jsonb_build_object('rows',rows,'sequence',t.sequence);
end; $$;
revoke all on function public.preserve_design_feedback(),public.lign_can_read_design_feedback(uuid),public.transition_design_feedback(uuid,uuid,uuid,text,text),public.get_design_revision_feedback(uuid) from public,anon,authenticated;
grant execute on function public.lign_can_read_design_feedback(uuid),public.transition_design_feedback(uuid,uuid,uuid,text,text),public.get_design_revision_feedback(uuid) to authenticated,service_role;
notify pgrst,'reload schema';
