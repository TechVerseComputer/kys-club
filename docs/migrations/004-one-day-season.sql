-- Run once in Supabase SQL Editor (15 Dec 2026), after 003. Safe to run again.
-- Season 2 is a one-day tournament on 26 Jan: max 4 teams, 7–8 players per team (captain included).
-- Placeholders to confirm: 6 overs a side, registration closes 15 Jan.
update tournaments
   set starts_on = '2027-01-26', ends_on = '2027-01-26', max_teams = 4,
       min_squad = 7, max_squad = 8, players_per_side = 8, overs = 6
 where name = 'Season 2';
