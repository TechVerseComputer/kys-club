// Reminders on every page for a signed-in member who isn't registered yet:
// - started but not paid: a slim banner always, plus a popup at most once a day;
// - registration not finished (details or player/captain choice missing): a popup once after each sign-in. Text comes from <template id="pay-remind"> in Base.astro.
import { sb } from '../lib/supabase';

const tpl = document.querySelector<HTMLTemplateElement>('#pay-remind')!;
const d = tpl.dataset;
const KEY = 'kys-remind-day';

async function check() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return;
  const { data: me } = await sb.from('profiles').select('reg_paid').eq('id', session.user.id).single();
  if (!me || me.reg_paid) return;
  const { data: p } = await sb.from('payments').select('amount, pay_by, utr, status')
    .eq('payer_id', session.user.id).eq('status', 'pending').order('id', { ascending: false }).limit(1).maybeSingle();
  if (!p) return finish(`${session.user.id}:${session.user.last_sign_in_at ?? ''}`);
  if (p.utr) return; // paid, waiting for the committee to check it
  const amt = `₹${Number(p.amount)}`;
  const due = p.pay_by ? new Date(`${String(p.pay_by).slice(0, 10)}T00:00:00+05:30`) : null;
  const when = due ? due.toLocaleDateString(`${document.documentElement.lang}-IN`, { day: 'numeric', month: 'short' }) : '';
  const over = !!due && Date.now() > due.getTime() + 864e5;
  const msg = (over ? d.over! : due ? d.due! : d.soon!).replace('{amt}', amt).replace('{date}', when);

  const bar = document.createElement('div');
  bar.className = `pay-bar${over ? ' over' : ''}`;
  bar.setAttribute('role', 'status');
  bar.innerHTML = `<span></span><a href="${d.href}">${d.pay}</a>`;
  bar.querySelector('span')!.textContent = msg;
  document.body.append(bar);

  const today = new Date().toDateString();
  if (localStorage.getItem(KEY) === today && !over) return;
  localStorage.setItem(KEY, today);
  popup(d.title!, msg, d.href!, d.pay!);
}
function popup(title: string, msg: string, href: string, btn: string) {
  const dlg = document.createElement('dialog');
  dlg.className = 'pay-pop';
  dlg.innerHTML = `<p class="t"></p><p class="m"></p><div><a class="btn btn-primary" href="${href}"></a><button type="button" class="btn btn-ghost"></button></div>`;
  dlg.querySelector('.t')!.textContent = title;
  dlg.querySelector('.m')!.textContent = msg;
  dlg.querySelector('a')!.textContent = btn;
  dlg.querySelector('button')!.textContent = d.later!;
  dlg.querySelector('button')!.addEventListener('click', () => dlg.close());
  document.body.append(dlg);
  setTimeout(() => dlg.showModal(), 1200);
}

// once per sign-in: the key changes every time the member signs in again
function finish(signIn: string) {
  const key = `kys-finish:${signIn}`;
  if (localStorage.getItem(key)) return;
  Object.keys(localStorage).filter((k) => k.startsWith('kys-finish:')).forEach((k) => localStorage.removeItem(k));
  localStorage.setItem(key, '1');
  popup(d.ftitle!, d.finish!, d.fhref!, d.fbtn!);
}

check().catch(() => {}); // a reminder must never break the page
