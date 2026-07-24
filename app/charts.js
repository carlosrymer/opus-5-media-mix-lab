/**
 * Hand-rolled SVG chart primitives. No chart library.
 *
 * Conventions applied throughout, per the data-viz method:
 *   - 2px lines, >=8px markers, 4px rounded data-ends on bars, 2px surface gap
 *     between adjacent fills, 2px surface ring on overlapping marks.
 *   - Recessive grid and axes; text always wears ink tokens, never series color.
 *   - Direct labels on every series (light-mode aqua/yellow sit under 3:1
 *     contrast, so labels are load-bearing relief, not decoration).
 *   - No dual-axis charts anywhere. Where two measures share an x-domain, they
 *     are drawn as two stacked panels, each with its own single y-axis.
 */

const NS = 'http://www.w3.org/2000/svg';

export function el(tag, attrs = {}, children = []) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null) continue;
    node.setAttribute(k, String(v));
  }
  for (const c of [].concat(children)) {
    if (c == null) continue;
    node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return node;
}

export const fmtMoney = (v) =>
  v >= 1000 ? `$${Math.round(v / 1000)}k` : `$${Math.round(v)}`;

export const fmtMoneyFull = (v) =>
  `$${Math.round(v).toLocaleString('en-US')}`;

export const fmtNum = (v, digits = 0) =>
  v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** Nice round tick values covering [0, max]. */
function ticks(max, count = 5) {
  if (max <= 0) return [0];
  const raw = max / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm >= 5 ? 10 : norm >= 2 ? 5 : norm >= 1 ? 2 : 1) * mag;
  const out = [];
  for (let v = 0; v <= max + step * 0.001; v += step) out.push(v);
  return out;
}

function scale(domain, range) {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  const span = d1 - d0 || 1;
  return (v) => r0 + ((v - d0) / span) * (r1 - r0);
}

/**
 * Shared frame: plot area, gridlines, axes, tick labels.
 * Returns the scales and the group to draw marks into.
 */
function frame(svg, { width, height, margin, xDomain, yDomain, xFormat, yFormat, xLabel, yLabel }) {
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;
  const x = scale(xDomain, [margin.left, margin.left + plotW]);
  const y = scale(yDomain, [margin.top + plotH, margin.top]);

  const grid = el('g', { class: 'grid' });
  for (const t of ticks(yDomain[1])) {
    const yy = y(t);
    grid.appendChild(el('line', { x1: margin.left, x2: margin.left + plotW, y1: yy, y2: yy }));
    grid.appendChild(
      el('text', { x: margin.left - 8, y: yy + 4, class: 'tick tick-y' }, yFormat(t))
    );
  }
  svg.appendChild(grid);

  const axis = el('g', { class: 'axis' });
  axis.appendChild(
    el('line', {
      x1: margin.left,
      x2: margin.left + plotW,
      y1: margin.top + plotH,
      y2: margin.top + plotH,
      class: 'baseline',
    })
  );
  for (const t of ticks(xDomain[1], 5)) {
    if (t < xDomain[0]) continue;
    axis.appendChild(
      el(
        'text',
        { x: x(t), y: margin.top + plotH + 18, class: 'tick tick-x' },
        xFormat(t)
      )
    );
  }
  svg.appendChild(axis);

  if (xLabel) {
    svg.appendChild(
      el(
        'text',
        { x: margin.left + plotW / 2, y: height - 4, class: 'axis-label' },
        xLabel
      )
    );
  }
  if (yLabel) {
    svg.appendChild(
      el(
        'text',
        {
          transform: `rotate(-90) translate(${-(margin.top + plotH / 2)} 14)`,
          class: 'axis-label',
        },
        yLabel
      )
    );
  }

  const marks = el('g', { class: 'marks' });
  svg.appendChild(marks);
  return { x, y, marks, plotW, plotH };
}

function makeSvg(width, height, title, desc) {
  const svg = el('svg', {
    viewBox: `0 0 ${width} ${height}`,
    class: 'chart',
    role: 'img',
    'aria-label': title,
    preserveAspectRatio: 'xMidYMid meet',
  });
  svg.appendChild(el('title', {}, title));
  if (desc) svg.appendChild(el('desc', {}, desc));
  return svg;
}

