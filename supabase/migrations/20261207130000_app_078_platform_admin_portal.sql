-- A dedicated operator never uses their staff login as a customer identity.
create function public.lign_platform_account_is_separate(p_user_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_user_id is not null
    and not exists (
      select 1 from public.organization_members om where om.user_id = p_user_id and om.status = 'active'
    )
    and not exists (
      select 1 from public.workspace_members wm where wm.user_id = p_user_id and wm.status = 'active'
    )
    and not exists (
      select 1 from public.stakeholders s where s.user_id = p_user_id and s.status = 'active'
    );
$$;

create function public.lign_is_dedicated_platform_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.lign_platform_account_is_separate(auth.uid())
    and exists (select 1 from public.platform_admins a where a.profile_id = auth.uid());
$$;

-- Both direct invitations and public applications end at the existing approval
-- and verified-email activation workflow. No credentials are set by operators.
create function public.invite_studio_owner(
  p_name text, p_email text, p_company text, p_team_size text default '1'
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_company text := btrim(coalesce(p_company, ''));
  request public.access_requests%rowtype;
begin
  if not public.lign_is_dedicated_platform_admin() then
    raise exception 'A dedicated LIGN platform admin account is required.' using errcode = '42501';
  end if;
  if length(v_name) not between 1 and 120 or length(v_company) not between 1 and 120
    or v_name ~ '[[:cntrl:]]' or v_company ~ '[[:cntrl:]]' then
    raise exception 'Enter a name and studio name of up to 120 characters.' using errcode = '22023';
  end if;
  if length(v_email) > 254 or v_email !~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+\.[^@[:space:][:cntrl:]]+$' then
    raise exception 'Enter a valid email address.' using errcode = '22023';
  end if;
  if coalesce(p_team_size, '') not in ('1', '2-5', '6-20', '21-50', '51-200', '200+') then
    raise exception 'Select a team size.' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_email, 24));
  if exists (
    select 1 from public.platform_admins a join public.profiles p on p.id = a.profile_id
    where lower(p.email::text) = v_email
  ) then
    raise exception 'Use a different email for the studio owner.' using errcode = '23514';
  end if;

  select r.* into request from public.access_requests r
  where lower(r.email::text) = v_email and r.status in ('approved', 'pending')
  order by (r.status = 'approved') desc, r.created_at desc, r.id
  limit 1 for update;

  if found then
    if request.status = 'pending' then
      raise exception 'This email already has a pending request. Review it in Access requests.' using errcode = 'PT409';
    end if;
    if request.founded_organization_id is null and request.name = v_name and request.company = v_company
      and request.team_size = p_team_size and request.note = 'Direct owner invitation' then
      return request.id;
    end if;
    raise exception 'This email already has an approved request. Find it in Owner accounts.' using errcode = 'PT409';
  end if;

  insert into public.access_requests (name, email, company, company_role, team_size)
  values (v_name, v_email::extensions.citext, v_company, 'Owner', p_team_size)
  returning id into request.id;
  perform public.decide_access_request(request.id, true, 'Direct owner invitation');
  return request.id;
end;
$$;

-- Keep the customer's identity separate even if they are invited by mistake.
-- Existing mixed accounts can be migrated without changing current memberships.
create function public.guard_dedicated_admin_customer_membership()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.user_id is not null and new.status = 'active'
    and exists (select 1 from public.platform_admins a where a.profile_id = new.user_id)
    and public.lign_platform_account_is_separate(new.user_id) then
    raise exception 'This LIGN platform admin login cannot join a studio or project.' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger organization_members_keep_staff_separate before insert or update of user_id, status
on public.organization_members for each row execute function public.guard_dedicated_admin_customer_membership();
create trigger workspace_members_keep_staff_separate before insert or update of user_id, status
on public.workspace_members for each row execute function public.guard_dedicated_admin_customer_membership();
create trigger stakeholders_keep_staff_separate before insert or update of user_id, status
on public.stakeholders for each row execute function public.guard_dedicated_admin_customer_membership();

create function public.guard_platform_admin_grant()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.lign_platform_account_is_separate(new.profile_id) then
    raise exception 'Use a dedicated account for LIGN platform administration.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger platform_admins_require_dedicated_login before insert or update of profile_id
on public.platform_admins for each row execute function public.guard_platform_admin_grant();

-- Bootstrap is a trusted operation outside the portal. Only its worker can
-- see the secure setup link. Resending is explicit and avoids active leases.
create function public.queue_platform_admin_setup(p_profile_id uuid, p_resend boolean default false)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  recipient public.profiles%rowtype;
  job uuid;
  key text := 'platform-admin-setup:' || p_profile_id::text;
