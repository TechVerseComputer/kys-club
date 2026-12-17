// Registration flow: sign in → details → choose player (₹299) or captain (₹999 + team) → pay (UPI + UTR) → wait → done.
// Every rule is also enforced by the database (docs/03-schema.sql); checks here are for friendly messages.
import qrcode from 'qrcode-generator';
import { sb } from '../lib/supabase';
import { compressPhoto } from '../lib/photo';
import { istWhen as ist, normalizePhone, normalizeUtr, phoneDigits, payRef, profileComplete, upiLink } from '../lib/register';
import { langOf, t as dict } from '../i18n';

// Messages in the page's language (/, /hi/register/, /mr/register/).
// shortcut: bundles all 3 dictionaries (~20 KB gz); split per language if this page gets slow.
const lang = langOf(document.documentElement.lang);
const R = dict(lang).reg;
const L = R.js;
const istWhen = (iso: string) => ist(iso, `${lang}-IN`);

type Row = Record<string, any>;
const STEP = { loading: 0, signin: 0, profile: 1, choose: 2, pay: 2, wait: 2, blocked: 2, later: 3, done: 3 } as const;
type View = keyof typeof STEP;

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const setText = (sel: string, text: string) => document.querySelectorAll(sel).forEach((e) => (e.textContent = text));
const alertBox = $('#alert');

// "Register your team" on the home page links here with ?as=captain. Kept in sessionStorage because the
// Google redirect only returns to the exact allowed URL (no query string).
if (new URLSearchParams(location.search).get('as') === 'captain') sessionStorage.setItem('kys-as', 'captain');

let uid = '';
let profile: Row = {};
let settings: Row = {};
let tournament: Row | null = null; // the current season: deadlines, selection day, needed to create a team
let team: Row | null = null;       // set when this user is a captain
let payment: Row | null = null;
let newPhoto: Blob | null = null;
// mobile box: digits only, 10 at most (a pasted +91 is dropped)
document.querySelector<HTMLInputElement>('#phone')?.addEventListener('input', (e) => { const i = e.target as HTMLInputElement; i.value = phoneDigits(i.value); });
let qrInfo: { qr: ReturnType<typeof qrcode>; amount: number; ref: string } | null = null;

function show(view: View) {
  document.querySelectorAll<HTMLElement>('[data-view]').forEach((el) => (el.hidden = el.dataset.view !== view));
  document.querySelectorAll('.steps li').forEach((li, i) => {
    li.classList.toggle('on', i === STEP[view]);
    li.classList.toggle('past', i < STEP[view]);
    if (i === STEP[view]) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
  });
  document.querySelectorAll<HTMLElement>('.foot-links [data-signout]').forEach((b) => (b.hidden = !uid));
}

