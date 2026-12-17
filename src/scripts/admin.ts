// Admin dashboard: overview + flow chart, payments, players, teams & captains, matches & scorers, stats, settings.
// Access is enforced by RLS and the admin-only RPCs; this page only shows what the admin may already read.
import { sb } from '../lib/supabase';
import { isOffline, istWhen, normalizePhone, payRef, phoneDigits, profileComplete } from '../lib/register';
import { dayPlan, flowStages, fromIstInput, playerStatus, roundRobin, toCsv, toIstInput } from '../lib/admin';
import { exactNrr, goesThrough, overs, rankTable } from '../lib/score';
import { nrrText } from '../lib/scoreboard';
import { loadHistory } from '../lib/history';
import { notify } from '../lib/push';

type Row = Record<string, any>;
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

let profiles: Row[] = [];
let payments: Row[] = [];
let teams: Row[] = [];
let squads: Row[] = [];   // team_players of this season
let matches: Row[] = [];
let standings: Row[] = [];
let batStats: Row[] = [];
let bowlStats: Row[] = [];
let season: Row | null = null; // current tournament (Season 2)
let expenses: Row[] = [];
let expensesReady = true; // false until docs/migrations/014-ledger.sql is run
const byId = (id: string) => profiles.find((p) => p.id === id) ?? {};
const nm = (id: string | null) => (id ? byId(id).full_name || '—' : '—');
const teamName = (id: number | null) => teams.find((t) => t.id === id)?.name ?? '—';
const live = () => teams.filter((t) => t.status !== 'rejected');
const isFinal = (m: Row) => /^\s*final\s*$/i.test(m.round ?? '');
const isElim = (m: Row) => /eliminator/i.test(m.round ?? '');
const groupGames = () => matches.filter((m) => !isFinal(m) && !isElim(m));

