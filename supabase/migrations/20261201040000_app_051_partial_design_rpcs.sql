create or replace function public.brief_partial_proposal_scope(p_project_id uuid,p_revision_id uuid,p_document jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
#variable_conflict use_column
declare b public.project_briefs%rowtype;r public.project_brief_revisions%rowtype;ids jsonb;begin
 select * into r from public.project_brief_revisions where id=p_revision_id and project_id=p_project_id;
 if r.id is null then raise exception 'Choose a valid agreed or accepted partial brief baseline' using errcode='23514';end if;
 if exists(select 1 from public.project_brief_decisions where revision_id=r.id and decision='agreed') then return null;end if;
 select * into b from public.project_briefs where project_id=p_project_id;
 if b.current_revision_id is distinct from r.id or jsonb_array_length(p_document->'requirementIds')=0 then raise exception 'Select activated accepted requirements from the current partial brief' using errcode='23514';end if;
 if exists(select 1 from jsonb_array_elements_text(p_document->'requirementIds') q where not exists(select 1 from public.brief_item_activation_evidence e join public.requirements req on req.id=e.requirement_id where e.project_id=p_project_id and e.revision_id=r.id and e.requirement_id=q::uuid and req.status='active' and public.brief_item_is_eligible(p_project_id,r.id,e.item_id))) then raise exception 'Partial proposals can only include activated accepted requirements with accepted dependencies' using errcode='23514';end if;
 if exists(select 1 from jsonb_array_elements_text(p_document->'referenceIds') q where not exists(select 1 from jsonb_array_elements(coalesce(r.document->'referenceSelection','[]')) ref where ref->>'id'=q)) then raise exception 'Use references included in this accepted brief context' using errcode='23514';end if;
 select jsonb_agg(distinct i->>'id') into ids from public.brief_item_activation_evidence e cross join lateral jsonb_array_elements(public.brief_item_closure(r.document,e.item_id)) i where e.revision_id=r.id and e.requirement_id in(select q::uuid from jsonb_array_elements_text(p_document->'requirementIds') q);
 return jsonb_build_object('enabled',true,'itemIds',ids,'requirementIds',p_document->'requirementIds','excludedCount',(select count(*) from jsonb_array_elements(r.document->'items') i where i->>'kind' in ('mandatory','preference') and not(ids ? (i->>'id'))),'decisions',(select jsonb_agg(to_jsonb(d) order by d.item_id) from public.brief_item_decisions d where d.revision_id=r.id and ids ? d.item_id and d.sequence=(select max(x.sequence) from public.brief_item_decisions x where x.revision_id=d.revision_id and x.item_id=d.item_id)));
end; $$;
create or replace function public.save_project_proposal(p_project_id uuid,p_document jsonb,p_brief_revision_id uuid,p_respondent_id uuid,p_expected_version bigint)
returns bigint language plpgsql security definer set search_path=''
as $$
#variable_conflict use_column
declare v public.project_proposals%rowtype;v_ws uuid;v_version bigint;begin
 select workspace_id into v_ws from public.projects where id=p_project_id for no key update;
 if not public.lign_prepare_proposal(p_project_id) then raise exception 'Internal project team access required' using errcode='42501';end if;

 select * into v from public.project_proposals where project_id=p_project_id for update;
 if (v.id is null and p_expected_version is distinct from 0) or (v.id is not null and p_expected_version is distinct from v.edit_version) then raise exception 'The proposal changed. Reload before saving.' using errcode='PT409';end if;
 if v.id is not null and v.status<>'draft' then raise exception 'Return to a proposal draft before editing' using errcode='23514';end if;
 if p_respondent_id is not null and public.lign_brief_respondent_user(p_respondent_id,p_project_id) is null then raise exception 'Choose an active project approver' using errcode='23503';end if;
 p_document:=public.validate_proposal_document(p_project_id,p_document);
 perform public.brief_partial_proposal_scope(p_project_id,p_brief_revision_id,p_document);
 if v.id is null then insert into public.project_proposals(project_id,workspace_id,brief_revision_id,document,respondent_id,created_by) values(p_project_id,v_ws,p_brief_revision_id,p_document,p_respondent_id,auth.uid()) returning id,edit_version into v.id,v_version;
 else update public.project_proposals set brief_revision_id=p_brief_revision_id,document=p_document,respondent_id=p_respondent_id,edit_version=edit_version+1,updated_at=now() where id=v.id returning edit_version into v_version;end if;
 perform public.planning_event(p_project_id,'proposal.saved',v.id);return v_version;end; $$;
create or replace function public.snapshot_project_proposal(p_proposal_id uuid)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
#variable_conflict use_column
declare v public.project_proposals%rowtype;s jsonb;scope jsonb;begin
 select * into v from public.project_proposals where id=p_proposal_id;
 scope:=public.brief_partial_proposal_scope(v.project_id,v.brief_revision_id,v.document);
 select jsonb_build_object('brief',(select to_jsonb(r)||jsonb_build_object('decision',to_jsonb(d)) from public.project_brief_revisions r left join public.project_brief_decisions d on d.revision_id=r.id and d.decision='agreed' where r.id=v.brief_revision_id),
 'references',(select coalesce(jsonb_agg(public.reference_card_snapshot(x::uuid) order by x),'[]'::jsonb) from jsonb_array_elements_text(v.document->'referenceIds') x),
 'requirements',(select coalesce(jsonb_agg(to_jsonb(r)||jsonb_build_object('areas',(select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'path',a.path) order by a.path),'[]'::jsonb) from public.requirement_areas ra join public.project_area_paths(v.project_id) a on a.id=ra.area_id where ra.requirement_id=coalesce(r.parent_requirement_id,r.id))) order by r.code),'[]'::jsonb) from public.requirements r where r.id in(select x::uuid from jsonb_array_elements_text(v.document->'requirementIds') x) and r.project_id=v.project_id),
 'files',(select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'path',f.storage_path,'name',f.name,'mime',f.mime_type,'size',f.size_bytes) order by f.created_at,f.id),'[]'::jsonb) from public.planning_files f where f.proposal_id=v.id and f.registered_at is not null and f.removed_at is null)) into s;
 if s->'brief'='null'::jsonb or octet_length(s::text)>5000000 then raise exception 'Choose a valid agreed brief and reduce this proposal package below 5 MB of metadata' using errcode='23514';end if;
 if scope is not null then
 s:=s||jsonb_build_object('partialBriefScope',scope);
 s:=jsonb_set(s,'{brief,document,items}',(select coalesce(jsonb_agg(i),'[]'::jsonb) from jsonb_array_elements(s->'brief'->'document'->'items') i where i->>'kind' not in ('mandatory','preference') or (scope->'itemIds') ? (i->>'id')));end if;
 return s;end; $$;
