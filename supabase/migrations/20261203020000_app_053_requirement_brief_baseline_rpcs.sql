create or replace function public.requirement_acceptance_text(p_description text)
returns text language sql immutable set search_path='' as $$
 select coalesce(substring(coalesce(p_description,'') from E'(?s)(?:^|\\n\\n)Acceptance: (.*?)(?:\\n\\nAreas at agreement:.*|$)'),''); $$;

create or replace function public.requirement_as_brief_item(p_requirement_id uuid,p_item_id text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r public.requirements%rowtype;v_owner uuid;v_areas jsonb;v_detail text;begin
 select * into r from public.requirements where id=p_requirement_id;
 if r.id is null or r.parent_requirement_id is not null then raise exception 'Choose a root requirement' using errcode='23514';end if;
 if length(r.title)>200 then raise exception 'Use a requirement title of 200 characters or less before including it in the brief' using errcode='23514';end if;
 v_owner:=r.owner_profile_id;
 if v_owner is null then select wm.user_id into v_owner from public.project_participants p join public.workspace_members wm on wm.id=p.workspace_member_id and wm.status='active' where p.project_id=r.project_id and p.status='active' and p.role in ('lead','contributor') order by case p.role when 'lead' then 0 else 1 end,p.id limit 1;end if;
 select coalesce(jsonb_agg(area_id::text order by area_id),'[]'::jsonb) into v_areas from public.requirement_areas where requirement_id=r.id;
 v_detail:=regexp_replace(coalesce(r.description,''),E'(?s)(?:^|\\n\\n)(?:Kind:|Applies to:|Acceptance:|Areas at agreement:).*$', '');
 return jsonb_build_object('id',p_item_id,'title',r.title,'detail',v_detail,'kind',case when coalesce(r.description,'') ~ E'(^|\\n\\n)Kind: preference(\\n|$)' then 'preference' else 'mandatory' end,'priority',coalesce(r.priority,'medium'),
 'source',case when r.source_kind in ('client','consultant','internal_team') then r.source_kind else 'other' end,'areaIds',v_areas,'dependencyIds','[]'::jsonb,
 'acceptance',public.requirement_acceptance_text(r.description),'appliesTo','Whole project','ownerProfileId',coalesce(v_owner::text,''),'resolution','');
end; $$;

create or replace function public.include_requirement_in_brief(p_requirement_id uuid,p_expected_version bigint,p_initial_document jsonb default null)
returns bigint language plpgsql security definer set search_path='' as $$
declare r public.requirements%rowtype;b public.project_briefs%rowtype;s public.requirement_brief_sources%rowtype;v_doc jsonb;v_item jsonb;v_id text;v_version bigint;begin
 select * into r from public.requirements where id=p_requirement_id;
 perform 1 from public.projects where id=r.project_id for no key update;
 select * into r from public.requirements where id=p_requirement_id for update;
 if r.id is null or not public.lign_manage_project_brief(r.project_id) or not public.lign_has_capability(r.project_id,r.workspace_id,'requirement.edit') then raise exception 'Project leadership and requirement editing access required' using errcode='42501';end if;
 if r.status not in ('draft','active') or r.parent_requirement_id is not null then raise exception 'Include an active or draft root requirement' using errcode='23514';end if;
 select * into b from public.project_briefs where project_id=r.project_id for update;
 if b.id is not null and b.status<>'draft' then raise exception 'Start a new brief revision before including this requirement' using errcode='23514';end if;
 if p_expected_version is distinct from coalesce(b.edit_version,0) then raise exception 'The brief changed. Reload before including this requirement.' using errcode='PT409';end if;
 select * into s from public.requirement_brief_sources where requirement_id=r.id;
 v_id:=coalesce(s.item_id,'requirement-'||r.id::text);v_doc:=coalesce(b.document,p_initial_document);
 if v_doc is null then raise exception 'Open the brief to start a draft first' using errcode='23514';end if;
 v_item:=public.requirement_as_brief_item(r.id,v_id);
 if not exists(select 1 from jsonb_array_elements(v_doc->'items') i where i->>'id'=v_id) then v_doc:=jsonb_set(v_doc,'{items}',(v_doc->'items')||jsonb_build_array(v_item));
 else v_doc:=jsonb_set(v_doc,'{items}',(select jsonb_agg(case when i->>'id'=v_id then v_item else i end order by n) from jsonb_array_elements(v_doc->'items') with ordinality a(i,n)));end if;
 v_version:=public.save_project_brief(r.project_id,v_doc,p_expected_version,b.respondent_participant_id);
 insert into public.requirement_brief_sources(requirement_id,project_id,workspace_id,item_id,included_by) values(r.id,r.project_id,r.workspace_id,v_id,auth.uid()) on conflict(requirement_id) do nothing;
 return v_version;
end; $$;

-- Draft source edits follow the existing requirement. Agreement revisions stay immutable.
create or replace function public.sync_requirement_brief_source(p_requirement_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare s public.requirement_brief_sources%rowtype;b public.project_briefs%rowtype;v_item jsonb;v_old jsonb;v_doc jsonb;begin
 select * into s from public.requirement_brief_sources where requirement_id=p_requirement_id;
 if not found then return;end if;
 select * into b from public.project_briefs where project_id=s.project_id and status='draft' for update;
 if not found then return;end if;
 select i into v_old from jsonb_array_elements(b.document->'items') i where i->>'id'=s.item_id;
 if v_old is null then return;end if;
 v_item:=public.requirement_as_brief_item(s.requirement_id,s.item_id);
 v_item:=v_item||jsonb_build_object('dependencyIds',coalesce(v_old->'dependencyIds','[]'::jsonb));
 v_doc:=jsonb_set(b.document,'{items}',(select jsonb_agg(case when i->>'id'=s.item_id then v_item else i end order by n) from jsonb_array_elements(b.document->'items') with ordinality a(i,n)));
 v_doc:=public.enrich_project_brief_areas(s.project_id,v_doc);
 if v_doc=b.document then return;end if;
 perform public.validate_project_brief_document(v_doc);
 update public.project_briefs set document=v_doc,edit_version=edit_version+1,updated_at=now() where id=b.id;
 insert into public.activity_events(workspace_id,project_id,event_type,actor_profile_id,actor_kind,subject_kind,subject_id,subject_label)
 values(s.workspace_id,s.project_id,'brief.saved',auth.uid(),case when auth.uid() is null then 'system' else 'user' end,'project',s.project_id,'Brief requirements updated');
end; $$;
create or replace function public.sync_requirement_brief_source_trigger()
returns trigger language plpgsql security definer set search_path='' as $$begin
 if tg_table_name='requirements' then
  if public.brief_requirement_content(new.id) is distinct from public.brief_requirement_content(old.id) or (new.title,new.description,new.owner_profile_id,new.priority,new.source_kind) is distinct from (old.title,old.description,old.owner_profile_id,old.priority,old.source_kind) then perform public.sync_requirement_brief_source(new.id);end if;
 else perform public.sync_requirement_brief_source(case when tg_op='DELETE' then old.requirement_id else new.requirement_id end);end if;
 return null;end; $$;
create trigger requirement_brief_source_sync after update on public.requirements for each row execute function public.sync_requirement_brief_source_trigger();
create trigger requirement_area_brief_source_sync after insert or update or delete on public.requirement_areas for each row execute function public.sync_requirement_brief_source_trigger();

create or replace function public.capture_requirement_brief_baseline()
returns trigger language plpgsql security definer set search_path='' as $$declare s record;v_item jsonb;begin
 for s in select * from public.requirement_brief_sources where project_id=new.project_id loop
  select i into v_item from jsonb_array_elements(new.document->'items') i where i->>'id'=s.item_id;
  if v_item is null then continue;end if;
  insert into public.requirement_brief_baselines(revision_id,item_id,project_id,workspace_id,requirement_id,approved_item,source_content)
   values(new.id,s.item_id,new.project_id,new.workspace_id,s.requirement_id,v_item,public.brief_requirement_content(s.requirement_id));
  insert into public.project_brief_requirement_links(revision_id,item_id,project_id,requirement_id) values(new.id,s.item_id,new.project_id,s.requirement_id) on conflict do nothing;
 end loop;return new;end; $$;
create trigger requirement_brief_baseline_capture after insert on public.project_brief_revisions for each row execute function public.capture_requirement_brief_baseline();

create or replace function public.register_requirement_brief_source()
returns trigger language plpgsql security definer set search_path='' as $$begin
 delete from public.requirement_brief_sources where (project_id=new.project_id and item_id=new.item_id and requirement_id<>new.requirement_id) or (requirement_id=new.requirement_id and item_id<>new.item_id);
 insert into public.requirement_brief_sources(requirement_id,project_id,workspace_id,item_id,included_by)
 select new.requirement_id,new.project_id,r.workspace_id,new.item_id,auth.uid() from public.requirements r where r.id=new.requirement_id on conflict do nothing;
 insert into public.requirement_brief_baselines(revision_id,item_id,project_id,workspace_id,requirement_id,approved_item,source_content)
 select new.revision_id,new.item_id,new.project_id,b.workspace_id,new.requirement_id,i,public.brief_requirement_expected(i) from public.project_brief_revisions b cross join lateral jsonb_array_elements(b.document->'items') i where b.id=new.revision_id and i->>'id'=new.item_id on conflict do nothing;
 return new;end; $$;
create trigger requirement_brief_source_register after insert on public.project_brief_requirement_links for each row execute function public.register_requirement_brief_source();

create or replace function public.get_requirement_brief_baselines(p_project_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$declare v_ws uuid;begin
 select workspace_id into v_ws from public.projects where id=p_project_id;
 if v_ws is null or not public.lign_has_capability(p_project_id,v_ws,'requirement.view') then raise exception 'Requirement access required' using errcode='42501';end if;
 return coalesce((select jsonb_agg(jsonb_build_object('requirementId',q.id,'itemId',coalesce(s.item_id,b.item_id),
 'included',exists(select 1 from public.project_briefs p cross join lateral jsonb_array_elements(p.document->'items') i where p.project_id=p_project_id and i->>'id'=s.item_id),
 'revisionId',b.revision_id,'revisionNumber',r.number,'agreed',case when b.revision_id is null then false else public.brief_item_is_accepted(p_project_id,b.revision_id,coalesce(s.item_id,b.item_id),false) end,
 'eligible',case when b.revision_id is null or b.revision_id is distinct from (select current_revision_id from public.project_briefs where project_id=p_project_id) then false else public.brief_item_is_eligible(p_project_id,b.revision_id,coalesce(s.item_id,b.item_id)) end,
 'applied',b.applied_at is not null,'changed',case when b.revision_id is null then false when b.applied_content is not null then b.applied_content is distinct from public.brief_requirement_content(q.id) else b.source_content is distinct from public.brief_requirement_content(q.id) end,
 'token',md5((coalesce(to_jsonb(b),'{}'::jsonb)||jsonb_build_object('current',public.brief_requirement_content(q.id)))::text)) order by q.id)
 from public.requirements q left join public.requirement_brief_sources s on s.requirement_id=q.id left join lateral(select x.* from public.requirement_brief_baselines x join public.project_brief_revisions br on br.id=x.revision_id where x.requirement_id=q.id order by br.number desc limit 1)b on true left join public.project_brief_revisions r on r.id=b.revision_id where q.project_id=p_project_id and (s.requirement_id is not null or b.revision_id is not null)),'[]'::jsonb);
end; $$;

create or replace function public.apply_requirement_brief_baseline(p_requirement_id uuid,p_revision_id uuid,p_expected_token text,p_note text)
returns void language plpgsql security definer set search_path='' as $$
declare b public.requirement_brief_baselines%rowtype;r public.requirements%rowtype;c public.brief_requirement_changes%rowtype;v_token text;v_item jsonb;begin
 select * into r from public.requirements where id=p_requirement_id;
 perform 1 from public.projects where id=r.project_id for no key update;
 select * into r from public.requirements where id=p_requirement_id for update;
 select * into b from public.requirement_brief_baselines where requirement_id=r.id and revision_id=p_revision_id for update;
 if b.revision_id is null or not public.lign_manage_project_brief(r.project_id) or not public.lign_has_capability(r.project_id,r.workspace_id,'requirement.edit') then raise exception 'Project leadership and requirement editing access required' using errcode='42501';end if;
 if not exists(select 1 from public.project_briefs where project_id=r.project_id and current_revision_id=b.revision_id) or not public.brief_item_is_eligible(r.project_id,b.revision_id,b.item_id) then raise exception 'This saved requirement must be agreed before activation' using errcode='23514';end if;
 v_token:=md5((to_jsonb(b)||jsonb_build_object('current',public.brief_requirement_content(r.id)))::text);
 if v_token is distinct from p_expected_token then raise exception 'The requirement changed. Reload before applying the agreed baseline.' using errcode='PT409';end if;
 if length(trim(coalesce(p_note,''))) not between 1 and 3000 then raise exception 'Record a review note before applying this baseline' using errcode='23514';end if;
 v_item:=b.approved_item;
 if exists(select 1 from public.project_briefs where project_id=r.project_id and status='agreed' and current_revision_id=b.revision_id) then perform public.prepare_brief_requirement_changes(r.project_id,b.revision_id);
 else perform public.prepare_single_accepted_brief_item(r.project_id,b.revision_id,b.item_id);end if;
 perform public.edit_requirement(p_requirement_id=>r.id,p_title=>v_item->>'title',p_description=>public.brief_requirement_description(v_item),p_priority=>v_item->>'priority',p_source_kind=>case when (case when r.source_kind in ('client','consultant','internal_team') then r.source_kind else 'other' end)=v_item->>'source' then r.source_kind else v_item->>'source' end,p_owner_profile_id=>(v_item->>'ownerProfileId')::uuid);
 perform public.set_requirement_areas(r.id,array(select jsonb_array_elements_text(coalesce(v_item->'areaIds','[]'::jsonb)))::uuid[]);
 select * into c from public.brief_requirement_changes where revision_id=b.revision_id and item_id=b.item_id;
 if c.state='pending' then perform public.apply_brief_requirement_change(r.project_id,b.revision_id,b.item_id,public.brief_requirement_review_token(b.revision_id,b.item_id),'activate',true,p_note);end if;
 if (select status from public.requirements where id=r.id)='draft' then perform public.edit_requirement(p_requirement_id=>r.id,p_status=>'active',p_priority=>null);end if;
 update public.requirement_brief_baselines set applied_content=public.brief_requirement_content(r.id),applied_by=auth.uid(),applied_at=now() where revision_id=b.revision_id and item_id=b.item_id;
end; $$;

-- Backfill provenance only. Never manufacture agreement or change existing requirements.
insert into public.requirement_brief_sources(requirement_id,project_id,workspace_id,item_id,included_by)
 with latest_item as(select distinct on(l.project_id,l.item_id) l.*,r.workspace_id,r.created_by_profile_id,b.number from public.project_brief_requirement_links l join public.requirements r on r.id=l.requirement_id join public.project_brief_revisions b on b.id=l.revision_id order by l.project_id,l.item_id,b.number desc),
 canonical as(select distinct on(requirement_id) * from latest_item order by requirement_id,number desc)
 select requirement_id,project_id,workspace_id,item_id,created_by_profile_id from canonical on conflict do nothing;
insert into public.requirement_brief_baselines(revision_id,item_id,project_id,workspace_id,requirement_id,approved_item,source_content,applied_content,applied_by,applied_at)
 select l.revision_id,l.item_id,l.project_id,r.workspace_id,l.requirement_id,i,public.brief_requirement_expected(i),case when c.state='applied' and public.brief_requirement_content(r.id)=c.prepared_content then c.prepared_content end,case when c.state='applied' and public.brief_requirement_content(r.id)=c.prepared_content then c.applied_by end,case when c.state='applied' and public.brief_requirement_content(r.id)=c.prepared_content then c.applied_at end
 from public.project_brief_requirement_links l join public.requirements r on r.id=l.requirement_id join public.project_brief_revisions b on b.id=l.revision_id cross join lateral jsonb_array_elements(b.document->'items') i left join public.brief_requirement_changes c on c.revision_id=l.revision_id and c.item_id=l.item_id where i->>'id'=l.item_id on conflict do nothing;

revoke all on function public.requirement_acceptance_text(text),public.requirement_as_brief_item(uuid,text),public.sync_requirement_brief_source(uuid),public.sync_requirement_brief_source_trigger(),public.capture_requirement_brief_baseline(),public.register_requirement_brief_source() from public,anon,authenticated;
revoke all on function public.include_requirement_in_brief(uuid,bigint,jsonb),public.get_requirement_brief_baselines(uuid),public.apply_requirement_brief_baseline(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.include_requirement_in_brief(uuid,bigint,jsonb),public.get_requirement_brief_baselines(uuid),public.apply_requirement_brief_baseline(uuid,uuid,text,text) to authenticated,service_role;

create or replace function public.preserve_requirement_brief_baseline()
returns trigger language plpgsql set search_path='' as $$begin
 if tg_op='DELETE' then raise exception 'Brief requirement evidence is immutable' using errcode='23514';end if;
 if (new.revision_id,new.item_id,new.project_id,new.workspace_id,new.requirement_id,new.approved_item,new.source_content) is distinct from (old.revision_id,old.item_id,old.project_id,old.workspace_id,old.requirement_id,old.approved_item,old.source_content) then raise exception 'Brief requirement evidence is immutable' using errcode='23514';end if;
 return new;end; $$;
create trigger requirement_brief_baseline_immutable before update or delete on public.requirement_brief_baselines for each row execute function public.preserve_requirement_brief_baseline();
revoke all on function public.preserve_requirement_brief_baseline() from public,anon,authenticated;

create or replace function public.sync_draft_requirement_sources()
returns trigger language plpgsql security definer set search_path='' as $$declare r record;begin
 if new.status='draft' and old.status<>'draft' then for r in select requirement_id from public.requirement_brief_sources where project_id=new.project_id loop perform public.sync_requirement_brief_source(r.requirement_id);end loop;end if;
 return new;end; $$;
create trigger requirement_brief_draft_sync after update of status on public.project_briefs for each row execute function public.sync_draft_requirement_sources();
create or replace function public.guard_linked_requirement_activation()
returns trigger language plpgsql security definer set search_path='' as $$begin
 if old.status<>'active' and new.status='active' and exists(select 1 from public.requirement_brief_sources where requirement_id=new.id)
 and not exists(select 1 from public.requirement_brief_baselines b join public.project_briefs p on p.project_id=b.project_id and p.current_revision_id=b.revision_id where b.requirement_id=new.id and public.brief_item_is_eligible(b.project_id,b.revision_id,b.item_id)) then raise exception 'Agree this linked requirement in the brief before activating it' using errcode='23514';end if;
 return new;end; $$;
create trigger requirement_brief_activation before update of status on public.requirements for each row execute function public.guard_linked_requirement_activation();
revoke all on function public.sync_draft_requirement_sources(),public.guard_linked_requirement_activation() from public,anon,authenticated;

notify pgrst, 'reload schema';