function show(view: 'loading' | 'signin' | 'denied' | 'main') {
  document.querySelectorAll<HTMLElement>('[data-view]').forEach((el) => (el.hidden = el.dataset.view !== view));
}
function say(msg: string | null) {
  $('#alert').hidden = !msg;
  $('#alert').textContent = msg ?? '';
  if (msg) $('#alert').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

async function start() {
  const { data: { session } } = await sb.auth.getSession();
  $('[data-signout]').hidden = !session;
  if (!session) return show('signin');
  const { data: me } = await sb.from('profiles').select('email, role').eq('id', session.user.id).single();
  if (me?.role !== 'admin') {
    $('[data-email]').textContent = me?.email ?? session.user.email ?? '';
    return show('denied');
  }
  await load();
  show('main');
}

async function load() {
  say(null);
  const tr = await sb.from('tournaments').select('*').neq('status', 'draft').order('starts_on', { ascending: false }).limit(1).maybeSingle();
  if (tr.error) return say(`Could not load data: ${tr.error.message}`);
  season = tr.data;
  const sid = season?.id ?? -1;
  const [p, pay, t, sq, m, st, bs, bw] = await Promise.all([
    sb.from('profiles').select('*').order('created_at'),
    sb.from('payments').select('*').order('id', { ascending: false }),
    sb.from('teams').select('*').eq('tournament_id', sid).order('created_at'),
    sb.from('team_players').select('*').eq('tournament_id', sid),
    sb.from('matches').select('*').eq('tournament_id', sid).order('starts_at', { nullsFirst: false }).order('id'),
    sb.from('standings').select('*').eq('tournament_id', sid),
    sb.from('batting_stats').select('*').eq('tournament_id', sid),
    sb.from('bowling_stats').select('*').eq('tournament_id', sid),
  ]);
  const ex = await sb.from('expenses').select('*').order('spent_on').order('id');
  expensesReady = !ex.error; expenses = ex.data ?? [];
  const err = [p, pay, t, sq, m, st, bs, bw].find((x) => x.error)?.error;
  if (err) return say(`Could not load data: ${err.message}. If it mentions a missing column, run docs/migrations/006-scoring.sql.`);
  profiles = p.data!.filter((x) => !x.email.startsWith('kysdemo.')); // demo Season 1 players (docs/migrations/009)
  payments = pay.data!; teams = t.data!; squads = sq.data!; matches = m.data!;
  standings = rankTable(st.data!, m.data!);
  batStats = bs.data!; bowlStats = bw.data!;
  render();
  fillSettings();
  if (!historyShown) {
    historyShown = true;
    loadHistory(sb).then((html) => ($('#history').innerHTML = html), (e) => ($('#history').innerHTML = `<p class="hs-empty">${esc(e.message ?? e)}</p>`));
  }
}
let historyShown = false;

/** "84/3 (5.2)" once that side has batted, else empty. */
const scoreOf = (m: Row, side: 'a' | 'b') =>
  m[`balls_${side}`] || m[`runs_${side}`] || m[`wkts_${side}`]
    ? `${m[`runs_${side}`]}/${m[`wkts_${side}`]} <small>(${overs(m[`balls_${side}`])})</small>` : '';
const chip = (status: string) => {
  const tone = status === 'completed' ? 'ok' : status === 'live' ? 'bad' : status === 'abandoned' ? '' : 'wait';
  return `<span class="st st-${tone}">${status === 'live' ? '● LIVE' : esc(status)}</span>`;
};

function render() {
  const toVerify = payments.filter((x) => x.status === 'pending' && x.utr).reverse(); // oldest first
  const verified = payments.filter((x) => x.status === 'verified');
  const sum = verified.reduce((s, x) => s + Number(x.amount), 0);
  $('#stats').innerHTML = [
    ['To verify', toVerify.length],
    ['Registered', profiles.filter((x) => x.reg_paid).length],
    ['Signed up', profiles.length],
    ['Teams approved', teams.filter((t) => t.status === 'approved').length],
    ['Matches played', matches.filter((m) => m.status === 'completed').length + ' / ' + matches.length],
    ['Collected', `₹${sum.toLocaleString('en-IN')}`],
  ].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  const count = (k: string, n: number) => (document.querySelector(`[data-count="${k}"]`)!.textContent = String(n));
  count('pay', toVerify.length); count('players', profiles.length); count('teams', live().length); count('matches', matches.length);

  renderOverview(toVerify.length);
  renderPay(toVerify);
  renderLedger();
  renderPlayers();
  renderTeams();
  renderMatches();
  renderStats();
}

// ── Overview: flow chart, match flow, points table, next matches ──
function mbox(m: Row) {
  const side = (s: 'a' | 'b') => `<span class="tm${m.winner === m[`team_${s}`] ? ' win' : ''}"><span>${esc(teamName(m[`team_${s}`]))}</span><span class="num">${scoreOf(m, s)}</span></span>`;
  const foot = m.status === 'completed' ? esc(m.result) : m.status === 'live' ? '● Live now' : m.status === 'abandoned' ? 'Abandoned' : m.starts_at ? when(m.starts_at) : 'Time not set';
  return `<a class="mbox${m.status === 'live' ? ' live' : ''}" href="/live/?m=${m.id}">${side('a')}${side('b')}<span class="muted">${foot}</span></a>`;
}
function standingsTable(rows: Row[]) {
  if (!rows.length) return '<p class="empty">No approved teams yet.</p>';
  return `<table><thead><tr><th>#</th><th>Team</th><th class="r">P</th><th class="r">W</th><th class="r">L</th><th class="r">T/NR</th><th class="r">Pts</th><th class="r">NRR</th></tr></thead><tbody>${rows
    .map((r, i) => `<tr><td>${i + 1}${r.level ? "=" : ""}</td><td><b>${esc(r.name)}</b></td><td class="r num">${r.played}</td><td class="r num">${r.won}</td><td class="r num">${r.lost}</td><td class="r num">${Number(r.tied) + Number(r.no_result)}</td><td class="r num"><b>${r.pts}</b></td><td class="r num">${nrrText(r)}</td></tr>`)
    .join('')}</tbody></table>`;
}
function renderOverview(toVerify: number) {
  const league = groupGames();
  const elim = matches.find(isElim);
  const final = matches.find(isFinal);
  const approved = teams.filter((t) => t.status === 'approved');
  const done = final && (final.status === 'completed' || final.status === 'abandoned');
  const champion = done ? (goesThrough(final) ? teamName(goesThrough(final)) : 'Coin toss') : null;
  if (season) {
    const stages = flowStages({
      now: Date.now(), regCloses: season.reg_closes_at, payCloses: season.pay_closes_at, selectionAt: season.selection_at, venue: season.selection_venue,
      registered: profiles.filter((p) => p.reg_paid).length, toVerify, teams: live().length, placed: squads.length,
      squadsReady: approved.length >= 2 && approved.every((t) => squads.filter((s) => s.team_id === t.id).length >= season!.min_squad),
      league: { total: league.length, done: league.filter((m) => m.status === 'completed' || m.status === 'abandoned').length },
      final: { exists: !!final, done: final?.status === 'completed', result: final?.result ?? null }, champion,
    });
    $('#flow').innerHTML = stages.map((s) => `<li class="${s.state}"${s.state === 'now' ? ' aria-current="step"' : ''}><b>${s.title}</b><span class="muted">${esc(s.detail)}</span></li>`).join('');
  }
  $('#bracket').innerHTML = `
    <div class="col"><h3>Group stage</h3>${league.length ? league.map(mbox).join('') : '<p class="empty">Create the fixtures in the Matches tab.</p>'}</div>
    <div class="arrow" aria-hidden="true">→</div>
    <div class="col"><h3>Eliminator</h3>${elim ? mbox(elim) : '<p class="empty">2nd v 3rd</p>'}</div>
    <div class="arrow" aria-hidden="true">→</div>
    <div class="col"><h3>Final</h3>${final ? mbox(final) : '<p class="empty">1st v Eliminator winner</p>'}</div>
    <div class="arrow" aria-hidden="true">→</div>
    <div class="champ"><small>Champion</small><b>${esc(champion ?? '?')}</b></div>`;
  $('#ov-standings').innerHTML = standingsTable(standings);
  const next = [...matches.filter((m) => m.status === 'live'), ...matches.filter((m) => m.status === 'scheduled')].slice(0, 3);
  $('#ov-next').innerHTML = next.length
    ? `<div class="match-list">${next.map((m) => `${mbox(m)}<p class="muted small">Scorer: ${esc(nm(m.scorer_id))}${m.scorer_id ? '' : ' — <b>pick one in Matches</b>'}</p>`).join('')}</div>`
    : '<p class="empty">No upcoming matches.</p>';
}

// ── Payments to verify ──
function renderPay(toVerify: Row[]) {
  $('#pay-list').innerHTML = toVerify.length
    ? toVerify.map((x) => {
        const p = byId(x.payer_id);
        const team = teams.find((t) => t.id === x.team_id);
        const what = x.purpose === 'team_entry' ? `Captain · team <b>${esc(team?.name ?? '?')}</b>` : 'Player registration';
        return `<article class="pay">
          <img src="${esc(p.photo_url)}" alt="" loading="lazy" />
          <div>
            <h3>${esc(p.full_name)} · <span class="muted">Flat ${esc(p.flat_no)}</span></h3>
            <p class="meta">${what} · <b>₹${Number(x.amount)}</b> · ref ${payRef(x.id, x.purpose)}<br />
              UTR <span class="utr">${esc(x.utr)}</span> · <a href="tel:${esc(p.phone)}">${esc(p.phone)}</a> · ${esc(p.email)} · ${when(x.created_at)}</p>
          </div>
          <div class="acts">
            <button type="button" class="btn btn-primary btn-sm" data-approve="${x.id}">Approve</button>
            <button type="button" class="btn btn-sm btn-reject" data-reject="${x.id}">Reject</button>
          </div>
        </article>`;
      }).join('')
    : '<p class="empty">Nothing to verify right now.</p>';
}

// ── Ledger: every rupee in (approved UPI + cash) and out (spending), with a running balance ──
const rs = (n: number) => `₹${n.toLocaleString('en-IN')}`;
const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
let ledgerRows: unknown[][] = [];
function renderLedger() {
  const paid = payments.filter((x) => x.status === 'verified');
  const sum = (xs: Row[]) => xs.reduce((s, x) => s + Number(x.amount), 0);
  const upi = sum(paid.filter((x) => x.method !== 'cash')), cash = sum(paid.filter((x) => x.method === 'cash')), spent = sum(expenses);
  const checking = payments.filter((x) => x.status === 'pending' && x.utr), promised = payments.filter((x) => x.status === 'pending' && !x.utr);
  $('#l-sum').innerHTML = [
    ['Received', rs(upi + cash)], ['By UPI', rs(upi)], ['In cash', rs(cash)], ['Spent', rs(spent)], ['Balance in hand', rs(upi + cash - spent)],
    [`Waiting to check (${checking.length})`, rs(sum(checking))], [`Promised, not paid (${promised.length})`, rs(sum(promised))],
  ].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  $('#l-missing').hidden = expensesReady;

  // people who can still pay: all details filled in (the database refuses others), not registered yet
  const owe = profiles.filter((p) => profileComplete(p) && !p.reg_paid).sort((a, b) => a.full_name.localeCompare(b.full_name));
  $('#cash-who').innerHTML = `<option value="">— pick —</option>${owe.map((p) => { const t = captainOf(p.id);
    return `<option value="${p.id}">${esc(p.full_name)} · Flat ${esc(p.flat_no ?? '—')} · ${t ? `Captain, ${esc(t.name)} (₹${Number(season?.entry_fee ?? 0)})` : 'Player fee'}</option>`; }).join('')}`;

  const items = [
    ...paid.map((x) => ({ at: x.verified_at ?? x.created_at, inn: Number(x.amount), out: 0,
      who: `${nm(x.payer_id)} · Flat ${byId(x.payer_id).flat_no ?? '—'}`,
      what: x.purpose === 'team_entry' ? `Team entry · ${teamName(x.team_id)}` : 'Player fee',
      how: x.method === 'cash' ? 'Cash' : `UPI ${x.utr ?? ''}`, ref: payRef(x.id, x.purpose), by: nm(x.verified_by), id: null })),
    ...expenses.map((e) => ({ at: e.spent_on, inn: 0, out: Number(e.amount), who: e.paid_to ?? '', what: e.item, how: 'Spent', ref: '', by: nm(e.created_by), id: e.id })),
  ].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  let bal = 0;
  const withBal = items.map((r) => ({ ...r, bal: (bal += r.inn - r.out) }));
  $('#l-table').innerHTML = withBal.length
    ? `<thead><tr><th>Date</th><th>From / to</th><th>What</th><th>How</th><th>Ref</th><th class="r">In</th><th class="r">Out</th><th class="r">Balance</th><th>Entered by</th><th></th></tr></thead><tbody>${withBal.slice().reverse().map((r) =>
        `<tr><td>${day(r.at)}</td><td>${esc(r.who)}</td><td>${esc(r.what)}</td><td>${esc(r.how)}</td><td class="muted">${esc(r.ref)}</td>
        <td class="r num in">${r.inn ? rs(r.inn) : ''}</td><td class="r num out">${r.out ? rs(r.out) : ''}</td><td class="r num"><b>${rs(r.bal)}</b></td><td class="muted">${esc(r.by)}</td>
        <td>${r.id ? `<button type="button" class="link" data-delexp="${r.id}" aria-label="Delete ${esc(r.what)}">Delete</button>` : ''}</td></tr>`).join('')}</tbody>`
    : '<tbody><tr><td class="muted">No money in or out yet.</td></tr></tbody>';
  ledgerRows = [['Date', 'From / to', 'What', 'How', 'Ref', 'In', 'Out', 'Balance', 'Entered by'],
    ...withBal.map((r) => [day(r.at), r.who, r.what, r.how, r.ref, r.inn || '', r.out || '', r.bal, r.by])];
}
$<HTMLInputElement>('#exp-date').value = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
$('#cash-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const sel = $<HTMLSelectElement>('#cash-who');
  if (!sel.value) return say('Pick who paid.');
  if (!confirm(`Record cash from ${sel.selectedOptions[0].text}? They will be registered at once.`)) return;
  const { error } = await sb.rpc('record_cash', { p_payer: sel.value });
  if (error) return say(error.message);
  await load(); say(null);
});
$('#exp-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const item = $<HTMLInputElement>('#exp-item').value.trim(), amount = Number($<HTMLInputElement>('#exp-amount').value);
  if (item.length < 2 || !(amount > 0)) return say('Fill in what it was for and the amount.');
  const { error } = await sb.from('expenses').insert({ tournament_id: season?.id ?? null, item, amount, spent_on: $<HTMLInputElement>('#exp-date').value, paid_to: $<HTMLInputElement>('#exp-to').value.trim() || null });
  if (error) return say(error.message);
  (e.target as HTMLFormElement).reset();
  $<HTMLInputElement>('#exp-date').value = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  await load();
});
$('#l-table').addEventListener('click', async (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-delexp]');
  if (!b || !confirm('Delete this spending entry?')) return;
  const { error } = await sb.from('expenses').delete().eq('id', Number(b.dataset.delexp));
  if (error) return say(error.message);
  await load();
});
$('#l-csv').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([toCsv(ledgerRows as string[][])], { type: 'text/csv' }));
  a.download = `ledger-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
});

// ── Players: search, filter, group, team ──
let csvRows: unknown[][] = [];
const captainOf = (id: string) => teams.find((t) => t.captain_id === id && t.status !== 'rejected');
const squadOf = (id: string) => squads.find((s) => s.player_id === id)?.team_id ?? null;
function renderPlayers() {
  const q = $<HTMLInputElement>('#p-search').value.trim().toLowerCase();
  const f = $<HTMLSelectElement>('#p-filter').value;
  const rows = profiles.map((p) => {
    const t = captainOf(p.id);
    return { p, joined: t ? `Captain · ${t.name}` : 'Player', st: playerStatus(p, payments.filter((x) => x.payer_id === p.id)) };
  });
  const shown = rows.filter(({ p, st }) =>
    (!q || [p.full_name, p.flat_no, p.phone, p.email].some((v) => String(v ?? '').toLowerCase().includes(q))) &&
    (!f || (f === 'nosquad' ? p.reg_paid && !squadOf(p.id) : st.label === f)));
  const teamOpts = (sel: number | null) => `<option value="">—</option>${live().map((t) => `<option value="${t.id}"${t.id === sel ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}`;
  const gradeOpts = (g: string | null) => ['', 'A', 'B', 'C'].map((x) => `<option value="${x}"${(g ?? '') === x ? ' selected' : ''}>${x || '—'}</option>`).join('');
  $('#players').innerHTML = shown.length
    ? shown.map(({ p, joined, st }) => `<tr>
      <td><span class="who">${p.photo_url ? `<img src="${esc(p.photo_url)}" alt="" loading="lazy" />` : ''}<span>${esc(p.full_name || '—')}<br /><span class="muted small">${isOffline(p) ? 'No Gmail · added by admin' : esc(p.email)}</span></span></span></td>
      <td>${esc(p.flat_no ?? '—')}</td><td>${p.phone ? `<a href="tel:${esc(p.phone)}">${esc(p.phone)}</a>` : '—'}</td><td>${esc(p.tshirt_size ?? '—')}</td>
      <td><select data-grade="${p.id}" aria-label="Group for ${esc(p.full_name)}">${gradeOpts(p.grade)}</select></td>
      <td>${p.reg_paid ? `<select data-team="${p.id}" aria-label="Team for ${esc(p.full_name)}">${teamOpts(squadOf(p.id))}</select>` : '<span class="muted">not paid</span>'}</td>
      <td>${esc(joined)}</td><td><span class="st st-${st.tone}">${st.label}</span></td></tr>`).join('')
    : '<tr><td colspan="8" class="muted">No one matches.</td></tr>';
  const sizes = new Map<string, number>();
  profiles.filter((p) => p.reg_paid).forEach((p) => sizes.set(p.tshirt_size, (sizes.get(p.tshirt_size) ?? 0) + 1));
  $('#sizes').textContent = sizes.size
    ? `T-shirts for registered players: ${['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'].filter((s) => sizes.has(s)).map((s) => `${s} × ${sizes.get(s)}`).join(' · ')}`
    : 'No registered players yet.';
  csvRows = [['Name', 'Email', 'Mobile', 'Flat', 'T-shirt', 'Group', 'Team', 'Joined as', 'Status'],
    ...rows.map(({ p, joined, st }) => [p.full_name, isOffline(p) ? 'No Gmail' : p.email, p.phone, p.flat_no, p.tshirt_size, p.grade, teamName(squadOf(p.id)), joined, st.label])];
}
$('#p-search').addEventListener('input', renderPlayers);
$('#off-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const v = (id: string) => $<HTMLInputElement>(id).value.trim();
  const phone = normalizePhone(v('#off-phone'));
  if (v('#off-name').length < 2 || !v('#off-size')) return say('Fill in the name and T-shirt size.');
  if (!phone) return say('Enter a 10-digit Indian mobile number.');
  if (!$<HTMLInputElement>('#off-terms').checked) return say('The player must agree to the terms first.');
  const { data: id, error } = await sb.rpc('add_offline_player', { p_name: v('#off-name'), p_phone: phone, p_flat: v('#off-flat'), p_tshirt: v('#off-size'), p_terms_ok: true });
  if (error) return say(error.message.includes('function') ? `${error.message}. Run docs/migrations/015-offline-players.sql in Supabase.` : error.message);
  if ($<HTMLInputElement>('#off-cash').checked) {
    const c = await sb.rpc('record_cash', { p_payer: id });
    if (c.error) { await load(); return say(`Player added, but the cash wasn't recorded: ${c.error.message}`); }
  }
  (e.target as HTMLFormElement).reset();
  await load();
  say(null);
});
$('#p-filter').addEventListener('change', renderPlayers);
$('#players').addEventListener('change', async (e) => {
  const el = e.target as HTMLSelectElement;
  if (el.dataset.grade) {
    const { error } = await sb.rpc('set_grade', { p_player: el.dataset.grade, p_grade: el.value || null });
    await load();
    return say(error?.message ?? null);
  } else if (el.dataset.team) {
    const err = await setTeam(el.dataset.team, el.value ? Number(el.value) : null);
    await load();
    return say(err);
  }
  await load();
});
/** Move a player to a team (null = no team). Returns an error message, or null when it worked. */
async function setTeam(player: string, team: number | null): Promise<string | null> {
  if (!season) return 'No tournament.';
  const old = squadOf(player);
  if (team && squads.filter((s) => s.team_id === team).length >= season.max_squad) return `${teamName(team)} already has ${season.max_squad} players.`;
  const del = await sb.from('team_players').delete().eq('tournament_id', season.id).eq('player_id', player);
  if (del.error) return del.error.message;
  if (team) {
    const ins = await sb.from('team_players').insert({ team_id: team, tournament_id: season.id, player_id: player });
    if (ins.error) {
      if (old) await sb.from('team_players').insert({ team_id: old, tournament_id: season.id, player_id: player }); // put them back
      return ins.error.message;
    }
  }
  return null;
}

