-- Demo "Season 1" (26 Jan 2025) so the History page has something to show.
-- 4 superhero teams × 7 players, same format as Season 2: 6 group games from 9:00 AM (65 min apart),
-- Eliminator 2nd v 3rd at 3:30 PM, Final 1st v Eliminator winner at 4:45 PM, scored ball by ball (made-up, repeatable).
-- Run in Supabase → SQL editor, after 005–008. Running it again does nothing.
-- The demo players are sign-in-less accounts named kysdemo.…@gmail.com; nobody can log in as them.
-- To remove everything again:
--   delete from tournaments where name = 'Season 1';
--   delete from auth.users where email like 'kysdemo.%@gmail.com';
-- Plays one match with random (seeded) balls: toss, two innings, all out at 6 wickets, chase stops when won.
create or replace function pg_temp.demo_play(p_match bigint) returns void language plpgsql as $f$
declare
  m matches; inn int; bat bigint; bowl bigint; batters uuid[]; bowlers uuid[]; fielders uuid[];
  s int; ns int; nxt int; w int; r int; legal int; target int := null; x float; runs int; tmp int; o int;
begin
  select * into m from matches where id = p_match;
  update matches set toss_winner = team_a, toss_decision = case when random() < .5 then 'bat' else 'bowl' end
    where id = p_match returning * into m;
  update matches set status = 'live',
    batting_first = case when toss_decision = 'bat' then team_a else team_b end where id = p_match returning * into m;
  for inn in 1..2 loop
    bat := case when (inn = 1) = (m.batting_first = m.team_a) then m.team_a else m.team_b end;
    bowl := case when bat = m.team_a then m.team_b else m.team_a end;
    select array_agg(player_id order by p.full_name) into batters
      from team_players tp join profiles p on p.id = tp.player_id where team_id = bat;
    select array_agg(player_id order by p.full_name desc) into fielders
      from team_players tp join profiles p on p.id = tp.player_id where team_id = bowl;
    bowlers := fielders[1:5];
    s := 1; ns := 2; nxt := 3; w := 0; r := 0;
    <<overs>>
    for o in 0..5 loop
      legal := 0;
      while legal < 6 loop
        x := random();
        if x < .04 then  -- wide: one extra run, ball bowled again
          insert into deliveries (match_id, innings, over_no, ball_no, striker, non_striker, bowler, extra_type, extras)
            values (p_match, inn, o, legal + 1, batters[s], batters[ns], bowlers[o % 5 + 1], 'wide', 1);
          r := r + 1;
        elsif x < .13 then  -- wicket
          insert into deliveries (match_id, innings, over_no, ball_no, striker, non_striker, bowler, wicket_type, dismissed, fielder)
            values (p_match, inn, o, legal + 1, batters[s], batters[ns], bowlers[o % 5 + 1],
                    case when random() < .55 then 'caught' else 'bowled' end, batters[s], fielders[1 + floor(random() * 7)::int]);
          legal := legal + 1; w := w + 1;
          exit overs when w >= 6;
          s := nxt; nxt := nxt + 1;
        else
          runs := case when x < .40 then 0 when x < .66 then 1 when x < .77 then 2 when x < .79 then 3 when x < .92 then 4 else 6 end;
          insert into deliveries (match_id, innings, over_no, ball_no, striker, non_striker, bowler, runs_bat)
            values (p_match, inn, o, legal + 1, batters[s], batters[ns], bowlers[o % 5 + 1], runs);
          legal := legal + 1; r := r + runs;
          if runs % 2 = 1 then tmp := s; s := ns; ns := tmp; end if;
        end if;
        exit overs when target is not null and r >= target;
      end loop;
      tmp := s; s := ns; ns := tmp;  -- change ends
    end loop;
    target := r + 1;
  end loop;
  perform recalc_match(p_match);
end $f$;