create or replace function public.lign_project_has_partial_brief(p_project_id uuid)
returns boolean language sql stable security definer set search_path='' as $$ select exists(select 1 from public.project_briefs b cross join lateral jsonb_array_elements(b.document->'items') i where b.project_id=p_project_id and public.brief_item_is_eligible(p_project_id,b.current_revision_id,i->>'id')); $$;
create or replace function public.lign_project_has_full_design_scope(p_project_id uuid)
returns boolean language sql stable security definer set search_path='' as $$ select exists(select 1 from public.proposal_revisions r join public.proposal_decisions d on d.revision_id=r.id join public.project_brief_decisions bd on bd.revision_id=r.brief_revision_id and bd.decision='agreed' where r.project_id=p_project_id and d.decision='accepted' and not coalesce((r.snapshot->'partialBriefScope'->>'enabled')::boolean,false)); $$;
create or replace function public.lign_project_ready_for_design(p_project_id uuid)
returns boolean language sql stable security definer set search_path='' as $$ select public.lign_project_has_full_design_scope(p_project_id) or exists(select 1 from public.proposal_revisions r join public.proposal_decisions d on d.revision_id=r.id where r.project_id=p_project_id and d.decision='accepted' and r.snapshot->'partialBriefScope'->>'enabled'='true'); $$;
CREATE OR REPLACE FUNCTION public.get_project_proposal(p_project_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$ declare v public.project_proposals%rowtype;v_ws uuid;v_team boolean;v_current public.proposal_revisions%rowtype;begin
 select workspace_id into v_ws from public.projects where id=p_project_id;
 if v_ws is null or not public.lign_has_capability(p_project_id,v_ws,'project.view') then raise exception 'Project access required' using errcode='42501';end if;
 select * into v from public.project_proposals where project_id=p_project_id;
 select * into v_current from public.vp_read_proposal_revisions proposal_revisions where id=v.current_revision_id;
 v_team:=public.lign_prepare_proposal(p_project_id);
 return jsonb_build_object('briefReady',(public.lign_project_has_agreed_brief(p_project_id) or public.lign_project_has_partial_brief(p_project_id)),'designReady',public.lign_project_ready_for_design(p_project_id),
 'canPrepare',v_team,'canReview',v_team and public.lign_manage_project_brief(p_project_id) and v.created_by is distinct from auth.uid(),'canManage',public.lign_manage_project_brief(p_project_id),
 'canRespond',v.status='awaiting_acceptance' and public.lign_brief_respondent_user(v_current.respondent_id,p_project_id)=auth.uid() and v_current.reviewed_by<>auth.uid(),
 'working',case when v_team and v.id is not null then to_jsonb(v) else null end,'status',case when v_team or public.lign_can_read_proposal_revision(v.current_revision_id) then v.status else null end,'currentRevisionId',case when v_team or public.lign_can_read_proposal_revision(v.current_revision_id) then v.current_revision_id else null end,
 'agreedBriefs',case when v_team then (select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'number',r.number,'at',r.created_at,'partial',d.id is null) order by r.number desc),'[]'::jsonb) from public.project_brief_revisions r left join public.project_brief_decisions d on d.revision_id=r.id and d.decision='agreed' where r.project_id=p_project_id and (d.id is not null or (r.id=(select current_revision_id from public.project_briefs where project_id=p_project_id) and public.lign_project_has_partial_brief(p_project_id)))) else '[]'::jsonb end,
 'approvers',case when v_team then (select coalesce(jsonb_agg(jsonb_build_object('id',pp.id,'name',p.display_name) order by p.display_name),'[]'::jsonb) from public.project_participants pp join public.profiles p on p.id=public.lign_brief_respondent_user(pp.id,p_project_id) where pp.project_id=p_project_id and pp.role='approver' and pp.status='active') else '[]'::jsonb end,
 'files',case when v_team then (select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'path',f.storage_path,'name',f.name,'mime',f.mime_type,'size',f.size_bytes) order by f.created_at),'[]'::jsonb) from public.planning_files f where f.proposal_id=v.id and f.registered_at is not null and f.removed_at is null) else '[]'::jsonb end,
 'revisions',(select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'number',r.number,'createdAt',r.created_at,'reviewedBy',p.display_name,'reviewNote',r.review_note,'decision',(select to_jsonb(d)||jsonb_build_object('name',dp.display_name) from public.vp_read_proposal_decisions d join public.profiles dp on dp.id=d.actor_id where d.revision_id=r.id)) order by r.number desc),'[]'::jsonb) from public.vp_read_proposal_revisions r join public.profiles p on p.id=r.reviewed_by where r.project_id=p_project_id));
 end; $function$;