// ── Teams & captains ──
function renderTeams() {
  const all = live();
  $('#teams').innerHTML = all.length
    ? all.map((t) => {
        const c = byId(t.captain_id);
        const pay = payments.find((x) => x.purpose === 'team_entry' && x.team_id === t.id);
        const members = squads.filter((s) => s.team_id === t.id).map((s) => byId(s.player_id))
          .sort((a, b) => (a.grade ?? 'Z').localeCompare(b.grade ?? 'Z') || String(a.full_name).localeCompare(b.full_name));
        const capIn = squads.some((s) => s.team_id === t.id && s.player_id === t.captain_id);
        const mix = ['A', 'B', 'C'].map((g) => `${g} ${members.filter((m) => m.grade === g).length}`).join(' · ');
        const tone = t.status === 'approved' ? 'ok' : 'wait';
        const short = season && members.length < season.min_squad;
        return `<article class="tcard">
          <header><h3>${esc(t.name)}</h3><span class="st st-${tone}">${esc(t.status)}</span></header>
          <div class="cap">${c.photo_url ? `<img src="${esc(c.photo_url)}" alt="" loading="lazy" />` : ''}
            <span><b>${esc(c.full_name)}</b> · captain<br /><span class="muted">Flat ${esc(c.flat_no ?? '—')} · ${c.phone ? `<a href="tel:${esc(c.phone)}">${esc(c.phone)}</a>` : '—'}<br />
            Entry fee: ${pay ? esc(pay.status) + (pay.utr ? '' : ' (no UTR yet)') : 'not started'}</span></span></div>
          <p class="muted small"><b>${members.length}</b>${season ? ` / ${season.max_squad}` : ''} players · ${mix}</p>
          ${short ? `<p class="warn-text">Needs at least ${season!.min_squad} players.</p>` : ''}
          ${!capIn && t.status === 'approved' ? `<button type="button" class="btn btn-ghost btn-sm" data-addcap="${t.id}" data-cap="${t.captain_id}">Add captain to the squad</button>` : ''}
          ${t.status !== 'approved' && !payments.some((x) => x.team_id === t.id && (x.status === 'verified' || (x.status === 'pending' && x.utr))) ? `<button type="button" class="btn btn-ghost btn-sm" data-rmteam="${t.id}">Remove team</button>` : ''}
          <ul>${members.map((m) => `<li><span class="g g-${esc(m.grade ?? '')}">${esc(m.grade ?? '?')}</span>${esc(m.full_name)}${m.id === t.captain_id ? ' <span class="muted small">(c)</span>' : ''}</li>`).join('') || '<li class="muted">No players yet — the lucky draw fills squads.</li>'}</ul>
        </article>`;
      }).join('')
    : '<p class="empty">No teams yet.</p>';
}
$('#teams').addEventListener('click', async (e) => {
  const rm = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-rmteam]');
  if (rm) {
    const t = teams.find((x) => x.id === Number(rm.dataset.rmteam))!;
    if (!confirm(`Remove the team "${t.name}" (captain ${byId(t.captain_id).full_name})?\n\nThe team and its unpaid entry-fee request are deleted. This cannot be undone. The captain keeps their account and can register again as a player.`)) return;
    rm.disabled = true;
    const { error } = await sb.rpc('remove_team', { p_team: t.id });
    if (error) { rm.disabled = false; return say(error.message); }
    return load();
  }
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-addcap]');
  if (!b) return;
  b.disabled = true;
  const err = await setTeam(b.dataset.cap!, Number(b.dataset.addcap));
  await load();
  say(err);
});

