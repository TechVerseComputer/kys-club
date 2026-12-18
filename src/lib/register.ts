// Pure helpers for registration — no DOM or network, so they're unit-tested in tests/register.test.mjs.

/** Indian mobile → +91XXXXXXXXXX, or null if it isn't a valid 10-digit mobile number. */
export function normalizePhone(input: string): string | null {
  const d = input.replace(/[\s\-()]/g, '').replace(/^(\+?91|0)(?=\d{10}$)/, '');
  return /^[6-9]\d{9}$/.test(d) ? `+91${d}` : null;
}

/** What the mobile box may hold while typing: digits only, at most 10; a pasted +91 / 0 prefix is dropped. */
export function phoneDigits(input: string): string {
  const d = input.replace(/\D/g, '');
  return (d.length > 10 ? d.replace(/^(91|0)/, '') : d).slice(0, 10);
}

/** UPI transaction ID (UTR): letters/digits only, 6–35 long (matches the DB check). */
export function normalizeUtr(input: string): string | null {
  const u = input.replace(/\s/g, '').toUpperCase();
  return /^[A-Z0-9]{6,35}$/.test(u) ? u : null;
}

/** Payment reference shown to the payer and put in the UPI note, e.g. KYS-REG-42. */
export const payRef = (id: number, purpose: string) => `KYS-${purpose === 'team_entry' ? 'TEAM' : 'REG'}-${id}`;

/** upi:// deep link that opens any UPI app with payee, amount and note filled in. */
/** Open UPI QR: only who to pay. The member types the amount (and the reference in the note) in their app. */
export function upiLink(vpa: string, name: string): string {
  const q = new URLSearchParams({ pa: vpa, pn: name, cu: 'INR' });
  return `upi://pay?${q.toString().replace(/\+/g, '%20')}`;
}

/** A profile can pay once every required field and the T&C are in (mirrors profile_complete() in SQL). */
/** Players an admin added without Gmail (docs/migrations/015): they can't sign in, and the photo is optional. */
export const isOffline = (p: Record<string, unknown>) => String(p.email ?? '').endsWith('@kysc.invalid');
export const profileComplete = (p: Record<string, unknown>) =>
  ['full_name', 'phone', 'photo_url', 'tshirt_size', 'terms_accepted_at'] /* flat no. is optional */.every((k) => !!p[k] || (k === 'photo_url' && isOffline(p)));

/** A moment shown in India time, e.g. "Sun, 24 Jan, 7:00 pm". */
export const istWhen = (iso: string, locale = 'en-IN') =>
  new Date(iso).toLocaleString(locale, { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
