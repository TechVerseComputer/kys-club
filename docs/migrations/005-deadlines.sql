-- Run once in Supabase SQL Editor (15 Dec 2026), after 004. Safe to run again.
-- Registration deadline (5 Jan), payment deadline (10 Jan), max 3 teams, selection day (24 Jan, 7 PM).
-- All of these can be changed later in the admin dashboard → Settings.

alter table tournaments add column if not exists pay_closes_at timestamptz;
alter table tournaments add column if not exists selection_at timestamptz;
alter table tournaments add column if not exists selection_venue text check (length(selection_venue) <= 120);

create or replace function current_season() returns tournaments
language sql stable security definer set search_path = public as $$
  select * from tournaments where status <> 'draft' order by starts_on desc, id desc limit 1
$$;

create or replace function set_payment_amount() returns trigger
language plpgsql security definer set search_path = public as $$
declare s tournaments := current_season();
begin
  if not profile_complete(new.payer_id) then
    raise exception 'Complete your profile (name, contact, photo, flat no., T-shirt size) and accept the T&C first';
  end if;
  if new.purpose = 'player_registration' and now() > s.reg_closes_at then
    raise exception 'Registration closed on %', to_char(s.reg_closes_at at time zone 'Asia/Kolkata', 'DD Mon');
  end if;
  if now() > s.pay_closes_at then
    raise exception 'The payment deadline (%) has passed', to_char(s.pay_closes_at at time zone 'Asia/Kolkata', 'DD Mon');
  end if;
  if new.purpose = 'team_entry' then
    select tr.entry_fee into new.amount
      from teams t join tournaments tr on tr.id = t.tournament_id
      where t.id = new.team_id and t.captain_id = new.payer_id;
    if not found then raise exception 'Only the team captain can pay the entry fee'; end if;
  else
    -- Captains pay ₹999 only: the team entry covers their own player registration.
    if exists (select 1 from teams where captain_id = new.payer_id and status <> 'rejected') then
      raise exception 'Captains don''t pay the player fee — your team entry fee covers it';
    end if;
    select reg_fee into new.amount from club_settings where id = 1;
  end if;
  return new;
end $$;

create or replace function check_pay_deadline() returns trigger
language plpgsql security definer set search_path = public as $$
declare s tournaments := current_season();
begin
  if new.utr is distinct from old.utr and now() > s.pay_closes_at then
    raise exception 'The payment deadline (%) has passed', to_char(s.pay_closes_at at time zone 'Asia/Kolkata', 'DD Mon');
  end if;
  return new;
end $$;
drop trigger if exists payments_deadline on payments;
create trigger payments_deadline before update on payments for each row execute function check_pay_deadline();

create or replace function check_squad() returns trigger
language plpgsql security definer set search_path = public as $$
declare t tournaments; g text;
begin
  select * into t from tournaments where id = new.tournament_id;
  -- the lucky draw happens after registration closes, so admins aren't held to the deadline
  if now() > t.reg_closes_at and not has_role('admin') then raise exception 'Registration is closed'; end if;
  if (select count(*) from team_players where team_id = new.team_id) >= t.max_squad then
    raise exception 'Squad is full (max %)', t.max_squad;
  end if;
  select grade into g from profiles where id = new.player_id;
  if t.grade_only is not null and g is distinct from t.grade_only then
    raise exception 'Only Group % players can play this tournament', t.grade_only;
  end if;
  if t.max_grade_a is not null and g = 'A' and (
       select count(*) from team_players tp join profiles p on p.id = tp.player_id
       where tp.team_id = new.team_id and p.grade = 'A') >= t.max_grade_a then
    raise exception 'Max % Group A players per team', t.max_grade_a;
  end if;
  return new;
end $$;

update tournaments
   set max_teams = 3,
       reg_closes_at = '2027-01-05 23:59+05:30',
       pay_closes_at = '2027-01-10 23:59+05:30',
       selection_at  = '2027-01-24 19:00+05:30'
 where name = 'Season 2';