// ── Matches: fixtures, scorer, time, abandon ──
function renderMatches() {
  const people = profiles.filter((p) => p.full_name).sort((a, b) => a.full_name.localeCompare(b.full_name));
  const scorerOpts = (sel: string | null) => `<option value="">— nobody yet —</option>${people.map((p) => `<option value="${p.id}"${p.id === sel ? ' selected' : ''}>${esc(p.full_name)}${p.flat_no ? ` (${esc(p.flat_no)})` : ''}</option>`).join('')}`;
  $('#matches').innerHTML = matches.length
    ? matches.map((m, i) => `<article class="mcard">
        <div class="top-row"><span>Match ${i + 1} · <b>${esc(m.round ?? '')}</b> · ${m.overs} overs${m.venue ? ` · ${esc(m.venue)}` : ''}</span>${chip(m.status)}</div>
        <div class="teams">
          <div><b>${esc(teamName(m.team_a))}</b><span class="score">${scoreOf(m, 'a')}</span></div>
          <span class="vs">VS</span>
          <div><b>${esc(teamName(m.team_b))}</b><span class="score">${scoreOf(m, 'b')}</span></div>
        </div>
        ${m.result ? `<p class="result">${esc(m.result)}</p>` : ''}
        <div class="ctrls">
          <label>Scorer <select data-scorer="${m.id}">${scorerOpts(m.scorer_id)}</select></label>
          ${m.status === 'scheduled' ? `<label>Starts <input type="datetime-local" data-time="${m.id}" value="${toIstInput(m.starts_at)}" /></label>` : ''}
          <a class="btn btn-ghost btn-sm" href="/score/?m=${m.id}">Score</a>
          <a class="btn btn-ghost btn-sm" href="/live/?m=${m.id}">Live page</a>
          ${m.status === 'scheduled' || m.status === 'live' ? `<button type="button" class="btn btn-sm btn-danger" data-abandon="${m.id}">Abandon</button>` : ''}
          ${m.status === 'scheduled' ? `<button type="button" class="btn btn-sm btn-danger" data-delete="${m.id}">Delete</button>` : ''}
        </div>
      </article>`).join('')
    : '<p class="empty">No matches yet. Approve the teams, then press "Create fixtures".</p>';
  const league = groupGames(), groupDone = !!league.length && league.every(finished);
  $<HTMLButtonElement>('#m-league').hidden = league.length > 0;
  $<HTMLButtonElement>('#m-elim').hidden = !groupDone || matches.some(isElim) || matches.some(isFinal) || live().length < 3;
  $<HTMLButtonElement>('#m-final').hidden = !groupDone || matches.some(isFinal) || (live().length >= 3 && !matches.some(isElim));
  const opts = live().map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('');
  $('#m-a').innerHTML = opts; $('#m-b').innerHTML = opts;
  if (live()[1]) $<HTMLSelectElement>('#m-b').value = String(live()[1].id);
  if (season && !$<HTMLInputElement>('#m-overs').value) {
    $<HTMLInputElement>('#m-overs').value = season.overs;
    $<HTMLInputElement>('#m-venue').value = season.venue ?? '';
  }
}
// Match day: first ball 9 AM India time; slots from dayPlan() (group games, Eliminator 2nd v 3rd, Final).
const at = (min: number) => new Date((season ? Date.parse(`${String(season.starts_on).slice(0, 10)}T09:00:00+05:30`) : Date.now()) + min * 60_000).toISOString();
const finished = (m: Row) => m.status === 'completed' || m.status === 'abandoned';
// a level knockout (same runs and wickets) is settled by a coin toss the admin enters here
const tossed = (m: Row) => goesThrough(m) ?? (confirm(`${m.round} was abandoned with both sides level. Coin toss: did ${teamName(m.team_a)} win it?\n\nOK = ${teamName(m.team_a)}, Cancel = ${teamName(m.team_b)}`) ? m.team_a : m.team_b);
async function addMatches(rows: Row[]) {
  const { error } = await sb.from('matches').insert(rows.map((r) => ({ tournament_id: season!.id, overs: season!.overs, venue: season!.venue, ...r })));
  if (error) return say(error.message);
  await load();
}
$('#m-league').addEventListener('click', async () => {
  if (!season) return;
  const approved = teams.filter((t) => t.status === 'approved');
  if (approved.length < 2) return say('Approve at least 2 teams first (Teams & captains tab).');
  const pairs = roundRobin(approved.map((t) => t.id));
  const plan = dayPlan(pairs.length);
  if (!confirm(`Create ${pairs.length} group matches (every team plays every other team once), from ${istWhen(at(0))}, 65 minutes apart?`)) return;
  await addMatches(pairs.map(([a, b], i) => ({ round: 'Group', team_a: a, team_b: b, starts_at: at(plan.group[i]) })));
});
// Teams level on points, NRR and head-to-head (rankTable marks them): the admin records the coin toss before the order is used.
function tossLevel(places: number) {
  const t = [...standings];
  for (let i = 0; i < Math.min(places, t.length) - 1; i++) {
    const a = t[i], b = t[i + 1];
    if (a.level && b.level && Number(a.pts) === Number(b.pts) && Math.abs(exactNrr(a) - exactNrr(b)) < 1e-9 &&
        !confirm(`${a.name} and ${b.name} are level on points, net run rate and head-to-head. Toss a coin in front of both captains.\n\nOK = ${a.name} won the toss (ranks ${i + 1})\nCancel = ${b.name} won the toss`)) [t[i], t[i + 1]] = [b, a];
  }
  return t;
}
$('#m-elim').addEventListener('click', async () => {
  if (!season) return;
  const group = groupGames();
  if (!group.every(finished)) return say('Finish (or abandon) all group matches first.');
  const order = tossLevel(4);
  const [, b, c] = order;
  if (!c) return say('The Eliminator needs at least 3 teams in the points table.');
  if (!confirm(`Create the Eliminator: ${b.name} (2nd) vs ${c.name} (3rd)? The winner plays ${order[0].name} in the final.`)) return;
  await addMatches([{ round: 'Eliminator', team_a: b.team_id, team_b: c.team_id, starts_at: at(dayPlan(group.length).eliminator) }]);
});
$('#m-final').addEventListener('click', async () => {
  if (!season) return;
  const group = groupGames(), elim = matches.find(isElim);
  if (!group.every(finished)) return say('Finish (or abandon) all group matches first.');
  if (elim && !finished(elim)) return say('Finish the Eliminator first.');
  if (!standings[1]) return say('Need at least 2 teams in the points table.');
  const order = tossLevel(elim ? 1 : 2);
  // with an Eliminator, 1st is the team that did not play it (the toss, if any, was done when it was created)
  const a = elim ? standings.find((r) => r.team_id !== elim.team_a && r.team_id !== elim.team_b)!.team_id : order[0].team_id;
  const b = elim ? tossed(elim) : order[1].team_id;
  if (!confirm(`Create the final: ${teamName(a)} vs ${teamName(b)}?`)) return;
  await addMatches([{ round: 'Final', team_a: a, team_b: b, starts_at: at(dayPlan(group.length).final) }]);
});
$('#matches').addEventListener('change', async (e) => {
  const el = e.target as HTMLInputElement;
  const id = Number(el.dataset.scorer ?? el.dataset.time);
  if (!id) return;
  const patch = el.dataset.scorer ? { scorer_id: el.value || null } : { starts_at: fromIstInput(el.value) };
  const { error } = await sb.from('matches').update(patch).eq('id', id);
  if (error) say(error.message); else await load();
});
$('#matches').addEventListener('click', async (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-abandon], [data-delete]');
  if (!b) return;
  const m = matches.find((x) => x.id === Number(b.dataset.abandon ?? b.dataset.delete))!;
  const label = `${teamName(m.team_a)} vs ${teamName(m.team_b)}`;
  if (b.dataset.abandon) {
    if (!confirm(`Abandon ${label}? Both teams get 1 point (no result).`)) return;
    const { error } = await sb.from('matches').update({ status: 'abandoned', result: 'No result' }).eq('id', m.id);
    if (error) return say(error.message);
  } else {
    if (!confirm(`Delete ${label}? This can't be undone.`)) return;
    const { error } = await sb.from('matches').delete().eq('id', m.id);
    if (error) return say(error.message);
  }
  await load();
});
$<HTMLFormElement>('#m-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!season) return;
  const a = Number($<HTMLSelectElement>('#m-a').value), b = Number($<HTMLSelectElement>('#m-b').value);
  if (!a || !b || a === b) return say('Pick two different teams.');
  const { error } = await sb.from('matches').insert({
    tournament_id: season.id, team_a: a, team_b: b, round: $<HTMLInputElement>('#m-round').value.trim() || 'League',
    starts_at: fromIstInput($<HTMLInputElement>('#m-at').value), venue: $<HTMLInputElement>('#m-venue').value.trim() || null,
    overs: Number($<HTMLInputElement>('#m-overs').value) || season.overs,
  });
  if (error) return say(error.message);
  await load();
});

