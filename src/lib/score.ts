// Cricket scoring maths, shared by the scorer screen, the live page and the admin stats.
// Pure functions over the `deliveries` rows of one match. Unit-tested in tests/score.test.mjs.
// The database (record_ball / recalc_match) is the source of truth for totals and the result;
// this file adds what the screens need on top: who is on strike, scorecards, labels, commentary.

export type Extra = 'wide' | 'noball' | 'bye' | 'legbye' | null;
export type Ball = {
  id: number; innings: number; over_no: number; ball_no: number;
  striker: string; non_striker: string; bowler: string;
  runs_bat: number; extra_type: Extra; extras: number;
  wicket_type: string | null; dismissed: string | null; fielder: string | null; remark?: string | null;
};
type Name = (id: string | null) => string;

export const WICKETS: Record<string, string> = {
  bowled: 'Bowled', caught: 'Caught', lbw: 'LBW', stumped: 'Stumped', run_out: 'Run out',
  hit_wicket: 'Hit wicket', retired_hurt: 'Retired hurt', retired_out: 'Retired out', obstructing: 'Obstructing the field',
};
/** Wickets that count to the bowler. */
const BOWLER_WICKETS = ['bowled', 'caught', 'lbw', 'stumped', 'hit_wicket'];

export const isLegal = (b: Ball) => b.extra_type === null || b.extra_type === 'bye' || b.extra_type === 'legbye';
export const isOut = (b: Ball) => !!b.wicket_type && b.wicket_type !== 'retired_hurt';
export const total = (b: Ball) => b.runs_bat + b.extras;
/** Legal balls → "3.4" overs. */
/** Who goes through (or wins the final): the winner; if tied or washed out, the side that lost fewer wickets;
 *  still level → null, decided by a coin toss. Null too while the match isn't finished. */
export function goesThrough(m: { status: string; winner: number | null; team_a: number; team_b: number; wkts_a: number; wkts_b: number }) {
  if (m.status !== 'completed' && m.status !== 'abandoned') return null;
  if (m.winner) return m.winner;
  return m.wkts_a === m.wkts_b ? null : m.wkts_a < m.wkts_b ? m.team_a : m.team_b;
}
export const isGroup = (round: string | null) => /^\s*group\b/i.test(round ?? '');

export const overs = (balls: number) => `${Math.floor(balls / 6)}.${balls % 6}`;
/** Runs the batters actually ran (decides who is on strike next). */
export const ranRuns = (b: Ball) =>
  b.extra_type === 'wide' ? b.extras - 1 : b.extra_type === 'bye' || b.extra_type === 'legbye' ? b.extras : b.runs_bat;

/** Short label for the "this over" chips: • 1 4 6 W wd 3wd nb nb+4 2b 1lb. */
export function ballLabel(b: Ball): string {
  if (isOut(b)) return 'W';
  switch (b.extra_type) {
    case 'wide': return b.extras > 1 ? `${b.extras}wd` : 'wd';
    case 'noball': return b.runs_bat ? `nb+${b.runs_bat}` : 'nb';
    case 'bye': return `${b.extras}b`;
    case 'legbye': return `${b.extras}lb`;
    default: return b.runs_bat ? String(b.runs_bat) : '•';
  }
}

/** Runs, wickets, legal balls and extras of one innings. */
export function summary(balls: Ball[]) {
  const s = { runs: 0, wkts: 0, legal: 0, wd: 0, nb: 0, b: 0, lb: 0 };
  for (const x of balls) {
    s.runs += total(x);
    if (isOut(x)) s.wkts++;
    if (isLegal(x)) s.legal++;
    if (x.extra_type === 'wide') s.wd += x.extras;
    if (x.extra_type === 'noball') s.nb += x.extras;
    if (x.extra_type === 'bye') s.b += x.extras;
    if (x.extra_type === 'legbye') s.lb += x.extras;
  }
  return { ...s, extras: s.wd + s.nb + s.b + s.lb, overs: overs(s.legal) };
}

/**
 * Who should be at the crease for the next ball of this innings.
 * null = the scorer must pick (new batter after a wicket, new bowler after an over).
 */
