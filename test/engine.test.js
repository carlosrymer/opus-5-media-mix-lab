/**
 * Verification harness.
 *
 * The point of this file is that the optimizer's answer is *checkable*, not just
 * plausible. An allocator that returns a confident-looking split nobody verified
 * is worse than no allocator at all, because it launders a guess as an analysis.
 *
 * The load-bearing test is `brute force === DP`: for small channel counts we
 * enumerate every allocation on the grid and confirm the DP found the true
 * maximum. The rest pin down the transforms the DP is optimizing over.
 *
 * Run with: node --test test/
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  steadyStateAdstock,
  hill,
  channelResponse,
  marginalResponse,
  totalResponse,
  simulateWeekly,
  optimizeAllocation,
  greedyAllocation,
  flatAllocation,
  lastTouchAllocation,
  rebalanceToBudget,
  efficientFrontier,
} from '../src/engine.js';

const ch = (over = {}) => ({
  name: 'test',
  adstock: 0.5,
  beta: 1000,
  k: 20000,
  s: 1,
  minSpend: 0,
  maxSpend: 1e9,
  ...over,
});

/**
 * Exhaustive search over every allocation on the same grid the DP uses.
 * Exponential in channel count — only usable for 2–3 channels, which is exactly
 * why the DP exists, and exactly why this is a valid independent oracle.
 */
function bruteForceOptimal(channels, budget, steps) {
  const unit = budget / steps;
  const bounds = channels.map((c) => ({
    lo: Math.ceil(c.minSpend / unit),
    hi: Math.min(steps, Math.floor(c.maxSpend / unit)),
  }));

  let best = { response: -Infinity, allocation: null };

  const recurse = (idx, remaining, acc) => {
    if (idx === channels.length - 1) {
      const { lo, hi } = bounds[idx];
      if (remaining < lo || remaining > hi) return;
      const allocation = [...acc, remaining * unit];
      const response = totalResponse(allocation, channels);
      if (response > best.response) best = { response, allocation };
      return;
    }
    const { lo, hi } = bounds[idx];
    for (let q = lo; q <= Math.min(hi, remaining); q++) {
      recurse(idx + 1, remaining - q, [...acc, q * unit]);
    }
  };

  recurse(0, steps, []);
  return best;
}

/* ------------------------------------------------------------------ *
 * Transforms
 * ------------------------------------------------------------------ */

test('adstock: constant spend converges to x / (1 - lambda)', () => {
  const lambda = 0.6;
  const spend = 10000;
  const closedForm = steadyStateAdstock(spend, lambda);

  // Iterate the recurrence far enough to converge, and confirm it lands on the
  // closed form the optimizer relies on.
  let carry = 0;
  for (let i = 0; i < 500; i++) carry = spend + lambda * carry;

  assert.ok(Math.abs(carry - closedForm) < 1e-6, `${carry} vs ${closedForm}`);
  assert.equal(closedForm, 25000);
});

test('adstock: lambda is clamped below 1 so the series always converges', () => {
  assert.ok(Number.isFinite(steadyStateAdstock(1000, 1)));
  assert.ok(Number.isFinite(steadyStateAdstock(1000, 5)));
});

test('hill: half-saturation point returns exactly beta/2', () => {
  const c = { beta: 800, k: 15000, s: 1.8 };
  assert.ok(Math.abs(hill(15000, c) - 400) < 1e-9);
});

test('hill: response is bounded by beta and monotonically increasing', () => {
  const c = { beta: 500, k: 10000, s: 2 };
  let prev = -1;
  for (let x = 0; x <= 5_000_000; x += 25000) {
    const r = hill(x, c);
    assert.ok(r <= c.beta + 1e-9, 'response exceeded beta');
    assert.ok(r >= prev - 1e-12, 'response decreased');
    prev = r;
  }
});

test('channelResponse: carryover makes a dollar worth more, never less', () => {
  const noCarry = ch({ adstock: 0 });
  const withCarry = ch({ adstock: 0.7 });
  for (const spend of [1000, 5000, 20000, 80000]) {
    assert.ok(channelResponse(spend, withCarry) > channelResponse(spend, noCarry));
  }
});

