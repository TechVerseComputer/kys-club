// Admin dashboard: verify UPI payments, see players and teams. Access is enforced by RLS + verify_payment() (admins only).
import { sb } from '../lib/supabase';
import { istWhen, payRef } from '../lib/register';
import { fromIstInput, playerStatus, toCsv, toIstInput } from '../lib/admin';

type Row = Record<string, any>;
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

let profiles: Row[] = [];
let payments: Row[] = [];
let teams: Row[] = [];
let season: Row | null = null; // current tournament (Season 2)
const byId = (id: string) => profiles.find((p) => p.id === id) ?? {};

function show(view: 'loading' | 'signin' | 'denied' | 'main') {
  document.querySelectorAll<HTMLElement>('[data-view]').forEach((el) => (el.hidden = el.dataset.view !== view));
}
function say(msg: string | null) {
  $('#alert').hidden = !msg;
  $('#alert').textContent = msg ?? '';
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
  const [p, pay, t, tr] = await Promise.all([
    sb.from('profiles').select('*').order('created_at'),
    sb.from('payments').select('*').order('id', { ascending: false }),
    sb.from('teams').select('*').order('created_at'),
    sb.from('tournaments').select('*').neq('status', 'draft').order('starts_on', { ascending: false }).limit(1).maybeSingle(),
  ]);
  const err = p.error ?? pay.error ?? t.error ?? tr.error;
  if (err) return say(`Could not load data: ${err.message}`);
  profiles = p.data!;
  payments = pay.data!;
  teams = t.data!;
  season = tr.data;
  render();
  fillSettings();
}

function render() {
  const toVerify = payments.filter((x) => x.status === 'pending' && x.utr).reverse(); // oldest first
  const captainOf = (id: string) => teams.find((t) => t.captain_id === id && t.status !== 'rejected');
  const verified = payments.filter((x) => x.status === 'verified');
  const sum = verified.reduce((s, x) => s + Number(x.amount), 0);

  $('#stats').innerHTML = [
    ['To verify', toVerify.length],
    ['Registered', profiles.filter((x) => x.reg_paid).length],
    ['Signed up', profiles.length],
    ['Teams approved', teams.filter((t) => t.status === 'approved').length],
    ['Collected', `₹${sum.toLocaleString('en-IN')}`],
  ].map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
  document.querySelector('[data-count="pay"]')!.textContent = String(toVerify.length);
  document.querySelector('[data-count="players"]')!.textContent = String(profiles.length);
  document.querySelector('[data-count="teams"]')!.textContent = String(teams.length);

  // payments to verify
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

  // players
  const rows = profiles.map((p) => {
    const t = captainOf(p.id);
    const st = playerStatus(p, payments.filter((x) => x.payer_id === p.id));
    return { p, joined: t ? `Captain · ${t.name}` : 'Player', st };
  });
  $('#players').innerHTML = rows.map(({ p, joined, st }) => `<tr>
      <td><span class="who">${p.photo_url ? `<img src="${esc(p.photo_url)}" alt="" loading="lazy" />` : ''}<span>${esc(p.full_name || '—')}<br /><span class="muted small">${esc(p.email)}</span></span></span></td>
      <td>${esc(p.flat_no ?? '—')}</td><td>${esc(p.phone ?? '—')}</td><td>${esc(p.tshirt_size ?? '—')}</td>
      <td>${esc(joined)}</td><td><span class="st st-${st.tone}">${st.label}</span></td></tr>`).join('');
  const sizes = new Map<string, number>();
  profiles.filter((p) => p.reg_paid).forEach((p) => sizes.set(p.tshirt_size, (sizes.get(p.tshirt_size) ?? 0) + 1));
  $('#sizes').textContent = sizes.size
    ? `T-shirts for registered players: ${['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'].filter((s) => sizes.has(s)).map((s) => `${s} × ${sizes.get(s)}`).join(' · ')}`
    : 'No registered players yet.';
  csvRows = [['Name', 'Email', 'Mobile', 'Flat', 'T-shirt', 'Joined as', 'Status'],
    ...rows.map(({ p, joined, st }) => [p.full_name, p.email, p.phone, p.flat_no, p.tshirt_size, joined, st.label])];

  // teams
  $('#teams').innerHTML = teams.length
    ? teams.map((t) => {
        const c = byId(t.captain_id);
        const tone = t.status === 'approved' ? 'ok' : t.status === 'rejected' ? 'bad' : 'wait';
        return `<tr><td><b>${esc(t.name)}</b></td><td>${esc(c.full_name)}</td><td>${esc(c.flat_no ?? '—')}</td><td><span class="st st-${tone}">${esc(t.status)}</span></td></tr>`;
      }).join('')
    : '<tr><td colspan="4" class="muted">No teams yet.</td></tr>';
}
let csvRows: unknown[][] = [];

