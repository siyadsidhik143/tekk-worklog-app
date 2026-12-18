/**
 * charts.js — lightweight, dependency-free charts (HTML/SVG).
 * Chosen over Chart.js so the app works fully offline from file://.
 * Colours come from CSS variables, so charts follow light/dark themes.
 */
OWT.charts = (() => {
  const esc = OWT.utils.escapeHtml;
  const PALETTE = ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c6)', 'var(--c7)', 'var(--c8)'];

  /** Horizontal bars. data: [{ label, value, display?, color? }] */
  function bars(data, { empty = 'No data for this period.', max } = {}) {
    const rows = data.filter((d) => d.value > 0 || d.keep);
    if (!rows.length) return `<p class="chart-empty">${esc(empty)}</p>`;
    const top = max || Math.max(...rows.map((d) => d.value), 1);
    return `<div class="hbars">${rows.map((d, i) => `
      <div class="hbar" title="${esc(d.label)}: ${esc(d.display ?? d.value)}">
        <span class="hbar-label">${esc(d.label)}</span>
        <span class="hbar-track"><span class="hbar-fill" style="width:${d.value > 0 ? Math.max(2, (d.value / top) * 100) : 0}%;background:${d.color || PALETTE[i % PALETTE.length]}"></span></span>
        <span class="hbar-value">${esc(d.display ?? d.value)}</span>
      </div>`).join('')}</div>`;
  }

  /** Donut chart with legend. data: [{ label, value, display? }] */
  function donut(data, { empty = 'No data for this period.', centerLabel = '', centerValue = '' } = {}) {
    const rows = data.filter((d) => d.value > 0);
    const total = rows.reduce((a, d) => a + d.value, 0);
    if (!total) return `<p class="chart-empty">${esc(empty)}</p>`;
    const R = 15.9155; // circumference = 100
    let offset = 25;
    const segs = rows.map((d, i) => {
      const pct = (d.value / total) * 100;
      const s = `<circle r="${R}" cx="21" cy="21" fill="transparent" stroke="${d.color || PALETTE[i % PALETTE.length]}" stroke-width="6" stroke-dasharray="${pct} ${100 - pct}" stroke-dashoffset="${offset}"><title>${esc(d.label)}: ${esc(d.display ?? d.value)} (${Math.round(pct)}%)</title></circle>`;
      offset -= pct;
      return s;
    }).join('');
    return `<div class="donut-wrap">
      <svg viewBox="0 0 42 42" class="donut" role="img" aria-label="Distribution chart">
        <circle r="${R}" cx="21" cy="21" fill="transparent" stroke="var(--surface-2)" stroke-width="6"></circle>${segs}
        <text x="21" y="20.5" text-anchor="middle" class="donut-value">${esc(centerValue)}</text>
        <text x="21" y="25.5" text-anchor="middle" class="donut-label">${esc(centerLabel)}</text>
      </svg>
      <ul class="legend">${rows.map((d, i) => `<li><span class="dot" style="background:${d.color || PALETTE[i % PALETTE.length]}"></span><span class="legend-label">${esc(d.label)}</span><span class="legend-value">${esc(d.display ?? d.value)}</span></li>`).join('')}</ul>
    </div>`;
  }

  /** Vertical columns (e.g. hours per day). data: [{ label, value, display?, sub? }] */
  function columns(data, { empty = 'No data for this period.', compare } = {}) {
    if (!data.length || !data.some((d) => d.value > 0 || (d.compare || 0) > 0)) return `<p class="chart-empty">${esc(empty)}</p>`;
    const top = Math.max(...data.map((d) => Math.max(d.value, d.compare || 0)), 1);
    return `<div class="vcols" style="--cols:${data.length}">${data.map((d) => `
      <div class="vcol" title="${esc(d.label)}: ${esc(d.display ?? d.value)}${compare ? ` / ${esc(compare)}: ${esc(d.compareDisplay ?? d.compare ?? 0)}` : ''}">
        <div class="vcol-bars">
          ${compare ? `<span class="vcol-bar compare" style="height:${((d.compare || 0) / top) * 100}%"></span>` : ''}
          <span class="vcol-bar" style="height:${(d.value / top) * 100}%"></span>
        </div>
        ${!compare && data.length <= 14 ? `<span class="vcol-val">${d.value > 0 ? esc(d.display ?? d.value) : ''}</span>` : ''}
        <span class="vcol-label">${esc(d.label)}</span>
      </div>`).join('')}</div>
      ${compare ? `<div class="chart-legend"><span><i class="dot" style="background:var(--c1)"></i>${esc(data.seriesLabel || 'Logged')}</span><span><i class="dot" style="background:var(--c-compare)"></i>${esc(compare)}</span></div>` : ''}`;
  }

  return { bars, donut, columns, PALETTE };
})();
