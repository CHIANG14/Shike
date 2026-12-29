/**
 * SVG 图表组件模块：
 * - 体重趋势折线面积图
 * - 运动消耗柱状图
 * - 饮食周期统计（热量达标柱状图、宏量日均条、热量缺口 vs 体重双轴对照图）
 */

import { SH } from './data.js';

export function weightChartHTML(list) {
  const pts = list.slice(-14);
  if (pts.length < 2) {
    return '<div class="chart-empty">再记录 1 次体重，这里就会画出趋势曲线。</div>';
  }
  const W = 320, H = 122, padX = 16, padY = 18;
  const vals = pts.map((p) => p.weight);
  const min = Math.min(...vals), max = Math.max(...vals);
  const span = Math.max(0.6, max - min);
  const coords = pts.map((p, i) => ({
    x: padX + (i / (pts.length - 1)) * (W - padX * 2),
    y: H - padY - ((p.weight - min) / span) * (H - padY * 2),
    p
  }));
  const line = coords.map((c, i) => `${i ? 'L' : 'M'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const area = `${line} L${coords[coords.length - 1].x.toFixed(1)},${H - 6} L${coords[0].x.toFixed(1)},${H - 6} Z`;
  return `<svg class="weight-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="体重趋势曲线">
    <defs><linearGradient id="wtArea" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#1D4B3A" stop-opacity=".22"/><stop offset="100%" stop-color="#1D4B3A" stop-opacity="0"/></linearGradient></defs>
    <line x1="${padX}" y1="${padY}" x2="${W - padX}" y2="${padY}" stroke="rgba(32,49,39,.08)" stroke-dasharray="3 4"/>
    <line x1="${padX}" y1="${H - padY}" x2="${W - padX}" y2="${H - padY}" stroke="rgba(32,49,39,.08)"/>
    <path d="${area}" fill="url(#wtArea)"/><path d="${line}" fill="none" stroke="#1D4B3A" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
    ${coords.map((c, i) => `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="${i === coords.length - 1 ? 4.4 : 2.8}" fill="${i === coords.length - 1 ? '#D8F171' : '#FFFCF6'}" stroke="#1D4B3A" stroke-width="2"/>`).join('')}
  </svg>`;
}

export function workoutChartHTML(v) {
  const max = Math.max(120, ...v.buckets.map((b) => b.calories));
  return `<div class="workout-chart" style="--cols:${v.buckets.length}" aria-label="运动热量消耗图">${v.buckets.map((b) => {
    const pct = b.calories > 0 ? Math.max(10, Math.round((b.calories / max) * 100)) : 0;
    return `<div class="wc-col${b.active ? ' active' : ''}${b.calories > 0 ? ' has' : ''}">
      <div class="wc-val">${b.calories > 0 ? SH.fmtKcal(b.calories) : ''}</div>
      <div class="wc-bar-wrap"><div class="wc-bar" style="height:${pct}%"></div></div>
      <div class="wc-label">${SH.esc(b.label)}</div>
    </div>`;
  }).join('')}</div>`;
}

export function dietCaloriesChartHTML(stats, goalKcal) {
  const series = stats.series || [];
  const W = 336, H = 138, padL = 10, padR = 10, padT = 18, padB = 22;
  const maxVal = Math.max(goalKcal * 1.25, 1600, ...series.map((d) => Math.max(d.calories, d.budget)));
  const chartH = H - padT - padB;
  const plotW = W - padL - padR;
  const step = plotW / Math.max(1, series.length);
  const barW = Math.max(4, Math.min(22, step * 0.62));
  const goalY = padT + chartH - (goalKcal / maxVal) * chartH;

  const bars = series.map((d, i) => {
    const x = padL + i * step + (step - barW) / 2;
    const h = d.calories > 0 ? Math.max(3, (d.calories / maxVal) * chartH) : 0;
    const y = padT + chartH - h;
    const fill = !d.hasLog ? 'rgba(32,49,39,.08)' : (d.calories > d.budget * 1.1 ? '#F28B5C' : (d.onTarget ? '#1D4B3A' : '#6F9882'));
    const showLbl = series.length <= 7 || i === 0 || i === series.length - 1 || i % Math.ceil(series.length / 6) === 0;
    return `<rect x="${x.toFixed(1)}" y="${(d.hasLog ? y : padT + chartH - 3).toFixed(1)}" width="${barW.toFixed(1)}" height="${(d.hasLog ? h : 3).toFixed(1)}" rx="3" fill="${fill}"/>` +
      (showLbl ? `<text x="${(x + barW / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle" font-size="9" fill="#7F897E">${SH.esc(d.shortLabel)}</text>` : '');
  }).join('');

  return `<svg class="diet-chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="周期每日热量摄入柱状图">
    <line x1="${padL}" y1="${goalY.toFixed(1)}" x2="${W - padR}" y2="${goalY.toFixed(1)}" stroke="#A74E38" stroke-width="1.2" stroke-dasharray="4 3" opacity=".75"/>
    <text x="${W - padR}" y="${Math.max(11, goalY - 4).toFixed(1)}" text-anchor="end" font-size="9" fill="#A74E38">目标 ${SH.fmtKcal(goalKcal)}</text>
    ${bars}
  </svg>`;
}

export function deficitWeightChartHTML(stats) {
  const series = stats.series || [];
  const weightPts = series.map((d, idx) => ({ idx, weight: d.weight, date: d.shortLabel })).filter((x) => x.weight != null);
  const deficitPts = series.map((d, idx) => ({ idx, deficit: d.deficit })).filter((x) => x.deficit != null);
  if (!deficitPts.length && weightPts.length < 2) {
    return '<div class="chart-empty">记录几天饮食与体重后，这里将呈现热量缺口与体重变化对照图。</div>';
  }
  const W = 336, H = 136, padL = 14, padR = 14, padT = 18, padB = 22;
  const chartH = H - padT - padB;
  const plotW = W - padL - padR;
  const n = Math.max(1, series.length);
  const step = plotW / n;
  const zeroY = padT + chartH * 0.55;

  const maxAbsDef = Math.max(300, ...deficitPts.map((x) => Math.abs(x.deficit)));
  const barW = Math.max(4, Math.min(18, step * 0.52));
  const bars = series.map((d, i) => {
    if (d.deficit == null) return '';
    const x = padL + i * step + (step - barW) / 2;
    const h = Math.max(3, (Math.abs(d.deficit) / maxAbsDef) * (chartH * 0.42));
    const y = d.deficit >= 0 ? zeroY - h : zeroY;
    const fill = d.deficit >= 0 ? 'rgba(29,75,58,.28)' : 'rgba(242,139,92,.38)';
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="2.5" fill="${fill}"/>`;
  }).join('');

  let wtSvg = '';
  if (weightPts.length >= 2) {
    const minW = Math.min(...weightPts.map((p) => p.weight));
    const maxW = Math.max(...weightPts.map((p) => p.weight));
    const span = Math.max(0.5, maxW - minW);
    const coords = weightPts.map((p) => ({
      x: padL + p.idx * step + step / 2,
      y: padT + chartH - ((p.weight - minW) / span) * (chartH - 12) - 6,
      w: p.weight
    }));
    const dPath = coords.map((c, i) => `${i ? 'L' : 'M'}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    wtSvg = `<path d="${dPath}" fill="none" stroke="#1D4B3A" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>` +
      coords.map((c) => `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="3.4" fill="#D8F171" stroke="#1D4B3A" stroke-width="1.8"/>`).join('');
  }

  return `<svg class="diet-chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="热量缺口与体重变化对照图">
    <line x1="${padL}" y1="${zeroY.toFixed(1)}" x2="${W - padR}" y2="${zeroY.toFixed(1)}" stroke="rgba(32,49,39,.14)" stroke-dasharray="3 3"/>
    ${bars}
    ${wtSvg}
    <text x="${padL}" y="12" font-size="9" fill="#4D5C51">绿柱：热量缺口（预算&gt;摄入） · 橙柱：超预算 · 折线：体重</text>
    <text x="${padL}" y="${H - 5}" font-size="9" fill="#7F897E">${SH.esc(stats.start.slice(5))}</text>
    <text x="${W - padR}" y="${H - 5}" text-anchor="end" font-size="9" fill="#7F897E">${SH.esc(stats.end.slice(5))}</text>
  </svg>`;
}
