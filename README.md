# Media Mix Lab

**Try it live: [carlosrymer.github.io/opus-5-media-mix-lab](https://carlosrymer.github.io/opus-5-media-mix-lab/)**

An interactive marketing mix simulator: adstock carryover, saturation curves, and a budget allocator
that is *provably* optimal — with the brute-force proof shipped in the repo.

## What this showcases

**Technology:** **Claude Opus 5** (`claude-opus-5`, Anthropic, released 24 July 2026) — the new Opus-tier
frontier model, at $5/$25 per MTok with a 1M-token context window.

Opus 5's launch claims cluster around three things that matter for building software: it is
state-of-the-art on **Frontier-Bench v0.1** (real-world engineering tasks — *"more than doubles Opus 4.8's
performance at a lower cost per task"*), it has **enhanced visual output generation** (Anthropic's own
launch examples are interactive simulations), and it **"verifies its work and iterates carefully until it
succeeds."**

Those three claims share a failure mode: a model that is fluent but doesn't self-verify produces software
that *looks* right. Numerical code is where that failure hides best — a plausible-looking optimizer that
returns a confidently wrong allocation is indistinguishable from a correct one unless someone checks.

So this build was designed to be **checkable**. The allocator's answer isn't asserted, it's proven: the
test suite enumerates *every* allocation on the grid by brute force and asserts the dynamic-programming
solver matches it exactly — on concave curves, on S-curves, under binding constraints, and across 40
randomised scenarios.

```
$ npm test
# tests 19
# pass 19
# fail 0
```

### Did it deliver?

**Mostly yes, with one instructive miss.**

- **The hard math was right first try.** The engine and its 19-test harness were written in one pass and
  passed on first execution — including the DP-vs-brute-force optimality checks and the assertion that
  greedy allocation *loses* on S-curves (it does, by 564% on the test case). No debugging iteration on the
  numerics.
- **But one test passed while proving nothing.** The original last-touch comparison asserted
  `optimized > naive` on two floats. It passed — by **+0.0%**. The scenario had been constructed backwards
  (the "saturated" channel was given *low* average ROAS, the opposite of the real pathology), so the test
  was green and vacuous. It was caught only by printing the actual numbers instead of trusting the green
  checkmark, and the fix was to assert a *material* margin plus the underlying mechanism. This is the
  sharpest caveat on the self-verification claim: the model verified the thing it set out to verify, and
  did not notice that one of its own tests had stopped being a test.
- **Visual defects needed eyes, not reasoning.** First render had two series labels overlapping at the
  chart's right edge and a marginal-return panel whose y-scale was consumed by an asymptotic spike near
  zero spend, flattening every other series into the axis. Both were obvious in a screenshot and invisible
  from the code. Rendering and *looking* remains a required step.

## The use case

Media budget allocation is a real, recurring, high-stakes decision, and most teams get it wrong in a
specific and well-documented way: they rank channels by **average** return (last-touch ROAS) and shift
budget toward whatever looks most efficient. But average return is the wrong statistic. The question is
what the *next* thousand dollars buys — the **marginal** return — and the two diverge sharply once you
account for the fact that advertising response is neither linear nor instant.

The default scenario shows the failure concretely. A team is under-invested in branded search, so branded
search shows a superb average ROAS. A last-touch reallocation pushes it to its spending cap — about **four
times** the optimal amount — and lands **worse than the plan the team is already running**. The optimizer
finds a +4.6% improvement over that reallocation on identical budget and identical curves.

It's a fair test of the technology because getting it right requires three things that are each easy to
fake and hard to fake *together*: correct numerical modelling, a non-obvious optimization (greedy is wrong
here, and wrong in a way that silently returns a plausible answer), and dense interactive visual output.

## Docs

- [Architecture](ARCHITECTURE.md) — system design, the optimizer, data flow, deployment
- [PRD](PRD.md) — problem statement, scope, success criteria

## Running locally

```bash
git clone https://github.com/carlosrymer/opus-5-media-mix-lab.git
cd opus-5-media-mix-lab

npm test              # the verification harness — 19 tests, no dependencies

python3 -m http.server 8080
# open http://localhost:8080
```

There is no build step and no runtime dependencies. `npm test` uses the built-in `node:test` runner.

## Stack

Plain ES modules, hand-rolled SVG charts, no framework and no chart library. The engine
(`src/engine.js`) is dependency-free and runs unchanged in Node for testing and in the browser for the
app. Colours come from a categorical palette validated for colour-vision deficiency separation and
contrast in both light and dark modes; light-mode aqua and yellow fall below 3:1 against the surface, so
every series carries a direct label and a full data table is shipped as relief.

## Deployed via

GitHub Pages, from `main` at the repository root — the site is static files served as-is, so a push is
the deploy. No build step, no CI pipeline, no secrets.

To turn it on: **Settings → Pages → Source: "Deploy from a branch" → `main` / `/ (root)`**. A `.nojekyll`
file is already committed so Jekyll doesn't touch the `app/` directory.

---
Part of the [AI Frontier Showcase](https://github.com/carlosrymer/ai-frontier-showcase-builds) —
a running log of real-world builds trialing frontier AI models and frameworks as they ship.
