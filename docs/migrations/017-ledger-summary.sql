-- Club money summary for paid members (My dashboard → Club money). Run in Supabase → SQL editor. Safe to run again.
-- Totals and what the money was spent on. No names of who paid.

create or replace function ledger_summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not (has_role('admin') or exists (select 1 from profiles where id = auth.uid() and reg_paid)) then
    raise exception 'Only members who have paid can see the club money summary';
  end if;
  select jsonb_build_object(
    'upi',      coalesce((select sum(amount) from payments where status = 'verified' and method <> 'cash'), 0),
    'cash',     coalesce((select sum(amount) from payments where status = 'verified' and method = 'cash'), 0),
    'players',  (select count(*) from payments where status = 'verified' and purpose = 'player_registration'),
    'teams',    (select count(*) from payments where status = 'verified' and purpose = 'team_entry'),
    'spent',    coalesce((select sum(amount) from expenses), 0),
    'expenses', coalesce((select jsonb_agg(jsonb_build_object('on', spent_on, 'item', item, 'paid_to', paid_to, 'amount', amount) order by spent_on, id) from expenses), '[]'::jsonb)
  ) into r;
  return r;
end $$;
revoke all on function ledger_summary() from public, anon;
grant execute on function ledger_summary() to authenticated;