// ── Stats ──
function renderStats() {
  const played = matches.filter((m) => m.status === 'completed' || m.status === 'live');
  const sumOf = (rows: Row[], k: string) => rows.reduce((s, r) => s + Number(r[k] ?? 0), 0);
  const totals = played.flatMap((m) => [m.runs_a, m.runs_b]);
  $('#st-tiles').innerHTML = [
    ['Matches', `${matches.filter((m) => m.status === 'completed').length} / ${matches.length}`],
    ['Runs', sumOf(played, 'runs_a') + sumOf(played, 'runs_b')],
    ['Wickets', sumOf(played, 'wkts_a') + sumOf(played, 'wkts_b')],
    ['Fours', sumOf(batStats, 'fours')],
    ['Sixes', sumOf(batStats, 'sixes')],
    ['Highest total', totals.length ? Math.max(...totals) : '–'],
  ].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  $('#st-standings').innerHTML = standingsTable(standings);
  const bat = [...batStats].sort((a, b) => b.runs - a.runs || Number(b.strike_rate) - Number(a.strike_rate)).slice(0, 10);
  $('#st-bat').innerHTML = bat.length
    ? `<table><thead><tr><th>Batter</th><th class="r">Inn</th><th class="r">Runs</th><th class="r">HS</th><th class="r">SR</th><th class="r">Avg</th><th class="r">4s</th><th class="r">6s</th></tr></thead><tbody>${bat
        .map((r) => `<tr><td>${esc(nm(r.player_id))}</td><td class="r num">${r.innings}</td><td class="r num"><b>${r.runs}</b></td><td class="r num">${r.highest}</td><td class="r num">${r.strike_rate ?? '–'}</td><td class="r num">${r.average ?? '–'}</td><td class="r num">${r.fours}</td><td class="r num">${r.sixes}</td></tr>`).join('')}</tbody></table>`
    : '<p class="empty">No batting yet.</p>';
  const bowl = [...bowlStats].filter((r) => r.wickets > 0 || r.runs > 0).sort((a, b) => b.wickets - a.wickets || Number(a.economy) - Number(b.economy)).slice(0, 10);
  $('#st-bowl').innerHTML = bowl.length
    ? `<table><thead><tr><th>Bowler</th><th class="r">Overs</th><th class="r">Runs</th><th class="r">Wkts</th><th class="r">Econ</th></tr></thead><tbody>${bowl
        .map((r) => `<tr><td>${esc(nm(r.player_id))}</td><td class="r num">${r.overs}</td><td class="r num">${r.runs}</td><td class="r num"><b>${r.wickets}</b></td><td class="r num">${r.economy ?? '–'}</td></tr>`).join('')}</tbody></table>`
    : '<p class="empty">No bowling yet.</p>';
  const done = matches.filter((m) => m.status === 'completed' || m.status === 'abandoned');
  $('#st-results').innerHTML = done.length ? done.map(mbox).join('') : '<p class="empty">No results yet.</p>';
}