test('marginalResponse: diminishing on a concave curve, S-shaped when s > 1', () => {
  const concave = ch({ s: 1, k: 20000 });
  assert.ok(marginalResponse(5000, concave) > marginalResponse(60000, concave));

  // With s > 1 the curve has a convex toe: the marginal dollar is worth MORE at
  // moderate spend than at very low spend. This is precisely the property that
  // breaks greedy allocation, so it is worth asserting rather than assuming.
  const sShaped = ch({ s: 3, k: 30000, adstock: 0 });
  assert.ok(marginalResponse(20000, sShaped, 100) > marginalResponse(1000, sShaped, 100));
});

/* ------------------------------------------------------------------ *
 * The load-bearing check: DP optimality
 * ------------------------------------------------------------------ */

test('optimizer matches exhaustive search on concave curves (2 channels)', () => {
  const channels = [
    ch({ name: 'a', k: 12000, s: 1, beta: 900, adstock: 0.4 }),
    ch({ name: 'b', k: 30000, s: 1, beta: 1400, adstock: 0.6 }),
  ];
  const budget = 60000;
  const steps = 60;

  const dp = optimizeAllocation(channels, budget, steps);
  const brute = bruteForceOptimal(channels, budget, steps);

  assert.ok(dp.feasible);
  assert.ok(
    Math.abs(dp.response - brute.response) < 1e-9,
    `DP ${dp.response} != brute force ${brute.response}`
  );
});

test('optimizer matches exhaustive search on S-curves (3 channels)', () => {
  // s > 1 on every channel — the case where greedy is not just imprecise but wrong.
  const channels = [
    ch({ name: 'a', k: 18000, s: 2.4, beta: 1100, adstock: 0.3 }),
    ch({ name: 'b', k: 45000, s: 3.0, beta: 2000, adstock: 0.55 }),
    ch({ name: 'c', k: 9000, s: 1.9, beta: 600, adstock: 0.2 }),
  ];
  const budget = 90000;
  const steps = 45;

  const dp = optimizeAllocation(channels, budget, steps);
  const brute = bruteForceOptimal(channels, budget, steps);

  assert.ok(dp.feasible);
  assert.ok(
    Math.abs(dp.response - brute.response) < 1e-9,
    `DP ${dp.response} != brute force ${brute.response}`
  );
});

test('optimizer matches exhaustive search under min/max constraints', () => {
  const channels = [
    ch({ name: 'a', k: 15000, s: 2.2, beta: 1000, minSpend: 10000, maxSpend: 40000 }),
    ch({ name: 'b', k: 25000, s: 1.4, beta: 1600, minSpend: 5000, maxSpend: 50000 }),
    ch({ name: 'c', k: 8000, s: 2.8, beta: 700, minSpend: 0, maxSpend: 20000 }),
  ];
  const budget = 70000;
  const steps = 35;

  const dp = optimizeAllocation(channels, budget, steps);
  const brute = bruteForceOptimal(channels, budget, steps);

  assert.ok(dp.feasible);
  assert.ok(
    Math.abs(dp.response - brute.response) < 1e-9,
    `DP ${dp.response} != brute force ${brute.response}`
  );
});

test('randomized: DP is never beaten by exhaustive search', () => {
  // Deterministic PRNG so a failure is reproducible from the seed alone.
  let seed = 20260724;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };

  for (let trial = 0; trial < 40; trial++) {
    const n = 2 + Math.floor(rand() * 2); // 2 or 3 channels
    const channels = Array.from({ length: n }, () =>
      ch({
        adstock: rand() * 0.8,
        beta: 300 + rand() * 2000,
        k: 5000 + rand() * 40000,
        s: 0.8 + rand() * 2.5,
        minSpend: 0,
        maxSpend: 1e9,
      })
    );
    const budget = 20000 + rand() * 80000;
    const steps = 30;

    const dp = optimizeAllocation(channels, budget, steps);
    const brute = bruteForceOptimal(channels, budget, steps);

    assert.ok(
      dp.response >= brute.response - 1e-9,
      `trial ${trial}: DP ${dp.response} < brute force ${brute.response}`
    );
  }
});

