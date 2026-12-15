-- 006: scoring. Run once in Supabase → SQL editor (after 005).
-- Adds: an assigned scorer per match, a remark on each ball, international bowling rules
-- (no two overs in a row, an over limit per bowler), and "all out" based on the team's real squad size.
alter table matches add column if not exists scorer_id uuid references profiles;
alter table deliveries add column if not exists remark text check (length(remark) <= 140);
alter table tournaments add column if not exists bowler_overs int check (bowler_overs > 0);

drop function if exists recalc_match(bigint);
drop function if exists start_match(bigint, bigint, text);
drop function if exists record_ball(bigint, uuid, uuid, uuid, int, text, int, text, uuid, uuid);
drop function if exists undo_last_ball(bigint);

-- Recomputes totals, innings and result from the deliveries. Called after every ball and every undo.
create function recalc_match(p_match bigint) returns void
language plpgsql security definer set search_path = public as $$
declare m matches; pps int; mx int; bat2 bigint; ao1 int; ao2 int;
        r1 int; w1 int; b1 int; r2 int; w2 int; b2 int; win bigint; res text;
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

  if r2 > r1 then
    win := bat2;
    res := (select name from teams where id = bat2) || ' won by ' || (ao2 - w2) || ' wicket' || case when ao2 - w2 = 1 then '' else 's' end;
  elsif w2 >= ao2 or b2 >= mx then
    if r1 > r2 then
      win := m.batting_first;
      res := (select name from teams where id = m.batting_first) || ' won by ' || (r1 - r2) || ' run' || case when r1 - r2 = 1 then '' else 's' end;
    else
      res := 'Match tied';
    end if;
  end if;

  update matches set
    current_innings = case when w1 >= ao1 or b1 >= mx then 2 else 1 end,
    status = case when res is null then 'live' else 'completed' end,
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
  bat  := case when m.current_innings = 1 then m.batting_first
               when m.batting_first = m.team_a then m.team_b else m.team_a end;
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

grant execute on function start_match(bigint, bigint, text), undo_last_ball(bigint), set_ball_remark(bigint, text), can_score(bigint),
  record_ball(bigint, uuid, uuid, uuid, int, text, int, text, uuid, uuid, text) to authenticated;
