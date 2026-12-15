// Scorer screen. The database checks every ball (record_ball): only the assigned scorer / admin,
// right teams, bowling rules. This screen works out who is on strike, offers only valid choices, and shows the over.
import { sb } from '../lib/supabase';
import {
  type Ball, type Extra, WICKETS, allowedWickets, battingSide, inningsLabel, maxBalls, SUPER_OVER_WICKETS, ballArgs, ballLabel, chase, commentary, crease, isOut, oversByBowler,
  runRate, summary, thisOver,
} from '../lib/score';

type Row = Record<string, any>;
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : 'time not set');

let m: Row = {};
let tour: Row = {};
let teamNames = new Map<number, string>();
let squad = new Map<number, string[]>();      // team id → player ids
let names = new Map<string, string>();
let balls: Ball[] = [];
let extra: Extra = null;
let busy = false;
const sel: { striker: string | null; nonStriker: string | null; bowler: string | null } = { striker: null, nonStriker: null, bowler: null };
const nm = (id: string | null) => (id ? names.get(id) ?? '?' : '—');

function show(view: 'loading' | 'signin' | 'list' | 'toss' | 'live') {
  document.querySelectorAll<HTMLElement>('[data-view]').forEach((el) => (el.hidden = el.dataset.view !== view));
}
function say(msg: string | null) {
  $('#alert').hidden = !msg;
  $('#alert').textContent = msg ?? '';
}

async function start() {
  const { data: { session } } = await sb.auth.getSession();
  $('[data-signout]').hidden = !session;
  // Google sign-in returns to /score/ without the query string, so remember which match was opened.
  const q = new URLSearchParams(location.search).get('m');
  if (q) sessionStorage.setItem('kys-score-m', q);
  if (!session) return show('signin');
  const id = Number(q ?? sessionStorage.getItem('kys-score-m'));
  if (id) return openMatch(id);
  return listMatches(session.user.id);
}

async function listMatches(me: string) {
  const { data: prof } = await sb.from('profiles').select('role').eq('id', me).single();
  const all = prof?.role === 'admin' || prof?.role === 'scorer';
  let q = sb.from('matches').select('*').neq('status', 'abandoned').order('starts_at', { nullsFirst: false }).order('id');
  if (!all) q = q.eq('scorer_id', me);
  const [{ data, error }, t] = await Promise.all([q, sb.from('teams').select('id, name')]);
  if (error) return say(error.message);
  teamNames = new Map(t.data?.map((x) => [x.id, x.name]));
  $('#list').innerHTML = data!.length
    ? data!.map((x) => `<a href="/score/?m=${x.id}"><b>${esc(teamNames.get(x.team_a))} vs ${esc(teamNames.get(x.team_b))}</b>
        <span class="muted">${esc(x.round ?? '')} · ${when(x.starts_at)} · ${x.status === 'live' ? '● LIVE' : esc(x.status)}${x.result ? ` · ${esc(x.result)}` : ''}</span></a>`).join('')
    : '<p class="muted">No match is assigned to you yet. Ask the admin to pick you as scorer in the dashboard (Matches tab).</p>';
  show('list');
}

async function openMatch(id: number) {
  const { data, error } = await sb.from('matches').select('*').eq('id', id).maybeSingle();
  if (error || !data) { sessionStorage.removeItem('kys-score-m'); say(error?.message ?? 'Match not found.'); const { data: { user } } = await sb.auth.getUser(); return listMatches(user!.id); }
  m = data;
  $('#all').hidden = false;
  const [t, sq, tr] = await Promise.all([
    sb.from('teams').select('id, name').in('id', [m.team_a, m.team_b]),
    sb.from('team_players').select('team_id, player_id').in('team_id', [m.team_a, m.team_b]),
    sb.from('tournaments').select('overs, players_per_side, bowler_overs').eq('id', m.tournament_id).single(),
  ]);
  teamNames = new Map(t.data?.map((x) => [x.id, x.name]));
  squad = new Map([[m.team_a, []], [m.team_b, []]]);
  sq.data?.forEach((x) => squad.get(x.team_id)?.push(x.player_id));
  tour = tr.data ?? {};
  const ids = sq.data?.map((x) => x.player_id) ?? [];
  const pp = ids.length ? await sb.from('public_players').select('id, full_name').in('id', ids) : { data: [] as Row[] };
  names = new Map(pp.data?.map((x) => [x.id, x.full_name]));
  document.querySelectorAll('[data-title]').forEach((el) => (el.textContent = `${teamNames.get(m.team_a)} vs ${teamNames.get(m.team_b)}${m.round ? ` · ${m.round}` : ''}`));
  $<HTMLAnchorElement>('#livelink').href = `/live/?m=${m.id}`;
  if (m.status === 'scheduled') return showToss();
  if (m.status === 'abandoned') { say('This match was abandoned by the admin.'); return show('list'); }
  await refresh(true);
  show('live');
}

