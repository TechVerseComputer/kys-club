-- Live lucky draw (/draw/). Run in Supabase → SQL editor. Safe to run again.
-- The database picks at random, so nobody can choose who goes where. Each pick is stamped with
-- drawn_at, and everyone watching the draw page sees it the moment it happens.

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
