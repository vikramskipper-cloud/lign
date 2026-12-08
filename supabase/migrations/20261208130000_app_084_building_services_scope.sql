-- Add building services to studio profiles and retain all existing discipline IDs.
-- Keep legacy values valid in stored profiles until an owner updates their defaults.
alter table public.organizations
  drop constraint organizations_design_disciplines_check,
  add constraint organizations_design_disciplines_check check (
    cardinality(design_disciplines) <= 6
    and design_disciplines <@ array[
      'interiors', 'architecture', 'structures', 'landscaping', 'construction', 'building_services',
      'product', 'furniture', 'fashion'
    ]::text[]
    and array_position(design_disciplines, null) is null
  );

create or replace function public.save_organization_design_profile(
  p_organization_id uuid, p_disciplines text[], p_expected_version bigint
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_version bigint;
  v_disciplines text[];
begin
  if not public.lign_is_org_admin(p_organization_id) then
    raise exception 'Organisation owner or administrator access required' using errcode = '42501';
  end if;
  if p_disciplines is null
    or cardinality(p_disciplines) > 6
    or not (p_disciplines <@ array['interiors', 'architecture', 'structures', 'landscaping', 'construction', 'building_services']::text[])
    or array_position(p_disciplines, null) is not null then
    raise exception 'Choose supported design disciplines' using errcode = '22023';
  end if;
  select coalesce(array_agg(distinct id order by id), '{}')
    into v_disciplines
    from unnest(p_disciplines) id;
  update public.organizations
    set design_disciplines = v_disciplines,
        design_profile_configured = true,
        design_profile_version = design_profile_version + 1
    where id = p_organization_id and design_profile_version = p_expected_version
    returning design_profile_version into v_version;
  if v_version is null then
    raise exception 'Organisation settings changed. Reload before saving.' using errcode = 'PT409';
  end if;
end;
$$;
