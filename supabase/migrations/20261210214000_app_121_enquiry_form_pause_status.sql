-- Keep the existing intake endpoint's live-only contract for cached clients and the Edge handler.
create function public.crm_public_website_form_state(p_token text)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when not l.enabled then jsonb_build_object(
    'status','paused','studioName',o.name,'logoPath',o.logo_path,
    'website',case when o.settings->>'website' ~* '^https?://[^[:space:]/?#]+' then o.settings->>'website' end
  ) else public.crm_public_website_form(p_token)||jsonb_build_object('status','live') end
  from public.crm_intake_links l join public.workspaces w on w.id=l.workspace_id
  join public.organizations o on o.id=w.organization_id
  where p_token ~ '^[a-f0-9]{64}$' and l.channel='form' and l.token_hash=extensions.digest(p_token,'sha256')
    and w.status='active' and w.archived_at is null and public.crm_module_enabled(w.organization_id)
$$;

revoke all on function public.crm_public_website_form_state(text) from public,anon,authenticated;
grant execute on function public.crm_public_website_form_state(text) to anon,authenticated,service_role;

create or replace function public.crm_website_form_settings_for_studio(p_org uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('anchor',w.id,'settings',public.crm_website_form_defaults(p_org)||coalesce(s.settings,case when f.workspace_id is not null then jsonb_build_object('destination',w.id) else '{}'::jsonb end),
    'token',case when f.enabled then f.public_token end,'paused',coalesce(not f.enabled,false),'webhookEnabled',h.workspace_id is not null)
  from public.workspaces w
  left join public.crm_website_form_settings s on s.anchor_workspace_id=w.id
  left join public.crm_intake_links f on f.workspace_id=w.id and f.channel='form'
  left join public.crm_intake_links h on h.workspace_id=w.id and h.channel='webhook'
  where w.organization_id=p_org and w.status='active' and w.archived_at is null
    and public.crm_org_access(p_org) and public.lign_is_workspace_admin(w.id)
  order by (s.anchor_workspace_id is not null) desc,(f.workspace_id is not null) desc,
    (w.id=public.organization_default_workspace(p_org)) desc,(h.workspace_id is not null) desc,w.created_at,w.id
  limit 1
$$;

notify pgrst, 'reload schema';