test('greedy is optimal on concave curves but loses on S-curves', () => {
  const steps = 200;

  // All concave (s = 1): greedy is provably optimal, so it should match the DP.
  const concave = [
    ch({ k: 12000, s: 1, beta: 900 }),
    ch({ k: 28000, s: 1, beta: 1500 }),
    ch({ k: 40000, s: 1, beta: 2200 }),
  ];
  const budgetC = 80000;
  const dpC = optimizeAllocation(concave, budgetC, steps);
  const greedyC = greedyAllocation(concave, budgetC, steps);
  const greedyRespC = totalResponse(greedyC, concave);
  assert.ok(
    Math.abs(dpC.response - greedyRespC) < dpC.response * 1e-3,
    `concave: DP ${dpC.response} vs greedy ${greedyRespC}`
  );

  // Steep S-curves: greedy strands the channel whose payoff only appears past
  // its toe. The DP must do strictly better — this is the reason for the DP.
  const sShaped = [
    ch({ k: 30000, s: 6, beta: 2500, adstock: 0 }),
    ch({ k: 6000, s: 1, beta: 400, adstock: 0 }),
  ];
  const budgetS = 45000;
  const dpS = optimizeAllocation(sShaped, budgetS, steps);
  const greedyS = totalResponse(greedyAllocation(sShaped, budgetS, steps), sShaped);
  assert.ok(
    dpS.response > greedyS,
    `expected DP (${dpS.response}) to beat greedy (${greedyS}) on S-curves`
  );
});

/* ------------------------------------------------------------------ *
 * Constraints and budget conservation
 * ------------------------------------------------------------------ */

test('allocation respects min/max bounds and spends the full budget', () => {
  const channels = [
    ch({ minSpend: 8000, maxSpend: 30000, s: 1.5 }),
    ch({ minSpend: 2000, maxSpend: 45000, s: 2.1, k: 30000 }),
    ch({ minSpend: 0, maxSpend: 15000, s: 1.2, k: 9000 }),
  ];
  const budget = 60000;
  const { allocation, feasible } = optimizeAllocation(channels, budget, 400);

  assert.ok(feasible);
  const unit = budget / 400;
  allocation.forEach((v, i) => {
    assert.ok(v >= channels[i].minSpend - 1e-6, `channel ${i} under min`);
    assert.ok(v <= channels[i].maxSpend + 1e-6, `channel ${i} over max`);
  });
  const spent = allocation.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(spent - budget) < unit + 1e-6, `spent ${spent} of ${budget}`);
});

test('infeasible budgets are reported, not silently clamped', () => {
  const channels = [ch({ minSpend: 50000 }), ch({ minSpend: 50000 })];
  const under = optimizeAllocation(channels, 10000, 100);
  assert.equal(under.feasible, false);
  assert.equal(under.allocation, null);

  const capped = [ch({ maxSpend: 1000 }), ch({ maxSpend: 1000 })];
  const over = optimizeAllocation(capped, 100000, 100);
  assert.equal(over.feasible, false);
});

test('baseline allocations also respect bounds and budget', () => {
  const channels = [
    ch({ minSpend: 5000, maxSpend: 25000 }),
    ch({ minSpend: 0, maxSpend: 20000, k: 30000 }),
    ch({ minSpend: 1000, maxSpend: 40000, k: 12000 }),
  ];
  const budget = 50000;
  const current = [15000, 20000, 15000];

  for (const [label, alloc] of [
    ['flat', flatAllocation(channels, budget)],
    ['last-touch', lastTouchAllocation(channels, budget, current)],
  ]) {
    const spent = alloc.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(spent - budget) < 1, `${label} spent ${spent} of ${budget}`);
    alloc.forEach((v, i) => {
      assert.ok(v >= channels[i].minSpend - 1e-6, `${label} channel ${i} under min`);
      assert.ok(v <= channels[i].maxSpend + 1e-6, `${label} channel ${i} over max`);
    });
  }
});

