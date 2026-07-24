# PRD — Media Mix Lab

## Problem statement

Marketing teams reallocate budget on the wrong statistic. Attribution tools report **average** return per
channel — conversions divided by spend, usually last-touch — and teams shift budget toward whatever ranks
highest. But the allocation decision depends on **marginal** return: what the *next* thousand dollars buys.

Those two numbers diverge sharply, because advertising response is neither linear nor instantaneous.
Spend keeps converting for weeks after it stops (carryover), and each additional dollar buys less than the
one before it (saturation). A channel that saturates quickly — branded search, retargeting — posts a
superb average ROAS at low spend precisely *because* it is small. Rank on that number and you pour budget
into the channel with the least room left.

The failure is invisible without a model. Nothing in the reporting stack says "this channel's next dollar
is worth a tenth of that one's," so the reallocation looks well-reasoned and quietly underperforms.

## Target user

A growth or marketing-ops lead at a DTC or B2B SaaS company running a multi-channel paid media plan
(roughly $50k–$500k per month), who has channel-level reporting but no media mix model — and who is being
asked to justify where the budget goes.

Secondarily: anyone evaluating whether Claude Opus 5 can produce numerically trustworthy software, for
whom the verification harness is the actual artifact of interest.

## Goals

- Make the average-vs-marginal distinction *visible* rather than explained, by letting the user watch a
  last-touch reallocation underperform the plan it was meant to improve.
- Produce an allocation that is optimal and can be demonstrated to be optimal, not merely asserted.
- Show carryover and saturation as the mechanisms driving the result, so the recommendation is legible
  rather than an oracle.
- Give the frontier-model trial a claim that can actually fail: correctness of the optimizer is
  independently checkable, so "it looks right" is not the standard.

## Non-goals

- **Not an MMM.** It does not estimate parameters from data. Channel curves are given, not fitted.
- **Not a media planner.** No flighting, seasonality, creative rotation, frequency capping, or pacing.
- **No uncertainty quantification.** Point estimates only; a production tool must report intervals.
- **No data ingestion, accounts, or persistence.** Nothing leaves the browser.
- Not a general optimization library — the DP is specialised to this separable-objective problem.

## Scope (MVP)

A single static page:

1. **Controls** — total weekly budget, and per-channel weekly spend for the plan the user is running.
2. **Four allocations of the same budget** — the user's plan, a last-touch ROAS split, an even split, and
   the optimizer's — each scored in steady-state weekly conversions.
3. **Five charts** — grouped allocation bars; response curves with a separate marginal-return panel
   sharing the x-axis; the budget-vs-return frontier; and a weekly ramp showing carryover accumulating.
4. **A data table** of every number in the charts, which doubles as the accessibility relief for two
   light-mode series colours that fall below 3:1 contrast.
5. **A verification harness** run with `npm test`.

## User stories

- As a growth lead, I want to see what my current plan is worth versus the best possible split of the same
  budget, so I can tell whether my problem is *how much* I spend or *where* I spend it.
- As a growth lead, I want to see what a last-touch-driven reallocation would do, so I can push back on it
  with a specific number instead of a general objection.
- As a marketing analyst, I want to see each channel's marginal return at its current spend, so I can
  identify which channel to move the next dollar into.
- As a skeptical engineer, I want to run the test suite and confirm the optimizer is actually optimal, so
  I can trust the recommendation instead of taking it on faith.

## Success criteria

**Product:** the golden path works on the deployed URL — the page loads, all five charts render in both
light and dark themes with no console errors, moving any control recomputes every number, and the default
scenario demonstrates the intended lesson (last-touch lands *below* the user's existing plan; the
optimizer beats it by ~4.6%). ✅ Verified in Chromium against the built site.

**Technology trial:** did Claude Opus 5 deliver on the claims it was tested against?

- **Frontier-Bench-style engineering correctness — yes.** The engine and its 19-test harness were written
  in a single pass and passed on first execution, including the DP-versus-brute-force optimality proofs.
  No iteration was needed on the numerics, which is the part most likely to be subtly wrong.
- **Enhanced visual output — partly.** The five charts are dense and legible, correctly avoid a dual-axis
  chart where two measures share an x-domain, and ship a CVD-validated palette. But the first render had
  colliding series labels and a y-scale destroyed by an asymptotic spike. Both were plainly visible in a
  screenshot and invisible from the source. Generating good visual output did not extend to *evaluating*
  it without rendering.
- **Iterative verification and self-correction — with an important caveat.** The model built a genuine
  independent oracle (brute-force enumeration) rather than restating the implementation as a test, which
  is the right instinct. But one of its own tests silently stopped being a test: a `optimized > naive`
  assertion on two floats passed at **+0.0%**, satisfied by rounding noise, because the scenario had been
  constructed backwards. It was caught by printing the numbers, not by the suite going red. A passing
  suite is evidence about the code, not about the suite — and this model, like any other, can write a
  green test that checks nothing.

## Risks / open questions

- **The illustrative-parameters risk.** The clearest failure mode is a reader treating the scenario's
  numbers as findings. Mitigated with an explicit disclaimer in the app and both docs, but the risk is
  inherent to a convincing-looking simulator.
- **Grid resolution.** Optimality is exact on a 500-step grid, so results can differ from the continuous
  optimum by up to ~$280/wk at the default budget. Adequate here; would need refinement for a real tool.
- **Steady-state assumption.** The optimizer ignores the transition path, so its advice is wrong for short
  flights and launches where carryover never converges. Making the objective horizon-aware is the most
  valuable extension.
- **Open question:** is a materially better allocation reachable with continuous optimization (projected
  gradient with multi-start to handle non-concavity) at a resolution the DP can't afford? Untested — the
  DP is fast enough at four channels that it hasn't mattered.

## Timeline

Single session, 24 July 2026 — the day Claude Opus 5 was released. Research and use-case selection,
engine and verification harness, chart layer, UI, browser verification, and documentation.
