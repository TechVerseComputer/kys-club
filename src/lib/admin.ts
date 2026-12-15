// Pure helpers for the admin dashboard — unit-tested in tests/register.test.mjs.
import { profileComplete } from './register.ts';

type Row = Record<string, any>;
export type Status = { label: string; tone: 'ok' | 'wait' | 'bad' | '' };

/** Where a person is in registration, from their profile and their payments (newest first). */
export function playerStatus(p: Row, pays: Row[]): Status {
  if (p.reg_paid) return { label: 'Registered', tone: 'ok' };
  const open = pays.find((x) => x.status === 'pending');
  if (open?.utr) return { label: 'To verify', tone: 'wait' };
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
