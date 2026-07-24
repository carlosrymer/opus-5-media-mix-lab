/**
 * Media mix engine.
 *
 * Two transforms sit between spend and outcome, and both matter:
 *
 *   1. Adstock (carryover). Advertising seen this week still converts next week.
 *      Modelled as a geometric decay with retention rate `lambda`:
 *          a_t = x_t + lambda * a_{t-1}
 *      With constant weekly spend x, this converges to a = x / (1 - lambda).
 *
 *   2. Saturation (diminishing returns). Doubling spend does not double response.
 *      Modelled with a Hill curve on the adstocked spend:
 *          R(a) = beta * a^s / (a^s + k^s)
 *      `k` is the half-saturation point (R(k) = beta/2), `s` the shape exponent.
 *      s = 1 gives a concave curve; s > 1 gives an S-curve with a convex toe,
 *      which is why the allocator below cannot be a simple greedy hill-climb.
 */

/** Retention is bounded below 1 — at 1 the geometric series does not converge. */
const MAX_LAMBDA = 0.95;

export function steadyStateAdstock(spend, lambda) {
  const l = Math.min(Math.max(lambda, 0), MAX_LAMBDA);
  return spend / (1 - l);
}

/** Hill saturation on already-adstocked spend. */
export function hill(adstocked, { beta, k, s }) {
  if (adstocked <= 0) return 0;
  const a = Math.pow(adstocked, s);
  const kk = Math.pow(k, s);
  return (beta * a) / (a + kk);
}

/**
 * Steady-state weekly response for a channel at a constant weekly spend.
 * This is the function the optimizer maximises.
 */
export function channelResponse(spend, channel) {
  if (spend <= 0) return 0;
  return hill(steadyStateAdstock(spend, channel.adstock), channel);
}

/**
 * Marginal response per additional dollar, evaluated numerically.
 * Used for the marginal-ROI overlay and for the greedy allocator that the
 * test suite cross-checks the DP against on concave inputs.
 */
export function marginalResponse(spend, channel, h = 1) {
  const lo = Math.max(0, spend - h / 2);
  const hi = spend + h / 2;
  return (channelResponse(hi, channel) - channelResponse(lo, channel)) / (hi - lo);
}

export function totalResponse(allocation, channels) {
  return channels.reduce((sum, ch, i) => sum + channelResponse(allocation[i], ch), 0);
}

/**
 * Simulate weekly response over a horizon, tracking adstock explicitly rather
 * than assuming steady state. This is what the time-series chart draws: it
 * shows the ramp as carryover accumulates, which the steady-state number hides.
 */
export function simulateWeekly(allocation, channels, weeks) {
  const carry = channels.map(() => 0);
  const series = [];
  for (let w = 0; w < weeks; w++) {
    const perChannel = channels.map((ch, i) => {
      const lambda = Math.min(Math.max(ch.adstock, 0), MAX_LAMBDA);
      carry[i] = allocation[i] + lambda * carry[i];
      return hill(carry[i], ch);
    });
    series.push({
      week: w + 1,
      perChannel,
      total: perChannel.reduce((a, b) => a + b, 0),
    });
  }
  return series;
}

/* ------------------------------------------------------------------ *
 * Allocation
 * ------------------------------------------------------------------ */

function feasibility(channels, budget) {
  const minTotal = channels.reduce((s, c) => s + c.minSpend, 0);
  const maxTotal = channels.reduce((s, c) => s + c.maxSpend, 0);
  return { minTotal, maxTotal, feasible: budget >= minTotal && budget <= maxTotal };
}

/**
 * Exact optimal allocation on a discrete grid, via dynamic programming.
 *
 * A greedy "spend the next dollar wherever marginal return is highest" pass is
 * only optimal when every response curve is concave. Hill curves with s > 1
 * have a convex toe: a channel can be worth funding at $8k/wk and worthless at
 * $2k/wk, so greedy strands it at zero and misses the optimum. The DP considers
 * every split on the grid, so it finds the true optimum regardless of shape —
 * and `verifyOptimal` in the test suite proves it against brute force.
 *
 * Complexity is O(channels * steps^2).
 */
