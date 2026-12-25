-- Bills, payments and reminders. Each person can only reach their own rows.

create table public.bills (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  amount numeric(10, 2) not null check (amount > 0),
  due_day int not null check (due_day between 1 and 31),
  kind text not null default 'bill' check (kind in ('bill', 'streaming')),
  starts_on date not null check (extract(day from starts_on) = 1),
  created_at timestamptz not null default now()
);
create index bills_user_idx on public.bills (user_id);

create table public.payments (
  bill_id uuid not null references public.bills (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  amount numeric(10, 2) not null check (amount > 0),
  paid_at timestamptz not null default now(),
  primary key (bill_id, month)
);
create index payments_user_month_idx on public.payments (user_id, month);

create table public.push_subscriptions (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint text not null check (endpoint like 'https://%'),
  p256dh text not null,
  auth text not null,
  time_zone text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, endpoint)
);

-- Only the reminder function uses the next two tables.
create table public.reminders_sent (
  bill_id uuid not null references public.bills (id) on delete cascade,
  month date not null,
  kind text not null check (kind in ('before', 'today')),
  sent_at timestamptz not null default now(),
  primary key (bill_id, month, kind)
);

create table public.app_secrets (
  name text primary key,
  value text not null
);

alter table public.bills enable row level security;
alter table public.payments enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.reminders_sent enable row level security;
alter table public.app_secrets enable row level security;

revoke all on public.bills, public.payments, public.push_subscriptions,
  public.reminders_sent, public.app_secrets from anon, authenticated;
grant select, insert, update, delete on public.bills, public.payments, public.push_subscriptions to authenticated;
grant all on public.bills, public.payments, public.push_subscriptions,
  public.reminders_sent, public.app_secrets to service_role;

create policy "own bills" on public.bills for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "own payments" on public.payments for all to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.bills b where b.id = bill_id and b.user_id = (select auth.uid()))
  );

create policy "own subscriptions" on public.push_subscriptions for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Shared only by the hourly job and the reminder function.
insert into public.app_secrets (name, value)
values ('cron_token', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));
