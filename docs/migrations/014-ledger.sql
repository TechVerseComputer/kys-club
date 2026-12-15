-- Ledger (admin → Ledger): money spent, and cash taken by hand. Run in Supabase → SQL editor. Safe to run again.

create table if not exists expenses (
  id            bigint generated always as identity primary key,
  tournament_id bigint references tournaments on delete set null,
  spent_on      date not null default (now() at time zone 'Asia/Kolkata')::date,
  item          text not null check (length(trim(item)) between 2 and 120),   -- 'T-shirts (40)', 'Ground booking'
  amount        numeric(10,2) not null check (amount > 0),
  paid_to       text,
  created_by    uuid default auth.uid() references profiles,
  created_at    timestamptz not null default now()
);
alter table expenses enable row level security;
drop policy if exists "admin all" on expenses;
create policy "admin all" on expenses for all using (has_role('admin')) with check (has_role('admin'));
grant select, insert, update, delete on expenses to authenticated;

create or replace function set_payment_amount() returns trigger
language plpgsql security definer set search_path = public as $$
declare s tournaments := current_season();
begin
  if not profile_complete(new.payer_id) then
    raise exception 'Complete your profile (name, contact, photo, flat no., T-shirt size) and accept the T&C first';
  end if;
  -- admins recording cash aren't held to the deadlines
  if new.purpose = 'player_registration' and now() > s.reg_closes_at and not has_role('admin') then
    raise exception 'Registration closed on %', to_char(s.reg_closes_at at time zone 'Asia/Kolkata', 'DD Mon');
  end if;
  if now() > s.pay_closes_at and not has_role('admin') then
    raise exception 'The payment deadline (%) has passed', to_char(s.pay_closes_at at time zone 'Asia/Kolkata', 'DD Mon');
  end if;
  if new.purpose = 'team_entry' then
    select tr.entry_fee into new.amount
      from teams t join tournaments tr on tr.id = t.tournament_id
      where t.id = new.team_id and t.captain_id = new.payer_id;
    if not found then raise exception 'Only the team captain can pay the entry fee'; end if;
  else
    -- Captains pay ₹999 only: the team entry covers their own player registration.
    if exists (select 1 from teams where captain_id = new.payer_id and status <> 'rejected') then
      raise exception 'Captains don''t pay the player fee — your team entry fee covers it';
    end if;
    select reg_fee into new.amount from club_settings where id = 1;
  end if;
  return new;
end $$;

-- Cash handed to a committee member: recorded as a payment (method 'cash') and approved at once,
-- exactly like an approved UPI payment. Uses the person's open payment if they started one.
create or replace function record_cash(p_payer uuid) returns bigint
language plpgsql security definer set search_path = public as $$
declare s tournaments := current_season(); tm bigint; pur text; pid bigint;
begin
  if not has_role('admin') then raise exception 'Admins only'; end if;
  select id into tm from teams where tournament_id = s.id and captain_id = p_payer and status <> 'rejected';
  pur := case when tm is null then 'player_registration' else 'team_entry' end;
  if exists (select 1 from payments where payer_id = p_payer and purpose = pur and status = 'verified'
             and (tm is null or team_id = tm)) then
    raise exception 'Already paid';
  end if;
  select id into pid from payments where payer_id = p_payer and purpose = pur and status = 'pending'
    and (tm is null or team_id = tm);
  if pid is null then
    insert into payments (payer_id, purpose, team_id, amount, method) values (p_payer, pur, tm, 1, 'cash')
      returning id into pid;
  else
    update payments set method = 'cash' where id = pid;
  end if;
  perform verify_payment(pid, true, 'Cash received');
  return pid;
end $$;
revoke execute on function record_cash(uuid) from public, anon;
grant execute on function record_cash(uuid) to authenticated;
