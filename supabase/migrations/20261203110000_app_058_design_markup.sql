-- Review geometry extends the existing immutable position JSON; existing anchors
-- and historical annotations keep their meaning.
create or replace function public.validate_design_markup_position(p_position jsonb)
returns void language plpgsql immutable set search_path='' as $$declare k text;p jsonb;begin
 if jsonb_typeof(p_position) is distinct from 'object' or octet_length(p_position::text)>150000 or coalesce(p_position->>'tool','') not in ('point','region','pen','arrow','ellipse','highlight') or exists(select 1 from jsonb_object_keys(p_position) keys(keyname) where keyname not in ('x','y','w','h','tool','points','color','strokeWidth')) then raise exception 'Invalid drawing markup' using errcode='22023';end if;
 foreach k in array array['x','y'] loop if jsonb_typeof(p_position->k) is distinct from 'number' then raise exception 'Markup coordinates must be numbers' using errcode='22023';end if;if (p_position->>k)::numeric not between 0 and 1 then raise exception 'Place markup inside the drawing' using errcode='22023';end if;end loop;
 if coalesce(p_position->>'color','')!~'^#[A-Fa-f0-9]{6}$' or jsonb_typeof(p_position->'strokeWidth') is distinct from 'number' or (p_position->>'strokeWidth')::numeric not in (1,2,4,6) then raise exception 'Choose a markup colour and line thickness' using errcode='22023';end if;
 if p_position->>'tool'='point' then if p_position?'points' then raise exception 'Pins have a single position' using errcode='22023';end if;return;end if;
 foreach k in array array['w','h'] loop if jsonb_typeof(p_position->k) is distinct from 'number' then raise exception 'Markup needs a drawing area' using errcode='22023';end if;if (p_position->>k)::numeric not between 0 and 1 then raise exception 'Place markup inside the drawing' using errcode='22023';end if;end loop;
 if (p_position->>'x')::numeric+(p_position->>'w')::numeric>1.000001 or (p_position->>'y')::numeric+(p_position->>'h')::numeric>1.000001 or jsonb_typeof(p_position->'points') is distinct from 'array' then raise exception 'Invalid markup bounds' using errcode='22023';end if;
 if p_position->>'tool'<>'pen' and jsonb_array_length(p_position->'points')<>2 then raise exception 'Shapes need two drawing endpoints' using errcode='22023';end if;
 if p_position->>'tool' in ('region','ellipse','highlight') and least((p_position->>'w')::numeric,(p_position->>'h')::numeric)<=0 then raise exception 'Draw an area for this shape' using errcode='22023';end if;
 if jsonb_array_length(p_position->'points') not between 2 and 3002 then raise exception 'Use between two and 3002 drawing points' using errcode='22023';end if;
 for p in select value from jsonb_array_elements(p_position->'points') loop
 if jsonb_typeof(p) is distinct from 'object' or jsonb_typeof(p->'x') is distinct from 'number' or jsonb_typeof(p->'y') is distinct from 'number' then raise exception 'Invalid drawing point' using errcode='22023';end if;
 if (p->>'x')::numeric not between 0 and 1 or (p->>'y')::numeric not between 0 and 1 then raise exception 'Place all drawing points inside the page' using errcode='22023';end if;
 end loop;
end; $$;
create or replace function public.guard_design_markup_geometry()
returns trigger language plpgsql security definer set search_path='' as $$declare m text;begin
 if not(new.position?'tool') then return new;end if;
 perform public.validate_design_markup_position(new.position);
 select f.mime_type into m from public.version_files vf join public.files f on f.id=vf.file_id where vf.id=new.version_file_id and vf.asset_version_id=new.asset_version_id and vf.workspace_id=new.workspace_id and f.status='active';
 if m='application/pdf' then
  if new.page_number is null or new.page_number not between 1 and 100000 or new.anchor_kind is distinct from (case when new.position->>'tool'='point' then 'page_point' else 'page_region' end) then raise exception 'PDF markup needs a page-specific anchor' using errcode='23514';end if;
 elsif m like 'image/%' then
  if new.page_number is not null or new.anchor_kind is distinct from (case when new.position->>'tool'='point' then 'point' else 'region' end) then raise exception 'Image markup needs an image anchor' using errcode='23514';end if;
 else raise exception 'Markup is available for PDF and image files' using errcode='23514';end if;
 return new;end; $$;
create trigger design_markup_geometry_guard before insert on public.annotations for each row execute function public.guard_design_markup_geometry();
create or replace function public.create_design_markup(p_version_file_id uuid,p_page_number integer,p_position jsonb,p_note text,p_audience text default 'internal')
returns uuid language plpgsql security definer set search_path='' as $$declare f record;v_id uuid;v_kind text;begin
 select vf.*,v.project_id,fl.mime_type into f from public.version_files vf join public.asset_versions v on v.id=vf.asset_version_id join public.files fl on fl.id=vf.file_id where vf.id=p_version_file_id and fl.status='active';
 perform 1 from public.projects where id=f.project_id for no key update;
 if f.id is null or auth.uid() is null or not public.lign_can_read_design_version(f.asset_version_id) or not public.lign_has_capability(f.project_id,f.workspace_id,'annotation.create') or not public.lign_has_capability(f.project_id,f.workspace_id,'comment.create') then raise exception 'Annotation and comment access to this version required' using errcode='42501';end if;
 if not exists(select 1 from public.projects where id=f.project_id and archived_at is null and status<>'archived') then raise exception 'Archived projects cannot receive markup' using errcode='23514';end if;
 if p_audience is null or p_audience not in ('internal','shared') or (p_audience='internal' and not public.lign_design_team(f.project_id)) then raise exception 'Use the allowed discussion audience' using errcode='42501';end if;
 if p_note is null or length(trim(p_note)) not between 1 and 10000 then raise exception 'Add a review note of up to 10000 characters' using errcode='22023';end if;
 perform public.validate_design_markup_position(p_position);
 v_kind:=case when f.mime_type='application/pdf' then 'page_' else '' end||case when p_position->>'tool'='point' then 'point' else 'region' end;
 insert into public.annotations(workspace_id,asset_version_id,version_file_id,author_profile_id,anchor_kind,page_number,position,status,audience) values(f.workspace_id,f.asset_version_id,f.id,auth.uid(),v_kind,p_page_number,p_position,'active',p_audience) returning id into v_id;
 insert into public.comments(workspace_id,target_annotation_id,author_profile_id,body,audience) values(f.workspace_id,v_id,auth.uid(),trim(p_note),p_audience);
 return v_id;end; $$;
revoke all on function public.validate_design_markup_position(jsonb),public.guard_design_markup_geometry(),public.create_design_markup(uuid,integer,jsonb,text,text) from public,anon,authenticated;
grant execute on function public.create_design_markup(uuid,integer,jsonb,text,text) to authenticated,service_role;
notify pgrst,'reload schema';
