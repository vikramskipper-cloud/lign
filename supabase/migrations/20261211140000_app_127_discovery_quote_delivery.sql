-- A queued replacement does not change the currently actionable version.
alter table public.crm_discovery_quotes drop constraint crm_discovery_quotes_status_check;
alter table public.crm_discovery_quotes
  add constraint crm_discovery_quotes_status_check
    check (status in ('queued','pending','accepted','changes_requested','withdrawn')),
  add column activated_at timestamptz,
  add column preset_id uuid,
  add column preset_version integer,
  add column preset_name text;

update public.crm_discovery_quotes q
set activated_at=coalesce(o.sent_at,q.created_at)
from public.email_outbox o
where o.id=q.outbox_id and (o.status='sent' or q.status in ('accepted','changes_requested'));

create unique index crm_discovery_one_queued on public.crm_discovery_quotes(enquiry_id) where status='queued';

create or replace function public.crm_discovery_quote_list(p_enquiry uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select 1 from public.crm_enquiries e where e.id=p_enquiry and public.crm_org_access(e.organization_id)) then
    raise exception 'Enquiry access required.' using errcode='42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id',q.id,'version',q.version,'recipient',q.recipient,'title',q.title,'work',q.work,
      'deliverable',q.deliverable,'fee',q.fee,'currency',q.currency,'timing',q.timing,'next_step',q.next_step,
      'status',case when q.status in ('queued','pending') and q.expires_at<=now() then 'expired' else q.status end,
      'created_at',q.created_at,'activated_at',q.activated_at,'expires_at',q.expires_at,
      'responded_at',q.responded_at,'response',q.response,'delivery',o.status,'preset_name',q.preset_name
    ) order by q.version desc)
    from public.crm_discovery_quotes q join public.email_outbox o on o.id=q.outbox_id where q.enquiry_id=p_enquiry
  ),'[]'::jsonb);
end $$;

