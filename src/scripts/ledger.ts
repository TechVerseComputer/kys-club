// Club ledger page: rows from ledger_book() (paid members only), oldest first, with a running balance.
import { sb } from '../lib/supabase';
import { esc } from '../lib/scoreboard';

type Row = Record<string, any>;
const $ = (sel: string) => document.querySelector<HTMLElement>(sel)!;
const show = (v: string) => document.querySelectorAll<HTMLElement>('[data-view]').forEach((el) => (el.hidden = el.dataset.view !== v));
const rs = (n: number) => `${n < 0 ? '−' : ''}₹${Math.abs(n).toLocaleString('en-IN')}`;
const day = (d: string) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });

async function load() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return location.replace('/me/?signin');
  const { data, error } = await sb.rpc('ledger_book');
  if (error) {
    show('');
    $('#alert').hidden = false;
    $('#alert').textContent = /Only members who have paid/.test(error.message)
      ? 'The club ledger opens once the committee approves your payment.' : `Could not load the ledger: ${error.message}`;
    return;
  }
  const rows: Row[] = data ?? [];
  let bal = 0, cr = 0, db = 0;
  $('#lg-rows').innerHTML = rows.length ? rows.map((x) => {
    const i = Number(x.in), o = Number(x.out);
    bal += i - o; cr += i; db += o;
    const detail = i
      ? `<b>${esc(x.what)}: ${esc(x.who ?? '')}</b><small>${x.team ? `${esc(x.team)} · ` : ''}${esc(x.how ?? '')}</small>`
      : `<b>${esc(x.what)}</b>${x.who ? `<small>Paid to ${esc(x.who)}</small>` : ''}`;
    return `<tr><td class="d">${day(x.at)}</td><td>${detail}</td><td class="r cr">${i ? rs(i) : ''}</td><td class="r db">${o ? rs(o) : ''}</td><td class="r">${rs(bal)}</td></tr>`;
  }).join('') : '<tr><td colspan="5" class="muted">Nothing yet. Approved payments and expenses appear here.</td></tr>';
  $('#lg-foot').innerHTML = `<tr><td></td><td>Total</td><td class="r cr">${rs(cr)}</td><td class="r db">${rs(db)}</td><td class="r">${rs(bal)}</td></tr>`;
  $('#lg-sum').innerHTML = [['in', 'Credit (in)', cr], ['out', 'Debit (out)', db], ['bal', 'Balance', cr - db]]
    .map(([c, k, v]) => `<div class="${c}"><dt>${k}</dt><dd>${rs(Number(v))}</dd></div>`).join('');
  show('book');
}
load().catch((e) => { show(''); $('#alert').hidden = false; $('#alert').textContent = String(e?.message ?? e); });
