-- Legacy revisions retain a single approver; all newly selected people are
-- snapshotted at request time. A current participant must still hold access.
insert into public.brief_revision_approvers(revision_id,project_id,participant_id,user_id,name)
 select r.id,r.project_id,r.respondent_participant_id,u.id,u.display_name from public.project_brief_revisions r join public.profiles u on u.id=public.lign_brief_respondent_user(r.respondent_participant_id,r.project_id);
insert into public.brief_approver_responses(revision_id,project_id,participant_id,actor_id,decision,note,created_at)
 select d.revision_id,d.project_id,a.participant_id,d.actor_id,d.decision,d.comment,d.created_at from public.project_brief_decisions d join public.brief_revision_approvers a on a.revision_id=d.revision_id and a.user_id=d.actor_id;
create or replace function public.brief_selected_approvers(p_project_id uuid)
returns uuid[] language sql stable security definer set search_path='' as $$
 select case when b.document?'approverIds' then array(select x::uuid from jsonb_array_elements_text(b.document->'approverIds')x) else array_remove(array[b.respondent_participant_id],null) end from public.project_briefs b where b.project_id=p_project_id; $$;
create or replace function public.brief_current_approver(p_project_id uuid,p_revision_id uuid)
returns uuid language sql stable security definer set search_path='' as $$
 select a.participant_id from public.brief_revision_approvers a join public.project_briefs b on b.project_id=a.project_id and b.current_revision_id=a.revision_id
 join public.project_brief_revisions r on r.id=a.revision_id where a.project_id=p_project_id and a.revision_id=p_revision_id and b.status='awaiting_agreement' and a.user_id=auth.uid() and r.requested_by<>auth.uid() and not exists(select 1 from public.brief_approver_responses d where d.revision_id=a.revision_id and d.participant_id=a.participant_id)
 and exists(select 1 from public.projects p where p.id=p_project_id and p.archived_at is null and p.status<>'archived') and public.lign_brief_respondent_user(a.participant_id,p_project_id)=auth.uid() and public.lign_has_capability(p_project_id,b.workspace_id,'project.view'); $$;

alter function public.save_project_brief(uuid,jsonb,bigint,uuid) rename to save_project_brief_app032;
revoke all on function public.save_project_brief_app032(uuid,jsonb,bigint,uuid) from public,anon,authenticated;
create or replace function public.save_project_brief_with_approvers(p_project_id uuid,p_document jsonb,p_expected_version bigint,p_approver_ids uuid[])
returns bigint language plpgsql security definer set search_path='' as $$declare v_ids uuid[];begin
 perform 1 from public.projects where id=p_project_id for no key update;
 if p_approver_ids is null or cardinality(p_approver_ids)>30 or array_position(p_approver_ids,null) is not null then raise exception 'Choose up to 30 project approvers' using errcode='22023';end if;
 select coalesce(array_agg(distinct x order by x),'{}') into v_ids from unnest(p_approver_ids)x;
 if exists(select 1 from unnest(v_ids)x where not exists(select 1 from public.project_participants pp left join public.workspace_members wm on wm.id=pp.workspace_member_id and wm.status='active' left join public.stakeholders s on s.id=pp.stakeholder_id and s.status in ('invited','active') where pp.id=x and pp.project_id=p_project_id and pp.status='active' and pp.role='approver' and (wm.id is not null or s.id is not null))) then raise exception 'Choose current project approvers' using errcode='23514';end if;
 if not public.lign_manage_project_brief(p_project_id) and v_ids is distinct from public.brief_selected_approvers(p_project_id) then raise exception 'Only project leadership can assign approvers' using errcode='42501';end if;
 return public.save_project_brief_app032(p_project_id,jsonb_set(p_document,'{approverIds}',to_jsonb(v_ids)),p_expected_version,v_ids[1]);
