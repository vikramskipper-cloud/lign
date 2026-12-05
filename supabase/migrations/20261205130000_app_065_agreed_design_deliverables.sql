create function public.normalize_planned_design_deliverables(p_project_id uuid, p_items jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  item jsonb;
  path_snapshot jsonb;
  requirement_snapshot jsonb;
  area_ids uuid[];
  requirement_ids uuid[];
  seen uuid[] := '{}';
  result jsonb := '[]';
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) > 100 then
    raise exception 'Use up to 100 planned design deliverables.' using errcode = '22023';
  end if;
  for item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(item) is distinct from 'object'
       or length(trim(coalesce(item->>'title',''))) not between 1 and 200
       or length(coalesce(item->>'description','')) > 2000
       or coalesce(item->>'signoff','') not in ('client','internal','consultant')
       or jsonb_typeof(coalesce(item->'areaIds','[]')) is distinct from 'array'
       or jsonb_typeof(coalesce(item->'requirementIds','[]')) is distinct from 'array' then
      raise exception 'Give each deliverable a name, a sign-off type, and valid links.' using errcode = '22023';
    end if;
    if item->>'id' is null or (item->>'id')::uuid = any(seen) then
      raise exception 'Each deliverable needs a unique ID.' using errcode = '22023';
    end if;
    seen := array_append(seen, (item->>'id')::uuid);
    area_ids := array(select distinct value::uuid from jsonb_array_elements_text(coalesce(item->'areaIds','[]')) order by 1);
    requirement_ids := array(select distinct value::uuid from jsonb_array_elements_text(coalesce(item->'requirementIds','[]')) order by 1);
    if cardinality(area_ids) > 100 or cardinality(requirement_ids) > 100 then
      raise exception 'Choose up to 100 spaces and requirements per deliverable.' using errcode = '22023';
    end if;
    select coalesce(jsonb_agg(jsonb_build_object('id',path.id,'path',path.path) order by path.path, path.id),'[]')
      into path_snapshot from public.project_area_paths(p_project_id) path
      where path.id = any(area_ids) and not path.archived;
    select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'title',r.title,'code',r.code) order by r.code,r.id),'[]')
      into requirement_snapshot from public.requirements r
      where r.id = any(requirement_ids) and r.project_id = p_project_id and r.status in ('draft','active');
    if jsonb_array_length(path_snapshot) <> cardinality(area_ids) or jsonb_array_length(requirement_snapshot) <> cardinality(requirement_ids) then
      raise exception 'Choose active spaces and requirements from this project.' using errcode = '23514';
    end if;
    result := result || jsonb_build_array(jsonb_build_object(
      'id',(item->>'id')::uuid,'title',trim(item->>'title'),'description',trim(coalesce(item->>'description','')),
      'signoff',item->>'signoff','areaIds',area_ids,'requirementIds',requirement_ids,
      'spaces',path_snapshot,'requirements',requirement_snapshot
    ));
  end loop;
  return result;
end;
$$;

