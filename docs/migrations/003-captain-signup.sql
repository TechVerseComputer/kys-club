-- Run once in Supabase SQL Editor (15 Dec 2026). Safe to run again.
-- Captain sign-up: one team per captain, registered players can't also be captains,
-- unpaid payments can be cancelled (to switch player <-> captain), and the Season 2 tournament.

create or replace function check_team() returns trigger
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

grant delete on payments to authenticated;
drop policy if exists "own cancel unpaid" on payments;
create policy "own cancel unpaid" on payments for delete using (payer_id = auth.uid() and status = 'pending' and utr is null);

-- Season 2: one day (26 Jan), max 4 teams of 7–8 players. Placeholders to confirm: overs, registration close.
insert into tournaments (name, format, starts_on, ends_on, reg_closes_at, overs, players_per_side, max_teams, min_squad, max_squad, status)
select 'Season 2', 'league', '2027-01-26', '2027-01-26', '2027-01-15 23:59+05:30', 6, 8, 4, 7, 8, 'open'
where not exists (select 1 from tournaments where name = 'Season 2');
