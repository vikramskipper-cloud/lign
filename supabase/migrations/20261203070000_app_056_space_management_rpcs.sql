-- Preserve space identities while allowing checked draft-only hierarchy changes.
create or replace function public.preserve_project_area_parent()
returns trigger language plpgsql security definer set search_path='' as $$declare v_parent_depth integer:=0;v_height integer;begin
 if (new.id,new.project_id,new.workspace_id) is distinct from (old.id,old.project_id,old.workspace_id) then raise exception 'Space identity is immutable' using errcode='23514';end if;
 if new.parent_area_id is not distinct from old.parent_area_id then return new;end if;
 perform public.assert_project_area_editable(old.project_id);
 if new.archived_at is not null then raise exception 'Choose an active space' using errcode='23514';end if;
 if new.parent_area_id is not null then
  select depth into v_parent_depth from public.project_area_paths(old.project_id) where id=new.parent_area_id and not archived and not old.id=any(ancestor_ids);
  if v_parent_depth is null then raise exception 'Choose an active parent outside this space and its descendants' using errcode='23514';end if;
 end if;
 with recursive children as(select id,1 as depth from public.project_areas where id=old.id union all select a.id,c.depth+1 from public.project_areas a join children c on a.parent_area_id=c.id where c.depth<9)
 select max(depth) into v_height from children;
 if v_parent_depth+v_height>8 then raise exception 'Use at most eight space levels' using errcode='23514';end if;
 return new;end; $$;

create or replace function public.move_project_space(p_area_id uuid,p_parent_id uuid)
returns void language plpgsql security definer set search_path='' as $$declare a public.project_areas%rowtype;begin
 select * into a from public.project_areas where id=p_area_id;
 if a.id is null then raise exception 'Space not found' using errcode='23503';end if;
 perform public.assert_project_area_editable(a.project_id);
 update public.project_areas set parent_area_id=p_parent_id,updated_at=now() where id=a.id and archived_at is null;
 if not found then raise exception 'Choose an active space' using errcode='23514';end if;
 insert into public.activity_events(workspace_id,project_id,event_type,actor_profile_id,actor_kind,subject_kind,subject_id,subject_label,payload)
 values(a.workspace_id,a.project_id,'project.updated',auth.uid(),'user','project',a.project_id,a.name,jsonb_build_object('changed_fields',array['spaces'],'space_id',a.id,'parent_id',p_parent_id));
end; $$;
create or replace function public.reorder_project_spaces(p_project_id uuid,p_area_ids uuid[])
returns void language plpgsql security definer set search_path='' as $$declare v_ws uuid;begin
 v_ws:=public.assert_project_area_editable(p_project_id);
 if p_area_ids is null or cardinality(p_area_ids)<>(select count(distinct x) from unnest(p_area_ids)x) or exists(select 1 from unnest(p_area_ids)x where not exists(select 1 from public.project_areas where id=x and project_id=p_project_id and archived_at is null)) or cardinality(p_area_ids)<>(select count(*) from public.project_areas where project_id=p_project_id and archived_at is null) then raise exception 'Reload the current spaces before reordering' using errcode='PT409';end if;
 update public.project_areas a set sort_order=x.position from unnest(p_area_ids) with ordinality x(id,position) where a.id=x.id;
 insert into public.activity_events(workspace_id,project_id,event_type,actor_profile_id,actor_kind,subject_kind,subject_id,subject_label,payload) values(v_ws,p_project_id,'project.updated',auth.uid(),'user','project',p_project_id,'Space order updated',jsonb_build_object('changed_fields',array['space_order']));
end; $$;
create or replace function public.save_project_space_details(p_area_id uuid,p_area_value numeric default null,p_area_unit text default null,p_dimensions text default '',p_notes text default '')
returns void language plpgsql security definer set search_path='' as $$declare a public.project_areas%rowtype;begin
 select * into a from public.project_areas where id=p_area_id;
 if a.id is null then raise exception 'Space not found' using errcode='23503';end if;
 perform public.assert_project_area_editable(a.project_id);
 if p_dimensions is null or p_notes is null then raise exception 'Check space details' using errcode='22023';end if;
 update public.project_areas set area_value=p_area_value,area_unit=p_area_unit,dimensions=trim(p_dimensions),description=trim(p_notes),updated_at=now() where id=a.id and archived_at is null;
 if not found then raise exception 'Choose an active space' using errcode='23514';end if;
 insert into public.activity_events(workspace_id,project_id,event_type,actor_profile_id,actor_kind,subject_kind,subject_id,subject_label,payload) values(a.workspace_id,a.project_id,'project.updated',auth.uid(),'user','project',a.project_id,a.name,jsonb_build_object('changed_fields',array['space_details'],'space_id',a.id));
