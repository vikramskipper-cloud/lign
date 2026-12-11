-- Presets are studio defaults. Sent discovery quotes retain their own terms.
create function public.crm_discovery_preset_currencies()
returns jsonb language sql immutable set search_path='' as $$
  select '{"USD":2,"INR":2,"AED":2,"GBP":2,"SGD":2,"EUR":2,"AUD":2,"CAD":2,"CHF":2,"HKD":2,"JPY":0,"NZD":2,"SAR":2,"ZAR":2}'::jsonb
$$;

create table public.crm_discovery_presets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('service','template')),
  name text not null check (char_length(name) between 1 and 120),
  title text,
  work text not null check (char_length(work) between 1 and 2000),
  deliverable text not null check (char_length(deliverable) between 1 and 2000),
  timing text not null check (char_length(timing) between 1 and 200),
  next_step text check (char_length(next_step) between 1 and 500),
  fee numeric(14,2) not null check (fee>=0),
  currency text not null check (public.crm_discovery_preset_currencies() ? currency),
  complimentary boolean not null,
  version integer not null default 1 check (version>0),
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  check (complimentary = (fee=0)),
  check (currency<>'JPY' or fee=trunc(fee)),
  check ((kind='service' and title is null) or
    (kind='template' and title is not null and char_length(title) between 1 and 160 and next_step is not null))
);

create index crm_discovery_presets_studio on public.crm_discovery_presets(organization_id,kind);
create unique index crm_discovery_presets_active_name
  on public.crm_discovery_presets(organization_id,kind,lower(name)) where archived_at is null;
alter table public.crm_discovery_presets enable row level security;
revoke all on public.crm_discovery_presets from public,anon,authenticated;

create function public.crm_list_discovery_presets(p_org uuid,p_include_archived boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  currencies jsonb:=public.crm_discovery_preset_currencies();
  studio_currency text;
begin
  if public.crm_org_access(p_org) is not true
    or (p_include_archived and not public.lign_is_org_admin(p_org)) then
    raise exception 'Discovery quote preset access required.' using errcode='42501';
  end if;
  select coalesce(nullif(o.settings#>>'{regional,currency}',''),'USD') into studio_currency
    from public.organizations o where o.id=p_org;
  return jsonb_build_object(
    'currencies',currencies,'studio_currency',studio_currency,
    'default_currency',case when currencies ? studio_currency then studio_currency end,
    'presets',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',p.id,'kind',p.kind,'name',p.name,'title',p.title,'work',p.work,'deliverable',p.deliverable,
        'timing',p.timing,'next_step',p.next_step,'fee',p.fee::text,'currency',p.currency,
        'complimentary',p.complimentary,'version',p.version,'archived_at',p.archived_at
      ) order by p.archived_at is not null,lower(p.name),p.id)
      from public.crm_discovery_presets p
      where p.organization_id=p_org and (p.archived_at is null or coalesce(p_include_archived,false))
    ),'[]'::jsonb)
  );
end $$;

