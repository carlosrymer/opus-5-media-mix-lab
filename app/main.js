import {
  channelResponse,
  marginalResponse,
  totalResponse,
  optimizeAllocation,
  flatAllocation,
  lastTouchAllocation,
  rebalanceToBudget,
  efficientFrontier,
  simulateWeekly,
} from '../src/engine.js';
import { DEFAULT_CHANNELS, DEFAULT_CURRENT, DEFAULT_BUDGET, SERIES_VARS } from './scenario.js';
import {
  responseCurves,
  allocationBars,
  frontierChart,
  rampChart,
  el,
  fmtMoney,
  fmtMoneyFull,
  fmtNum,
} from './charts.js';

const state = {
  channels: DEFAULT_CHANNELS.map((c) => ({ ...c })),
  current: [...DEFAULT_CURRENT],
  budget: DEFAULT_BUDGET,
};

const $ = (sel) => document.querySelector(sel);

/* ------------------------------------------------------------------ *
 * Controls
 * ------------------------------------------------------------------ */

function buildControls() {
  const host = $('#controls');
  host.replaceChildren();

  const budgetRow = document.createElement('div');
  budgetRow.className = 'control budget-control';
  budgetRow.innerHTML = `
    <label for="budget">Total weekly budget</label>
    <div class="control-row">
      <input id="budget" type="range" min="20000" max="320000" step="5000" value="${state.budget}">
      <output id="budget-out">${fmtMoneyFull(state.budget)}</output>
    </div>`;
  host.appendChild(budgetRow);
  budgetRow.querySelector('#budget').addEventListener('input', (e) => {
    state.budget = Number(e.target.value);
    $('#budget-out').textContent = fmtMoneyFull(state.budget);
    // Keep the current plan summing to the budget so comparisons stay fair.
    state.current = rebalanceToBudget(state.current, state.channels, state.budget);
    syncChannelInputs();
    render();
  });

  const fieldset = document.createElement('fieldset');
  fieldset.className = 'channel-controls';
  fieldset.appendChild(
    Object.assign(document.createElement('legend'), {
      textContent: 'Your current plan — weekly spend per channel',
    })
  );

  state.channels.forEach((ch, i) => {
    const row = document.createElement('div');
    row.className = 'control channel-control';
    row.innerHTML = `
      <label for="ch-${ch.id}">
        <span class="swatch" style="background: var(${SERIES_VARS[i]})" aria-hidden="true"></span>
        ${ch.name}
      </label>
      <div class="control-row">
        <input id="ch-${ch.id}" type="range" min="${ch.minSpend}" max="${ch.maxSpend}"
               step="1000" value="${state.current[i]}">
        <output id="out-${ch.id}">${fmtMoneyFull(state.current[i])}</output>
      </div>
      <p class="channel-note">${ch.note}</p>`;
    fieldset.appendChild(row);
    row.querySelector('input').addEventListener('input', (e) => {
      state.current[i] = Number(e.target.value);
      $(`#out-${ch.id}`).textContent = fmtMoneyFull(state.current[i]);
      render();
    });
  });

  host.appendChild(fieldset);

  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'reset';
  reset.textContent = 'Reset scenario';
  reset.addEventListener('click', () => {
    state.channels = DEFAULT_CHANNELS.map((c) => ({ ...c }));
    state.current = [...DEFAULT_CURRENT];
    state.budget = DEFAULT_BUDGET;
    buildControls();
    render();
  });
  host.appendChild(reset);
}

function syncChannelInputs() {
  state.channels.forEach((ch, i) => {
    const input = $(`#ch-${ch.id}`);
    if (input) input.value = String(Math.round(state.current[i]));
    const out = $(`#out-${ch.id}`);
    if (out) out.textContent = fmtMoneyFull(state.current[i]);
  });
}

/* ------------------------------------------------------------------ *
 * Render
 * ------------------------------------------------------------------ */

function render() {
  const { channels, budget } = state;
  const current = rebalanceToBudget(state.current, channels, budget);

  const optimized = optimizeAllocation(channels, budget, 500);
  const flat = flatAllocation(channels, budget);
  const lastTouch = lastTouchAllocation(channels, budget, current);

  const plans = [
    { kind: 'current', label: 'Your plan', allocation: current },
    { kind: 'lasttouch', label: 'Last-touch ROAS split', allocation: lastTouch },
    { kind: 'flat', label: 'Even split', allocation: flat },
  ];
  if (optimized.feasible) {
    plans.push({ kind: 'optimized', label: 'Optimized', allocation: optimized.allocation });
  }
  plans.forEach((p) => {
    p.response = totalResponse(p.allocation, channels);
  });

  renderHeadline(plans, optimized, budget);
  renderPlanTable(plans, channels);

  responseCurves($('#chart-response'), {
    channels,
    allocation: current,
    colors: SERIES_VARS,
    responseFn: channelResponse,
    marginalFn: marginalResponse,
  });

  allocationBars($('#chart-allocation'), { channels, plans, colors: SERIES_VARS });
  renderAllocationLegend(plans);

  frontierChart($('#chart-frontier'), {
    frontier: efficientFrontier(channels, Math.max(budget * 2, 200000), 26, 220),
    currentBudget: budget,
    currentResponse: optimized.feasible ? optimized.response : plans[0].response,
  });

  const weeks = 26;
  const ramp = [
    { label: 'Your plan', points: simulateWeekly(current, channels, weeks).map((w) => w.total) },
  ];
  if (optimized.feasible) {
    ramp.push({
      label: 'Optimized',
      points: simulateWeekly(optimized.allocation, channels, weeks).map((w) => w.total),
    });
  }
  rampChart($('#chart-ramp'), { series: ramp, colors: ['--ink-muted-strong', '--series-1'] });

  renderDataTable(plans, channels);
}

