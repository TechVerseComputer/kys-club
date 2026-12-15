// Public live scores. Reads only public data (matches, deliveries, teams, standings, stats, public_players).
// Updates itself: Supabase Realtime pings on every ball (the matches row changes), plus a 30 s refresh as a fallback.
import { sb } from '../lib/supabase';
import {
  type Ball, goesThrough, isGroup, ballLabel, battingCard, bowlingCard, chase, commentary, crease, fallOfWickets, overs, runRate, summary, thisOver,
} from '../lib/score';

type Row = Record<string, any>;
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : 'Time to be announced');
const chipClass = (b: Ball) => { const l = ballLabel(b); return l === 'W' ? 'cW' : b.runs_bat === 6 ? 'c6' : b.runs_bat === 4 && !b.extra_type ? 'c4' : ''; };

const matchId = Number(new URLSearchParams(location.search).get('m')) || null;
let names = new Map<string, string>();
let teamNames = new Map<number, string>();
const nm = (id: string | null) => (id ? names.get(id) ?? '?' : '—');

function show(v: 'loading' | 'home' | 'match') {
  document.querySelectorAll<HTMLElement>('[data-view]').forEach((el) => (el.hidden = el.dataset.view !== v));
}
const say = (msg: string | null) => { $('#alert').hidden = !msg; $('#alert').textContent = msg ?? ''; };

async function loadNames(ids: string[]) {
  const need = [...new Set(ids)].filter((id) => id && !names.has(id));
  if (!need.length) return;
  const { data } = await sb.from('public_players').select('id, full_name').in('id', need);
  data?.forEach((p) => names.set(p.id, p.full_name));
}
const scoreOf = (m: Row, s: 'a' | 'b') => (m[`balls_${s}`] || m[`runs_${s}`] || m[`wkts_${s}`] ? `${m[`runs_${s}`]}/${m[`wkts_${s}`]} <small>(${overs(m[`balls_${s}`])})</small>` : '');