end; $$;
create or replace function public.save_project_brief(p_project_id uuid,p_document jsonb,p_expected_version bigint,p_respondent_participant_id uuid default null)
returns bigint language plpgsql security definer set search_path='' as $$declare b public.project_briefs%rowtype;v_ids uuid[];begin
 perform 1 from public.projects where id=p_project_id for no key update;
 select * into b from public.project_briefs where project_id=p_project_id;
 v_ids:=case when b.document?'approverIds' and b.respondent_participant_id is not distinct from p_respondent_participant_id then public.brief_selected_approvers(p_project_id) else array_remove(array[p_respondent_participant_id],null) end;
 return public.save_project_brief_with_approvers(p_project_id,p_document,p_expected_version,v_ids);
end; $$;
create or replace function public.capture_brief_revision_approvers()
returns trigger language plpgsql security definer set search_path='' as $$declare v_ids uuid[];v_user uuid;v_seen uuid[]:='{}';v_id uuid;begin
 v_ids:=public.brief_selected_approvers(new.project_id);
 if cardinality(v_ids)=0 or v_ids is null then raise exception 'Choose at least one client approver' using errcode='23514';end if;
 foreach v_id in array v_ids loop
  v_user:=public.lign_brief_respondent_user(v_id,new.project_id);
  if v_user is null or v_user=new.requested_by or v_user=any(v_seen) then raise exception 'Every selected approver must accept their invitation and be an independent, distinct person' using errcode='23514';end if;
  v_seen:=array_append(v_seen,v_user);
  insert into public.brief_revision_approvers(revision_id,project_id,participant_id,user_id,name) select new.id,new.project_id,v_id,v_user,coalesce(display_name,'Project approver') from public.profiles where id=v_user;
 end loop;
 return new;end; $$;
create trigger aaa_brief_capture_approvers after insert on public.project_brief_revisions for each row execute function public.capture_brief_revision_approvers();

create or replace function public.respond_project_brief(p_project_id uuid,p_revision_id uuid,p_decision text,p_comment text default '')
returns void language plpgsql security definer set search_path='' as $$declare b public.project_briefs%rowtype;v_person uuid;v_complete boolean;begin
 perform 1 from public.projects where id=p_project_id for no key update;
 select * into b from public.project_briefs where project_id=p_project_id for update;
 v_person:=public.brief_current_approver(p_project_id,p_revision_id);
 if v_person is null then raise exception 'Only an independent selected client approver can respond to this current request' using errcode='42501';end if;
 if not exists(select 1 from public.projects where id=p_project_id and archived_at is null and status<>'archived') then raise exception 'Archived projects cannot receive decisions' using errcode='23514';end if;
 if p_decision is null or p_decision not in ('agreed','changes_requested') or p_comment is null or length(p_comment)>5000 or (p_decision='changes_requested' and trim(p_comment)='') then raise exception 'Choose a decision and describe any requested changes' using errcode='22023';end if;
 if exists(select 1 from public.brief_approver_responses where revision_id=p_revision_id and participant_id=v_person) then raise exception 'Your response is already recorded for this revision' using errcode='PT409';end if;
 -- An agreement cannot be used to override this person's item-level rework.
 if p_decision='agreed' and exists(select 1 from public.brief_item_approver_votes v where v.revision_id=p_revision_id and v.participant_id=v_person and v.decision='changes_requested' and v.sequence=(select max(x.sequence) from public.brief_item_approver_votes x where x.revision_id=v.revision_id and x.item_id=v.item_id and x.participant_id=v.participant_id)) then raise exception 'Resolve your requested item changes before agreeing the whole brief' using errcode='23514';end if;
 insert into public.brief_approver_responses(revision_id,project_id,participant_id,actor_id,decision,note) values(p_revision_id,p_project_id,v_person,auth.uid(),p_decision,trim(p_comment));
 v_complete:=not exists(select 1 from public.brief_revision_approvers a where a.revision_id=p_revision_id and (public.lign_brief_respondent_user(a.participant_id,p_project_id) is distinct from a.user_id or not exists(select 1 from public.brief_approver_responses d where d.revision_id=a.revision_id and d.participant_id=a.participant_id and d.decision='agreed')));
 if p_decision='changes_requested' or v_complete then
  insert into public.project_brief_decisions(revision_id,project_id,decision,comment,actor_id) values(p_revision_id,p_project_id,p_decision,trim(p_comment),auth.uid());
  update public.project_briefs set status=case when p_decision='agreed' then 'agreed' else 'draft' end,edit_version=edit_version+1,updated_at=now() where id=b.id;
 else update public.project_briefs set edit_version=edit_version+1,updated_at=now() where id=b.id;end if;
 insert into public.activity_events(workspace_id,project_id,event_type,actor_profile_id,actor_kind,subject_kind,subject_id,subject_label,payload) values(b.workspace_id,p_project_id,case when p_decision='changes_requested' or v_complete then 'brief.'||p_decision else 'brief.approver_responded' end,auth.uid(),'user','project',p_project_id,'Brief approver response',jsonb_build_object('revision_id',p_revision_id,'decision',p_decision,'all_agreed',v_complete));
