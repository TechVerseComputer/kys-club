-- Mobile number: exactly 10 digits (stored as +91XXXXXXXXXX). Flat number: optional, at most 6 characters.
-- Run in Supabase → SQL editor. Safe to run again. Existing rows are not re-checked (NOT VALID); new and edited ones are.

alter table profiles drop constraint if exists profiles_phone_check;
alter table profiles add constraint profiles_phone_check check (phone ~ '^\+91[6-9][0-9]{9}$') not valid;
alter table profiles drop constraint if exists profiles_flat_no_check;
alter table profiles add constraint profiles_flat_no_check check (length(flat_no) between 1 and 6) not valid;
