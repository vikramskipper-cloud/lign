create or replace function public.brief_note_metadata(p_body text)
returns jsonb language plpgsql immutable set search_path='' as $$declare v jsonb;begin
 if left(p_body,length(E'LIGN_BRIEF_THREAD_V1\n'))<>E'LIGN_BRIEF_THREAD_V1\n' then return jsonb_build_object('text',p_body);end if;
 begin v:=substring(p_body from length(E'LIGN_BRIEF_THREAD_V1\n')+1)::jsonb;exception when others then return jsonb_build_object('text',p_body);end;
 if jsonb_typeof(v) is distinct from 'object' then return jsonb_build_object('text',p_body);end if;
 if jsonb_typeof(v->'text') is distinct from 'string' or exists(select 1 from jsonb_each(v) a where a.key in ('questionId','parentId','resolves') and jsonb_typeof(a.value)<>'string') then return jsonb_build_object('text',p_body);end if;
 return v;
end; $$;
create or replace function public.brief_open_clarifications(p_project_id uuid)
returns integer language sql stable security definer set search_path='' as $$
 with notes as(select id,public.brief_note_metadata(body) as meta from public.project_brief_notes where project_id=p_project_id)
 select count(*)::integer from notes n where not(n.meta?'parentId') and not(n.meta?'resolves') and coalesce(n.meta->>'message','false')<>'true' and not exists(select 1 from notes r where r.meta->>'resolves'=n.id::text); $$;

create or replace function public.brief_review_fingerprint(p_project_id uuid)
returns text language sql stable security definer set search_path='' as $$
 select md5(jsonb_build_object('version',b.edit_version,'document',b.document,'respondent',b.respondent_participant_id,
 'files',(select coalesce(jsonb_agg(to_jsonb(f) order by f.id),'[]'::jsonb) from public.project_brief_files f where f.project_id=b.project_id and f.removed_at is null),
 'references',public.snapshot_brief_reference_selection(b.project_id),
 'notes',(select coalesce(jsonb_agg(n.id order by n.created_at,n.id),'[]'::jsonb) from public.project_brief_notes n where n.project_id=b.project_id and coalesce(public.brief_note_metadata(n.body)->>'message','false')<>'true'),
 'requirements',(select coalesce(jsonb_agg(public.brief_requirement_content(r.id)||jsonb_build_object('id',r.id) order by r.id),'[]'::jsonb) from public.requirements r where r.project_id=b.project_id and r.status='active'),
 'spaces',(select coalesce(jsonb_agg(to_jsonb(a)-'updated_at'-'created_at'-'sort_order' order by a.id),'[]'::jsonb) from public.project_areas a where a.project_id=b.project_id and a.archived_at is null))::text)
 from public.project_briefs b where b.project_id=p_project_id; $$;

create or replace function public.review_project_brief(p_project_id uuid,p_expected_version bigint)
returns void language plpgsql security definer set search_path='' as $$declare b public.project_briefs%rowtype;begin
 perform 1 from public.projects where id=p_project_id for no key update;
 select * into b from public.project_briefs where project_id=p_project_id for update;
 if b.id is null or not public.lign_manage_project_brief(p_project_id) then raise exception 'Project leadership must review this brief' using errcode='42501';end if;
 if b.status not in ('draft','submitted') or b.edit_version is distinct from p_expected_version then raise exception 'The brief changed. Reload and review the current draft.' using errcode='PT409';end if;
 insert into public.project_brief_lead_reviews(project_id,workspace_id,brief_id,edit_version,reviewed_by,fingerprint) values(b.project_id,b.workspace_id,b.id,b.edit_version,auth.uid(),public.brief_review_fingerprint(p_project_id)) on conflict(project_id,edit_version,reviewed_by) do update set fingerprint=excluded.fingerprint,reviewed_at=now();
 insert into public.activity_events(workspace_id,project_id,event_type,actor_profile_id,actor_kind,subject_kind,subject_id,subject_label)
 values(b.workspace_id,b.project_id,'brief.reviewed',auth.uid(),'user','project',b.project_id,'Brief reviewed by project leadership');
end; $$;

create or replace function public.assert_brief_request_ready()
returns trigger language plpgsql security definer set search_path='' as $$declare s record;v_actual jsonb;v_proposed jsonb;begin
 if new.status<>'awaiting_agreement' or old.status='awaiting_agreement' then return new;end if;
 if public.brief_open_clarifications(new.project_id)>0 then raise exception 'Resolve open clarification questions before sending the brief' using errcode='23514';end if;
 if exists(select 1 from public.requirements r where r.project_id=new.project_id and r.status='active' and trim(public.requirement_acceptance_text(r.description))='') then raise exception 'Every Active requirement needs a clear acceptance check before sending the brief' using errcode='23514';end if;
 for s in select x.*,r.status as requirement_status from public.requirement_brief_sources x join public.requirements r on r.id=x.requirement_id where x.project_id=new.project_id loop
  select i into v_proposed from jsonb_array_elements(new.document->'items') i where i->>'id'=s.item_id;
  if v_proposed is null then continue;end if;
  if s.requirement_status not in ('draft','active') then raise exception 'Remove retired requirements from the proposed brief before sending' using errcode='23514';end if;
  v_actual:=public.requirement_as_brief_item(s.requirement_id,s.item_id);
  if (v_actual-'dependencyIds'-'areaSnapshot') is distinct from (v_proposed-'dependencyIds'-'areaSnapshot') then raise exception 'A linked requirement changed. Refresh its draft brief before sending.' using errcode='PT409';end if;
 end loop;
 if not exists(select 1 from public.project_brief_lead_reviews r where r.project_id=new.project_id and r.edit_version=old.edit_version and r.reviewed_by=auth.uid() and r.fingerprint=public.brief_review_fingerprint(new.project_id)) then raise exception 'Review the latest brief and supporting details before sending it for agreement' using errcode='23514';end if;
 return new;
end; $$;
create trigger project_brief_request_readiness before update of status on public.project_briefs for each row execute function public.assert_brief_request_ready();

alter function public.get_project_brief_readiness(uuid,uuid) rename to get_project_brief_readiness_app046;
revoke all on function public.get_project_brief_readiness_app046(uuid,uuid) from public,anon,authenticated;
create or replace function public.get_project_brief_readiness(p_project_id uuid,p_respondent_participant_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$declare v jsonb;begin
 v:=public.get_project_brief_readiness_app046(p_project_id,p_respondent_participant_id);
 return v||jsonb_build_object('openClarifications',public.brief_open_clarifications(p_project_id),'activeChecksReady',not exists(select 1 from public.requirements r where r.project_id=p_project_id and r.status='active' and trim(public.requirement_acceptance_text(r.description))=''),
 'leadReviewed',exists(select 1 from public.project_brief_lead_reviews r join public.project_briefs b on b.project_id=r.project_id and b.edit_version=r.edit_version where r.project_id=p_project_id and r.reviewed_by=auth.uid() and r.fingerprint=public.brief_review_fingerprint(p_project_id)));
end; $$;
revoke all on function public.brief_note_metadata(text),public.brief_open_clarifications(uuid),public.brief_review_fingerprint(uuid),public.assert_brief_request_ready() from public,anon,authenticated;
revoke all on function public.review_project_brief(uuid,bigint),public.get_project_brief_readiness(uuid,uuid) from public,anon,authenticated;
grant execute on function public.review_project_brief(uuid,bigint),public.get_project_brief_readiness(uuid,uuid) to authenticated,service_role;
notify pgrst, 'reload schema';
