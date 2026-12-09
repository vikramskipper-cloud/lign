alter table public.crm_website_form_settings add column first_published_at timestamptz;

create or replace function public.crm_manage_intake(p_workspace uuid,p_channel text,p_action text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_token text;
  v_link public.crm_intake_links;
  already_live boolean;
  publication_recorded boolean;
  first_publish boolean:=false;
begin
  if not public.lign_is_workspace_admin(p_workspace) or public.crm_can_access(p_workspace) is not true then raise exception 'Workspace leadership required' using errcode='42501'; end if;
  if p_channel is null or p_channel not in ('form','webhook') or p_action is null or p_action not in ('status','rotate','revoke') then
    raise exception 'Invalid intake action' using errcode='22023';
  end if;
  if p_channel='form' and p_action<>'status' then
    perform pg_advisory_xact_lock(hashtextextended('crm:website-form:'||p_workspace,0));
    already_live:=exists(select 1 from public.crm_intake_links where workspace_id=p_workspace and channel='form');
    if already_live or p_action='rotate' then
      -- Settings made through the page already have a row. Legacy direct callers route to the anchor.
      insert into public.crm_website_form_settings as config(anchor_workspace_id,settings,first_published_at)
        values(p_workspace,jsonb_build_object('destination',p_workspace),clock_timestamp())
        on conflict(anchor_workspace_id) do update set first_published_at=excluded.first_published_at
        where config.first_published_at is null
        returning true into publication_recorded;
      first_publish:=p_action='rotate' and not already_live and coalesce(publication_recorded,false)
        and not exists(select 1 from public.crm_enquiries where intake_workspace_id=p_workspace and intake_channel='form');
    end if;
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
  return jsonb_build_object('enabled',v_link.workspace_id is not null,'token',coalesce(v_token,v_link.public_token))
    || case when first_publish then jsonb_build_object('firstPublished',true) else '{}'::jsonb end;
end $$;

notify pgrst, 'reload schema';
