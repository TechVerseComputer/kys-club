-- Club name used as the payee name in UPI payment links. Run in Supabase → SQL editor. Safe to run again.
update club_settings set club_name = 'Kalika Mata Yuva Sports Club' where club_name = 'KYS Club';
alter table club_settings alter column club_name set default 'Kalika Mata Yuva Sports Club';