// approve / reject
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
  await load();
});

// tabs (arrow keys move between them)
const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role=tab]')];
function selectTab(tab: HTMLButtonElement) {
  tabs.forEach((t) => {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    document.getElementById(t.getAttribute('aria-controls')!)!.hidden = !on;
  });
}
tabs.forEach((t, i) => {
  t.addEventListener('click', () => selectTab(t));
  t.addEventListener('keydown', (e) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    const next = tabs[(i + d + tabs.length) % tabs.length];
    selectTab(next);
    next.focus();
  });
});

$('#csv').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([toCsv(csvRows as string[][])], { type: 'text/csv' }));
  a.download = `kys-players-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
});
$('#refresh').addEventListener('click', load);

// ── Settings: team limit, deadlines, selection day (all in India time) ──
const input = (k: string) => $<HTMLInputElement>(`#s-${k}`);
function fillSettings() {
  if (!season) return;
  input('max_teams').value = season.max_teams;
  ['reg_closes_at', 'pay_closes_at', 'selection_at'].forEach((k) => (input(k).value = toIstInput(season![k])));
  input('selection_venue').value = season.selection_venue ?? '';
}
$<HTMLFormElement>('#settings').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!season) return say('No tournament found. Run docs/migrations/003-captain-signup.sql first.');
  const max = Number(input('max_teams').value);
  const approvedOrPending = teams.filter((t) => t.status !== 'rejected').length;
  if (!(max >= 2)) return say('Maximum teams must be at least 2.');
  if (max < approvedOrPending) return say(`There are already ${approvedOrPending} teams, so the maximum can't be lower than that.`);
  if (!input('reg_closes_at').value) return say('Set when registration closes.');
  const row: Row = { max_teams: max, selection_venue: input('selection_venue').value.trim() || null };
  ['reg_closes_at', 'pay_closes_at', 'selection_at'].forEach((k) => (row[k] = fromIstInput(input(k).value)));
  const btn = $<HTMLButtonElement>('#s-save');
  btn.disabled = true;
  const { data, error } = await sb.from('tournaments').update(row).eq('id', season.id).select().single();
  btn.disabled = false;
  if (error) return say(error.message);
  say(null);
  season = data;
  $('#s-msg').textContent = 'Saved.';
  setTimeout(() => ($('#s-msg').textContent = ''), 3000);
});
// Ready-made announcement for the society WhatsApp group.
$('#s-copy').addEventListener('click', async () => {
  if (!season?.selection_at) return say('Set the player selection date and time first.');
  const msg = `KYS Club ${season.name}: player selection (captains' rating + lucky draw) on ${istWhen(season.selection_at)}${season.selection_venue ? ` at ${season.selection_venue}` : ' (venue to be announced)'}. All registered players and captains, please be there.`;
  await navigator.clipboard.writeText(msg);
  $('#s-msg').textContent = 'Message copied.';
});
$('#google').addEventListener('click', () =>
  sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: `${location.origin}/admin/`, queryParams: { prompt: 'select_account' } } }));
$('[data-signout]').addEventListener('click', async () => { await sb.auth.signOut(); show('signin'); $('[data-signout]').hidden = true; });

start().catch((e) => { say(String(e?.message ?? e)); show('signin'); });
