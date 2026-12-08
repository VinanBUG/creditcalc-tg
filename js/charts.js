// SVG-діаграми: структура виплат, залишок боргу, виплати по роках (як ui/Charts.kt).

import { years } from './calc.js';
import * as F from './fmt.js';

export const COLORS = {
  principal: '#6366F1',
  interest: '#F59E0B',
  fees: '#EC4899',
  extra: '#10B981',
  insurance: '#0EA5E9',
};

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Кільцева діаграма: частки тіла, відсотків, комісій і страховки. */
export function donut(r, cur) {
  const parts = [
    ['Тіло кредиту', r.input.amount, COLORS.principal],
    ['Відсотки', r.totalInterest, COLORS.interest],
    ['Комісії', r.totalFees, COLORS.fees],
    ['Страховка', r.totalInsurance, COLORS.insurance],
  ].filter((p) => p[1] > 0.005);
  const total = parts.reduce((s, p) => s + p[1], 0);
  const R = 52;
  const C = 2 * Math.PI * R;
  let offset = 0;
  const arcs = parts.map(([, v, color]) => {
    const len = (v / total) * C;
    const gap = parts.length > 1 ? Math.min(2, len / 3) : 0;
    const s = `<circle r="${R}" cx="70" cy="70" fill="none" stroke="${color}" stroke-width="18"
      stroke-dasharray="${Math.max(len - gap, 0.01)} ${C}" stroke-dashoffset="${-offset}" transform="rotate(-90 70 70)"/>`;
    offset += len;
    return s;
  }).join('');
  const legend = parts.map(([label, v, color]) => `
    <div class="legend-row"><i style="background:${color}"></i><span>${esc(label)}</span>
    <b>${F.money0(v, cur)}</b><small>${F.percent((v / total) * 100)}</small></div>`).join('');
  return `<div class="donut">
    <svg viewBox="0 0 140 140" width="140" height="140">
      <circle r="${R}" cx="70" cy="70" fill="none" stroke="var(--line)" stroke-width="18"/>${arcs}
      <text x="70" y="66" text-anchor="middle" class="donut-big">${F.percent(r.overpaymentPercent)}</text>
      <text x="70" y="84" text-anchor="middle" class="donut-small">переплата</text>
    </svg>
    <div class="legend">${legend}</div>
  </div>`;
}

/** Залишок боргу з часом; пунктир — сценарій без дострокових погашень. */
export function balanceChart(r, cur) {
  const W = 320;
  const H = 150;
  const pad = { l: 8, r: 8, t: 10, b: 22 };
  const series = [r.input.amount, ...r.rows.map((x) => x.balance)];
  const base = r.baseline ? [r.input.amount, ...r.baseline.rows.map((x) => x.balance)] : null;
  const n = Math.max(series.length, base ? base.length : 0) - 1;
  const max = r.input.amount || 1;
  const x = (i) => pad.l + (i / Math.max(n, 1)) * (W - pad.l - pad.r);
  const y = (v) => pad.t + (1 - v / max) * (H - pad.t - pad.b);
  const path = (s) => s.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const area = `${path(series)}L${x(series.length - 1).toFixed(1)},${y(0)}L${x(0)},${y(0)}Z`;
  const yearsCount = Math.ceil(n / 12);
  const step = Math.max(1, Math.ceil(yearsCount / 6));
  let ticks = '';
  for (let k = step; k * 12 <= n; k += step) {
    ticks += `<line x1="${x(k * 12)}" x2="${x(k * 12)}" y1="${pad.t}" y2="${H - pad.b}" class="grid"/>
      <text x="${x(k * 12)}" y="${H - 6}" text-anchor="middle" class="axis">${k} р.</text>`;
  }
  return `<svg viewBox="0 0 ${W} ${H}" class="chart">
    <defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${COLORS.principal}" stop-opacity=".35"/>
      <stop offset="1" stop-color="${COLORS.principal}" stop-opacity="0"/></linearGradient></defs>
    ${ticks}
    <path d="${area}" fill="url(#bg)"/>
    ${base ? `<path d="${path(base)}" fill="none" stroke="var(--hint)" stroke-width="1.5" stroke-dasharray="4 4"/>` : ''}
    <path d="${path(series)}" fill="none" stroke="${COLORS.principal}" stroke-width="2.5" stroke-linejoin="round"/>
  </svg>
  <div class="chart-caption"><span>${F.money0(r.input.amount, cur)}</span>
    ${base ? '<span><i class="dash"></i>без дострокових</span>' : ''}<span>${F.date(r.endDate)}</span></div>`;
}

/** Виплати тіла й відсотків по роках. */
export function yearBars(r, cur) {
  const ys = years(r);
  const W = 320;
  const H = 150;
  const pad = { l: 4, r: 4, t: 8, b: 22 };
  const max = Math.max(...ys.map((y) => y.principal + y.extra + y.interest), 1);
  const bw = (W - pad.l - pad.r) / ys.length;
  const h = (v) => (v / max) * (H - pad.t - pad.b);
  const showEvery = Math.max(1, Math.ceil(ys.length / 10));
  const bars = ys.map((y, i) => {
    const x0 = pad.l + i * bw + bw * 0.15;
    const w = bw * 0.7;
    const hp = h(y.principal + y.extra);
    const hi = h(y.interest);
    const base = H - pad.b;
    return `<rect x="${x0.toFixed(1)}" y="${(base - hp).toFixed(1)}" width="${w.toFixed(1)}" height="${hp.toFixed(1)}" fill="${COLORS.principal}" rx="2"/>
      <rect x="${x0.toFixed(1)}" y="${(base - hp - hi).toFixed(1)}" width="${w.toFixed(1)}" height="${hi.toFixed(1)}" fill="${COLORS.interest}" rx="2"/>
      ${i % showEvery === 0 ? `<text x="${(x0 + w / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle" class="axis">${y.year}</text>` : ''}`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="chart">${bars}</svg>
    <div class="chart-caption"><span><i style="background:${COLORS.principal}"></i>Тіло</span>
    <span><i style="background:${COLORS.interest}"></i>Відсотки</span><span>макс. ${F.money0(max, cur)}/рік</span></div>`;
}
