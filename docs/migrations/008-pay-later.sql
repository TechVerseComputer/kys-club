-- "Skip for now": a payer can pick the day they'll pay, from today up to the payment deadline.
-- Run in Supabase → SQL editor AFTER 005 (it needs the payment deadline column). Safe to run twice.
alter table payments add column if not exists pay_by date;
create or replace function check_pay_deadline() returns trigger
language plpgsql security definer set search_path = public as $$
declare s tournaments := current_season();
begin
  if new.utr is distinct from old.utr and now() > s.pay_closes_at then
    raise exception 'The payment deadline (%) has passed', to_char(s.pay_closes_at at time zone 'Asia/Kolkata', 'DD Mon');
  end if;
  if new.pay_by is distinct from old.pay_by and new.pay_by is not null then
    if new.pay_by < (now() at time zone 'Asia/Kolkata')::date then raise exception 'Pick today or a later date'; end if;
    if new.pay_by > (coalesce(s.pay_closes_at, s.reg_closes_at) at time zone 'Asia/Kolkata')::date then
      raise exception 'Pick a date on or before %', to_char(coalesce(s.pay_closes_at, s.reg_closes_at) at time zone 'Asia/Kolkata', 'DD Mon');
    end if;
  end if;
  return new;
end $$;
grant update (utr, proof_path, pay_by) on payments to authenticated;