function say(msg: string | null) {
  alertBox.hidden = !msg;
  alertBox.textContent = msg ?? '';
  if (msg) alertBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

const friendly = (m: string) =>
  /database error saving new user|only gmail/i.test(m)
    ? L.gmailOnly
    : m;

function fieldError(id: string, msg: string) {
  $(`#err-${id}`).textContent = msg;
  document.getElementById(id)?.setAttribute('aria-invalid', String(!!msg));
}

function busy(btn: HTMLButtonElement, on: boolean, label: string) {
  btn.disabled = on;
  btn.dataset.label ??= btn.textContent ?? '';
  btn.textContent = on ? label : btn.dataset.label;
}

function blocked(title: string, text: string) {
  setText('[data-blocked-title]', title);
  setText('[data-blocked-text]', text);
  show('blocked');
}

// ── Router: decides the step from what's in the database ──
async function route() {
  const { data: { session } } = await sb.auth.getSession();
  uid = session?.user.id ?? '';
  if (!session) return show('signin');

  const [p, s, t, tm] = await Promise.all([
    sb.from('profiles').select('*').eq('id', uid).single(),
    sb.from('club_settings').select('club_name, upi_vpa').single(),
    sb.from('tournaments').select('id, name, status, reg_closes_at, pay_closes_at, selection_at, selection_venue').neq('status', 'draft').order('starts_on', { ascending: false }).limit(1).maybeSingle(),
    sb.from('teams').select('*').eq('captain_id', uid).neq('status', 'rejected').order('id', { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (p.error || !p.data) { say(L.loadFail); return show('signin'); }
  if (t.error) return blocked(L.seasonFail, t.error.message); // don't call a failed load "registration closed"
  profile = p.data;
  settings = s.data ?? {};
  tournament = t.data;
  team = tm.data;
  setText('[data-email]', profile.email);
  showSeasonNotes();

  if (profile.reg_paid) return showDone();
  if (!profileComplete(profile)) return showProfile();

  const purpose = team ? 'team_entry' : 'player_registration';
  const { data: pays } = await sb.from('payments').select('*').eq('purpose', purpose).order('id', { ascending: false });
  const open = pays?.find((x) => x.status !== 'rejected') ?? null;
  const rejected = pays?.find((x) => x.status === 'rejected');
  if (open?.utr) return showWait(open);
  if (!team && !open && !rejected) {
    if (!tournament || tournament.status !== 'open' || closed(tournament.reg_closes_at)) {
      return blocked(L.closedH, L.closedP);
    }
    return showChoose();
  }
  if (!open?.utr && closed(tournament?.pay_closes_at)) {
    return blocked(L.lateH, L.lateP);
  }
  // picked a pay-by date earlier: they're registered and can use the app; ?pay opens the payment screen
  if (open?.pay_by && !back.has('pay')) return showLater(open);
  return showPay(open, rejected);
}

// Deadlines (choose + pay screens) and the selection meeting (waiting + done screens), from the admin's settings.
function showSeasonNotes() {
  const t = tournament;
  const dl = t ? L.deadlines(istWhen(t.reg_closes_at), t.pay_closes_at ? istWhen(t.pay_closes_at) : null) : '';
  document.querySelectorAll<HTMLElement>('[data-deadlines]').forEach((el) => { el.hidden = !dl; el.textContent = dl; });
  const sel = t?.selection_at
    ? L.selection(istWhen(t.selection_at), t.selection_venue || null)
    : '';
  document.querySelectorAll<HTMLElement>('[data-selection]').forEach((el) => { el.hidden = !sel; el.textContent = sel; });
}
const closed = (iso?: string | null) => !!iso && Date.now() > Date.parse(iso);

// ── 1 · Sign in ──
$('#google').addEventListener('click', async () => {
  const { error } = await sb.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: 'select_account' } },
  });
  if (error) say(friendly(error.message));
});

document.querySelectorAll('[data-signout]').forEach((b) => b.addEventListener('click', async () => {
  await sb.auth.signOut();
  say(null);
}));

// ── 2 · Profile ──
const form = $<HTMLFormElement>('#profile-form');
const preview = $<HTMLImageElement>('#photo-preview');

function showProfile() {
  (form.elements.namedItem('full_name') as HTMLInputElement).value = profile.full_name ?? '';
  (form.elements.namedItem('phone') as HTMLInputElement).value = profile.phone?.replace(/^\+91/, '') ?? '';
  (form.elements.namedItem('flat_no') as HTMLInputElement).value = profile.flat_no ?? '';
  form.querySelectorAll<HTMLInputElement>('[name=tshirt_size]').forEach((r) => (r.checked = r.value === profile.tshirt_size));
  $<HTMLInputElement>('#terms').checked = !!profile.terms_accepted_at;
  if (profile.photo_url && !newPhoto) setPreview(profile.photo_url);
  show('profile');
}

function setPreview(src: string) {
  preview.src = src;
  preview.hidden = false;
  $('#photo-empty').hidden = true;
  $('#photo-btn').textContent = R.changePhoto;
}

$<HTMLInputElement>('#photo').addEventListener('change', async (e) => {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (!file) return;
  fieldError('photo', '');
  try {
    newPhoto = await compressPhoto(file);
    setPreview(URL.createObjectURL(newPhoto));
  } catch (err) {
    newPhoto = null;
    fieldError('photo', (err as Error).message);
  }
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  say(null);
  const val = (n: string) => (form.elements.namedItem(n) as HTMLInputElement).value.trim();
  const name = val('full_name');
  const phone = normalizePhone(val('phone'));
  const flat = val('flat_no').toUpperCase();
  const size = form.querySelector<HTMLInputElement>('[name=tshirt_size]:checked')?.value;
  const terms = $<HTMLInputElement>('#terms').checked;

  const errors: [string, string][] = [
    ['photo', !newPhoto && !profile.photo_url ? L.photoErr : ''],
    ['full_name', name.length < 3 ? L.nameErr : ''],
    ['phone', !phone ? L.phoneErr : ''],
    ['tshirt_size', !size ? L.sizeErr : ''],
    ['terms', !terms ? L.termsErr : ''],
  ];
  errors.forEach(([id, msg]) => fieldError(id, msg));
  const first = errors.find(([, m]) => m);
  if (first) { (document.getElementById(first[0]) ?? $(`#err-${first[0]}`)).focus?.(); return; }

  const btn = $<HTMLButtonElement>('#save');
  busy(btn, true, L.saving);
  try {
    let photo_url = profile.photo_url;
    if (newPhoto) {
      const path = `${uid}/${Date.now()}.${newPhoto.type === 'image/webp' ? 'webp' : 'jpg'}`;
      const up = await sb.storage.from('avatars').upload(path, newPhoto, { contentType: newPhoto.type, cacheControl: '31536000' });
      if (up.error) throw new Error(`${L.uploadFail} ${up.error.message}`);
      photo_url = sb.storage.from('avatars').getPublicUrl(path).data.publicUrl;
      newPhoto = null;
    }
    const { error } = await sb.from('profiles').update({
      full_name: name, phone, flat_no: flat || null, tshirt_size: size, photo_url,
      terms_accepted_at: profile.terms_accepted_at ?? new Date().toISOString(),
    }).eq('id', uid);
    if (error) throw new Error(error.message);
    await route();
  } catch (err) {
    say((err as Error).message);
  } finally {
    busy(btn, false, '');
  }
});

// ── 3a · Choose player or captain ──
const chooseForm = $<HTMLFormElement>('#choose-form');
const asCaptain = () => chooseForm.querySelector<HTMLInputElement>('[name=as]:checked')?.value === 'captain';

function showChoose() {
  if (sessionStorage.getItem('kys-as') === 'captain') chooseForm.querySelector<HTMLInputElement>('[value=captain]')!.checked = true;
  $('#team-field').hidden = !asCaptain();
  show('choose');
}

chooseForm.addEventListener('change', () => ($('#team-field').hidden = !asCaptain()));

chooseForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  say(null);
  sessionStorage.removeItem('kys-as');
  if (!asCaptain()) return showPay(null);

  const name = $<HTMLInputElement>('#team_name').value.trim().replace(/\s+/g, ' ');
  fieldError('team_name', name.length < 2 ? L.teamErr : '');
  if (name.length < 2) return $('#team_name').focus();
  if (!tournament) return fieldError('team_name', L.teamClosed);

  const btn = $<HTMLButtonElement>('#choose-save');
  busy(btn, true, L.creating);
  const { data, error } = await sb.from('teams').insert({ tournament_id: tournament.id, name }).select().single();
  busy(btn, false, '');
  if (error?.code === '23505') return fieldError('team_name', L.teamTaken);
  if (error) return say(error.message);
  team = data;
  await showPay(null);
});

