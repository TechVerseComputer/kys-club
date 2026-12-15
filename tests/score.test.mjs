// Unit tests for src/lib/score.ts and the fixture / flow-chart helpers. Run: node tests/score.test.mjs
import assert from 'node:assert/strict';
import { ballArgs, ballLabel, battingCard, bowlingCard, chase, commentary, crease, fallOfWickets, overs, oversByBowler, summary, allowedWickets, goesThrough, isGroup } from '../src/lib/score.ts';
import { roundRobin, flowStages, dayPlan } from '../src/lib/admin.ts';

let id = 0;
const B = (o) => ({ id: ++id, innings: 1, over_no: 0, ball_no: 1, striker: 'S', non_striker: 'N', bowler: 'X',
  runs_bat: 0, extra_type: null, extras: 0, wicket_type: null, dismissed: null, fielder: null, remark: null, ...o });
const name = (x) => ({ S: 'Sam', N: 'Nik', X: 'Xav', Y: 'Yash', F: 'Fin', T: 'Tom' })[x] ?? '?';

// tapping → record_ball arguments
assert.deepEqual(ballArgs('run', 4), { p_runs_bat: 4, p_extra_type: null, p_extras: 0 });
assert.deepEqual(ballArgs('wide', 0), { p_runs_bat: 0, p_extra_type: 'wide', p_extras: 1 });
assert.deepEqual(ballArgs('wide', 2), { p_runs_bat: 0, p_extra_type: 'wide', p_extras: 3 }, 'wide + 2 ran');
assert.deepEqual(ballArgs('noball', 6), { p_runs_bat: 6, p_extra_type: 'noball', p_extras: 1 });
assert.deepEqual(ballArgs('legbye', 1), { p_runs_bat: 0, p_extra_type: 'legbye', p_extras: 1 });
assert.throws(() => ballArgs('bye', 0), /at least 1/);
assert.throws(() => ballArgs('run', 9), /0 to 6/);

// labels
assert.equal(ballLabel(B({})), '•');
assert.equal(ballLabel(B({ runs_bat: 4 })), '4');
assert.equal(ballLabel(B({ extra_type: 'wide', extras: 3 })), '3wd');
assert.equal(ballLabel(B({ extra_type: 'noball', extras: 1, runs_bat: 4 })), 'nb+4');
assert.equal(ballLabel(B({ extra_type: 'legbye', extras: 2 })), '2lb');
assert.equal(ballLabel(B({ wicket_type: 'bowled', dismissed: 'S' })), 'W');
assert.equal(overs(23), '3.5');

// strike rotation
assert.equal(crease([]).striker, null, 'nobody before the first ball');
let c = crease([B({ runs_bat: 1 })]);
assert.deepEqual([c.striker, c.nonStriker, c.bowler], ['N', 'S', 'X'], 'single swaps strike');
c = crease([B({ extra_type: 'wide', extras: 2 })]);
assert.deepEqual([c.striker, c.nonStriker], ['N', 'S'], 'wide + 1 ran swaps');
c = crease([B({ extra_type: 'wide', extras: 1 })]);
assert.equal(c.striker, 'S', 'plain wide keeps strike');
const over = [1, 2, 3, 4, 5, 6].map((n) => B({ ball_no: n, runs_bat: n === 6 ? 1 : 0 }));
c = crease(over);
assert.deepEqual([c.striker, c.nonStriker, c.bowler, c.lastOverBowler], ['S', 'N', null, 'X'], 'single off last ball + end of over = same striker, new bowler');
c = crease([B({ wicket_type: 'bowled', dismissed: 'S' })]);
assert.deepEqual([c.striker, c.nonStriker], [null, 'N'], 'new batter needed on strike');
c = crease([B({ runs_bat: 1, wicket_type: 'run_out', dismissed: 'S' })]);
assert.deepEqual([c.striker, c.nonStriker], ['N', null], 'run out after a run: new batter at the other end');

// no free hit (club rule): every way out is allowed on the ball after a no ball; on the no ball itself only run out etc.
assert.equal('freeHit' in crease([B({ extra_type: 'noball', extras: 1 })]), false);
assert.ok(allowedWickets(null).includes('bowled'), 'bowled allowed after a no ball');
assert.ok(!allowedWickets('noball').includes('bowled'), 'no bowled on the no ball itself');
assert.ok(allowedWickets('wide').includes('stumped') && !allowedWickets('wide').includes('lbw'));
assert.ok(!commentary(B({ extra_type: 'noball', extras: 1 }), name).text.includes('free hit'));

