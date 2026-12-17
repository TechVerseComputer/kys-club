// Smoke test for docs/03-schema.sql in in-memory Postgres (Supabase parts stubbed). RLS is NOT exercised (runs as superuser).
// Run: npm i -D @electric-sql/pglite && node tests/schema.test.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'fs';
const db = new PGlite();
await db.exec(`
create role anon; create role authenticated;
create schema auth;
create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
create schema storage;
create table storage.buckets (id text primary key, name text, public bool);
create table storage.objects (id serial, bucket_id text, name text);
create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name, '/') $$;
create publication supabase_realtime;`);
await db.exec(readFileSync(new URL('../docs/03-schema.sql', import.meta.url), 'utf8'));
await db.exec(readFileSync(new URL('../docs/migrations/011-super-over.sql', import.meta.url), 'utf8')); // safe to run again
await db.exec(readFileSync(new URL('../docs/migrations/013-lucky-draw.sql', import.meta.url), 'utf8'));
await db.exec(readFileSync(new URL('../docs/migrations/014-ledger.sql', import.meta.url), 'utf8'));
await db.exec(readFileSync(new URL('../docs/migrations/015-offline-players.sql', import.meta.url), 'utf8'));
await db.exec(readFileSync(new URL('../docs/migrations/016-flat-optional.sql', import.meta.url), 'utf8'));
await db.exec(readFileSync(new URL('../docs/migrations/017-ledger-summary.sql', import.meta.url), 'utf8'));
await db.exec(readFileSync(new URL('../docs/migrations/018-remove-team.sql', import.meta.url), 'utf8'));
await db.exec(readFileSync(new URL('../docs/migrations/019-ledger-book.sql', import.meta.url), 'utf8'));
await db.exec(readFileSync(new URL('../docs/migrations/020-push.sql', import.meta.url), 'utf8'));
await db.exec(readFileSync(new URL('../docs/migrations/021-phone-flat-limits.sql', import.meta.url), 'utf8'));
let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } };
const q = (s) => db.query(s).then(r => r.rows);
const one = async (s) => (await q(s))[0];
const as = (u) => db.exec(`select set_config('app.uid', '${u}', false)`);
const expectErr = async (s, msg) => { try { await db.exec(s); ok(false, 'expected error: ' + msg); } catch (e) { ok(e.message.includes(msg), msg + ' / got: ' + e.message); } };
const u = (n) => `00000000-0000-0000-0000-0000000000${String(n).padStart(2,'0')}`;
const [A, C, P1, P2, Q1, Q2, G] = [1,2,3,4,5,6,7].map(u);
await db.exec(`insert into auth.users(id,email) select id::uuid, 'u' || right(id, 2) || '@Gmail.com' from unnest(array['${[A,C,P1,P2,Q1,Q2,G].join("','")}']) id;
  update profiles set role='admin' where id='${A}';`);
// Gmail only: any other address is refused at sign-up
await expectErr(`insert into auth.users(id,email) values ('${u(99)}','someone@yahoo.com')`, 'Only Gmail');
ok((await one(`select email from profiles where id='${C}'`)).email === 'u02@gmail.com', 'email stored lower-case');

// player registration ₹299: blocked until profile + T&C complete
await as(P1);
await expectErr(`insert into payments(purpose,amount) values ('player_registration',1)`, 'Complete your profile');
await db.exec(`update profiles set full_name='Player One', phone='+919876543210', photo_url='${P1}/photo.webp', flat_no='B-702', tshirt_size='L', terms_accepted_at=now() where id='${P1}'`);
await db.exec(`insert into payments(purpose,amount) values ('player_registration',1)`);
ok(Number((await one(`select amount from payments where payer_id='${P1}'`)).amount) === 299, 'player fee 299');
await expectErr(`update profiles set tshirt_size='XXXL' where id='${P1}'`, 'tshirt_size');
await as(A); await db.exec(`select verify_payment((select id from payments where payer_id='${P1}'),true)`);
ok((await one(`select reg_paid from profiles where id='${P1}'`)).reg_paid === true, 'player marked paid');