function showToss() {
  $('#toss-team').innerHTML = [m.team_a, m.team_b].map((id, i) =>
    `<label><input type="radio" name="toss" value="${id}"${i ? '' : ' checked'} /><span>${esc(teamNames.get(id))}</span></label>`).join('');
  const short = [m.team_a, m.team_b].filter((id) => (squad.get(id)?.length ?? 0) < 2);
  if (short.length) say(`${short.map((id) => teamNames.get(id)).join(' and ')} need players in the squad first (admin dashboard → Players → Team).`);
  show('toss');
}
$<HTMLFormElement>('#toss').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(e.target as HTMLFormElement);
  const { error } = await sb.rpc('start_match', { p_match: m.id, p_toss_winner: Number(f.get('toss')), p_decision: f.get('dec') });
  if (error) return say(error.message);
  say(null);
  await refresh(true);
  show('live');
});

const battingTeam = () => battingSide(m, m.current_innings);
const bowlingTeam = () => (battingTeam() === m.team_a ? m.team_b : m.team_a);
const inn = () => balls.filter((b) => b.innings === m.current_innings);

/** Reload match + balls. `resetCrease` = take striker / bowler from the last ball (after a ball, undo or start). */
async function refresh(resetCrease: boolean) {
  const [mm, dd] = await Promise.all([
    sb.from('matches').select('*').eq('id', m.id).single(),
    sb.from('deliveries').select('*').eq('match_id', m.id).order('id'),
  ]);
  if (mm.error || dd.error) return say((mm.error ?? dd.error)!.message);
  m = mm.data; balls = dd.data as Ball[];
  if (resetCrease) Object.assign(sel, crease(inn()));
  render();
}