create or replace function public.get_project_journey(p_project_id uuid)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
#variable_conflict use_column
declare v_ws uuid;begin
 select workspace_id into v_ws from public.projects where id=p_project_id;
 if v_ws is null or not public.lign_has_capability(p_project_id,v_ws,'project.view') then raise exception 'Project access required' using errcode='42501'; end if;
 return jsonb_build_object('briefFullyAgreed',public.lign_project_has_agreed_brief(p_project_id),'briefReady',(public.lign_project_has_agreed_brief(p_project_id) or public.lign_project_has_partial_brief(p_project_id)),'designReady',public.lign_project_ready_for_design(p_project_id));end; $$;
create or replace function public.guard_project_design_start()
returns trigger language plpgsql security definer set search_path='' as $$
#variable_conflict use_column
declare r public.proposal_revisions%rowtype;q uuid;begin
 if not public.lign_project_ready_for_design(new.project_id) then raise exception 'Client acceptance of a reviewed proposal is required before detailed design' using errcode='23514';end if;
 if tg_table_name='design_assets' then
 if tg_op='UPDATE' then
 if new.scope_proposal_revision_id is distinct from old.scope_proposal_revision_id or new.accepted_requirement_ids is distinct from old.accepted_requirement_ids or new.project_id is distinct from old.project_id then raise exception 'The accepted design scope is fixed when the asset is created' using errcode='23514';end if;
 elsif new.scope_proposal_revision_id is not null or not public.lign_project_has_full_design_scope(new.project_id) then
 select pr.* into r from public.proposal_revisions pr join public.proposal_decisions d on d.revision_id=pr.id and d.decision='accepted' where pr.id=new.scope_proposal_revision_id and pr.project_id=new.project_id;
 if r.id is null or cardinality(new.accepted_requirement_ids)=0 or cardinality(new.accepted_requirement_ids)<>(select count(distinct x) from unnest(new.accepted_requirement_ids) x) then raise exception 'Choose an accepted proposal and its requirements for this design' using errcode='23514';end if;
 foreach q in array new.accepted_requirement_ids loop
 if not coalesce((r.snapshot->'partialBriefScope'->'requirementIds') ? q::text,false) or not exists(select 1 from public.requirements where id=q and project_id=new.project_id and status='active') then raise exception 'Design scope must use active requirements accepted in this proposal' using errcode='23514';end if;end loop;
 elsif cardinality(new.accepted_requirement_ids)>0 then raise exception 'Choose the accepted proposal for a scoped asset' using errcode='23514';end if;
 end if;return new;end; $$;
create or replace function public.link_partial_design_requirements()
returns trigger language plpgsql security definer set search_path='' as $$
#variable_conflict use_column
begin
 insert into public.requirement_design_assets(requirement_id,design_asset_id,project_id,workspace_id) select q,new.id,new.project_id,new.workspace_id from unnest(new.accepted_requirement_ids) q;
 return new;end; $$;