// grading: specialist batter 9 bat / 2 bowl, 6 field, 7 fit -> 0.6*9+1.2+1.4 = 8.0 -> A
await as(A);
ok((await one(`select assess_player('${G}', '{"batting":8,"bowling":8,"fielding":7}') g`)).g === 'A', 'all-rounder 7.75 = A');
ok((await one(`select assess_player('${G}', '{"batting":9,"bowling":2,"fielding":6}') g`)).g === 'B', 'specialist batter 6.5 = B');
ok((await one(`select assess_player('${G}', '{"batting":10,"bowling":3,"fielding":8}') g`)).g === 'A', 'star batter 7.75 = A');
ok((await one(`select assess_player('${P1}', '{"batting":5,"bowling":5,"fielding":5}') g`)).g === 'B', '5.0 = B'); ok((await one(`select assess_player('${P2}', '{"batting":4,"bowling":4,"fielding":5}') g`)).g === 'C', '4.25 = C');
await expectErr(`select assess_player('${G}', '{"batting":11,"bowling":2,"fielding":6}')`, '1–10');
await expectErr(`select assess_player('${G}', '{"batting":5}')`, 'required');
await db.exec(`select set_grade('${G}','A')`);
await as(C); await expectErr(`select assess_player('${G}', '{"batting":5,"bowling":5,"fielding":5}')`, 'Selectors only');

// tournament: 1 over, 3-a-side (all out = 2 wickets), no Group A allowed
await as(A);
await db.exec(`insert into tournaments(name,format,starts_on,ends_on,reg_closes_at,overs,players_per_side,max_teams,min_squad,max_squad,max_grade_a,status)
  values ('Cup','league',current_date,current_date+5,now()+interval '1 day',1,3,2,3,5,0,'open')`);
await as(C);
await db.exec(`insert into teams(tournament_id,name) values (1,'Tigers')`);
await expectErr(`insert into team_players values (1,1,'${G}')`, 'Group A');
await db.exec(`insert into team_players values (1,1,'${C}'),(1,1,'${P1}'),(1,1,'${P2}')`);
await expectErr(`insert into payments(purpose,team_id,amount) values ('team_entry',1,1)`, 'Complete your profile');
await db.exec(`update profiles set full_name='Captain', phone='+919876543210', photo_url='${C}/photo.webp', flat_no='B-702', tshirt_size='L', terms_accepted_at=now() where id='${C}'`);
await db.exec(`insert into payments(purpose,team_id,amount) values ('team_entry',1,1)`);
ok(Number((await one(`select amount from payments where purpose='team_entry'`)).amount) === 999, 'captain entry fee 999');
await expectErr(`insert into payments(purpose,amount) values ('player_registration',1)`, "Captains don't pay the player fee");
await expectErr(`insert into payments(purpose,team_id,amount) values ('team_entry',1,1)`, 'payments_one_team');
await db.exec(`update payments set utr='UTR123456' where purpose='team_entry'`);
await as(A); await db.exec(`select verify_payment((select id from payments where purpose='team_entry'),true)`);
ok((await one(`select status from teams where id=1`)).status === 'approved', 'team approved');
ok((await one(`select reg_paid from profiles where id='${C}'`)).reg_paid === true, 'captain registered by team entry (no ₹299)');
await expectErr(`select verify_payment((select id from payments where purpose='team_entry'),true)`, 'not pending');
await db.exec(`insert into teams(tournament_id,name) values (1,'Lions'); select set_team_status(2,'approved');
  insert into team_players values (2,1,'${A}'),(2,1,'${Q1}'),(2,1,'${Q2}');`);
await expectErr(`insert into teams(tournament_id,name) values (1,'Bears')`, 'full');
// deadlines: registration (new player payments) and payment (UTR) — admin can move them
await as(A); await db.exec(`update tournaments set reg_closes_at = now() - interval '1 hour' where id=1`);
await as(Q1); await db.exec(`update profiles set full_name='Late', phone='+919876500001', photo_url='x', flat_no='C-1', tshirt_size='S', terms_accepted_at=now() where id='${Q1}'`);
await expectErr(`insert into payments(purpose,amount) values ('player_registration',1)`, 'Registration closed');
await as(A); await db.exec(`update tournaments set reg_closes_at = now() + interval '1 day', pay_closes_at = now() + interval '1 day' where id=1`);
await as(Q1); await db.exec(`insert into payments(purpose,amount) values ('player_registration',1)`);
await as(A); await db.exec(`update tournaments set pay_closes_at = now() - interval '1 hour' where id=1`);
await as(Q1); await expectErr(`update payments set utr='LATE123456' where payer_id='${Q1}'`, 'payment deadline');
await as(A); await db.exec(`update tournaments set pay_closes_at = null where id=1; delete from payments where payer_id='${Q1}'`);
await db.exec(`update tournaments set max_teams=10 where id=1`);
await as(C); await expectErr(`insert into teams(tournament_id,name) values (1,'Second')`, 'already have a team');
await as(P1); await expectErr(`insert into teams(tournament_id,name) values (1,'Sneaky')`, 'already registered as a player');
await as(A); await db.exec(`update tournaments set max_teams=2 where id=1`);

