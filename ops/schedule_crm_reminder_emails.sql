-- Run on LIGN production after the migration and send-emails deployment.
-- Drain only CRM reminders. The invitation and access queues keep their own schedules.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'lign_email_worker_token') then
    raise exception 'Configure the LIGN email worker token first';
  end if;
end;
$$;

select cron.schedule(
  'lign-crm-reminder-email-delivery',
  '* * * * *',
  $job$
  select net.http_post(
    url := 'https://hsfporioghapwghrvvzd.supabase.co/functions/v1/send-emails',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'lign_email_worker_token')
    ),
    body := '{"crm_reminders_only":true}'::jsonb,
    timeout_milliseconds := 120000
  );
  $job$
);
