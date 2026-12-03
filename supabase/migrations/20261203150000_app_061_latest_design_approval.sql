-- Formal design decisions apply to the latest published revision of each asset.
create function public.design_approval_version_is_latest(p_version_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.asset_versions target
    where target.id = p_version_id and target.status = 'published'
      and not exists (
        select 1 from public.asset_versions newer
        where newer.design_asset_id = target.design_asset_id
          and newer.sequence > target.sequence
      )
  );
$$;

create function public.require_latest_design_approval_version()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  target_id uuid;
begin
  if tg_table_name = 'approval_requests' then
    if tg_op = 'UPDATE' then
      if old.status <> 'draft' or new.status <> 'pending' then return new; end if;
    end if;
    target_id := new.version_id;
  else
    select version_id into target_id from public.approval_requests
    where id = new.approval_request_id;
  end if;

  -- Version creation locks the same asset before allocating its sequence.
  perform 1 from public.design_assets asset
  join public.asset_versions target on target.design_asset_id = asset.id
  where target.id = target_id for update of asset;
  if not public.design_approval_version_is_latest(target_id) then
    raise exception 'This drawing revision is no longer eligible for approval. Use the latest published revision after internal sign-off.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger zz_approval_request_latest_version
before insert or update of status on public.approval_requests
for each row execute function public.require_latest_design_approval_version();

create trigger zz_approval_response_latest_version
before insert on public.approval_responses
for each row execute function public.require_latest_design_approval_version();

create function public.can_decide_design_approval_version(p_approval_request_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select case when public.lign_can_read_design_approval(p_approval_request_id) then (
    select public.design_approval_version_is_latest(version_id)
    from public.approval_requests where id = p_approval_request_id
  ) else null end;
$$;

revoke all on function public.design_approval_version_is_latest(uuid),
  public.require_latest_design_approval_version(),
  public.can_decide_design_approval_version(uuid) from public, anon, authenticated;
grant execute on function public.can_decide_design_approval_version(uuid) to authenticated;
notify pgrst, 'reload schema';
