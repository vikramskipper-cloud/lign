-- Custom disciplines extend the existing built-in profile and brief question settings.
create or replace function public.get_organization_design_profile(p_organization_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.lign_is_org_member(p_organization_id) then
    raise exception 'Organisation membership required' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
      'name', name,
      'disciplines', to_jsonb(design_disciplines) || coalesce(settings->'enabled_custom_disciplines', '[]'::jsonb),
      'customDisciplines', coalesce(settings->'custom_disciplines', '[]'::jsonb),
      'configured', design_profile_configured,
      'version', design_profile_version,
      'canManage', public.lign_is_org_admin(id),
      'defaultStartingBrief', case when settings->>'default_starting_brief' = any(design_disciplines)
        or coalesce(settings->'enabled_custom_disciplines', '[]'::jsonb) ? (settings->>'default_starting_brief')
        then settings->>'default_starting_brief' end
    )
    from public.organizations where id = p_organization_id
  );
end;
$$;

create function public.save_studio_disciplines(
  p_org uuid, p_expected_design bigint, p_expected_preferences bigint,
  p_enabled text[] default null, p_default text default null,
  p_new jsonb default null, p_template jsonb default null
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  studio public.organizations%rowtype;
  prefs bigint;
  v_settings jsonb;
  catalog jsonb;
  enabled text[];
  builtin constant text[] := array['interiors','architecture','landscaping','structures','building_services','construction'];
  builtin_names constant text[] := array['interior design','architecture','landscape design','structural engineering','building services (mep)','construction coordination'];
  new_id text := p_new->>'id';
  new_name text := trim(p_new->>'label');
  new_hint text := trim(coalesce(p_new->>'description', ''));
  template_id text := p_template->>'discipline';
  questions jsonb := p_template->'questions';
begin
  if not public.lign_is_org_admin(p_org) then
    raise exception 'Organisation owner or administrator access required' using errcode = '42501';
  end if;
  select * into studio from public.organizations where id = p_org for update;
  v_settings := studio.settings;
  prefs := coalesce((v_settings->>'preferences_version')::bigint, 0);
  if p_expected_design is distinct from studio.design_profile_version
     or (p_template is not null and p_expected_preferences is distinct from prefs) then
    raise exception 'Settings changed. Reload before saving.' using errcode = 'PT409';
  end if;
  catalog := coalesce(v_settings->'custom_disciplines', '[]'::jsonb);

  if p_new is not null then
    if p_enabled is null or template_id is distinct from new_id
       or coalesce(new_id, '') !~ '^custom_[0-9a-f]{32}$'
       or coalesce(length(new_name), 0) not between 1 and 80 or length(new_hint) > 200
       or lower(new_name) = any(builtin_names)
       or exists (select 1 from jsonb_array_elements(catalog) d
                  where lower(d->>'label') = lower(new_name) or d->>'id' = new_id) then
      raise exception 'Enter a unique discipline name and a description of up to 200 characters.' using errcode = '22023';
    end if;
    catalog := catalog || jsonb_build_array(jsonb_build_object('id', new_id, 'label', new_name, 'description', new_hint));
    v_settings := jsonb_set(v_settings, '{custom_disciplines}', catalog);
  end if;

  if p_enabled is not null then
    if cardinality(p_enabled) < 1 or array_position(p_enabled, null) is not null
       or p_default is null or not p_default = any(p_enabled)
       or exists (select 1 from unnest(p_enabled) d(id) where not d.id = any(builtin)
                  and not exists (select 1 from jsonb_array_elements(catalog) c where c->>'id' = d.id)) then
      raise exception 'Keep at least one discipline and choose an enabled default.' using errcode = '22023';
    end if;
    enabled := p_enabled;
    v_settings := jsonb_set(v_settings, '{enabled_custom_disciplines}', to_jsonb(array(
      select distinct id from unnest(enabled) d(id) where not id = any(builtin) order by id
    )));
    v_settings := jsonb_set(v_settings, '{default_starting_brief}', to_jsonb(p_default));
  else
    enabled := studio.design_disciplines || array(select jsonb_array_elements_text(
      coalesce(v_settings->'enabled_custom_disciplines', '[]'::jsonb)
    ));
  end if;

  if p_template is not null then
    if not coalesce(template_id = any(enabled), false) or jsonb_typeof(questions) is distinct from 'array' then
      raise exception 'Choose questions for an enabled discipline.' using errcode = '22023';
    end if;
    if jsonb_array_length(questions) > 20 or exists (
      select 1 from jsonb_array_elements(questions) q
      where jsonb_typeof(q) <> 'object'
        or jsonb_typeof(q->'label') is distinct from 'string'
        or coalesce(length(trim(q->>'label')), 0) not between 1 and 160
        or coalesce(length(q->>'help'), 0) > 500
        or (q ? 'help' and jsonb_typeof(q->'help') is distinct from 'string')
        or coalesce(q->>'id', '') !~ '^[a-z0-9_-]{1,80}$'
        or q->>'id' in ('objective','audience','deliverables','scope','budget','schedule','success','stakeholders')
        or (q ? 'required' and jsonb_typeof(q->'required') is distinct from 'boolean')
        or (q ? 'section' and coalesce(q->>'section', '') not in ('goals','scope','decision-makers','budget-timing','other-details'))
    ) or jsonb_array_length(questions) <> (select count(distinct q->>'id') from jsonb_array_elements(questions) q) then
      raise exception 'Use up to 20 unique questions with a label and a hint of up to 500 characters.' using errcode = '22023';
    end if;
    v_settings := jsonb_set(v_settings, '{brief_questions}', coalesce(v_settings->'brief_questions', '{}'::jsonb) ||
      jsonb_build_object(template_id, questions));
    v_settings := jsonb_set(v_settings, '{preferences_version}', to_jsonb(prefs + 1));
  end if;

  update public.organizations o set
    settings = v_settings,
    design_disciplines = case when p_enabled is null then o.design_disciplines else array(
      select distinct id from unnest(enabled) d(id) where id = any(builtin) order by id
    ) end,
    design_profile_configured = o.design_profile_configured or p_enabled is not null,
    design_profile_version = o.design_profile_version + case when p_enabled is null then 0 else 1 end
  where o.id = p_org;
end;
$$;
revoke all on function public.save_studio_disciplines(uuid,bigint,bigint,text[],text,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.save_studio_disciplines(uuid,bigint,bigint,text[],text,jsonb,jsonb) to authenticated, service_role;

create function public.check_required_brief_questions()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status in ('submitted', 'awaiting_agreement') and old.status is distinct from new.status
     and exists (select 1 from jsonb_array_elements(new.document->'fields') q
                 where q->'required' = 'true'::jsonb and trim(coalesce(q->>'answer', '')) = '') then
    raise exception 'Answer the required brief questions before sending this brief.' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger check_required_brief_questions before update of status on public.project_briefs
for each row execute function public.check_required_brief_questions();
notify pgrst, 'reload schema';