function linePath(points, x, y) {
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p[0]).toFixed(2)},${y(p[1]).toFixed(2)}`).join(' ');
}

/**
 * Push direct labels apart so they never overlap.
 *
 * Direct labels are the contrast relief for the light-mode palette, so two of
 * them landing on top of each other is not a cosmetic issue — it removes the
 * mitigation. Takes [{y, ...}], returns the same objects with y adjusted to
 * respect a minimum gap while staying inside [min, max].
 */
function deoverlap(labels, { gap = 13, min = 0, max = Infinity } = {}) {
  const sorted = [...labels].sort((a, b) => a.y - b.y);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].y - sorted[i - 1].y < gap) sorted[i].y = sorted[i - 1].y + gap;
  }
  // If the stack overflowed the bottom, slide the whole run back up.
  const overflow = sorted.length ? sorted[sorted.length - 1].y - max : 0;
  if (overflow > 0) {
    for (const l of sorted) l.y -= overflow;
  }
  for (const l of sorted) l.y = Math.max(min, l.y);
  return labels;
}

/** Clip marks to the plot rect so an out-of-domain line is cut, not smeared. */
function clipTo(svg, marks, id, { margin, plotW, plotH }) {
  const defs = el('defs');
  defs.appendChild(
    el('clipPath', { id }, [
      el('rect', {
        x: margin.left,
        y: margin.top,
        width: plotW,
        height: plotH,
      }),
    ])
  );
  svg.insertBefore(defs, svg.firstChild);
  marks.setAttribute('clip-path', `url(#${id})`);
}

/* ------------------------------------------------------------------ *
 * Response curves + marginal return
 *
 * Two measures on the same x-domain (weekly spend) but wildly different
 * units — conversions vs conversions-per-$1k. Drawn as two stacked panels
 * sharing an x-axis, never as a dual-axis chart.
 * ------------------------------------------------------------------ */

export function responseCurves(container, { channels, allocation, colors, responseFn, marginalFn }) {
  container.replaceChildren();

  const width = 720;
  const topH = 250;
  const botH = 150;
  const margin = { left: 56, right: 108, top: 16, bottom: 30 };
  const maxSpend = Math.max(...channels.map((c) => Math.min(c.maxSpend, 120000)));

  const samples = channels.map((ch) =>
    Array.from({ length: 101 }, (_, i) => {
      const spend = (maxSpend * i) / 100;
      return [spend, responseFn(spend, ch), marginalFn(spend, ch) * 1000];
    })
  );

  const maxResp = Math.max(...samples.flat().map((p) => p[1]));

  // The marginal panel's y-domain deliberately ignores the near-zero spend
  // region. A fast-saturating channel's marginal return spikes enormously as
  // spend approaches zero — mathematically real, but not an operating point
  // anyone buys at, and letting it set the scale flattens every other channel
  // into an unreadable line along the axis. Scale to the working range instead
  // and clip what overshoots, which is visible rather than silent.
  const workingFloor = maxSpend * 0.04;
  const maxMarg = Math.max(
    ...samples.flat().filter((p) => p[0] >= workingFloor).map((p) => p[2])
  );

  // ---- Panel 1: total weekly response ----
  const svg1 = makeSvg(
    width,
    topH,
    'Weekly conversions by channel spend',
    'Response curves showing diminishing returns as weekly spend rises in each channel.'
  );
  const f1 = frame(svg1, {
    width,
    height: topH,
    margin,
    xDomain: [0, maxSpend],
    yDomain: [0, maxResp * 1.08],
    xFormat: fmtMoney,
    yFormat: (v) => fmtNum(v),
    yLabel: 'Conversions / wk',
  });

  const labels1 = [];
  channels.forEach((ch, i) => {
    const pts = samples[i].map((p) => [p[0], p[1]]);
    f1.marks.appendChild(
      el('path', {
        d: linePath(pts, f1.x, f1.y),
        class: 'series-line',
        style: `stroke: var(${colors[i]})`,
      })
    );
    // Current-spend marker: 2px surface ring so overlapping dots stay readable.
    const cx = f1.x(Math.min(allocation[i], maxSpend));
    const cy = f1.y(responseFn(allocation[i], ch));
    f1.marks.appendChild(
      el('circle', { cx, cy, r: 5.5, class: 'marker', style: `fill: var(${colors[i]})` })
    );
    const last = pts[pts.length - 1];
    labels1.push({ text: ch.name, x: f1.x(last[0]) + 8, y: f1.y(last[1]) + 4, i });
  });

  // Direct labels are the light-mode contrast relief, so they must not collide.
  deoverlap(labels1, { gap: 13, min: margin.top + 8, max: topH - margin.bottom });
  for (const l of labels1) {
    f1.marks.appendChild(el('text', { x: l.x, y: l.y, class: 'series-label' }, l.text));
  }
  container.appendChild(svg1);

  // ---- Panel 2: marginal return, same x-domain ----
  const svg2 = makeSvg(
    width,
    botH,
    'Marginal conversions per additional $1,000 per week',
    'The slope of each response curve: what the next thousand dollars buys.'
  );
  const f2 = frame(svg2, {
    width,
    height: botH,
    margin: { ...margin, top: 10, bottom: 34 },
    xDomain: [0, maxSpend],
    yDomain: [0, maxMarg * 1.08],
    xFormat: fmtMoney,
    yFormat: (v) => fmtNum(v, v < 10 ? 1 : 0),
    xLabel: 'Weekly spend in channel',
    yLabel: 'Conv. / $1k',
  });

  // Clip the marginal panel: the near-zero spike runs off the top of the scale
  // by design, and a hard cut at the plot edge reads as "off the chart" rather
  // than quietly distorting the line.
  clipTo(svg2, f2.marks, 'clip-marginal', {
    margin: { ...margin, top: 10 },
    plotW: f2.plotW,
    plotH: f2.plotH,
  });

  channels.forEach((ch, i) => {
    const pts = samples[i].map((p) => [p[0], p[2]]);
    f2.marks.appendChild(
      el('path', {
        d: linePath(pts, f2.x, f2.y),
        class: 'series-line',
        style: `stroke: var(${colors[i]})`,
      })
    );
    const cx = f2.x(Math.min(allocation[i], maxSpend));
    const cy = f2.y(marginalFn(allocation[i], ch) * 1000);
    f2.marks.appendChild(
      el('circle', { cx, cy, r: 5.5, class: 'marker', style: `fill: var(${colors[i]})` })
    );
  });
  container.appendChild(svg2);
}

