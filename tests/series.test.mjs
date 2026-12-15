// Quality test: replays the real Hong Kong Sixes 2026 (24 men's matches, 6-a-side, 6 overs) ball by ball through the
// scoring functions in docs/03-schema.sql, then checks every total, result and group table against the published results
// (en.wikipedia.org/wiki/2026_Hong_Kong_Sixes). Ball-by-ball detail isn't public, so each innings is rebuilt from its
// summary (runs / wickets / overs) with legal strike rotation and bowling changes.
// Run: node tests/series.test.mjs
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
const q = (s, p) => db.query(s, p).then((r) => r.rows);
const one = async (s, p) => (await q(s, p))[0];

// ── Data (Wikipedia). 'all' = all out. Batting-first team listed first. ──
const GROUPS = { A: ['Australia', 'Hong Kong', 'England'], B: ['Scotland', 'Sri Lanka', 'Bangladesh'], C: ['United Arab Emirates', 'Pakistan', 'India'], D: ['Afghanistan', 'Oman', 'South Africa'] };
const TABLES = { // published group tables: team, W, Pts, NRR
  A: [['Australia', 2, 4, 5.5], ['Hong Kong', 1, 2, 2.75], ['England', 0, 0, -8.25]],
  B: [['Scotland', 2, 4, 2.417], ['Sri Lanka', 1, 2, -0.789], ['Bangladesh', 0, 0, -1.525]],
  C: [['United Arab Emirates', 2, 4, 3.269], ['Pakistan', 1, 2, 3.617], ['India', 0, 0, -7.854]],
  D: [['Afghanistan', 2, 4, 1.995], ['Oman', 1, 2, 2.77], ['South Africa', 0, 0, -4.5]],
};
const M = [ // [round, team1, runs, wkts, overs, team2, runs, wkts, overs, published result]
  ['Group A', 'Australia', 135, 4, '6', 'Hong Kong', 107, 4, '6', 'Australia won by 28 runs'],
  ['Group A', 'Hong Kong', 149, 'all', '6', 'England', 88, 3, '6', 'Hong Kong won by 61 runs'],
  ['Group A', 'Australia', 159, 'all', '6', 'England', 121, 0, '6', 'Australia won by 38 runs'],
  ['Group B', 'Bangladesh', 94, 5, '6', 'Scotland', 97, 5, '6', 'Scotland won by 1 wicket'],
  ['Group B', 'Bangladesh', 127, 4, '6', 'Sri Lanka', 129, 5, '5.2', 'Sri Lanka won by 1 wicket'],
  ['Group B', 'Scotland', 144, 4, '6', 'Sri Lanka', 118, 3, '6', 'Scotland won by 26 runs'],
  ['Group C', 'Pakistan', 106, 3, '6', 'United Arab Emirates', 109, 5, '6', 'United Arab Emirates won by 1 wicket'],
  ['Group C', 'India', 88, 'all', '6', 'Pakistan', 91, 2, '3.5', 'Pakistan won by 4 wickets'],
  ['Group C', 'India', 94, 'all', '6', 'United Arab Emirates', 97, 0, '4.2', 'United Arab Emirates won by 6 wickets'],
  ['Group D', 'Oman', 107, 2, '6', 'South Africa', 58, 'all', '4', 'Oman won by 49 runs'],
  ['Group D', 'South Africa', 107, 1, '6', 'Afghanistan', 112, 3, '6', 'Afghanistan won by 3 wickets'],
  ['Group D', 'Oman', 120, 4, '6', 'Afghanistan', 125, 2, '5.2', 'Afghanistan won by 4 wickets'],
  ['Bowl SF1', 'Bangladesh', 129, 4, '6', 'South Africa', 132, 5, '6', 'South Africa won by 1 wicket'],
  ['Bowl SF2', 'England', 124, 2, '6', 'India', 121, 4, '6', 'England won by 3 runs'],
  ['11th place', 'Bangladesh', 116, 5, '6', 'India', 117, 1, '6', 'India won by 5 wickets'],
  ['Bowl final', 'England', 95, 'all', '6', 'South Africa', 101, 1, '5.1', 'South Africa won by 5 wickets'],
  ['Plate SF1', 'Sri Lanka', 92, 5, '6', 'Oman', 93, 1, '4.4', 'Oman won by 5 wickets'],
  ['Plate SF2', 'Hong Kong', 106, 3, '6', 'Pakistan', 107, 0, '4.3', 'Pakistan won by 6 wickets'],
  ['7th place', 'Hong Kong', 119, 0, '6', 'Sri Lanka', 118, 4, '6', 'Hong Kong won by 1 run'],
  ['Plate final', 'Pakistan', 154, 4, '6', 'Oman', 136, 4, '6', 'Pakistan won by 18 runs'],
  ['Cup SF1', 'Australia', 141, 3, '6', 'United Arab Emirates', 88, 'all', '5.3', 'Australia won by 53 runs'],
  ['Cup SF2', 'Afghanistan', 121, 4, '6', 'Scotland', 100, 3, '6', 'Afghanistan won by 21 runs'],
  ['3rd place', 'Scotland', 135, 1, '6', 'United Arab Emirates', 90, 3, '6', 'Scotland won by 45 runs'],
  ['Cup final', 'Australia', 115, 5, '6', 'Afghanistan', 119, 2, '5.1', 'Afghanistan won by 4 wickets'],
];

