// My profile: photo (changed here), details, the signed-in Gmail, and the member's own payments (RLS shows only theirs).
import { sb } from '../lib/supabase';
import { compressPhoto } from '../lib/photo';
import { esc } from '../lib/scoreboard';
import { isOffline, payRef } from '../lib/register';

type Row = Record<string, any>;
const $ = (sel: string) => document.querySelector<HTMLElement>(sel)!;
const say = (msg: string | null) => { $('#alert').hidden = !msg; $('#alert').textContent = msg ?? ''; };
const show = (v: string) => document.querySelectorAll<HTMLElement>('[data-view]').forEach((el) => (el.hidden = el.dataset.view !== v));
const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
let uid = '';

function setPhoto(url: string | null, name: string) {
  const img = $('#pf-photo') as HTMLImageElement;
  const initial = () => { img.hidden = true; $('#pf-initial').textContent = (name.trim()[0] ?? '?').toUpperCase(); };
  img.onerror = initial; // a photo that won't load shows the initial instead
  if (!url) return initial();
  img.src = url; img.hidden = false;
  $('#pf-initial').textContent = '';
}

async function load() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return location.replace('/me/?signin');
  uid = session.user.id;
  const [p, pays] = await Promise.all([
    sb.from('profiles').select('full_name, email, phone, flat_no, tshirt_size, photo_url, reg_paid, terms_accepted_at, created_at').eq('id', uid).single(),
    sb.from('payments').select('id, purpose, amount, method, utr, status, pay_by, note, created_at, verified_at').eq('payer_id', uid).order('id', { ascending: false }),
  ]);
  if (p.error) { say(`Could not load your profile: ${p.error.message}`); return show('home'); }
  const me = p.data;
  const name = me.full_name || 'Player';
  $('#pf-name').textContent = name;
  $('#pf-email').textContent = isOffline(me) ? 'No Gmail · added by the committee' : (session.user.email ?? me.email ?? '');
  setPhoto(me.photo_url, name);

  const rows: [string, string][] = [
    ['Status', me.reg_paid ? '✓ Registered' : 'Not registered yet'],
    ['Mobile', me.phone ?? '—'],
    ['Flat', me.flat_no ?? '—'],
    ['T-shirt', me.tshirt_size ?? '—'],
    ['Member since', me.created_at ? day(me.created_at) : '—'],
  ];
  $('#pf-details').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('');

  const list: Row[] = pays.data ?? [];
  const what = (x: Row) => (x.purpose === 'team_entry' ? 'Team entry fee' : 'Player fee');
  const how = (x: Row) => (x.method === 'cash' ? 'Cash' : 'UPI');
  const tag = (x: Row) => x.status === 'verified' ? '<span class="tag ok">Paid ✓</span>'
    : x.status === 'rejected' ? '<span class="tag no">Rejected</span>'
    : x.utr ? '<span class="tag wait">Being checked</span>' : '<span class="tag wait">Not paid yet</span>';
  $('#pf-pays').innerHTML = list.length
    ? `<ul class="pays">${list.map((x) => `<li><b>${what(x)}</b><span class="amt">₹${Number(x.amount)}</span>
        <span class="meta">${tag(x)} ${day(x.verified_at ?? x.created_at)} · ${how(x)} · Ref ${esc(payRef(x.id, x.purpose))}${x.utr ? ` · UTR ${esc(x.utr)}` : ''}${x.status === 'rejected' && x.note ? ` · ${esc(x.note)}` : ''}</span></li>`).join('')}</ul>`
    : '<p class="empty">No payments yet. <a href="/register/">Register</a></p>';
  show('home');
}

$('#pf-file').addEventListener('change', async (e) => {
  const input = e.target as HTMLInputElement, file = input.files?.[0];
  input.value = '';
  if (!file) return;
  const msg = $('#pf-photo-msg');
  msg.textContent = 'Uploading…';
  try {
    const photo = await compressPhoto(file);
    const path = `${uid}/${Date.now()}.${photo.type === 'image/webp' ? 'webp' : 'jpg'}`;
    const up = await sb.storage.from('avatars').upload(path, photo, { contentType: photo.type, cacheControl: '31536000' });
    if (up.error) throw up.error;
    const url = sb.storage.from('avatars').getPublicUrl(path).data.publicUrl;
    const { error } = await sb.from('profiles').update({ photo_url: url }).eq('id', uid);
    if (error) throw error;
    setPhoto(url, $('#pf-name').textContent ?? '');
    msg.textContent = 'Photo updated.';
  } catch (err: any) {
    msg.textContent = '';
    say(`Could not change the photo: ${err?.message ?? err}`);
  }
});

$('#pf-signout').addEventListener('click', async () => { await sb.auth.signOut(); location.href = '/'; });

load().catch((e) => { say(String(e?.message ?? e)); show('home'); });