// match
await db.exec(`insert into matches(tournament_id,team_a,team_b) values (1,1,2)`);
ok((await one(`select overs from matches`)).overs === 1, 'overs copied');
await expectErr(`select record_ball(1,'${C}','${P1}','${Q1}',4)`, 'not live');
await db.exec(`select start_match(1, 2, 'bowl')`);          // Lions win toss, bowl -> Tigers bat
ok((await one(`select batting_first from matches`)).batting_first == 1, 'Tigers bat first');
await expectErr(`select record_ball(1,'${Q1}','${P1}','${Q1}',4)`, 'batting team');
await expectErr(`select record_ball(1,'${C}','${P1}','${P2}',4)`, 'bowling team');
const ball = (args) => db.exec(`select record_ball(1,${args})`);
const bat = `'${C}','${P1}','${Q1}'`;
await ball(`${bat},4`); await ball(`${bat},0,'wide',1`); await ball(`${bat},6`);
await ball(`${bat},0,null,0,'bowled'`);
await ball(`'${P2}','${P1}','${Q1}',1`); await ball(`'${P1}','${P2}','${Q1}',0`);
ok((await one(`select current_innings from matches`)).current_innings === 1, 'still innings 1 after 5 legal');
await ball(`'${P1}','${P2}','${Q1}',2`);
let m = await one(`select * from matches`);
ok(m.current_innings === 2 && m.runs_a === 14 && m.wkts_a === 1 && m.balls_a === 6, 'innings 1 total ' + JSON.stringify(m));
const wide = await one(`select over_no, ball_no from deliveries where extra_type='wide'`);
ok(wide.over_no === 0 && wide.ball_no === 2, 'wide numbering');
// chase
const bat2 = `'${A}','${Q1}','${C}'`;
await ball(`${bat2},6`); await ball(`${bat2},6`); await ball(`${bat2},3`);
m = await one(`select * from matches`);
ok(m.status === 'completed' && m.winner == 2 && m.result === 'Lions won by 2 wickets', 'result ' + m.result);
await db.exec(`select undo_last_ball(1)`);
m = await one(`select * from matches`);
ok(m.status === 'live' && m.winner === null && m.runs_b === 12, 'undo reopens');
await ball(`${bat2},3`);

const bc = await one(`select * from batting_card where player_id='${C}'`);
ok(Number(bc.runs) === 10 && Number(bc.balls) === 3 && bc.out === true && Number(bc.sixes) === 1, 'batting card ' + JSON.stringify(bc));
const bw = await one(`select * from bowling_card where player_id='${Q1}'`);
ok(Number(bw.balls) === 6 && Number(bw.runs) === 14 && Number(bw.wickets) === 1 && Number(bw.wides) === 1, 'bowling card ' + JSON.stringify(bw));
const bs = await one(`select * from bowling_stats where player_id='${Q1}'`);
ok(bs.overs === '1.0' && Number(bs.economy) === 14, 'bowling stats ' + JSON.stringify(bs));
const st = await q(`select name, played, won, lost, pts, nrr from standings order by pts desc`);
ok(st[0].name === 'Lions' && st[0].pts == 2 && Number(st[0].nrr) === 16 && Number(st[1].nrr) === -16, 'standings ' + JSON.stringify(st));

// assigned scorer, remarks, bowling rules, all out by squad size (8-a-side but squads of 3 -> all out at 2)
await as(A); await db.exec(`update tournaments set players_per_side=8 where id=1;
  insert into matches(tournament_id,team_a,team_b,overs,scorer_id) values (1,1,2,6,'${P2}')`);
await as(Q2); await expectErr(`select start_match(2,1,'bat')`, 'assigned scorer');
await as(P2); await db.exec(`select start_match(2,1,'bat')`);
const b2 = (bowler, extra = '0') => db.exec(`select record_ball(2,'${C}','${P1}','${bowler}',${extra})`);
await db.exec(`select record_ball(2,'${C}','${P1}','${Q1}',0,null,0,null,null,null,'  Good start ')`);
for (let i = 0; i < 5; i++) await b2(Q1);
await expectErr(`select record_ball(2,'${C}','${P1}','${Q1}')`, 'two overs in a row');
for (const bw of [Q2, Q1, Q2]) for (let i = 0; i < 6; i++) await b2(bw);
await expectErr(`select record_ball(2,'${C}','${P1}','${Q1}')`, 'limit');
await b2(A, `0,null,0,'bowled'`);
await db.exec(`select record_ball(2,'${P2}','${P1}','${A}',0,null,0,'caught',null,'${Q1}')`);
m = await one(`select * from matches where id=2`);
ok(m.current_innings === 2 && m.wkts_a === 2, 'all out at 2 wickets with squads of 3 ' + JSON.stringify(m));
const first = await one(`select id, remark from deliveries where match_id=2 order by id limit 1`);
ok(first.remark === 'Good start', 'remark trimmed and stored');
await db.exec(`select set_ball_remark(${first.id}, 'Maiden over')`);
await as(Q2); await expectErr(`select set_ball_remark(${first.id}, 'x')`, 'assigned scorer');
// points table: a team all out by squad size (2 of 3) counts full overs in NRR; knockout rounds are left out
await db.exec(`insert into matches(tournament_id,round,team_a,team_b,overs,status,batting_first,current_innings,runs_a,wkts_a,balls_a,runs_b,wkts_b,balls_b,winner) values
  (1,'League',1,2,6,'completed',1,2,10,2,12,11,0,6,2), (1,'Final',1,2,6,'completed',1,2,100,0,36,0,2,6,1)`);