create or replace function public.crm_send_discovery_quote(p_enquiry uuid,p_request uuid,p_previous_version integer,p_data jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  e public.crm_enquiries;
  previous public.crm_discovery_quotes;
  existing public.crm_discovery_quotes;
  source_quote public.crm_discovery_quotes;
  preset public.crm_discovery_presets;
  quote_id uuid:=gen_random_uuid(); job_id uuid; token text; studio text; fee_amount numeric(14,2);
  recipient_email text:=lower(btrim(p_data->>'recipient'));
  title_value text:=nullif(regexp_replace(p_data->>'title','^[[:space:]]+|[[:space:]]+$','','g'),'');
  work_value text:=nullif(regexp_replace(p_data->>'work','^[[:space:]]+|[[:space:]]+$','','g'),'');
  output_value text:=nullif(regexp_replace(p_data->>'deliverable','^[[:space:]]+|[[:space:]]+$','','g'),'');
  timing_value text:=nullif(regexp_replace(p_data->>'timing','^[[:space:]]+|[[:space:]]+$','','g'),'');
  next_value text:=nullif(regexp_replace(p_data->>'next_step','^[[:space:]]+|[[:space:]]+$','','g'),'');
  currency_value text:=upper(btrim(p_data->>'currency'));
  preset_key text:=nullif(p_data->>'preset_id',''); preset_revision integer; preset_label text;
  source_key text:=nullif(p_data->>'source_quote_id','');
begin
  select * into e from public.crm_enquiries where id=p_enquiry for update;
  if not found or public.crm_org_access(e.organization_id) is not true then
    raise exception 'Enquiry access required.' using errcode='42501';
  end if;
  if p_request is null or jsonb_typeof(p_data) is distinct from 'object'
    or coalesce(length(recipient_email),0)>254
    or coalesce(recipient_email,'') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or coalesce(length(title_value),0) not between 1 and 160
    or coalesce(length(work_value),0) not between 1 and 2000
    or coalesce(length(output_value),0) not between 1 and 2000
    or coalesce(length(timing_value),0) not between 1 and 200
    or coalesce(length(next_value),0) not between 1 and 500
    or coalesce(currency_value,'') !~ '^[A-Z]{3}$'
    or coalesce(p_data->>'fee','') !~ '^[0-9]{1,12}(\.[0-9]{1,2})?$' then
    raise exception 'Check the recipient, title, work, deliverable, fee, timing and next step.' using errcode='22023';
  end if;
  fee_amount:=(p_data->>'fee')::numeric;
  select * into existing from public.crm_discovery_quotes where enquiry_id=e.id and request_id=p_request;
  if found then
    if (existing.recipient,existing.title,existing.work,existing.deliverable,existing.fee,existing.currency,existing.timing,existing.next_step)
      is distinct from (recipient_email,title_value,work_value,output_value,fee_amount,currency_value,timing_value,next_value) then
      raise exception 'This request already created a quote with different terms. Reopen the quote before sending.' using errcode='PT409';
    end if;
    return existing.id;
  end if;
  if e.status in ('won','lost') then raise exception 'Send discovery quotes from an open enquiry.' using errcode='22023'; end if;
  select * into previous from public.crm_discovery_quotes where enquiry_id=e.id order by version desc limit 1;
  if p_previous_version is distinct from coalesce(previous.version,0) then
    raise exception 'Another quote was sent. Reload and review it before continuing.' using errcode='PT409';
  end if;
  if exists(select 1 from public.crm_discovery_quotes q where q.enquiry_id=e.id and q.status='accepted') then
    raise exception 'The discovery quote has already been accepted.' using errcode='22023';
  end if;
  if exists(select 1 from public.crm_discovery_quotes q join public.email_outbox o on o.id=q.outbox_id
    where q.enquiry_id=e.id and q.status='queued' and q.expires_at>clock_timestamp() and o.status='queued') then
    raise exception 'A quote email is already queued. Wait for it to send or withdraw that version first.' using errcode='22023';
  end if;
  if p_data ? 'expected_contact_email'
    and nullif(lower(btrim(p_data->>'expected_contact_email')),'') is distinct from nullif(lower(btrim(e.email)),'') then
    raise exception 'The enquiry email changed. Reopen the quote and confirm the recipient.' using errcode='PT409',detail='quote_recipient';
  end if;
  if previous.id is not null and (recipient_email<>previous.recipient
    or (e.email is not null and lower(btrim(e.email))<>previous.recipient))
    and (p_data->'recipient_confirmed') is distinct from 'true'::jsonb then
    raise exception 'Confirm the recipient for this revision.' using errcode='22023';
  end if;
  if not (public.crm_discovery_preset_currencies() ? currency_value)
    and not exists(select 1 from public.crm_discovery_quotes q where q.enquiry_id=e.id and q.currency=currency_value) then
    raise exception 'Choose a supported currency.' using errcode='22023';
  end if;
  if currency_value='JPY' and fee_amount<>trunc(fee_amount) then
    raise exception 'Enter a fee in whole yen.' using errcode='22023';
  end if;
  if (fee_amount=0) is distinct from coalesce(p_data->'complimentary'='true'::jsonb,false) then
    raise exception 'Set a positive fee or mark the quote complimentary.' using errcode='22023';
  end if;

  if preset_key is not null then
    if preset_key !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      or coalesce(p_data->>'preset_version','') !~ '^[1-9][0-9]{0,8}$' then
      raise exception 'Choose a valid discovery quote preset.' using errcode='22023';
    end if;
    preset_revision:=(p_data->>'preset_version')::integer;
    select * into preset from public.crm_discovery_presets p where p.id=preset_key::uuid and p.organization_id=e.organization_id for share;
    if not found or preset_revision>preset.version then raise exception 'Quote preset unavailable.' using errcode='42501'; end if;
    if (preset.archived_at is not null or preset.version<>preset_revision)
      and (p_data->'keep_preset_terms') is distinct from 'true'::jsonb then
      raise exception 'The studio preset changed. Review the current preset or confirm that you want to keep these terms.'
        using errcode='PT409',detail='preset_changed';
    end if;
    preset_label:=case when preset.version=preset_revision then preset.name
      else coalesce(nullif(left(btrim(p_data->>'preset_name'),120),''),preset.name) end;
  elsif source_key is not null then
    if source_key !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
      raise exception 'Choose a valid original quote.' using errcode='22023';
    end if;
    select * into source_quote from public.crm_discovery_quotes q where q.id=source_key::uuid and q.enquiry_id=e.id;
    if not found then raise exception 'Original quote unavailable.' using errcode='42501'; end if;
    preset_key:=source_quote.preset_id::text;
    preset_revision:=source_quote.preset_version;
    preset_label:=source_quote.preset_name;
  end if;

  select name into studio from public.organizations where id=e.organization_id;
  token:=encode(extensions.gen_random_bytes(32),'hex');
  update public.crm_discovery_quotes set status='withdrawn' where enquiry_id=e.id and status='queued';
  insert into public.email_outbox(to_email,template,payload,dedupe_key)
    values(recipient_email,'crm_discovery_quote',jsonb_build_object(
      'token',token,'studio',studio,'title',title_value,'work',work_value,'deliverable',output_value,
      'fee',fee_amount::text,'currency',currency_value,'timing',timing_value,'next_step',next_value
    ),'crm-discovery-quote:'||quote_id) returning id into job_id;
  insert into public.crm_discovery_quotes(
    id,enquiry_id,version,request_id,recipient,studio_name,title,work,deliverable,fee,
    currency,timing,next_step,status,created_by,token_hash,outbox_id,preset_id,preset_version,preset_name
  ) values(
    quote_id,e.id,coalesce(previous.version,0)+1,p_request,recipient_email,studio,title_value,work_value,output_value,fee_amount,
    currency_value,timing_value,next_value,'queued',auth.uid(),extensions.digest(token,'sha256'),job_id,
    preset_key::uuid,preset_revision,preset_label
  );
  insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
    values(e.organization_id,e.id,auth.uid(),'discovery_quote_queued',jsonb_build_object('version',coalesce(previous.version,0)+1));
  return quote_id;
end $$;

-- The worker acknowledges delivery on the outbox row after SendGrid accepts it.
-- Keep this lock order, outbox then enquiry, in any RPC touching both rows.
create function public.crm_activate_discovery_quote()
returns trigger language plpgsql security definer set search_path='' as $$
declare e public.crm_enquiries; ready public.crm_discovery_quotes;
begin
  select * into e from public.crm_enquiries
    where id=(select enquiry_id from public.crm_discovery_quotes where outbox_id=new.id) for update;
  if not found then return new; end if;
  select * into ready from public.crm_discovery_quotes where outbox_id=new.id for update;
  if ready.status<>'queued' then return new; end if;
  if e.status in ('won','lost') or public.crm_module_enabled(e.organization_id) is not true
    or ready.expires_at<=clock_timestamp()
    or exists(select 1 from public.crm_discovery_quotes q where q.enquiry_id=e.id and q.status='accepted') then
    update public.crm_discovery_quotes set status='withdrawn' where id=ready.id;
    return new;
  end if;
  with replaced as (
    update public.crm_discovery_quotes set status='withdrawn' where enquiry_id=e.id and status='pending'
    returning version
  )
  insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
    select e.organization_id,e.id,ready.created_by,'discovery_quote_withdrawn',jsonb_build_object('version',version) from replaced;
  update public.crm_discovery_quotes set status='pending',activated_at=new.sent_at,expires_at=new.sent_at+interval '30 days'
    where id=ready.id;
  insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
    values(e.organization_id,e.id,ready.created_by,'discovery_quote_sent',jsonb_build_object('version',ready.version));
  return new;
end $$;

create trigger crm_activate_discovery_quote after update of status on public.email_outbox
  for each row when (new.template='crm_discovery_quote' and old.status is distinct from new.status and new.status='sent')
  execute function public.crm_activate_discovery_quote();

create or replace function public.crm_withdraw_discovery_quote(p_quote uuid)
returns void language plpgsql security definer set search_path='' as $$
declare e public.crm_enquiries; quote_version integer;
begin
  select * into e from public.crm_enquiries where id=(select enquiry_id from public.crm_discovery_quotes where id=p_quote) for update;
  if not found or public.crm_org_access(e.organization_id) is not true then
    raise exception 'Enquiry access required.' using errcode='42501';
  end if;
  update public.crm_discovery_quotes set status='withdrawn' where id=p_quote and status in ('queued','pending') returning version into quote_version;
  if found then
    insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
      values(e.organization_id,e.id,auth.uid(),'discovery_quote_withdrawn',jsonb_build_object('version',quote_version));
  elsif not exists(select 1 from public.crm_discovery_quotes where id=p_quote and status='withdrawn') then
    raise exception 'This quote already has a response. Reload to see it.' using errcode='PT409';
  end if;
end $$;

create function public.crm_retry_discovery_quote(p_quote uuid)
returns void language plpgsql security definer set search_path='' as $$
declare e public.crm_enquiries; q public.crm_discovery_quotes; job public.email_outbox;
begin
  select * into q from public.crm_discovery_quotes where id=p_quote;
  if not found or not exists(select 1 from public.crm_enquiries lead where lead.id=q.enquiry_id and public.crm_org_access(lead.organization_id)) then
    raise exception 'Enquiry access required.' using errcode='42501';
  end if;
  select * into job from public.email_outbox where id=q.outbox_id for update;
  select * into e from public.crm_enquiries where id=q.enquiry_id for update;
  if not found or public.crm_org_access(e.organization_id) is not true then
    raise exception 'Enquiry access required.' using errcode='42501';
  end if;
  select * into q from public.crm_discovery_quotes where id=p_quote for update;
  if q.status not in ('queued','pending') or q.expires_at<=clock_timestamp() or e.status in ('won','lost')
    or exists(select 1 from public.crm_discovery_quotes latest where latest.enquiry_id=e.id and latest.version>q.version)
    or coalesce(job.payload->>'token','') !~ '^[0-9a-f]{64}$' then
    raise exception 'This email can’t be retried. Prepare a revised quote if the enquiry is still open.' using errcode='22023';
  end if;
  if job.status='queued' then return; end if;
  if job.status<>'failed' or (job.locked_until is not null and job.locked_until>clock_timestamp() and job.lock_token is not null) then
    raise exception 'This quote is not waiting for a delivery retry.' using errcode='22023';
  end if;
  update public.email_outbox set status='queued',attempts=0,last_error=null,locked_until=null,lock_token=null where id=job.id;
  insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
    values(e.organization_id,e.id,auth.uid(),'discovery_quote_queued',jsonb_build_object('version',q.version));
end $$;

create or replace function public.crm_public_discovery_quote(p_token text)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when q.status='queued' then jsonb_build_object('status','queued') else
    jsonb_build_object('version',q.version,'studio',q.studio_name,'title',q.title,'work',q.work,
      'deliverable',q.deliverable,'fee',q.fee,'currency',q.currency,'timing',q.timing,'next_step',q.next_step,
      'status',q.status,'responded_at',q.responded_at) end
  from public.crm_discovery_quotes q join public.crm_enquiries e on e.id=q.enquiry_id
  where p_token ~ '^[a-f0-9]{64}$' and q.token_hash=extensions.digest(p_token,'sha256')
    and q.status<>'withdrawn' and q.expires_at>now()
    and (q.status not in ('queued','pending') or e.status not in ('won','lost'))
    and public.crm_module_enabled(e.organization_id)
    and (q.status<>'queued' or exists(select 1 from public.email_outbox o where o.id=q.outbox_id and o.status='queued'));
$$;

create or replace function public.crm_respond_discovery_quote(p_token text,p_decision text,p_note text default '')
returns text language plpgsql security definer set search_path='' as $$
declare e public.crm_enquiries; q public.crm_discovery_quotes; note_value text:=nullif(regexp_replace(p_note,'^[[:space:]]+|[[:space:]]+$','','g'),'');
begin
  if p_token is null or p_token !~ '^[a-f0-9]{64}$' then return null; end if;
  select * into e from public.crm_enquiries where id=(
    select enquiry_id from public.crm_discovery_quotes where token_hash=extensions.digest(p_token,'sha256')
  ) for update;
  if not found or public.crm_module_enabled(e.organization_id) is not true then return null; end if;
  select * into q from public.crm_discovery_quotes where enquiry_id=e.id and token_hash=extensions.digest(p_token,'sha256') for update;
  if not found or q.status in ('withdrawn','queued') or q.expires_at<=clock_timestamp() then return null; end if;
  if q.status<>'pending' then return q.status; end if;
  if e.status in ('won','lost') then return null; end if;
  if p_decision is null or p_decision not in ('accepted','changes_requested')
    or length(note_value)>2000 or (p_decision='changes_requested' and note_value is null) then
    raise exception 'Accept the quote or explain what needs to change.' using errcode='22023';
  end if;
  update public.crm_discovery_quotes set status=p_decision,response=note_value,responded_at=clock_timestamp() where id=q.id;
  if p_decision='accepted' then
    with cancelled as (
      update public.crm_discovery_quotes set status='withdrawn' where enquiry_id=e.id and status='queued'
      returning version
    )
    insert into public.crm_history(organization_id,enquiry_id,event,detail)
      select e.organization_id,e.id,'discovery_quote_withdrawn',jsonb_build_object('version',version) from cancelled;
  end if;
  insert into public.crm_history(organization_id,enquiry_id,event,detail)
    values(e.organization_id,e.id,'discovery_quote_'||p_decision,jsonb_build_object('version',q.version));
  return p_decision;
end $$;

create or replace function public.crm_close_pending_discovery_quote()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  with closed as (
    update public.crm_discovery_quotes set status='withdrawn' where enquiry_id=new.id and status in ('queued','pending')
    returning version
  )
  insert into public.crm_history(organization_id,enquiry_id,actor_id,event,detail)
    select new.organization_id,new.id,auth.uid(),'discovery_quote_withdrawn',jsonb_build_object('version',version) from closed;
  return new;
end $$;

create or replace function public.crm_discovery_quote_email_is_current(p_outbox uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from public.crm_discovery_quotes q join public.crm_enquiries e on e.id=q.enquiry_id
    where q.outbox_id=p_outbox and q.status in ('queued','pending') and q.expires_at>now()
      and e.status not in ('won','lost') and public.crm_module_enabled(e.organization_id)
      and not exists(select 1 from public.crm_discovery_quotes accepted where accepted.enquiry_id=e.id and accepted.status='accepted')
  )
$$;

revoke all on function public.crm_activate_discovery_quote(),public.crm_retry_discovery_quote(uuid) from public,anon,authenticated;
grant execute on function public.crm_retry_discovery_quote(uuid) to authenticated;

notify pgrst, 'reload schema';