// ── 3 · Pay ──
async function showPay(open: Row | null, rejected?: Row) {
  if (!settings.upi_vpa || settings.upi_vpa === 'change-me@upi') {
    return blocked(L.payOffH, L.payOffP);
  }
  payment = open;
  if (!payment) {
    // amount is set by the database trigger, never by the browser
    const row = team ? { purpose: 'team_entry', team_id: team.id } : { purpose: 'player_registration' };
    const { data, error } = await sb.from('payments').insert(row).select().single();
    if (error) return blocked(L.noPayH, friendly(error.message));
    payment = data;
  }
  const rej = $('#rejected');
  rej.hidden = !rejected || !!open;
  if (rejected) rej.textContent = L.rejected(rejected.utr ?? '—', rejected.note ?? '');

  const amount = Number(payment!.amount);
  const ref = payRef(payment!.id, payment!.purpose);
  const link = upiLink(settings.upi_vpa, settings.club_name ?? 'Kalika Mata Yuva Sports Club', amount, ref);
  setText('[data-pay-for]', team ? L.payForTeam(team.name) : L.payForPlayer);
  setText('[data-other]', team ? L.other.player : L.other.captain);
  setText('[data-amount]', String(amount));
  setText('[data-vpa]', settings.upi_vpa);
  setText('[data-ref]', ref);
  const qr = qrcode(0, 'M');
  qr.addData(link);
  qr.make();
  qrInfo = { qr, amount, ref };
  $('#qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  $<HTMLInputElement>('#utr').value = payment!.utr ?? '';
  $('#switch').hidden = !!payment!.utr;
  setupLater();
  show('pay');
}

// ── Pay later: the player picks a date, from today up to the payment deadline ──
const istDay = (ms: number) => new Date(ms + 5.5 * 3600e3).toISOString().slice(0, 10); // YYYY-MM-DD in India
const dayLabel = (d: string) => new Date(`${String(d).slice(0, 10)}T00:00:00+05:30`).toLocaleDateString(`${lang}-IN`, { day: 'numeric', month: 'short', year: 'numeric' });
const lastPayDay = () => { const end = tournament?.pay_closes_at ?? tournament?.reg_closes_at; return end ? istDay(Date.parse(end)) : ''; };

function setupLater() {
  const input = $<HTMLInputElement>('#pay_by');
  input.min = istDay(Date.now());
  input.max = lastPayDay();
  input.value = payment?.pay_by ? String(payment.pay_by).slice(0, 10) : '';
  const note = $('#later-note');
  note.hidden = !payment?.pay_by;
  if (payment?.pay_by) note.textContent = L.payBySet(dayLabel(payment.pay_by));
  $('#later-form').hidden = true;
  $('#later-btn').hidden = !!payment?.utr;
}

$('#later-btn').addEventListener('click', () => {
  $('#later-btn').hidden = true;
  $('#later-form').hidden = false;
  $('#pay_by').focus();
});

$<HTMLFormElement>('#later-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  say(null);
  const input = $<HTMLInputElement>('#pay_by');
  const d = input.value;
  const ok = !!d && d >= input.min && (!input.max || d <= input.max);
  fieldError('pay_by', ok ? '' : L.payByErr(input.max ? dayLabel(input.max) : '—'));
  if (!ok || !payment) return;
  const btn = $<HTMLButtonElement>('#later-save');
  busy(btn, true, L.saving);
  const { data, error } = await sb.from('payments').update({ pay_by: d }).eq('id', payment.id).select().single();
  busy(btn, false, '');
  if (error) return say(friendly(error.message));
  payment = data;
  showLater(data);
});

