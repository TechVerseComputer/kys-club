// Pure helpers for the admin dashboard — unit-tested in tests/register.test.mjs.
import { profileComplete } from './register.ts';

type Row = Record<string, any>;
export type Status = { label: string; tone: 'ok' | 'wait' | 'bad' | '' };

/** Where a person is in registration, from their profile and their payments (newest first). */
export function playerStatus(p: Row, pays: Row[]): Status {
  if (p.reg_paid) return { label: 'Registered', tone: 'ok' };
  const open = pays.find((x) => x.status === 'pending');
  if (open?.utr) return { label: 'To verify', tone: 'wait' };
  if (open?.pay_by) return { label: `Pays by ${new Date(`${String(open.pay_by).slice(0, 10)}T00:00:00+05:30`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`, tone: '' };
  if (open) return { label: 'Paying', tone: '' };
  if (pays[0]?.status === 'rejected') return { label: 'Rejected', tone: 'bad' };
  return profileComplete(p) ? { label: 'Not paid', tone: '' } : { label: 'Details incomplete', tone: '' };
}

/** CSV that opens cleanly in Excel / Google Sheets. Text starting with = + - @ is prefixed so it can't run as a formula. */
export function toCsv(rows: (string | number | null | undefined)[][]): string {
  const cell = (v: unknown) => {
    let s = String(v ?? '');
    if (/^[=+\-@]/.test(s) && !/^\+\d+$/.test(s)) s = `'${s}`; // keep +91 phone numbers as they are
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n');
}

/** ISO time → value for <input type="datetime-local">, always in India time (IST). */
export const toIstInput = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('sv-SE', { timeZone: 'Asia/Kolkata' }).slice(0, 16).replace(' ', 'T') : '';

/** <input type="datetime-local"> value (IST) → ISO string, or null when empty. */
export const fromIstInput = (v: string) => (v ? new Date(`${v}:00+05:30`).toISOString() : null);

/** Every team plays every other team once (circle method, so teams get breaks between games where possible). */
/** Match-day timetable in minutes after 9:00 AM: group games 65 min apart, then the Eliminator,
 *  then the Final 75 min later. With 4 teams (6 group games) the final starts 4:45 PM and ends about 6 PM. */
export function dayPlan(groupGames: number) {
  const group = Array.from({ length: groupGames }, (_, i) => i * 65);
  const eliminator = groupGames * 65;
  return { group, eliminator, final: eliminator + 75 };
}

export function roundRobin<T>(teams: T[]): [T, T][] {
  const t: (T | null)[] = teams.length % 2 ? [...teams, null] : [...teams];
  const n = t.length, out: [T, T][] = [];
  for (let r = 0; r < n - 1; r++) {
    for (let i = 0; i < n / 2; i++) {
      const a = t[i], b = t[n - 1 - i];
      if (a !== null && b !== null) out.push(r % 2 ? [b, a] : [a, b]);
    }
    t.splice(1, 0, t.pop()!); // rotate all but the first
  }
  return out;
}

export type Stage = { key: string; title: string; detail: string; state: 'done' | 'now' | 'next' };
/**
 * Tournament flow chart: each stage is done, happening now, or still to come.
 * The first stage that isn't done is "now".
 */
export function flowStages(x: {
  now: number; regCloses: string; payCloses: string | null; selectionAt: string | null; venue: string | null;
  registered: number; toVerify: number; teams: number; placed: number; squadsReady: boolean;
  league: { total: number; done: number }; final: { exists: boolean; done: boolean; result: string | null }; champion: string | null;
}): Stage[] {
  const past = (iso: string | null) => !!iso && x.now > Date.parse(iso);
  const raw: [string, string, string, boolean][] = [
    ['reg', 'Registration', `${x.registered} registered · ${x.teams} teams`, past(x.regCloses)],
    ['pay', 'Payments', x.toVerify ? `${x.toVerify} to verify` : 'All checked', past(x.payCloses ?? x.regCloses) && !x.toVerify],
    ['select', 'Player selection', x.selectionAt ? `Rating + lucky draw${x.venue ? ` · ${x.venue}` : ''}` : 'Date not set', past(x.selectionAt)],
    ['squads', 'Squads', `${x.placed} players placed`, x.squadsReady],
    ['league', 'Group stage', x.league.total ? `${x.league.done} of ${x.league.total} played` : 'Fixtures not created', !!x.league.total && x.league.done === x.league.total],
    ['final', 'Final', x.final.exists ? (x.final.result ?? '1st v Eliminator winner') : '1st v Eliminator winner', x.final.done],
    ['champion', 'Champion', x.champion ?? 'To be decided', !!x.champion],
  ];
  const firstOpen = raw.findIndex((r) => !r[3]);
  return raw.map(([key, title, detail, done], i) => ({ key, title, detail, state: done ? 'done' : i === firstOpen ? 'now' : 'next' }));
}