function render() {
  const ci = m.current_innings, so = inningsLabel(ci);
  const cur = inn(), s = summary(cur), first = summary(balls.filter((b) => b.innings === ci - 1)); // innings being chased
  const max = maxBalls(m, ci);
  $('#bat-name').textContent = `${teamNames.get(battingTeam()) ?? ''}${so ? ` · ${so}` : ''}`;
  $('#total').textContent = `${s.runs}/${s.wkts}`;
  $('#ov').textContent = `(${s.overs} / ${max / 6} ov)`;
  let rates = `Run rate ${runRate(s.runs, s.legal)} · Extras ${s.extras}`;
  if (m.status === 'completed') rates = `Run rate ${runRate(s.runs, s.legal)}`;
  else if (ci % 2 === 0) {
    const c = chase(first.runs + 1, s.runs, s.legal, max);
    rates = `Target ${first.runs + 1} · need ${c.need} from ${c.left} balls · RRR ${c.rrr}`;
  } else if (!cur.length && m.status === 'live') rates = so ? `${so}: 1 over, out at ${SUPER_OVER_WICKETS} wickets` : 'First ball coming up';
  $('#rates').textContent = rates;
  $('#over').innerHTML = thisOver(cur).map((b) => { const l = ballLabel(b); return `<li class="c${l === 'W' ? 'W' : b.runs_bat === 6 ? 6 : b.runs_bat === 4 && !b.extra_type ? 4 : ''}">${l}</li>`; }).join('');

  const done = m.status === 'completed';
  $('#result').hidden = !done && !(ci > 1 && !cur.length);
  $('#result').textContent = done ? m.result
    : ci % 2 === 0 ? `${so || 'Innings break'} — ${teamNames.get(battingTeam())} need ${first.runs + 1} to win`
    : `Match tied! ${so} — ${teamNames.get(battingTeam())} bat first: 1 over, out at ${SUPER_OVER_WICKETS} wickets`;
  $('#controls').hidden = done;
  const cr = crease(cur);

  // crease choices: batters not out, the other batter excluded; bowlers not over the limit, not the last over's bowler
  const outIds = new Set(cur.filter(isOut).map((b) => b.dismissed));
  const bat = squad.get(battingTeam()) ?? [], bowl = squad.get(bowlingTeam()) ?? [];
  const cap = tour.bowler_overs ?? Math.ceil(m.overs / 5);
  const byBowler = oversByBowler(cur);
  const newOver = !cr.bowler;
  const options = (ids: string[], chosen: string | null, why: (id: string) => string | false, label = (id: string) => nm(id)) =>
    `<option value="">— pick —</option>` + ids.map((id) => { const no = why(id); return `<option value="${id}"${id === chosen ? ' selected' : ''}${no ? ' disabled' : ''}>${esc(label(id))}${no ? ` (${no})` : ''}</option>`; }).join('');
  $('#striker').innerHTML = options(bat, sel.striker, (id) => (outIds.has(id) ? 'out' : id === sel.nonStriker ? 'other end' : false));
  $('#nonstriker').innerHTML = options(bat, sel.nonStriker, (id) => (outIds.has(id) ? 'out' : id === sel.striker ? 'on strike' : false));
  $('#bowler').innerHTML = options(bowl, sel.bowler,
    (id) => (newOver && id === cr.lastOverBowler ? 'bowled last over' : id !== sel.bowler && (byBowler.get(id) ?? 0) >= cap ? `${cap} overs done` : false),
    (id) => `${nm(id)}${byBowler.get(id) ? ` · ${byBowler.get(id)} ov` : ''}`);
  (['striker', 'nonstriker', 'bowler'] as const).forEach((k) => $(`#${k}`).classList.toggle('need', !$<HTMLSelectElement>(`#${k}`).value));

  document.querySelectorAll<HTMLButtonElement>('[data-extra]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.extra === extra)));
  $('#extra-hint').textContent = {
    wide: 'Wide: tap the runs the batters RAN (0 = just the wide). 1 extra is added for the wide.',
    noball: 'No ball: tap the runs off the BAT (0 if none). 1 extra is added. No free hit.',
    bye: 'Byes: tap the runs they ran (ball missed the bat and the keeper).',
    legbye: 'Leg byes: tap the runs they ran (ball hit the body).',
  }[extra ?? ''] ?? 'Tap the runs the batters scored. Pick an extra first for wides, no balls, byes.';
  document.querySelectorAll<HTMLButtonElement>('#pad button[data-runs="0"]').forEach((b) => (b.disabled = busy || extra === 'bye' || extra === 'legbye'));

  // commentary: newest first, this innings and the last of the previous
  const recent = balls.slice(-18).reverse();
  $('#comm').innerHTML = recent.map((b) => {
    const c = commentary(b, nm);
    return `<li><span class="at">${c.at}</span><span class="lb">${c.label}</span><span>${esc(c.text)}${c.remark ? `<em>${esc(c.remark)}</em>` : ''}</span><button type="button" data-remark="${b.id}" aria-label="Edit remark for ball ${c.at}" title="Add / edit remark">✎</button></li>`;
  }).join('') || '<li class="muted">No balls yet.</li>';
}

// ── Inputs ──
$('#striker').addEventListener('change', (e) => { sel.striker = (e.target as HTMLSelectElement).value || null; render(); });
$('#nonstriker').addEventListener('change', (e) => { sel.nonStriker = (e.target as HTMLSelectElement).value || null; render(); });
$('#bowler').addEventListener('change', (e) => { sel.bowler = (e.target as HTMLSelectElement).value || null; render(); });
$('#swap').addEventListener('click', () => { [sel.striker, sel.nonStriker] = [sel.nonStriker, sel.striker]; render(); });
document.querySelectorAll<HTMLButtonElement>('[data-extra]').forEach((b) => b.addEventListener('click', () => {
  extra = extra === b.dataset.extra ? null : (b.dataset.extra as Extra);
  render();
}));

function ready() {
  if (!sel.striker || !sel.nonStriker) { say('Pick both batters first.'); return false; }
  if (!sel.bowler) { say('Pick the bowler for this over.'); return false; }
  return true;
}

async function record(runs: number, w?: { type: string; dismissed: string; fielder: string | null }) {
  if (busy || !ready()) return;
  const kind = (extra === 'bye' || extra === 'legbye') && runs === 0 ? 'run' : extra ?? 'run';
  let args;
  try { args = ballArgs(kind, runs); } catch (e) { return say((e as Error).message); }
  busy = true;
  document.querySelectorAll<HTMLButtonElement>('#pad button, [data-extra]').forEach((b) => (b.disabled = true));
  const { error } = await sb.rpc('record_ball', {
    p_match: m.id, p_striker: sel.striker, p_non_striker: sel.nonStriker, p_bowler: sel.bowler, ...args,
    p_wicket_type: w?.type ?? null, p_dismissed: w?.dismissed ?? null, p_fielder: w?.fielder ?? null,
    p_remark: $<HTMLInputElement>('#remark').value.trim() || null,
  });
  busy = false;
  document.querySelectorAll<HTMLButtonElement>('#pad button, [data-extra]').forEach((b) => (b.disabled = false));
  if (error) { say(error.message); return render(); }
  say(null);
  extra = null;
  $<HTMLInputElement>('#remark').value = '';
  $('#wicket').hidden = true;
  if (navigator.vibrate) navigator.vibrate(15);
  await refresh(true);
}
$('#pad').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-runs]');
  if (b) record(Number(b.dataset.runs));
});

