-- Run once in Supabase SQL Editor if you ran 03-schema.sql before 15 Dec 2026. Safe to run again.

-- New Supabase projects don't expose new tables to the API automatically. These grants open
-- them; the RLS policies below still decide which rows each user may read or change.
-- (Also in docs/migrations/001-grants.sql for projects that already ran this file.)
grant usage on schema public to anon, authenticated;
grant select on all tables in schema public to anon, authenticated;
grant insert, update, delete on tournaments, matches to authenticated;
grant update on club_settings to authenticated;
grant insert, delete on teams, team_players to authenticated;
grant insert on payments to authenticated;
grant execute on function has_role(text) to anon, authenticated;
grant execute on function profile_complete(uuid), assess_player(uuid, jsonb), set_grade(uuid, text),
  set_role(uuid, text), set_team_status(bigint, text), verify_payment(bigint, boolean, text),
  start_match(bigint, bigint, text), undo_last_ball(bigint),
  record_ball(bigint, uuid, uuid, uuid, int, text, int, text, uuid, uuid) to authenticated;