end; $$;
create or replace function public.delete_project_space(p_area_id uuid)
returns void language plpgsql security definer set search_path='' as $$declare a public.project_areas%rowtype;r record;b public.project_briefs%rowtype;v_ids uuid[];v_items jsonb;begin
 select * into a from public.project_areas where id=p_area_id;
 if a.id is null then raise exception 'Space not found' using errcode='23503';end if;
 perform public.assert_project_area_editable(a.project_id);
 select * into a from public.project_areas where id=p_area_id for update;
 if a.archived_at is not null then raise exception 'Space already deleted' using errcode='23514';end if;
 -- All moves and the archive are one transaction. Conflicting sibling names
 -- deliberately abort instead of silently renaming or partially deleting.
 update public.project_areas set parent_area_id=a.parent_area_id,updated_at=now() where parent_area_id=a.id and archived_at is null;
 for r in select q.id from public.requirements q join public.requirement_areas x on x.requirement_id=q.id where x.area_id=a.id and q.status in ('active','draft') loop
  select coalesce(array_agg(distinct x),'{}'::uuid[]) into v_ids from (select area_id x from public.requirement_areas where requirement_id=r.id and area_id<>a.id union select a.parent_area_id where a.parent_area_id is not null) ids;
  -- Whole project already covers every remaining area.
  if a.parent_area_id is null then v_ids:='{}';end if;
  perform public.set_requirement_areas(r.id,v_ids);
 end loop;
 select * into b from public.project_briefs where project_id=a.project_id for update;
 if b.id is not null then
  select coalesce(jsonb_agg(case when coalesce(i->'areaIds','[]'::jsonb)?a.id::text then jsonb_set(i,'{areaIds}',case when a.parent_area_id is null then '[]'::jsonb else (select coalesce(jsonb_agg(distinct x),'[]'::jsonb) from (select value x from jsonb_array_elements(i->'areaIds') where value<>to_jsonb(a.id::text) union select to_jsonb(a.parent_area_id::text))ids) end) else i end order by n),'[]'::jsonb) into v_items from jsonb_array_elements(b.document->'items') with ordinality z(i,n);
  if v_items is distinct from b.document->'items' then perform public.save_project_brief(a.project_id,jsonb_set(b.document,'{items}',v_items),b.edit_version,b.respondent_participant_id);end if;
 end if;
 perform public.archive_project_area(a.id);
end; $$;
create or replace function public.get_project_areas(p_project_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$declare v_ws uuid;begin
 select workspace_id into v_ws from public.projects where id=p_project_id;
 if v_ws is null or not public.lign_has_capability(p_project_id,v_ws,'project.view') then raise exception 'Project access required' using errcode='42501';end if;
 return jsonb_build_object('canManage',public.lign_manage_project_brief(p_project_id) and not exists(select 1 from public.project_briefs where project_id=p_project_id and status<>'draft'),
 'areas',(select coalesce(jsonb_agg(to_jsonb(t)||jsonb_build_object('name',a.name,'description',a.description,'area_value',a.area_value,'area_unit',a.area_unit,'dimensions',a.dimensions,'sort_order',a.sort_order) order by a.sort_order,lower(t.path),t.id),'[]'::jsonb) from public.project_area_paths(p_project_id)t join public.project_areas a on a.id=t.id));
end; $$;
-- Every newly saved/requested document includes space details. Historic snapshots
-- remain untouched. The existing validator accepts additional document metadata.
alter function public.enrich_project_brief_areas(uuid,jsonb) rename to enrich_project_brief_areas_app031;
revoke all on function public.enrich_project_brief_areas_app031(uuid,jsonb) from public,anon,authenticated;
create or replace function public.enrich_project_brief_areas(p_project_id uuid,p_document jsonb)
returns jsonb language sql stable security definer set search_path='' as $$
 select public.enrich_project_brief_areas_app031(p_project_id,p_document)||jsonb_build_object('spaces',(select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'parentId',a.parent_area_id,'name',a.name,'path',p.path,'area',a.area_value,'unit',a.area_unit,'dimensions',a.dimensions,'notes',a.description) order by p.path),'[]'::jsonb) from public.project_areas a join public.project_area_paths(p_project_id)p on p.id=a.id where a.project_id=p_project_id and a.archived_at is null)); $$;
revoke all on function public.preserve_project_area_parent(),public.enrich_project_brief_areas(uuid,jsonb) from public,anon,authenticated;
revoke all on function public.move_project_space(uuid,uuid),public.reorder_project_spaces(uuid,uuid[]),public.save_project_space_details(uuid,numeric,text,text,text),public.delete_project_space(uuid) from public,anon,authenticated;
grant execute on function public.move_project_space(uuid,uuid),public.reorder_project_spaces(uuid,uuid[]),public.save_project_space_details(uuid,numeric,text,text,text),public.delete_project_space(uuid) to authenticated,service_role;
notify pgrst,'reload schema';