// ── Approve / reject payments ──
$('#pay-list').addEventListener('click', async (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-approve], [data-reject]');
  if (!btn) return;
  const id = Number(btn.dataset.approve ?? btn.dataset.reject);
  const x = payments.find((p) => p.id === id)!;
  const who = `${byId(x.payer_id).full_name} — ₹${Number(x.amount)}, UTR ${x.utr}`;
  let ok = true, note: string | null = null;
  if (btn.dataset.approve) {
    if (!confirm(`Approve payment from ${who}?\n\nOnly approve if you can see this UTR in the club's UPI account and the flat number is a society flat.`)) return;
  } else {
    note = prompt(`Reject payment from ${who}?\n\nReason (the person will see this):`, 'UTR not found in our account');
    if (note === null) return;
    ok = false;
  }
  btn.disabled = true;
  const { error } = await sb.rpc('verify_payment', { p_id: id, p_ok: ok, p_note: note || null });
  if (error) { btn.disabled = false; return say(error.message); }
  // tell the payer on their phone (only if they turned notifications on; never blocks approving)
  notify([x.payer_id], ok ? 'Payment approved ✓' : 'Payment not accepted',
    ok ? `Your ₹${Number(x.amount)} payment is approved. Your place is confirmed.` : `Reason: ${note || 'see the app'}. Please check and pay again.`,
    ok ? '/me/' : '/register/?pay=1').catch(() => {});
  await load();
});

