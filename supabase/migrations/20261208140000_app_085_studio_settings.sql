-- Store the starting brief beside the existing workspace preferences.
create or replace function public.get_organization_design_profile(p_organization_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.lign_is_org_member(p_organization_id) then
    raise exception 'Organisation membership required' using errcode = '42501';
  end if;

  return (
    select jsonb_build_object(
      'name', name,
      'disciplines', design_disciplines,
      'configured', design_profile_configured,
      'version', design_profile_version,
      'canManage', public.lign_is_org_admin(id),
      'defaultStartingBrief', case
        when settings->>'default_starting_brief' in ('interiors', 'architecture', 'landscaping')
          and settings->>'default_starting_brief' = any(design_disciplines)
        then settings->>'default_starting_brief'
      end
    )
    from public.organizations
    where id = p_organization_id
  );
end;
$$;

create function public.save_organization_brief_defaults(
  p_organization_id uuid, p_disciplines text[], p_expected_version bigint, p_starting_brief text
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  -- This also locks the studio row and checks owner/admin access and version.
  perform public.save_organization_design_profile(p_organization_id, p_disciplines, p_expected_version);

  if p_starting_brief is not null and (
    p_starting_brief not in ('interiors', 'architecture', 'landscaping')
    or not (p_starting_brief = any(p_disciplines))
  ) then
    raise exception 'Choose a starting brief from the studio’s selected primary disciplines.' using errcode = '22023';
  end if;

  update public.organizations
  set settings = case
    when p_starting_brief is null then settings - 'default_starting_brief'
    else jsonb_set(settings, '{default_starting_brief}', to_jsonb(p_starting_brief))
  end
  where id = p_organization_id;
end;
$$;

create function public.rename_organization(
  p_organization_id uuid, p_name text, p_expected_name text
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text := regexp_replace(coalesce(p_name, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
begin
  if not public.lign_is_org_admin(p_organization_id) then
    raise exception 'Organisation owner or administrator access required' using errcode = '42501';
  end if;
  if char_length(v_name) not between 1 and 120 then
    raise exception 'Enter a studio display name of up to 120 characters.' using errcode = '22023';
  end if;

  update public.organizations
  set name = v_name
  where id = p_organization_id and name = p_expected_name;
  if not found then
    raise exception 'The studio name changed. Reload settings before saving.' using errcode = 'PT409';
  end if;
end;
$$;

revoke all on function public.save_organization_brief_defaults(uuid, text[], bigint, text) from public, anon, authenticated;
grant execute on function public.save_organization_brief_defaults(uuid, text[], bigint, text) to authenticated, service_role;
revoke all on function public.rename_organization(uuid, text, text) from public, anon, authenticated;
grant execute on function public.rename_organization(uuid, text, text) to authenticated, service_role;