const tg = await one(`select played, nrr, runs_for, balls_for, runs_against, balls_against from standings where team_id=1`);
ok(Number(tg.played) === 2 && Number(tg.nrr) === -13.905, 'standings: all out by squad size, final excluded ' + JSON.stringify(tg));
await db.exec(`delete from matches where id > 2`);
// super over: a tie goes to 1-over super overs (out at 2 wickets) until someone wins; super overs stay out of NRR and stats.
// Tigers (C, P1, P2) bat first; Lions (A, Q1, Q2) batted second, so they bat first in super over 1; super over 2 swaps back.
await as(A);
const cRuns = async () => Number((await one(`select coalesce(sum(runs),0) r from batting_stats where player_id='${C}'`)).r);
const cBefore = await cRuns();
await db.exec(`update tournaments set players_per_side=8 where id=1; insert into matches(tournament_id,round,team_a,team_b,overs) values (1,'Group',1,2,1)`);
const so = (await one(`select max(id)::int id from matches`)).id;
await db.exec(`select start_match(${so}, 1, 'bat')`);
const sob = (st, ns, bw, x = '1') => db.exec(`select record_ball(${so},'${st}','${ns}','${bw}',${x})`);
const sm = () => one(`select * from matches where id=${so}`);
for (let i = 0; i < 6; i++) await sob(C, P1, Q1);          // Tigers 6/0
for (let i = 0; i < 6; i++) await sob(A, Q1, C);           // Lions 6/0: tied
let x = await sm();
ok(x.status === 'live' && x.current_innings === 3 && x.winner === null && x.result === 'Match tied · super over' && x.runs_a === 6 && x.runs_b === 6, 'tie goes to a super over ' + JSON.stringify(x));
ok(!(await q(`select 1 from standings where team_id=1 and played > 1`)).length, 'unfinished super over not in the table');
await expectErr(`select record_ball(${so},'${C}','${P1}','${Q1}',1)`, 'batting team');  // Lions bat first in the super over
await sob(A, Q1, P2, '4'); await sob(A, Q1, P2, "0,null,0,'bowled'");
ok((await sm()).current_innings === 3, 'super over: 1 wicket, still batting');
await sob(Q1, Q2, P2, "0,null,0,'bowled'");                 // Lions 4/2: all out at 2 wickets
ok((await sm()).current_innings === 4, 'super over: out at 2 wickets');
await sob(C, P1, Q2, '4'); await sob(C, P1, Q2, "0,null,0,'bowled'"); await sob(P1, P2, Q2, "0,null,0,'bowled'"); // Tigers 4/2: tied again
x = await sm();
ok(x.status === 'live' && x.current_innings === 5, 'tied super over: another one ' + JSON.stringify(x));
for (let i = 0; i < 6; i++) await sob(C, P1, A);           // Tigers bat first in super over 2: 6/0
await sob(A, Q1, P1, '0'); await sob(A, Q1, P1, "0,null,0,'bowled'");
await sob(Q1, Q2, P1, "0,null,0,'bowled'");                 // Lions 0/2
x = await sm();
ok(x.status === 'completed' && Number(x.winner) === 1 && x.result === 'Match tied · Tigers won the super over (2): Tigers 6/0, Lions 0/2' && x.runs_a === 6 && x.runs_b === 6, 'super over 2 decides it ' + JSON.stringify(x));
ok((await cRuns()) - cBefore === 6, 'super over runs not in player stats');
const tSt = await one(`select won from standings where team_id=1`);
ok(Number(tSt.won) >= 1, 'super over win counts as a win');
await db.exec(`select undo_last_ball(${so})`);
ok((await sm()).status === 'live' && (await sm()).current_innings === 6, 'undo reopens the super over');
await db.exec(`delete from deliveries where match_id=${so}; delete from matches where id=${so}; update tournaments set players_per_side=8 where id=1`);
await as(A); await db.exec(`update tournaments set players_per_side=3 where id=1`);

