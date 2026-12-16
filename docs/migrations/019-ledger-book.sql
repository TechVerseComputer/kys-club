-- Club ledger page (My profile → Club ledger) for paid members: every approved payment with the payer's name,
-- and every expense with who was paid. No phone numbers, flats or UTRs. Run in Supabase → SQL editor. Safe to run again.

create or replace function ledger_book() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (has_role('admin') or exists (select 1 from profiles where id = auth.uid() and reg_paid)) then
    raise exception 'Only members who have paid can see the club ledger';
  end if;
  return coalesce((select jsonb_agg(x order by x->>'at', x->>'k') from (
    select jsonb_build_object('at', coalesce(p.verified_at, p.created_at), 'k', 'a' || p.id, 'in', p.amount, 'out', 0,
      'what', case when p.purpose = 'team_entry' then 'Team entry' else 'Player fee' end,
      'who', pr.full_name, 'team', t.name, 'how', case when p.method = 'cash' then 'Cash' else 'UPI' end) x
      from payments p join profiles pr on pr.id = p.payer_id left join teams t on t.id = p.team_id
      where p.status = 'verified'
    union all
    select jsonb_build_object('at', e.spent_on::timestamptz + interval '12 hours', 'k', 'b' || e.id, 'in', 0, 'out', e.amount,
      'what', e.item, 'who', e.paid_to, 'team', null, 'how', null)
      from expenses e
  ) s), '[]'::jsonb);
end $$;
revoke all on function ledger_book() from public, anon;
grant execute on function ledger_book() to authenticated;
