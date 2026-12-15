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

-- One pick: Group A first, then B, then C, then ungraded. A random player from that group goes to the
-- approved team with the fewest players of that group (then the fewest players, then random), so every
-- team gets the same share of each group. Captains in the squad count in their own group.
create or replace function draw_next(p_tournament bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t tournaments; g text; pl uuid; tm bigint; left_n int;
begin
  if not has_role('admin') then raise exception 'Admins only'; end if;
  select * into t from tournaments where id = p_tournament;
  if not found then raise exception 'No such season'; end if;
  select d.grade into g from draw_pool(p_tournament) d
    order by coalesce(d.grade, 'Z') limit 1;
  if not found then raise exception 'Everyone has been drawn'; end if;
  select d.id into pl from draw_pool(p_tournament) d
    where d.grade is not distinct from g order by random() limit 1;
  select tt.id into tm from teams tt
    where tt.tournament_id = p_tournament and tt.status = 'approved'
      and (select count(*) from team_players x where x.team_id = tt.id) < t.max_squad
      and (g is distinct from 'A' or t.max_grade_a is null or (select count(*) from team_players x join profiles p on p.id = x.player_id
           where x.team_id = tt.id and p.grade = 'A') < t.max_grade_a)
    order by (select count(*) from team_players x join profiles p on p.id = x.player_id
              where x.team_id = tt.id and p.grade is not distinct from g),
             (select count(*) from team_players x where x.team_id = tt.id), random()
    limit 1;
  if tm is null then raise exception 'No team has room for another Group % player', coalesce(g, '–'); end if;
  insert into team_players (team_id, tournament_id, player_id, drawn_at) values (tm, p_tournament, pl, now());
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
end $$;