function renderHeadline(plans, optimized, budget) {
  const host = $('#headline');
  host.replaceChildren();

  const currentPlan = plans[0];

  if (!optimized.feasible) {
    host.appendChild(
      Object.assign(document.createElement('p'), {
        className: 'infeasible',
        textContent: `No allocation satisfies these constraints at ${fmtMoneyFull(
          budget
        )}/wk. Channel minimums total ${fmtMoneyFull(
          optimized.minTotal
        )} and maximums total ${fmtMoneyFull(optimized.maxTotal)}.`,
      })
    );
    return;
  }

  const lift = optimized.response / currentPlan.response - 1;
  const lastTouchPlan = plans.find((p) => p.kind === 'lasttouch');
  const vsLastTouch = optimized.response / lastTouchPlan.response - 1;

  const tiles = [
    {
      label: 'Your plan',
      value: fmtNum(currentPlan.response),
      unit: 'conversions / wk',
    },
    {
      label: 'Optimized',
      value: fmtNum(optimized.response),
      unit: 'conversions / wk',
      accent: true,
    },
    {
      label: 'Lift from reallocation',
      value: `${lift >= 0 ? '+' : ''}${(lift * 100).toFixed(1)}%`,
      unit: 'same budget, same curves',
      delta: lift > 0.001 ? 'up' : lift < -0.001 ? 'flat' : 'flat',
    },
    {
      label: 'Optimized vs last-touch split',
      value: `${vsLastTouch >= 0 ? '+' : ''}${(vsLastTouch * 100).toFixed(1)}%`,
      unit: 'the cost of average-ROAS thinking',
    },
  ];

  for (const t of tiles) {
    const tile = document.createElement('div');
    tile.className = `tile${t.accent ? ' tile-accent' : ''}`;
    tile.innerHTML = `
      <div class="tile-label">${t.label}</div>
      <div class="tile-value${t.delta === 'up' ? ' tile-up' : ''}">${t.value}</div>
      <div class="tile-unit">${t.unit}</div>`;
    host.appendChild(tile);
  }
}

function renderPlanTable(plans, channels) {
  const host = $('#plan-summary');
  host.replaceChildren();
  const best = Math.max(...plans.map((p) => p.response));

  for (const plan of plans) {
    const row = document.createElement('div');
    row.className = `plan-row plan-${plan.kind}${plan.response === best ? ' plan-best' : ''}`;
    const pct = ((plan.response / best) * 100).toFixed(1);
    row.innerHTML = `
      <span class="plan-name">${plan.label}</span>
      <span class="plan-bar" aria-hidden="true"><span style="width:${pct}%"></span></span>
      <span class="plan-value">${fmtNum(plan.response)}</span>`;
    host.appendChild(row);
  }
}

function renderAllocationLegend(plans) {
  const host = $('#allocation-legend');
  host.replaceChildren();
  // Bar *color* encodes channel; bar *position and fill treatment* encode plan.
  // The legend below names the plan order so identity is never color-alone.
  for (const plan of plans) {
    const item = document.createElement('span');
    item.className = 'legend-item';
    item.innerHTML = `<span class="legend-key legend-${plan.kind}" aria-hidden="true"></span>${plan.label}`;
    host.appendChild(item);
  }
}

function renderDataTable(plans, channels) {
  const host = $('#data-table');
  host.replaceChildren();

  const table = document.createElement('table');
  const thead = document.createElement('thead');
  thead.innerHTML = `<tr><th scope="col">Channel</th>${plans
    .map((p) => `<th scope="col">${p.label}</th>`)
    .join('')}</tr>`;
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  channels.forEach((ch, i) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `<th scope="row">${ch.name}</th>${plans
      .map((p) => `<td>${fmtMoneyFull(p.allocation[i])}</td>`)
      .join('')}`;
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);

  const tfoot = document.createElement('tfoot');
  tfoot.innerHTML = `<tr><th scope="row">Conversions / wk</th>${plans
    .map((p) => `<td>${fmtNum(p.response)}</td>`)
    .join('')}</tr>`;
  table.appendChild(tfoot);

  host.appendChild(table);
}

/* ------------------------------------------------------------------ *
 * Theme toggle
 * ------------------------------------------------------------------ */

function initTheme() {
  const btn = $('#theme-toggle');
  const stored = localStorage.getItem('mml-theme');
  if (stored) document.documentElement.setAttribute('data-theme', stored);

  btn.addEventListener('click', () => {
    const isDark =
      document.documentElement.getAttribute('data-theme') === 'dark' ||
      (!document.documentElement.hasAttribute('data-theme') &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);
    const next = isDark ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('mml-theme', next);
    render();
  });
}

buildControls();
initTheme();
render();
