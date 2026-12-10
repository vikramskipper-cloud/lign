create table public.crm_discovery_quotes (
  id uuid primary key default gen_random_uuid(),
  enquiry_id uuid not null references public.crm_enquiries(id) on delete cascade,
  version integer not null check (version > 0),
  request_id uuid not null,
  recipient text not null,
  studio_name text not null,
  title text not null,
  work text not null,
  deliverable text not null,
  fee numeric(14,2) not null check (fee >= 0),
  currency text not null,
  timing text not null,
  next_step text not null,
  status text not null default 'pending' check (status in ('pending','accepted','changes_requested','withdrawn')),
  response text,
  responded_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null default (clock_timestamp() + interval '30 days'),
  created_by uuid references public.profiles(id) on delete set null,
  token_hash bytea not null unique,
  outbox_id uuid not null references public.email_outbox(id),
  unique (enquiry_id, version),
  unique (enquiry_id, request_id)
);
create unique index crm_discovery_one_pending on public.crm_discovery_quotes(enquiry_id) where status='pending';
create unique index crm_discovery_outbox on public.crm_discovery_quotes(outbox_id);
alter table public.crm_discovery_quotes enable row level security;
revoke all on public.crm_discovery_quotes from public,anon,authenticated;

create function public.crm_discovery_quote_list(p_enquiry uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select 1 from public.crm_enquiries e where e.id=p_enquiry and public.crm_org_access(e.organization_id)) then
    raise exception 'Enquiry access required.' using errcode='42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id',q.id,'version',q.version,'recipient',q.recipient,'title',q.title,'work',q.work,
      'deliverable',q.deliverable,'fee',q.fee,'currency',q.currency,'timing',q.timing,'next_step',q.next_step,
      'status',case when q.status='pending' and q.expires_at<=now() then 'expired' else q.status end,
      'created_at',q.created_at,'responded_at',q.responded_at,'response',q.response,'delivery',o.status
    ) order by q.version desc)
    from public.crm_discovery_quotes q join public.email_outbox o on o.id=q.outbox_id where q.enquiry_id=p_enquiry
  ),'[]'::jsonb);
end $$;

