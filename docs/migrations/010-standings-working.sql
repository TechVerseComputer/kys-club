-- Adds the NRR working (runs and balls for and against) to the points table, so the site can rank
-- teams on the exact NRR and show everyone how it was worked out. Safe to run more than once.
-- Run in Supabase → SQL editor, after 007.
-- Points: win 2, tie / no result 1. NRR: a team bowled out counts as having faced its full overs (ICC rule).
-- League stage only (round empty, 'League…' or 'Group…'): semi-finals, finals and play-offs don't change the table.
-- All out = squad size − 1 (capped by players per side), the same rule recalc_match() uses; NRR then counts full overs.
create or replace view standings with (security_invoker = true) as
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
grant select on standings to anon, authenticated;