// Undo the unpaid choice (payment, and the team if captain) and go back to choosing.
$('#switch').addEventListener('click', async () => {
  say(null);
  if (payment && !payment.utr) {
    const { error } = await sb.from('payments').delete().eq('id', payment.id);
    if (error) return say(error.message);
    payment = null;
  }
  if (team) {
    const { error } = await sb.from('teams').delete().eq('id', team.id);
    if (error) return say(L.removeTeamFail);
    team = null;
  }
  $<HTMLInputElement>('#team_name').value = '';
  showChoose();
});

// Save the QR as a picture (QR + amount + reference) so it can be scanned from the gallery inside a UPI app.
$('#save-qr').addEventListener('click', async () => {
  if (!qrInfo) return;
  const { qr, amount, ref } = qrInfo, n = qr.getModuleCount(), cell = 12, pad = 4 * cell, size = n * cell + pad * 2;
  const c = document.createElement('canvas');
  c.width = size; c.height = size + 90;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (qr.isDark(r, k)) g.fillRect(pad + k * cell, pad + r * cell, cell, cell);
  g.textAlign = 'center';
  g.font = 'bold 34px sans-serif'; g.fillText(`₹${amount} · ${ref}`, size / 2, size + 20);
  g.font = '24px sans-serif'; g.fillText(settings.upi_vpa, size / 2, size + 60);
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'));
  if (!blob) return;
  const file = new File([blob], `${ref}-upi-qr.png`, { type: 'image/png' });
  // phones: share sheet (Save image, or straight into a UPI app); computers: download
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] }).catch(() => {});
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: file.name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});

