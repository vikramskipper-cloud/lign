-- Navigation/settings use existing organisation/workspace settings JSON. No table changes or data backfill.
create or replace function public.organization_default_workspace(p_organization_id uuid)
returns uuid language sql stable security definer set search_path='' as $$
 select w.id from public.workspaces w join public.organizations o on o.id=w.organization_id where w.organization_id=p_organization_id and w.status='active' and w.archived_at is null order by (w.id::text=o.settings->>'default_workspace_id') desc nulls last,w.created_at,w.id limit 1;
$$;
create or replace function public.get_workspace_settings_directory(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$ begin
 if auth.uid() is null or not public.lign_is_org_admin(p_organization_id) then raise exception 'Organisation owner or administrator access required' using errcode='42501';end if;
 return jsonb_build_object('defaultWorkspaceId',public.organization_default_workspace(p_organization_id),'workspaces',coalesce((select jsonb_agg(jsonb_build_object('id',w.id,'name',w.name,'createdAt',w.created_at,'updatedAt',w.updated_at,'leadUserId',coalesce((select wm.user_id from public.workspace_members wm where wm.workspace_id=w.id and wm.status='active' and wm.role in ('owner','admin') order by (wm.user_id::text=w.settings->>'lead_user_id') desc nulls last,(wm.role='admin') desc,wm.created_at,wm.id limit 1)),
 'lead',(select p.display_name from public.workspace_members wm join public.profiles p on p.id=wm.user_id where wm.workspace_id=w.id and wm.status='active' and wm.role in ('owner','admin') order by (wm.user_id::text=w.settings->>'lead_user_id') desc nulls last,(wm.role='admin') desc,wm.created_at,wm.id limit 1),
 'projects',(select count(*) from public.projects p where p.workspace_id=w.id and p.archived_at is null and p.status<>'archived'),'members',(select count(*) from public.workspace_members wm where wm.workspace_id=w.id and wm.status='active')) order by w.created_at,w.id) from public.workspaces w where w.organization_id=p_organization_id and w.status='active' and w.archived_at is null),'[]'::jsonb));end; $$;
create or replace function public.save_workspace_settings(p_workspace_id uuid,p_expected_updated_at timestamptz,p_name text,p_lead_user_id uuid,p_make_default boolean default false)
returns void language plpgsql security definer set search_path='' as $$ declare w public.workspaces%rowtype;org uuid;begin
 select organization_id into org from public.workspaces where id=p_workspace_id;
 if auth.uid() is null or not public.lign_is_org_admin(org) or not public.lign_has_capability(null,p_workspace_id,'workspace.manage') then raise exception 'Organisation owner or administrator access required' using errcode='42501';end if;
 perform 1 from public.organizations where id=org for update;select * into w from public.workspaces where id=p_workspace_id for update;
 if w.status<>'active' or w.archived_at is not null then raise exception 'Choose an active workspace' using errcode='23514';end if;
 if w.updated_at is distinct from p_expected_updated_at then raise exception 'Workspace changed. Reload before saving.' using errcode='PT409';end if;
 if p_name is null or length(trim(p_name)) not between 1 and 120 or p_lead_user_id is null then raise exception 'Enter a workspace name and choose a lead' using errcode='22023';end if;
 perform public.assign_workspace_architect(w.id,p_lead_user_id,'admin');
 update public.workspaces set name=trim(p_name),settings=jsonb_set(settings,'{lead_user_id}',to_jsonb(p_lead_user_id::text)) where id=w.id;
 if coalesce(p_make_default,false) then update public.organizations set settings=jsonb_set(settings,'{default_workspace_id}',to_jsonb(w.id::text)) where id=org;end if;
 insert into public.activity_events(workspace_id,event_type,actor_profile_id,actor_kind,subject_kind,subject_id,subject_label,payload) values(w.id,'workspace.settings_saved',auth.uid(),'user','workspace',w.id,trim(p_name),jsonb_build_object('lead_user_id',p_lead_user_id,'made_default',coalesce(p_make_default,false)));
end; $$;
create or replace function public.archive_workspace_from_settings(p_workspace_id uuid,p_expected_updated_at timestamptz,p_confirm boolean default false)
returns void language plpgsql security definer set search_path='' as $$ declare w public.workspaces%rowtype;org uuid;begin
 select organization_id into org from public.workspaces where id=p_workspace_id;
 if auth.uid() is null or not public.lign_is_org_admin(org) or not public.lign_has_capability(null,p_workspace_id,'workspace.manage') then raise exception 'Organisation owner or administrator access required' using errcode='42501';end if;
 perform 1 from public.organizations where id=org for update;select * into w from public.workspaces where id=p_workspace_id for update;
 if w.updated_at is distinct from p_expected_updated_at then raise exception 'Workspace changed. Reload before archiving.' using errcode='PT409';end if;
 if not coalesce(p_confirm,false) or w.status<>'active' or w.archived_at is not null then raise exception 'Confirm archiving an active workspace' using errcode='23514';end if;
 if public.organization_default_workspace(org)=w.id then raise exception 'Choose another default workspace before archiving this one' using errcode='23514';end if;
 update public.workspaces set status='archived',archived_at=now() where id=w.id;
 insert into public.activity_events(workspace_id,event_type,actor_profile_id,actor_kind,subject_kind,subject_id,subject_label,payload) values(w.id,'workspace.archived_from_settings',auth.uid(),'user','workspace',w.id,w.name,'{}');
end; $$;
revoke all on function public.organization_default_workspace(uuid) from public,anon,authenticated;
revoke all on function public.get_workspace_settings_directory(uuid),public.save_workspace_settings(uuid,timestamptz,text,uuid,boolean),public.archive_workspace_from_settings(uuid,timestamptz,boolean) from public,anon,authenticated;
grant execute on function public.get_workspace_settings_directory(uuid),public.save_workspace_settings(uuid,timestamptz,text,uuid,boolean),public.archive_workspace_from_settings(uuid,timestamptz,boolean) to authenticated,service_role;