// ── Privileges + RLS as real API roles (not superuser) ──
const asRole = (role, uid = '') => db.exec(`reset role; select set_config('app.uid', '${uid}', false); set role ${role}`);
await asRole('authenticated', P2);
ok((await q(`select * from club_settings`)).length === 1, 'signed-in user reads club settings');
ok((await q(`select phone from profiles where id='${P1}'`)).length === 0, "can't read another player's phone");
ok((await q(`select * from public_players where id='${P1}'`)).length === 1, 'public player view works');
await expectErr(`update profiles set reg_paid=true where id='${P2}'`, 'permission denied');
await expectErr(`update profiles set role='admin' where id='${P2}'`, 'permission denied');
await expectErr(`select verify_payment(1,true)`, 'Admins only');
await db.exec(`update profiles set full_name='Player Two', phone='+919876500000', photo_url='x', flat_no='A-101', tshirt_size='M', terms_accepted_at=now() where id='${P2}'`);
await expectErr(`insert into payments(purpose,amount,status) values ('player_registration',1,'verified')`, 'row-level security');
await db.exec(`insert into payments(purpose,amount) values ('player_registration',1)`);
// "skip for now": pay-by date must be today … deadline (no deadline set here, so registration close)
await db.exec(`update payments set pay_by = current_date where payer_id='${P2}'`);
ok((await q(`select pay_by from payments where payer_id='${P2}'`))[0].pay_by !== null, 'pay-by date saved');
await expectErr(`update payments set pay_by = current_date - 1 where payer_id='${P2}'`, 'today or a later');
await expectErr(`update payments set pay_by = current_date + 400 where payer_id='${P2}'`, 'on or before');
await db.exec(`delete from payments where payer_id='${P2}'`);
ok((await q(`select * from payments`)).length === 0, 'player can cancel an unpaid payment');
await db.exec(`insert into payments(purpose,amount) values ('player_registration',1)`);
await db.exec(`update payments set utr='123456789012' where payer_id='${P2}'`);
await db.exec(`delete from payments where payer_id='${P2}'`);
ok((await q(`select * from payments`)).length === 1, "can't cancel a payment once the UTR is in");
await expectErr(`update payments set status='verified' where payer_id='${P2}'`, 'permission denied');
ok((await q(`select * from payments`)).length === 1, 'player sees only own payments');
await asRole('anon');
ok((await q(`select * from tournaments`)).length === 1, 'visitor sees open tournament');
ok((await q(`select * from profiles`)).length === 0, 'visitor sees no private profiles');
await expectErr(`insert into teams(tournament_id,name) values (1,'Ghost')`, 'permission denied');
await db.exec('reset role');

// Demo Season 1 (docs/migrations/009): 4 teams x 7, 6 group games + Eliminator (2nd v 3rd) + Final (1st v its winner), all scored; running it again does nothing.
const cur = (await one(`select id from current_season()`)).id;
const demo = readFileSync(new URL('../docs/migrations/009-demo-season-1.sql', import.meta.url), 'utf8');
await db.exec(demo); await db.exec(demo);
const s1 = await one(`select id, status from tournaments where name = 'Season 1'`);
ok(s1.status === 'completed', 'demo season completed');
ok((await one(`select count(*)::int n from team_players where tournament_id = ${s1.id}`)).n === 28, 'demo squads 4 x 7');
ok((await one(`select count(*)::int n from matches where tournament_id = ${s1.id} and status = 'completed' and result is not null`)).n === 8, 'demo 8 matches decided');
const tbl = (await q(`select team_id from standings where tournament_id = ${s1.id} order by pts desc, nrr desc nulls last`)).map((r) => Number(r.team_id));
const el = await one(`select * from matches where tournament_id = ${s1.id} and round = 'Eliminator'`);
const fi = await one(`select * from matches where tournament_id = ${s1.id} and round = 'Final'`);
ok(Number(el.team_a) === tbl[1] && Number(el.team_b) === tbl[2], 'demo Eliminator is 2nd v 3rd');
ok(Number(fi.team_a) === tbl[0] && [el.team_a, el.team_b].map(Number).includes(Number(fi.team_b)), 'demo Final is 1st v Eliminator side');
console.log('demo:', (await q(`select m.round, a.name a, b.name b, m.result from matches m join teams a on a.id=m.team_a join teams b on b.id=m.team_b where m.tournament_id = ${s1.id} order by m.id`)).map((r) => `${r.round}: ${r.a} v ${r.b} — ${r.result}`).join('\n'));
ok((await q(`select played from standings where tournament_id = ${s1.id}`)).every((r) => Number(r.played) === 3), 'demo final not in the table');
// the NRR working columns give exactly the rounded nrr the view shows
for (const r of await q(`select * from standings where tournament_id = ${s1.id}`)) {
  const exact = (6 * r.runs_for) / r.balls_for - (6 * r.runs_against) / r.balls_against;
  ok(Math.abs(exact - Number(r.nrr)) < 0.0005, `nrr working matches for ${r.name}: ${exact} vs ${r.nrr}`);
}
ok((await one(`select id from current_season()`)).id === cur, 'demo season does not replace the current season');
await db.exec(`delete from tournaments where name = 'Season 1'; delete from auth.users where email like 'kysdemo.%@gmail.com'`);
ok((await one(`select count(*)::int n from profiles where email like 'kysdemo.%'`)).n === 0, 'demo removed cleanly');

