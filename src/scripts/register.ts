// Player registration flow: sign in → profile → pay (UPI + UTR) → wait for admin → done.
// Every rule is also enforced by the database (docs/03-schema.sql); checks here are for friendly messages.
import qrcode from 'qrcode-generator';
import { sb } from '../lib/supabase';
import { compressPhoto } from '../lib/photo';
import { normalizePhone, normalizeUtr, payRef, profileComplete, upiLink } from '../lib/register';

type Row = Record<string, any>;
const STEP = { loading: 0, signin: 0, profile: 1, pay: 2, wait: 2, blocked: 2, done: 3 } as const;
type View = keyof typeof STEP;

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const setText = (sel: string, text: string) => document.querySelectorAll(sel).forEach((e) => (e.textContent = text));
const alertBox = $('#alert');

let uid = '';
let profile: Row = {};
let settings: Row = {};
let payment: Row | null = null;
let newPhoto: Blob | null = null;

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
    ? 'Only personal Gmail accounts (@gmail.com) can register. Please sign in with your Gmail.'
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

// ── Router: decides the step from what's in the database ──
async function route() {
  const { data: { session } } = await sb.auth.getSession();
  uid = session?.user.id ?? '';
  if (!session) return show('signin');

  const [p, s] = await Promise.all([
    sb.from('profiles').select('*').eq('id', uid).single(),
    sb.from('club_settings').select('club_name, upi_vpa').single(),
  ]);
  if (p.error || !p.data) { say('Could not load your profile. Please refresh the page.'); return show('signin'); }
  profile = p.data;
  settings = s.data ?? {};
  setText('[data-email]', profile.email);

  if (profile.reg_paid) return showDone();
  if (!profileComplete(profile)) return showProfile();

  const { data: pays } = await sb.from('payments').select('*')
    .eq('purpose', 'player_registration').order('id', { ascending: false });
  const open = pays?.find((x) => x.status !== 'rejected') ?? null;
  const rejected = pays?.find((x) => x.status === 'rejected');
  if (open?.utr) return showWait(open);
  return showPay(open, rejected);
}