// ── Setup: admin, 12 teams × 7 players, tournament 6 overs / 6-a-side (all out = 5 wickets in this app) ──
const uid = (n) => `00000000-0000-0000-0000-${String(n).padStart(12, '0')}`;
const teamNames = Object.values(GROUPS).flat();
await db.exec(`insert into auth.users(id,email) values ('${uid(1)}','admin@gmail.com'); update profiles set role='admin' where id='${uid(1)}';`);
const squad = {}; let n = 100;
for (const t of teamNames) {
  squad[t] = [];
  for (let i = 1; i <= 7; i++) {
    const id = uid(n++); squad[t].push(id);
    await db.exec(`insert into auth.users(id,email) values ('${id}','p${n}@gmail.com'); update profiles set full_name='${t.replace(/'/g, '')} ${i}' where id='${id}';`);
  }
}
await db.exec(`select set_config('app.uid','${uid(1)}',false);
  insert into tournaments(name,format,starts_on,ends_on,reg_closes_at,overs,players_per_side,max_teams,min_squad,max_squad,status)
  values ('Hong Kong Sixes 2026','groups_knockout','2026-10-30','2026-11-01',now()+interval '1 day',6,6,12,6,7,'live');
  alter table teams disable trigger teams_check; alter table team_players disable trigger team_players_check;`); // registration rules aren't under test
const teamId = {};
for (const t of teamNames) {
  teamId[t] = (await one(`insert into teams(tournament_id,name,captain_id,status) values (1,$1,$2,'approved') returning id`, [t, squad[t][0]])).id;
  for (const p of squad[t]) await db.exec(`insert into team_players values (${teamId[t]},1,'${p}')`);
}

// ── Rebuild an innings from its summary ──
const ballsOf = (o) => { const [a, b = '0'] = String(o).split('.'); return Number(a) * 6 + Number(b); };
function plan(runs, wkts, balls, chaseTarget) {
  const allOut = wkts === 'all' || wkts === 5;
  const w = wkts === 'all' ? 5 : wkts;
  const wicketAt = new Set();
  for (let k = 0; k < w; k++) wicketAt.add(Math.floor(((k + 1) * balls) / (w + 1)) - 1);
  // an all-out innings ends on its last wicket; a chase *won* with 5 down stays as published (this app can't reproduce it)
  const wonChase = chaseTarget && runs >= chaseTarget;
  if (allOut && !wonChase) { wicketAt.delete(Math.max(...wicketAt)); wicketAt.add(balls - 1); }
  const scoring = balls - wicketAt.size;
  const per = Array.from({ length: scoring }, (_, i) => Math.floor(runs / scoring) + (i < runs % scoring ? 1 : 0)).sort((a, b) => a - b);
  if (wonChase) { // the winning hit must be the one that crosses the target: move runs onto the last ball
    const need = runs - chaseTarget + 1;
    for (let i = 0; per.at(-1) < need && i < per.length - 1; i++) { const d = Math.min(per[i], need - per.at(-1)); per[i] -= d; per[per.length - 1] += d; }
    per.sort((a, b) => a - b);
  }
  if (per.at(-1) > 6) throw new Error(`can't score ${runs} in ${scoring} balls`);
  const out = []; let s = 0;
  for (let b = 0; b < balls; b++) out.push(wicketAt.has(b) ? 'W' : per[s++]); // biggest hit last, so a chase ends on the final ball
  return out;
}

const report = []; let fails = 0;
const check = (cond, msg) => { if (!cond) { fails++; report.push('  ✗ ' + msg); } };