end; $$;

alter function public.brief_item_fingerprint(jsonb,jsonb,text) rename to brief_item_fingerprint_app050;
revoke all on function public.brief_item_fingerprint_app050(jsonb,jsonb,text) from public,anon,authenticated;
create or replace function public.brief_item_fingerprint(p_document jsonb,p_files jsonb,p_item_id text)
returns text language sql immutable set search_path='' as $$
 select case when p_document?'approverIds' or jsonb_array_length(coalesce(p_document->'spaces','[]'::jsonb))>0 then md5(public.brief_item_fingerprint_app050(p_document,p_files,p_item_id)||jsonb_build_object('approvers',p_document->'approverIds','spaces',p_document->'spaces')::text) else public.brief_item_fingerprint_app050(p_document,p_files,p_item_id) end; $$;
create or replace function public.brief_item_is_accepted(p_project_id uuid,p_revision_id uuid,p_item_id text,p_check_working boolean default true)
returns boolean language plpgsql stable security definer set search_path='' as $$
#variable_conflict use_column
declare r public.project_brief_revisions%rowtype;b public.project_briefs%rowtype;v public.brief_item_decisions%rowtype;w jsonb;f text;begin
 select * into r from public.project_brief_revisions where id=p_revision_id and project_id=p_project_id;
 if r.id is null or not exists(select 1 from jsonb_array_elements(r.document->'items') i where i->>'id'=p_item_id and i->>'kind' in ('mandatory','preference')) then return false;end if;
 
 select * into v from public.brief_item_decisions where revision_id=r.id and item_id=p_item_id order by sequence desc limit 1;
 f:=public.brief_item_fingerprint(r.document,r.attachments,p_item_id);
 if exists(select 1 from public.project_brief_decisions where revision_id=r.id and decision='agreed') then
 if v.id is null then select actor_id into v.actor_id from public.project_brief_decisions where revision_id=r.id;end if;
 elsif v.id is null or v.decision<>'agreed' or v.fingerprint<>f then return false;end if;
 if p_check_working and exists(select 1 from public.brief_revision_approvers a where a.revision_id=r.id and public.lign_brief_respondent_user(a.participant_id,p_project_id) is distinct from a.user_id) then return false;end if;
 select * into b from public.project_briefs where project_id=p_project_id;
 if b.current_revision_id=r.id and p_check_working and b.status in ('draft','submitted') then
 if coalesce(b.document->'approverIds',to_jsonb(array[b.respondent_participant_id])) is distinct from coalesce(r.document->'approverIds',to_jsonb(array[r.respondent_participant_id])) then return false;end if;
 w:=public.brief_partial_working_package(p_project_id);
 if not exists(select 1 from jsonb_array_elements(w->'document'->'items') i where i->>'id'=p_item_id and i->>'kind' in ('mandatory','preference')) then return false;end if;
 return public.brief_item_fingerprint(w->'document',w->'files',p_item_id)=f;end if;
 return true;end; $$;