alter function public.validate_proposal_document(uuid,jsonb) rename to validate_proposal_document_app044;
revoke all on function public.validate_proposal_document_app044(uuid,jsonb) from public, anon, authenticated, service_role;
create function public.validate_proposal_document(p_project_id uuid, p_document jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  result jsonb;
begin
  if not public.lign_prepare_proposal(p_project_id) then
    raise exception 'Internal project team access required.' using errcode = '42501';
  end if;
  result := public.validate_proposal_document_app044(p_project_id,p_document);
  if result ? 'deliverables' then
    result := jsonb_set(result,'{deliverables}',public.normalize_planned_design_deliverables(p_project_id,result->'deliverables'));
  elsif exists (select 1 from public.planned_design_deliverables where project_id = p_project_id) then
    raise exception 'Include the agreed deliverables when revising this proposal.' using errcode = '23514';
  end if;
  return result;
end;
$$;

create function public.guard_planned_design_revision()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if (new.snapshot->'partialBriefScope'->>'enabled')::boolean is true and exists (
    select 1 from jsonb_array_elements(coalesce(new.document->'deliverables','[]')) item
    cross join lateral jsonb_array_elements_text(item->'requirementIds') linked(id)
    where not (coalesce(new.snapshot->'partialBriefScope'->'requirementIds','[]') ? linked.id)
  ) then
    raise exception 'Deliverables under a partial proposal can use only the accepted requirement scope.' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger guard_planned_design_revision before insert on public.proposal_revisions
for each row execute function public.guard_planned_design_revision();

create function public.activate_agreed_design_deliverables()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  revision public.proposal_revisions;
begin
  if new.decision <> 'accepted' then return new; end if;
  select * into revision from public.proposal_revisions where id = new.revision_id and project_id = new.project_id;
  if not (revision.document ? 'deliverables') then return new; end if;
  update public.planned_design_deliverables existing set
    removed_at = now(), accepted_revision_id = revision.id, edit_version = edit_version + 1
  where existing.project_id = revision.project_id and existing.removed_at is null
    and not exists (select 1 from jsonb_array_elements(revision.document->'deliverables') item where (item->>'id')::uuid = existing.id);
  insert into public.planned_design_deliverables(id,project_id,workspace_id,accepted_revision_id,scope)
  select (item->>'id')::uuid,revision.project_id,revision.workspace_id,revision.id,item
  from jsonb_array_elements(revision.document->'deliverables') item
  on conflict (id,project_id,workspace_id) do update set
    accepted_revision_id = excluded.accepted_revision_id,
    scope = excluded.scope,
    scope_updated_at = now(),
    removed_at = null,
    edit_version = planned_design_deliverables.edit_version + 1
  where planned_design_deliverables.scope is distinct from excluded.scope or planned_design_deliverables.removed_at is not null;
  return new;
end;
$$;
create trigger activate_agreed_design_deliverables after insert on public.proposal_decisions
for each row execute function public.activate_agreed_design_deliverables();

revoke all on function public.normalize_planned_design_deliverables(uuid,jsonb),
 public.validate_proposal_document(uuid,jsonb), public.guard_planned_design_revision(),
 public.activate_agreed_design_deliverables() from public, anon, authenticated;
grant execute on function public.validate_proposal_document(uuid,jsonb) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.transition_project_proposal(p_project_id uuid, p_expected_version bigint, p_action text, p_note text DEFAULT ''::text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$ declare v public.project_proposals%rowtype;v_revision uuid;v_status text;v_snapshot jsonb;v_doc jsonb;v_user uuid;v_version bigint;begin
 perform 1 from public.projects where id=p_project_id for no key update;
 select * into v from public.project_proposals where project_id=p_project_id for update;
 if v.id is null or not public.lign_prepare_proposal(p_project_id) then raise exception 'Internal project team access required' using errcode='42501';end if;
 if v.edit_version is distinct from p_expected_version then raise exception 'The proposal changed. Reload before continuing.' using errcode='PT409';end if;
 if p_note is null or length(p_note)>5000 then raise exception 'Use a review note up to 5000 characters' using errcode='22023';end if;
 if p_action='submit' and v.status='draft' then
 v_doc:=public.validate_proposal_document(p_project_id,v.document);
 if trim(v_doc->>'summary')='' or trim(v_doc->>'scope')='' or jsonb_array_length(v_doc->'sections')=0 or exists(select 1 from jsonb_array_elements(v_doc->'sections') s where trim(s->>'concept')='') then raise exception 'Add the proposal summary, scope and at least one complete concept section' using errcode='23514';end if;
 v_status:='submitted';
 elsif p_action='return_to_draft' and v.status in ('submitted','awaiting_acceptance') and public.lign_manage_project_brief(p_project_id) then v_status:='draft';
 elsif p_action='revise' and v.status='accepted' then v_status:='draft';
 elsif p_action='request_acceptance' and v.status='submitted' and public.lign_manage_project_brief(p_project_id) then
 if auth.uid()=v.created_by then raise exception 'A different project or inherited leader must review the proposal before client acceptance' using errcode='42501';end if;
 v_user:=public.lign_brief_respondent_user(v.respondent_id,p_project_id);
 if v_user is null or v_user=auth.uid() or v_user=v.created_by then raise exception 'Assign an independent, active project approver before requesting acceptance' using errcode='23514';end if;
 v_doc:=public.validate_proposal_document(p_project_id,v.document);
 update public.project_proposals set document=v_doc where id=v.id;
 v_snapshot:=public.snapshot_project_proposal(v.id);
 if jsonb_array_length(v_snapshot->'files')=0 and jsonb_array_length(v_snapshot->'references')=0 then raise exception 'Attach proposal files or choose reference material before requesting acceptance' using errcode='23514';end if;
 insert into public.proposal_revisions(proposal_id,project_id,workspace_id,number,brief_revision_id,document,snapshot,respondent_id,reviewed_by,review_note)
 values(v.id,v.project_id,v.workspace_id,v.revision_number+1,v.brief_revision_id,v_doc,v_snapshot,v.respondent_id,auth.uid(),trim(p_note)) returning id into v_revision;
 v_status:='awaiting_acceptance';
 else raise exception 'This action requires project leadership at the appropriate proposal stage' using errcode='23514';end if;
 update public.project_proposals set status=v_status,document=coalesce(v_doc,document),edit_version=edit_version+1,updated_at=now(),current_revision_id=case when v_status='draft' then null else coalesce(v_revision,current_revision_id) end,revision_number=revision_number+case when v_revision is null then 0 else 1 end where id=v.id returning edit_version into v_version;
 perform public.planning_event(p_project_id,'proposal.'||p_action,v.id,jsonb_build_object('revision_id',v_revision,'note',p_note));return v_version;end; $function$;

