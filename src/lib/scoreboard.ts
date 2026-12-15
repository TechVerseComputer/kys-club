// HTML for match cards, the tournament road and the points table. Shared by /live/ and /me/.
import { goesThrough, isGroup, overs } from './score';

type Row = Record<string, any>;
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : 'Time to be announced');
const scoreOf = (m: Row, s: 'a' | 'b') => (m[`balls_${s}`] || m[`runs_${s}`] || m[`wkts_${s}`] ? `${m[`runs_${s}`]}/${m[`wkts_${s}`]} <small>(${overs(m[`balls_${s}`])})</small>` : '');

export function matchCard(m: Row, teams: Map<number, string>) {
  const side = (s: 'a' | 'b') => `<span class="tm${m.winner === m[`team_${s}`] ? ' win' : ''}"><span>${esc(teams.get(m[`team_${s}`]))}</span><span class="num">${scoreOf(m, s)}</span></span>`;
  const foot = m.status === 'completed' ? esc(m.result) : m.status === 'live' ? '<span class="livedot">LIVE</span>' : m.status === 'abandoned' ? 'No result' : when(m.starts_at);
  return `<a class="mrow${m.status === 'live' ? ' is-live' : ''}" href="/live/?m=${m.id}"><span class="head"><span>${esc(m.round ?? '')}</span><span>${m.overs} overs</span></span>${side('a')}${side('b')}<span class="foot">${foot}</span></a>`;
}

// Group stage → Eliminator → Final → Champion. Ties in a knockout: fewer wickets lost, then coin toss (goesThrough).
export function roadHtml(ms: Row[], teams: Map<number, string>) {
  if (!ms.length) return '';
  const isFinal = (m: Row) => /^\s*final\s*$/i.test(m.round ?? ''); // not semi/quarter-finals
  const fin = ms.find(isFinal), elim = ms.find((m) => /eliminator/i.test(m.round ?? ''));
  const league = ms.filter((m) => /^\s*(league|group)/i.test(m.round ?? 'league'));
  const over = (m?: Row) => !!m && (m.status === 'completed' || m.status === 'abandoned');
  const done = league.filter(over).length;
  const vs = (m: Row) => `${teams.get(m.team_a)} v ${teams.get(m.team_b)}`;
  const champ = over(fin) ? (goesThrough(fin!) ? teams.get(goesThrough(fin!)!) : 'Coin toss') : null;
  const step = (label: string, value: string, cls: string) => `<li class="${cls}"><small>${label}</small><b>${esc(value)}</b></li>`;
  return step(league.some((m) => isGroup(m.round)) ? 'Group stage' : 'League', `${done} of ${league.length} played`, elim || fin ? '' : 'now') +
    step('Eliminator', elim ? vs(elim) : '2nd v 3rd', elim && !over(elim) ? 'now' : '') +
    step('Final', fin ? vs(fin) : '1st v Eliminator winner', fin && !over(fin) ? 'now' : '') +
    step('Champion', champ ?? '?', champ ? 'won' : '');
}

export function tableHtml(rows: Row[], mine?: number | null) {
  const t = [...rows].sort((a, b) => b.pts - a.pts || Number(b.nrr ?? -99) - Number(a.nrr ?? -99));
  return t.length
    ? `<table><thead><tr><th>Team</th><th>P</th><th>W</th><th>L</th><th>Pts</th><th>NRR</th></tr></thead><tbody>${t
        .map((r) => `<tr${r.team_id === mine ? ' class="mine"' : ''}><td><b>${esc(r.name)}</b></td><td>${r.played}</td><td>${r.won}</td><td>${r.lost}</td><td><b>${r.pts}</b></td><td>${r.nrr == null ? '–' : Number(r.nrr).toFixed(3)}</td></tr>`).join('')}</tbody></table>`
    : '<p class="empty">Teams will appear here soon.</p>';
}