create or replace function public.carry_brief_item_agreements()
returns trigger language plpgsql security definer set search_path='' as $$
#variable_conflict use_column
declare r public.project_brief_revisions%rowtype;i jsonb;v public.brief_item_decisions%rowtype;d public.project_brief_decisions%rowtype;v_actor uuid;begin
 select * into r from public.project_brief_revisions where project_id=new.project_id and number<new.number order by number desc limit 1;
 if r.id is null then return new;end if;
 v_actor:=public.lign_brief_respondent_user(new.respondent_participant_id,new.project_id);
 select * into d from public.project_brief_decisions where revision_id=r.id and decision='agreed';
 for i in select value from jsonb_array_elements(new.document->'items') where value->>'kind' in ('mandatory','preference') loop
 if not exists(select 1 from jsonb_array_elements(r.document->'items') x where x->>'id'=i->>'id' and x->>'kind' in ('mandatory','preference')) then continue;end if;
 if public.brief_item_fingerprint(new.document,new.attachments,i->>'id')<>public.brief_item_fingerprint(r.document,r.attachments,i->>'id') then continue;end if;
 select * into v from public.brief_item_decisions where revision_id=r.id and item_id=i->>'id' order by sequence desc limit 1;
 if coalesce(new.document->'approverIds',to_jsonb(array[new.respondent_participant_id]))=coalesce(r.document->'approverIds',to_jsonb(array[r.respondent_participant_id])) and public.brief_item_is_accepted(new.project_id,r.id,i->>'id',false) then
 insert into public.brief_item_decisions(project_id,revision_id,item_id,sequence,decision,fingerprint,note,actor_id,recorded_by,origin,carried_from,source_whole_decision_id,decided_at)
 values(new.project_id,new.id,i->>'id',1,'agreed',public.brief_item_fingerprint(new.document,new.attachments,i->>'id'),case when v.id is not null then v.note else d.comment end,coalesce(v.actor_id,d.actor_id),new.requested_by,'carry',case when v.id is not null and v.decision='agreed' then v.id end,d.id,coalesce(v.decided_at,d.created_at));end if;
 end loop;return new;end; $$;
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
 insert into public.brief_item_approver_votes(revision_id,project_id,participant_id,item_id,sequence,actor_id,decision,fingerprint,note) values(p_revision_id,p_project_id,v_person,p_item_id,v_seq+1,auth.uid(),p_decision,p_fingerprint,trim(p_note));
 if p_decision='changes_requested' or not exists(select 1 from public.brief_revision_approvers a where a.revision_id=p_revision_id and not exists(select 1 from public.brief_approver_responses d where d.revision_id=a.revision_id and d.participant_id=a.participant_id and d.decision='agreed') and coalesce((select v.decision from public.brief_item_approver_votes v where v.revision_id=a.revision_id and v.participant_id=a.participant_id and v.item_id=p_item_id and v.fingerprint=p_fingerprint order by v.sequence desc limit 1),'pending')<>'agreed') then
  select coalesce(max(sequence),0)+1 into v_aggregate from public.brief_item_decisions where revision_id=p_revision_id and item_id=p_item_id;
  insert into public.brief_item_decisions(project_id,revision_id,item_id,sequence,decision,fingerprint,note,actor_id,recorded_by,origin) values(p_project_id,p_revision_id,p_item_id,v_aggregate,p_decision,p_fingerprint,trim(p_note),auth.uid(),auth.uid(),'client');
 end if;
 update public.project_briefs set edit_version=edit_version+1,updated_at=now() where id=b.id;
 insert into public.activity_events(workspace_id,project_id,event_type,actor_profile_id,actor_kind,subject_kind,subject_id,subject_label,payload) values(b.workspace_id,p_project_id,'brief.item_decided',auth.uid(),'user','project',p_project_id,'Brief item decision',jsonb_build_object('revision_id',p_revision_id,'item_id',p_item_id,'decision',p_decision));end; $$;