// ── All matches ──
async function loadHome() {
  const { data: t } = await sb.from('tournaments').select('id').neq('status', 'draft').order('starts_on', { ascending: false }).limit(1).maybeSingle();
  if (!t) { say('No tournament yet.'); return show('home'); }
  const [mm, tt, st, bs, bw] = await Promise.all([
    sb.from('matches').select('*').eq('tournament_id', t.id).order('starts_at', { nullsFirst: false }).order('id'),
    sb.from('teams').select('id, name').eq('tournament_id', t.id),
    sb.from('standings').select('*').eq('tournament_id', t.id),
    sb.from('batting_stats').select('*').eq('tournament_id', t.id).order('runs', { ascending: false }).limit(5),
    sb.from('bowling_stats').select('*').eq('tournament_id', t.id).order('wickets', { ascending: false }).limit(5),
  ]);
  const err = [mm, tt, st, bs, bw].find((x) => x.error)?.error;
  if (err) return say(err.message);
  teamNames = new Map(tt.data!.map((x) => [x.id, x.name]));
  await loadNames([...bs.data!, ...bw.data!].map((r) => r.player_id));
  const card = (m: Row) => {
    const side = (s: 'a' | 'b') => `<span class="tm${m.winner === m[`team_${s}`] ? ' win' : ''}"><span>${esc(teamNames.get(m[`team_${s}`]))}</span><span class="num">${scoreOf(m, s)}</span></span>`;
    const foot = m.status === 'completed' ? esc(m.result) : m.status === 'live' ? '<span class="livedot">LIVE</span>' : m.status === 'abandoned' ? 'No result' : when(m.starts_at);
    return `<a class="mrow${m.status === 'live' ? ' is-live' : ''}" href="/live/?m=${m.id}"><span class="head"><span>${esc(m.round ?? '')}</span><span>${m.overs} overs</span></span>${side('a')}${side('b')}<span class="foot">${foot}</span></a>`;
  };
  const ms = mm.data!;
  renderRoad(ms);
  $('#h-live').innerHTML = ms.filter((m) => m.status === 'live').map(card).join('');
  $('#h-matches').innerHTML = ms.length ? ms.filter((m) => m.status !== 'live').map(card).join('') : '<p class="empty">Fixtures will appear here soon.</p>';
  const table = st.data!.sort((a, b) => b.pts - a.pts || Number(b.nrr ?? -99) - Number(a.nrr ?? -99));
  $('#h-table').innerHTML = table.length
    ? `<table><thead><tr><th>Team</th><th>P</th><th>W</th><th>L</th><th>Pts</th><th>NRR</th></tr></thead><tbody>${table
        .map((r) => `<tr><td><b>${esc(r.name)}</b></td><td>${r.played}</td><td>${r.won}</td><td>${r.lost}</td><td><b>${r.pts}</b></td><td>${r.nrr == null ? '–' : Number(r.nrr).toFixed(3)}</td></tr>`).join('')}</tbody></table>`
    : '<p class="empty">Teams will appear here soon.</p>';
  $('#h-bat').innerHTML = bs.data!.length
    ? `<table><thead><tr><th>Batter</th><th>Runs</th><th>SR</th><th>6s</th></tr></thead><tbody>${bs.data!.map((r) => `<tr><td>${esc(nm(r.player_id))}</td><td><b>${r.runs}</b></td><td>${r.strike_rate ?? '–'}</td><td>${r.sixes}</td></tr>`).join('')}</tbody></table>`
    : '<p class="empty">No runs yet.</p>';
  const wk = bw.data!.filter((r) => r.wickets > 0);
  $('#h-bowl').innerHTML = wk.length
    ? `<table><thead><tr><th>Bowler</th><th>Wkts</th><th>Overs</th><th>Econ</th></tr></thead><tbody>${wk.map((r) => `<tr><td>${esc(nm(r.player_id))}</td><td><b>${r.wickets}</b></td><td>${r.overs}</td><td>${r.economy ?? '–'}</td></tr>`).join('')}</tbody></table>`
    : '<p class="empty">No wickets yet.</p>';
  show('home');
}

// Group stage → Eliminator → Final → Champion. Ties in a knockout: fewer wickets lost, then coin toss (goesThrough).
function renderRoad(ms: Row[]) {
  if (!ms.length) return;
  const isFinal = (m: Row) => /^\s*final\s*$/i.test(m.round ?? ''); // not semi/quarter-finals
  const fin = ms.find(isFinal), elim = ms.find((m) => /eliminator/i.test(m.round ?? ''));
  const league = ms.filter((m) => /^\s*(league|group)/i.test(m.round ?? 'league'));
  const over = (m?: Row) => !!m && (m.status === 'completed' || m.status === 'abandoned');
  const done = league.filter(over).length;
  const vs = (m: Row) => `${teamNames.get(m.team_a)} v ${teamNames.get(m.team_b)}`;
  const champ = over(fin) ? (goesThrough(fin!) ? teamNames.get(goesThrough(fin!)!) : 'Coin toss') : null;
  const step = (label: string, value: string, cls: string) => `<li class="${cls}"><small>${label}</small><b>${esc(value)}</b></li>`;
  $('#h-road').innerHTML =
    step(league.some((m) => isGroup(m.round)) ? 'Group stage' : 'League', `${done} of ${league.length} played`, elim || fin ? '' : 'now') +
    step('Eliminator', elim ? vs(elim) : '2nd v 3rd', elim && !over(elim) ? 'now' : '') +
    step('Final', fin ? vs(fin) : '1st v Eliminator winner', fin && !over(fin) ? 'now' : '') +
    step('Champion', champ ?? '?', champ ? 'won' : '');
}

