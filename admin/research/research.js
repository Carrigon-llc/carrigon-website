// Research tab: FY2026 contract spend by agency and NAICS code.
// data.json is a snapshot from USAspending.gov: rows are [agency, naics, total, sdvosbFirms, sdvosbSetAside] in dollars.
(function () {
  'use strict';
  const MEASURES = { total: 'Total spend', firm: 'To SDVOSB firms', set: 'SDVOSB set-aside' };
  const KEYS = ['total', 'firm', 'set'];
  const TOP = 15;
  const state = { naics: '', agency: '', measure: 'total', all: false, view: 'agency', sort: 'total', dir: -1 };
  let data, titles, root, loading;

  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const full = (v) => (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-US');
  const short = (v) => {
    const a = Math.abs(v), s = v < 0 ? '-$' : '$';
    if (a >= 999.5e6) return s + (a / 1e9).toFixed(1) + 'B';
    if (a >= 999.5e3) return s + (a / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return s + Math.round(a / 1e3) + 'K';
    return s + Math.round(a);
  };
  // Net deobligations can make a percentage meaningless, so those show as n/a.
  const share = (r) => (r.total > 0 && r.firm >= 0 && r.firm <= r.total ? r.firm / r.total : null);
  const pct = (v) => (v === null ? 'n/a' : (v * 100).toFixed(1) + '%');
  const by = (key) => (a, b) => b[key] - a[key] || a.name.localeCompare(b.name);

  const filtered = () => data.rows.filter((r) => (!state.naics || r.naics === state.naics) && (!state.agency || r.agency === state.agency));
  function group(rows, field) {
    const m = new Map();
    rows.forEach((r) => {
      if (!m.has(r[field])) m.set(r[field], { name: r[field], total: 0, firm: 0, set: 0 });
      KEYS.forEach((k) => { m.get(r[field])[k] += r[k]; });
    });
    return [...m.values()];
  }
  const sumUp = (rows) => rows.reduce((t, r) => { KEYS.forEach((k) => { t[k] += r[k]; }); return t; }, { total: 0, firm: 0, set: 0 });

  function tipAttr(title, r) { return ` data-tip="${esc(JSON.stringify([title, r.total, r.firm, r.set]))}"`; }
  function bars(list, field) {
    const total = state.measure === 'total';
    const max = Math.max(1, ...list.map((r) => r[state.measure]));
    return list.map((r) => {
      const v = Math.max(0, r[state.measure]);
      const sd = total ? Math.min(v, Math.max(0, r.firm)) : v;
      const w = (x) => (x / max * 100).toFixed(3) + '%';
      const seg = (x, color, end) => (x / max > 0.0005 ? `<i class="${end ? 'end' : ''}" style="width:${w(x)};background:var(${color})"></i>` : '');
      const rest = v - sd, restShown = rest / max > 0.0005;
      const title = field === 'naics' ? `${r.name} ${titles[r.name]}` : r.name;
      return `<button type="button" class="rs-bar" data-pick="${field}" data-value="${esc(r.name)}"${tipAttr(title, r)} aria-label="${esc(`${title}: ${short(r.total)} total, ${short(r.firm)} to SDVOSB firms, ${short(r.set)} set aside. Filter to this.`)}">
        <span class="nm">${field === 'naics' ? `<b>${esc(r.name)}</b>${esc(titles[r.name])}` : esc(r.name)}</span>
        <span class="plot">${seg(sd, '--sd', !restShown)}${seg(rest, '--rest', true)}<span>${short(r[state.measure])}</span></span></button>`;
    }).join('');
  }
  const legend = () => (state.measure === 'total' ? '<div class="rs-legend"><span><i style="background:var(--sd)"></i>To SDVOSB firms</span><span><i style="background:var(--rest)"></i>To all other firms</span></div>' : '');

  function heat(rows, agencies) {
    const codes = data.naics.map((n) => n[0]).filter((c) => !state.naics || c === state.naics);
    const cell = new Map(rows.map((r) => [r.agency + '|' + r.naics, r]));
    const bin = (v) => (v <= 0 ? 0 : v < 1e6 ? 1 : v < 1e7 ? 2 : v < 1e8 ? 3 : v < 1e9 ? 4 : 5);
    return `<div class="rs-legend">${['Under $1M', '$1M to $10M', '$10M to $100M', '$100M to $1B', '$1B or more'].map((t, i) => `<span><i style="background:var(--h${i + 1})"></i>${t}</span>`).join('')}</div>
      <div class="rs-scroll rs-heat" tabindex="0" role="region" aria-label="Agency by NAICS grid"><table><thead><tr><th scope="col">Agency</th>${codes.map((c) => `<th scope="col" class="num" title="${esc(titles[c])}">${c}</th>`).join('')}</tr></thead><tbody>${agencies.map((a) =>
        `<tr><th scope="row">${esc(a.name)}</th>${codes.map((c) => {
          const r = cell.get(a.name + '|' + c);
          if (!r) return '<td>–</td>';
          const v = r[state.measure];
          return `<td${bin(v) ? ` data-b="${bin(v)}"` : ''}${tipAttr(`${a.name}, ${c} ${titles[c]}`, r)}>${v ? short(v) : '$0'}</td>`;
        }).join('')}</tr>`).join('')}</tbody></table></div>`;
  }

  function tableRows() {
    const rows = filtered();
    const list = state.view === 'both' ? rows.map((r) => ({ ...r, name: r.agency })) : group(rows, state.view);
    list.forEach((r) => { r.share = share(r); });
    const k = state.sort, d = state.dir;
    return list.sort((a, b) => {
      if (k === 'share' && (a.share === null || b.share === null)) return (a.share === null) - (b.share === null);
      const c = typeof a[k] === 'string' ? a[k].localeCompare(b[k]) : a[k] - b[k];
      return c * d || b.total - a.total;
    });
  }
  function columns() {
    const first = state.view === 'naics' ? [['name', 'NAICS code']] : [['name', 'Awarding agency']];
    if (state.view === 'both') first.push(['naics', 'NAICS code']);
    return [...first, ['total', 'Total spend'], ['firm', 'To SDVOSB firms'], ['share', 'SDVOSB share'], ['set', 'SDVOSB set-aside']];
  }
  function drawTable() {
    const cols = columns(), list = tableRows(), t = sumUp(list), text = (k) => k === 'name' || k === 'naics';
    const val = (r, k) => (k === 'share' ? pct(r.share) : text(k) ? (/^\d{6}$/.test(r[k]) ? `${r[k]} ${esc(titles[r[k]])}` : esc(r[k])) : full(r[k]));
    root.querySelector('#rsTable').innerHTML = `<table><thead><tr>${cols.map(([k, l]) => `<th scope="col" class="${text(k) ? '' : 'num'}"${state.sort === k ? ` aria-sort="${state.dir < 0 ? 'descending' : 'ascending'}"` : ''}><button type="button" data-sort="${k}">${l}${state.sort === k ? (state.dir < 0 ? ' ↓' : ' ↑') : ''}</button></th>`).join('')}</tr></thead>
      <tbody>${list.map((r) => `<tr>${cols.map(([k]) => `<td class="${text(k) ? '' : 'num'}${!text(k) && r[k] < 0 ? ' neg' : ''}">${val(r, k)}</td>`).join('')}</tr>`).join('')}</tbody>
      <tfoot><tr>${cols.map(([k], i) => `<td class="${text(k) ? '' : 'num'}">${i === 0 ? 'Total' : k === 'naics' ? '' : k === 'share' ? pct(share(t)) : full(t[k])}</td>`).join('')}</tr></tfoot></table>`;
    root.querySelector('#rsCount').textContent = `${list.length} row${list.length === 1 ? '' : 's'}. Select a column heading to sort.`;
  }

  function draw() {
    const rows = filtered(), t = sumUp(rows);
    const agencies = group(rows, 'agency').sort(by(state.measure)), codes = group(rows, 'naics').sort(by(state.measure));
    const shown = state.all ? agencies : agencies.slice(0, TOP);
    const scope = [state.naics && `${state.naics} ${titles[state.naics]}`, state.agency].filter(Boolean).join(', ') || 'All 10 NAICS codes';
    const kpi = (l, v, h) => `<div class="kpi"><div class="label">${l}</div><div class="value">${v}</div><div class="hint">${h}</div></div>`;
    root.querySelector('#rsClear').hidden = !state.naics && !state.agency;
    root.querySelector('#rsBody').innerHTML = `
      <div class="kpis rs-kpis">${kpi('Total spend', short(t.total), esc(scope))}${kpi('To SDVOSB firms', short(t.firm), 'However the contract was competed')}${kpi('SDVOSB share', pct(share(t)), 'Of total spend')}${kpi('SDVOSB set-aside', short(t.set), 'Includes sole-source awards')}${kpi('Agencies', agencies.length, 'With activity in FY2026')}</div>
      ${rows.length ? '' : '<div class="card empty">This agency had no activity under this code in FY2026.</div>'}
      ${state.naics || !rows.length ? '' : `<div class="card"><h3>${MEASURES[state.measure]} by NAICS code</h3><p class="rs-sub">Select a code to filter the whole page.</p>${legend()}${bars(codes, 'naics')}</div>`}
      ${state.agency || !rows.length ? '' : `<div class="card"><h3>${MEASURES[state.measure]} by agency</h3><p class="rs-sub">Showing ${shown.length} of ${agencies.length} agencies. Select one to filter the whole page.</p>${legend()}${bars(shown, 'agency')}${agencies.length > TOP ? `<button type="button" class="btn rs-more" id="rsMore">${state.all ? `Show top ${TOP}` : `Show all ${agencies.length} agencies`}</button>` : ''}</div>`}
      ${rows.length ? `<div class="card"><h3>${MEASURES[state.measure]}: every agency and code</h3><p class="rs-sub">Color shows the size of each amount. A dash means no activity.</p>${heat(rows, agencies)}</div>` : ''}`;
    drawTable();
  }

  function csv() {
    const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
    const cols = columns();
    const lines = [cols.map((c) => q(c[1])).join(',')].concat(tableRows().map((r) => cols.map(([k]) => (k === 'share' ? (r.share === null ? 'n/a' : r.share.toFixed(4)) : typeof r[k] === 'number' ? r[k] : q(r[k]))).join(',')));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv' }));
    a.download = `carrigon-research-fy2026-${{ agency: 'by-agency', naics: 'by-naics', both: 'agency-and-naics' }[state.view]}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function shell() {
    const names = [...new Set(data.rows.map((r) => r.agency))].sort((a, b) => a.localeCompare(b));
    const opt = (v, l) => `<option value="${esc(v)}">${esc(l)}</option>`;
    root.innerHTML = `
      <div class="page-head"><div><h2>Research</h2><p>Federal contract spend under our NAICS codes, fiscal year 2026 (Oct 2025 to Sep 2026). USAspending.gov data as of ${esc(data.asOf)}.</p></div></div>
      <div class="toolbar rs-filters">
        <label>NAICS code<select id="rsNaics">${opt('', 'All 10 codes')}${data.naics.map(([c, l]) => opt(c, `${c} ${l}`)).join('')}</select></label>
        <label>Agency<select id="rsAgency">${opt('', `All ${names.length} agencies`)}${names.map((n) => opt(n, n)).join('')}</select></label>
        <label>Charts show<select id="rsMeasure">${KEYS.map((k) => opt(k, MEASURES[k])).join('')}</select></label>
        <button type="button" class="btn" id="rsClear" hidden>Clear filters</button>
      </div>
      <div id="rsBody"></div>
      <div class="card"><div class="rs-head"><div><h3>Full table</h3><p class="rs-sub" id="rsCount"></p></div>
        <div class="toolbar"><select id="rsView" aria-label="Table rows">${opt('agency', 'By agency')}${opt('naics', 'By NAICS code')}${opt('both', 'By agency and NAICS code')}</select><button type="button" class="btn" id="rsCsv">Download CSV</button></div></div>
        <div class="rs-scroll" id="rsTable" tabindex="0" role="region" aria-label="Full table"></div></div>
      <div class="card"><h3>Reading the numbers</h3><ul class="rs-notes">
        <li>Spend is net contract obligations by awarding agency. Negative amounts mean more was cancelled than obligated.</li>
        <li>The two SDVOSB measures overlap, so don't add them. One counts who won the money; the other counts awards competed as SDVOSB set-asides or made as SDVOSB sole source.</li>
        <li>Some set-aside winners aren't flagged as SDVOSB in the source data, so the SDVOSB firm figures run slightly low.</li>
        <li>GSA includes purchases it makes for other agencies. Defense includes the Army, Navy, Air Force and defense agencies.</li>
        <li>SDVOSB share shows n/a when cancelled amounts make a percentage meaningless.</li></ul></div>
      <div id="rsTip" role="tooltip" hidden></div>`;
    const $ = (s) => root.querySelector(s);
    const pick = (k, v) => { state[k] = v; $('#rsNaics').value = state.naics; $('#rsAgency').value = state.agency; tip(); draw(); };
    $('#rsNaics').onchange = (e) => pick('naics', e.target.value);
    $('#rsAgency').onchange = (e) => pick('agency', e.target.value);
    $('#rsMeasure').onchange = (e) => pick('measure', e.target.value);
    $('#rsClear').onclick = () => { state.naics = ''; pick('agency', ''); $('#rsNaics').focus(); };
    $('#rsView').onchange = (e) => { state.view = e.target.value; state.sort = 'total'; state.dir = -1; drawTable(); };
    $('#rsCsv').onclick = csv;
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pick]'), s = e.target.closest('[data-sort]');
      if (b) { pick(b.dataset.pick, b.dataset.value); $('#rsClear').focus({ preventScroll: true }); $('.page-head').scrollIntoView({ block: 'center' }); }
      if (s) {
        const k = s.dataset.sort;
        state.dir = state.sort === k ? -state.dir : (k === 'name' || k === 'naics' ? 1 : -1); state.sort = k;
        drawTable(); $(`[data-sort="${k}"]`).focus();
      }
      if (e.target.id === 'rsMore') { state.all = !state.all; draw(); $('#rsMore').focus({ preventScroll: true }); }
    });
    const over = (e) => { const el = e.target.closest?.('[data-tip]'); tip(el, e); };
    root.addEventListener('pointermove', over);
    root.addEventListener('pointerleave', () => tip());
    root.addEventListener('focusin', over);
    root.addEventListener('focusout', () => tip());
    window.addEventListener('scroll', () => tip(), { passive: true });
  }

  function tip(el, e) {
    const box = root.querySelector('#rsTip');
    if (!el) { box.hidden = true; return; }
    const [title, total, firm, set] = JSON.parse(el.dataset.tip);
    const p = document.createElement('p'); p.textContent = title;
    box.replaceChildren(p, ...[['Total spend', full(total)], ['To SDVOSB firms', full(firm)], ['SDVOSB share', pct(share({ total, firm }))], ['SDVOSB set-aside', full(set)]].map(([l, v]) => {
      const d = document.createElement('div'), s = document.createElement('span'), b = document.createElement('b');
      s.textContent = l; b.textContent = v; d.append(s, b); return d;
    }));
    box.hidden = false;
    const r = el.getBoundingClientRect(), x = e.clientX || r.left + 40, y = e.clientY || r.bottom;
    box.style.left = Math.max(8, Math.min(x + 14, innerWidth - box.offsetWidth - 8)) + 'px';
    box.style.top = (y + 16 + box.offsetHeight > innerHeight ? Math.max(8, y - box.offsetHeight - 12) : y + 16) + 'px';
  }

  async function open() {
    root = document.getElementById('research');
    if (data || loading) return;
    loading = true;
    root.innerHTML = '<p class="empty">Loading research…</p>';
    try {
      const res = await fetch('research/data.json');
      if (!res.ok) throw new Error(res.status);
      const d = await res.json();
      d.rows = d.rows.map(([agency, naics, total, firm, set]) => ({ agency, naics, total, firm, set }));
      titles = Object.fromEntries(d.naics);
      data = d;
      shell(); draw();
    } catch (_) {
      data = null;
      root.innerHTML = '<div class="banner error">The research data didn\'t load. Check your connection, then open this tab again.</div>';
    } finally { loading = false; }
  }
  window.CarrigonResearch = { open };
})();
