/**
 * Default scenario: a mid-market DTC brand's weekly paid media plan.
 *
 * The parameters are illustrative, not fitted to any real advertiser — a real
 * MMM estimates them from spend/outcome history with a Bayesian regression.
 * They are chosen to be *representative*: each channel's shape reflects how that
 * channel actually behaves, which is what makes the allocation lesson transfer.
 */
export const DEFAULT_CHANNELS = [
  {
    id: 'branded',
    name: 'Branded Search',
    // Saturates almost immediately — you can only capture demand that exists.
    // Small k, low ceiling, little carryover. Superb average ROAS, terrible
    // marginal ROAS past a few thousand a week. This is the channel last-touch
    // attribution always over-funds.
    adstock: 0.25,
    beta: 900,
    k: 3000,
    s: 1.1,
    minSpend: 2000,
    maxSpend: 40000,
    note: 'Captures existing demand. Saturates fast — high average ROAS hides near-zero marginal ROAS.',
  },
  {
    id: 'social',
    name: 'Paid Social',
    // The workhorse: moderate carryover, gentle S-curve, broad range.
    adstock: 0.45,
    beta: 1800,
    k: 25000,
    s: 1.6,
    minSpend: 0,
    maxSpend: 80000,
    note: 'Broad reach with moderate carryover. The flexible middle of most plans.',
  },
  {
    id: 'ctv',
    name: 'Connected TV',
    // Strong S-curve and heavy carryover: below a threshold it is wasted money,
    // above it it is the best channel in the plan. Greedy allocators strand it.
    adstock: 0.7,
    beta: 4200,
    k: 70000,
    s: 2.2,
    minSpend: 0,
    maxSpend: 120000,
    note: 'Steep S-curve — needs real scale before it works at all, then dominates. Heavy carryover.',
  },
  {
    id: 'podcast',
    name: 'Podcast',
    // Long carryover (host-read ads keep converting), mid saturation point.
    adstock: 0.6,
    beta: 1100,
    k: 18000,
    s: 1.4,
    minSpend: 0,
    maxSpend: 50000,
    note: 'Long carryover from host-read placements. Mid-size ceiling.',
  },
];

/**
 * The plan the team is currently running — deliberately not optimal, and
 * deliberately under-invested in branded search.
 *
 * That last detail is what makes the default scenario worth looking at: with
 * branded spend low, its *average* ROAS looks superb, so a last-touch split
 * pushes it straight to its spending cap — roughly four times the optimal
 * amount — and ends up performing worse than the plan the team already has.
 */
export const DEFAULT_CURRENT = [10000, 50000, 45000, 35000];

export const DEFAULT_BUDGET = 140000;

/** Categorical slots 1–4 from the validated palette, in fixed order. */
export const SERIES_VARS = ['--series-1', '--series-2', '--series-3', '--series-4'];
