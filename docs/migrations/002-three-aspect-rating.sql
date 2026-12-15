-- Run once in Supabase SQL Editor (15 Dec 2026): rating = batting + bowling + fielding. Safe to run again.

create or replace function assess_player(p_player uuid, p_scores jsonb) returns text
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