create trigger design_assets_partial_links after insert on public.design_assets for each row execute function public.link_partial_design_requirements();
create or replace function public.guard_partial_design_requirement_link()
returns trigger language plpgsql security definer set search_path='' as $$
#variable_conflict use_column
declare a public.design_assets%rowtype;begin
 if tg_op in ('UPDATE','DELETE') then select * into a from public.design_assets where id=old.design_asset_id;
 if a.scope_proposal_revision_id is not null and (tg_op='DELETE' or new.design_asset_id is distinct from old.design_asset_id or new.requirement_id is distinct from old.requirement_id) then raise exception 'Accepted scope links are fixed for this design' using errcode='23514';end if;end if;
 if tg_op<>'DELETE' then select * into a from public.design_assets where id=new.design_asset_id;
 if a.scope_proposal_revision_id is not null and not(new.requirement_id=any(a.accepted_requirement_ids)) then raise exception 'This requirement is outside the accepted design scope' using errcode='23514';end if;return new;end if;return old;end; $$;
create trigger requirement_design_assets_partial_scope before insert or update or delete on public.requirement_design_assets for each row execute function public.guard_partial_design_requirement_link();
create or replace function public.get_partial_design_scopes(p_project_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
#variable_conflict use_column
declare ws uuid;begin
 select workspace_id into ws from public.projects where id=p_project_id;
 if ws is null or not public.lign_has_capability(p_project_id,ws,'asset.create') then raise exception 'Project access required' using errcode='42501';end if;
 return jsonb_build_object('fullAllowed',public.lign_project_has_full_design_scope(p_project_id),'scopes',(select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'number',r.number,'requirements',(select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'code',q.code,'title',q.title) order by q.code),'[]') from public.requirements q where q.project_id=p_project_id and q.status='active' and (r.snapshot->'partialBriefScope'->'requirementIds') ? q.id::text)) order by r.number desc),'[]') from public.vp_read_proposal_revisions r join public.vp_read_proposal_decisions d on d.revision_id=r.id and d.decision='accepted' where r.project_id=p_project_id and r.snapshot->'partialBriefScope'->>'enabled'='true'));
end; $$;
create or replace function public.proposal_accepted_source_options(p_project_id uuid,p_brief_revision_id uuid,p_kind text,p_search text default '',p_selected uuid[] default '{}')
returns jsonb language plpgsql stable security definer set search_path='' as $$
#variable_conflict use_column
declare r public.project_brief_revisions%rowtype;rows jsonb;begin
 if not public.lign_prepare_proposal(p_project_id) then raise exception 'Internal proposal access required' using errcode='42501';end if;
 select * into r from public.project_brief_revisions where id=p_brief_revision_id and project_id=p_project_id;
 if r.id is null then raise exception 'Choose a brief baseline' using errcode='23503';end if;
 if exists(select 1 from public.project_brief_decisions where revision_id=r.id and decision='agreed') then return public.proposal_source_options(p_project_id,p_kind,p_search,p_selected);end if;
 if p_kind='requirement' then
 select coalesce(jsonb_agg(jsonb_build_object('id',q.id,'title',q.code||' · '||q.title,'context','Activated accepted requirement') order by q.code),'[]') into rows from public.requirements q where q.project_id=p_project_id and q.status='active' and exists(select 1 from public.brief_item_activation_evidence e where e.revision_id=r.id and e.requirement_id=q.id and public.brief_item_is_eligible(p_project_id,r.id,e.item_id)) and (q.title ilike '%'||left(p_search,200)||'%' or q.id=any(p_selected));
 elsif p_kind='reference' then select coalesce(jsonb_agg(x),'[]') into rows from jsonb_array_elements(public.proposal_source_options(p_project_id,p_kind,p_search,p_selected)) x where exists(select 1 from jsonb_array_elements(coalesce(r.document->'referenceSelection','[]')) ref where ref->>'id'=x->>'id');
 else raise exception 'Choose references or requirements' using errcode='22023';end if;return rows;end; $$;
revoke all on function public.brief_partial_proposal_scope(uuid,uuid,jsonb),public.lign_project_has_partial_brief(uuid),public.lign_project_has_full_design_scope(uuid),public.link_partial_design_requirements(),public.guard_partial_design_requirement_link() from public,anon,authenticated;
revoke all on function public.get_partial_design_scopes(uuid),public.proposal_accepted_source_options(uuid,uuid,text,text,uuid[]) from public,anon,authenticated;
grant execute on function public.get_partial_design_scopes(uuid),public.proposal_accepted_source_options(uuid,uuid,text,text,uuid[]) to authenticated,service_role;