// ── 1 · Sign in ──
$('#google').addEventListener('click', async () => {
  const { error } = await sb.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: `${location.origin}/register/`, queryParams: { prompt: 'select_account' } },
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
  $('#photo-btn').textContent = 'Change photo';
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
    ['photo', !newPhoto && !profile.photo_url ? 'Please add a clear photo of your face.' : ''],
    ['full_name', name.length < 3 ? 'Enter your full name.' : ''],
    ['phone', !phone ? 'Enter a valid 10-digit Indian mobile number.' : ''],
    ['flat_no', !flat ? 'Enter your flat or house number.' : ''],
    ['tshirt_size', !size ? 'Choose your T-shirt size.' : ''],
    ['terms', !terms ? 'Please accept the terms & conditions to continue.' : ''],
  ];
  errors.forEach(([id, msg]) => fieldError(id, msg));
  const first = errors.find(([, m]) => m);
  if (first) { (document.getElementById(first[0]) ?? $(`#err-${first[0]}`)).focus?.(); return; }

  const btn = $<HTMLButtonElement>('#save');
  busy(btn, true, 'Saving…');
  try {
    let photo_url = profile.photo_url;
    if (newPhoto) {
      const path = `${uid}/${Date.now()}.${newPhoto.type === 'image/webp' ? 'webp' : 'jpg'}`;
      const up = await sb.storage.from('avatars').upload(path, newPhoto, { contentType: newPhoto.type, cacheControl: '31536000' });
      if (up.error) throw new Error(`Photo upload failed: ${up.error.message}`);
      photo_url = sb.storage.from('avatars').getPublicUrl(path).data.publicUrl;
      newPhoto = null;
    }
    const { error } = await sb.from('profiles').update({
      full_name: name, phone, flat_no: flat, tshirt_size: size, photo_url,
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

// ── 3 · Pay ──
async function showPay(open: Row | null, rejected?: Row) {
  if (!settings.upi_vpa || settings.upi_vpa === 'change-me@upi') {
    setText('[data-blocked-title]', 'Payments open soon');
    setText('[data-blocked-text]', "Your details are saved. We'll switch on payments shortly — come back to this page to pay.");
    return show('blocked');
  }
  payment = open;
  if (!payment) {
    // amount is set by the database trigger from club_settings, never by the browser
    const { data, error } = await sb.from('payments').insert({ purpose: 'player_registration' }).select().single();
    if (error) {
      setText('[data-blocked-title]', 'Payment not needed');
      setText('[data-blocked-text]', friendly(error.message));
      return show('blocked');
    }
    payment = data;
  }
  const rej = $('#rejected');
  rej.hidden = !rejected || !!open;
  if (rejected) rej.textContent = `Your earlier payment (UTR ${rejected.utr ?? '—'}) wasn't approved${rejected.note ? `: ${rejected.note}` : ''}. Please pay again or contact the organisers.`;

  const amount = Number(payment!.amount);
  const ref = payRef(payment!.id, payment!.purpose);
  const link = upiLink(settings.upi_vpa, settings.club_name ?? 'KYS Club', amount, ref);
  setText('[data-amount]', String(amount));
  setText('[data-vpa]', settings.upi_vpa);
  setText('[data-ref]', ref);
  $<HTMLAnchorElement>('#upi-btn').href = link;
  const qr = qrcode(0, 'M');
  qr.addData(link);
  qr.make();
  $('#qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  $<HTMLInputElement>('#utr').value = payment!.utr ?? '';
  show('pay');
}

$('#copy-vpa').addEventListener('click', async (e) => {
  await navigator.clipboard?.writeText(settings.upi_vpa);
  (e.target as HTMLElement).textContent = 'Copied';
});

$<HTMLFormElement>('#utr-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  say(null);
  const utr = normalizeUtr($<HTMLInputElement>('#utr').value);
  fieldError('utr', utr ? '' : 'Enter the UTR exactly as shown in your UPI app (letters and numbers only).');
  if (!utr || !payment) return;
  const btn = $<HTMLButtonElement>('#utr-save');
  busy(btn, true, 'Submitting…');
  const { data, error } = await sb.from('payments').update({ utr }).eq('id', payment.id).select();
  busy(btn, false, '');
  if (error?.code === '23505') return fieldError('utr', 'This UTR has already been used. Check you copied your own transaction ID.');
  if (error) return say(error.message);
  if (!data?.length) return say('This payment can no longer be changed. Refresh the page to see its status.');
  await route();
});

// ── Waiting / done ──
function showWait(p: Row) {
  payment = p;
  setText('[data-utr]', p.utr);
  show('wait');
}
$('#edit-utr').addEventListener('click', () => payment && showPay(payment));

function showDone() {
  $<HTMLImageElement>('[data-photo]').src = profile.photo_url ?? '';
  setText('[data-name]', profile.full_name);
  setText('[data-size]', profile.tshirt_size ?? '—');
  show('done');
}

// ── Start ──
const back = new URLSearchParams(`${location.search}&${location.hash.slice(1)}`);
const oauthError = back.get('error_description');
if (oauthError) {
  say(friendly(oauthError));
  history.replaceState(null, '', location.pathname);
}
// Supabase calls this on load (INITIAL_SESSION), after Google redirects back, and on sign-out.
// Run route() outside the callback, as supabase-js recommends.
// Token refreshes also fire events — only re-route when the signed-in user actually changes.
let routedFor: string | null = null;
sb.auth.onAuthStateChange((event, session) => {
  const id = session?.user.id ?? '';
  if (event !== 'INITIAL_SESSION' && id === routedFor) return;
  routedFor = id;
  setTimeout(() => route().catch((e) => { say(String(e?.message ?? e)); show('signin'); }), 0);
});
