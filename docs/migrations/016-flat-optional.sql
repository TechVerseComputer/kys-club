-- Flat number becomes optional (players can skip it). Run in Supabase → SQL editor. Safe to run again.

create or replace function profile_complete(p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = p
    and full_name <> '' and phone is not null and (photo_url is not null or email like '%@kysc.invalid')
    and tshirt_size is not null and terms_accepted_at is not null)
$$;

create or replace function add_offline_player(p_name text, p_phone text, p_flat text, p_tshirt text, p_terms_ok boolean)
returns uuid
language plpgsql security definer set search_path = public as $$
declare uid uuid := gen_random_uuid();
begin
  if not has_role('admin') then raise exception 'Admins only'; end if;
  if not coalesce(p_terms_ok, false) then raise exception 'The player must agree to the terms first'; end if;
  if length(trim(coalesce(p_name, ''))) < 2 then raise exception 'Enter the player''s full name'; end if;
  if exists (select 1 from profiles where phone = p_phone) then raise exception 'Someone with this mobile number is already registered'; end if;
  perform set_config('app.offline_player', 'on', true);
  insert into auth.users (id, email, raw_user_meta_data)
    values (uid, 'offline.' || replace(uid::text, '-', '') || '@kysc.invalid', jsonb_build_object('full_name', trim(p_name)));
  perform set_config('app.offline_player', 'off', true);
  update profiles set full_name = trim(p_name), phone = p_phone, flat_no = nullif(trim(coalesce(p_flat, '')), ''),
         tshirt_size = p_tshirt, terms_accepted_at = now() where id = uid;
  return uid;
end $$;