/* ------------------------------------------------------------------ *
 * Allocation comparison — grouped bars
 * ------------------------------------------------------------------ */

export function allocationBars(container, { channels, plans, colors }) {
  container.replaceChildren();

  const width = 720;
  const height = 300;
  const margin = { left: 56, right: 16, top: 16, bottom: 56 };
  const plotW = width - margin.left - margin.right;
  const plotH = height - margin.top - margin.bottom;

  const maxVal = Math.max(...plans.flatMap((p) => p.allocation));
  const y = scale([0, maxVal * 1.1], [margin.top + plotH, margin.top]);

  const svg = makeSvg(
    width,
    height,
    'Weekly budget by channel under each allocation plan',
    'Grouped bars comparing how each plan splits the same weekly budget across channels.'
  );

  const grid = el('g', { class: 'grid' });
  for (const t of ticks(maxVal * 1.1)) {
    const yy = y(t);
    grid.appendChild(el('line', { x1: margin.left, x2: margin.left + plotW, y1: yy, y2: yy }));
    grid.appendChild(el('text', { x: margin.left - 8, y: yy + 4, class: 'tick tick-y' }, fmtMoney(t)));
  }
  svg.appendChild(grid);

  const groupW = plotW / channels.length;
  const innerPad = 14;
  // 2px surface gap between adjacent bars, per the mark spec.
  const barGap = 2;
  const barW = (groupW - innerPad * 2 - barGap * (plans.length - 1)) / plans.length;

  channels.forEach((ch, ci) => {
    const gx = margin.left + groupW * ci + innerPad;
    plans.forEach((plan, pi) => {
      const v = plan.allocation[ci];
      const bx = gx + pi * (barW + barGap);
      const by = y(v);
      const bh = Math.max(0, margin.top + plotH - by);
      svg.appendChild(
        el('rect', {
          x: bx.toFixed(2),
          y: by.toFixed(2),
          width: barW.toFixed(2),
          height: bh.toFixed(2),
          // 4px rounded data-end, anchored to the baseline.
          rx: Math.min(4, barW / 2),
          class: `bar bar-${plan.kind}`,
          style: `fill: var(${colors[ci]})`,
        })
      );
    });
    svg.appendChild(
      el(
        'text',
        { x: gx + (groupW - innerPad * 2) / 2, y: margin.top + plotH + 20, class: 'tick tick-x' },
        ch.name
      )
    );
  });

  svg.appendChild(
    el('line', {
      x1: margin.left,
      x2: margin.left + plotW,
      y1: margin.top + plotH,
      y2: margin.top + plotH,
      class: 'baseline',
    })
  );
  container.appendChild(svg);
}