export function crease(balls: Ball[]) {
  // club rule: no free hit after a no ball
  const last = balls.at(-1);
  if (!last) return { striker: null, nonStriker: null, bowler: null, lastOverBowler: null };
  let s: string | null = last.striker, ns: string | null = last.non_striker;
  if (ranRuns(last) % 2) [s, ns] = [ns, s];
  if (last.wicket_type) { if (s === last.dismissed) s = null; else if (ns === last.dismissed) ns = null; }
  const legal = balls.filter(isLegal).length;
  const overDone = isLegal(last) && legal % 6 === 0;
  if (overDone) [s, ns] = [ns, s];
  return {
    striker: s, nonStriker: ns,
    bowler: overDone ? null : last.bowler,
    lastOverBowler: overDone ? last.bowler : prevOverBowler(balls, last.over_no),
  };
}
const prevOverBowler = (balls: Ball[], over: number) => balls.filter((b) => b.over_no === over - 1).at(-1)?.bowler ?? null;

/** Overs each bowler has started in this innings (for the over limit). */
export function oversByBowler(balls: Ball[]) {
  const m = new Map<string, Set<number>>();
  for (const b of balls) (m.get(b.bowler) ?? m.set(b.bowler, new Set()).get(b.bowler)!).add(b.over_no);
  return new Map([...m].map(([k, v]) => [k, v.size]));
}

/** Balls of the over in progress (or the one just finished, until the next ball is bowled). */
export const thisOver = (balls: Ball[]) => {
  const o = balls.at(-1)?.over_no;
  return o === undefined ? [] : balls.filter((b) => b.over_no === o);
};

/** Wicket types allowed on this kind of ball (international rules). */
export function allowedWickets(extra: Extra): string[] {
  if (extra === 'noball') return ['run_out', 'obstructing', 'retired_hurt', 'retired_out'];
  if (extra === 'wide') return ['stumped', 'run_out', 'hit_wicket', 'obstructing', 'retired_hurt', 'retired_out'];
  if (extra === 'bye' || extra === 'legbye') return ['run_out', 'obstructing', 'retired_hurt', 'retired_out'];
  return Object.keys(WICKETS);
}

/** What the scorer tapped → record_ball() arguments. Throws a readable message on impossible input. */
export function ballArgs(kind: 'run' | 'wide' | 'noball' | 'bye' | 'legbye', runs: number) {
  if (!Number.isInteger(runs) || runs < 0 || runs > 6) throw new Error('Runs must be 0 to 6');
  switch (kind) {
    case 'run': return { p_runs_bat: runs, p_extra_type: null, p_extras: 0 };
    case 'wide': return { p_runs_bat: 0, p_extra_type: 'wide', p_extras: 1 + runs };
    case 'noball': return { p_runs_bat: runs, p_extra_type: 'noball', p_extras: 1 };
    default:
      if (runs < 1) throw new Error('Byes and leg byes need at least 1 run');
      return { p_runs_bat: 0, p_extra_type: kind, p_extras: runs };
  }
}

/** "c Rahul b Amit", "run out (Sam)", "lbw b Amit"… */
export function howOut(b: Ball, name: Name): string {
  const bw = name(b.bowler), f = name(b.fielder);
  switch (b.wicket_type) {
    case 'bowled': return `b ${bw}`;
    case 'caught': return b.fielder === b.bowler ? `c & b ${bw}` : `c ${f} b ${bw}`;
    case 'lbw': return `lbw b ${bw}`;
    case 'stumped': return `st ${f} b ${bw}`;
    case 'hit_wicket': return `hit wicket b ${bw}`;
    case 'run_out': return b.fielder ? `run out (${f})` : 'run out';
    default: return WICKETS[b.wicket_type ?? '']?.toLowerCase() ?? '';
  }
}

export type BatRow = { id: string; runs: number; balls: number; fours: number; sixes: number; out: string | null; sr: string };
/** Batting card in batting order. `out` is the dismissal text, or null when not out. */
export function battingCard(balls: Ball[], name: Name): BatRow[] {
  const rows = new Map<string, BatRow>();
  const row = (id: string) => rows.get(id) ?? rows.set(id, { id, runs: 0, balls: 0, fours: 0, sixes: 0, out: null, sr: '' }).get(id)!;
  for (const b of balls) {
    const s = row(b.striker); row(b.non_striker);
    s.runs += b.runs_bat;
    if (b.extra_type !== 'wide') s.balls++;
    if (b.runs_bat === 4) s.fours++; // shortcut: an all-run 4 counts as a boundary; add a boundary flag if it matters
    if (b.runs_bat === 6) s.sixes++;
    if (b.wicket_type && b.dismissed) row(b.dismissed).out = howOut(b, name);
  }
  return [...rows.values()].map((r) => ({ ...r, sr: r.balls ? ((100 * r.runs) / r.balls).toFixed(1) : '–' }));
}