export function optimizeAllocation(channels, budget, steps = 400) {
  const { feasible, minTotal, maxTotal } = feasibility(channels, budget);
  if (!feasible) {
    return { allocation: null, response: 0, feasible: false, minTotal, maxTotal };
  }

  const unit = budget / steps;
  // Per-channel bounds expressed in grid steps. Rounding min *up* and max *down*
  // keeps every candidate allocation inside the declared constraints.
  const bounds = channels.map((ch) => ({
    lo: Math.ceil(ch.minSpend / unit),
    hi: Math.min(steps, Math.floor(ch.maxSpend / unit)),
  }));

  const n = channels.length;
  const NEG = -Infinity;
  // dp[b] = best response using channels processed so far and exactly b steps.
  let dp = new Float64Array(steps + 1).fill(NEG);
  dp[0] = 0;
  const choice = [];

  for (let c = 0; c < n; c++) {
    const next = new Float64Array(steps + 1).fill(NEG);
    const pick = new Int32Array(steps + 1).fill(-1);
    const { lo, hi } = bounds[c];

    // Precompute this channel's response at each grid level once.
    const resp = new Float64Array(hi + 1);
    for (let q = lo; q <= hi; q++) resp[q] = channelResponse(q * unit, channels[c]);

    for (let b = 0; b <= steps; b++) {
      const maxQ = Math.min(hi, b);
      for (let q = lo; q <= maxQ; q++) {
        const prev = dp[b - q];
        if (prev === NEG) continue;
        const value = prev + resp[q];
        if (value > next[b]) {
          next[b] = value;
          pick[b] = q;
        }
      }
    }
    dp = next;
    choice.push(pick);
  }

  if (dp[steps] === NEG) {
    return { allocation: null, response: 0, feasible: false, minTotal, maxTotal };
  }

  // Walk the choice table backwards to recover the allocation.
  const allocation = new Array(n).fill(0);
  let remaining = steps;
  for (let c = n - 1; c >= 0; c--) {
    const q = choice[c][remaining];
    allocation[c] = q * unit;
    remaining -= q;
  }

  return {
    allocation,
    response: totalResponse(allocation, channels),
    feasible: true,
    minTotal,
    maxTotal,
  };
}

/**
 * Greedy marginal-return allocation ("water-filling").
 *
 * Kept deliberately: it is provably optimal when every curve is concave, so the
 * test suite uses it as an independent check on the DP for concave inputs. It is
 * NOT used to produce the app's recommendation, because it is wrong on S-curves.
 */
export function greedyAllocation(channels, budget, steps = 400) {
  const { feasible } = feasibility(channels, budget);
  if (!feasible) return null;

  const unit = budget / steps;
  const allocation = channels.map((c) => c.minSpend);
  let spent = allocation.reduce((a, b) => a + b, 0);

  while (spent + unit <= budget + 1e-9) {
    let best = -1;
    let bestGain = 0;
    for (let i = 0; i < channels.length; i++) {
      if (allocation[i] + unit > channels[i].maxSpend + 1e-9) continue;
      const gain =
        channelResponse(allocation[i] + unit, channels[i]) -
        channelResponse(allocation[i], channels[i]);
      if (gain > bestGain) {
        bestGain = gain;
        best = i;
      }
    }
    if (best === -1) break;
    allocation[best] += unit;
    spent += unit;
  }
  return allocation;
}

/* ------------------------------------------------------------------ *
 * Naive baselines — the allocations real teams actually ship
 * ------------------------------------------------------------------ */

/** Equal split across channels, clamped to each channel's bounds. */
export function flatAllocation(channels, budget) {
  return rebalanceToBudget(
    channels.map(() => budget / channels.length),
    channels,
    budget
  );
}

/**
 * Allocation proportional to each channel's *observed* ROAS at its current
 * spend — the last-touch attribution heuristic.
 *
 * This is the strawman worth beating honestly: it reads average return, not
 * marginal return, so it keeps pouring budget into channels that are already
 * saturated. The gap between this and the optimizer is the whole point of
 * modelling saturation at all.
 */
export function lastTouchAllocation(channels, budget, currentSpend) {
  const roas = channels.map((ch, i) => {
    const spend = currentSpend[i];
    if (spend <= 0) return 0;
    return channelResponse(spend, ch) / spend;
  });
  const total = roas.reduce((a, b) => a + b, 0);
  if (total <= 0) return flatAllocation(channels, budget);
  return rebalanceToBudget(
    roas.map((r) => (r / total) * budget),
    channels,
    budget
  );
}

/**
 * Clamp an allocation to per-channel bounds, then redistribute the leftover
 * (or shortfall) across channels that still have headroom, so the result always
 * sums to the budget when that is feasible at all.
 */
export function rebalanceToBudget(proposed, channels, budget) {
  const alloc = proposed.map((v, i) =>
    Math.min(Math.max(v, channels[i].minSpend), channels[i].maxSpend)
  );

  for (let pass = 0; pass < 100; pass++) {
    const total = alloc.reduce((a, b) => a + b, 0);
    const delta = budget - total;
    if (Math.abs(delta) < 1e-6) break;

    const movable = alloc
      .map((v, i) => i)
      .filter((i) =>
        delta > 0 ? alloc[i] < channels[i].maxSpend - 1e-9 : alloc[i] > channels[i].minSpend + 1e-9
      );
    if (movable.length === 0) break;

    const share = delta / movable.length;
    for (const i of movable) {
      alloc[i] = Math.min(
        Math.max(alloc[i] + share, channels[i].minSpend),
        channels[i].maxSpend
      );
    }
  }
  return alloc;
}

/**
 * Budget-vs-return frontier: the optimal achievable response at each budget
 * level. The curve bends over as every channel saturates — the visual argument
 * for why "spend more" stops working.
 */
export function efficientFrontier(channels, maxBudget, points = 24, steps = 160) {
  const minTotal = channels.reduce((s, c) => s + c.minSpend, 0);
  const out = [];
  for (let i = 1; i <= points; i++) {
    const budget = (maxBudget * i) / points;
    if (budget < minTotal) continue;
    const { allocation, response, feasible } = optimizeAllocation(channels, budget, steps);
    if (feasible) out.push({ budget, response, allocation });
  }
  return out;
}
