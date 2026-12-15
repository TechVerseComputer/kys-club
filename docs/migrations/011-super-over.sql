-- Super over: a tied match goes to a 1-over super over (out at 2 wickets); still tied, another one, until someone wins.
-- Innings 1–2 are the match, 3–4 the first super over, 5–6 the next. The side that batted second bats first in the
-- super over, and they alternate after that. Super over runs don't count in NRR or in player stats (ICC rules).
-- Matches keep runs_a / runs_b etc. for the match itself; the super over score goes into the result text.
-- Run in Supabase → SQL editor, after 006. Safe to run more than once.

alter table matches drop constraint if exists matches_current_innings_check;
alter table matches add constraint matches_current_innings_check check (current_innings between 1 and 20);
alter table deliveries drop constraint if exists deliveries_innings_check;
alter table deliveries add constraint deliveries_innings_check check (innings between 1 and 20);

-- Which team bats in innings p_inn (same rule as battingSide() in src/lib/score.ts).
create or replace function bat_team(m matches, p_inn int) returns bigint
language sql immutable as $$
  select case when (p_inn % 2 = 1) = (((p_inn - 1) / 2) % 2 = 0) then f else s end
  from (select coalesce(m.batting_first, m.team_a) as f,
               case when coalesce(m.batting_first, m.team_a) = m.team_a then m.team_b else m.team_a end as s) x
$$;

create or replace function recalc_match(p_match bigint) returns void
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

create or replace function record_ball(p_match bigint, p_striker uuid, p_non_striker uuid, p_bowler uuid,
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

-- player stats leave super overs out (they stay on the match scorecard)
create or replace view batting_stats with (security_invoker = true) as
  select m.tournament_id, c.player_id,
         count(*) as innings, sum(c.runs) as runs, sum(c.balls) as balls,
         sum(c.fours) as fours, sum(c.sixes) as sixes, max(c.runs) as highest,
         count(*) filter (where c.out) as outs,
         round(100.0 * sum(c.runs) / nullif(sum(c.balls), 0), 2)                 as strike_rate,
         round(sum(c.runs)::numeric / nullif(count(*) filter (where c.out), 0), 2) as average
  from batting_card c join matches m on m.id = c.match_id
  where c.innings <= 2
  group by m.tournament_id, c.player_id;

create or replace view bowling_stats with (security_invoker = true) as
  select m.tournament_id, c.player_id,
         (sum(c.balls)::int / 6) || '.' || (sum(c.balls)::int % 6) as overs,   -- 23 balls -> '3.5'
         sum(c.runs) as runs, sum(c.wickets) as wickets,
         round(6.0 * sum(c.runs) / nullif(sum(c.balls), 0), 2) as economy
  from bowling_card c join matches m on m.id = c.match_id
  where c.innings <= 2
  group by m.tournament_id, c.player_id;