export type BowlRow = { id: string; balls: number; overs: string; maidens: number; runs: number; wkts: number; wd: number; nb: number; econ: string };
/** Bowling card in bowling order. Byes and leg byes don't count against the bowler. */
export function bowlingCard(balls: Ball[]): BowlRow[] {
  const rows = new Map<string, BowlRow & { perOver: Map<number, { legal: number; runs: number }> }>();
  for (const b of balls) {
    const r = rows.get(b.bowler) ?? rows.set(b.bowler, { id: b.bowler, balls: 0, overs: '', maidens: 0, runs: 0, wkts: 0, wd: 0, nb: 0, econ: '', perOver: new Map() }).get(b.bowler)!;
    const conceded = b.runs_bat + (b.extra_type === 'wide' || b.extra_type === 'noball' ? b.extras : 0);
    const o = r.perOver.get(b.over_no) ?? r.perOver.set(b.over_no, { legal: 0, runs: 0 }).get(b.over_no)!;
    r.runs += conceded; o.runs += conceded;
    if (isLegal(b)) { r.balls++; o.legal++; }
    if (b.wicket_type && BOWLER_WICKETS.includes(b.wicket_type)) r.wkts++;
    if (b.extra_type === 'wide') r.wd++;
    if (b.extra_type === 'noball') r.nb++;
  }
  return [...rows.values()].map(({ perOver, ...r }) => ({
    ...r,
    overs: overs(r.balls),
    maidens: [...perOver.values()].filter((o) => o.legal === 6 && o.runs === 0).length,
    econ: r.balls ? ((6 * r.runs) / r.balls).toFixed(2) : '–',
  }));
}

/** Fall of wickets: "1-12 (Rahul, 2.3)". */
export function fallOfWickets(balls: Ball[], name: Name): string[] {
  let runs = 0, wkts = 0, legal = 0;
  const out: string[] = [];
  for (const b of balls) {
    runs += total(b);
    if (isLegal(b)) legal++;
    if (isOut(b)) out.push(`${++wkts}-${runs} (${name(b.dismissed)}, ${overs(legal)})`);
  }
  return out;
}

/** Ball-by-ball commentary line: "2.3 · Amit to Rahul, FOUR" + remark. Extras share the number of the ball that follows. */
export function commentary(b: Ball, name: Name) {
  const at = `${b.over_no}.${b.ball_no}`;
  let what: string;
  if (b.wicket_type) what = `OUT! ${name(b.dismissed)} ${howOut(b, name)}`;
  else if (b.runs_bat === 6) what = 'SIX';
  else if (b.runs_bat === 4 && !b.extra_type) what = 'FOUR';
  else if (b.extra_type === 'wide') what = b.extras > 1 ? `wide, ${b.extras} runs` : 'wide';
  else if (b.extra_type === 'noball') what = `no ball${b.runs_bat ? `, ${b.runs_bat} off the bat` : ''}`;
  else if (b.extra_type === 'bye') what = `${b.extras} bye${b.extras > 1 ? 's' : ''}`;
  else if (b.extra_type === 'legbye') what = `${b.extras} leg bye${b.extras > 1 ? 's' : ''}`;
  else what = b.runs_bat ? `${b.runs_bat} run${b.runs_bat > 1 ? 's' : ''}` : 'no run';
  return { at, text: `${name(b.bowler)} to ${name(b.striker)}, ${what}`, remark: b.remark ?? null, label: ballLabel(b) };
}

/** Chase maths for the second innings. */
export function chase(target: number, runs: number, legal: number, maxBalls: number) {
  const need = Math.max(target - runs, 0), left = Math.max(maxBalls - legal, 0);
  return { need, left, rrr: left ? ((6 * need) / left).toFixed(2) : '–' };
}
export const runRate = (runs: number, legal: number) => (legal ? ((6 * runs) / legal).toFixed(2) : '0.00');