// ── Tabs (arrow keys move between them; the open tab is kept in the URL hash) ──
const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role=tab]')];
function selectTab(tab: HTMLButtonElement) {
  tabs.forEach((t) => {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    document.getElementById(t.getAttribute('aria-controls')!)!.hidden = !on;
  });
  $('#page-title').textContent = tab.querySelector('span')!.textContent;
  history.replaceState(null, '', `#${tab.id.slice(4)}`);
}
tabs.forEach((t, i) => {
  t.addEventListener('click', () => selectTab(t));
  t.addEventListener('keydown', (e) => {
    const d = ['ArrowRight', 'ArrowDown'].includes(e.key) ? 1 : ['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : 0;
    if (d) e.preventDefault();
    if (!d) return;
    const next = tabs[(i + d + tabs.length) % tabs.length];
    selectTab(next);
    next.focus();
  });
});
const openFromHash = () => { const t = tabs.find((x) => x.id === `tab-${location.hash.slice(1)}`); if (t) selectTab(t); };
openFromHash();
addEventListener('hashchange', openFromHash);

$('#csv').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([toCsv(csvRows as string[][])], { type: 'text/csv' }));
  a.download = `kys-players-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
});
$('#refresh').addEventListener('click', load);

// ── Settings: match format, team limit, deadlines, selection day (all in India time) ──
const input = (k: string) => $<HTMLInputElement>(`#s-${k}`);
function fillSettings() {
  if (!season) return;
  ['max_teams', 'overs', 'players_per_side'].forEach((k) => (input(k).value = season![k]));
  input('bowler_overs').value = season.bowler_overs ?? '';
  ['reg_closes_at', 'pay_closes_at', 'selection_at'].forEach((k) => (input(k).value = toIstInput(season![k])));
  input('selection_venue').value = season.selection_venue ?? '';
  input('starts_on').value = String(season.starts_on).slice(0, 10);
  sb.from('club_settings').select('upi_vpa').single().then(({ data }) => (input('upi_vpa').value = data?.upi_vpa === 'change-me@upi' ? '' : data?.upi_vpa ?? ''));
}
$<HTMLFormElement>('#settings').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!season) return say('No tournament found. Run docs/migrations/003-captain-signup.sql first.');
  const max = Number(input('max_teams').value);
  const approvedOrPending = live().length;
  if (!(max >= 2)) return say('Maximum teams must be at least 2.');
  if (max < approvedOrPending) return say(`There are already ${approvedOrPending} teams, so the maximum can't be lower than that.`);
  const ov = Number(input('overs').value), pps = Number(input('players_per_side').value), bo = input('bowler_overs').value;
  if (!(ov >= 1 && ov <= 50)) return say('Overs must be 1 to 50.');
  if (!(pps >= 2 && pps <= 11)) return say('Players per side must be 2 to 11.');
  if (bo && !(Number(bo) >= 1)) return say('Max overs per bowler must be at least 1, or empty.');
  if (!input('reg_closes_at').value) return say('Set when registration closes.');
  const day = input('starts_on').value;
  if (!day) return say('Set the match day.');
  const vpa = input('upi_vpa').value.trim();
  if (!/^[\w.\-]{2,}@[a-zA-Z]{2,}$/.test(vpa)) return say('Enter a valid UPI ID, like name@okaxis.');
  const row: Row = { max_teams: max, overs: ov, players_per_side: pps, bowler_overs: bo ? Number(bo) : null, selection_venue: input('selection_venue').value.trim() || null, starts_on: day, ends_on: day };
  ['reg_closes_at', 'pay_closes_at', 'selection_at'].forEach((k) => (row[k] = fromIstInput(input(k).value)));
  const btn = $<HTMLButtonElement>('#s-save');
  btn.disabled = true;
  const [{ data, error }, upi] = await Promise.all([
    sb.from('tournaments').update(row).eq('id', season.id).select().single(),
    sb.from('club_settings').update({ upi_vpa: vpa }).eq('id', 1),
  ]);
  btn.disabled = false;
  if (error || upi.error) return say((error ?? upi.error)!.message);
  say(null);
  season = data;
  $('#s-msg').textContent = 'Saved. Overs apply to matches created from now on.';
  setTimeout(() => ($('#s-msg').textContent = ''), 4000);
});
// Ready-made announcement for the society WhatsApp group.
$('#s-copy').addEventListener('click', async () => {
  if (!season?.selection_at) return say('Set the player selection date and time first.');
  const msg = `Kalika Mata Yuva Sports Club ${season.name}: player selection (captains' rating + lucky draw) on ${istWhen(season.selection_at)}${season.selection_venue ? ` at ${season.selection_venue}` : ' (venue to be announced)'}. All registered players and captains, please be there.`;
  await navigator.clipboard.writeText(msg);
  $('#s-msg').textContent = 'Message copied.';
});
$('#google').addEventListener('click', () =>
  sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: `${location.origin}/admin/`, queryParams: { prompt: 'select_account' } } }));
