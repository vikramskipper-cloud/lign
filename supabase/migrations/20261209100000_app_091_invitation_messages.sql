create or replace function public.queue_invitation_email(p_token text, p_message text)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_caller    uuid;
  v_hash      text;
  v_id        uuid;
  v_email     text;
  v_role      text;
  v_template  text;
  v_route     text;
  v_context   text;
  v_expires   timestamptz;
  v_status    text;
  v_inviter   uuid;
  v_authorised boolean := false;
  v_ws        uuid;
  v_org       uuid;
  v_message text := nullif(btrim(p_message), '');
begin
  v_caller := auth.uid();
  if v_caller is null then
    raise exception 'queue_invitation_email: authentication required' using errcode = '42501';
  end if;
  if coalesce(trim(p_token), '') = '' then
    raise exception 'queue_invitation_email: token required' using errcode = '22004';
  end if;

  if char_length(v_message) > 1000 then
    raise exception 'Use up to 1000 characters for the invite message.' using errcode = '22023';
  end if;

  v_hash := encode(extensions.digest(trim(p_token)::bytea, 'sha256'), 'hex');

  -- Organisation invitations first, then workspace and stakeholder ones. Found
  -- by hash only: an id is never accepted, so possession of a live token is
  -- the entry condition.
  select oi.id, lower(oi.email::text), oi.role, oi.status, oi.expires_at,
         oi.invited_by_profile_id, oi.organization_id, o.name
    into v_id, v_email, v_role, v_status, v_expires, v_inviter, v_org, v_context
    from public.organization_invitations oi
    join public.organizations o on o.id = oi.organization_id
   where oi.token_hash = v_hash;

  if v_id is not null then
    v_template := 'org_invitation';
    v_route    := '/org-invite';
    v_authorised := v_inviter = v_caller or public.lign_is_org_admin(v_org);
  else
    select i.id, lower(i.email::text), i.role, i.status, i.expires_at,
           i.invited_by_profile_id, i.workspace_id, w.name,
           case i.kind when 'stakeholder' then 'stakeholder_invitation'
                       else 'workspace_member_invitation' end
      into v_id, v_email, v_role, v_status, v_expires, v_inviter, v_ws, v_context, v_template
      from public.invitations i
      join public.workspaces w on w.id = i.workspace_id
     where i.token_hash = v_hash;

    if v_id is null then
      -- Deliberately does not say which table was searched, nor whether the
      -- token merely expired.
      raise exception 'queue_invitation_email: no live invitation for that token'
        using errcode = '23503';
    end if;
    v_route := '/invite';
    v_authorised := v_inviter = v_caller
                 or public.lign_has_capability(null, v_ws, 'member.invite');
  end if;

  if v_status <> 'sent' then
    raise exception 'queue_invitation_email: invitation is %, not pending', v_status
      using errcode = '23514';
  end if;
  if v_expires <= now() then
    raise exception 'queue_invitation_email: invitation has expired' using errcode = '23514';
  end if;
  if v_authorised is not true then
    raise exception 'queue_invitation_email: forbidden' using errcode = '42501';
  end if;

  -- claim_route carries the path WITHOUT the token, so the sender composes
  -- <app url> || claim_route || '/' || token and needs to know nothing about
  -- LIGN's routing. One secret, one route hint.
  insert into public.email_outbox (to_email, template, payload, dedupe_key)
  values (
    v_email::extensions.citext,
    v_template,
    jsonb_build_object(
      'invitation_id', v_id,
      'email',         v_email,
      'role',          v_role,
      'context_name',  v_context,
      'claim_route',   v_route,
      'token',         trim(p_token),
      'expires_at',    v_expires,
      'invite_message', v_message
    ),
    'invitation:' || v_id::text
  )
  on conflict (dedupe_key) where dedupe_key is not null do nothing;
end;
$function$;

revoke all on function public.queue_invitation_email(text,text) from public, anon, authenticated;
grant execute on function public.queue_invitation_email(text,text) to authenticated, service_role;

-- Keep all existing callers and permissions on the original signature.
create or replace function public.queue_invitation_email(p_token text)
returns void language sql security definer set search_path = ''
as $$ select public.queue_invitation_email(p_token, null::text) $$;
notify pgrst, 'reload schema';