async function playInnings(mid, bat, bowl, balls, innings) {
  const xi = squad[bat].slice(0, 6), bowlers = squad[bowl].slice(1, 6); // keeper (index 0) doesn't bowl
  let st = 0, ns = 1, next = 2, legal = 0;
  for (const b of balls) {
    const m = await one(`select status, current_innings from matches where id=${mid}`);
    if (m.status !== 'live' || m.current_innings !== innings) return 'innings ended early';
    const bowler = bowlers[Math.floor(legal / 6) % 5];
    if (b === 'W') {
      await db.exec(`select record_ball(${mid},'${xi[st]}','${xi[ns]}','${bowler}',0,null,0,'bowled','${xi[st]}')`);
      st = next++;
    } else {
      await db.exec(`select record_ball(${mid},'${xi[st]}','${xi[ns]}','${bowler}',${b})`);
      if (b % 2) [st, ns] = [ns, st];
    }
    legal++;
    if (legal % 6 === 0) [st, ns] = [ns, st];
  }
  return null;
}

let mid = 0;
for (const [round, t1, r1, w1, o1, t2, r2, w2, o2, published] of M) {
  mid = (await one(`insert into matches(tournament_id,round,team_a,team_b) values (1,$1,$2,$3) returning id`, [round, teamId[t1], teamId[t2]])).id;
  await db.exec(`select start_match(${mid}, ${teamId[t1]}, 'bat')`);
  const notes = [];
  const e1 = await playInnings(mid, t1, t2, plan(r1, w1, ballsOf(o1)), 1); if (e1) notes.push('1st ' + e1);
  const e2 = await playInnings(mid, t2, t1, plan(r2, w2, ballsOf(o2), r1 + 1), 2); if (e2) notes.push('2nd ' + e2);
  const m = await one(`select status, result, runs_a, runs_b, wkts_a, wkts_b, balls_a, balls_b, team_a from matches where id=${mid}`);
  const got = { r1: m.runs_a, w1: m.wkts_a, b1: m.balls_a, r2: m.runs_b, w2: m.wkts_b, b2: m.balls_b };
  const label = `${round}: ${t1} v ${t2}`;
  const scoreOk = got.r1 === r1 && got.b1 === ballsOf(o1) && got.r2 === r2 && got.b2 === ballsOf(o2);
  const same = (m.result ?? '').toLowerCase() === published.toLowerCase();
  const winnerOk = (m.result ?? '').split(' won')[0] === published.split(' won')[0];
  report.push(`${same ? '✓' : winnerOk ? '≈' : '✗'} ${label} — ${got.r1}/${got.w1} v ${got.r2}/${got.w2}: ${m.result} ${same ? '' : `(published: ${published})`}${notes.length ? ' [' + notes.join('; ') + ']' : ''}`);
  check(m.status === 'completed', `${label}: match not completed (${m.status})`);
  if (!scoreOk && !notes.length) check(false, `${label}: totals ${JSON.stringify(got)} don't match the summary`);
  if (round.startsWith('Group') && mid === 12) { // after the last group game: compare points tables
    for (const [g, rows] of Object.entries(TABLES)) for (const [t, w, pts, nrr] of rows) {
      const s = await one(`select won, pts, nrr from standings where team_id=${teamId[t]}`);
      const ok = Number(s.won) === w && Number(s.pts) === pts && Math.abs(Number(s.nrr) - nrr) < 0.0015;
      report.push(`${ok ? '✓' : '✗'} Group ${g} table: ${t} W${s.won} Pts${s.pts} NRR ${Number(s.nrr).toFixed(3)} ${ok ? '' : `(published W${w} Pts${pts} NRR ${nrr.toFixed(3)})`}`);
    }
  }
}

// knockouts must not change the points table: every team still shows its 2 group games
const played = await q(`select name, played from standings where played <> 2`);
check(!played.length, 'points table counts knockout games: ' + JSON.stringify(played));
console.log(report.join('\n'));
const tally = (c) => report.filter((l) => l.startsWith(c)).length;
console.log(`\n${tally('✓')} exact · ${tally('≈')} right winner, different margin · ${tally('✗')} wrong`);
// SERIES_DUMP=file.tar.gz saves the finished database, e.g. to browse the series in the app against a local stand-in API
if (process.env.SERIES_DUMP) (await import('fs')).writeFileSync(process.env.SERIES_DUMP, Buffer.from(await (await db.dumpDataDir('gzip')).arrayBuffer()));
if (fails) { console.log(`${fails} hard failure(s)`); process.exit(1); }
