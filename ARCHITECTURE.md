# Architecture — Media Mix Lab

## Overview

A fully static single-page app. There is no server, no build step, and no runtime dependencies: the
browser loads `index.html`, which loads ES modules directly.

The one architectural decision that matters is that **the model engine is isolated from the app**.
`src/engine.js` is pure, dependency-free, and imports nothing. That is what lets the identical code run
under Node for the verification harness and in the browser for the UI — the thing being tested is
literally the thing being shipped, not a reimplementation of it.

## System diagram

```mermaid
flowchart TD
    subgraph engine["src/engine.js — pure, dependency-free"]
        A[adstock<br/>geometric carryover] --> B[Hill saturation]
        B --> C[channelResponse<br/>steady-state]
        C --> D[optimizeAllocation<br/>DP over budget grid]
        C --> E[greedyAllocation<br/>reference only]
        C --> F[flat / last-touch<br/>baselines]
        C --> G[simulateWeekly<br/>explicit carryover]
        D --> H[efficientFrontier]
    end

    subgraph verify["test/engine.test.js — Node"]
        V1[bruteForceOptimal<br/>enumerates every allocation]
        V2[transform identities]
        V3[constraint + budget checks]
    end

    subgraph app["app/ — browser"]
        M[main.js<br/>state + render]
        S[scenario.js<br/>default channels]
        CH[charts.js<br/>hand-rolled SVG]
    end

    V1 -.asserts equality.-> D
    V2 -.-> A
    V2 -.-> B
    V3 -.-> D
    S --> M
    M --> D
    M --> CH
    CH --> OUT[5 SVG charts + data table]
```

## Components

| Component | Responsibility | Tech |
|---|---|---|
| `src/engine.js` | Adstock, saturation, response, the DP allocator, baselines, frontier, weekly simulation | Plain ES module, zero deps |
| `test/engine.test.js` | Verification harness — brute-force optimality oracle plus transform and constraint checks | `node:test` |
| `app/scenario.js` | Default four-channel scenario and the palette slot order | ES module |
| `app/charts.js` | SVG chart primitives: scales, frames, ticks, label de-overlap, clipping | DOM + SVG, no library |
| `app/main.js` | State, controls, recompute-on-input, rendering | ES module |
| `app/styles.css` | Design tokens, light/dark themes, layout | CSS custom properties |

## Data flow

1. `scenario.js` supplies four channels, each with `adstock` (λ), `beta` (ceiling), `k` (half-saturation),
   `s` (shape), and min/max spend bounds — plus the plan the team is "currently running."
2. Any control input mutates `state` and calls `render()`. There is no framework and no diffing; each
   render recomputes from scratch and replaces chart subtrees. At this problem size (four channels, a
   500-step grid) a full recompute is well under a frame, so reactivity machinery would be pure overhead.
3. `render()` computes four allocations over the same budget — current, last-touch, flat, optimized —
   scores each with `totalResponse`, and hands them to the chart functions and the data table.

### The model

Each channel maps weekly spend to weekly conversions through two composed transforms.

**Adstock** carries a fraction of this week's exposure forward:

```
a_t = x_t + λ · a_{t-1}
```

Under constant spend this converges to `a = x / (1 − λ)`, which is the closed form the optimizer uses.
λ is clamped below 1 so the series always converges. The weekly simulator iterates the recurrence
explicitly instead, which is what makes the ramp visible in the chart — and the test suite asserts the two
agree at convergence.

**Saturation** is a Hill curve on the adstocked value:

```
R(a) = β · a^s / (a^s + k^s)
```

`k` is the half-saturation point (`R(k) = β/2`), `β` the ceiling, `s` the shape exponent.

### The allocator, and why it is a DP

The allocator maximises `Σ R_i(x_i)` subject to `Σ x_i = B` and per-channel bounds.

The obvious approach — repeatedly spend the next dollar wherever marginal return is highest — is
**provably optimal only when every response curve is concave**. Hill curves with `s > 1` are not concave:
they have a convex toe, so a channel can be worthless at $2k/week and excellent at $40k/week. Greedy
never takes the first uphill step, strands that channel at zero, and returns a plausible-looking
allocation that is badly wrong. On the test case it loses by **564%**.

So `optimizeAllocation` discretises the budget into `steps` grid units and runs a dynamic program:
`dp[c][b]` is the best achievable response using the first `c` channels and exactly `b` units. It considers
every split on the grid, so curve shape is irrelevant to its correctness. Complexity is
`O(channels × steps²)` — about 10⁶ operations at the default 500 steps, which is sub-frame.

`greedyAllocation` is kept in the codebase deliberately, but is never used to produce a recommendation.
It exists as a test oracle: on all-concave inputs it must match the DP (it does), and on S-curves it must
lose (it does). Keeping the wrong algorithm around as an executable check on the right one is cheaper
than a comment claiming the DP is necessary.

### The verification harness

`bruteForceOptimal` recursively enumerates **every** allocation on the same grid the DP uses and returns
the true maximum. It is exponential in channel count, so it only runs with 2–3 channels — which is
precisely why the DP exists, and precisely what makes brute force a valid independent oracle rather than a
reimplementation of the same idea.

The suite asserts DP-equals-brute-force on concave curves, on S-curves, under binding min/max constraints,
and across 40 randomised scenarios driven by a seeded PRNG so any failure is reproducible from the seed.

## Deployment

GitHub Pages, served from `main` at the repository root. Because everything is static and there is no
build, a push *is* the deploy — no CI pipeline, no artifacts, no secrets. `npm test` is a local gate, not
a deploy gate.

## Tech choices & rationale

- **No framework.** The app has one piece of state (budget and per-channel spend) and one derived view.
  React or Vue would add a build step, a dependency tree, and a deployment pipeline to a page that
  recomputes in under a millisecond.
- **No chart library.** Four of the five charts needed something off-the-shelf libraries make awkward:
  two panels sharing an x-domain but with independent y-scales (deliberately *not* a dual-axis chart,
  which is the single most common charting error), clipping a deliberately-truncated y-domain, and
  collision-avoidance on direct labels. Hand-rolled SVG was less code than fighting a library's defaults.
- **Node's built-in test runner.** Zero dependencies for the harness, which matters because the harness is
  the credibility of the project. Nothing to audit but the assertions themselves.
- **How Opus 5 was used.** The model wrote all of it — engine, harness, charts, UI, and these docs. The
  numerics were correct on the first execution; the defects that survived into a running build were a
  *vacuous* test (a float comparison passing on rounding noise, proving nothing) and two chart-layout
  bugs that only a screenshot revealed. See the README for the full assessment.

## Known limitations / tradeoffs

- **Parameters are illustrative, not fitted.** A production MMM estimates λ, k, s, and β from spend and
  outcome history via Bayesian regression, and reports credible intervals. This app takes them as given
  and reports point estimates, so it demonstrates the *structure* of the decision, not a real advertiser's
  numbers.
- **Optimality is grid-optimal, not continuum-optimal.** The DP is exact on its discretisation; the true
  continuous optimum can differ by up to one grid unit (budget/500 ≈ $280 at the default). The tests
  assert grid-exactness, which is the honest claim.
- **Steady state drives the optimization.** The allocator maximises converged weekly response and does not
  optimise the transition path, so it is not the right tool for a short flight or a launch burst where
  carryover never reaches equilibrium.
- **No cross-channel effects.** Channels are additive and independent. Real media has halo effects,
  cannibalisation between branded and generic search, and offline lift the model doesn't represent.
- **No uncertainty.** Every number is a point estimate. A real recommendation should carry an interval,
  and the confident precision here overstates what any MMM actually knows.
