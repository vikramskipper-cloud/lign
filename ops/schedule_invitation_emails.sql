-- LIGN production only. This job leaves access-request notices in their own queue.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

do $block$
begin
  if not exists (select 1 from vault.secrets where name = 'lign_email_worker_token') then
    raise exception 'Configure the LIGN email worker token first';
  end if;
end;
$block$;

select cron.schedule(
  'lign-invitation-email-delivery',
  '* * * * *',
  $job$
  select net.http_post(
    url := 'https://hsfporioghapwghrvvzd.supabase.co/functions/v1/send-emails',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'lign_email_worker_token')
    ),
    body := '{"invitations_only":true}'::jsonb,
    timeout_milliseconds := 120000
  );
  $job$
);
