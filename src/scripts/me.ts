// My dashboard: reads the signed-in user's own profile and payments, plus public tournament data.
import { sb } from '../lib/supabase';
import { esc, when, matchCard, roadHtml, tableHtml } from '../lib/scoreboard';

type Row = Record<string, any>;
const $ = (sel: string) => document.querySelector<HTMLElement>(sel)!;
const say = (msg: string | null) => { $('#alert').hidden = !msg; $('#alert').textContent = msg ?? ''; };
const show = (v: string) => document.querySelectorAll<HTMLElement>('[data-view]').forEach((el) => (el.hidden = el.dataset.view !== v));
const day = (d: string) => new Date(`${String(d).slice(0, 10)}T00:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const over = (m: Row) => m.status === 'completed' || m.status === 'abandoned';

let uid = '';
const GUEST = 'kys-guest';
$('#me-google').addEventListener('click', () =>
  sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: `${location.origin}/me/`, queryParams: { prompt: 'select_account' } } }).then(({ error }) => error && say(error.message)));
$('#me-guest').addEventListener('click', () => { localStorage.setItem(GUEST, '1'); location.href = '/live/'; });

// Club money: paid members only (the database refuses everyone else). Totals and spending, no names of payers.
async function money() {
  const { data: m, error } = await sb.rpc('ledger_summary');
  if (error || !m) return;
  const rs = (n: number) => `${n < 0 ? '−' : ''}₹${Math.abs(Number(n)).toLocaleString('en-IN')}`;
  const many = (k: number, w: string) => `${k} ${w}${k === 1 ? '' : 's'}`;
  const got = Number(m.upi) + Number(m.cash);
  $('#me-money').innerHTML = [
    ['Collected', rs(got), `${many(m.players, 'player')} · ${many(m.teams, 'team')}`], ['Spent', rs(m.spent), ''], ['Balance in hand', rs(got - Number(m.spent)), ''],
  ].map(([k, v, x], i) => `<div${i === 2 ? ' class="bal"' : ''}><dt>${k}</dt><dd>${v}</dd>${x ? `<dt>${x}</dt>` : ''}</div>`).join('');
  const ex: Row[] = m.expenses ?? [];
  $('#me-spent').innerHTML = ex.length
    ? `<table class="spent"><thead><tr><th>Date</th><th>Spent on</th><th class="r">Amount</th></tr></thead><tbody>${ex.map((e) => `<tr><td class="d">${new Date(`${e.on}T00:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</td><td>${esc(e.item)}${e.paid_to ? ` <span class="muted">· ${esc(e.paid_to)}</span>` : ''}</td><td class="r">${rs(e.amount)}</td></tr>`).join('')}</tbody></table>`
    : '<p class="empty">Nothing spent yet.</p>';
  $('#money').hidden = false;
}

async function load() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) {
    // a guest who chose "just watching" goes straight to the scores; ?signin always shows the choices
    if (localStorage.getItem(GUEST) && !new URLSearchParams(location.search).has('signin')) return location.replace('/live/');
    return show('signin');
  }
  localStorage.removeItem(GUEST);
  uid = session.user.id;

  const [p, t, pays, cap] = await Promise.all([
    sb.from('profiles').select('full_name, photo_url, reg_paid, tshirt_size').eq('id', uid).single(),
    sb.from('tournaments').select('id, name, starts_on, selection_at, selection_venue').neq('status', 'draft').order('starts_on', { ascending: false }).limit(1).maybeSingle(),
    sb.from('payments').select('status, amount, pay_by, utr, purpose').order('id', { ascending: false }),
    sb.from('teams').select('id, name, status, tournament_id').eq('captain_id', uid).neq('status', 'rejected').order('id', { ascending: false }).limit(1).maybeSingle(),
  ]);
  const err = [p, t, pays, cap].find((x) => x.error)?.error;
  if (err) { say(`Could not load your dashboard: ${err.message}`); return show('home'); }
  const me = p.data!, tour = t.data;

  // Which team am I in? Captain of one, or placed in one at the lucky draw.
  let teamId: number | null = cap.data?.tournament_id === tour?.id ? cap.data!.id : null;
  if (!teamId && tour) {
    const { data } = await sb.from('team_players').select('team_id').eq('player_id', uid).eq('tournament_id', tour.id).maybeSingle();
    teamId = data?.team_id ?? null;
  }

  const [mm, tt, st, sq, bat, bowl] = tour
    ? await Promise.all([
        sb.from('matches').select('*').eq('tournament_id', tour.id).order('starts_at', { nullsFirst: false }).order('id'),
        sb.from('teams').select('id, name, captain_id, status').eq('tournament_id', tour.id),
        sb.from('standings').select('*').eq('tournament_id', tour.id),
        teamId ? sb.from('team_players').select('player_id').eq('team_id', teamId) : Promise.resolve({ data: [] as Row[] }),
        sb.from('batting_stats').select('runs, balls, innings').eq('tournament_id', tour.id).eq('player_id', uid).maybeSingle(),
        sb.from('bowling_stats').select('wickets').eq('tournament_id', tour.id).eq('player_id', uid).maybeSingle(),
      ])
    : [];
  const teams = new Map<number, string>((tt?.data ?? []).map((x: Row) => [x.id, x.name]));
  const team = (tt?.data ?? []).find((x: Row) => x.id === teamId);
  const ms: Row[] = mm?.data ?? [];
  const mine = ms.filter((m) => m.team_a === teamId || m.team_b === teamId);

  // ── Hello card ──
  const first = (me.full_name || 'Player').split(' ')[0];
  $('#me-name').textContent = `Hi, ${first}`;
  const photo = $('#me-photo') as HTMLImageElement;
  if (me.photo_url) { photo.src = me.photo_url; photo.hidden = false; }
  const isCap = team && team.captain_id === uid;
  $('#me-role').textContent = isCap ? `Captain · ${team.name}${team.status === 'pending' ? ' (waiting for approval)' : ''}`
    : team ? `Player · ${team.name}` : 'Player · team picked at the lucky draw';
  const open = (pays.data ?? []).find((x) => x.status === 'pending');
  const status = $('#me-status');
  status.className = 'status';
  if (me.reg_paid) { status.classList.add('ok'); status.innerHTML = `<span>✓ Registered${me.tshirt_size ? ` · T-shirt ${esc(me.tshirt_size)}` : ''}</span>`; }
  else if (open?.utr) status.innerHTML = '<span>Payment sent. The committee is checking it.</span>';
  else if (open) status.innerHTML = `<span>Pay ₹${Number(open.amount)}${open.pay_by ? ` by ${day(open.pay_by)}` : ''} to confirm your place.</span><a href="/register/?pay=1">Pay now</a>`;
  else status.innerHTML = '<span>Your registration is not finished.</span><a href="/register/">Finish</a>';

  // ── Match day: my live match, else my next match, else the countdown ──
  const live = mine.find((m) => m.status === 'live') ?? ms.find((m) => m.status === 'live');
  const next = mine.find((m) => !over(m) && m.status !== 'live');
  const daysTo = tour ? Math.ceil((Date.parse(`${tour.starts_on}T09:00:00+05:30`) - Date.now()) / 864e5) : 0;
  $('#me-next').innerHTML = live
    ? `<p class="next-label">${mine.includes(live) ? 'Your match is live' : 'Live now'}</p>${matchCard(live, teams)}`
    : next
      ? `<p class="next-label">Your next match</p>${matchCard(next, teams)}`
      : tour && daysTo > 0
        ? `<div class="countdown"><b>${daysTo}</b><p><strong>${daysTo === 1 ? 'day' : 'days'} to match day</strong>${day(tour.starts_on)}, first match 9:00 AM</p></div>`
        : '<p class="empty">No upcoming matches for your team.</p>';

  // ── My team ──
  if (team) {
    const ids = (sq?.data ?? []).map((r: Row) => r.player_id);
    const { data: pl } = ids.length ? await sb.from('public_players').select('id, full_name, photo_url').in('id', ids) : { data: [] as Row[] };
    const players = (pl ?? []).sort((a, b) => (b.id === team.captain_id ? 1 : 0) - (a.id === team.captain_id ? 1 : 0) || a.full_name.localeCompare(b.full_name));
    $('#me-team').innerHTML = `<p class="tname">${esc(team.name)}<small>${players.length} players</small></p>` + (players.length
      ? `<ul class="squad">${players.map((x) => `<li>${x.photo_url ? `<img src="${esc(x.photo_url)}" alt="" loading="lazy" />` : `<span class="ph">${esc(x.full_name[0] ?? '?')}</span>`}<span>${esc(x.full_name)}${x.id === uid ? ' (you)' : ''}${x.id === team.captain_id ? '<br><span class="cap">Captain</span>' : ''}</span></li>`).join('')}</ul>`
      : '<p class="empty">Players join your team at the lucky draw.</p>');
  } else {
    const sel = tour?.selection_at ? ` on ${when(tour.selection_at)}${tour.selection_venue ? ` at ${esc(tour.selection_venue)}` : ''}` : '';
    $('#me-team').innerHTML = `<p class="empty">You will be put in a team at the lucky draw${sel}.</p>`;
  }
  $('#me-matches').innerHTML = mine.length ? mine.map((m) => matchCard(m, teams)).join('') : `<p class="empty">${team ? 'Fixtures appear here once the committee makes them.' : 'Your matches appear here once you are in a team.'}</p>`;
  const b = bat?.data, w = bowl?.data;
  $('#me-stats').innerHTML = b || w
    ? `<h2>My stats</h2><div class="stats"><div><b>${b?.runs ?? 0}</b><span>Runs</span></div><div><b>${b?.balls ?? 0}</b><span>Balls</span></div><div><b>${w?.wickets ?? 0}</b><span>Wickets</span></div></div>`
    : '';

  // ── Tournament ──
  $('#me-road').innerHTML = roadHtml(ms, teams);
  $('#me-table').innerHTML = tableHtml(st?.data ?? [], ms, teamId);
  show('home');
  if (me.reg_paid) money().catch(() => {}); // extra card; never blocks the dashboard
  return ms.some((m) => m.status === 'live');
}

$('#signout').addEventListener('click', async () => { await sb.auth.signOut(); location.replace('/'); });

// While a match is live, refresh every 30 s (only when the app is on screen).
let timer = 0;
const run = () => load().then((isLive) => { clearTimeout(timer); if (isLive) timer = window.setTimeout(() => !document.hidden && run(), 30000); }, (e) => { say(String(e?.message ?? e)); show('home'); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) run(); });
run();