/* ------------------------------------------------------------------ *
 * Efficient frontier
 * ------------------------------------------------------------------ */

export function frontierChart(container, { frontier, currentBudget, currentResponse }) {
  container.replaceChildren();
  if (!frontier.length) return;

  const width = 720;
  const height = 260;
  const margin = { left: 60, right: 20, top: 16, bottom: 46 };

  const maxB = Math.max(...frontier.map((p) => p.budget));
  const maxR = Math.max(...frontier.map((p) => p.response));

  const svg = makeSvg(
    width,
    height,
    'Achievable weekly conversions at each total budget',
    'The optimal frontier: maximum conversions attainable for each weekly budget level. It flattens as every channel saturates.'
  );
  const f = frame(svg, {
    width,
    height,
    margin,
    xDomain: [0, maxB],
    yDomain: [0, maxR * 1.1],
    xFormat: fmtMoney,
    yFormat: (v) => fmtNum(v),
    xLabel: 'Total weekly budget',
    yLabel: 'Conversions / wk',
  });

  f.marks.appendChild(
    el('path', {
      d: linePath(frontier.map((p) => [p.budget, p.response]), f.x, f.y),
      class: 'series-line frontier-line',
    })
  );

  // Where the current budget sits on the frontier.
  const cx = f.x(currentBudget);
  f.marks.appendChild(
    el('line', {
      x1: cx,
      x2: cx,
      y1: margin.top,
      y2: height - margin.bottom,
      class: 'reference-line',
    })
  );
  f.marks.appendChild(
    el('circle', { cx, cy: f.y(currentResponse), r: 6, class: 'marker frontier-marker' })
  );
  f.marks.appendChild(
    el(
      'text',
      { x: cx + 10, y: margin.top + 14, class: 'annotation' },
      `Your budget · ${fmtMoney(currentBudget)}`
    )
  );

  container.appendChild(svg);
}

/* ------------------------------------------------------------------ *
 * Weekly ramp — carryover made visible
 * ------------------------------------------------------------------ */

export function rampChart(container, { series, colors }) {
  container.replaceChildren();

  const width = 720;
  const height = 240;
  const margin = { left: 60, right: 116, top: 16, bottom: 46 };

  const weeks = series[0].points.length;
  const maxV = Math.max(...series.flatMap((s) => s.points));

  const svg = makeSvg(
    width,
    height,
    'Weekly conversions ramping as carryover accumulates',
    'Total weekly conversions over time under each plan. Both ramp from zero because advertising carryover takes weeks to build.'
  );
  const f = frame(svg, {
    width,
    height,
    margin,
    xDomain: [1, weeks],
    yDomain: [0, maxV * 1.1],
    xFormat: (v) => `wk ${Math.round(v)}`,
    yFormat: (v) => fmtNum(v),
    xLabel: 'Weeks since plan launch',
    yLabel: 'Conversions / wk',
  });

  const labels = [];
  series.forEach((s, i) => {
    const pts = s.points.map((v, idx) => [idx + 1, v]);
    f.marks.appendChild(
      el('path', {
        d: linePath(pts, f.x, f.y),
        // The two plans converge closely, so the comparison line is dashed:
        // a second encoding channel beyond hue, which also survives greyscale.
        class: `series-line ${i === 0 ? 'series-dashed' : ''}`,
        style: `stroke: var(${colors[i]})`,
      })
    );
    const last = pts[pts.length - 1];
    labels.push({ text: s.label, x: f.x(last[0]) + 8, y: f.y(last[1]) + 4 });
  });

  deoverlap(labels, { gap: 14, min: margin.top + 8, max: height - margin.bottom });
  for (const l of labels) {
    f.marks.appendChild(el('text', { x: l.x, y: l.y, class: 'series-label' }, l.text));
  }

  container.appendChild(svg);
}