test('rebalanceToBudget converges when headroom exists', () => {
  const channels = [ch({ maxSpend: 10000 }), ch({ maxSpend: 10000 }), ch({ maxSpend: 10000 })];
  const alloc = rebalanceToBudget([50000, 0, 0], channels, 25000);
  assert.ok(Math.abs(alloc.reduce((a, b) => a + b, 0) - 25000) < 1e-3);
  alloc.forEach((v) => assert.ok(v <= 10000 + 1e-6));
});

test('the optimizer beats the last-touch heuristic by a material margin', () => {
  // The pathology last-touch attribution actually exhibits: a fast-saturating
  // channel (branded search — tiny k) shows a superb *average* ROAS at its
  // current low spend, so a proportional-to-ROAS split floods it far past the
  // point where its marginal dollar is worth anything.
  const channels = [
    ch({ name: 'branded search', k: 3000, s: 1, beta: 900, adstock: 0.5 }),
    ch({ name: 'prospecting', k: 60000, s: 1, beta: 4000, adstock: 0.5 }),
  ];
  const budget = 120000;
  const current = [5000, 5000];

  const optimized = optimizeAllocation(channels, budget, 600);
  const naive = lastTouchAllocation(channels, budget, current);
  const naiveResponse = totalResponse(naive, channels);

  assert.ok(optimized.feasible);

  // Assert a *material* margin, not merely `>`. An assertion that a float is
  // greater than another float can pass on rounding noise while demonstrating
  // nothing; requiring a real gap is what makes this test load-bearing.
  const lift = optimized.response / naiveResponse - 1;
  assert.ok(lift > 0.05, `expected >5% lift over last-touch, got ${(lift * 100).toFixed(1)}%`);

  // And the mechanism, not just the outcome: last-touch should be the one
  // over-funding the saturating channel.
  assert.ok(
    naive[0] > optimized.allocation[0] * 2,
    'expected last-touch to substantially over-fund the fast-saturating channel'
  );
});

/* ------------------------------------------------------------------ *
 * Simulation and frontier
 * ------------------------------------------------------------------ */

test('weekly simulation ramps toward the steady-state response', () => {
  const channels = [ch({ adstock: 0.6, k: 18000, s: 1.5, beta: 1000 })];
  const alloc = [12000];
  const series = simulateWeekly(alloc, channels, 120);

  const settled = series[series.length - 1].total;
  const steady = totalResponse(alloc, channels);
  assert.ok(Math.abs(settled - steady) < steady * 1e-3, `${settled} vs ${steady}`);

  // And it should genuinely ramp — week 1 sees only that week's spend.
  assert.ok(series[0].total < settled * 0.9, 'expected visible carryover ramp');
});

test('weekly totals are non-decreasing under constant spend', () => {
  const channels = [ch({ adstock: 0.75 }), ch({ adstock: 0.3, k: 9000 })];
  const series = simulateWeekly([10000, 6000], channels, 60);
  for (let i = 1; i < series.length; i++) {
    assert.ok(series[i].total >= series[i - 1].total - 1e-9, `dropped at week ${i + 1}`);
  }
});

test('efficient frontier is increasing and concave in budget', () => {
  const channels = [
    ch({ k: 15000, s: 1, beta: 1200 }),
    ch({ k: 30000, s: 1, beta: 2000 }),
  ];
  const frontier = efficientFrontier(channels, 200000, 20, 120);
  assert.ok(frontier.length > 5);

  for (let i = 1; i < frontier.length; i++) {
    assert.ok(frontier[i].response >= frontier[i - 1].response - 1e-6, 'frontier decreased');
  }

  // Concavity: each additional budget slice buys less than the one before it.
  // Checked on all-concave channels, where it must hold exactly.
  for (let i = 2; i < frontier.length; i++) {
    const gainNow = frontier[i].response - frontier[i - 1].response;
    const gainBefore = frontier[i - 1].response - frontier[i - 2].response;
    assert.ok(gainNow <= gainBefore + 1e-3, `frontier convex at point ${i}`);
  }
});
