create table public.crm_intake_links (
  workspace_id uuid not null references public.workspaces(id),
  channel text not null check(channel in ('form','webhook')),
  token_hash bytea not null unique,
  public_token text,
  created_at timestamptz not null default now(),
  primary key(workspace_id,channel),
  check ((channel='form')=(public_token is not null))
);
create table public.crm_intake_rates (
  workspace_id uuid not null references public.workspaces(id),
  channel text not null,
  bucket timestamptz not null,
  scope_hash text not null,
  submissions integer not null,
  primary key(workspace_id,channel,bucket,scope_hash)
);
create index crm_intake_rates_cleanup on public.crm_intake_rates(bucket);
alter table public.crm_intake_links enable row level security;
alter table public.crm_intake_rates enable row level security;
revoke all on public.crm_intake_links,public.crm_intake_rates from public,anon,authenticated;

alter table public.crm_enquiries add column intake_channel text,add column intake_id text;
create unique index crm_intake_submission_key on public.crm_enquiries(workspace_id,intake_channel,intake_id)
  where intake_channel is not null;

create function public.crm_manage_intake(p_workspace uuid,p_channel text,p_action text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_token text;
  v_link public.crm_intake_links;
begin
  if not public.crm_can_access(p_workspace) then raise exception 'Workspace leadership required' using errcode='42501'; end if;
  if p_channel is null or p_channel not in ('form','webhook') or p_action is null or p_action not in ('status','rotate','revoke') then
    raise exception 'Invalid intake action' using errcode='22023';
  end if;
  if p_action='revoke' then
    delete from public.crm_intake_links where workspace_id=p_workspace and channel=p_channel;
  elsif p_action='rotate' then
    v_token := encode(extensions.gen_random_bytes(32),'hex');
    insert into public.crm_intake_links(workspace_id,channel,token_hash,public_token)
      values(p_workspace,p_channel,extensions.digest(v_token,'sha256'),case when p_channel='form' then v_token end)
      on conflict(workspace_id,channel) do update set token_hash=excluded.token_hash,
        public_token=excluded.public_token,created_at=now()
      returning * into v_link;
  else
    select * into v_link from public.crm_intake_links where workspace_id=p_workspace and channel=p_channel;
  end if;
  return jsonb_build_object('enabled',v_link.workspace_id is not null,'token',coalesce(v_token,v_link.public_token));
end $$;
revoke all on function public.crm_manage_intake(uuid,text,text) from public,anon;
grant execute on function public.crm_manage_intake(uuid,text,text) to authenticated;

-- Both channels use the same validated insert path. Only the Edge Function
-- may call it. Untrusted callers cannot set a workspace, status or assignee.
create function public.crm_submit_intake(
  p_channel text,p_token text,p_idempotency text,p_data jsonb,p_fingerprint text
)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  v_link public.crm_intake_links;
  v_bucket timestamptz := date_trunc('minute',now());
  v_name text := btrim(coalesce(p_data->>'name',''));
  v_email text := nullif(lower(btrim(p_data->>'email')),'');
  v_phone text := nullif(btrim(p_data->>'phone'),'');
  v_requirements text := btrim(coalesce(p_data->>'requirements',''));
  v_source text;
  v_id uuid;
  v_count integer;
begin
  if p_channel is null or p_channel not in ('form','webhook') or p_token is null or p_token !~ '^[0-9a-f]{64}$' then
    raise exception 'Intake link unavailable' using errcode='42501';
  end if;
  select l.* into v_link from public.crm_intake_links l join public.workspaces w on w.id=l.workspace_id
    where l.token_hash=extensions.digest(p_token,'sha256') and l.channel=p_channel and w.status='active' for share of l;
  if v_link.workspace_id is null then raise exception 'Intake link unavailable' using errcode='42501'; end if;
  if p_idempotency is null or p_idempotency !~ '^[A-Za-z0-9:_-]{8,120}$'
    or v_name='' or v_requirements='' or (v_email is null and v_phone is null) then
    raise exception 'Name, project requirements, and an email or phone are required' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_link.workspace_id::text||':'||p_channel||':'||p_idempotency,83));
  select id into v_id from public.crm_enquiries where workspace_id=v_link.workspace_id and intake_channel=p_channel
    and intake_id=p_idempotency;
  if v_id is not null then return v_id; end if;

  -- The workspace limit holds even when a client changes the apparent address.
  insert into public.crm_intake_rates(workspace_id,channel,bucket,scope_hash,submissions)
    values(v_link.workspace_id,p_channel,v_bucket,'workspace',1)
    on conflict(workspace_id,channel,bucket,scope_hash) do update set submissions=crm_intake_rates.submissions+1
    returning submissions into v_count;
  if v_count>60 then raise exception 'Too many submissions. Try again shortly.' using errcode='PT429'; end if;
  if p_channel='form' and p_fingerprint ~ '^[0-9a-f]{64}$' then
    insert into public.crm_intake_rates(workspace_id,channel,bucket,scope_hash,submissions)
      values(v_link.workspace_id,p_channel,v_bucket,p_fingerprint,1)
      on conflict(workspace_id,channel,bucket,scope_hash) do update set submissions=crm_intake_rates.submissions+1
      returning submissions into v_count;
    if v_count>5 then raise exception 'Too many submissions. Try again shortly.' using errcode='PT429'; end if;
  end if;
  delete from public.crm_intake_rates where bucket<now()-interval '1 day'
    and (workspace_id,channel,bucket,scope_hash) in (
      select workspace_id,channel,bucket,scope_hash from public.crm_intake_rates where bucket<now()-interval '1 day'
        order by bucket limit 50 for update skip locked
    );
  v_source:=case when p_channel='form' then 'Website form'
    else coalesce(nullif(btrim(p_data->>'source'),''),'Webhook') end;
  insert into public.crm_enquiries(workspace_id,name,company,email,phone,requirements,budget,timeline,source,intake_channel,intake_id)
    values(v_link.workspace_id,v_name,nullif(btrim(p_data->>'company'),''),v_email,v_phone,v_requirements,
      nullif(btrim(p_data->>'budget'),''),nullif(btrim(p_data->>'timeline'),''),v_source,p_channel,p_idempotency)
    returning id into v_id;
  return v_id;
end $$;
revoke all on function public.crm_submit_intake(text,text,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.crm_submit_intake(text,text,text,jsonb,text) to service_role;

notify pgrst, 'reload schema';
