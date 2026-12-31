// Strategy tab. This file only draws the page. The strategy itself is private: it is a JSON file that an
// admin loads here, saved in Supabase (admin_settings) behind the admin login. Never commit it to this repo.
(function () {
  'use strict';
  const KEY = 'strategy-current';
  let ctx, root, doc, current, loading;

  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const arr = (v) => (Array.isArray(v) ? v : []);
  const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const usd = (m) => (Math.abs(m) >= 999.5 ? `$${(m / 1000).toFixed(1)}B` : `$${m.toFixed(1)}M`); // values are in $ millions
  const cell = (c) => (c && typeof c === 'object'
    ? (/^(https:\/\/|mailto:)/i.test(c.href) ? `<a href="${esc(c.href)}"${/^https/i.test(c.href) ? ' target="_blank" rel="noopener noreferrer"' : ''}>${esc(c.t)}</a>` : esc(c.t))
    : esc(c));
  const day = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '');

  const draw = {
    text: (b) => `<p>${esc(b.text)}</p>`,
    heading: (b) => `<div class="sg-h"><h3>${esc(b.text)}</h3>${b.sub ? `<p>${esc(b.sub)}</p>` : ''}</div>`,
    list: (b) => `<ul class="sg-list">${arr(b.items).map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`,
    callout: (b) => `<div class="sg-call${b.kind === 'warn' ? ' warn' : ''}"><b>${esc(b.title)}</b><p>${esc(b.text)}</p></div>`,
    kpis: (b) => `<div class="kpis sg-kpis">${arr(b.items).map((k) => `<div class="kpi"><div class="label">${esc(k.label)}</div><div class="value">${esc(k.value)}</div><div class="hint">${esc(k.hint)}</div></div>`).join('')}</div>`,
    table: (b) => {
      const num = (i) => (arr(b.num).includes(i) ? ' class="num"' : '');
      return `<div class="table-wrap sg-table" tabindex="0" role="region" aria-label="Table: ${esc(arr(b.columns).join(', '))}"><table><thead><tr>${arr(b.columns).map((c, i) => `<th scope="col"${num(i)}>${esc(c)}</th>`).join('')}</tr></thead><tbody>${arr(b.rows).map((r) => `<tr>${arr(r).map((c, i) => `<td${num(i)}>${r[0] === 'Total' ? `<b>${cell(c)}</b>` : cell(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    },
    forecast: (b) => {
      const max = Math.max(1, ...arr(b.rows).map((r) => Math.max(n(r.actual), n(r.high)))), w = (v) => `${(Math.max(0, n(v)) / max * 100).toFixed(2)}%`;
      return `<div><div class="sg-key"><span><i style="background:var(--past)"></i>FY2026 actual</span><span><i style="background:var(--fc)"></i>FY2027 forecast</span><span><i class="r"></i>Likely range</span></div>${arr(b.rows).map((r) => `<div class="sg-row"><span>${esc(r.label)}</span><span class="plot" aria-hidden="true"><i style="width:${w(r.actual)};background:var(--past)"></i><i style="width:${w(r.forecast)};background:var(--fc)"></i><u style="left:${w(r.low)};width:${w(n(r.high) - n(r.low))}"></u></span><span class="v"><b>${usd(n(r.forecast))}</b><span>was ${usd(n(r.actual))}</span></span></div>`).join('')}</div>`;
    },
    columns: (b) => {
      const max = Math.max(1, ...arr(b.items).map((i) => n(i.value))), f = arr(b.items).find((i) => i.forecast);
      return `<div><div class="sg-h"><h3>${esc(b.title)}</h3>${f ? `<p>Forecast range: ${usd(n(f.low))} to ${usd(n(f.high))}</p>` : ''}</div><div class="sg-cols">${arr(b.items).map((i) => `<div>${usd(n(i.value))}<i style="height:${(Math.max(0, n(i.value)) / max * 82).toFixed(1)}%;background:var(${i.forecast ? '--fc' : '--past'})"></i></div>`).join('')}</div><div class="sg-names">${arr(b.items).map((i) => `<span>${esc(i.label)}</span>`).join('')}</div></div>`;
    },
    actions: (b, k) => `<ul class="sg-act">${arr(b.items).map((a, i) => `<li><time datetime="${esc(a.due)}">${esc(day(a.due))}</time><div><b>${esc(a.title)}</b><div class="sub">${esc([a.owner, a.note].filter(Boolean).join('. '))}</div></div><button type="button" class="btn btn-sm" data-step="${k}.${i}">Add to Tasks</button></li>`).join('')}</ul>`,
    template: (b, k) => `<div class="sg-tpl"><div><span>${esc(b.title)}</span><button type="button" class="btn btn-sm" data-copy="${k}">Copy</button></div><pre>${esc(b.body)}</pre></div>`,
  };

  const picker = (label, cls) => `<button type="button" class="btn ${cls}" data-load>${label}</button><input type="file" accept=".json,application/json" hidden />`;
  function render() {
    if (!doc) {
      root.innerHTML = `<div class="page-head"><div><h2>Strategy</h2></div></div><div class="card sg-empty"><h3>No strategy loaded yet</h3><p>Choose the strategy file from the CARRIGON folder on your computer. It's saved behind the admin login, so every admin can read it here and the public can't.</p>${picker('Choose strategy file', 'btn-primary')}</div>`;
      return;
    }
    const s = doc.sections.find((x) => x.id === current) || doc.sections[0];
    current = s.id;
    root.innerHTML = `<div class="page-head"><div><h2>${esc(doc.title || 'Strategy')}</h2><p>${esc(doc.subtitle)}</p></div><div>${picker('Replace file', '')}</div></div>
      <nav class="sg-nav" aria-label="Strategy sections">${doc.sections.map((x) => `<button type="button" data-sec="${esc(x.id)}"${x.id === current ? ' aria-current="page"' : ''}>${esc(x.title)}</button>`).join('')}</nav>
      <div class="card sg-body">${arr(s.blocks).map((b, i) => (b && Object.hasOwn(draw, b.type) ? draw[b.type](b, i) : '')).join('')}</div>`;
  }

  function parse(text) {
    const d = JSON.parse(text);
    if (d?.kind !== 'carrigon-strategy' || !Array.isArray(d.sections) || !d.sections.length || !d.sections.every((s) => s && s.id && s.title)) throw new Error('not a strategy file');
    return d;
  }

  async function load(file) {
    let text, next;
    try { text = await file.text(); next = parse(text); } catch (_) { ctx.toast("That isn't a strategy file. Choose the .json file from the strategy folder."); return; }
    if (doc && !confirm('Replace the current strategy for all admins?')) return;
    try { await ctx.saveSetting(KEY, text); } catch (err) { ctx.toast("The strategy didn't save: " + err.message); return; }
    doc = next; current = null; render();
    ctx.toast('Strategy saved');
  }

  function init(c) {
    ctx = c;
    root = document.getElementById('strategy');
    root.addEventListener('change', (e) => { if (e.target.type === 'file' && e.target.files[0]) { load(e.target.files[0]); e.target.value = ''; } });
    root.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if ('load' in b.dataset) { b.nextElementSibling.click(); return; }
      if (b.dataset.sec) { current = b.dataset.sec; render(); root.querySelector('[aria-current]').focus({ preventScroll: true }); window.scrollTo(0, 0); return; }
      const blocks = doc?.sections.find((x) => x.id === current)?.blocks;
      if (b.dataset.copy) {
        try { await navigator.clipboard.writeText(blocks[b.dataset.copy].body); ctx.toast('Copied'); } catch (_) { ctx.toast("Couldn't copy. Select the text and copy it instead."); }
      }
      if (b.dataset.step) {
        const [k, i] = b.dataset.step.split('.'), a = blocks[k].items[i];
        b.disabled = true;
        try {
          // The task is matched on its title so the same step isn't added twice.
          if ((await ctx.listTasks()).some((t) => t.title === a.title)) { b.textContent = 'In Tasks'; ctx.toast('Already on the Tasks tab'); return; }
          await ctx.addTask({ title: a.title, due_date: a.due || null, assigned_to: null, status: 'todo', notes: [a.owner && 'Owner: ' + a.owner, a.note].filter(Boolean).join('\n') || null });
          b.textContent = 'In Tasks'; ctx.toast('Added to Tasks');
        } catch (err) { b.disabled = false; ctx.toast("Couldn't add the task: " + err.message); }
      }
    });
  }

  async function open() {
    if (doc || loading) return;
    loading = true;
    root.innerHTML = '<p class="empty">Loading strategy…</p>';
    try {
      const saved = await ctx.getSetting(KEY);
      doc = saved ? parse(saved) : null;
      render();
    } catch (_) {
      root.innerHTML = '<div class="banner error">The strategy didn\'t load. Check your connection, then open this tab again.</div>';
    } finally { loading = false; }
  }
  // Signing out clears the private content from the page.
  function clear() { doc = null; current = null; if (root) root.innerHTML = ''; }
  window.CarrigonStrategy = { init, open, clear };
})();
