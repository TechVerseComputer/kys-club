-- KYS Club (cricket) — Supabase schema. Paste into Supabase → SQL Editor → Run (fresh project).
-- Security model: RLS on every table. Privileged changes go through SECURITY DEFINER RPCs that check role.
-- Roles: player < selector / scorer < admin (admin passes every has_role check).

-- ───────────────────────── Profiles, roles, settings ─────────────────────────
create table profiles (
  id            uuid primary key references auth.users on delete cascade,
  email         text not null check (email ~* '^[^@\s]+@gmail\.com$'),   -- Gmail only (Google sign-in)
  full_name     text not null default '' check (length(full_name) <= 80),
  phone         text check (phone ~ '^\+?[0-9]{10,15}$'),
  flat_no       text check (length(flat_no) between 1 and 20),  -- society unit; admin checks it before verifying payment
  tshirt_size   text check (tshirt_size in ('XS','S','M','L','XL','XXL','3XL')),
  terms_accepted_at timestamptz,                             -- set when the user ticks "I accept the T&C"
  dob           date,
  photo_url     text,                                        -- clear face photo, required to register
  playing_role  text check (playing_role in ('batter','bowler','all_rounder','wicket_keeper')),
  batting_hand  text check (batting_hand in ('right','left')),
  bowling_style text check (length(bowling_style) <= 40),   -- 'right-arm fast', 'left-arm spin'…
  role          text not null default 'player' check (role in ('player','selector','scorer','admin')),
  grade         text check (grade in ('A','B','C')),          -- confirmed by admin
  reg_paid      boolean not null default false,
  created_at    timestamptz not null default now()
);

create function has_role(r text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and (role = r or role = 'admin'))
$$;

create function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- Society tournament: Gmail accounts only. Raising here blocks the sign-up itself.
  if new.email is null or new.email !~* '^[^@\s]+@gmail\.com$' then
    raise exception 'Only Gmail accounts can register';
  end if;
  insert into profiles (id, email, full_name)
    values (new.id, lower(new.email), coalesce(new.raw_user_meta_data->>'full_name', ''));
  return new;
end $$;

-- A profile is ready to pay once every required field and the T&C are in.
create function profile_complete(p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = p
    and full_name <> '' and phone is not null and photo_url is not null
    and flat_no is not null and tshirt_size is not null and terms_accepted_at is not null)
$$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();

create table club_settings (
  id        int primary key default 1 check (id = 1),         -- single row
  club_name text not null default 'Kalika Mata Yuva Sports Club',
  upi_vpa   text not null default 'change-me@upi',            -- UPI ID payments go to
  reg_fee   numeric(10,2) not null default 299 check (reg_fee >= 0)   -- player fee, includes T-shirt, non-refundable
);
insert into club_settings default values;

-- ───────────────────────── Tournaments & teams ─────────────────────────
create table tournaments (
  id               bigint generated always as identity primary key,
  name             text not null,
  format           text not null check (format in ('league','knockout','groups_knockout')),
  venue            text,
  starts_on        date not null,
  ends_on          date not null check (ends_on >= starts_on),
  reg_closes_at    timestamptz not null,                      -- last moment to register (create a team / choose player)
  pay_closes_at    timestamptz,                               -- last moment to submit a payment (UTR); null = no limit
  selection_at     timestamptz,                               -- captains' rating meeting + lucky draw
  selection_venue  text check (length(selection_venue) <= 120),
  overs            int not null default 20 check (overs between 1 and 50),
  players_per_side int not null default 11 check (players_per_side between 2 and 11),  -- all out = this − 1 wickets
  entry_fee        numeric(10,2) not null default 999 check (entry_fee >= 0),  -- captain pays per team, non-refundable
  max_teams        int not null check (max_teams > 1),
  min_squad        int not null default 11 check (min_squad > 0),
  max_squad        int not null default 15 check (max_squad >= min_squad),
  max_grade_a      int check (max_grade_a >= 0),              -- null = no cap on Group A players per team
  bowler_overs     int check (bowler_overs > 0),              -- max overs per bowler; null = overs / 5, rounded up
  grade_only       text check (grade_only in ('A','B','C')),  -- null = open to all groups
  status           text not null default 'draft' check (status in ('draft','open','closed','live','completed')),
  created_at       timestamptz not null default now()
);

create table teams (
  id            bigint generated always as identity primary key,
  tournament_id bigint not null references tournaments on delete cascade,
  name          text not null check (length(name) between 2 and 40),
  logo_url      text,
  captain_id    uuid not null default auth.uid() references profiles,
  status        text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at    timestamptz not null default now(),
  unique (tournament_id, name),
  unique (id, tournament_id)                                  -- target for team_players composite FK
);

create table team_players (
  team_id       bigint not null,
  tournament_id bigint not null,
  player_id     uuid not null references profiles on delete cascade,
  primary key (team_id, player_id),
  unique (tournament_id, player_id),                          -- one team per player per tournament
  foreign key (team_id, tournament_id) references teams (id, tournament_id) on delete cascade
);

create function check_team() returns trigger
language plpgsql security definer set search_path = public as $$
declare t tournaments;
begin
  select * into t from tournaments where id = new.tournament_id;
  if t.status <> 'open' or now() > t.reg_closes_at then raise exception 'Registration is closed'; end if;
  if (select count(*) from teams where tournament_id = t.id and status <> 'rejected') >= t.max_teams then
    raise exception 'Tournament is full';
  end if;
  if exists (select 1 from teams where tournament_id = t.id and captain_id = new.captain_id and status <> 'rejected') then
    raise exception 'You already have a team in this tournament';
  end if;
  -- a registered player can't also become a captain (they'd pay ₹299 + ₹999)
  if exists (select 1 from payments where payer_id = new.captain_id and purpose = 'player_registration' and status <> 'rejected') then
    raise exception 'You''ve already registered as a player, so you can''t also register a team';
  end if;
  return new;
end $$;
create trigger teams_check before insert on teams for each row execute function check_team();