// ── One match ──
async function loadMatch(id: number) {
  const [mm, dd] = await Promise.all([
    sb.from('matches').select('*').eq('id', id).maybeSingle(),
    sb.from('deliveries').select('*').eq('match_id', id).order('id'),
  ]);
  if (mm.error || !mm.data) { say(mm.error?.message ?? 'Match not found.'); return show('match'); }
  const m = mm.data, balls = dd.data as Ball[];
  if (!teamNames.size) {
    const { data } = await sb.from('teams').select('id, name').in('id', [m.team_a, m.team_b]);
    teamNames = new Map(data!.map((x) => [x.id, x.name]));
  }
  await loadNames(balls.flatMap((b) => [b.striker, b.non_striker, b.bowler, b.fielder ?? '']));
  const t = (id: number) => esc(teamNames.get(id));
  document.title = `${teamNames.get(m.team_a)} vs ${teamNames.get(m.team_b)} — KYS Club live`;

  const first = m.batting_first ?? m.team_a, second = first === m.team_a ? m.team_b : m.team_a;
  const inn1 = balls.filter((b) => b.innings === 1), inn2 = balls.filter((b) => b.innings === 2);
  const s1 = summary(inn1), s2 = summary(inn2);
  const batting = m.current_innings === 1 ? first : second;
  const side = (team: number, s: ReturnType<typeof summary>, started: boolean) =>
    `<div class="side${m.status === 'live' && team !== batting ? ' dim' : ''}"><b>${t(team)}</b><span class="sc num">${started ? `${s.runs}/${s.wkts} <small>(${s.overs} ov)</small>` : '<small>Yet to bat</small>'}</span></div>`;
  $('#m-meta').textContent = `${m.round ?? ''} · ${m.overs} overs${m.venue ? ` · ${m.venue}` : ''}`;
  $('#m-status').innerHTML = m.status === 'live' ? '<span class="livedot" style="color:#fff">LIVE</span>' : esc(m.status === 'scheduled' ? when(m.starts_at) : m.status);
  $('#m-sides').innerHTML = m.status === 'scheduled'
    ? `<div class="side"><b>${t(m.team_a)}</b></div><div class="side"><b>${t(m.team_b)}</b></div>`
    : side(first, s1, true) + side(second, s2, m.current_innings === 2 || inn2.length > 0);
  const cur = m.current_innings === 1 ? inn1 : inn2, sc = m.current_innings === 1 ? s1 : s2;
  let line = '';
  if (m.status === 'completed' || m.status === 'abandoned') line = esc(m.result ?? 'No result');
  else if (m.status === 'scheduled') line = 'Match starts soon';
  else if (m.current_innings === 2) { const c = chase(s1.runs + 1, s2.runs, s2.legal, m.overs * 6); line = `${t(second)} need ${c.need} from ${c.left} balls · RRR ${c.rrr}`; }
  else line = `${m.toss_winner ? `${t(m.toss_winner)} won the toss and chose to ${m.toss_decision} · ` : ''}Run rate ${runRate(sc.runs, sc.legal)}`;
  $('#m-line').innerHTML = line;
  $('#m-over').innerHTML = m.status === 'live' ? thisOver(cur).map((b) => `<li class="${chipClass(b)}">${ballLabel(b)}</li>`).join('') : '';

  // now batting / bowling
  if (m.status === 'live' && cur.length) {
    const cr = crease(cur), card = battingCard(cur, nm), bowl = bowlingCard(cur);
    const bat = [cr.striker, cr.nonStriker].filter(Boolean).map((id) => card.find((r) => r.id === id) ?? { id, runs: 0, balls: 0, fours: 0, sixes: 0, sr: '–' });
    const bw = bowl.find((r) => r.id === (cr.bowler ?? cur.at(-1)!.bowler));
    $('#m-now').innerHTML = `<table><thead><tr><th>Batter</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr></thead><tbody>${bat
      .map((r: any) => `<tr><td><b>${esc(nm(r.id))}${r.id === cr.striker ? ' *' : ''}</b></td><td><b>${r.runs}</b></td><td>${r.balls}</td><td>${r.fours}</td><td>${r.sixes}</td><td>${r.sr}</td></tr>`).join('')}
      ${bw ? `<tr class="cap-row"><td colspan="6">Bowling</td></tr><tr><td><b>${esc(nm(bw.id))}</b></td><td colspan="5">${bw.overs}-${bw.maidens}-${bw.runs}-${bw.wkts} · econ ${bw.econ}</td></tr>` : ''}</tbody></table>`;
  } else $('#m-now').innerHTML = '';

  // commentary, newest first, with an innings-break marker
  const items = [...balls].reverse().map((b, i, arr) => {
    const c = commentary(b, nm);
    const brk = b.innings === 2 && arr[i + 1]?.innings === 1 ? `<li class="brk">Innings break · ${t(second)} need ${s1.runs + 1} to win</li>` : '';
    return `<li><span class="at">${c.at}</span><span class="lb ${chipClass(b)}">${c.label}</span><span>${esc(c.text)}${c.remark ? `<em>${esc(c.remark)}</em>` : ''}</span></li>${brk}`;
  });
  $('#m-comm').innerHTML = items.join('') || '<li class="brk">No balls bowled yet.</li>';

  // full scorecard
  const inningsCard = (team: number, bb: Ball[]) => {
    if (!bb.length) return '';
    const s = summary(bb), bat = battingCard(bb, nm), bowl = bowlingCard(bb), fow = fallOfWickets(bb, nm);
    return `<h2>${t(team)} · ${s.runs}/${s.wkts} (${s.overs} ov)</h2>
      <div class="tw"><table><thead><tr><th>Batter</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr></thead><tbody>${bat
        .map((r) => `<tr><td><b>${esc(nm(r.id))}</b><small>${esc(r.out ?? 'not out')}</small></td><td><b>${r.runs}</b></td><td>${r.balls}</td><td>${r.fours}</td><td>${r.sixes}</td><td>${r.sr}</td></tr>`).join('')}
        <tr><td>Extras <small>wd ${s.wd}, nb ${s.nb}, b ${s.b}, lb ${s.lb}</small></td><td colspan="5">${s.extras}</td></tr>
        <tr class="tot"><td>Total</td><td colspan="5">${s.runs}/${s.wkts} (${s.overs} ov, RR ${runRate(s.runs, s.legal)})</td></tr></tbody></table></div>
      ${fow.length ? `<p class="fow"><b>Fall of wickets:</b> ${esc(fow.join(', '))}</p>` : ''}
      <div class="tw"><table><thead><tr><th>Bowler</th><th>O</th><th>M</th><th>R</th><th>W</th><th>Econ</th><th>Wd</th><th>Nb</th></tr></thead><tbody>${bowl
        .map((r) => `<tr><td><b>${esc(nm(r.id))}</b></td><td>${r.overs}</td><td>${r.maidens}</td><td>${r.runs}</td><td><b>${r.wkts}</b></td><td>${r.econ}</td><td>${r.wd}</td><td>${r.nb}</td></tr>`).join('')}</tbody></table></div>`;
  };
  $('#m-card').innerHTML = (inningsCard(first, inn1) + inningsCard(second, inn2)) || '<p class="empty">The scorecard starts with the first ball.</p>';
  show('match');
}

// tabs
const tabs = [...document.querySelectorAll<HTMLButtonElement>('.lv [role=tab]')];
tabs.forEach((tab) => tab.addEventListener('click', () => tabs.forEach((x) => {
  const on = x === tab;
  x.setAttribute('aria-selected', String(on)); x.tabIndex = on ? 0 : -1;
  document.getElementById(x.getAttribute('aria-controls')!)!.hidden = !on;
})));

// load + stay up to date
let pending = false;
const load = async () => {
  if (pending) return;
  pending = true;
  try { await (matchId ? loadMatch(matchId) : loadHome()); } catch (e) { say(String((e as Error)?.message ?? e)); }
  pending = false;
};
load();
sb.channel('live')
  .on('postgres_changes', { event: '*', schema: 'public', table: 'matches', ...(matchId ? { filter: `id=eq.${matchId}` } : {}) }, () => load())
  .subscribe();
setInterval(() => { if (!document.hidden) load(); }, 30_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