// ── Points table order (the same everywhere: live page, dashboard, history, admin buttons) ──
// 1. points  2. net run rate (exact, not the rounded 3 decimals)  3. head-to-head group result between the two
// 4. still level: coin toss on the day; `level` marks those rows so admin is asked and fans see why.
type Standing = { team_id: number; pts: number | string; nrr: number | string | null; runs_for?: number | string; balls_for?: number | string; runs_against?: number | string; balls_against?: number | string };
type GameRow = { status: string; round: string | null; team_a: number; team_b: number; winner: number | null };

/** NRR = runs scored per over − runs conceded per over (all out counts the full overs; no-result games left out). */
export function exactNrr(r: Standing): number {
  const bf = Number(r.balls_for ?? 0), ba = Number(r.balls_against ?? 0);
  if (bf > 0 && ba > 0) return (6 * Number(r.runs_for)) / bf - (6 * Number(r.runs_against)) / ba;
  return r.nrr == null ? 0 : Number(r.nrr); // older database without the working columns, or no completed game yet
}

export function rankTable<T extends Standing>(rows: T[], games: GameRow[] = []): (T & { level?: boolean })[] {
  const nrr = new Map(rows.map((r) => [r.team_id, exactNrr(r)]));
  const same = (a: T, b: T) => Number(a.pts) === Number(b.pts) && byNrr(a, b) === 0;
  const byNrr = (a: T, b: T) => { const d = nrr.get(b.team_id)! - nrr.get(a.team_id)!; return Math.abs(d) < 1e-9 ? 0 : d; };
  const h2h = (a: T, b: T) => {
    const g = games.find((m) => m.status === 'completed' && /^\s*(league|group)/i.test(m.round ?? 'league') &&
      ((m.team_a === a.team_id && m.team_b === b.team_id) || (m.team_a === b.team_id && m.team_b === a.team_id)));
    return g?.winner === a.team_id ? -1 : g?.winner === b.team_id ? 1 : 0;
  };
  const out = [...rows].sort((a, b) => Number(b.pts) - Number(a.pts) || byNrr(a, b) || h2h(a, b) || a.team_id - b.team_id) as (T & { level?: boolean })[];
  // head-to-head only settles a pair; three or more teams fully level, or a tied/no-result meeting, need a coin toss
  out.forEach((r, i) => {
    const group = out.filter((x) => same(x, r));
    if (group.length > 2 || (group.length === 2 && h2h(group[0], group[1]) === 0)) r.level = true;
  });
  return out;
}

/** "45 runs in 6.0 overs (7.50 an over)": the NRR working for one side of the sum. */
export const perOver = (runs: number | string, balls: number | string) =>
  `${Number(runs)} in ${overs(Number(balls))} ov = ${Number(balls) ? ((6 * Number(runs)) / Number(balls)).toFixed(3) : '0.000'}`;

// ── Super over: a tied match goes to 1-over super overs (2 wickets) until someone wins ──
// Innings 1–2 are the match; 3–4 the first super over, 5–6 the next, and so on. The side that batted second
// bats first in the super over (and they alternate after that). Super over runs don't count in NRR or player stats.
// Same rule as bat_team() in docs/migrations/011-super-over.sql.
type Sides = { team_a: number; team_b: number; batting_first: number | null };
export function battingSide(m: Sides, inn: number) {
  const first = m.batting_first ?? m.team_a, second = first === m.team_a ? m.team_b : m.team_a;
  const pairFirst = Math.floor((inn - 1) / 2) % 2 === 0 ? first : second;
  return inn % 2 ? pairFirst : pairFirst === first ? second : first;
}
export const isSuperOver = (inn: number) => inn > 2;
export const maxBalls = (m: { overs: number }, inn: number) => (inn > 2 ? 6 : m.overs * 6);
export const SUPER_OVER_WICKETS = 2;
/** "Super over", "Super over 2", … for innings 3+, '' for the match itself. */
export const inningsLabel = (inn: number) => (inn > 2 ? `Super over${inn > 4 ? ` ${Math.floor((inn - 1) / 2)}` : ''}` : '');