-- shortcut: two captains adding at the same instant can exceed a cap by one; add `for update` locking if that ever matters.
create function check_squad() returns trigger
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
create trigger team_players_check before insert on team_players for each row execute function check_squad();

-- ───────────────────────── Selection (Group A/B/C) ─────────────────────────
-- Overall = 50% best of batting/bowling + 25% the other one + 25% fielding,
-- so a pure batter or pure bowler isn't dragged down by the skill they don't do.
create table player_assessments (
  id              bigint generated always as identity primary key,
  player_id       uuid not null references profiles on delete cascade,
  assessor_id     uuid not null references profiles,
  scores          jsonb not null,                             -- {"batting":8,"bowling":4,"fielding":7}
  overall         numeric(4,2) not null check (overall between 1 and 10),
  suggested_grade text generated always as
                  (case when overall >= 7.5 then 'A' when overall >= 5 then 'B' else 'C' end) stored,
  created_at      timestamptz not null default now()
);

create function assess_player(p_player uuid, p_scores jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare lo numeric; hi numeric; bat numeric; bowl numeric; o numeric; g text;
begin
  if not has_role('selector') then raise exception 'Selectors only'; end if;
  if not p_scores ?& array['batting','bowling','fielding'] then
    raise exception 'batting, bowling and fielding scores are required';
  end if;
  select min(v), max(v) into lo, hi
    from (select value::numeric v from jsonb_each_text(p_scores) where value is not null) s;
  if lo < 1 or hi > 10 then raise exception 'Each score must be 1–10'; end if;
  bat := (p_scores->>'batting')::numeric; bowl := (p_scores->>'bowling')::numeric;
  -- all-rounders score highest; a top specialist can still reach A with good fielding
  o := 0.5 * greatest(bat, bowl) + 0.25 * least(bat, bowl) + 0.25 * (p_scores->>'fielding')::numeric;
  insert into player_assessments (player_id, assessor_id, scores, overall)
    values (p_player, auth.uid(), p_scores, round(o, 2)) returning suggested_grade into g;
  return g;
end $$;

create function set_grade(p_player uuid, p_grade text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role('admin') then raise exception 'Admins only'; end if;
  update profiles set grade = p_grade where id = p_player;
end $$;

create function set_role(p_user uuid, p_role text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role('admin') then raise exception 'Admins only'; end if;
  update profiles set role = p_role where id = p_user;
end $$;

create function set_team_status(p_team bigint, p_status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role('admin') then raise exception 'Admins only'; end if;
  update teams set status = p_status where id = p_team;
end $$;

-- ───────────────────────── Payments ─────────────────────────
create table payments (
  id          bigint generated always as identity primary key,  -- UPI note/reference = 'KYS-' || id
  payer_id    uuid not null default auth.uid() references profiles,
  purpose     text not null check (purpose in ('player_registration','team_entry')),
  team_id     bigint references teams on delete set null,
  amount      numeric(10,2) not null check (amount > 0),       -- set by trigger, never trusted from client
  method      text not null default 'upi_manual' check (method in ('upi_manual','razorpay','cash')),
  utr         text check (utr ~ '^[A-Za-z0-9]{6,35}$'),
  pay_by      date,                                           -- "skip for now": the day the payer says they'll pay (≤ deadline)
  proof_path  text,                                            -- Storage path in 'proofs' bucket
  status      text not null default 'pending' check (status in ('pending','verified','rejected')),
  verified_by uuid references profiles,
  verified_at timestamptz,
  note        text,
  created_at  timestamptz not null default now(),
  unique (method, utr),                                        -- same UTR can't be claimed twice
  check (purpose <> 'team_entry' or team_id is not null)
);
-- one open/paid payment per team and per player registration
create unique index payments_one_team on payments (team_id)
  where purpose = 'team_entry' and status <> 'rejected';
create unique index payments_one_reg on payments (payer_id)
  where purpose = 'player_registration' and status <> 'rejected';

-- The season in progress (one at a time): newest tournament that isn't a draft.
create function current_season() returns tournaments
language sql stable security definer set search_path = public as $$
  select * from tournaments where status <> 'draft' order by starts_on desc, id desc limit 1
$$;

create function set_payment_amount() returns trigger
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
create trigger payments_amount before insert on payments for each row execute function set_payment_amount();

-- UTRs can be submitted until the payment deadline (admin can extend it).
create function check_pay_deadline() returns trigger
language plpgsql security definer set search_path = public as $$
declare s tournaments := current_season();
begin
  if new.utr is distinct from old.utr and now() > s.pay_closes_at then
    raise exception 'The payment deadline (%) has passed', to_char(s.pay_closes_at at time zone 'Asia/Kolkata', 'DD Mon');
  end if;
  if new.pay_by is distinct from old.pay_by and new.pay_by is not null then
    if new.pay_by < (now() at time zone 'Asia/Kolkata')::date then raise exception 'Pick today or a later date'; end if;
    if new.pay_by > (coalesce(s.pay_closes_at, s.reg_closes_at) at time zone 'Asia/Kolkata')::date then
      raise exception 'Pick a date on or before %', to_char(coalesce(s.pay_closes_at, s.reg_closes_at) at time zone 'Asia/Kolkata', 'DD Mon');
    end if;
  end if;
  return new;
end $$;
create trigger payments_deadline before update on payments for each row execute function check_pay_deadline();

create function verify_payment(p_id bigint, p_ok boolean, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare p payments;
begin
  if not has_role('admin') then raise exception 'Admins only'; end if;
  update payments
     set status = case when p_ok then 'verified' else 'rejected' end,
         verified_by = auth.uid(), verified_at = now(), note = p_note
   where id = p_id and status = 'pending'
   returning * into p;
  if not found then raise exception 'Payment % is not pending', p_id; end if;
  if p_ok then
    if p.purpose = 'team_entry' then update teams set status = 'approved' where id = p.team_id; end if;
    -- player fee, or captain's team entry (which includes the captain's registration)
    update profiles set reg_paid = true where id = p.payer_id;
  end if;
end $$;

-- ───────────────────────── Matches & ball-by-ball scoring ─────────────────────────
create table matches (
  id              bigint generated always as identity primary key,
  tournament_id   bigint not null references tournaments on delete cascade,
  round           text,                                       -- 'League R1', 'Semi-final'…
  team_a          bigint not null references teams,
  team_b          bigint not null references teams,
  starts_at       timestamptz,
  venue           text,
  overs           int not null check (overs between 1 and 50), -- copied from tournament; lower it for rain-shortened games
  toss_winner     bigint references teams,
  toss_decision   text check (toss_decision in ('bat','bowl')),
  batting_first   bigint references teams,
  current_innings smallint not null default 1 check (current_innings between 1 and 20),
  status          text not null default 'scheduled' check (status in ('scheduled','live','completed','abandoned')),
  scorer_id       uuid references profiles,                   -- user the admin assigned to score this match
  -- totals below are maintained only by recalc_match()
  runs_a int not null default 0, wkts_a int not null default 0, balls_a int not null default 0,
  runs_b int not null default 0, wkts_b int not null default 0, balls_b int not null default 0,
  winner          bigint references teams,                    -- null + completed = tie
  result          text,                                       -- 'Tigers won by 4 wickets'
  check (team_a <> team_b),
  check (winner is null or winner in (team_a, team_b)),
  check (batting_first is null or batting_first in (team_a, team_b))
);

create function match_defaults() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.overs is null then select overs into new.overs from tournaments where id = new.tournament_id; end if;
  return new;
end $$;
create trigger matches_defaults before insert on matches for each row execute function match_defaults();

create table deliveries (
  id           bigint generated always as identity primary key,
  match_id     bigint not null references matches on delete cascade,
  innings      smallint not null check (innings between 1 and 20),
  over_no      int not null,                                  -- 0-based over, set by record_ball()
  ball_no      int not null,                                  -- 1..6 legal ball in over (extras repeat the number)
  striker      uuid not null references profiles,
  non_striker  uuid not null references profiles,
  bowler       uuid not null references profiles,
  runs_bat     int not null default 0 check (runs_bat between 0 and 7),
  extra_type   text check (extra_type in ('wide','noball','bye','legbye')),
  extras       int not null default 0 check (extras between 0 and 7),
  wicket_type  text check (wicket_type in ('bowled','caught','lbw','stumped','hit_wicket','run_out','retired_hurt','retired_out','obstructing')),
  dismissed    uuid references profiles,
  fielder      uuid references profiles,                      -- catcher / run-out fielder / keeper
  remark       text check (length(remark) <= 140),           -- scorer's note, shown in the commentary
  created_by   uuid default auth.uid(),
  created_at   timestamptz not null default now(),
  check ((extra_type is null) = (extras = 0)),
  check (extra_type is distinct from 'wide' or runs_bat = 0),
  check (extra_type not in ('bye','legbye') or runs_bat = 0),
  check ((wicket_type is null) = (dismissed is null)),
  check (dismissed is null or dismissed in (striker, non_striker))
);
create index on deliveries (match_id, innings, id);
create index on matches (tournament_id, starts_at);

-- Recomputes totals, innings and result from the deliveries. Called after every ball and every undo.
-- Which team bats in innings p_inn (same rule as battingSide() in src/lib/score.ts).
create function bat_team(m matches, p_inn int) returns bigint
language sql immutable as $$
  select case when (p_inn % 2 = 1) = (((p_inn - 1) / 2) % 2 = 0) then f else s end
  from (select coalesce(m.batting_first, m.team_a) as f,
               case when coalesce(m.batting_first, m.team_a) = m.team_a then m.team_b else m.team_a end as s) x
$$;

create function recalc_match(p_match bigint) returns void
language plpgsql security definer set search_path = public as $$
declare m matches; pps int; mx int; bat2 bigint; ao1 int; ao2 int;
        r1 int; w1 int; b1 int; r2 int; w2 int; b2 int; win bigint; res text; cur int; done boolean := false;
        k int; i1 int; t1 bigint; t2 bigint; sa1 int; sa2 int; sr1 int; sw1 int; sb1 int; sr2 int; sw2 int; sb2 int;
begin
  select * into m from matches where id = p_match;
  select players_per_side into pps from tournaments where id = m.tournament_id;
  mx := m.overs * 6;
  bat2 := case when m.batting_first = m.team_a then m.team_b else m.team_a end;
  -- all out when one batter is left: a 7-player team is all out at 6 wickets even when sides are 8
  ao1 := greatest(1, least(pps, (select count(*) from team_players where team_id = m.batting_first)::int) - 1);
  ao2 := greatest(1, least(pps, (select count(*) from team_players where team_id = bat2)::int) - 1);
  select coalesce(sum(runs_bat + extras) filter (where innings = 1), 0),
         count(*) filter (where innings = 1 and wicket_type is not null and wicket_type <> 'retired_hurt'),
         count(*) filter (where innings = 1 and (extra_type is null or extra_type in ('bye','legbye'))),
         coalesce(sum(runs_bat + extras) filter (where innings = 2), 0),
         count(*) filter (where innings = 2 and wicket_type is not null and wicket_type <> 'retired_hurt'),
         count(*) filter (where innings = 2 and (extra_type is null or extra_type in ('bye','legbye')))
    into r1, w1, b1, r2, w2, b2
    from deliveries where match_id = p_match;
  cur := case when w1 >= ao1 or b1 >= mx then 2 else 1 end;

  if r2 > r1 then
    win := bat2; done := true;
    res := (select name from teams where id = bat2) || ' won by ' || (ao2 - w2) || ' wicket' || case when ao2 - w2 = 1 then '' else 's' end;
  elsif w2 >= ao2 or b2 >= mx then
    if r1 > r2 then
      win := m.batting_first; done := true;
      res := (select name from teams where id = m.batting_first) || ' won by ' || (r1 - r2) || ' run' || case when r1 - r2 = 1 then '' else 's' end;
    else
      -- tied: super overs until someone wins
      res := 'Match tied · super over';
      k := 1;
      loop
        i1 := 2 * k + 1; cur := i1;
        t1 := bat_team(m, i1); t2 := bat_team(m, i1 + 1);
        sa1 := least(2, greatest(1, least(pps, (select count(*) from team_players where team_id = t1)::int) - 1));
        sa2 := least(2, greatest(1, least(pps, (select count(*) from team_players where team_id = t2)::int) - 1));
        select coalesce(sum(runs_bat + extras) filter (where innings = i1), 0),
               count(*) filter (where innings = i1 and wicket_type is not null and wicket_type <> 'retired_hurt'),
               count(*) filter (where innings = i1 and (extra_type is null or extra_type in ('bye','legbye'))),
               coalesce(sum(runs_bat + extras) filter (where innings = i1 + 1), 0),
               count(*) filter (where innings = i1 + 1 and wicket_type is not null and wicket_type <> 'retired_hurt'),
               count(*) filter (where innings = i1 + 1 and (extra_type is null or extra_type in ('bye','legbye')))
          into sr1, sw1, sb1, sr2, sw2, sb2
          from deliveries where match_id = p_match;
        exit when not (sw1 >= sa1 or sb1 >= 6);  -- first super over innings still going
        cur := i1 + 1;
        if sr2 > sr1 or ((sw2 >= sa2 or sb2 >= 6) and sr1 > sr2) then
          win := case when sr2 > sr1 then t2 else t1 end; done := true;
          res := 'Match tied · ' || (select name from teams where id = win) || ' won the super over'
              || case when k > 1 then ' (' || k || ')' else '' end
              || ': ' || (select name from teams where id = t1) || ' ' || sr1 || '/' || sw1
              || ', ' || (select name from teams where id = t2) || ' ' || sr2 || '/' || sw2;
          exit;
        end if;
        exit when not (sw2 >= sa2 or sb2 >= 6);  -- second super over innings still going
        k := k + 1;                              -- super over tied too: another one
      end loop;
    end if;
  end if;

  update matches set
    current_innings = cur,
    status = case when done then 'completed' else 'live' end,
    winner = win, result = res,
    runs_a  = case when batting_first = team_a then r1 else r2 end,
    wkts_a  = case when batting_first = team_a then w1 else w2 end,
    balls_a = case when batting_first = team_a then b1 else b2 end,
    runs_b  = case when batting_first = team_b then r1 else r2 end,
    wkts_b  = case when batting_first = team_b then w1 else w2 end,
    balls_b = case when batting_first = team_b then b1 else b2 end
  where id = p_match;
end $$;
revoke execute on function recalc_match(bigint) from public, anon, authenticated;

-- Who may score a match: the user the admin assigned to it, any scorer, or an admin.
create function can_score(p_match bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select has_role('scorer') or exists (select 1 from matches where id = p_match and scorer_id = auth.uid())
$$;

create function start_match(p_match bigint, p_toss_winner bigint, p_decision text) returns void
language plpgsql security definer set search_path = public as $$
declare m matches;
begin
  if not can_score(p_match) then raise exception 'Only the assigned scorer can score this match'; end if;
  select * into m from matches where id = p_match for update;
  if not found or m.status <> 'scheduled' then raise exception 'Match is not scheduled'; end if;
  if p_toss_winner not in (m.team_a, m.team_b) then raise exception 'Toss winner must be one of the two teams'; end if;
  update matches set toss_winner = p_toss_winner, toss_decision = p_decision, status = 'live',
    batting_first = case when p_decision = 'bat' then p_toss_winner
                         when p_toss_winner = team_a then team_b else team_a end
  where id = p_match;
end $$;

create function record_ball(p_match bigint, p_striker uuid, p_non_striker uuid, p_bowler uuid,
                            p_runs_bat int default 0, p_extra_type text default null, p_extras int default 0,
                            p_wicket_type text default null, p_dismissed uuid default null, p_fielder uuid default null,
                            p_remark text default null)
returns bigint
language plpgsql security definer set search_path = public as $$
declare m matches; bat bigint; bowl bigint; n int; did bigint; prev uuid; cap int;
begin
  if not can_score(p_match) then raise exception 'Only the assigned scorer can score this match'; end if;
  select * into m from matches where id = p_match for update;
  if not found or m.status <> 'live' then raise exception 'Match is not live'; end if;
  bat  := bat_team(m, m.current_innings);
  bowl := case when bat = m.team_a then m.team_b else m.team_a end;
  if p_striker = p_non_striker or (select count(*) from team_players
       where team_id = bat and player_id in (p_striker, p_non_striker)) <> 2 then
    raise exception 'Striker and non-striker must be two players of the batting team';
  end if;
  if not exists (select 1 from team_players where team_id = bowl and player_id = p_bowler) then
    raise exception 'Bowler must be in the bowling team';
  end if;
  select count(*) into n from deliveries
   where match_id = p_match and innings = m.current_innings and (extra_type is null or extra_type in ('bye','legbye'));
  -- International rules: nobody bowls two overs in a row, and each bowler has an over limit.
  select bowler into prev from deliveries
   where match_id = p_match and innings = m.current_innings and over_no = n / 6 - 1 order by id desc limit 1;
  if prev = p_bowler then raise exception 'A bowler cannot bowl two overs in a row'; end if;
  select coalesce(bowler_overs, ceil(m.overs / 5.0)::int) into cap from tournaments where id = m.tournament_id;
  if (select count(distinct over_no) from deliveries where match_id = p_match and innings = m.current_innings
        and bowler = p_bowler and over_no <> n / 6) >= cap then
    raise exception 'This bowler has already bowled % overs (the limit)', cap;
  end if;
  insert into deliveries (match_id, innings, over_no, ball_no, striker, non_striker, bowler,
                          runs_bat, extra_type, extras, wicket_type, dismissed, fielder, remark)
  values (p_match, m.current_innings, n / 6, n % 6 + 1, p_striker, p_non_striker, p_bowler,
          p_runs_bat, p_extra_type, p_extras, p_wicket_type,
          case when p_wicket_type is not null then coalesce(p_dismissed, p_striker) end, p_fielder,
          nullif(trim(p_remark), ''))
  returning id into did;
  perform recalc_match(p_match);
  return did;
end $$;

create function undo_last_ball(p_match bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not can_score(p_match) then raise exception 'Only the assigned scorer can score this match'; end if;
  perform 1 from matches where id = p_match and status in ('live','completed') for update;
  if not found then raise exception 'Match is not live'; end if;
  delete from deliveries where id = (select max(id) from deliveries where match_id = p_match);
  perform recalc_match(p_match);
end $$;

-- Add or change the remark on any ball (shown in the ball-by-ball commentary).
create function set_ball_remark(p_ball bigint, p_remark text) returns void
language plpgsql security definer set search_path = public as $$
declare mid bigint;
begin
  select match_id into mid from deliveries where id = p_ball;
  if not found or not can_score(mid) then raise exception 'Only the assigned scorer can score this match'; end if;
  update deliveries set remark = nullif(trim(p_remark), '') where id = p_ball;
end $$;

-- ───────────────────────── Public views (scorecards, stats, points table) ─────────────────────────
-- Owner-rights view on purpose: exposes only safe columns of profiles (no phone/DOB).
create view public_players as
  select id, full_name, photo_url, playing_role, batting_hand, bowling_style, grade from profiles;

-- shortcut: every 4/6 off the bat counts as a boundary (an all-run 4 is rare); add a boundary flag if it matters.
create view batting_card with (security_invoker = true) as
  select match_id, innings, player_id,
         sum(runs) as runs, sum(balls) as balls, sum(fours) as fours, sum(sixes) as sixes, bool_or(out) as out
  from (
    select match_id, innings, striker as player_id, runs_bat as runs,
           (extra_type is distinct from 'wide')::int as balls,
           (runs_bat = 4)::int as fours, (runs_bat = 6)::int as sixes, false as out
    from deliveries
    union all
    select match_id, innings, dismissed, 0, 0, 0, 0, true
    from deliveries where wicket_type is not null and wicket_type <> 'retired_hurt'
  ) x
  group by match_id, innings, player_id;

create view bowling_card with (security_invoker = true) as
  select match_id, innings, bowler as player_id,
         count(*) filter (where extra_type is null or extra_type in ('bye','legbye'))           as balls,
         sum(runs_bat + case when extra_type in ('wide','noball') then extras else 0 end)       as runs,
         count(*) filter (where wicket_type in ('bowled','caught','lbw','stumped','hit_wicket')) as wickets,
         count(*) filter (where extra_type = 'wide')   as wides,
         count(*) filter (where extra_type = 'noball') as noballs
  from deliveries
  group by match_id, innings, bowler;

create view batting_stats with (security_invoker = true) as
  select m.tournament_id, c.player_id,
         count(*) as innings, sum(c.runs) as runs, sum(c.balls) as balls,
         sum(c.fours) as fours, sum(c.sixes) as sixes, max(c.runs) as highest,
         count(*) filter (where c.out) as outs,
         round(100.0 * sum(c.runs) / nullif(sum(c.balls), 0), 2)                 as strike_rate,
         round(sum(c.runs)::numeric / nullif(count(*) filter (where c.out), 0), 2) as average
  from batting_card c join matches m on m.id = c.match_id
  where c.innings <= 2  -- super overs stay out of player stats
  group by m.tournament_id, c.player_id;

create view bowling_stats with (security_invoker = true) as
  select m.tournament_id, c.player_id,
         (sum(c.balls)::int / 6) || '.' || (sum(c.balls)::int % 6) as overs,   -- 23 balls -> '3.5'
         sum(c.runs) as runs, sum(c.wickets) as wickets,
         round(6.0 * sum(c.runs) / nullif(sum(c.balls), 0), 2) as economy
  from bowling_card c join matches m on m.id = c.match_id
  where c.innings <= 2
  group by m.tournament_id, c.player_id;

-- Points: win 2, tie / no result 1. NRR: a team bowled out counts as having faced its full overs (ICC rule).
-- League stage only (round empty, 'League…' or 'Group…'): semi-finals, finals and play-offs don't change the table.
-- All out = squad size − 1 (capped by players per side), the same rule recalc_match() uses; NRR then counts full overs.
create view standings with (security_invoker = true) as
  with r as (
    select m.tournament_id, m.status, m.winner, m.overs, x.*,
           greatest(1, least(tr.players_per_side, (select count(*) from team_players where team_id = x.team_id)::int) - 1) as ao_f,
           greatest(1, least(tr.players_per_side, (select count(*) from team_players where team_id = x.opp_id)::int) - 1) as ao_a
    from matches m
    join tournaments tr on tr.id = m.tournament_id
    cross join lateral (values
      (m.team_a, m.team_b, m.runs_a, m.wkts_a, m.balls_a, m.runs_b, m.wkts_b, m.balls_b),
      (m.team_b, m.team_a, m.runs_b, m.wkts_b, m.balls_b, m.runs_a, m.wkts_a, m.balls_a)
    ) x(team_id, opp_id, rf, wf, bf, ra, wa, ba)
    where m.status in ('completed', 'abandoned')
      and (m.round is null or m.round ~* '^\s*(league|group)')
  )
  select t.tournament_id, t.id as team_id, t.name,
         count(r.team_id)                                                     as played,
         count(*) filter (where r.winner = t.id)                              as won,
         count(*) filter (where r.winner <> t.id)                             as lost,
         count(*) filter (where r.status = 'completed' and r.winner is null)  as tied,
         count(*) filter (where r.status = 'abandoned')                       as no_result,
         2 * count(*) filter (where r.winner = t.id)
           + count(*) filter (where r.team_id is not null and r.winner is null) as pts,
         round(
             6.0 * sum(r.rf) filter (where r.status = 'completed')
               / nullif(sum(case when r.wf >= r.ao_f then r.overs * 6 else r.bf end) filter (where r.status = 'completed'), 0)
           - 6.0 * sum(r.ra) filter (where r.status = 'completed')
               / nullif(sum(case when r.wa >= r.ao_a then r.overs * 6 else r.ba end) filter (where r.status = 'completed'), 0)
         , 3) as nrr,
         -- the working behind NRR, so anyone can check it (balls: all out counts the full overs)
         coalesce(sum(r.rf) filter (where r.status = 'completed'), 0)                                                      as runs_for,
         coalesce(sum(case when r.wf >= r.ao_f then r.overs * 6 else r.bf end) filter (where r.status = 'completed'), 0) as balls_for,
         coalesce(sum(r.ra) filter (where r.status = 'completed'), 0)                                                      as runs_against,
         coalesce(sum(case when r.wa >= r.ao_a then r.overs * 6 else r.ba end) filter (where r.status = 'completed'), 0) as balls_against
  from teams t
  left join r on r.team_id = t.id
  where t.status = 'approved'
  group by t.tournament_id, t.id, t.name;

-- ───────────────────────── API privileges ─────────────────────────
-- New Supabase projects don't expose new tables to the API automatically. These grants open
-- them; the RLS policies below still decide which rows each user may read or change.
-- (Also in docs/migrations/001-grants.sql for projects that already ran this file.)
grant usage on schema public to anon, authenticated;
grant select on all tables in schema public to anon, authenticated;
grant insert, update, delete on tournaments, matches to authenticated;
grant update on club_settings to authenticated;
grant insert, delete on teams, team_players to authenticated;
grant insert, delete on payments to authenticated;
grant execute on function has_role(text) to anon, authenticated;
grant execute on function profile_complete(uuid), assess_player(uuid, jsonb), set_grade(uuid, text),
  set_role(uuid, text), set_team_status(bigint, text), verify_payment(bigint, boolean, text),
  start_match(bigint, bigint, text), undo_last_ball(bigint), set_ball_remark(bigint, text), can_score(bigint),
  record_ball(bigint, uuid, uuid, uuid, int, text, int, text, uuid, uuid, text) to authenticated;

-- ───────────────────────── Row Level Security ─────────────────────────
alter table profiles           enable row level security;
alter table club_settings      enable row level security;
alter table tournaments        enable row level security;
alter table teams              enable row level security;
alter table team_players       enable row level security;
alter table player_assessments enable row level security;
alter table payments           enable row level security;
alter table matches            enable row level security;
alter table deliveries         enable row level security;

create policy "self or admin read"  on profiles for select using (id = auth.uid() or has_role('admin'));
create policy "self update"         on profiles for update using (id = auth.uid());
-- users may edit only these columns; role/grade/reg_paid change only via RPCs above
revoke update on profiles from anon, authenticated;
grant update (full_name, phone, flat_no, tshirt_size, terms_accepted_at, dob, photo_url, playing_role, batting_hand, bowling_style) on profiles to authenticated;

create policy "public read"  on club_settings for select using (true);
create policy "admin write"  on club_settings for update using (has_role('admin'));

create policy "public read"  on tournaments for select using (status <> 'draft' or has_role('admin'));
create policy "admin write"  on tournaments for all using (has_role('admin')) with check (has_role('admin'));

create policy "public read"     on teams for select using (true);
create policy "captain create"  on teams for insert with check (captain_id = auth.uid() and status = 'pending');
create policy "captain edit"    on teams for update using (captain_id = auth.uid() and status = 'pending');
create policy "captain delete"  on teams for delete using ((captain_id = auth.uid() and status = 'pending') or has_role('admin'));
revoke update on teams from anon, authenticated;
grant update (name, logo_url) on teams to authenticated;      -- status only via set_team_status / verify_payment

create policy "public read" on team_players for select using (true);
create policy "captain manage" on team_players for all
  using      (has_role('admin') or exists (select 1 from teams t where t.id = team_id and t.captain_id = auth.uid() and t.status = 'pending'))
  with check (has_role('admin') or exists (select 1 from teams t where t.id = team_id and t.captain_id = auth.uid() and t.status = 'pending'));

create policy "own or selector read" on player_assessments for select
  using (player_id = auth.uid() or has_role('selector'));     -- writes only via assess_player()

create policy "own or admin read" on payments for select using (payer_id = auth.uid() or has_role('admin'));
create policy "own create"        on payments for insert
  with check (payer_id = auth.uid() and status = 'pending' and verified_by is null and method <> 'cash');
create policy "own submit utr"    on payments for update using (payer_id = auth.uid() and status = 'pending');
create policy "own cancel unpaid" on payments for delete using (payer_id = auth.uid() and status = 'pending' and utr is null);  -- switch player ↔ captain before paying
revoke update on payments from anon, authenticated;
grant update (utr, proof_path, pay_by) on payments to authenticated;  -- verification only via verify_payment()

-- Admin creates fixtures, assigns scorers, abandons matches; live scoring only via start_match / record_ball / undo_last_ball.
create policy "public read" on matches    for select using (true);
create policy "admin write" on matches    for all using (has_role('admin')) with check (has_role('admin'));
create policy "public read" on deliveries for select using (true);

-- ───────────────────────── Realtime & Storage ─────────────────────────
alter publication supabase_realtime add table matches, deliveries;

insert into storage.buckets (id, name, public) values ('avatars', 'avatars', true), ('proofs', 'proofs', false);
-- files go under '<user id>/...'
create policy "avatar own write"  on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "avatar own update" on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "proof own write"   on storage.objects for insert to authenticated
  with check (bucket_id = 'proofs' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "proof own/admin read" on storage.objects for select to authenticated
  using (bucket_id = 'proofs' and ((storage.foldername(name))[1] = auth.uid()::text or public.has_role('admin')));

-- First admin: after signing up, run once in SQL editor:
--   update profiles set role = 'admin' where id = (select id from auth.users where email = 'you@example.com');

-- ───────────────────────── Lucky draw (same as docs/migrations/013) ─────────────────────────

alter table team_players add column if not exists drawn_at timestamptz;   -- null = placed by hand

-- Players still waiting to be drawn: paid, not a captain, not in a team yet. Names and groups only.
create or replace function draw_pool(p_tournament bigint)
returns table (id uuid, full_name text, photo_url text, grade text)
language sql stable security definer set search_path = public as $$
  select p.id, p.full_name, p.photo_url, p.grade from profiles p
  where p.reg_paid and p.full_name is not null
    and not exists (select 1 from team_players tp where tp.tournament_id = p_tournament and tp.player_id = p.id)
    and not exists (select 1 from teams t where t.tournament_id = p_tournament and t.captain_id = p.id and t.status <> 'rejected')
  order by p.full_name;
$$;

-- Every pick ever made, kept for good: anyone can read it, and nobody can change or delete it from the app.
-- So a draw can't be quietly re-run, and a player moved by hand afterwards shows up as moved.
create table if not exists draw_log (
  id            bigint generated always as identity primary key,
  tournament_id bigint not null references tournaments on delete cascade,
  player_id     uuid not null references profiles on delete cascade,
  team_id       bigint not null references teams on delete cascade,
  grade         text,
  drawn_at      timestamptz not null default now()
);
alter table draw_log enable row level security;
drop policy if exists "public read" on draw_log;
create policy "public read" on draw_log for select using (true);   -- no insert/update/delete policy: only draw_next() writes
grant select on draw_log to anon, authenticated;

-- One pick: Group A first, then B, then C, then ungraded. A random player from that group goes to the
-- approved team with the fewest players of that group (then the fewest players, then random), so every
-- team gets the same share of each group. Captains in the squad count in their own group.
-- Team sizes stay equal: no team gets more than its fair share of drawn players (12 players, 4 teams = 3 each).
create or replace function draw_next(p_tournament bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t tournaments; g text; pl uuid; tm bigint; left_n int; fair int;
begin
  if not has_role('admin') then raise exception 'Admins only'; end if;
  select * into t from tournaments where id = p_tournament;
  if not found then raise exception 'No such season'; end if;
  select d.grade into g from draw_pool(p_tournament) d
    order by coalesce(d.grade, 'Z') limit 1;
  if not found then raise exception 'Everyone has been drawn'; end if;
  -- fair share = everyone placed or still waiting (captains apart) / teams, rounded up
  select ceil((
      (select count(*) from team_players x where x.tournament_id = p_tournament
         and not exists (select 1 from teams c where c.tournament_id = p_tournament and c.captain_id = x.player_id))
      + (select count(*) from draw_pool(p_tournament)))::numeric
    / nullif((select count(*) from teams c where c.tournament_id = p_tournament and c.status = 'approved'), 0))
    into fair;
  select d.id into pl from draw_pool(p_tournament) d
    where d.grade is not distinct from g order by random() limit 1;
  select tt.id into tm from teams tt
    where tt.tournament_id = p_tournament and tt.status = 'approved'
      and (select count(*) from team_players x where x.team_id = tt.id) < t.max_squad
      and (select count(*) from team_players x where x.team_id = tt.id and x.player_id is distinct from tt.captain_id) < fair
      and (g is distinct from 'A' or t.max_grade_a is null or (select count(*) from team_players x join profiles p on p.id = x.player_id
           where x.team_id = tt.id and p.grade = 'A') < t.max_grade_a)
    order by (select count(*) from team_players x join profiles p on p.id = x.player_id
              where x.team_id = tt.id and p.grade is not distinct from g),
             (select count(*) from team_players x where x.team_id = tt.id), random()
    limit 1;
  if tm is null then raise exception 'No team has room for another Group % player', coalesce(g, '–'); end if;
  insert into team_players (team_id, tournament_id, player_id, drawn_at) values (tm, p_tournament, pl, now());
  insert into draw_log (tournament_id, player_id, team_id, grade) values (p_tournament, pl, tm, g);
  select count(*) into left_n from draw_pool(p_tournament);
  return jsonb_build_object('player_id', pl, 'team_id', tm, 'grade', g, 'left', left_n);
end $$;

revoke execute on function draw_next(bigint) from public, anon;
grant execute on function draw_next(bigint) to authenticated;
grant execute on function draw_pool(bigint) to anon, authenticated;

-- the draw page updates the moment a pick is made
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'team_players') then
    alter publication supabase_realtime add table team_players;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'draw_log') then
    alter publication supabase_realtime add table draw_log;
  end if;
end $$;

-- ───────────────────────── Ledger (same as docs/migrations/014) ─────────────────────────
create table if not exists expenses (
  id            bigint generated always as identity primary key,
  tournament_id bigint references tournaments on delete set null,
  spent_on      date not null default (now() at time zone 'Asia/Kolkata')::date,
  item          text not null check (length(trim(item)) between 2 and 120),   -- 'T-shirts (40)', 'Ground booking'
  amount        numeric(10,2) not null check (amount > 0),
  paid_to       text,
  created_by    uuid default auth.uid() references profiles,
  created_at    timestamptz not null default now()
);
alter table expenses enable row level security;
drop policy if exists "admin all" on expenses;
create policy "admin all" on expenses for all using (has_role('admin')) with check (has_role('admin'));
grant select, insert, update, delete on expenses to authenticated;

create or replace function set_payment_amount() returns trigger
language plpgsql security definer set search_path = public as $$
declare s tournaments := current_season();
begin
  if not profile_complete(new.payer_id) then
    raise exception 'Complete your profile (name, contact, photo, flat no., T-shirt size) and accept the T&C first';
  end if;
  -- admins recording cash aren't held to the deadlines
  if new.purpose = 'player_registration' and now() > s.reg_closes_at and not has_role('admin') then
    raise exception 'Registration closed on %', to_char(s.reg_closes_at at time zone 'Asia/Kolkata', 'DD Mon');
  end if;
  if now() > s.pay_closes_at and not has_role('admin') then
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

-- Cash handed to a committee member: recorded as a payment (method 'cash') and approved at once,
-- exactly like an approved UPI payment. Uses the person's open payment if they started one.
create or replace function record_cash(p_payer uuid) returns bigint
language plpgsql security definer set search_path = public as $$
declare s tournaments := current_season(); tm bigint; pur text; pid bigint;
begin
  if not has_role('admin') then raise exception 'Admins only'; end if;
  select id into tm from teams where tournament_id = s.id and captain_id = p_payer and status <> 'rejected';
  pur := case when tm is null then 'player_registration' else 'team_entry' end;
  if exists (select 1 from payments where payer_id = p_payer and purpose = pur and status = 'verified'
             and (tm is null or team_id = tm)) then
    raise exception 'Already paid';
  end if;
  select id into pid from payments where payer_id = p_payer and purpose = pur and status = 'pending'
    and (tm is null or team_id = tm);
  if pid is null then
    insert into payments (payer_id, purpose, team_id, amount, method) values (p_payer, pur, tm, 1, 'cash')
      returning id into pid;
  else
    update payments set method = 'cash' where id = pid;
  end if;
  perform verify_payment(pid, true, 'Cash received');
  return pid;
end $$;
revoke execute on function record_cash(uuid) from public, anon;
grant execute on function record_cash(uuid) to authenticated;

-- ───────────────────────── Players without Gmail (same as docs/migrations/015) ─────────────────────────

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

-- ───────────────────────── Flat number optional (same as docs/migrations/016) ─────────────────────────
create or replace function profile_complete(p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = p
    and full_name <> '' and phone is not null and (photo_url is not null or email like '%@kysc.invalid')
    and tshirt_size is not null and terms_accepted_at is not null)
$$;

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
  update profiles set full_name = trim(p_name), phone = p_phone, flat_no = nullif(trim(coalesce(p_flat, '')), ''),
         tshirt_size = p_tshirt, terms_accepted_at = now() where id = uid;
  return uid;
end $$;

-- ───────────────────────── Club money summary (same as docs/migrations/017) ─────────────────────────

create or replace function ledger_summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not (has_role('admin') or exists (select 1 from profiles where id = auth.uid() and reg_paid)) then
    raise exception 'Only members who have paid can see the club money summary';
  end if;
  select jsonb_build_object(
    'upi',      coalesce((select sum(amount) from payments where status = 'verified' and method <> 'cash'), 0),
    'cash',     coalesce((select sum(amount) from payments where status = 'verified' and method = 'cash'), 0),
    'players',  (select count(*) from payments where status = 'verified' and purpose = 'player_registration'),
    'teams',    (select count(*) from payments where status = 'verified' and purpose = 'team_entry'),
    'spent',    coalesce((select sum(amount) from expenses), 0),
    'expenses', coalesce((select jsonb_agg(jsonb_build_object('on', spent_on, 'item', item, 'paid_to', paid_to, 'amount', amount) order by spent_on, id) from expenses), '[]'::jsonb)
  ) into r;
  return r;
end $$;
revoke all on function ledger_summary() from public, anon;
grant execute on function ledger_summary() to authenticated;

-- ───────────────────────── Remove a team (same as docs/migrations/018) ─────────────────────────
create or replace function remove_team(p_team bigint) returns void
language plpgsql security definer set search_path = public as $$
declare t teams;
begin
  if not has_role('admin') then raise exception 'Admins only'; end if;
  select * into t from teams where id = p_team;
  if not found then raise exception 'Team not found'; end if;
  if t.status = 'approved' then raise exception 'This team is already approved. Only a team waiting for approval can be removed.'; end if;
  if exists (select 1 from payments where team_id = p_team and (status = 'verified' or (status = 'pending' and utr is not null))) then
    raise exception 'This team has an approved payment, or a UTR still waiting to be checked. Reject that payment first.';
  end if;
  delete from payments where team_id = p_team;
  delete from team_players where team_id = p_team;
  delete from teams where id = p_team;
end $$;
revoke all on function remove_team(bigint) from public, anon;
grant execute on function remove_team(bigint) to authenticated;

-- ───────────────────────── Club ledger page (same as docs/migrations/019) ─────────────────────────
create or replace function ledger_book() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (has_role('admin') or exists (select 1 from profiles where id = auth.uid() and reg_paid)) then
    raise exception 'Only members who have paid can see the club ledger';
  end if;
  return coalesce((select jsonb_agg(x order by x->>'at', x->>'k') from (
    select jsonb_build_object('at', coalesce(p.verified_at, p.created_at), 'k', 'a' || p.id, 'in', p.amount, 'out', 0,
      'what', case when p.purpose = 'team_entry' then 'Team entry' else 'Player fee' end,
      'who', pr.full_name, 'team', t.name, 'how', case when p.method = 'cash' then 'Cash' else 'UPI' end) x
      from payments p join profiles pr on pr.id = p.payer_id left join teams t on t.id = p.team_id
      where p.status = 'verified'
    union all
    select jsonb_build_object('at', e.spent_on::timestamptz + interval '12 hours', 'k', 'b' || e.id, 'in', 0, 'out', e.amount,
      'what', e.item, 'who', e.paid_to, 'team', null, 'how', null)
      from expenses e
  ) s), '[]'::jsonb);
end $$;
revoke all on function ledger_book() from public, anon;
grant execute on function ledger_book() to authenticated;

-- ───────────────────────── Phone notifications (same as docs/migrations/020) ─────────────────────────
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

-- ───────────────────────── Mobile / flat limits (same as docs/migrations/021) ─────────────────────────
alter table profiles drop constraint if exists profiles_phone_check;
alter table profiles add constraint profiles_phone_check check (phone ~ '^\+91[6-9][0-9]{9}$') not valid;
alter table profiles drop constraint if exists profiles_flat_no_check;
alter table profiles add constraint profiles_flat_no_check check (length(flat_no) between 1 and 6) not valid;
