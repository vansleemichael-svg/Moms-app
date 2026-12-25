-- Run once, after the reminders function is deployed.
-- Replace YOUR-PROJECT-REF with the project's reference ID first.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

insert into public.app_secrets (name, value)
values ('project_url', 'https://YOUR-PROJECT-REF.supabase.co')
on conflict (name) do update set value = excluded.value;

-- Every hour. The function only sends between 9 AM and 9 PM in the person's own
-- time zone, and never sends the same reminder twice.
select cron.schedule('bill-reminders', '5 * * * *', $$
  select net.http_post(
    url := (select value from public.app_secrets where name = 'project_url') || '/functions/v1/reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-token', (select value from public.app_secrets where name = 'cron_token')
    ),
    body := '{"action":"run"}'::jsonb,
    timeout_milliseconds := 30000
  );
$$);