do $$
declare
  tid bigint; team_ids bigint[] := '{}'; tm bigint; mid bigint; i int; k int;
  rosters text[][] := array[
    array['Avengers',        'Iron Man','Captain America','Thor','Hulk','Black Widow','Hawkeye','Black Panther'],
    array['Justice League',  'Superman','Batman','Wonder Woman','Flash','Aquaman','Cyborg','Green Lantern'],
    array['X-Men',           'Wolverine','Cyclops','Storm','Jean Grey','Beast','Rogue','Gambit'],
    array['Guardians',       'Star-Lord','Gamora','Drax','Rocket','Groot','Mantis','Nebula']];
  roles text[] := array['batter','all_rounder','batter','all_rounder','bowler','wicket_keeper','bowler'];
  grades text[] := array['A','A','B','B','B','C','C'];
  pairs int[][] := array[[1,2],[3,4],[1,3],[2,4],[1,4],[2,3]];
  uid uuid; top bigint[]; e matches; ew bigint;
  start timestamptz := '2025-01-26 09:00+05:30';
begin
  if exists (select 1 from tournaments where name = 'Season 1') then
    raise notice 'Season 1 already exists, nothing to do'; return;
  end if;
  perform setseed(0.2026);
  delete from auth.users where email like 'kysdemo.%@gmail.com';  -- leftovers from a half-finished run

  -- 'open' with a future deadline only while the squads go in (the team checks need it), completed at the end
  insert into tournaments (name, format, venue, starts_on, ends_on, reg_closes_at, overs, players_per_side,
                           entry_fee, max_teams, min_squad, max_squad, status)
  values ('Season 1', 'league', 'Society ground', '2025-01-26', '2025-01-26', now() + interval '1 day', 6, 7,
          999, 4, 7, 8, 'open')
  returning id into tid;

  for i in 1..4 loop
    tm := null;
    for k in 2..8 loop
      uid := gen_random_uuid();
      insert into auth.users (id, email, raw_user_meta_data)
        values (uid, 'kysdemo.' || regexp_replace(lower(rosters[i][k]), '[^a-z]', '', 'g') || '@gmail.com',
                jsonb_build_object('full_name', rosters[i][k]));
      update profiles set playing_role = roles[k - 1], grade = grades[k - 1],
                          batting_hand = case when k % 3 = 0 then 'left' else 'right' end
        where id = uid;
      if tm is null then  -- first name is the captain
        insert into teams (tournament_id, name, captain_id, status) values (tid, rosters[i][1], uid, 'approved')
          returning id into tm;
        team_ids := team_ids || tm;
      end if;
      insert into team_players (team_id, tournament_id, player_id) values (tm, tid, uid);
    end loop;
  end loop;

  for i in 1..6 loop
    insert into matches (tournament_id, round, team_a, team_b, overs, venue, starts_at)
      values (tid, 'Group', team_ids[pairs[i][1]], team_ids[pairs[i][2]], 6, 'Society ground',
              start + (i - 1) * interval '65 minutes')
      returning id into mid;
    perform pg_temp.demo_play(mid);
  end loop;

  select array_agg(team_id) into top from (
    select team_id from standings where tournament_id = tid order by pts desc, nrr desc nulls last limit 3) s;
  insert into matches (tournament_id, round, team_a, team_b, overs, venue, starts_at)
    values (tid, 'Eliminator', top[2], top[3], 6, 'Society ground', start + interval '390 minutes')
    returning id into mid;
  perform pg_temp.demo_play(mid);
  -- winner; a tie goes to the side that lost fewer wickets (same rule as the app), then the higher-placed team
  select * into e from matches where id = mid;
  ew := coalesce(e.winner, case when e.wkts_b < e.wkts_a then e.team_b else e.team_a end);
  insert into matches (tournament_id, round, team_a, team_b, overs, venue, starts_at)
    values (tid, 'Final', top[1], ew, 6, 'Society ground', start + interval '465 minutes')
    returning id into mid;
  perform pg_temp.demo_play(mid);

  update tournaments set status = 'completed', reg_closes_at = '2025-01-10 23:59+05:30' where id = tid;
end $$;