// lucky draw: 3 teams, 9 paid players (3 A, 3 B, 2 C, 1 ungraded) -> each team gets one of each group
{
  await as(A);
  const ids = Array.from({ length: 12 }, (_, i) => `00000000-0000-0000-0000-0000000007${String(i).padStart(2, '0')}`);
  await db.exec(`insert into auth.users(id,email) select id::uuid, 'draw' || right(id, 2) || '@gmail.com' from unnest(array['${ids.join("','")}']) id`);
  const gr = ['A', 'A', 'A', 'B', 'B', 'B', 'C', 'C', null];
  await db.exec(`update profiles set reg_paid = false`); // only this block's players are in the draw
  for (let i = 0; i < 12; i++) await db.exec(`update profiles set full_name='Draw ${i}', reg_paid=${i < 9}, grade=${i < 9 && gr[i] ? `'${gr[i]}'` : 'null'} where id='${ids[i]}'`);
  const tid = (await one(`insert into tournaments (name, format, starts_on, ends_on, reg_closes_at, overs, players_per_side, entry_fee, max_teams, min_squad, max_squad, status)
    values ('Draw test', 'league', '2030-01-01', '2030-01-01', now() + interval '1 day', 6, 7, 999, 3, 1, 8, 'open') returning id`)).id;
  for (let k = 0; k < 3; k++) await db.exec(`insert into teams (tournament_id, name, captain_id, status) values (${tid}, 'DT${k}', '${ids[9 + k]}', 'approved')`);
  await as(C); await expectErr(`select draw_next(${tid})`, 'Admins only');
  await as(A);
  ok((await q(`select * from draw_pool(${tid})`)).length === 9, 'draw pool: paid players, not captains');
  const order = [];
  for (let i = 0; i < 9; i++) order.push((await one(`select draw_next(${tid}) r`)).r);
  await expectErr(`select draw_next(${tid})`, 'Everyone has been drawn');
  ok(order.map((r) => r.grade ?? '-').join('') === 'AAABBBCC-', 'draw order A, B, C, then ungraded: ' + order.map((r) => r.grade).join());
  const mix = await q(`select tp.team_id, string_agg(coalesce(p.grade, '-'), '' order by p.grade) g, count(drawn_at)::int d from team_players tp join profiles p on p.id = tp.player_id where tp.tournament_id = ${tid} group by tp.team_id`);
  ok(mix.length === 3 && mix.filter((m) => m.g.startsWith('ABC')).length === 2 && mix.every((m) => m.g.startsWith('AB')) && mix.every((m) => m.d === 3), 'every team gets an equal share: ' + JSON.stringify(mix));
  await db.exec(`delete from tournaments where id = ${tid}; delete from auth.users where email like 'draw%@gmail.com'`);
}