// ── Wicket ──
function wicketForm() {
  const types = allowedWickets(extra);
  const t = $<HTMLSelectElement>('#w-type');
  if (!types.includes(t.value)) t.innerHTML = types.map((k) => `<option value="${k}">${WICKETS[k]}</option>`).join('');
  const both = ['run_out', 'obstructing', 'retired_hurt', 'retired_out'].includes(t.value);
  $('#w-who').innerHTML = [sel.striker, ...(both ? [sel.nonStriker] : [])].filter(Boolean)
    .map((id) => `<option value="${id}">${esc(nm(id))}${id === sel.striker ? ' (striker)' : ''}</option>`).join('');
  const needsFielder = ['caught', 'run_out', 'stumped'].includes(t.value);
  $('#w-fielder-wrap').hidden = !needsFielder;
  $('#w-fielder').innerHTML = `<option value="">—</option>` + (squad.get(bowlingTeam()) ?? []).map((id) => `<option value="${id}">${esc(nm(id))}</option>`).join('');
  $('#w-runs-wrap').hidden = t.value !== 'run_out';
}
$('#wkt').addEventListener('click', () => {
  if (!ready()) return;
  $('#w-type').innerHTML = '';
  wicketForm();
  $('#wicket').hidden = false;
  $('#wicket').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
});
$('#w-type').addEventListener('change', wicketForm);
$('#w-cancel').addEventListener('click', () => ($('#wicket').hidden = true));
$<HTMLFormElement>('#wicket').addEventListener('submit', (e) => {
  e.preventDefault();
  const type = $<HTMLSelectElement>('#w-type').value;
  const fielder = $<HTMLSelectElement>('#w-fielder').value || null;
  if ((type === 'caught' || type === 'stumped') && !fielder) return say(type === 'caught' ? 'Who took the catch?' : 'Pick the wicket keeper.');
  const runs = type === 'run_out' ? Number($<HTMLSelectElement>('#w-runs').value) : 0;
  record(runs, { type, dismissed: $<HTMLSelectElement>('#w-who').value, fielder });
});

// ── Undo + remarks ──
$('#undo').addEventListener('click', async () => {
  const last = balls.at(-1);
  if (!last) return;
  if (!confirm(`Undo the last ball (${commentary(last, nm).at}: ${ballLabel(last)})?`)) return;
  const { error } = await sb.rpc('undo_last_ball', { p_match: m.id });
  if (error) return say(error.message);
  say(null);
  await refresh(true);
});
$('#comm').addEventListener('click', async (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-remark]');
  if (!b) return;
  const ball = balls.find((x) => x.id === Number(b.dataset.remark));
  const text = prompt('Remark for this ball (empty to remove):', ball?.remark ?? '');
  if (text === null) return;
  const { error } = await sb.rpc('set_ball_remark', { p_ball: Number(b.dataset.remark), p_remark: text.slice(0, 140) });
  if (error) return say(error.message);
  await refresh(false);
});

$('#google').addEventListener('click', () =>
  sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: `${location.origin}/score/`, queryParams: { prompt: 'select_account' } } }));
$('[data-signout]').addEventListener('click', async () => { await sb.auth.signOut(); sessionStorage.removeItem('kys-score-m'); location.href = '/score/'; });
$('#all').addEventListener('click', () => sessionStorage.removeItem('kys-score-m'));

start().catch((e) => { say(String(e?.message ?? e)); show('signin'); });
