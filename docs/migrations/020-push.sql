-- Phone notifications: each phone a member turned notifications on for. Run in Supabase → SQL editor. Safe to run again.
-- The 'notify' Edge Function (supabase/functions/notify) reads this table with the service role to send messages.

create table if not exists push_subscriptions (
  endpoint   text primary key,
  user_id    uuid not null default auth.uid() references profiles on delete cascade,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now()
);
alter table push_subscriptions enable row level security;
drop policy if exists "own" on push_subscriptions;
create policy "own" on push_subscriptions for all using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on push_subscriptions to authenticated;