// innings: 4, wd, 6, W(c Fin b Xav), 1lb, 2 …
const inn = [
  B({ runs_bat: 4 }), B({ ball_no: 2, extra_type: 'wide', extras: 1 }), B({ ball_no: 2, runs_bat: 6 }),
  B({ ball_no: 3, wicket_type: 'caught', dismissed: 'S', fielder: 'F' }),
  B({ ball_no: 4, striker: 'T', extra_type: 'legbye', extras: 1 }), B({ ball_no: 5, striker: 'N', non_striker: 'T', runs_bat: 2 }),
  B({ ball_no: 6, striker: 'N', non_striker: 'T' }),
];
const s = summary(inn);
assert.deepEqual([s.runs, s.wkts, s.overs, s.extras, s.wd, s.lb], [14, 1, '1.0', 2, 1, 1]);
const bat = battingCard(inn, name);
assert.deepEqual(bat.map((r) => [r.id, r.runs, r.balls, r.out]), [['S', 10, 3, 'c Fin b Xav'], ['N', 2, 2, null], ['T', 0, 1, null]]);
assert.equal(bat[0].sr, '333.3');
const bowl = bowlingCard(inn);
assert.deepEqual([bowl[0].overs, bowl[0].runs, bowl[0].wkts, bowl[0].wd, bowl[0].econ], ['1.0', 13, 1, 1, '13.00'], 'leg bye not against the bowler');
assert.equal(bowlingCard(over.map((b) => ({ ...b, runs_bat: 0 })))[0].maidens, 1, 'maiden');
assert.deepEqual(fallOfWickets(inn, name), ['1-11 (Sam, 0.3)']);
assert.equal(oversByBowler([...over, B({ over_no: 1, bowler: 'Y' }), B({ over_no: 2 })]).get('X'), 2);
assert.equal(commentary(inn[3], name).text, 'Xav to Sam, OUT! Sam c Fin b Xav');
assert.equal(commentary(B({ runs_bat: 6, remark: 'Into the car park' }), name).remark, 'Into the car park');
assert.deepEqual(chase(50, 38, 30, 36), { need: 12, left: 6, rrr: '12.00' });

// fixtures: 3 teams → 3 matches, every pair once
const rr = roundRobin(['A', 'B', 'C']);
assert.equal(rr.length, 3);
assert.deepEqual(new Set(rr.map((p) => [...p].sort().join(''))), new Set(['AB', 'AC', 'BC']));
assert.equal(roundRobin(['A', 'B', 'C', 'D']).length, 6);

// flow chart: first unfinished stage is "now"
const base = { now: Date.parse('2027-01-20'), regCloses: '2027-01-05T18:29:00Z', payCloses: '2027-01-10T18:29:00Z', selectionAt: '2027-01-24T13:30:00Z', venue: 'Clubhouse',
  registered: 20, toVerify: 0, teams: 3, placed: 0, squadsReady: false, league: { total: 0, done: 0 }, final: { exists: false, done: false, result: null }, champion: null };
const fs = flowStages(base);
assert.deepEqual(fs.map((x) => x.state), ['done', 'done', 'now', 'next', 'next', 'next', 'next']);
assert.equal(flowStages({ ...base, toVerify: 2 })[1].state, 'now', 'payments not done while some wait');
assert.equal(flowStages({ ...base, now: Date.parse('2027-01-27'), squadsReady: true, league: { total: 3, done: 3 }, final: { exists: true, done: true, result: 'Tigers won' }, champion: 'Tigers' }).at(-1).state, 'done');
// group / final tie rule: winner, else fewer wickets lost, else coin toss (null)
const gm = { status: 'completed', winner: null, team_a: 1, team_b: 2, wkts_a: 3, wkts_b: 5 };
assert.equal(goesThrough({ ...gm, winner: 2 }), 2);
assert.equal(goesThrough(gm), 1, 'tie: fewer wickets lost goes through');
assert.equal(goesThrough({ ...gm, wkts_a: 4, wkts_b: 4 }), null, 'still level: coin toss');
assert.equal(goesThrough({ ...gm, status: 'abandoned', wkts_a: 0, wkts_b: 0 }), null);
assert.equal(goesThrough({ ...gm, status: 'live' }), null, 'not finished');
assert.ok(isGroup('Group A') && !isGroup('Final') && !isGroup(null));
// 4 teams: 6 group games from 9:00, Eliminator 3:30 PM, Final 4:45 PM, done by 6 PM (final slot 75 min)
const dp = dayPlan(6);
assert.deepEqual(dp.group, [0, 65, 130, 195, 260, 325]);
assert.equal(dp.eliminator, 390);
assert.equal(dp.final, 465);
assert.ok(dp.final + 75 <= 9 * 60, 'final ends by 6 PM');
console.log('score + fixtures OK');