const copyVpa = async () => {
  await navigator.clipboard?.writeText(settings.upi_vpa).catch(() => {});
  $('#copy-vpa').textContent = R.copied;
};
$('#copy-vpa').addEventListener('click', copyVpa);

// "Open UPI app": copy our UPI ID, then pick the app. Each opens on its own home screen (no payment pre-filled),
// because some apps refuse pre-filled payments to a personal UPI ID; the member pastes the ID and pays.
const APPS: Record<string, [pkg: string, ios: string]> = {
  gpay: ['com.google.android.apps.nbu.paisa.user', 'gpay://'],
  phonepe: ['com.phonepe.app', 'phonepe://'],
  paytm: ['net.one97.paytm', 'paytmmp://'],
};
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
document.querySelectorAll<HTMLAnchorElement>('.upi-app').forEach((a) => {
  const [pkg, iosUrl] = APPS[a.dataset.app!];
  a.href = ios ? iosUrl
    : `intent://#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=${pkg};S.browser_fallback_url=${encodeURIComponent(`https://play.google.com/store/apps/details?id=${pkg}`)};end`;
});
$('#upi-open').addEventListener('click', async () => {
  await copyVpa();
  const btn = $('#upi-open'), list = $('#upi-apps');
  list.hidden = !list.hidden;
  btn.setAttribute('aria-expanded', String(!list.hidden));
});

$<HTMLFormElement>('#utr-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  say(null);
  const utr = normalizeUtr($<HTMLInputElement>('#utr').value);
  fieldError('utr', utr ? '' : L.utrErr);
  if (!utr || !payment) return;
  const btn = $<HTMLButtonElement>('#utr-save');
  busy(btn, true, L.submitting);
  const { data, error } = await sb.from('payments').update({ utr }).eq('id', payment.id).select();
  busy(btn, false, '');
  if (error?.code === '23505') return fieldError('utr', L.utrUsed);
  if (error) return say(error.message);
  if (!data?.length) return say(L.locked);
  await route();
});

// ── Waiting / done ──
function showWait(p: Row) {
  payment = p;
  setText('[data-utr]', p.utr);
  show('wait');
}
$('#edit-utr').addEventListener('click', () => payment && showPay(payment));

function showLater(p: Row) {
  payment = p;
  $<HTMLImageElement>('[data-view="later"] [data-photo]').src = profile.photo_url ?? '';
  setText('[data-name]', profile.full_name);
  setText('[data-size]', profile.tshirt_size ?? '—');
  setText('[data-role-line]', team ? `${R.captainOf} · ${team.name}` : R.registered);
  $('#later-due').textContent = L.laterDue(`₹${Number(p.amount)}`, dayLabel(p.pay_by));
  show('later');
}
$('#pay-now').addEventListener('click', () => showPay(payment));

function showDone() {
  $<HTMLImageElement>('[data-view="done"] [data-photo]').src = profile.photo_url ?? '';
  setText('[data-name]', profile.full_name);
  setText('[data-size]', profile.tshirt_size ?? '—');
  setText('[data-role-line]', team ? `${R.captainOf} · ${team.name}` : R.registered);
  if (team) setText('[data-done-next]', R.doneNextCaptain);
  show('done');
}

// ── Start ──
const back = new URLSearchParams(`${location.search}&${location.hash.slice(1)}`);
const oauthError = back.get('error_description');
if (oauthError) {
  say(friendly(oauthError));
  history.replaceState(null, '', location.pathname);
}
// Token refreshes also fire events — only re-route when the signed-in user actually changes.
let routedFor: string | null = null;
sb.auth.onAuthStateChange((event, session) => {
  const id = session?.user.id ?? '';
  if (event !== 'INITIAL_SESSION' && id === routedFor) return;
  routedFor = id;
  setTimeout(() => route().catch((e) => { say(String(e?.message ?? e)); show('signin'); }), 0);
});