$('[data-signout]').addEventListener('click', async () => {
  // a stuck saved login can make signOut() hang too, so give it 3 s, then wipe the saved login and start fresh
  await Promise.race([sb.auth.signOut({ scope: 'local' }).catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
  Object.keys(localStorage).filter((k) => k.startsWith('sb-')).forEach((k) => localStorage.removeItem(k));
  location.replace('/admin/');
});

// Never spin forever: if sign-in check or data load stalls (stale saved login, network), say so and offer a way out.
const stuck = setTimeout(() => {
  say('This is taking too long. Check your internet and press Refresh, or sign out and sign in again.');
  $('[data-signout]').hidden = false;
}, 12000);
start().catch((e) => { say(String(e?.message ?? e)); show('signin'); }).finally(() => clearTimeout(stuck));

// ── Phone notification to everyone ──
$('#push-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const title = ($('#push-title') as HTMLInputElement).value.trim(), body = ($('#push-body') as HTMLTextAreaElement).value.trim();
  if (!title) return say('Write a title for the notification.');
  if (!confirm(`Send this to every member's phone?\n\n${title}\n${body}`)) return;
  const out = $('#push-result');
  out.textContent = 'Sending…';
  try {
    const { sent } = await notify('all', title, body);
    out.textContent = `Sent to ${sent} phone${sent === 1 ? '' : 's'}.`;
    (e.target as HTMLFormElement).reset();
  } catch (err: any) {
    out.textContent = '';
    say(`Could not send: ${err?.message ?? err}. Is the "notify" function set up in Supabase? (docs/notifications.md)`);
  }
});

$('#off-phone').addEventListener('input', (e) => { const i = e.target as HTMLInputElement; i.value = phoneDigits(i.value); });
