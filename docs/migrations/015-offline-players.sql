-- Players without Gmail: an admin adds them (admin → Players → "Add a player without Gmail").
-- Run in Supabase → SQL editor. Safe to run again.
-- They get an account that can never sign in (no password, no Google identity, an address no
-- mailbox can have: offline.<id>@kysc.invalid). Everything else works as usual: cash payment in
-- the Ledger, group, lucky draw, scorecards and stats. The photo is optional for them.

alter table profiles drop constraint if exists profiles_email_check;
alter table profiles add constraint profiles_email_check
  check (email ~* '^[^@\s]+@gmail\.com$' or email ~ '^offline\.[0-9a-f]{32}@kysc\.invalid$');

create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- Society tournament: Gmail accounts only. Raising here blocks the sign-up itself.
  -- The one exception is add_offline_player() below, which only an admin can run.
  if new.email is null or (new.email !~* '^[^@\s]+@gmail\.com$'
      and not (coalesce(current_setting('app.offline_player', true), '') = 'on' and new.email ~ '^offline\.[0-9a-f]{32}@kysc\.invalid$')) then
    raise exception 'Only Gmail accounts can register';
  end if;
  insert into profiles (id, email, full_name)
    values (new.id, lower(new.email), coalesce(new.raw_user_meta_data->>'full_name', ''));
  return new;
end $$;

-- Photo is optional for players added by an admin (they may not have a phone to upload one).
create or replace function profile_complete(p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = p
    and full_name <> '' and phone is not null and (photo_url is not null or email like '%@kysc.invalid')
    and flat_no is not null and tshirt_size is not null and terms_accepted_at is not null)
$$;

-- p_terms_ok: the admin confirms the player has read and agreed to the T&C (on paper or in person).
create or replace function add_offline_player(p_name text, p_phone text, p_flat text, p_tshirt text, p_terms_ok boolean)
returns uuid
language plpgsql security definer set search_path = public as $$
declare uid uuid := gen_random_uuid();
begin
  if not has_role('admin') then raise exception 'Admins only'; end if;
  if not coalesce(p_terms_ok, false) then raise exception 'The player must agree to the terms first'; end if;
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'Enter the player''s full name'; end if;
  if exists (select 1 from profiles where phone = p_phone) then raise exception 'Someone with this mobile number is already registered'; end if;
  perform set_config('app.offline_player', 'on', true);
  insert into auth.users (id, email, raw_user_meta_data)
    values (uid, 'offline.' || replace(uid::text, '-', '') || '@kysc.invalid', jsonb_build_object('full_name', trim(p_name)));
  perform set_config('app.offline_player', 'off', true);
  update profiles set full_name = trim(p_name), phone = p_phone, flat_no = trim(p_flat), tshirt_size = p_tshirt,
         terms_accepted_at = now() where id = uid;
  return uid;
end $$;
revoke execute on function add_offline_player(text, text, text, text, boolean) from public, anon;
grant execute on function add_offline_player(text, text, text, text, boolean) to authenticated;