alter function public.get_brief_item_agreements(uuid,uuid) rename to get_brief_item_agreements_app050;
revoke all on function public.get_brief_item_agreements_app050(uuid,uuid) from public,anon,authenticated;
create or replace function public.get_brief_item_agreements(p_project_id uuid,p_revision_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$declare d jsonb;v_rows jsonb;begin
 d:=public.get_brief_item_agreements_app050(p_project_id,p_revision_id);
 select coalesce(jsonb_agg(i||jsonb_build_object('sequence',greatest((i->>'sequence')::integer,coalesce((select max(sequence) from public.brief_item_approver_votes v where v.revision_id=p_revision_id and v.item_id=i->'item'->>'id'),0)),
 'approvals',(select coalesce(jsonb_agg(jsonb_build_object('participantId',a.participant_id,'name',a.name,'decision',coalesce((select v.decision from public.brief_item_approver_votes v where v.revision_id=a.revision_id and v.participant_id=a.participant_id and v.item_id=i->'item'->>'id' order by v.sequence desc limit 1),(select z.decision from public.brief_approver_responses z where z.revision_id=a.revision_id and z.participant_id=a.participant_id)),'note',(select v.note from public.brief_item_approver_votes v where v.revision_id=a.revision_id and v.participant_id=a.participant_id and v.item_id=i->'item'->>'id' order by v.sequence desc limit 1)) order by a.name),'[]'::jsonb) from public.brief_revision_approvers a where a.revision_id=p_revision_id),
 'myDecision',(select v.decision from public.brief_item_approver_votes v where v.revision_id=p_revision_id and v.item_id=i->'item'->>'id' and v.actor_id=auth.uid() order by v.sequence desc limit 1),
 'approverCount',(select count(*) from public.brief_revision_approvers where revision_id=p_revision_id),
 'agreedApprovers',(select count(*) from public.brief_revision_approvers a where a.revision_id=p_revision_id and (exists(select 1 from public.brief_approver_responses r where r.revision_id=a.revision_id and r.participant_id=a.participant_id and r.decision='agreed') or (select v.decision from public.brief_item_approver_votes v where v.revision_id=a.revision_id and v.participant_id=a.participant_id and v.item_id=i->'item'->>'id' order by v.sequence desc limit 1)='agreed')))),'[]'::jsonb) into v_rows from jsonb_array_elements(d->'rows')i;
 return d||jsonb_build_object('rows',v_rows,'canDecide',public.brief_current_approver(p_project_id,p_revision_id) is not null);
end; $$;
alter function public.get_project_brief(uuid) rename to get_project_brief_app035;
revoke all on function public.get_project_brief_app035(uuid) from public,anon,authenticated;
create or replace function public.get_project_brief(p_project_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$declare d jsonb;v_id uuid;v_revisions jsonb;begin
 d:=public.get_project_brief_app035(p_project_id);v_id:=(d->'brief'->>'current_revision_id')::uuid;
 select coalesce(jsonb_agg(r||jsonb_build_object('approvals',(select coalesce(jsonb_agg(jsonb_build_object('participantId',a.participant_id,'name',a.name,'decision',v.decision,'note',v.note,'at',v.created_at) order by a.name),'[]'::jsonb) from public.brief_revision_approvers a left join public.brief_approver_responses v on v.revision_id=a.revision_id and v.participant_id=a.participant_id where a.revision_id=(r->>'id')::uuid)) order by (r->>'number')::integer desc),'[]'::jsonb) into v_revisions from jsonb_array_elements(d->'revisions')r;
 return d||jsonb_build_object('revisions',v_revisions,'linkedRequirementItems',(select coalesce(jsonb_agg(jsonb_build_object('itemId',x.item_id,'requirementId',x.requirement_id,'included',true)),'[]'::jsonb) from public.requirement_brief_sources x join public.project_briefs b on b.project_id=x.project_id where x.project_id=p_project_id and exists(select 1 from jsonb_array_elements(b.document->'items')i where i->>'id'=x.item_id)),'selectedApproverIds',coalesce(to_jsonb(public.brief_selected_approvers(p_project_id)),'[]'::jsonb),'canRespond',public.brief_current_approver(p_project_id,v_id) is not null);
end; $$;
create or replace function public.submit_partial_brief_review(p_project_id uuid,p_revision_id uuid,p_expected_version bigint,p_note text)
returns void language plpgsql security definer set search_path='' as $$
#variable_conflict use_column
declare b public.project_briefs%rowtype;v record;begin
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

alter table public.brief_revision_approvers enable row level security;
alter table public.brief_approver_responses enable row level security;
alter table public.brief_item_approver_votes enable row level security;
create policy brief_revision_approvers_read on public.brief_revision_approvers for select to authenticated using(exists(select 1 from public.projects p where p.id=project_id and public.lign_has_capability(p.id,p.workspace_id,'project.view')));
create policy brief_approver_responses_read on public.brief_approver_responses for select to authenticated using(exists(select 1 from public.projects p where p.id=project_id and public.lign_has_capability(p.id,p.workspace_id,'project.view')));
create policy brief_item_approver_votes_read on public.brief_item_approver_votes for select to authenticated using(exists(select 1 from public.projects p where p.id=project_id and public.lign_has_capability(p.id,p.workspace_id,'project.view')));
revoke all on public.brief_revision_approvers,public.brief_approver_responses,public.brief_item_approver_votes from public,anon,authenticated;
grant select on public.brief_revision_approvers,public.brief_approver_responses,public.brief_item_approver_votes to authenticated;
create trigger brief_revision_approvers_immutable before update or delete on public.brief_revision_approvers for each row execute function public.preserve_brief_item_evidence();
create trigger brief_approver_responses_immutable before update or delete on public.brief_approver_responses for each row execute function public.preserve_brief_item_evidence();
create trigger brief_item_approver_votes_immutable before update or delete on public.brief_item_approver_votes for each row execute function public.preserve_brief_item_evidence();
revoke all on function public.brief_selected_approvers(uuid),public.brief_current_approver(uuid,uuid),public.capture_brief_revision_approvers(),public.brief_item_fingerprint(jsonb,jsonb,text) from public,anon,authenticated;
revoke all on function public.save_project_brief_with_approvers(uuid,jsonb,bigint,uuid[]) from public,anon,authenticated;
grant execute on function public.save_project_brief_with_approvers(uuid,jsonb,bigint,uuid[]) to authenticated,service_role;
notify pgrst,'reload schema';
alter function public.get_project_brief_readiness(uuid,uuid) rename to get_project_brief_readiness_app054;
revoke all on function public.get_project_brief_readiness_app054(uuid,uuid) from public,anon,authenticated;
create or replace function public.get_project_brief_readiness(p_project_id uuid,p_respondent_participant_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$declare d jsonb;v_ready boolean;v_ids uuid[];begin
 d:=public.get_project_brief_readiness_app054(p_project_id,p_respondent_participant_id);
 v_ids:=public.brief_selected_approvers(p_project_id);
 v_ready:=coalesce(cardinality(v_ids)>0,false) and not exists(select 1 from unnest(v_ids)x where public.lign_brief_respondent_user(x,p_project_id) is null or public.lign_brief_respondent_user(x,p_project_id)=auth.uid());
 return d||jsonb_build_object('allApproversReady',v_ready,'canRequest',coalesce((d->>'canRequest')::boolean,false) and v_ready);
end; $$;
-- Newly created public wrappers must explicitly opt into authenticated execution.
revoke all on function public.save_project_brief(uuid,jsonb,bigint,uuid),public.get_project_brief(uuid),public.get_brief_item_agreements(uuid,uuid),public.get_project_brief_readiness(uuid,uuid) from public,anon,authenticated;
grant execute on function public.save_project_brief(uuid,jsonb,bigint,uuid),public.get_project_brief(uuid),public.get_brief_item_agreements(uuid,uuid),public.get_project_brief_readiness(uuid,uuid) to authenticated,service_role;
notify pgrst,'reload schema';
