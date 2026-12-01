create or replace function public.preserve_brief_item_evidence()
returns trigger language plpgsql set search_path='' as $$
#variable_conflict use_column
begin raise exception 'Item agreement and activation evidence is immutable' using errcode='23514';end; $$;
create trigger brief_item_decisions_immutable before update or delete on public.brief_item_decisions for each row execute function public.preserve_brief_item_evidence();
create trigger brief_item_activation_immutable before update or delete on public.brief_item_activation_evidence for each row execute function public.preserve_brief_item_evidence();

create or replace function public.validate_brief_dependencies(p_document jsonb)
returns void language plpgsql immutable set search_path='' as $$
#variable_conflict use_column
declare i jsonb;v_ids text[];begin
 select coalesce(array_agg(x->>'id'),'{}') into v_ids from jsonb_array_elements(p_document->'items') x where x->>'kind' in ('mandatory','preference');
 for i in select value from jsonb_array_elements(p_document->'items') loop
 if jsonb_typeof(coalesce(i->'dependencyIds','[]'::jsonb))<>'array' or jsonb_array_length(coalesce(i->'dependencyIds','[]'::jsonb))>100 then raise exception 'Dependencies must be a list of up to 100 requirements or preferences' using errcode='22023';end if;
 if jsonb_array_length(coalesce(i->'dependencyIds','[]'::jsonb))>0 and i->>'kind' not in ('mandatory','preference') then raise exception 'Only requirements and preferences can have dependencies' using errcode='22023';end if;
 if exists(select 1 from jsonb_array_elements(coalesce(i->'dependencyIds','[]'::jsonb)) x where jsonb_typeof(x)<>'string' or not((x#>>'{}')=any(v_ids))) then raise exception 'Choose dependencies from the requirements and preferences in this brief' using errcode='23503';end if;
 if (select count(*)<>count(distinct x) from jsonb_array_elements_text(coalesce(i->'dependencyIds','[]'::jsonb)) x) then raise exception 'Choose each dependency once' using errcode='22023';end if;
 end loop;
 if exists(with recursive edges as (select x->>'id' as src,d as dst from jsonb_array_elements(p_document->'items') x cross join lateral jsonb_array_elements_text(coalesce(x->'dependencyIds','[]'::jsonb)) d),walk(src,dst) as (select src,dst from edges union select w.src,e.dst from walk w join edges e on e.src=w.dst) select 1 from walk where src=dst) then raise exception 'Requirements cannot depend on themselves or form dependency cycles' using errcode='23514';end if;
end; $$;

create or replace function public.brief_item_closure(p_document jsonb,p_item_id text)
returns jsonb language sql immutable set search_path='' as $$
 with recursive ids(id) as (select p_item_id union select d from ids n join lateral (select i from jsonb_array_elements(p_document->'items') i where i->>'id'=n.id) i on true cross join lateral jsonb_array_elements_text(coalesce(i.i->'dependencyIds','[]'::jsonb)) d)
 select coalesce(jsonb_agg(i||jsonb_build_object('dependencyIds',coalesce((select jsonb_agg(d order by d) from jsonb_array_elements_text(coalesce(i->'dependencyIds','[]'::jsonb)) d),'[]'::jsonb)) order by i->>'id'),'[]'::jsonb) from jsonb_array_elements(p_document->'items') i where i->>'id' in(select id from ids); $$;

create or replace function public.brief_item_fingerprint(p_document jsonb,p_files jsonb,p_item_id text)
returns text language sql immutable set search_path='' as $$
 select md5(jsonb_build_object('fields',(select jsonb_agg(f order by f->>'id') from jsonb_array_elements(p_document->'fields') f),
 'contextItems',(select jsonb_agg(i order by i->>'id') from jsonb_array_elements(p_document->'items') i where i->>'kind' not in ('mandatory','preference')),
 'disciplines',(select jsonb_agg(d order by d) from jsonb_array_elements_text(p_document->'disciplines') d),
 'links',(select jsonb_agg(r order by r->>'id') from jsonb_array_elements(p_document->'references') r),
 'references',(select jsonb_agg(r order by r->>'id') from jsonb_array_elements(coalesce(p_document->'referenceSelection','[]'::jsonb)) r),
 'files',(select jsonb_agg(f order by f->>'id') from jsonb_array_elements(coalesce(p_files,'[]'::jsonb)) f),
 'items',public.brief_item_closure(p_document,p_item_id))::text); $$;

create or replace function public.brief_partial_working_package(p_project_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
#variable_conflict use_column
declare b public.project_briefs%rowtype;d jsonb;v_items jsonb:='[]';i jsonb;v_owner uuid;begin
 select * into b from public.project_briefs where project_id=p_project_id;
 d:=public.enrich_project_brief_areas(p_project_id,b.document);
 for i in select value from jsonb_array_elements(d->'items') loop
 if i->>'kind' in ('mandatory','preference') and nullif(i->>'ownerProfileId','') is null then
 select wm.user_id into v_owner from public.project_participants pp join public.workspace_members wm on wm.id=pp.workspace_member_id and wm.status='active' where pp.project_id=p_project_id and pp.status='active' and pp.role in ('lead','contributor') order by case pp.role when 'lead' then 0 else 1 end,pp.id limit 1;
 if v_owner is not null then i:=jsonb_set(i,'{ownerProfileId}',to_jsonb(v_owner::text));end if;end if;v_items:=v_items||jsonb_build_array(i);end loop;
 d:=jsonb_set(jsonb_set(d,'{items}',v_items),'{referenceSelection}',public.snapshot_brief_reference_selection(p_project_id));
 return jsonb_build_object('document',d,'files',coalesce((select jsonb_agg(to_jsonb(f) order by f.created_at,f.id) from public.project_brief_files f where f.project_id=p_project_id and f.removed_at is null),'[]'::jsonb));end; $$;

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
 select * into b from public.project_briefs where project_id=p_project_id;
 if b.current_revision_id=r.id and p_check_working and b.status in ('draft','submitted') then
 if public.lign_brief_respondent_user(b.respondent_participant_id,p_project_id) is distinct from v.actor_id then return false;end if;
 w:=public.brief_partial_working_package(p_project_id);
 if not exists(select 1 from jsonb_array_elements(w->'document'->'items') i where i->>'id'=p_item_id and i->>'kind' in ('mandatory','preference')) then return false;end if;
 return public.brief_item_fingerprint(w->'document',w->'files',p_item_id)=f;end if;
 return true;end; $$;

create or replace function public.brief_item_is_eligible(p_project_id uuid,p_revision_id uuid,p_item_id text)
returns boolean language plpgsql stable security definer set search_path='' as $$
#variable_conflict use_column
declare r public.project_brief_revisions%rowtype;i jsonb;begin
 select * into r from public.project_brief_revisions where id=p_revision_id and project_id=p_project_id;
 if not public.brief_item_is_accepted(p_project_id,p_revision_id,p_item_id) then return false;end if;
 for i in select value from jsonb_array_elements(public.brief_item_closure(r.document,p_item_id)) loop if not public.brief_item_is_accepted(p_project_id,p_revision_id,i->>'id') then return false;end if;end loop;return true;end; $$;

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
 if (v.id is not null and v.decision='agreed' and v.actor_id=v_actor) or (d.id is not null and d.actor_id=v_actor) then
 insert into public.brief_item_decisions(project_id,revision_id,item_id,sequence,decision,fingerprint,note,actor_id,recorded_by,origin,carried_from,source_whole_decision_id,decided_at)
 values(new.project_id,new.id,i->>'id',1,'agreed',public.brief_item_fingerprint(new.document,new.attachments,i->>'id'),case when v.id is not null then v.note else d.comment end,v_actor,new.requested_by,'carry',case when v.id is not null and v.decision='agreed' then v.id end,d.id,coalesce(v.decided_at,d.created_at));end if;
 end loop;return new;end; $$;
create trigger brief_item_carry_forward after insert on public.project_brief_revisions for each row execute function public.carry_brief_item_agreements();

create or replace function public.record_whole_brief_item_agreements()
returns trigger language plpgsql security definer set search_path='' as $$
#variable_conflict use_column
declare r public.project_brief_revisions%rowtype;i jsonb;v public.brief_item_decisions%rowtype;begin
 if new.decision<>'agreed' then return new;end if;
 select * into r from public.project_brief_revisions where id=new.revision_id;
 for i in select value from jsonb_array_elements(r.document->'items') where value->>'kind' in ('mandatory','preference') loop
 select * into v from public.brief_item_decisions where revision_id=r.id and item_id=i->>'id' order by sequence desc limit 1;
 if v.id is not null and v.decision='agreed' and v.fingerprint=public.brief_item_fingerprint(r.document,r.attachments,i->>'id') then continue;end if;
 insert into public.brief_item_decisions(project_id,revision_id,item_id,sequence,decision,fingerprint,note,actor_id,recorded_by,origin,source_whole_decision_id) values(r.project_id,r.id,i->>'id',coalesce(v.sequence,0)+1,'agreed',public.brief_item_fingerprint(r.document,r.attachments,i->>'id'),new.comment,new.actor_id,new.actor_id,'whole',new.id);
 end loop;return new;end; $$;
create trigger brief_whole_item_agreement after insert on public.project_brief_decisions for each row execute function public.record_whole_brief_item_agreements();

create or replace function public.decide_brief_item(p_project_id uuid,p_revision_id uuid,p_item_id text,p_expected_sequence integer,p_fingerprint text,p_decision text,p_note text default '',p_confirm_context boolean default false)
returns void language plpgsql security definer set search_path='' as $$
#variable_conflict use_column
declare b public.project_briefs%rowtype;r public.project_brief_revisions%rowtype;v_seq integer;begin
 perform 1 from public.projects where id=p_project_id for no key update;
 select * into b from public.project_briefs where project_id=p_project_id for update;
 select * into r from public.project_brief_revisions where id=p_revision_id and project_id=p_project_id;
 if b.id is null or not public.lign_has_capability(p_project_id,b.workspace_id,'project.view') or auth.uid() is distinct from public.lign_brief_respondent_user(b.respondent_participant_id,p_project_id) or auth.uid()=r.requested_by then raise exception 'Only the independent assigned client can decide these items' using errcode='42501';end if;
 if b.status<>'awaiting_agreement' or b.current_revision_id is distinct from p_revision_id then raise exception 'This request is no longer current' using errcode='PT409';end if;
 if not exists(select 1 from public.projects where id=p_project_id and archived_at is null and status<>'archived') then raise exception 'Archived projects cannot receive decisions' using errcode='23514';end if;
 if p_decision is null or p_decision not in ('agreed','changes_requested') or p_note is null or length(p_note)>5000 or (p_decision='changes_requested' and length(trim(p_note))=0) or (p_decision='agreed' and not coalesce(p_confirm_context,false)) then raise exception 'Confirm the shared context when agreeing, or describe the changes requested' using errcode='22023';end if;
 if not exists(select 1 from jsonb_array_elements(r.document->'items') i where i->>'id'=p_item_id and i->>'kind' in ('mandatory','preference')) then raise exception 'Choose a requirement or preference from this revision' using errcode='23503';end if;
 select coalesce(max(sequence),0) into v_seq from public.brief_item_decisions where revision_id=p_revision_id and item_id=p_item_id;
 if v_seq is distinct from p_expected_sequence or public.brief_item_fingerprint(r.document,r.attachments,p_item_id) is distinct from p_fingerprint then raise exception 'This item decision changed. Reload before deciding.' using errcode='PT409';end if;
 insert into public.brief_item_decisions(project_id,revision_id,item_id,sequence,decision,fingerprint,note,actor_id,recorded_by,origin) values(p_project_id,p_revision_id,p_item_id,v_seq+1,p_decision,p_fingerprint,trim(p_note),auth.uid(),auth.uid(),'client');
 update public.project_briefs set edit_version=edit_version+1,updated_at=now() where id=b.id;
 insert into public.activity_events(workspace_id,project_id,event_type,actor_profile_id,actor_kind,subject_kind,subject_id,subject_label,payload) values(b.workspace_id,p_project_id,'brief.item_decided',auth.uid(),'user','project',p_project_id,'Brief item decision',jsonb_build_object('revision_id',p_revision_id,'item_id',p_item_id,'decision',p_decision));end; $$;

create or replace function public.submit_partial_brief_review(p_project_id uuid,p_revision_id uuid,p_expected_version bigint,p_note text)
returns void language plpgsql security definer set search_path='' as $$
#variable_conflict use_column
declare b public.project_briefs%rowtype;v record;begin
 perform 1 from public.projects where id=p_project_id for no key update;select * into b from public.project_briefs where project_id=p_project_id for update;
 if b.id is null or not public.lign_has_capability(p_project_id,b.workspace_id,'project.view') or auth.uid() is distinct from public.lign_brief_respondent_user(b.respondent_participant_id,p_project_id) then raise exception 'Assigned client access required' using errcode='42501';end if;
 if b.edit_version is distinct from p_expected_version or b.current_revision_id is distinct from p_revision_id then raise exception 'The brief changed. Reload before sending feedback.' using errcode='PT409';end if;
 if not exists(select 1 from public.brief_item_decisions d where d.revision_id=p_revision_id and d.decision='agreed' and d.sequence=(select max(x.sequence) from public.brief_item_decisions x where x.revision_id=d.revision_id and x.item_id=d.item_id)) then raise exception 'Agree at least one item for a partial review' using errcode='23514';end if;
 if not exists(select 1 from jsonb_array_elements((select document from public.project_brief_revisions where id=p_revision_id)->'items') x where x->>'kind' in ('mandatory','preference') and not public.brief_item_is_accepted(p_project_id,p_revision_id,x->>'id')) then raise exception 'All items are agreed; finalize this revision or record the item changes required' using errcode='23514';end if;
 if p_note is null or length(trim(p_note)) not between 1 and 5000 then raise exception 'Describe what remains to be reworked or reviewed' using errcode='22023';end if;
 perform public.respond_project_brief(p_project_id,p_revision_id,'changes_requested',trim(p_note));
 for v in select distinct on(item_id) * from public.brief_item_decisions where revision_id=p_revision_id order by item_id,sequence desc loop
 if v.decision='changes_requested' then perform public.add_brief_feedback_item(p_project_id,p_revision_id,v.note,'item',v.item_id);end if;end loop;
end; $$;

create or replace function public.validate_project_brief_document(p_document jsonb)
returns void language plpgsql security definer set search_path=''
as $fn$
declare v jsonb; v_ids text[]:='{}'; v_owner uuid;
begin
 if jsonb_typeof(p_document) is distinct from 'object' or octet_length(p_document::text)>300000
 or jsonb_typeof(p_document->'fields') is distinct from 'array'
 or jsonb_typeof(p_document->'items') is distinct from 'array'
 or jsonb_typeof(p_document->'references') is distinct from 'array'
 or jsonb_typeof(p_document->'disciplines') is distinct from 'array' then
  raise exception 'Invalid brief document' using errcode='22023'; end if;
 if jsonb_array_length(p_document->'fields')>60 or jsonb_array_length(p_document->'items')>100
 or jsonb_array_length(p_document->'references')>30 or jsonb_array_length(p_document->'disciplines')>6 then
  raise exception 'This brief exceeds the supported number of questions, requirements or references' using errcode='22023'; end if;
 if exists(select 1 from jsonb_array_elements(p_document->'disciplines') d where jsonb_typeof(d) is distinct from 'string' or length(d#>>'{}')>60) then
  raise exception 'Choose text discipline labels' using errcode='22023'; end if;
 for v in select value from jsonb_array_elements(p_document->'fields') loop
  if jsonb_typeof(v->'id') is distinct from 'string' or jsonb_typeof(v->'label') is distinct from 'string'
   or (v?'help' and jsonb_typeof(v->'help') is distinct from 'string') or length(coalesce(v->>'help',''))>500
   or coalesce(length(v->>'id'),0) not between 1 and 100 or v->>'id'=any(v_ids)
   or coalesce(length(trim(v->>'label')),0) not between 1 and 200
   or jsonb_typeof(v->'answer') is distinct from 'string' or length(v->>'answer')>10000 then
   raise exception 'Each brief question needs a unique ID, a label and a text answer' using errcode='22023'; end if;
  v_ids:=array_append(v_ids,v->>'id');
 end loop;
 if not ('objective'=any(v_ids) and 'deliverables'=any(v_ids)) then
  raise exception 'Keep the objective and deliverables questions in the brief' using errcode='22023'; end if;
 v_ids:='{}';
 for v in select value from jsonb_array_elements(p_document->'items') loop
  if jsonb_typeof(v->'id') is distinct from 'string' or jsonb_typeof(v->'title') is distinct from 'string'
   or exists(select 1 from jsonb_each(v) e where e.key in ('detail','acceptance','resolution','appliesTo','ownerProfileId') and jsonb_typeof(e.value) not in ('string','null'))
   or coalesce(length(v->>'id'),0) not between 1 and 100 or v->>'id'=any(v_ids)
   or coalesce(length(trim(v->>'title')),0) not between 1 and 200
   or coalesce(v->>'kind','') not in ('mandatory','preference','assumption','question')
   or coalesce(v->>'priority','') not in ('critical','high','medium','low','informational')
   or coalesce(v->>'source','') not in ('client','consultant','internal_team','other')
   or length(coalesce(v->>'detail',''))>5000 or length(coalesce(v->>'acceptance',''))>3000
   or length(coalesce(v->>'resolution',''))>3000 or length(coalesce(v->>'appliesTo',''))>1000 then
   raise exception 'Check the requirement title, kind, priority and source' using errcode='22023'; end if;
  v_owner:=nullif(v->>'ownerProfileId','')::uuid;
  v_ids:=array_append(v_ids,v->>'id');
 end loop;
 for v in select value from jsonb_array_elements(p_document->'references') loop
  if jsonb_typeof(v->'id') is distinct from 'string' or jsonb_typeof(v->'url') is distinct from 'string' or jsonb_typeof(v->'label') is distinct from 'string'
   or coalesce(length(v->>'url'),0)>2000 or coalesce(v->>'url','') !~ '^https?://[^[:space:]]+$'
   or coalesce(length(trim(v->>'label')),0) not between 1 and 200 then
   raise exception 'References need a label and an http or https URL' using errcode='22023'; end if;
 end loop;
 perform public.validate_brief_dependencies(p_document);
end;
$fn$;

create or replace function public.brief_item_activation_token(p_project_id uuid,p_revision_id uuid,p_item_id text)
returns text language sql stable security definer set search_path='' as $$
 select md5(jsonb_build_object('brief',jsonb_build_object('id',b.current_revision_id,'version',b.edit_version,'status',b.status),'item',p_item_id,
 'decision',(select to_jsonb(d) from public.brief_item_decisions d where d.revision_id=p_revision_id and d.item_id=p_item_id order by sequence desc limit 1),
 'previous',(select to_jsonb(r) from public.requirements r where r.id=(select l.requirement_id from public.project_brief_requirement_links l join public.project_brief_revisions v on v.id=l.revision_id where l.project_id=p_project_id and l.item_id=p_item_id and v.number<(select number from public.project_brief_revisions where id=p_revision_id) order by v.number desc limit 1)),
 'scope',(select public.brief_requirement_content(l.requirement_id) from public.project_brief_requirement_links l join public.project_brief_revisions v on v.id=l.revision_id where l.project_id=p_project_id and l.item_id=p_item_id and v.number<(select number from public.project_brief_revisions where id=p_revision_id) order by v.number desc limit 1),
 'work',(select jsonb_agg(to_jsonb(a) order by a.design_asset_id) from public.requirement_design_assets a where a.requirement_id=(select l.requirement_id from public.project_brief_requirement_links l join public.project_brief_revisions v on v.id=l.revision_id where l.project_id=p_project_id and l.item_id=p_item_id and v.number<(select number from public.project_brief_revisions where id=p_revision_id) order by v.number desc limit 1)),
 'assessments',(select jsonb_agg(to_jsonb(a) order by a.id) from public.version_requirement_assessments a where a.requirement_id=(select l.requirement_id from public.project_brief_requirement_links l join public.project_brief_revisions v on v.id=l.revision_id where l.project_id=p_project_id and l.item_id=p_item_id and v.number<(select number from public.project_brief_revisions where id=p_revision_id) order by v.number desc limit 1)),
 'proposals',(select jsonb_agg(a.id order by a.id) from public.proposal_revisions a where a.snapshot->'requirements' @> jsonb_build_array(jsonb_build_object('id',(select l.requirement_id from public.project_brief_requirement_links l join public.project_brief_revisions v on v.id=l.revision_id where l.project_id=p_project_id and l.item_id=p_item_id and v.number<(select number from public.project_brief_revisions where id=p_revision_id) order by v.number desc limit 1)))),
 'impact',(select public.brief_requirement_impact(l.requirement_id) from public.project_brief_requirement_links l join public.project_brief_revisions v on v.id=l.revision_id where l.project_id=p_project_id and l.item_id=p_item_id and v.number<(select number from public.project_brief_revisions where id=p_revision_id) order by v.number desc limit 1))::text)
 from public.project_briefs b where b.project_id=p_project_id; $$;

create or replace function public.get_brief_item_agreements(p_project_id uuid,p_revision_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
#variable_conflict use_column
declare b public.project_briefs%rowtype;r public.project_brief_revisions%rowtype;v public.brief_item_decisions%rowtype;prev record;cur public.requirements%rowtype;d jsonb;files jsonb;w jsonb;i jsonb;rows jsonb:='[]';v_accepted boolean;v_eligible boolean;v_internal boolean;v_actor uuid;v_at timestamptz;v_whole boolean;begin
 select * into r from public.project_brief_revisions where id=p_revision_id and project_id=p_project_id;
 if r.id is null or not public.lign_has_capability(p_project_id,r.workspace_id,'project.view') then raise exception 'Project brief access required' using errcode='42501';end if;
 select * into b from public.project_briefs where project_id=p_project_id;
 v_internal:=public.lign_has_capability(p_project_id,r.workspace_id,'requirement.view') and (public.lign_manage_project_brief(p_project_id) or coalesce(public.lign_project_role(p_project_id) in ('lead','contributor'),false));
 v_whole:=exists(select 1 from public.project_brief_decisions where revision_id=r.id and decision='agreed');d:=r.document;files:=r.attachments;
 if b.current_revision_id=r.id and b.status in ('draft','submitted') then w:=public.brief_partial_working_package(p_project_id);d:=w->'document';files:=w->'files';end if;
 for i in select value from jsonb_array_elements(d->'items') where value->>'kind' in ('mandatory','preference') loop
 select * into v from public.brief_item_decisions where revision_id=r.id and item_id=i->>'id' order by sequence desc limit 1;
 v_accepted:=public.brief_item_is_accepted(p_project_id,r.id,i->>'id');v_eligible:=public.brief_item_is_eligible(p_project_id,r.id,i->>'id');
 select req.* into cur from public.project_brief_requirement_links l join public.requirements req on req.id=l.requirement_id where l.revision_id=r.id and l.item_id=i->>'id';
 select l.requirement_id,x.value as item into prev from public.project_brief_requirement_links l join public.project_brief_revisions br on br.id=l.revision_id cross join lateral jsonb_array_elements(br.document->'items') x where l.project_id=p_project_id and l.item_id=i->>'id' and br.number<r.number and x.value->>'id'=l.item_id order by br.number desc limit 1;
 v_actor:=v.actor_id;v_at:=v.decided_at;
 if v.id is null and v_whole then select actor_id,created_at into v_actor,v_at from public.project_brief_decisions where revision_id=r.id;end if;
 rows:=rows||jsonb_build_array(jsonb_build_object('item',i,'sequence',coalesce(v.sequence,0),'fingerprint',public.brief_item_fingerprint(d,files,i->>'id'),
 'status',case when v_accepted then 'agreed' when v.decision='changes_requested' and v.fingerprint=public.brief_item_fingerprint(d,files,i->>'id') then 'changes_requested' else 'pending' end,
 'invalidated',coalesce((v.decision='agreed' or v_whole) and not v_accepted,false),'eligible',v_eligible,'origin',coalesce(v.origin,case when v_whole then 'whole' end),'note',coalesce(v.note,''),
 'decidedBy',(select display_name from public.profiles where id=v_actor),'decidedAt',v_at,'carriedFromNumber',(select br.number from public.brief_item_decisions x join public.project_brief_revisions br on br.id=x.revision_id where x.id=v.carried_from),
 'dependencies',coalesce((select jsonb_agg(jsonb_build_object('id',x->>'id','title',x->>'title','agreed',public.brief_item_is_accepted(p_project_id,r.id,x->>'id')) order by x->>'title') from jsonb_array_elements(public.brief_item_closure(d,i->>'id')) x where x->>'id'<>i->>'id'),'[]'::jsonb),
 'existing',case when v_internal and cur.id is not null then jsonb_build_object('id',cur.id,'code',cur.code,'status',cur.status) end,
 'previous',case when v_internal and prev.requirement_id is not null then (select jsonb_build_object('id',q.id,'code',q.code,'title',q.title,'description',q.description,'status',q.status) from public.requirements q where q.id=prev.requirement_id) end,
 'manualEdits',case when v_internal and prev.requirement_id is not null then public.brief_requirement_content(prev.requirement_id) is distinct from public.brief_requirement_expected(prev.item) else false end,
 'impact',case when v_internal then public.brief_requirement_impact(prev.requirement_id) end,
 'activationToken',case when v_internal then public.brief_item_activation_token(p_project_id,r.id,i->>'id') end,
 'history',coalesce((select jsonb_agg(jsonb_build_object('revision',br.number,'decision',x.decision,'origin',x.origin,'note',x.note,'actorName',p.display_name,'at',x.decided_at) order by br.number,x.sequence) from public.brief_item_decisions x join public.project_brief_revisions br on br.id=x.revision_id join public.profiles p on p.id=x.actor_id where x.project_id=p_project_id and x.item_id=i->>'id' and br.number<=r.number),'[]'::jsonb)));
 end loop;
 return jsonb_build_object('revisionId',r.id,'number',r.number,'current',b.current_revision_id=r.id,'workingDraft',b.current_revision_id=r.id and b.status in ('draft','submitted'),
 'wholeAgreed',v_whole and (b.current_revision_id<>r.id or b.status='agreed'),'canDecide',b.current_revision_id=r.id and b.status='awaiting_agreement' and public.lign_brief_respondent_user(b.respondent_participant_id,p_project_id)=auth.uid() and r.requested_by<>auth.uid(),
 'canActivate',v_internal and public.lign_manage_project_brief(p_project_id) and public.lign_has_capability(p_project_id,r.workspace_id,'requirement.create') and public.lign_has_capability(p_project_id,r.workspace_id,'requirement.edit') and b.current_revision_id=r.id and b.status<>'agreed',
 'agreedCount',(select count(*) from jsonb_array_elements(rows) x where x->>'status'='agreed'),'eligibleCount',(select count(*) from jsonb_array_elements(rows) x where (x->>'eligible')::boolean),
 'reworkCount',(select count(*) from jsonb_array_elements(rows) x where x->>'status'='changes_requested'),'pendingCount',(select count(*) from jsonb_array_elements(rows) x where x->>'status'='pending'),'rows',rows);
end; $$;

create or replace function public.prepare_single_accepted_brief_item(p_project_id uuid,p_revision_id uuid,p_item_id text)
returns integer language plpgsql security definer set search_path='' as $$
#variable_conflict use_column
declare v_r public.project_brief_revisions%rowtype;v_item jsonb;v_old record;v_req uuid;v_count integer:=0;v_kind text;v_status text;begin
 perform 1 from public.projects where id=p_project_id for no key update;
 select * into v_r from public.project_brief_revisions where id=p_revision_id and project_id=p_project_id;
 perform 1 from public.project_briefs where project_id=p_project_id and current_revision_id=p_revision_id and (status='agreed' or public.brief_item_is_eligible(p_project_id,p_revision_id,p_item_id)) for update;
 if not found or v_r.id is null or not public.lign_manage_project_brief(p_project_id) or not public.lign_has_capability(p_project_id,v_r.workspace_id,'requirement.create') or not public.lign_has_capability(p_project_id,v_r.workspace_id,'requirement.edit') then raise exception 'Current agreed brief and requirement leadership required' using errcode='42501';end if;
 if not public.brief_item_is_eligible(p_project_id,p_revision_id,p_item_id) then raise exception 'This item and its dependencies need acceptance before activation' using errcode='23514';end if;
 if exists(select 1 from public.brief_requirement_changes where project_id=p_project_id and revision_id<>p_revision_id and state='pending') then raise exception 'Complete the earlier requirement handoff first' using errcode='23514';end if;
 for v_item in select value from jsonb_array_elements(v_r.document->'items') where value->>'kind' in ('mandatory','preference') and value->>'id'=p_item_id loop
  if exists(select 1 from public.brief_requirement_changes where revision_id=p_revision_id and item_id=v_item->>'id') then continue;end if;
  select l.requirement_id,i.value as item into v_old from public.project_brief_requirement_links l join public.project_brief_revisions r on r.id=l.revision_id
   cross join lateral jsonb_array_elements(r.document->'items') i where l.project_id=p_project_id and r.number<v_r.number and l.item_id=v_item->>'id' and i.value->>'id'=l.item_id order by r.number desc limit 1;
  v_kind:=case when v_old.requirement_id is null then 'added' when public.brief_requirement_expected(v_item)=public.brief_requirement_expected(v_old.item) then 'unchanged' else 'changed' end;
  select requirement_id into v_req from public.project_brief_requirement_links where revision_id=p_revision_id and item_id=v_item->>'id';
  if v_req is null and v_kind='unchanged' and exists(select 1 from public.requirements where id=v_old.requirement_id and status in ('draft','active')) then v_req:=v_old.requirement_id;end if;
  if v_req is null then
   if not exists(select 1 from public.project_participants pp join public.workspace_members wm on wm.id=pp.workspace_member_id and wm.status='active' where pp.project_id=p_project_id and pp.status='active' and pp.role in ('lead','contributor') and wm.user_id=(v_item->>'ownerProfileId')::uuid) then raise exception 'A recorded responsible person is no longer active in this project; revise the brief assignment first' using errcode='23514';end if;
   select out_requirement_id into v_req from public.create_requirement(p_project_id=>p_project_id,p_workspace_id=>v_r.workspace_id,p_title=>v_item->>'title',p_description=>public.brief_requirement_description(v_item),p_source_ref=>'Brief revision '||v_r.number||' · item '||(v_item->>'id'),p_status=>'draft',p_priority=>v_item->>'priority',p_source_kind=>v_item->>'source',p_owner_profile_id=>(v_item->>'ownerProfileId')::uuid);
   insert into public.requirement_areas(requirement_id,area_id,project_id,workspace_id) select v_req,x::uuid,p_project_id,v_r.workspace_id from jsonb_array_elements_text(coalesce(v_item->'areaIds','[]'::jsonb)) x;
   v_count:=v_count+1;
  end if;
  if v_kind='unchanged' and v_req<>v_old.requirement_id then v_kind:='changed';end if;
  insert into public.project_brief_requirement_links(revision_id,item_id,project_id,requirement_id) values(p_revision_id,v_item->>'id',p_project_id,v_req) on conflict do nothing;
  select status into v_status from public.requirements where id=v_req;
  insert into public.brief_requirement_changes(revision_id,item_id,project_id,kind,previous_requirement_id,requirement_id,previous_item,proposed_item,prepared_content,state,outcome,applied_by,applied_at)
  values(p_revision_id,v_item->>'id',p_project_id,v_kind,v_old.requirement_id,v_req,v_old.item,v_item,public.brief_requirement_expected(v_item),
   case when v_status='active' and ((v_old.requirement_id is null and public.brief_requirement_content(v_req)=public.brief_requirement_expected(v_item)) or (v_req=v_old.requirement_id and public.brief_requirement_content(v_req)=public.brief_requirement_expected(v_old.item))) then 'applied' else 'pending' end,
   case when v_status='active' and v_old.requirement_id is null and public.brief_requirement_content(v_req)=public.brief_requirement_expected(v_item) then 'activated' when v_status='active' and v_req=v_old.requirement_id and public.brief_requirement_content(v_req)=public.brief_requirement_expected(v_old.item) then 'reused' end,
   case when v_status='active' and ((v_old.requirement_id is null and public.brief_requirement_content(v_req)=public.brief_requirement_expected(v_item)) or (v_req=v_old.requirement_id and public.brief_requirement_content(v_req)=public.brief_requirement_expected(v_old.item))) then auth.uid() end,
   case when v_status='active' and ((v_old.requirement_id is null and public.brief_requirement_content(v_req)=public.brief_requirement_expected(v_item)) or (v_req=v_old.requirement_id and public.brief_requirement_content(v_req)=public.brief_requirement_expected(v_old.item))) then now() end);
 end loop;
 insert into public.activity_events(workspace_id,project_id,event_type,actor_profile_id,actor_kind,subject_kind,subject_id,subject_label,payload) values(v_r.workspace_id,p_project_id,'brief.requirements_prepared',auth.uid(),'user','project',p_project_id,'Brief requirement handoff',jsonb_build_object('revision_id',p_revision_id));
 return v_count;
end; $$;

create or replace function public.apply_brief_requirement_change(p_project_id uuid,p_revision_id uuid,p_item_id text,p_expected_token text,p_action text,p_acknowledge boolean default false,p_note text default '')
returns void language plpgsql security definer set search_path='' as $$
#variable_conflict use_column
declare c public.brief_requirement_changes%rowtype;v_ws uuid;v_old public.requirements%rowtype;v_new public.requirements%rowtype;v_manual boolean;v_impact jsonb;begin
 perform 1 from public.projects where id=p_project_id for no key update;
 select workspace_id into v_ws from public.project_briefs where project_id=p_project_id and current_revision_id=p_revision_id and (status='agreed' or public.brief_item_is_eligible(p_project_id,p_revision_id,p_item_id)) for update;
 if v_ws is null or not public.lign_manage_project_brief(p_project_id) or not public.lign_has_capability(p_project_id,v_ws,'requirement.edit') then raise exception 'Current agreed brief and requirement leadership required' using errcode='42501';end if;
 select * into c from public.brief_requirement_changes where revision_id=p_revision_id and item_id=p_item_id and project_id=p_project_id for update;
 if c.kind='removed' and not exists(select 1 from public.project_brief_decisions where revision_id=p_revision_id and decision='agreed') then raise exception 'Retirement requires a fully agreed brief revision' using errcode='23514';end if;
 if c.revision_id is null then raise exception 'Prepare this requirement change first' using errcode='23503';end if;
 if c.state<>'pending' then return;end if;
 perform 1 from public.requirements where id in(c.previous_requirement_id,c.requirement_id) order by id for update;
 if public.brief_requirement_review_token(p_revision_id,p_item_id) is distinct from p_expected_token then raise exception 'Requirements or linked work changed. Reload and review again.' using errcode='PT409';end if;
 select * into v_old from public.requirements where id=c.previous_requirement_id;select * into v_new from public.requirements where id=c.requirement_id;
 v_manual:=(v_old.id is not null and public.brief_requirement_content(v_old.id) is distinct from public.brief_requirement_expected(c.previous_item)) or (v_new.id is not null and c.prepared_content is distinct from public.brief_requirement_content(v_new.id));
 v_impact:=public.brief_requirement_impact(v_old.id);
 if not coalesce(p_acknowledge,false) then raise exception 'Confirm review of this change and any manual edits or linked work' using errcode='23514';end if;
 if length(trim(coalesce(p_note,'')))>3000 or ((v_manual or (v_impact->>'assets')::int+(v_impact->>'assessments')::int+(v_impact->>'proposals')::int>0 or p_action in ('retain','restore') or v_old.status in ('archived','superseded')) and length(trim(coalesce(p_note,'')))=0) then raise exception 'Record a review note for manual edits, linked work or retained requirements' using errcode='22023';end if;
 if c.kind='removed' then
  if p_action not in ('retire','retain') or p_action is null then raise exception 'Confirm retirement or retain independently' using errcode='22023';end if;
  if p_action='retire' and not public.lign_has_capability(p_project_id,v_ws,'requirement.archive') then raise exception 'Requirement archiving access required' using errcode='42501';end if;
  if v_old.status not in ('active','draft') and not(v_old.status='archived' and p_action='retire') and not(v_old.status='superseded' and p_action='retain') then raise exception 'Confirm the existing retirement or retain the independently managed replacement lineage' using errcode='23514';end if;
  update public.brief_requirement_changes set state='applied',outcome=case p_action when 'retire' then 'retired' else 'retained' end,review_note=case when length(trim(coalesce(p_note,'')))=0 then review_note else concat_ws(E'\n\n',nullif(review_note,''),'Reviewed by '||coalesce((select display_name from public.profiles where id=auth.uid()),'Project leadership')||' · '||now()::text||E'\n'||trim(p_note)) end,applied_by=auth.uid(),applied_at=now() where revision_id=p_revision_id and item_id=p_item_id;
  if p_action='retire' and v_old.status in ('active','draft') then perform public.archive_requirement(v_old.id);end if;
 else
  if not exists(select 1 from public.project_participants pp join public.workspace_members wm on wm.id=pp.workspace_member_id and wm.status='active' where pp.project_id=p_project_id and pp.status='active' and pp.role in ('lead','contributor') and wm.user_id=v_new.owner_profile_id) then raise exception 'Assign an active project lead or contributor to this proposed requirement before activation' using errcode='23514';end if;
  if p_action not in ('activate','restore') or p_action is null or v_new.status not in ('draft','active') then raise exception 'Choose a current proposed requirement to activate' using errcode='23514';end if;
  if c.previous_requirement_id is distinct from c.requirement_id and v_old.id is not null and v_old.status not in ('draft','active') and p_action<>'restore' then raise exception 'The source requirement was archived or superseded independently. Resolve its lineage before applying this replacement.' using errcode='23514';end if;
  update public.brief_requirement_changes set state='applied',outcome=case when requirement_id=previous_requirement_id then 'reused' else 'activated' end,review_note=case when length(trim(coalesce(p_note,'')))=0 then review_note else concat_ws(E'\n\n',nullif(review_note,''),'Reviewed by '||coalesce((select display_name from public.profiles where id=auth.uid()),'Project leadership')||' · '||now()::text||E'\n'||trim(p_note)) end,applied_by=auth.uid(),applied_at=now() where revision_id=p_revision_id and item_id=p_item_id;
  if v_new.status='draft' then perform public.edit_requirement(p_requirement_id=>v_new.id,p_status=>'active',p_priority=>null);end if;
  if v_old.id is not null and v_old.id<>v_new.id and v_old.status in ('draft','active') then perform public.supersede_requirement(v_old.id,v_new.id);end if;
 end if;
 insert into public.activity_events(workspace_id,project_id,event_type,actor_profile_id,actor_kind,subject_kind,subject_id,subject_label,payload) values(v_ws,p_project_id,'brief.requirement_change_applied',auth.uid(),'user','project',p_project_id,'Brief requirement change',jsonb_build_object('revision_id',p_revision_id,'item_id',p_item_id,'action',p_action));
end; $$;

create or replace function public.activate_accepted_brief_item(p_project_id uuid,p_revision_id uuid,p_item_id text,p_expected_token text,p_acknowledge boolean,p_note text default '')
returns uuid language plpgsql security definer set search_path='' as $$
#variable_conflict use_column
declare b public.project_briefs%rowtype;r public.project_brief_revisions%rowtype;v public.brief_item_decisions%rowtype;d public.project_brief_decisions%rowtype;c public.brief_requirement_changes%rowtype;v_status text;v_previous record;v_impact jsonb;begin
 perform 1 from public.projects where id=p_project_id for no key update;select * into b from public.project_briefs where project_id=p_project_id for update;
 select * into r from public.project_brief_revisions where id=p_revision_id and project_id=p_project_id;
 if b.current_revision_id is distinct from r.id or r.id is null or b.status='agreed' or not public.lign_manage_project_brief(p_project_id) or not public.lign_has_capability(p_project_id,b.workspace_id,'requirement.create') or not public.lign_has_capability(p_project_id,b.workspace_id,'requirement.edit') then raise exception 'Current partial brief and requirement leadership required' using errcode='42501';end if;
 if not coalesce(p_acknowledge,false) or not public.brief_item_is_eligible(p_project_id,r.id,p_item_id) then raise exception 'Confirm review of an accepted item with accepted dependencies' using errcode='23514';end if;
 select l.requirement_id,x.value as item into v_previous from public.project_brief_requirement_links l join public.project_brief_revisions br on br.id=l.revision_id cross join lateral jsonb_array_elements(br.document->'items') x where l.project_id=p_project_id and l.item_id=p_item_id and br.number<r.number and x.value->>'id'=l.item_id order by br.number desc limit 1;
 perform 1 from public.requirements where id=v_previous.requirement_id for update;
 perform 1 from public.version_requirement_assessments where requirement_id=v_previous.requirement_id order by id for update;
 perform 1 from public.requirement_design_assets where requirement_id=v_previous.requirement_id order by design_asset_id for update;
 if public.brief_item_activation_token(p_project_id,r.id,p_item_id) is distinct from p_expected_token then raise exception 'The accepted scope or existing requirement changed. Reload before activating.' using errcode='PT409';end if;
 v_impact:=public.brief_requirement_impact(v_previous.requirement_id);
 if length(trim(coalesce(p_note,'')))>3000 or ((v_previous.requirement_id is not null and public.brief_requirement_content(v_previous.requirement_id) is distinct from public.brief_requirement_expected(v_previous.item) or (v_impact->>'assets')::int+(v_impact->>'assessments')::int+(v_impact->>'proposals')::int>0 or exists(select 1 from public.requirements where id=v_previous.requirement_id and status in ('archived','superseded'))) and length(trim(coalesce(p_note,'')))=0) then raise exception 'Record a review note for manual edits, linked work or restored lineage' using errcode='22023';end if;
 select * into v from public.brief_item_decisions where revision_id=r.id and item_id=p_item_id order by sequence desc limit 1;
 if v.id is null then
 select * into d from public.project_brief_decisions where revision_id=r.id and decision='agreed';
 if d.id is null then raise exception 'An explicit item decision is required' using errcode='23514';end if;
 insert into public.brief_item_decisions(project_id,revision_id,item_id,sequence,decision,fingerprint,note,actor_id,recorded_by,origin,source_whole_decision_id,decided_at) values(p_project_id,r.id,p_item_id,1,'agreed',public.brief_item_fingerprint(r.document,r.attachments,p_item_id),d.comment,d.actor_id,auth.uid(),'whole',d.id,d.created_at) returning * into v;end if;
 perform public.prepare_single_accepted_brief_item(p_project_id,r.id,p_item_id);
 select * into c from public.brief_requirement_changes where revision_id=r.id and item_id=p_item_id;
 if c.state='pending' then
 select status into v_status from public.requirements where id=c.previous_requirement_id;
 perform public.apply_brief_requirement_change(p_project_id,r.id,p_item_id,public.brief_requirement_review_token(r.id,p_item_id),case when v_status in ('archived','superseded') then 'restore' else 'activate' end,true,p_note);end if;
 if not exists(select 1 from public.requirements where id=c.requirement_id and status='active') then raise exception 'The linked requirement was independently retired; request a new revision before restoring it' using errcode='23514';end if;
 insert into public.brief_item_activation_evidence(revision_id,item_id,project_id,requirement_id,decision_id,fingerprint,review_note,activated_by) values(r.id,p_item_id,p_project_id,c.requirement_id,v.id,v.fingerprint,trim(coalesce(p_note,'')),auth.uid()) on conflict do nothing;
 return c.requirement_id;end; $$;

revoke all on function public.preserve_brief_item_evidence(),public.validate_brief_dependencies(jsonb),public.brief_item_closure(jsonb,text),public.brief_item_fingerprint(jsonb,jsonb,text),public.brief_partial_working_package(uuid),public.brief_item_is_accepted(uuid,uuid,text,boolean),public.brief_item_is_eligible(uuid,uuid,text),public.carry_brief_item_agreements(),public.record_whole_brief_item_agreements(),public.brief_item_activation_token(uuid,uuid,text),public.prepare_single_accepted_brief_item(uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.get_brief_item_agreements(uuid,uuid),public.decide_brief_item(uuid,uuid,text,integer,text,text,text,boolean),public.submit_partial_brief_review(uuid,uuid,bigint,text),public.activate_accepted_brief_item(uuid,uuid,text,text,boolean,text) from public,anon,authenticated;
grant execute on function public.get_brief_item_agreements(uuid,uuid),public.decide_brief_item(uuid,uuid,text,integer,text,text,text,boolean),public.submit_partial_brief_review(uuid,uuid,bigint,text),public.activate_accepted_brief_item(uuid,uuid,text,text,boolean,text) to authenticated,service_role;
