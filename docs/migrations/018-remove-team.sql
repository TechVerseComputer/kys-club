-- Admin → Teams → "Remove team": deletes a team that is still waiting for approval and has no approved
-- payment or UTR waiting to be checked (its unpaid or rejected payment requests go too). Run in Supabase → SQL editor. Safe to run again.

create or replace function remove_team(p_team bigint) returns void
language plpgsql security definer set search_path = public as $$
declare t teams;
begin
  if not has_role('admin') then raise exception 'Admins only'; end if;
  select * into t from teams where id = p_team;
  if not found then raise exception 'Team not found'; end if;
  if t.status = 'approved' then raise exception 'This team is already approved. Only a team waiting for approval can be removed.'; end if;
  if exists (select 1 from payments where team_id = p_team and (status = 'verified' or (status = 'pending' and utr is not null))) then
    raise exception 'This team has an approved payment, or a UTR still waiting to be checked. Reject that payment first.';
  end if;
  delete from payments where team_id = p_team;
  delete from team_players where team_id = p_team;
  delete from teams where id = p_team;
end $$;
revoke all on function remove_team(bigint) from public, anon;
grant execute on function remove_team(bigint) to authenticated;