begin
  select p.* into recipient from public.profiles p
  join public.platform_admins a on a.profile_id = p.id
  where p.id = p_profile_id and public.lign_platform_account_is_separate(p.id);
  if not found then
    raise exception 'Dedicated platform admin not found.' using errcode = '42501';
  end if;
  insert into public.email_outbox (to_email, template, payload, dedupe_key)
  values (recipient.email, 'platform_admin_setup', jsonb_build_object('name', recipient.display_name, 'profile_id', recipient.id), key)
  on conflict (dedupe_key) where dedupe_key is not null do update
  set status = 'queued', sent_at = null, attempts = 0, last_error = null, payload = excluded.payload,
      locked_until = null, lock_token = null
  where p_resend and (email_outbox.locked_until is null or email_outbox.locked_until < now())
  returning id into job;
  return coalesce(job, (select id from public.email_outbox where dedupe_key = key));
end;
$$;

revoke all on function public.guard_dedicated_admin_customer_membership(), public.guard_platform_admin_grant(),
  public.queue_platform_admin_setup(uuid, boolean) from public, anon, authenticated;
grant execute on function public.queue_platform_admin_setup(uuid, boolean) to service_role;

revoke all on function public.lign_platform_account_is_separate(uuid),
  public.lign_is_dedicated_platform_admin(), public.invite_studio_owner(text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.lign_platform_account_is_separate(uuid) to service_role;
grant execute on function public.lign_is_dedicated_platform_admin(),
  public.invite_studio_owner(text, text, text, text) to authenticated;

-- Operators can track delivery. Activation URLs and leases are worker data.
revoke select on public.email_outbox from public, anon, authenticated;
revoke select (payload, lock_token) on public.email_outbox from public, anon, authenticated;
grant select (id, to_email, template, status, attempts, last_error, created_at, sent_at)
  on public.email_outbox to authenticated;

-- Public applications and direct owner invitations take the same email lock.
-- Check approval after the lock, so a resubmission cannot race a direct invite.
create or replace function public.submit_access_request(
  p_name         text,
  p_email        text,
  p_phone        text,
  p_company_role text,
  p_team_size    text,
  p_company      text
)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_name text; v_email text; v_phone text; v_role text; v_existing uuid; v_company text;
begin
  v_name  := trim(coalesce(p_name, ''));
  v_email := lower(trim(coalesce(p_email, '')));
  v_phone := nullif(trim(coalesce(p_phone, '')), '');
  v_role  := trim(coalesce(p_company_role, ''));
  v_company := trim(coalesce(p_company, ''));
  if v_company = '' or length(v_company) > 120 then
    raise exception 'submit_access_request: company is required (120 characters max)' using errcode = '22023';
  end if;
  if v_phone is null then
    raise exception 'submit_access_request: phone required' using errcode = '22004';
  end if;

  if v_name = '' then
    raise exception 'submit_access_request: name required' using errcode = '22004';
  end if;
  if length(v_name) > 120 then
    raise exception 'submit_access_request: name exceeds 120 characters' using errcode = '22001';
  end if;
  if v_email = '' then
    raise exception 'submit_access_request: email required' using errcode = '22004';
  end if;
  if length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'submit_access_request: email is not a valid address' using errcode = '22023';
  end if;
  if v_role = '' then
    raise exception 'submit_access_request: company role required' using errcode = '22004';
  end if;
  if length(v_role) > 120 then
    raise exception 'submit_access_request: company role exceeds 120 characters' using errcode = '22001';
  end if;
  if v_phone is not null and length(v_phone) > 40 then
    raise exception 'submit_access_request: phone exceeds 40 characters' using errcode = '22001';
  end if;
  -- Checked here as well as by the column constraint so the caller gets a
  -- named error instead of a constraint name.
  if coalesce(p_team_size, '') not in ('1', '2-5', '6-20', '21-50', '51-200', '200+') then
    raise exception 'submit_access_request: team_size must be one of 1, 2-5, 6-20, 21-50, 51-200, 200+'
      using errcode = '22023';
  end if;

  -- Serialize by email; concurrent resubmissions update one pending request.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_email, 24));
  if exists (select 1 from public.access_requests
              where lower(email::text) = v_email and status = 'approved') then
    return;
  end if;

  select id into v_existing from public.access_requests
   where lower(email::text) = v_email and status = 'pending' for update;
  if v_existing is not null then
    update public.access_requests
       set name = v_name, phone = v_phone, company = v_company,
           company_role = v_role, team_size = p_team_size
     where id = v_existing;
    return;
  end if;
  insert into public.access_requests (name, email, phone, company, company_role, team_size)
  values (v_name, v_email::extensions.citext, v_phone, v_company, v_role, p_team_size);

  insert into public.email_outbox (to_email, template, payload)
  values (v_email::extensions.citext, 'access_request_received', jsonb_build_object('name', v_name));
end;
$function$;

notify pgrst, 'reload schema';