create function public.crm_save_discovery_preset(p_org uuid,p_preset uuid,p_expected integer,p_data jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  saved_id uuid;
  preset public.crm_discovery_presets;
  kind_value text:=p_data->>'kind';
  name_value text:=btrim(regexp_replace(coalesce(p_data->>'name',''),'[[:space:]]+',' ','g'));
  title_value text:=nullif(regexp_replace(p_data->>'title','^[[:space:]]+|[[:space:]]+$','','g'),'');
  work_value text:=nullif(regexp_replace(p_data->>'work','^[[:space:]]+|[[:space:]]+$','','g'),'');
  output_value text:=nullif(regexp_replace(p_data->>'deliverable','^[[:space:]]+|[[:space:]]+$','','g'),'');
  timing_value text:=nullif(regexp_replace(p_data->>'timing','^[[:space:]]+|[[:space:]]+$','','g'),'');
  next_value text:=nullif(regexp_replace(p_data->>'next_step','^[[:space:]]+|[[:space:]]+$','','g'),'');
  currency_value text:=p_data->>'currency';
  fee_text text:=p_data->>'fee';
  fee_value numeric(14,2);
  complimentary_value boolean;
  currencies jsonb:=public.crm_discovery_preset_currencies();
begin
  if public.crm_org_access(p_org) is not true or public.lign_is_org_admin(p_org) is not true then
    raise exception 'Only studio owners and admins can manage quote presets.' using errcode='42501';
  end if;
  if p_preset is not null then
    select p.* into preset from public.crm_discovery_presets p
      where p.id=p_preset and p.organization_id=p_org for update;
    if not found then raise exception 'Quote preset unavailable.' using errcode='42501'; end if;
    if preset.version is distinct from p_expected or preset.archived_at is not null then
      raise exception 'This preset changed. Reload and review it before saving.' using errcode='PT409';
    end if;
  end if;
  if jsonb_typeof(p_data) is distinct from 'object'
    or exists(select 1 from unnest(array['kind','name','work','deliverable','timing','currency']) f(key)
      where jsonb_typeof(p_data->f.key) is distinct from 'string')
    or exists(select 1 from unnest(array['title','next_step']) f(key)
      where coalesce(jsonb_typeof(p_data->f.key),'null') not in ('null','string'))
    or jsonb_typeof(p_data->'complimentary') is distinct from 'boolean'
    or coalesce(jsonb_typeof(p_data->'fee'),'null') not in ('string','number') then
    raise exception 'Enter valid quote preset details.' using errcode='22023';
  end if;
  if kind_value not in ('service','template') or (p_preset is not null and preset.kind<>kind_value) then
    raise exception 'Choose a service or quote template.' using errcode='22023';
  end if;
  if char_length(name_value) not between 1 and 120 then
    raise exception 'Enter a preset name up to 120 characters.' using errcode='22023';
  end if;
  if kind_value='service' then title_value:=null; end if;
  if coalesce(char_length(work_value),0) not between 1 and 2000
    or coalesce(char_length(output_value),0) not between 1 and 2000
    or coalesce(char_length(timing_value),0) not between 1 and 200
    or char_length(next_value)>500
    or (kind_value='template' and (coalesce(char_length(title_value),0) not between 1 and 160 or next_value is null)) then
    raise exception 'Check the work, deliverables, timing and quote terms.' using errcode='22023';
  end if;
  if not (currencies ? currency_value) then
    raise exception 'Choose a supported currency.' using errcode='22023';
  end if;
  complimentary_value:=(p_data->>'complimentary')::boolean;
  if coalesce(fee_text,'') !~ '^[0-9]{1,12}(\.[0-9]{1,2})?$'
    or (currency_value='JPY' and fee_text ~ '\.[0-9]*[1-9]') then
    if currency_value='JPY' then raise exception 'Enter a fee in whole yen.' using errcode='22023'; end if;
    raise exception 'Enter a fee with up to 12 digits and two decimal places.' using errcode='22023';
  end if;
  fee_value:=fee_text::numeric;
  if complimentary_value is distinct from (fee_value=0) then
    raise exception 'Set a positive fee or explicitly mark the preset complimentary.' using errcode='22023';
  end if;

  begin
    if p_preset is null then
      insert into public.crm_discovery_presets (
        organization_id,kind,name,title,work,deliverable,timing,next_step,fee,currency,complimentary,created_by,updated_by
      ) values (
        p_org,kind_value,name_value,title_value,work_value,output_value,timing_value,next_value,fee_value,currency_value,
        complimentary_value,auth.uid(),auth.uid()
      ) returning id into saved_id;
    else
      update public.crm_discovery_presets set name=name_value,title=title_value,work=work_value,deliverable=output_value,
        timing=timing_value,next_step=next_value,fee=fee_value,currency=currency_value,complimentary=complimentary_value,
        updated_by=auth.uid(),updated_at=clock_timestamp(),version=version+1
      where id=preset.id returning id into saved_id;
    end if;
  exception when unique_violation then
    raise exception 'An active preset with this name already exists.' using errcode='PT409',detail='preset_name';
  end;
  return saved_id;
end $$;

create function public.crm_archive_discovery_preset(p_org uuid,p_preset uuid,p_expected integer)
returns void language plpgsql security definer set search_path='' as $$
declare
  preset public.crm_discovery_presets;
begin
  if public.crm_org_access(p_org) is not true or public.lign_is_org_admin(p_org) is not true then
    raise exception 'Only studio owners and admins can manage quote presets.' using errcode='42501';
  end if;
  select p.* into preset from public.crm_discovery_presets p
    where p.id=p_preset and p.organization_id=p_org for update;
  if not found then raise exception 'Quote preset unavailable.' using errcode='42501'; end if;
  if preset.version is distinct from p_expected or preset.archived_at is not null then
    raise exception 'This preset changed. Reload and review it before archiving.' using errcode='PT409';
  end if;
  update public.crm_discovery_presets set archived_at=clock_timestamp(),updated_at=clock_timestamp(),
    updated_by=auth.uid(),version=version+1 where id=preset.id;
end $$;

revoke all on function public.crm_discovery_preset_currencies(),public.crm_list_discovery_presets(uuid,boolean),
  public.crm_save_discovery_preset(uuid,uuid,integer,jsonb),public.crm_archive_discovery_preset(uuid,uuid,integer)
  from public,anon,authenticated;
grant execute on function public.crm_list_discovery_presets(uuid,boolean),
  public.crm_save_discovery_preset(uuid,uuid,integer,jsonb),public.crm_archive_discovery_preset(uuid,uuid,integer)
  to authenticated;

notify pgrst, 'reload schema';
