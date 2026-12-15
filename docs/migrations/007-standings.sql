-- Points table: league stage only, and "all out" by real squad size (same rule as the match result).
-- Run in Supabase → SQL editor after 006. Safe to run twice.
drop view if exists standings;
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
         , 3) as nrr
  from teams t
  left join r on r.team_id = t.id
  where t.status = 'approved'
  group by t.tournament_id, t.id, t.name;
grant select on standings to anon, authenticated;