// lucky draw, 4 teams x 12 players (5 A, 4 B, 3 C), three Group A captains, roomy squads: run it 25 times.
// Every time: 3 players each, Group A never piles up in one team, every pick is in the draw record.
{
  await as(A);
  await db.exec(`update profiles set reg_paid = false`);
  const ids = Array.from({ length: 16 }, (_, i) => `00000000-0000-0000-0000-0000000008${String(i).padStart(2, '0')}`);
  await db.exec(`insert into auth.users(id,email) select id::uuid, 'fair' || right(id, 2) || '@gmail.com' from unnest(array['${ids.join("','")}']) id`);
  const gr = ['A', 'A', 'A', 'A', 'A', 'B', 'B', 'B', 'B', 'C', 'C', 'C', 'A', 'A', 'A', 'C']; // last 4 are captains
  for (let i = 0; i < 16; i++) await db.exec(`update profiles set full_name='Fair ${i}', reg_paid=${i < 12}, grade='${gr[i]}' where id='${ids[i]}'`);
  let bad = 0;
  for (let run = 0; run < 25; run++) {
    const tid = (await one(`insert into tournaments (name, format, starts_on, ends_on, reg_closes_at, overs, players_per_side, entry_fee, max_teams, min_squad, max_squad, status)
      values ('Fair ${run}', 'league', '2030-01-01', '2030-01-01', now() + interval '1 day', 6, 7, 999, 4, 1, 15, 'open') returning id`)).id;
    for (let k = 0; k < 4; k++) await db.exec(`insert into teams (tournament_id, name, captain_id, status) values (${tid}, 'FT${k}', '${ids[12 + k]}', 'approved');
      insert into team_players (team_id, tournament_id, player_id) select id, ${tid}, captain_id from teams where tournament_id = ${tid} and name = 'FT${k}'`);
    for (let i = 0; i < 12; i++) await db.exec(`select draw_next(${tid})`);
    const r = await q(`select t.id, count(*) filter (where tp.player_id <> t.captain_id)::int drawn,
        count(*) filter (where p.grade = 'A' and tp.player_id <> t.captain_id)::int a_drawn, count(*) filter (where p.grade = 'A')::int a_all
      from teams t join team_players tp on tp.team_id = t.id join profiles p on p.id = tp.player_id where t.tournament_id = ${tid} group by t.id`);
    const aAll = r.map((x) => x.a_all), logN = (await one(`select count(*)::int n from draw_log where tournament_id = ${tid}`)).n;
    if (!r.every((x) => x.drawn === 3) || Math.max(...aAll) - Math.min(...aAll) > 1 || r.some((x) => x.a_drawn > 2) || logN !== 12) { bad++; console.log('unfair run', run, JSON.stringify(r), logN); }
    await db.exec(`delete from tournaments where id = ${tid}`);
  }
  ok(bad === 0, 'fair draw 25 times: 3 each, Group A spread, all picks recorded');
  await db.exec(`delete from auth.users where email like 'fair%@gmail.com'`);
}

// ledger: cash received by hand counts like an approved UPI payment, even after the deadline; spending is recorded
{
  const X = '00000000-0000-0000-0000-000000000901';
  await db.exec(`insert into auth.users(id,email) values ('${X}','cashpayer@gmail.com');
    update profiles set full_name='Cash Payer', phone='+919800090100', photo_url='x', flat_no='F-1', tshirt_size='M', terms_accepted_at=now() where id='${X}'`);
  await as(X); await db.exec(`insert into payments(purpose,amount) values ('player_registration',1)`);   // started, "pay later"
  await as(A); await db.exec(`update tournaments set pay_closes_at = now() - interval '1 hour' where id = (select id from current_season())`);
  await as(C); await expectErr(`select record_cash('${X}')`, 'Admins only');
  await as(A); await db.exec(`select record_cash('${X}')`);
  const cp = await q(`select method, status, amount from payments where payer_id='${X}'`);
  ok(cp.length === 1 && cp[0].method === 'cash' && cp[0].status === 'verified' && Number(cp[0].amount) === 299, 'cash uses the open payment, approved ' + JSON.stringify(cp));
  ok((await one(`select reg_paid from profiles where id='${X}'`)).reg_paid === true, 'cash payer registered');
  await expectErr(`select record_cash('${X}')`, 'Already paid');
  await db.exec(`insert into expenses(item, amount, paid_to) values ('T-shirts', 4500, 'Printer')`);
  ok(Number((await one(`select sum(amount) s from expenses`)).s) === 4500, 'expense recorded');
  await db.exec(`update tournaments set pay_closes_at = null where id = (select id from current_season()); delete from payments where payer_id='${X}'; delete from auth.users where id='${X}'`);
}

// players without Gmail: only an admin can add one; nobody can sign up with such an address; they pay cash and register
{
  await expectErr(`insert into auth.users(id,email) values ('00000000-0000-0000-0000-000000000951','offline.0123456789abcdef0123456789abcdef@kysc.invalid')`, 'Only Gmail');
  await as(C); await expectErr(`select add_offline_player('Ramesh Kale', '+919812300001', 'G-5', 'L', true)`, 'Admins only');
  await as(A);
  await expectErr(`select add_offline_player('Ramesh Kale', '+919812300001', 'G-5', 'L', false)`, 'agree to the terms');
  const oid = (await one(`select add_offline_player('Ramesh Kale', '+919812300001', 'G-5', 'L', true) id`)).id;
  const op = await one(`select email, full_name, photo_url, profile_complete(id) ok from profiles where id = '${oid}'`);
  ok(/^offline\.[0-9a-f]{32}@kysc\.invalid$/.test(op.email) && op.full_name === 'Ramesh Kale' && op.photo_url === null && op.ok === true, 'no-Gmail player added, complete without photo ' + JSON.stringify(op));
  await expectErr(`select add_offline_player('Someone Else', '+919812300001', 'G-6', 'M', true)`, 'already registered');
  await db.exec(`select record_cash('${oid}')`);
  ok((await one(`select reg_paid from profiles where id = '${oid}'`)).reg_paid === true, 'no-Gmail player pays cash and is registered');
  ok((await one(`select count(*)::int n from profiles where email = 'u03@gmail.com'`)).n === 1, 'Gmail profiles unchanged');
  await db.exec(`delete from payments where payer_id = '${oid}'; delete from auth.users where id = '${oid}'`);
}