create function public.crm_send_discovery_quote(p_enquiry uuid,p_request uuid,p_previous_version integer,p_data jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  e public.crm_enquiries; previous public.crm_discovery_quotes;
  quote_id uuid:=gen_random_uuid(); job_id uuid; existing uuid; token text;
  studio text; recipient_email text:=lower(btrim(p_data->>'recipient')); fee_amount numeric;
  title_value text:=btrim(p_data->>'title');
  work_value text:=btrim(p_data->>'work');
  output_value text:=btrim(p_data->>'deliverable');
  timing_value text:=btrim(p_data->>'timing');
  next_value text:=btrim(p_data->>'next_step');
  currency_value text:=upper(btrim(p_data->>'currency'));
begin
  select * into e from public.crm_enquiries where id=p_enquiry for update;
  if not found or public.crm_org_access(e.organization_id) is not true then
    raise exception 'Enquiry access required.' using errcode='42501';
  end if;
  select id into existing from public.crm_discovery_quotes where enquiry_id=e.id and request_id=p_request;
  if found then return existing; end if;
  if e.status in ('won','lost') then raise exception 'Send discovery quotes from an open enquiry.' using errcode='22023'; end if;

  select * into previous from public.crm_discovery_quotes where enquiry_id=e.id order by version desc limit 1 for update;
  if p_previous_version is distinct from coalesce(previous.version,0) then
    raise exception 'Another quote was sent. Reload and review it before continuing.' using errcode='PT409';
  end if;
  if previous.status='accepted' then raise exception 'The discovery quote has already been accepted.' using errcode='22023'; end if;

  if p_request is null or coalesce(length(recipient_email),0)>254
    or coalesce(recipient_email,'') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or coalesce(length(title_value),0) not between 1 and 160
    or coalesce(length(work_value),0) not between 1 and 2000
    or coalesce(length(output_value),0) not between 1 and 2000
    or coalesce(length(timing_value),0) not between 1 and 200
    or coalesce(length(next_value),0) not between 1 and 500
    or coalesce(currency_value,'') !~ '^[A-Z]{3}$'
    or coalesce(p_data->>'fee','') !~ '^[0-9]{1,12}(\.[0-9]{1,2})?$' then
    raise exception 'Check the recipient, work, deliverable, fee, timing and next step.' using errcode='22023';
  end if;
  fee_amount:=(p_data->>'fee')::numeric;
  select name into studio from public.organizations where id=e.organization_id;
  token:=encode(extensions.gen_random_bytes(32),'hex');

  update public.crm_discovery_quotes set status='withdrawn' where enquiry_id=e.id and status='pending';
  insert into public.email_outbox(to_email,template,payload,dedupe_key)
    values(recipient_email,'crm_discovery_quote',jsonb_build_object('token',token,'studio',studio,'title',title_value),
      'crm-discovery-quote:'||quote_id)
    returning id into job_id;
  insert into public.crm_discovery_quotes(id,enquiry_id,version,request_id,recipient,studio_name,title,work,deliverable,fee,
    currency,timing,next_step,created_by,token_hash,outbox_id)
    values(quote_id,e.id,coalesce(previous.version,0)+1,p_request,recipient_email,studio,title_value,work_value,output_value,
      fee_amount,currency_value,timing_value,next_value,auth.uid(),extensions.digest(token,'sha256'),job_id);
  insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
    values(e.organization_id,e.id,auth.uid(),'discovery_quote_queued',jsonb_build_object('version',coalesce(previous.version,0)+1));
  return quote_id;
end $$;

create function public.crm_withdraw_discovery_quote(p_quote uuid)
returns void language plpgsql security definer set search_path='' as $$
declare e public.crm_enquiries; quote_version integer;
begin
  select * into e from public.crm_enquiries where id=(select enquiry_id from public.crm_discovery_quotes where id=p_quote) for update;
  if not found or public.crm_org_access(e.organization_id) is not true then
    raise exception 'Enquiry access required.' using errcode='42501';
  end if;
  update public.crm_discovery_quotes set status='withdrawn' where id=p_quote and status='pending' returning version into quote_version;
  if found then
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(e.organization_id,e.id,auth.uid(),'discovery_quote_withdrawn',jsonb_build_object('version',quote_version));
  elsif not exists(select 1 from public.crm_discovery_quotes where id=p_quote and status='withdrawn') then
    raise exception 'This quote already has a response. Reload to see it.' using errcode='PT409';
  end if;
end $$;

create function public.crm_public_discovery_quote(p_token text)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('version',q.version,'studio',q.studio_name,'title',q.title,'work',q.work,
    'deliverable',q.deliverable,'fee',q.fee,'currency',q.currency,'timing',q.timing,'next_step',q.next_step,
    'status',q.status,'responded_at',q.responded_at)
  from public.crm_discovery_quotes q join public.crm_enquiries e on e.id=q.enquiry_id
  where p_token ~ '^[a-f0-9]{64}$' and q.token_hash=extensions.digest(p_token,'sha256')
    and q.status<>'withdrawn' and q.expires_at>now()
    and (q.status<>'pending' or e.status not in ('won','lost'))
    and public.crm_module_enabled(e.organization_id);
$$;

create function public.crm_respond_discovery_quote(p_token text,p_decision text,p_note text default '')
returns text language plpgsql security definer set search_path='' as $$
declare e public.crm_enquiries; q public.crm_discovery_quotes; note_value text:=btrim(coalesce(p_note,''));
begin
  if p_token is null or p_token !~ '^[a-f0-9]{64}$' then return null; end if;
  select * into e from public.crm_enquiries where id=(
    select enquiry_id from public.crm_discovery_quotes where token_hash=extensions.digest(p_token,'sha256')
  ) for update;
  if not found or public.crm_module_enabled(e.organization_id) is not true then return null; end if;
  select * into q from public.crm_discovery_quotes where enquiry_id=e.id and token_hash=extensions.digest(p_token,'sha256') for update;
  if not found or q.status='withdrawn' or q.expires_at<=clock_timestamp() then return null; end if;
  if q.status<>'pending' then return q.status; end if;
  if e.status in ('won','lost') then return null; end if;
  if p_decision is null or p_decision not in ('accepted','changes_requested')
    or length(note_value)>2000 or (p_decision='changes_requested' and note_value='') then
    raise exception 'Accept the quote or explain what needs to change.' using errcode='22023';
  end if;
  update public.crm_discovery_quotes set status=p_decision,response=nullif(note_value,''),responded_at=clock_timestamp() where id=q.id;
  insert into public.crm_history(organization_id,enquiry_id,event,detail)
    values(e.organization_id,e.id,'discovery_quote_'||p_decision,jsonb_build_object('version',q.version));
  return p_decision;
end $$;

create function public.crm_close_pending_discovery_quote()
returns trigger language plpgsql security definer set search_path='' as $$
declare quote_version integer;
begin
  update public.crm_discovery_quotes set status='withdrawn'
    where enquiry_id=new.id and status='pending' returning version into quote_version;
  if found then
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(new.organization_id,new.id,auth.uid(),'discovery_quote_withdrawn',jsonb_build_object('version',quote_version));
  end if;
  return new;
end $$;

revoke all on function public.crm_close_pending_discovery_quote() from public,anon,authenticated;
create trigger crm_close_pending_discovery_quote after update of status on public.crm_enquiries
  for each row when (old.status is distinct from new.status and new.status in ('won','lost'))
  execute function public.crm_close_pending_discovery_quote();

create function public.crm_discovery_quote_email_is_current(p_outbox uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from public.crm_discovery_quotes q join public.crm_enquiries e on e.id=q.enquiry_id
    where q.outbox_id=p_outbox and q.status='pending' and q.expires_at>now()
      and e.status not in ('won','lost') and public.crm_module_enabled(e.organization_id)
  )
$$;

revoke all on function public.crm_discovery_quote_list(uuid),public.crm_send_discovery_quote(uuid,uuid,integer,jsonb),
  public.crm_withdraw_discovery_quote(uuid),public.crm_public_discovery_quote(text),
  public.crm_respond_discovery_quote(text,text,text),public.crm_discovery_quote_email_is_current(uuid)
  from public,anon,authenticated;
grant execute on function public.crm_discovery_quote_list(uuid),public.crm_send_discovery_quote(uuid,uuid,integer,jsonb),
  public.crm_withdraw_discovery_quote(uuid) to authenticated;
grant execute on function public.crm_public_discovery_quote(text),public.crm_respond_discovery_quote(text,text,text) to anon,authenticated;
grant execute on function public.crm_discovery_quote_email_is_current(uuid) to service_role;

create or replace function public.claim_crm_reminder_batch()
returns setof public.email_outbox
language plpgsql security definer set search_path = ''
as $$
begin
  update public.email_outbox
    set status = 'failed', locked_until = null, lock_token = null, last_error = 'Delivery attempts exhausted'
    where template in ('crm_approval_reminder','crm_website_enquiry','crm_discovery_quote')
      and status = 'queued' and attempts >= 5 and (locked_until is null or locked_until < now());
  return query
  with jobs as (
    select id from public.email_outbox
    where template in ('crm_approval_reminder','crm_website_enquiry','crm_discovery_quote')
      and status = 'queued' and attempts < 5 and (locked_until is null or locked_until < now())
    order by created_at, id limit 10 for update skip locked
  )
  update public.email_outbox q
    set locked_until = now() + interval '10 minutes', lock_token = gen_random_uuid(), attempts = q.attempts + 1
    from jobs where q.id = jobs.id returning q.*;
end;
$$;

notify pgrst, 'reload schema';