// ── Points table order and NRR (worked by hand) ──
{
  const { rankTable, exactNrr } = await import('../src/lib/score.ts');
  // A: 60/2 in 6 ov, lost to B who made 61/3 in 4.2 ov (26 balls). B NRR = 61/(26/6) - 60/6 = 4.0769…
  assert.equal(exactNrr({ team_id: 2, pts: 2, nrr: null, runs_for: 61, balls_for: 26, runs_against: 60, balls_against: 36 }).toFixed(4), '4.0769');
  // all out for 40 in 3 overs counts 6 overs (the view already gives 36 balls): 40/6 - 41/(20/6) = -5.633…
  assert.equal(exactNrr({ team_id: 1, pts: 0, nrr: null, runs_for: 40, balls_for: 36, runs_against: 41, balls_against: 20 }).toFixed(3), '-5.633');
  const g = (a, b, w) => ({ status: 'completed', round: 'Group', team_a: a, team_b: b, winner: w });
  const row = (id, pts, rf, bf, ra, ba) => ({ team_id: id, pts, nrr: null, runs_for: rf, balls_for: bf, runs_against: ra, balls_against: ba });
  // points first, then exact NRR (1.0004 beats 1.0001 even though both round to 1.000)
  const t1 = rankTable([row(1, 2, 100, 60, 90, 60), row(2, 4, 50, 60, 60, 60), row(3, 2, 100.004, 60, 90, 60)]);
  assert.deepEqual(t1.map((r) => r.team_id), [2, 3, 1]);
  assert.ok(t1.every((r) => !r.level));
  // same points and same NRR: head-to-head winner goes above
  const t2 = rankTable([row(1, 4, 120, 72, 120, 72), row(2, 4, 120, 72, 120, 72)], [g(1, 2, 2)]);
  assert.deepEqual(t2.map((r) => r.team_id), [2, 1]);
  assert.ok(t2.every((r) => !r.level));
  // same points, NRR, and their game tied: coin toss needed
  const t3 = rankTable([row(1, 3, 120, 72, 120, 72), row(2, 3, 120, 72, 120, 72), row(3, 6, 1, 6, 0, 6)], [g(1, 2, null)]);
  assert.deepEqual(t3.map((r) => !!r.level), [false, true, true]);
  // a knockout result does not count as head-to-head
  assert.ok(rankTable([row(1, 2, 60, 36, 60, 36), row(2, 2, 60, 36, 60, 36)], [{ ...g(1, 2, 1), round: 'Eliminator' }]).every((r) => r.level));
  // old database without the working columns: falls back to the rounded nrr
  assert.deepEqual(rankTable([{ team_id: 1, pts: 2, nrr: '-0.5' }, { team_id: 2, pts: 2, nrr: '0.25' }]).map((r) => r.team_id), [2, 1]);
  console.log('ok points table order');
}

// ── Super over sides: B batted second, so B bats first in super over 1; they alternate after that ──
{
  const { battingSide, inningsLabel, maxBalls } = await import('../src/lib/score.ts');
  const m = { team_a: 1, team_b: 2, batting_first: 1, overs: 6 };
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((i) => battingSide(m, i)), [1, 2, 2, 1, 1, 2]);
  assert.deepEqual([2, 3, 4, 5].map(inningsLabel), ['', 'Super over', 'Super over', 'Super over 2']);
  assert.deepEqual([maxBalls(m, 2), maxBalls(m, 3)], [36, 6]);
  console.log('ok super over sides');
}