// flat number is optional
{
  const F = '00000000-0000-0000-0000-000000000961';
  await db.exec(`insert into auth.users(id,email) values ('${F}','noflat@gmail.com');
    update profiles set full_name='No Flat', phone='+919800096100', photo_url='x', tshirt_size='S', terms_accepted_at=now() where id='${F}'`);
  ok((await one(`select profile_complete('${F}') ok`)).ok === true, 'profile complete without a flat number');
  await as(A);
  const nf = (await one(`select add_offline_player('Flatless Guy', '+919800096101', '', 'M', true) id`)).id;
  ok((await one(`select flat_no from profiles where id = '${nf}'`)).flat_no === null, 'no-Gmail player without flat');
  await db.exec(`delete from auth.users where id in ('${F}', '${nf}')`);
}

// club money summary: paid members and admins only
{
  const N = '00000000-0000-0000-0000-000000000971', Y = '00000000-0000-0000-0000-000000000972';
  await db.exec(`insert into auth.users(id,email) values ('${N}','unpaid@gmail.com'), ('${Y}','paidup@gmail.com');
    update profiles set reg_paid = (id = '${Y}') where id in ('${N}','${Y}')`);
  await as(N); await expectErr('select ledger_summary()', 'Only members who have paid');
  await as(Y); const s = (await one('select ledger_summary() s')).s;
  ok(s && 'spent' in s && Array.isArray(s.expenses) && !JSON.stringify(s).includes('@'), 'paid member sees totals, no emails');
  await as(A); ok((await one('select ledger_summary() s')).s, 'admin sees summary');
  await as(N); await expectErr('select ledger_book()', 'Only members who have paid');
  await as(Y); const book = (await one('select ledger_book() b')).b;
  ok(Array.isArray(book) && !JSON.stringify(book).match(/@|\+91/), 'ledger book: no emails or phones');
  await db.exec(`delete from auth.users where id in ('${N}','${Y}')`);
}

// admin removes a pending, unpaid team (its unpaid payment request goes too)
{
  const K = '00000000-0000-0000-0000-000000000981';
  await db.exec(`insert into auth.users(id,email) values ('${K}','kap@gmail.com');
    update profiles set full_name='Kap', phone='+919800098100', photo_url='x', tshirt_size='M', terms_accepted_at=now(), reg_paid=false where id='${K}'`);
  const mt = (await one('select max_teams m from current_season()')).m;
  await db.exec('update tournaments set max_teams = 99 where id = (select id from current_season())');
  await as(K);
  const tid = (await one(`insert into teams(tournament_id, name, captain_id) values ((select id from current_season()), 'Removable XI', '${K}') returning id`)).id;
  await db.exec(`insert into payments(payer_id, purpose, team_id, amount) values ('${K}', 'team_entry', ${tid}, 1)`);
  await db.exec(`insert into payments(payer_id, purpose, team_id, amount, utr, status) values ('${K}', 'team_entry', ${tid}, 1, 'REJ123456', 'rejected')`);
  await expectErr(`select remove_team(${tid})`, 'Admins only');
  await as(A); await db.exec(`select remove_team(${tid})`);
  ok(!(await one(`select count(*)::int n from teams where id = ${tid}`)).n && !(await one(`select count(*)::int n from payments where team_id = ${tid}`)).n, 'pending team removed, with its unpaid and rejected payments');
  await db.exec(`update tournaments set max_teams = ${mt} where id = (select id from current_season())`);
  await db.exec(`delete from auth.users where id = '${K}'`);
}

// mobile exactly 10 digits, flat at most 6
{
  const M = '00000000-0000-0000-0000-000000000991';
  await db.exec(`insert into auth.users(id,email) values ('${M}','limits@gmail.com')`);
  await expectErr(`update profiles set phone = '+9198765432' where id = '${M}'`, 'profiles_phone_check');
  await expectErr(`update profiles set flat_no = 'B-7020A' where id = '${M}'`, 'profiles_flat_no_check');
  await db.exec(`update profiles set phone = '+919800099100', flat_no = 'B-702' where id = '${M}'`);
  await db.exec(`delete from auth.users where id = '${M}'`);
}

console.log(fails ? `${fails} FAILED` : 'ALL OK'); process.exit(fails ? 1 : 0);
