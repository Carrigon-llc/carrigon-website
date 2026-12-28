// HR & Payroll tab. The math lives in engine.js; storage is passed in by index.html
// (Supabase, or demo.js for sample data). Rules that must hold no matter what the
// browser does are enforced in supabase/migrations/20261228000200_hr_payroll.sql.
(function () {
  'use strict';
  const P = window.CarrigonPayroll;
  const { num, r2, sum, addDays } = P;

  const TABLES = ['hr_settings', 'hr_employees', 'hr_compensation', 'hr_jobs', 'hr_applicants', 'hr_checklist', 'hr_time', 'hr_time_off',
    'hr_plans', 'hr_enrollments', 'hr_expenses', 'hr_pay_runs', 'hr_pay_items', 'hr_tax_payments', 'hr_documents', 'hr_reviews'];
  // Added by the employee portal migration. Until it's run, the rest of the tab works without them.
  const PORTAL_TABLES = ['hr_portal_access', 'hr_requests', 'hr_announcements', 'hr_acknowledgments'];
  const SECTIONS = [['overview', 'Overview'], ['people', 'People'], ['hiring', 'Hiring'], ['time', 'Timesheets'], ['leave', 'Time off'], ['payroll', 'Payroll'], ['taxes', 'Taxes & filings'],
    ['benefits', 'Benefits'], ['expenses', 'Expenses'], ['reviews', 'Reviews & training'], ['documents', 'Documents'], ['portal', 'Employee portal'], ['reports', 'Reports'], ['settings', 'Settings']];
  const TYPES = [['employee', 'Employee (W-2)'], ['contractor', 'Contractor (1099)'], ['partner', 'Partner (K-1)']];
  const STATUS = [['onboarding', 'Onboarding'], ['active', 'Active'], ['leave', 'On leave'], ['terminated', 'Left']];
  const PAY_TYPES = [['annual', 'Per year'], ['hourly', 'Per hour'], ['fixed', 'Fixed amount each payroll']];
  const INDIRECT = ['Overhead', 'General & administrative', 'Bids & proposals', 'Training'];
  const LEAVE = [['pto', 'PTO'], ['sick', 'Sick'], ['holiday', 'Holiday'], ['jury', 'Jury duty'], ['bereavement', 'Bereavement'], ['military', 'Military'], ['parental', 'Parental'], ['unpaid', 'Unpaid']];
  const STAGES = [['applied', 'Applied'], ['screen', 'Screen'], ['interview', 'Interview'], ['offer', 'Offer'], ['hired', 'Hired'], ['rejected', 'Rejected'], ['withdrawn', 'Withdrew']];
  const JOB_STATUS = [['draft', 'Draft'], ['open', 'Open'], ['on_hold', 'On hold'], ['filled', 'Filled'], ['closed', 'Closed']];
  const PLAN_KINDS = [['health', 'Health'], ['dental', 'Dental'], ['vision', 'Vision'], ['hsa', 'HSA'], ['fsa', 'FSA'], ['401k', '401(k)'], ['roth401k', 'Roth 401(k)'], ['life', 'Life'], ['disability', 'Disability'], ['garnishment', 'Garnishment'], ['other', 'Other']];
  const TREATMENTS = [['section125', 'Before all taxes (Section 125)'], ['traditional', 'Before income tax only (401(k))'], ['posttax', 'After tax']];
  const DOC_KINDS = ['Form I-9', 'Form W-4', 'Form VA-4', 'Form W-9', 'Offer letter', 'Employment agreement', 'NDA', 'Contractor agreement', 'Handbook acknowledgment', 'Work authorization', 'Certification', 'License', 'Insurance', 'Policy', 'Equipment issued', 'Other'];
  const REVIEW_KINDS = [['annual', 'Annual review'], ['mid_year', 'Mid-year review'], ['90_day', '90-day review'], ['goal', 'Goal'], ['training', 'Training'], ['disciplinary', 'Disciplinary']];
  const EXPENSE_KINDS = ['Travel', 'Lodging', 'Meals', 'Mileage', 'Software', 'Equipment', 'Training', 'Other'];
  const STATES = 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ').map((s) => [s, s]);
  const REQUEST_KINDS = [['tax', 'Tax withholding change'], ['bank', 'Direct deposit change'], ['benefits', 'Benefits change'], ['pay', 'Pay question'], ['letter', 'Employment letter'], ['correction', 'Fix something in their record'], ['question', 'Question']];
  const FILE_TYPES = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', heic: 'image/heic', webp: 'image/webp' };
  const label = (list, v) => (list.find((x) => x[0] === v) || [v, v || '—'])[1];
  const opts = (list) => list.map((x) => [x, x]);

  // [title, days after hire (b = business days)]
  const CHECKLISTS = {
    employee: [['Signed offer letter', 0], ['Form I-9, section 1 (employee)', 0], ['Form W-4 and state withholding form', 0], ['Direct deposit form', 0], ['Form I-9, section 2 (check ID documents)', '3b'],
      ['Report new hire to the state', 20], ['NDA and IP agreement signed', 0], ['Handbook acknowledgment', 7], ['Email and system accounts', 0], ['Equipment issued', 0], ['Timekeeping training', 5], ['Security awareness training', 30], ['Benefits enrollment', 30], ['90-day review', 90]],
    contractor: [['Signed contractor agreement', 0], ['Form W-9', 0], ['NDA signed', 0], ['Certificate of insurance', 7], ['Payment details', 7], ['Email and system accounts', 0]],
    partner: [['Operating agreement on file', 0], ['Payment details', 7]],
    offboarding: [['Final timesheet approved', 0], ['Final pay processed', 0], ['Accounts and access removed', 0], ['Equipment returned', 7], ['Health coverage continuation notice', 14], ['Clearance debrief, if cleared', 0], ['Exit interview', 7], ['Confirm address for tax forms', 7]],
  };

  let ctx, $, $$, esc, toast, fmtDate, store;
  let db = {};
  let audit = [];
  let loaded = false;
  let portalReady = false;
  let busy = false;
  let loadSeq = 0;
  const view = { section: 'overview', person: null, run: null, week: null, tsPerson: null, tsRows: [], year: null, quarter: null, peopleStatus: 'current', stage: '', reportFrom: null, reportTo: null };

  // ---------- Small helpers ----------
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const cash = (v) => { const n = num(v); return (n < 0 ? '−$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  const person = (id) => db.hr_employees.find((e) => e.id === id);
  const nameOf = (e) => (e ? `${e.first_name} ${e.last_name}` : 'Company');
  const settings = () => { const s = (db.hr_settings[0] || {}).data || {}; return { ...P.DEFAULT_SETTINGS, ...s, suta: s.suta || P.DEFAULT_SETTINGS.suta }; };
  const isCurrent = (e) => e.status !== 'terminated';
  const byName = (a, b) => a.last_name.localeCompare(b.last_name) || a.first_name.localeCompare(b.first_name);
  const people = (all) => db.hr_employees.filter((e) => all || isCurrent(e)).sort(byName);
  const peopleOpts = (all) => people(all).map((e) => [e.id, nameOf(e)]);
  const compsOf = (id) => db.hr_compensation.filter((c) => c.employee_id === id).sort((a, b) => b.effective_date.localeCompare(a.effective_date));
  const contractName = (id) => (ctx.contracts().find((c) => c.id === id) || {}).title || 'Contract';
  const chargeKey = (t) => (t.contract_id ? 'c:' + t.contract_id : 'i:' + t.charge_code);
  const chargeName = (k) => (k === 'unallocated' ? 'No timesheet' : k.startsWith('c:') ? contractName(k.slice(2)) : k.slice(2));
  const wonContracts = () => ctx.contracts().filter((c) => c.status === 'won').map((c) => [c.id, c.title]);
  const payText = (c) => (c ? `${cash(c.rate)} ${label(PAY_TYPES, c.pay_type).toLowerCase()}` : 'Not set');
  const posted = (r) => r.status === 'approved' || r.status === 'paid';
  // Finished pay lines with their run's dates attached.
  const payRows = (year) => {
    const runs = Object.fromEntries(db.hr_pay_runs.filter(posted).map((r) => [r.id, r]));
    return db.hr_pay_items.filter((i) => runs[i.run_id]).map((i) => ({ ...i, pay_date: runs[i.run_id].pay_date, period_start: runs[i.run_id].period_start, period_end: runs[i.run_id].period_end }))
      .filter((i) => !year || i.pay_date.startsWith(String(year)));
  };

  const GOOD = ['active', 'approved', 'paid', 'done', 'hired', 'filled', 'filed'];
  const BAD = ['terminated', 'denied', 'overdue', 'expired', 'rejected', 'void'];
  const INFO = ['open', 'offer', 'interview'];
  const pill = (key, text) => `<span class="pill ${GOOD.includes(key) ? 'won' : BAD.includes(key) ? 'lost' : INFO.includes(key) ? 'submitted' : ['closed', 'withdrawn'].includes(key) ? '' : 'pursuing'}">${esc(text)}</span>`;
  const btn = (act, text, id, cls) => `<button type="button" class="btn btn-sm ${cls || ''}" data-act="${act}"${id ? ` data-key="${esc(id)}"` : ''}>${text}</button>`;
  const link = (act, id, text) => `<button type="button" class="hr-link" data-act="${act}" data-key="${esc(id)}">${esc(text)}</button>`;
  const head = (title, text, actions) => `<div class="page-head"><div><h2>${esc(title)}</h2><p>${text || ''}</p></div><div class="hr-actions">${actions || ''}</div></div>`;
  // cols: [heading, isNumber]; rows: arrays of HTML
  const table = (cols, rows, empty, foot) => (rows.length
    ? `<div class="table-wrap"><table><thead><tr>${cols.map(([h, n]) => `<th${n ? ' class="num"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${cols[i][1] ? ' class="num"' : ''}>${c ?? ''}</td>`).join('')}</tr>`).join('')}</tbody>${foot ? `<tfoot><tr>${foot.map((c, i) => `<th${cols[i][1] ? ' class="num"' : ''}>${c ?? ''}</th>`).join('')}</tr></tfoot>` : ''}</table></div>`
    : `<p class="empty">${empty}</p>`);
  const card = (title, body, actions) => `<div class="card hr-card"><div class="hr-card-head"><h3>${esc(title)}</h3><div class="hr-actions">${actions || ''}</div></div>${body}</div>`;
  const facts = (rows) => `<dl class="hr-facts">${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v === null || v === undefined || v === '' ? '—' : v}</dd></div>`).join('')}</dl>`;
  const kpis = (tiles) => `<div class="kpis hr-kpis">${tiles.map(([l, v, h]) => `<div class="kpi"><div class="label">${esc(l)}</div><div class="value">${esc(v)}</div><div class="hint">${esc(h || '')}</div></div>`).join('')}</div>`;
  const select = (id, list, value, aria) => `<select id="${id}" aria-label="${esc(aria)}">${list.map(([k, l]) => `<option value="${esc(k)}"${String(k) === String(value) ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;

  // ---------- Form dialog ----------
  // fields: { k, label, type, options, required, full, hint, min, step } or { section: 'Title' }
  let formState = null;
  function openForm(f) {
    formState = f;
    const data = f.data || {};
    const field = (x) => {
      if (x.section) return `<div class="form-section">${esc(x.section)}</div>`;
      if (x.html) return `<div class="full hr-form-note">${x.html}</div>`;
      const v = data[x.k] ?? x.value ?? '';
      const id = 'hrf_' + x.k;
      const req = x.required ? ' required' : '';
      if (x.type === 'check') return `<div class="field full"><div class="checks"><label><input type="checkbox" id="${id}" name="${x.k}"${v === true ? ' checked' : ''}/> <span>${esc(x.label)}</span></label></div></div>`;
      let input;
      if (x.type === 'select') input = `<select id="${id}" name="${x.k}"${req}>${x.required && x.blank !== true ? '' : '<option value="">—</option>'}${x.options.map(([k, l]) => `<option value="${esc(k)}"${String(k) === String(v) ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
      else if (x.type === 'file') input = `<input id="${id}" type="file" accept=".pdf,.jpg,.jpeg,.png,.heic,.webp"/>`;
      else if (x.type === 'textarea') input = `<textarea id="${id}" name="${x.k}"${req}>${esc(v)}</textarea>`;
      else input = `<input id="${id}" name="${x.k}" type="${x.type || 'text'}" value="${esc(v)}"${x.type === 'number' ? ` step="${x.step || '0.01'}" min="${x.min ?? 0}"${x.max ? ` max="${x.max}"` : ''} inputmode="decimal"` : ''}${x.pattern ? ` pattern="${x.pattern}" maxlength="${x.max || 40}"` : ''}${req} autocomplete="off"/>`;
      return `<div class="field${x.full || x.type === 'textarea' || x.type === 'file' ? ' full' : ''}"><label for="${id}">${esc(x.label)}${x.required ? ' *' : ''}</label>${input}${x.hint ? `<small>${esc(x.hint)}</small>` : ''}</div>`;
    };
    $('#hrDialogTitle').textContent = f.title;
    $('#hrFormBody').innerHTML = f.fields.map(field).join('');
    $('#hrFormError').textContent = '';
    $('#hrFormSave').textContent = f.save || 'Save';
    $('#hrFormDelete').hidden = !f.onDelete;
    $('#hrDialog').showModal();
    if (f.ready) f.ready($('#hrForm'));
  }
  function readForm() {
    const row = {};
    for (const x of formState.fields) {
      if (!x.k) continue;
      const el = $('#hrf_' + x.k);
      if (x.type === 'check') row[x.k] = el.checked;
      else if (x.type === 'file') row[x.k] = el.files[0] || null;
      else {
        const v = el.value.trim();
        row[x.k] = v === '' ? (x.zero ? 0 : null) : x.type === 'number' ? Number(v) : v;
      }
    }
    return row;
  }

  // Runs a save, reloads and redraws. Returns true when it worked.
  async function save(work, message) {
    if (busy) return false;
    busy = true;
    try {
      await work();
      await load();
      if (message) toast(message);
      return true;
    } catch (err) {
      const msg = friendly(err);
      if ($('#hrDialog').open) $('#hrFormError').textContent = msg;
      else toast(msg);
      return false;
    } finally { busy = false; }
  }
  function friendly(err) {
    const m = err.message || String(err);
    if (/hr_time_one_per_day/.test(m)) return 'There is already an entry for that person, day and charge.';
    if (/hr_compensation_employee_id_effective_date/.test(m)) return 'There is already a pay rate starting that day.';
    if (/foreign key/.test(m)) return 'This is used by other records, so it can\'t be deleted.';
    return m;
  }

  // A standard add/edit form over one table.
  function editRow(tableName, title, fields, row, extra = {}) {
    openForm({
      title: (row && row.id ? 'Edit ' : 'Add ') + title, fields, data: row || {},
      onSave: (v) => save(async () => { const w = extra.map ? extra.map(v) : extra.before ? await extra.before(v) : v; await store.save(tableName, { ...(row && row.id ? { id: row.id } : {}), ...(extra.fixed || {}), ...w }); }, 'Saved'),
      onDelete: row && row.id ? () => confirm(`Delete this ${title}? This can't be undone.`) && save(() => store.remove(tableName, row.id), 'Deleted') : null,
      ready: extra.ready,
    });
  }

  // ---------- Loading ----------
  const setMessage = (html) => { $('#hrBody').innerHTML = `<div class="card">${html}</div>`; };
  async function load() {
    const seq = ++loadSeq;
    // Postgres says 42P01 and the API says PGRST205 when a table isn't there yet.
    const optional = (t) => store.list(t).catch((err) => { if (['42P01', 'PGRST205'].includes(err.code)) return null; throw err; });
    const [results, extra] = await Promise.all([Promise.all(TABLES.map((t) => store.list(t))), Promise.all(PORTAL_TABLES.map(optional))]);
    if (seq !== loadSeq) return;
    portalReady = extra.every(Boolean);
    PORTAL_TABLES.forEach((t, i) => { db[t] = extra[i] || []; });
    TABLES.forEach((t, i) => { db[t] = results[i]; });
    loaded = true;
    render();
  }
  async function open() {
    if (!loaded) setMessage('<p class="empty"><span class="spinner"></span> Loading…</p>');
    const seq = loadSeq;
    try {
      if (!(await store.rpc('is_hr'))) {
        if (seq !== loadSeq) return;
        setMessage(`<h3>You don't have access to HR &amp; Payroll</h3><p class="hr-note">Pay and personal data is limited to people on its own access list. To add someone, run this in the Supabase SQL Editor:</p><pre class="hr-code">insert into public.hr_access (email) values ('${esc(ctx.me())}');</pre>`);
        return;
      }
      if (seq !== loadSeq) return;
      await load();
    } catch (err) {
      if (/is_hr|schema cache|does not exist/i.test(err.message || '')) setMessage('<h3>One setup step left</h3><p class="hr-note">Run <code>supabase/migrations/20261228000200_hr_payroll.sql</code> in the Supabase SQL Editor, then add yourself to <code>hr_access</code>. The steps are in <code>ADMIN_SETUP.md</code>.</p>');
      else setMessage(`<p class="empty">Could not load HR &amp; Payroll: ${esc(err.message)}</p>`);
    }
  }
  function clear() { loadSeq++; db = {}; audit = []; loaded = false; view.person = view.run = view.tsPerson = null; $('#hrBody').innerHTML = ''; if ($('#hrDialog').open) $('#hrDialog').close(); if ($('#hrStub').open) $('#hrStub').close(); $('#hrStubBody').innerHTML = ''; }

  function render() {
    if (!loaded) return;
    $('#hrNav').innerHTML = SECTIONS.map(([k, l]) => `<button type="button" data-section="${k}"${k === view.section ? ' aria-current="page"' : ''}>${esc(l)}</button>`).join('');
    $('#hrNavSelect').innerHTML = SECTIONS.map(([k, l]) => `<option value="${k}"${k === view.section ? ' selected' : ''}>${esc(l)}</option>`).join('');
    $('#hrBody').innerHTML = pages[view.section]();
  }
  const go = (section, extra) => { Object.assign(view, { person: null, run: null }, extra, { section }); render(); window.scrollTo(0, 0); };

  // ---------- What needs attention ----------
  function filings() {
    const now = today();
    const y = +now.slice(0, 4);
    const out = [];
    const w2 = db.hr_employees.filter((e) => e.worker_type === 'employee');
    const add = (key, title, due, how) => out.push({ key, title, due: P.nextBusinessDay(due), how, filed: db.hr_documents.find((d) => d.kind === 'filing' && d.title === key) });
    for (const year of [y - 1, y]) {
      const had = (type) => payRows(year).some((r) => r.worker_type === type);
      const staffed = (from, to) => w2.some((e) => e.hire_date <= to && (!e.termination_date || e.termination_date >= from)) || payRows(year).some((r) => r.worker_type === 'employee' && r.pay_date >= from && r.pay_date <= to);
      const states = [...new Set([...w2.filter((e) => e.hire_date <= year + '-12-31' && (!e.termination_date || e.termination_date >= year + '-01-01')).map((e) => e.work_state), ...payRows(year).filter((r) => r.worker_type === 'employee').map((r) => r.work_state)])];
      for (let q = 1; q <= 4; q++) {
        const from = P.ymd(year, q * 3 - 2, 1);
        const to = P.ymd(year, q * 3 + 1, 0);
        const due = P.ymd(year, q * 3 + 2, 0);
        if (!staffed(from, to)) continue;
        add(`${year} Q${q} Form 941`, `Form 941, ${year} Q${q}`, due, 'IRS e-file');
        states.forEach((s) => {
          if (s === 'VA') {
            add(`${year} Q${q} VA withholding`, `Virginia withholding return (${settings().va_deposits === 'semiweekly' ? 'VA-16' : 'VA-5'}), ${year} Q${q}`, due, 'Virginia Tax Business Account');
            add(`${year} Q${q} VA unemployment`, `Virginia unemployment wage report, ${year} Q${q}`, due, 'Virginia Employment Commission');
          } else if (s === 'FL') add(`${year} Q${q} FL RT-6`, `Florida reemployment tax (RT-6), ${year} Q${q}`, due, 'Florida Dept. of Revenue');
          else add(`${year} Q${q} ${s} payroll`, `${s} payroll tax and unemployment reports, ${year} Q${q}`, due, 'State agencies. Confirm the due date');
        });
      }
      if (had('employee')) {
        add(`${year} W-2`, `W-2s and W-3, ${year}`, P.ymd(year + 1, 1, 31), 'SSA Business Services Online, and a copy to each employee');
        add(`${year} Form 940`, `Form 940, ${year}`, P.ymd(year + 1, 1, 31), 'IRS e-file');
        if (states.includes('VA')) add(`${year} VA-6`, `Virginia annual withholding summary (VA-6), ${year}`, P.ymd(year + 1, 1, 31), 'Virginia Tax Business Account');
      }
      if (contractorTotals(year).some((c) => c.reportable)) add(`${year} 1099-NEC`, `1099-NEC forms, ${year}`, P.ymd(year + 1, 1, 31), 'IRS IRIS portal, and a copy to each contractor');
      if (db.hr_employees.some((e) => e.worker_type === 'partner' && e.hire_date <= year + '-12-31')) add(`${year} Form 1065`, `Form 1065 and K-1s, ${year}`, P.ymd(year + 1, 3, 15), 'Your tax preparer');
    }
    return out.sort((a, b) => a.due.localeCompare(b.due));
  }
  const taxesOwed = () => P.liabilities(payRows(), db.hr_tax_payments, settings());

  function attention() {
    const now = today();
    const soon = addDays(now, 14);
    const out = [];
    const add = (date, text, act, id) => out.push({ date, text, act, id, late: !!date && date < now });
    const drafts = db.hr_pay_runs.filter((r) => r.status === 'draft');
    drafts.forEach((r) => add(r.pay_date, `Draft payroll for ${fmtDate(r.period_start)} – ${fmtDate(r.period_end)} needs approval`, 'open-run', r.id));
    db.hr_pay_runs.filter((r) => r.status === 'approved').forEach((r) => add(r.pay_date, `Pay people and mark the ${fmtDate(r.pay_date)} payroll paid`, 'open-run', r.id));
    if (!drafts.some((r) => r.kind === 'regular') && people().some((e) => compsOf(e.id).length)) {
      const n = P.nextPeriod(db.hr_pay_runs, settings(), now);
      if (n.period_end <= addDays(now, 5)) add(n.pay_date, `Start payroll for ${fmtDate(n.period_start)} – ${fmtDate(n.period_end)}`, 'new-run');
    }
    taxesOwed().filter((l) => l.balance > 0 && l.due && l.due <= soon).forEach((l) => add(l.due, `Deposit ${cash(l.balance)}: ${l.label}, ${l.period}`, 'go', 'taxes'));
    filings().filter((f) => !f.filed && f.due <= addDays(now, 45) && f.due >= addDays(now, -120)).forEach((f) => add(f.due, `File ${f.title}`, 'go', 'taxes'));
    const asks = db.hr_requests.filter((q) => q.status === 'open').length;
    if (asks) add(null, `${asks} employee request${asks > 1 ? 's' : ''} to answer`, 'go', 'portal');
    const waiting = sum(db.hr_time.filter((t) => t.status === 'submitted'), 'hours');
    if (waiting) add(null, `${waiting} timesheet hours to approve`, 'go', 'time');
    const off = db.hr_time_off.filter((t) => t.status === 'requested').length;
    if (off) add(null, `${off} time off request${off > 1 ? 's' : ''} to answer`, 'go', 'leave');
    const exp = db.hr_expenses.filter((x) => x.status === 'submitted');
    if (exp.length) add(null, `${cash(sum(exp, 'amount'))} in expenses to approve`, 'go', 'expenses');
    db.hr_checklist.filter((c) => !c.done_on && c.due_date && c.due_date <= addDays(now, 7)).forEach((c) => add(c.due_date, `${nameOf(person(c.employee_id))}: ${c.title}`, 'open-person', c.employee_id));
    db.hr_documents.filter((d) => d.expires_on && d.expires_on <= addDays(now, 60) && (!d.employee_id || isCurrent(person(d.employee_id)))).forEach((d) => add(d.expires_on, `${d.employee_id ? nameOf(person(d.employee_id)) + ': ' : ''}${d.title} expires`, 'go', 'documents'));
    people().filter((e) => e.clearance_expires && e.clearance_expires <= addDays(now, 180)).forEach((e) => add(e.clearance_expires, `${nameOf(e)}: ${e.clearance || 'clearance'} expires`, 'open-person', e.id));
    db.hr_reviews.filter((r) => !r.completed_on && r.due_date && r.due_date <= soon).forEach((r) => add(r.due_date, `${nameOf(person(r.employee_id))}: ${r.title}`, 'go', 'reviews'));
    db.hr_plans.filter((p) => p.active && p.renewal_date && p.renewal_date <= addDays(now, 60)).forEach((p) => add(p.renewal_date, `${p.name} renews`, 'go', 'benefits'));
    people().filter((e) => !compsOf(e.id).length).forEach((e) => add(null, `${nameOf(e)} has no pay rate`, 'open-person', e.id));
    return out.sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
  }

  function contractorTotals(year) {
    const threshold = (P.TAX[year] || { necThreshold: year <= 2025 ? 600 : 2000 }).necThreshold;
    const out = {};
    payRows(year).filter((r) => r.worker_type === 'contractor').forEach((r) => { (out[r.employee_id] ||= { id: r.employee_id, name: r.employee_name, amount: 0 }).amount += num(r.gross); });
    return Object.values(out).map((c) => ({ ...c, amount: r2(c.amount), threshold, reportable: c.amount >= threshold }));
  }

  // ---------- Pages ----------
  const pages = {
    overview() {
      const now = today();
      const year = now.slice(0, 4);
      const list = people();
      const rows = payRows(year);
      const todo = attention();
      const owed = taxesOwed().filter((l) => l.balance > 0);
      const months = [...new Set(payRows().map((r) => r.pay_date.slice(0, 7)))].sort().slice(-12);
      const costs = months.map((m) => [m, sum(payRows().filter((r) => r.pay_date.startsWith(m)), P.employerCost)]);
      const max = Math.max(1, ...costs.map((c) => c[1]));
      const out = db.hr_time_off.filter((t) => t.status === 'approved' && t.end_date >= now && t.start_date <= addDays(now, 30)).sort((a, b) => a.start_date.localeCompare(b.start_date));
      const n = P.nextPeriod(db.hr_pay_runs, settings(), now);
      return head('HR & Payroll', 'What needs doing, and what your people cost.', btn('new-person', '+ Add person') + btn('new-run', 'Start payroll', '', 'btn-dark')) +
        kpis([
          ['People', list.length, TYPES.map(([k]) => { const c = list.filter((e) => e.worker_type === k).length; return [c, k + (c === 1 ? '' : 's')]; }).filter((x) => x[0]).map((x) => x.join(' ')).join(', ')],
          ['Next payday', fmtDate(n.pay_date), `for ${fmtDate(n.period_start)} – ${fmtDate(n.period_end)}`],
          [`${year} people cost`, cash(sum(rows, P.employerCost)), 'pay, employer taxes and benefits'],
          ['Taxes to deposit', cash(sum(owed, 'balance')), owed.length && owed[0].due ? `next due ${fmtDate(owed[0].due)}` : 'nothing owed'],
        ]) +
        `<div class="grid-2 hr-even">${card('Needs attention', todo.length ? `<ul class="hr-todo">${todo.slice(0, 15).map((t) => `<li>${t.date ? `<span class="${t.late ? 'due-soon' : 'sub'}">${t.late ? 'Overdue ' : ''}${fmtDate(t.date)}</span>` : '<span class="sub">Any time</span>'}${t.act === 'new-run' ? `<button type="button" class="hr-link" data-act="new-run">${esc(t.text)}</button>` : link(t.act, t.id, t.text)}</li>`).join('')}</ul>${todo.length > 15 ? `<p class="hr-note">and ${todo.length - 15} more</p>` : ''}` : '<p class="empty">Nothing right now.</p>')}
        <div>${card('Cost by month', costs.length ? `<div class="bars">${costs.map(([m, c]) => `<div class="bar-row hr-bar" title="${m}: ${cash(c)}"><span class="name">${new Date(m + '-15T12:00:00').toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}</span><div class="bar-track"><div class="bar-fill" style="width:${(c / max) * 100}%"></div></div><span class="n">${ctx.money(c, true)}</span></div>`).join('')}</div>` : '<p class="empty">Shows once a payroll is approved.</p>')}
        ${card('Out in the next 30 days', out.length ? table([['Who'], ['When'], ['Type']], out.map((t) => [esc(nameOf(person(t.employee_id))), `${fmtDate(t.start_date)}${t.end_date !== t.start_date ? ' – ' + fmtDate(t.end_date) : ''}`, esc(label(LEAVE, t.kind))])) : '<p class="empty">Nobody.</p>')}</div></div>`;
    },

    people() {
      if (view.person && person(view.person)) return personPage(person(view.person));
      const list = db.hr_employees.filter((e) => view.peopleStatus === 'all' || (view.peopleStatus === 'current' ? isCurrent(e) : e.status === view.peopleStatus)).sort(byName);
      return head('People', 'Employees, contractors and partners.', btn('new-person', '+ Add person', '', 'btn-dark')) +
        `<div class="toolbar">${select('hrPeopleStatus', [['current', 'Everyone here now'], ...STATUS, ['all', 'All']], view.peopleStatus, 'Show')}</div>` +
        `<div class="card" style="padding:0">${table([['Name'], ['Type'], ['Status'], ['Started'], ['Works in'], ['Pay', 1]],
          list.map((e) => [link('open-person', e.id, nameOf(e)) + `<div class="sub">${esc([e.title, e.department].filter(Boolean).join(' · '))}</div>`, esc(label(TYPES, e.worker_type)), pill(e.status, label(STATUS, e.status)), fmtDate(e.hire_date), esc(e.work_state), payText(P.rateOn(compsOf(e.id), today()) || compsOf(e.id)[0])]), 'Nobody here yet.')}</div>`;
    },

    hiring() {
      const jobs = db.hr_jobs.slice().sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || b.created_at.localeCompare(a.created_at));
      const list = db.hr_applicants.filter((a) => (view.stage ? a.stage === view.stage : !['hired', 'rejected', 'withdrawn'].includes(a.stage)));
      const count = (f) => db.hr_applicants.filter(f).length;
      return head('Hiring', 'Open roles and everyone being considered.', btn('edit-job', '+ Add role') + btn('edit-applicant', '+ Add applicant', '', 'btn-dark')) +
        card('Roles', table([['Role'], ['Status'], ['Openings', 1], ['Applicants', 1], ['Pay range', 1], ['Target start'], ['']],
          jobs.map((j) => [`${esc(j.title)}<div class="sub">${esc([j.department, j.location, j.contract_id && contractName(j.contract_id)].filter(Boolean).join(' · '))}</div>`, pill(j.status, label(JOB_STATUS, j.status)), j.openings, count((a) => a.job_id === j.id), j.pay_min || j.pay_max ? `${ctx.money(j.pay_min)} – ${ctx.money(j.pay_max)}` : '—', fmtDate(j.target_date), btn('edit-job', 'Edit', j.id)]), 'No roles yet.')) +
        `<div class="tally">${[['', 'In progress'], ...STAGES].map(([k, l]) => `<button type="button" data-act="stage" data-key="${k}" aria-pressed="${view.stage === k}">${l} ${k ? count((a) => a.stage === k) : count((a) => !['hired', 'rejected', 'withdrawn'].includes(a.stage))}</button>`).join('')}</div>` +
        card('Applicants', table([['Name'], ['Role'], ['Stage'], ['Rating', 1], ['Next step'], ['']],
          list.map((a) => [`${esc(a.first_name + ' ' + a.last_name)}<div class="sub">${esc([a.email, a.source].filter(Boolean).join(' · '))}${httpLink(a.resume_link, 'Résumé')}</div>`, esc((jobs.find((j) => j.id === a.job_id) || {}).title || '—'),
            `<select data-change="applicant-stage" data-key="${esc(a.id)}" aria-label="Stage of ${esc(a.first_name)}"${a.stage === 'hired' ? ' disabled' : ''}>${STAGES.filter(([k]) => k !== 'hired' || a.stage === 'hired').map(([k, l]) => `<option value="${k}"${k === a.stage ? ' selected' : ''}>${l}</option>`).join('')}</select>`,
            a.rating ? a.rating + '/5' : '—', fmtDate(a.next_step_date), `<div class="hr-actions">${a.stage === 'offer' ? btn('hire', 'Hire', a.id, 'btn-dark') : ''}${btn('edit-applicant', 'Edit', a.id)}</div>`]), 'No applicants here.'));
    },

    time() {
      view.week ||= P.weekStart(today());
      const list = people(true).filter((e) => isCurrent(e) || (e.termination_date && e.termination_date >= addDays(today(), -60)));
      if (!list.some((e) => e.id === view.tsPerson)) view.tsPerson = (list[0] || {}).id;
      const e = person(view.tsPerson);
      const waiting = {};
      db.hr_time.filter((t) => t.status === 'submitted').forEach((t) => { const k = t.employee_id + '|' + P.weekStart(t.work_date); (waiting[k] ||= { id: t.employee_id, week: P.weekStart(t.work_date), hours: 0 }).hours += num(t.hours); });
      const w = Object.values(waiting).sort((a, b) => a.week.localeCompare(b.week));
      const pageHead = head('Timesheets', 'Hours by contract or indirect code. Payroll and labor cost use approved hours only.');
      if (!e) return pageHead + '<div class="card"><p class="empty">Add a person first.</p></div>';
      const days = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(view.week, i));
      const entries = db.hr_time.filter((t) => t.employee_id === e.id && days.includes(t.work_date));
      const keys = [...new Set([...entries.map(chargeKey), ...view.tsRows])];
      const charges = [...wonContracts().map(([id, l]) => ['c:' + id, l]), ...INDIRECT.map((c) => ['i:' + c, c])].filter(([k]) => !keys.includes(k));
      const cell = (k, d) => {
        const t = entries.find((x) => chargeKey(x) === k && x.work_date === d);
        return `<td><input class="hr-hours" type="number" min="0" max="24" step="0.25" inputmode="decimal" data-charge="${esc(k)}" data-date="${d}" value="${t ? num(t.hours) : ''}"${t && t.run_id ? ' disabled title="Already paid"' : ''} aria-label="${esc(chargeName(k))}, ${fmtDate(d)}"/></td>`;
      };
      const pending = entries.filter((t) => t.status === 'submitted').length;
      return pageHead +
        (w.length ? card('Waiting for approval', table([['Who'], ['Week of'], ['Hours', 1], ['']], w.map((x) => [esc(nameOf(person(x.id))), fmtDate(x.week), r2(x.hours), btn('open-week', 'Review', x.id + '|' + x.week)]))) : '') +
        `<div class="card hr-card"><div class="toolbar">${select('hrTsPerson', list.map((x) => [x.id, nameOf(x)]), e.id, 'Person')}${btn('week', '← Previous', '-7')}<b>${fmtDate(days[0])} – ${fmtDate(days[6])}</b>${btn('week', 'Next →', '7')}</div>
        <div class="table-wrap"><table class="hr-grid"><thead><tr><th>Charge to</th>${days.map((d) => `<th>${new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', day: 'numeric' })}</th>`).join('')}<th class="num">Total</th></tr></thead>
        <tbody>${keys.map((k) => `<tr><td>${esc(chargeName(k))}</td>${days.map((d) => cell(k, d)).join('')}<td class="num">${sum(entries.filter((t) => chargeKey(t) === k), 'hours')}</td></tr>`).join('') || '<tr><td colspan="9" class="empty">Add a line to enter hours.</td></tr>'}</tbody>
        <tfoot><tr><th>Total</th>${days.map((d) => `<th>${sum(entries.filter((t) => t.work_date === d), 'hours') || ''}</th>`).join('')}<th class="num">${sum(entries, 'hours')}</th></tr></tfoot></table></div>
        <div class="toolbar hr-ts-foot">${charges.length ? select('hrAddCharge', [['', '+ Add a line…'], ...charges], '', 'Add a line') : ''}<span class="hr-grow"></span>${pending ? btn('approve-week', 'Approve week') : entries.length ? pill('approved', 'Approved') : ''}${keys.length ? btn('save-week', 'Save hours', '', 'btn-dark') : ''}</div>
        <p class="hr-note">Only contracts marked Won appear here. Changing approved hours sends them back for approval.</p></div>`;
    },

    leave() {
      const now = today();
      const rows = db.hr_time_off.slice().sort((a, b) => (a.status === 'requested' ? 0 : 1) - (b.status === 'requested' ? 0 : 1) || b.start_date.localeCompare(a.start_date));
      return head('Time off', 'Requests and balances. Yearly hours build up evenly from January 1 or the hire date.', btn('edit-leave', '+ Add time off', '', 'btn-dark')) +
        card('Balances today', table([['Name'], ['PTO earned', 1], ['PTO used', 1], ['PTO left', 1], ['Sick earned', 1], ['Sick used', 1], ['Sick left', 1]],
          people().filter((e) => e.worker_type === 'employee').map((e) => { const p = P.leaveBalance(e, 'pto', now, db.hr_time_off); const s = P.leaveBalance(e, 'sick', now, db.hr_time_off); return [link('open-person', e.id, nameOf(e)), r2(p.earned + p.carry), p.used, `<b class="${p.balance < 0 ? 'neg' : ''}">${p.balance}</b>`, s.earned, s.used, `<b class="${s.balance < 0 ? 'neg' : ''}">${s.balance}</b>`]; }), 'No employees yet.')) +
        card('Requests', table([['Name'], ['Type'], ['Dates'], ['Hours', 1], ['Status'], ['']],
          rows.map((t) => [`${esc(nameOf(person(t.employee_id)))}${t.note ? `<div class="sub">${esc(t.note)}</div>` : ''}`, esc(label(LEAVE, t.kind)), `${fmtDate(t.start_date)}${t.end_date !== t.start_date ? ' – ' + fmtDate(t.end_date) : ''}`, num(t.hours), pill(t.status, t.status[0].toUpperCase() + t.status.slice(1)) + (t.run_id ? '<div class="sub">In payroll</div>' : ''),
            t.run_id ? '' : `<div class="hr-actions">${t.status === 'requested' ? btn('approve-leave', 'Approve', t.id) + btn('deny-leave', 'Deny', t.id) : ''}${btn('edit-leave', 'Edit', t.id)}</div>`]), 'No time off yet.'));
    },

    payroll() {
      const run = view.run && db.hr_pay_runs.find((r) => r.id === view.run);
      if (run) return runPage(run);
      const rows = db.hr_pay_runs.slice().sort((a, b) => b.pay_date.localeCompare(a.pay_date) || b.created_at.localeCompare(a.created_at));
      return head('Payroll', `Paid ${label(P.FREQUENCIES, settings().frequency).toLowerCase()}. This works out pay and taxes. You send the money from your bank.`, btn('new-offcycle', 'Bonus or off-cycle') + btn('new-run', 'Start payroll', '', 'btn-dark')) +
        `<div class="card" style="padding:0">${table([['Pay date'], ['Period'], ['Type'], ['Status'], ['People', 1], ['Gross', 1], ['Take-home', 1], ['Total cost', 1]],
          rows.map((r) => { const items = db.hr_pay_items.filter((i) => i.run_id === r.id); const has = items.length; return [link('open-run', r.id, new Date(r.pay_date + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })), `${fmtDate(r.period_start)} – ${fmtDate(r.period_end)}`, r.kind === 'regular' ? 'Regular' : 'Off-cycle', pill(r.status, r.status[0].toUpperCase() + r.status.slice(1)), has || '—', has ? cash(sum(items, 'gross')) : '—', has ? cash(sum(items, 'net')) : '—', has ? cash(sum(items, P.employerCost)) : '—']; }), 'No payrolls yet.')}</div>`;
    },

    taxes() {
      const now = today();
      view.year ||= +now.slice(0, 4);
      view.quarter ||= P.quarterOf(now);
      const owed = taxesOwed();
      const years = [...new Set([+now.slice(0, 4), +now.slice(0, 4) + 1, ...payRows().map((r) => +r.pay_date.slice(0, 4))])].sort();
      const f = P.form941(payRows(), view.year, view.quarter);
      return head('Taxes & filings', 'What to deposit, when, and the numbers for each return. Pay and file on the agency sites, then record it here.') +
        card('Deposits', table([['Tax'], ['Period'], ['Due'], ['Owed', 1], ['Deposited', 1], ['Left', 1], ['']],
          owed.map((l) => [esc(l.label), esc(l.period), l.balance > 0 && l.due && l.due < now ? `<span class="due-soon">${fmtDate(l.due)}</span>` : fmtDate(l.due), cash(l.amount), cash(l.paid), `<b>${cash(l.balance)}</b>`, l.balance > 0 ? btn('pay-tax', 'Record deposit', l.kind + '|' + l.period) : l.balance < 0 ? pill('denied', 'Overpaid') : pill('paid', 'Paid')]), 'Nothing owed yet. This fills in when a payroll is approved.')) +
        card('Recorded deposits', table([['Date'], ['Tax'], ['Period'], ['Amount', 1], ['Confirmation'], ['']], db.hr_tax_payments.slice().sort((a, b) => b.paid_on.localeCompare(a.paid_on)).map((p) => [fmtDate(p.paid_on), esc(P.kindLabel(p.tax_kind)), esc(p.period), cash(p.amount), esc(p.confirmation || '—'), btn('delete-tax', 'Remove', p.id, 'btn-danger')]), 'None yet.')) +
        card('Filing calendar', table([['Return'], ['Due'], ['Where'], ['Status'], ['']], filings().filter((x) => x.due >= addDays(now, -120) || !x.filed).map((x) => [esc(x.title), fmtDate(x.due), esc(x.how), x.filed ? pill('filed', 'Filed ' + fmtDate(x.filed.issued_on)) : x.due < now ? pill('overdue', 'Overdue') : pill('due', 'To file'), x.filed ? btn('unfile', 'Undo', x.filed.id) : btn('file', 'Mark filed', x.key)]), 'Nothing to file yet.')) +
        card('Form 941 worksheet', `<div class="toolbar">${select('hrYear', years.map((y) => [y, y]), view.year, 'Year')}${select('hrQuarter', [1, 2, 3, 4].map((q) => [q, 'Quarter ' + q]), view.quarter, 'Quarter')}</div>` + table([['Line'], ['What it is'], ['Amount', 1]], f.lines.map(([n, l, v, t]) => [n, esc(l), t === 'count' ? v : cash(v)]), ''));
    },

    benefits() {
      const live = db.hr_enrollments.filter((n) => !n.end_date || n.end_date >= today());
      const plan = (id) => db.hr_plans.find((p) => p.id === id) || {};
      const amount = (a, pct) => [num(a) ? cash(a) : '', num(pct) ? num(pct) + '%' : ''].filter(Boolean).join(' + ') || '—';
      return head('Benefits', 'Plans and who is enrolled. Amounts are per payroll and come out automatically.', btn('edit-plan', '+ Add plan') + (db.hr_plans.length ? btn('edit-enrollment', '+ Enroll someone', '', 'btn-dark') : '')) +
        card('Plans', table([['Plan'], ['Type'], ['Tax treatment'], ['Enrolled', 1], ['Renews'], ['']], db.hr_plans.map((p) => [`${esc(p.name)}${p.active ? '' : ' (inactive)'}<div class="sub">${esc([p.carrier, p.policy_number].filter(Boolean).join(' · '))}</div>`, esc(label(PLAN_KINDS, p.kind)), esc(label(TREATMENTS, p.tax_treatment)), live.filter((n) => n.plan_id === p.id).length, fmtDate(p.renewal_date), btn('edit-plan', 'Edit', p.id)]), 'No plans yet.')) +
        card('Enrollments', table([['Name'], ['Plan'], ['Employee pays', 1], ['Company pays', 1], ['From'], ['Until'], ['']], db.hr_enrollments.slice().sort((a, b) => b.start_date.localeCompare(a.start_date)).map((n) => [`${esc(nameOf(person(n.employee_id)))}<div class="sub">${esc(n.coverage || '')}</div>`, esc(plan(n.plan_id).name), amount(n.employee_amount, n.employee_pct), amount(n.employer_amount, n.employer_pct), fmtDate(n.start_date), fmtDate(n.end_date), btn('edit-enrollment', 'Edit', n.id)]), 'Nobody is enrolled yet.'));
    },

    expenses() {
      const rows = db.hr_expenses.slice().sort((a, b) => (a.status === 'submitted' ? 0 : 1) - (b.status === 'submitted' ? 0 : 1) || b.expense_date.localeCompare(a.expense_date));
      return head('Expenses', 'Approved expenses are paid back, untaxed, in the next payroll.', btn('edit-expense', '+ Add expense', '', 'btn-dark')) +
        `<div class="card" style="padding:0">${table([['Date'], ['Who'], ['What'], ['Charged to'], ['Amount', 1], ['Status'], ['']],
          rows.map((x) => { const run = db.hr_pay_runs.find((r) => r.id === x.run_id); const st = run ? (run.status === 'paid' ? ['paid', 'Paid back'] : ['approved', 'In payroll']) : [x.status, x.status[0].toUpperCase() + x.status.slice(1)]; return [fmtDate(x.expense_date), esc(nameOf(person(x.employee_id))), `${esc(x.description)}<div class="sub">${esc(x.category)}${x.receipt_path ? ' · ' + link('open-file', x.receipt_path, 'Receipt') : httpLink(x.receipt_link, 'Receipt')}</div>`, esc(x.contract_id ? contractName(x.contract_id) : 'Company'), cash(x.amount), pill(...st), x.run_id ? '' : `<div class="hr-actions">${x.status === 'submitted' ? btn('approve-expense', 'Approve', x.id) + btn('deny-expense', 'Deny', x.id) : ''}${btn('edit-expense', 'Edit', x.id)}</div>`]; }), 'No expenses yet.')}</div>`;
    },

    reviews() {
      const now = today();
      const rows = db.hr_reviews.slice().sort((a, b) => (a.completed_on ? 1 : 0) - (b.completed_on ? 1 : 0) || (a.due_date || '9999').localeCompare(b.due_date || '9999'));
      return head('Reviews & training', 'Performance reviews, goals, training and disciplinary notes.', btn('edit-review', '+ Add', '', 'btn-dark')) +
        `<div class="card" style="padding:0">${table([['Who'], ['What'], ['Due'], ['Status'], ['Rating', 1], ['']], rows.map((r) => [esc(nameOf(person(r.employee_id))), `${esc(r.title)}<div class="sub">${esc(label(REVIEW_KINDS, r.kind))}${r.reviewer ? ' · ' + esc(r.reviewer) : ''}${r.shared ? ' · Shared' : ''}</div>`, fmtDate(r.due_date), r.completed_on ? pill('done', 'Done ' + fmtDate(r.completed_on)) : r.due_date && r.due_date < now ? pill('overdue', 'Overdue') : pill('todo', 'To do'), r.rating ? r.rating + '/5' : '—', btn('edit-review', 'Edit', r.id)]), 'Nothing yet.')}</div>`;
    },

    documents() {
      const now = today();
      const rows = db.hr_documents.filter((d) => d.kind !== 'filing').sort((a, b) => (a.expires_on || '9999').localeCompare(b.expires_on || '9999'));
      return head('Documents', 'What is on file, where it is kept, and when it expires. Only HR sees these unless you share them.', btn('edit-document', '+ Add document', '', 'btn-dark')) +
        `<div class="card" style="padding:0">${table([['Document'], ['Who'], ['Dated'], ['Expires'], ['Kept in'], ['']], rows.map((d) => [`${esc(d.title)}<div class="sub">${esc(d.kind)}${d.shared ? ' · Shared' : ''}${d.needs_ack ? ` · ${db.hr_acknowledgments.filter((k) => k.document_id === d.id).length} acknowledged` : ''}</div>`, esc(d.employee_id ? nameOf(person(d.employee_id)) : 'Company'), fmtDate(d.issued_on), d.expires_on ? (d.expires_on < now ? pill('expired', 'Expired ' + fmtDate(d.expires_on)) : fmtDate(d.expires_on)) : '—', d.file_path ? link('open-file', d.file_path, 'Download') : /^https?:\/\//i.test(d.location || '') ? httpLink(d.location, 'Open', true) : esc(d.location || '—'), btn('edit-document', 'Edit', d.id)]), 'No documents yet.')}</div>`;
    },

    portal() {
      const top = head('Employee portal', `Where people see their own pay, benefits and time off: <a href="../login/" target="_blank" rel="noopener">carrigon.com/login</a>`);
      if (!portalReady) return top + '<div class="card"><h3>One setup step left</h3><p class="hr-note">Run <code>supabase/migrations/20261228000300_employee_portal.sql</code> in the Supabase SQL Editor, then open this tab again. The steps are in <code>ADMIN_SETUP.md</code>.</p></div>';
      const access = (e) => db.hr_portal_access.find((a) => a.employee_id === e.id);
      const list = people(true).filter((e) => isCurrent(e) || access(e));
      const requests = db.hr_requests.slice().sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || b.created_at.localeCompare(a.created_at));
      const signers = (d) => people().filter((e) => access(e) && (!d.employee_id || d.employee_id === e.id));
      const toSign = db.hr_documents.filter((d) => d.shared && d.needs_ack);
      return top +
        card('Requests', table([['Who'], ['What'], ['Sent'], ['Status'], ['']], requests.slice(0, 50).map((q) => [esc(nameOf(person(q.employee_id))), `<b>${esc(label(REQUEST_KINDS, q.kind))}</b>${q.message ? `<div class="hr-pre">${esc(q.message)}</div>` : ''}${Object.entries(q.details || {}).map(([k, v]) => `<div class="sub">${esc(k)}: ${esc(v)}</div>`).join('')}${q.response ? `<div class="hr-pre">Answer: ${esc(q.response)}</div>` : ''}`,
          fmtDate(q.created_at), q.status === 'open' ? pill('todo', 'Open') : pill(q.status, q.status === 'done' ? 'Done' : 'Denied') + `<div class="sub">${esc(q.handled_by || '')}</div>`, `<div class="hr-actions">${q.status === 'open' && q.kind === 'tax' ? btn('edit-tax', 'Tax setup', q.employee_id) : ''}${btn('answer', q.status === 'open' ? 'Answer' : 'Edit', q.id, q.status === 'open' ? 'btn-dark' : '')}</div>`]), 'No requests yet.')) +
        card('Who can sign in', table([['Name'], ['Signs in with'], ['Can charge to'], ['']], list.map((e) => { const a = access(e); return [link('open-person', e.id, nameOf(e)) + (isCurrent(e) ? '' : '<div class="sub">Left: read-only</div>'), a ? esc(a.email) : '<span class="sub">No access</span>', a ? esc(a.contract_ids.map(contractName).join(', ') || 'Indirect codes only') : '',
          `<div class="hr-actions">${a ? btn('portal-link', 'Get sign-in link', a.id) + btn('edit-access', 'Edit', e.id) + btn('remove-access', 'Remove', a.id, 'btn-danger') : btn('edit-access', 'Give access', e.id, 'btn-dark')}</div>`]; }), 'Add people first.') + '<p class="hr-note">Nobody can see anything until you give them access here. Removing it takes effect right away. After someone leaves, they can still see their own pay stubs until you remove them.</p>') +
        card('Announcements', table([['Announcement'], ['From'], ['Until'], ['']], db.hr_announcements.slice().sort((a, b) => b.starts_on.localeCompare(a.starts_on)).map((a) => [`<b>${esc(a.title)}</b>${a.body ? `<div class="hr-pre">${esc(a.body)}</div>` : ''}`, fmtDate(a.starts_on), fmtDate(a.ends_on), btn('edit-announcement', 'Edit', a.id)]), 'None yet.'), btn('edit-announcement', '+ Add')) +
        (toSign.length ? card('Acknowledgments', table([['Document'], ['Acknowledged', 1], ['Still waiting on']], toSign.map((d) => { const who = signers(d); const left = who.filter((e) => !db.hr_acknowledgments.some((k) => k.document_id === d.id && k.employee_id === e.id)); return [esc(d.title), `${who.length - left.length} of ${who.length}`, esc(left.map(nameOf).join(', ') || '—')]; }))) : '');
    },

    reports() {
      const y = today().slice(0, 4);
      view.reportFrom ||= y + '-01-01';
      view.reportTo ||= y + '-12-31';
      const rows = payRows().filter((r) => r.pay_date >= view.reportFrom && r.pay_date <= view.reportTo);
      const labor = P.laborCost(rows, db.hr_time);
      const direct = sum(labor.filter((l) => l.key.startsWith('c:')), 'cost');
      const total = sum(labor, 'cost');
      const report = (k, t, d) => `<div class="hr-report"><div><b>${t}</b><p>${d}</p></div>${btn('report', 'Download', k)}</div>`;
      return head('Reports', 'Everything uses the pay dates you choose here.') +
        `<div class="toolbar"><label class="hr-inline">From <input type="date" id="hrFrom" value="${view.reportFrom}"/></label><label class="hr-inline">To <input type="date" id="hrTo" value="${view.reportTo}"/></label></div>` +
        card('Labor cost by contract', table([['Charged to'], ['Hours', 1], ['Full cost', 1], ['Share', 1]], labor.map((l) => [esc(chargeName(l.key)), l.hours || '—', cash(l.cost), total ? Math.round((l.cost / total) * 100) + '%' : '—']), 'Shows once a payroll is approved in these dates.', labor.length ? ['Total', sum(labor, 'hours'), cash(total), `${total ? Math.round((direct / total) * 100) : 0}% direct`] : null) + '<p class="hr-note">Full cost is pay, employer taxes and company-paid benefits, split by the hours each person charged in that payroll.</p>') +
        card('Downloads', report('register', 'Payroll register', 'Every pay line with each tax and deduction.') + report('labor', 'Labor cost by contract', 'Hours and full cost by contract and indirect code.') + report('time', 'Timesheet detail', 'Every entry with who entered and approved it, by date worked.') +
          report('w2', 'W-2 figures', 'Box-by-box totals for the year of the "From" date.') + report('nec', '1099-NEC figures', 'Contractor totals for the year of the "From" date.') + report('roster', 'Roster', 'Everyone, with job, pay and status.') + report('leave', 'Time off balances', 'As of today.') + report('audit', 'Change history', 'The last 1,000 changes to HR records: who, what and when.'));
    },

    settings() {
      const s = settings();
      const suta = Object.entries(s.suta);
      return head('Settings', '', btn('edit-settings', 'Edit', '', 'btn-dark')) +
        card('Company and pay', facts([['Company', esc(s.company)], ['EIN', esc(s.ein)], ['Address', esc(s.address)], ['Pay schedule', esc(label(P.FREQUENCIES, s.frequency))], ['Days from period end to payday', s.pay_lag_days], ['Second person must approve payroll', s.two_person ? 'Yes' : 'No']])) +
        card('Tax deposits', facts([['Federal (941)', esc(s.federal_deposits === 'semiweekly' ? 'Semi-weekly' : 'Monthly')], ['Virginia', esc({ quarterly: 'Quarterly', monthly: 'Monthly', semiweekly: 'Semi-weekly' }[s.va_deposits])]]) + '<p class="hr-note">New employers are monthly for federal. Virginia assigns your schedule when you register.</p>') +
        card('State unemployment', table([['State'], ['Taxable wages per person', 1], ['Your rate', 1], ['']], suta.map(([k, v]) => [k, cash(v.base), num(v.rate) + '%', btn('edit-suta', 'Edit', k)]), 'None yet.') + '<p class="hr-note">The starting rates are typical new-employer rates. Replace them with the rate on your state notice.</p>', btn('edit-suta', '+ Add state')) +
        card('Tax tables', `<p class="hr-note">Loaded for ${Object.keys(P.TAX).join(', ')}: federal, Virginia, and states with no income tax. Any other state needs a flat withholding % on the person's profile. A pay date outside these years is blocked until the new tables are added.</p>`);
    },
  };
  const httpLink = (url, text, bare) => (/^https?:\/\//i.test(url || '') ? `${bare ? '' : ' · '}<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${text}</a>` : '');

  function personPage(e) {
    const now = today();
    const comps = compsOf(e.id);
    const w2 = e.worker_type === 'employee';
    const rows = payRows(now.slice(0, 4)).filter((r) => r.employee_id === e.id);
    const list = db.hr_checklist.filter((c) => c.employee_id === e.id).sort((a, b) => (a.done_on ? 1 : 0) - (b.done_on ? 1 : 0) || (a.due_date || '').localeCompare(b.due_date || ''));
    const docs = db.hr_documents.filter((d) => d.employee_id === e.id && d.kind !== 'filing');
    const pto = P.leaveBalance(e, 'pto', now, db.hr_time_off);
    const sick = P.leaveBalance(e, 'sick', now, db.hr_time_off);
    const history = payRows().filter((r) => r.employee_id === e.id).sort((a, b) => b.pay_date.localeCompare(a.pay_date));
    return `<button type="button" class="hr-link hr-back" data-act="go" data-key="people">← People</button>` +
      head(nameOf(e), `${pill(e.status, label(STATUS, e.status))} ${esc([e.title, e.department, label(TYPES, e.worker_type)].filter(Boolean).join(' · '))}`,
        (e.status === 'onboarding' ? btn('activate', 'Mark active', e.id) : '') + (e.status === 'terminated' ? '' : btn('terminate', 'End employment', e.id, 'btn-danger')) + btn('edit-person', 'Edit', e.id, 'btn-dark')) +
      `<div class="grid-2 hr-even"><div>` +
      card('Details', facts([['Email', esc(e.email)], ['Phone', esc(e.phone)], ['Home address', esc([e.address, e.city, e.state, e.zip].filter(Boolean).join(', '))], ['Emergency contact', esc([e.emergency_name, e.emergency_phone].filter(Boolean).join(', '))], ['Manager', e.manager_id ? esc(nameOf(person(e.manager_id))) : ''], ['Labor category', esc(e.labor_category)], ['Clearance', esc([e.clearance, e.clearance_expires && 'until ' + fmtDate(e.clearance_expires)].filter(Boolean).join(', '))], ['Started', fmtDate(e.hire_date)], ...(e.termination_date ? [['Last day', fmtDate(e.termination_date)], ['Reason', esc(e.termination_reason)]] : []), ['Notes', esc(e.notes)]])) +
      card('Pay', facts([['Now', payText(P.rateOn(comps, now))], ...(w2 ? [['Overtime', e.flsa === 'nonexempt' ? 'Paid over 40 hours a week' : 'Exempt']] : []), ['Paid by', esc({ direct_deposit: 'Direct deposit', check: 'Check', wire: 'Wire' }[e.pay_method]) + (e.bank_last4 ? ` to ${esc(e.bank_name || 'account')} ••${esc(e.bank_last4)}` : '')], [`${now.slice(0, 4)} gross`, cash(sum(rows, 'gross'))], [`${now.slice(0, 4)} take-home`, cash(sum(rows, 'net'))]]) +
        table([['From'], ['Rate', 1], ['Reason'], ['']], comps.map((c) => [fmtDate(c.effective_date), payText(c), esc(c.reason || ''), btn('edit-comp', 'Edit', c.id)]), 'No pay rate yet.'), btn('new-comp', 'Change pay', e.id)) +
      (w2 ? card('Tax setup', facts([['W-4 on file', e.w4_on_file ? fmtDate(e.w4_on_file) : 'Not yet: withheld as single'], ['Filing status', esc({ single: 'Single or married filing separately', married: 'Married filing jointly', head: 'Head of household' }[e.w4_status])], ['Two jobs box checked', e.w4_multiple_jobs ? 'Yes' : 'No'], ['Dependents credit (step 3)', cash(e.w4_dependents)], ['Extra per payroll (4c)', cash(e.w4_extra)], ['Exempt from federal', e.w4_exempt ? 'Yes' : 'No'], ['Work state', esc(e.work_state)], ...(e.work_state === 'VA' ? [['VA-4 exemptions', `${e.state_exemptions} personal, ${e.state_age_blind} age/blind`]] : []), ...(num(e.state_manual_pct) ? [['State withholding', num(e.state_manual_pct) + '% flat']] : []), ['SSN', e.tin_last4 ? '•••-••-' + esc(e.tin_last4) : '']]), btn('edit-tax', 'Edit', e.id)) : '') +
      `</div><div>` +
      card('Checklist', list.length ? `<ul class="hr-checks">${list.map((c) => `<li><label><input type="checkbox" data-change="check" data-key="${esc(c.id)}"${c.done_on ? ' checked' : ''}/> <span>${esc(c.title)}</span></label><span class="${!c.done_on && c.due_date && c.due_date < now ? 'due-soon' : 'sub'}">${c.done_on ? 'Done ' + fmtDate(c.done_on) : c.due_date ? 'Due ' + fmtDate(c.due_date) : ''}</span></li>`).join('')}</ul>` : '<p class="empty">No steps.</p>', btn('new-check', '+ Add step', e.id)) +
      (w2 ? card('Time off', facts([['PTO left', `${pto.balance} hours (of ${pto.yearly} a year)`], ['Sick left', `${sick.balance} hours (of ${sick.yearly} a year)`]])) : '') +
      card('Documents', table([['Document'], ['Expires'], ['']], docs.map((d) => [esc(d.title), fmtDate(d.expires_on), btn('edit-document', 'Edit', d.id)]), 'None on file.'), btn('new-doc-for', '+ Add', e.id)) +
      card('Pay stubs', table([['Pay date'], ['Gross', 1], ['Take-home', 1], ['']], history.map((r) => [fmtDate(r.pay_date), cash(r.gross), cash(r.net), btn('stub', 'View', r.id)]), 'None yet.')) +
      '</div></div>';
  }

  // ---------- One payroll ----------
  // Works out everyone's pay for a draft from the latest data.
  function draftPay(run) {
    const s = settings();
    const year = payRows(run.pay_date.slice(0, 4));
    const inputs = run.inputs || {};
    return db.hr_employees.slice().sort(byName).map((e) => {
      const mine = (t) => db[t].filter((x) => x.employee_id === e.id);
      const adjust = inputs[e.id] || {};
      const employed = e.hire_date <= run.period_end && (!e.termination_date || e.termination_date >= run.period_start);
      const res = P.computePay({ run, employee: e, comps: mine('hr_compensation'), time: mine('hr_time'), timeOff: mine('hr_time_off'), expenses: mine('hr_expenses'), items: year.filter((r) => r.employee_id === e.id), adjust, settings: s,
        enrollments: mine('hr_enrollments').map((n) => ({ ...n, plan: db.hr_plans.find((p) => p.id === n.plan_id) })) });
      const due = res.item.gross || res.item.reimbursements;
      return { e, adjust, ...res, relevant: due || adjust.skip || (employed && run.kind === 'regular'), paying: !!due && !adjust.skip };
    }).filter((x) => x.relevant || run.kind === 'offcycle' && isCurrent(x.e));
  }

  const RUN_COLS = [['Name'], ['Hours', 1], ['Gross', 1], ['Taxes', 1], ['Deductions', 1], ['Paid back', 1], ['Take-home', 1], ['Company cost', 1], ['']];
  const withheld = (i) => r2(num(i.fit) + num(i.ss_ee) + num(i.medicare_ee) + num(i.sit));
  const itemCells = (i) => [r2(num(i.hours_regular) + num(i.hours_ot)) || '—', cash(i.gross), cash(withheld(i)), cash(num(i.pretax) + num(i.posttax)), cash(i.reimbursements), `<b>${cash(i.net)}</b>`, cash(P.employerCost(i))];
  const itemFoot = (items) => ['Total', r2(sum(items, 'hours_regular') + sum(items, 'hours_ot')) || '', cash(sum(items, 'gross')), cash(sum(items, withheld)), cash(sum(items, 'pretax') + sum(items, 'posttax')), cash(sum(items, 'reimbursements')), cash(sum(items, 'net')), cash(sum(items, P.employerCost)), ''];

  function runPage(run) {
    const draft = run.status === 'draft';
    const title = `${run.kind === 'regular' ? 'Payroll' : 'Off-cycle payroll'} for ${fmtDate(run.pay_date)}`;
    const sub = `${pill(run.status, run.status[0].toUpperCase() + run.status.slice(1))} ${run.kind === 'regular' ? `Work from ${fmtDate(run.period_start)} to ${fmtDate(run.period_end)}` : esc(run.notes || '')}`;
    const back = '<button type="button" class="hr-link hr-back" data-act="go" data-key="payroll">← Payroll</button>';
    if (draft) {
      const pay = draftPay(run);
      const paying = pay.filter((x) => x.paying);
      const errors = pay.filter((x) => !x.adjust.skip && x.errors.length && (x.paying || run.kind === 'regular'));
      const flat = paying.map((x) => x.item);
      const notes = (x) => (x.adjust.skip ? '' : [...(x.paying || run.kind === 'regular' ? x.errors.map((m) => `<div class="hr-msg bad">${esc(m)}</div>`) : []), ...x.warnings.map((m) => `<div class="hr-msg">${esc(m)}</div>`)].join(''));
      return back + head(title, sub, btn('delete-run', 'Delete draft', run.id, 'btn-danger') + btn('edit-run', 'Change dates', run.id) + `<button type="button" class="btn btn-sm btn-primary" data-act="approve-run" data-key="${esc(run.id)}"${errors.length || !paying.length ? ' disabled' : ''}>Approve payroll</button>`) +
        (errors.length ? `<div class="banner error">Fix or skip ${errors.map((x) => esc(nameOf(x.e))).join(', ')} before approving.</div>` : '') +
        kpis([['Take-home and paybacks', cash(sum(flat, 'net')), `${paying.length} ${paying.length === 1 ? 'person' : 'people'}`], ['Taxes withheld', cash(sum(flat, withheld)), 'from employees'], ['Employer taxes', cash(sum(flat, P.employerTaxes)), 'on top of pay'], ['Total cost', cash(sum(flat, P.employerCost)), 'with company-paid benefits']]) +
        card('Who gets paid', table(RUN_COLS, pay.map((x) => [`${esc(nameOf(x.e))}<div class="sub">${esc(label(TYPES, x.e.worker_type))}${x.adjust.note ? ' · ' + esc(x.adjust.note) : ''}</div>${notes(x)}`, ...(x.paying ? itemCells(x.item) : [x.adjust.skip ? 'Skipped' : '—', '', '', '', '', '', '']), `<div class="hr-actions">${x.paying ? btn('preview-stub', 'Details', x.e.id) : ''}${btn('adjust', 'Adjust', x.e.id)}</div>`]), 'Nobody is due pay for these dates.', paying.length ? itemFoot(flat) : null)) +
        '<p class="hr-note">These figures update as you approve time, time off and expenses. Approving locks them.</p>';
    }
    const items = db.hr_pay_items.filter((i) => i.run_id === run.id).sort((a, b) => a.employee_name.localeCompare(b.employee_name));
    return back + head(title, sub, (posted(run) ? btn('void-run', 'Void', run.id, 'btn-danger') : '') + btn('run-register', 'Download register', run.id) + (posted(run) ? btn('run-payments', 'Download payment list', run.id) : '') + (run.status === 'approved' ? btn('pay-run', 'Mark paid', run.id, 'btn-primary') : '')) +
      (run.status === 'approved' ? '<div class="banner">Approved. Send each person\'s take-home from your bank, then mark this paid. Tax deposits are listed under Taxes &amp; filings.</div>' : '') +
      (run.status === 'void' ? `<div class="banner error">Voided: ${esc(run.void_reason || '')}. It no longer counts in any total.</div>` : '') +
      kpis([['Take-home and paybacks', cash(sum(items, 'net')), run.paid_on ? `paid ${fmtDate(run.paid_on)}` : 'not marked paid'], ['Taxes withheld', cash(sum(items, withheld)), 'from employees'], ['Employer taxes', cash(sum(items, P.employerTaxes)), 'on top of pay'], ['Total cost', cash(sum(items, P.employerCost)), 'with company-paid benefits']]) +
      card('Who got paid', table(RUN_COLS, items.map((i) => [`${esc(i.employee_name)}<div class="sub">${esc(label(TYPES, i.worker_type))}</div>`, ...itemCells(i), btn('stub', 'Stub', i.id)]), 'Nobody.', itemFoot(items))) +
      `<p class="hr-note">Started by ${esc(run.created_by || '—')}. Approved by ${esc(run.approved_by || '—')}${run.approved_at ? ' on ' + fmtDate(run.approved_at) : ''}.${run.paid_reference ? ' Payment reference: ' + esc(run.paid_reference) + '.' : ''}</p>`;
  }

  function showStub(i, run, preview) {
    const e = person(i.employee_id) || {};
    const before = payRows(run.pay_date.slice(0, 4)).filter((r) => r.employee_id === i.employee_id && r.id !== i.id && (preview || r.pay_date < run.pay_date || (r.pay_date === run.pay_date && (db.hr_pay_runs.find((x) => x.id === r.run_id) || {}).approved_at < run.approved_at)));
    $('#hrStubBody').innerHTML = window.carrigonPayStub({ i: { ...i, employee_name: i.employee_name || nameOf(e) }, run, e, s: settings(), before, preview });
    $('#hrStub').showModal();
  }

  // ---------- Downloads ----------
  function download(name, sheets) {
    const url = URL.createObjectURL(ctx.buildXlsx(sheets));
    const a = document.createElement('a');
    a.href = url;
    a.download = `carrigon-${name}.xlsx`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  const REGISTER = [['Pay date', 'pay_date', 'date'], ['Name', 'employee_name'], ['Type', (r) => label(TYPES, r.worker_type)], ['State', 'work_state'], ['Hours', 'hours_regular', 'num'], ['Overtime hours', 'hours_ot', 'num'], ['Gross', 'gross', 'num'], ['Pre-tax deductions', 'pretax', 'num'], ['Federal income tax', 'fit', 'num'], ['Social Security', 'ss_ee', 'num'], ['Medicare', 'medicare_ee', 'num'], ['State income tax', 'sit', 'num'], ['After-tax deductions', 'posttax', 'num'], ['Paid back', 'reimbursements', 'num'], ['Take-home', 'net', 'num'], ['Employer Social Security', 'ss_er', 'num'], ['Employer Medicare', 'medicare_er', 'num'], ['Federal unemployment', 'futa', 'num'], ['State unemployment', 'suta', 'num'], ['Company benefits', 'benefits_er', 'num'], ['Total cost', P.employerCost, 'num']];
  const sheet = (name, cols, rows) => ({ name, cols: cols.map(([h, , t]) => [h, t === 'num' ? 15 : t === 'date' ? 14 : 24, t || 'text']), rows: rows.map((r) => cols.map(([, f]) => (typeof f === 'function' ? f(r) : r[f]))) });

  async function makeReport(k) {
    const range = `${view.reportFrom}-to-${view.reportTo}`;
    const rows = payRows().filter((r) => r.pay_date >= view.reportFrom && r.pay_date <= view.reportTo).sort((a, b) => a.pay_date.localeCompare(b.pay_date) || a.employee_name.localeCompare(b.employee_name));
    const year = +view.reportFrom.slice(0, 4);
    if (k === 'register') download('payroll-register-' + range, [sheet('Payroll register', REGISTER, rows)]);
    if (k === 'labor') download('labor-cost-' + range, [sheet('Labor cost', [['Charged to', (l) => chargeName(l.key)], ['Kind', (l) => (l.key.startsWith('c:') ? 'Direct' : 'Indirect')], ['Hours', 'hours', 'num'], ['Full cost', 'cost', 'num']], P.laborCost(rows, db.hr_time))]);
    if (k === 'time') download('timesheets-' + range, [sheet('Timesheets', [['Date', 'work_date', 'date'], ['Name', (t) => nameOf(person(t.employee_id))], ['Labor category', (t) => person(t.employee_id).labor_category], ['Charged to', (t) => chargeName(chargeKey(t))], ['Hours', 'hours', 'num'], ['Status', 'status'], ['Entered by', 'created_by'], ['Approved by', 'approved_by'], ['Approved on', (t) => (t.approved_at || '').slice(0, 10), 'date']], db.hr_time.filter((t) => t.work_date >= view.reportFrom && t.work_date <= view.reportTo).sort((a, b) => a.work_date.localeCompare(b.work_date)))]);
    if (k === 'w2') {
      const w = P.w2Totals(payRows(year), year);
      const lines = w.flatMap((x) => (Object.keys(x.states).length ? Object.entries(x.states) : [['', { wages: '', tax: '' }]]).map(([st, v], n) => ({ ...(n ? { name: x.name } : x), last4: (person(x.employee_id) || {}).tin_last4, st, sw: v.wages, stx: v.tax })));
      download('w2-figures-' + year, [sheet('W-2 figures', [['Name', 'name'], ['SSN last 4', 'last4'], ['Box 1 wages', 'box1', 'num'], ['Box 2 federal tax', 'box2', 'num'], ['Box 3 SS wages', 'box3', 'num'], ['Box 4 SS tax', 'box4', 'num'], ['Box 5 Medicare wages', 'box5', 'num'], ['Box 6 Medicare tax', 'box6', 'num'], ['12-D 401(k)', 'D', 'num'], ['12-AA Roth 401(k)', 'AA', 'num'], ['12-W HSA', 'W', 'num'], ['12-TT overtime premium', 'TT', 'num'], ['Box 15 state', 'st'], ['Box 16 state wages', 'sw', 'num'], ['Box 17 state tax', 'stx', 'num']], lines)]);
    }
    if (k === 'nec') download('1099-figures-' + year, [sheet('1099-NEC figures', [['Name', 'name'], ['Box 1 paid', 'amount', 'num'], ['Reporting starts at', 'threshold', 'num'], ['Form needed', (c) => (c.reportable ? 'Yes' : 'No')], ['W-9 on file', (c) => (db.hr_documents.some((d) => d.employee_id === c.id && d.kind === 'Form W-9') ? 'Yes' : 'No')]], contractorTotals(year))]);
    if (k === 'roster') download('roster-' + today(), [sheet('Roster', [['Name', nameOf], ['Type', (e) => label(TYPES, e.worker_type)], ['Status', (e) => label(STATUS, e.status)], ['Title', 'title'], ['Department', 'department'], ['Labor category', 'labor_category'], ['Clearance', 'clearance'], ['Work state', 'work_state'], ['Email', 'email'], ['Phone', 'phone'], ['Started', 'hire_date', 'date'], ['Last day', 'termination_date', 'date'], ['Pay rate', (e) => (P.rateOn(compsOf(e.id), today()) || {}).rate, 'num'], ['Pay type', (e) => { const c = P.rateOn(compsOf(e.id), today()); return c ? label(PAY_TYPES, c.pay_type) : ''; }]], people(true))]);
    if (k === 'leave') download('time-off-' + today(), [sheet('Time off', [['Name', (x) => nameOf(x.e)], ['Type', (x) => label(LEAVE, x.k)], ['Yearly', 'yearly', 'num'], ['Carried over', 'carry', 'num'], ['Earned', 'earned', 'num'], ['Used', 'used', 'num'], ['Left', 'balance', 'num']], people().filter((e) => e.worker_type === 'employee').flatMap((e) => ['pto', 'sick'].map((kind) => ({ e, k: kind, ...P.leaveBalance(e, kind, today(), db.hr_time_off) }))))]);
    if (k === 'audit') {
      audit = await store.recentAudit();
      const changed = (a) => (a.action === 'update' ? Object.keys(a.after || {}).filter((f) => JSON.stringify(a.after[f]) !== JSON.stringify((a.before || {})[f])).map((f) => `${f}: ${JSON.stringify((a.before || {})[f])} → ${JSON.stringify(a.after[f])}`).join('; ') : JSON.stringify(a.after || a.before));
      download('hr-changes-' + today(), [sheet('Changes', [['When', (a) => new Date(a.at).toLocaleString('en-US')], ['Who', 'who'], ['Record', (a) => a.table_name.replace('hr_', '')], ['Action', 'action'], ['What changed', changed]], audit)]);
    }
  }

  // ---------- Field sets ----------
  const req = { required: true };
  const jobFields = () => [
    { section: 'Job' }, { k: 'worker_type', label: 'Type', type: 'select', options: TYPES, ...req, value: 'employee' }, { k: 'hire_date', label: 'Start date', type: 'date', ...req, value: today() },
    { k: 'title', label: 'Title' }, { k: 'department', label: 'Department' }, { k: 'work_state', label: 'State they work in', type: 'select', options: STATES, ...req, value: 'VA', hint: 'Sets state tax and unemployment.' },
    { k: 'flsa', label: 'Overtime (employees)', type: 'select', options: [['exempt', 'Exempt'], ['nonexempt', 'Paid overtime']], ...req, value: 'exempt' },
    { k: 'labor_category', label: 'Contract labor category' }, { k: 'manager_id', label: 'Manager', type: 'select', options: peopleOpts() },
    { k: 'clearance', label: 'Clearance' }, { k: 'clearance_expires', label: 'Clearance expires', type: 'date' },
    { k: 'pto_hours', label: 'PTO hours a year', type: 'number', zero: true, value: 0 }, { k: 'sick_hours', label: 'Sick hours a year', type: 'number', zero: true, value: 0 },
  ];
  const nameFields = () => [
    { section: 'Person' }, { k: 'first_name', label: 'First name', ...req }, { k: 'last_name', label: 'Last name', ...req }, { k: 'email', label: 'Email', type: 'email' }, { k: 'phone', label: 'Phone' },
  ];
  const payFields = (first) => [
    { k: 'pay_type', label: 'Paid', type: 'select', options: PAY_TYPES, ...req, value: 'annual' }, { k: 'rate', label: 'Amount ($)', type: 'number', ...req },
    ...(first ? [] : [{ k: 'effective_date', label: 'Starting', type: 'date', ...req, value: today() }, { k: 'reason', label: 'Reason' }]),
  ];
  const LAST4 = { pattern: '\\d{4}', max: 4 };

  function newPerson(prefill, applicant) {
    openForm({
      title: 'Add person', data: prefill, save: 'Add person',
      fields: [...nameFields(), ...jobFields(), { section: 'Starting pay' }, ...payFields(true), { html: 'This also creates their onboarding checklist. Add tax and bank details afterward from their page.' }],
      onSave: async ({ pay_type, rate, ...row }) => {
        let id;
        const ok = await save(async () => {
          id = (await store.save('hr_employees', { ...row, status: 'onboarding' })).id;
          await store.save('hr_compensation', { employee_id: id, effective_date: row.hire_date, pay_type, rate, reason: 'Starting pay' });
          await addChecklist(id, row.worker_type, 'onboarding', row.hire_date);
          if (applicant) await store.save('hr_applicants', { id: applicant.id, stage: 'hired', employee_id: id });
        }, 'Added');
        if (ok) go('people', { person: id });
        else if (id) { await load(); $('#hrDialog').close(); go('people', { person: id }); toast('Added, but some setup steps failed. Check their pay and checklist.'); }
        return ok;
      },
    });
  }
  async function addChecklist(id, template, kind, from) {
    for (const [title, d] of CHECKLISTS[template]) await store.save('hr_checklist', { employee_id: id, kind, title, due_date: d === '3b' ? P.addBusinessDays(from, 3) : addDays(from, d) });
  }

  // ---------- Employee portal ----------
  // Sharing options appear once the portal migration has been run.
  const portalFields = (list) => (portalReady ? list : []);
  async function uploadDocument(file) {
    const ext = file.name.split('.').pop().toLowerCase();
    if (!FILE_TYPES[ext]) throw new Error('Use a PDF, JPG, PNG, HEIC or WebP file.');
    if (file.size > 10485760) throw new Error('That file is over 10 MB.');
    const path = `documents/${crypto.randomUUID()}.${ext}`;
    await store.upload(path, file, FILE_TYPES[ext]);
    return path;
  }
  function editAccess(id) {
    const e = person(id);
    const a = db.hr_portal_access.find((x) => x.employee_id === id);
    const won = wonContracts();
    openForm({
      title: `${a ? 'Portal access' : 'Give portal access'}: ${nameOf(e)}`, save: a ? 'Save' : 'Give access',
      data: { email: a ? a.email : e.email, ...Object.fromEntries(((a && a.contract_ids) || []).map((c) => ['c_' + c, true])) },
      fields: [{ k: 'email', label: 'Email they sign in with', type: 'email', full: true, ...req, hint: 'Use an address only they can open.' },
        { section: 'Contracts they can charge time to' }, ...(won.length ? won.map(([c, l]) => ({ k: 'c_' + c, label: l, type: 'check' })) : [{ html: 'No contracts are marked Won yet. They can still use overhead and other indirect codes.' }])],
      onSave: (v) => {
        const email = v.email.toLowerCase();
        if (db.hr_portal_access.some((x) => x.email === email && x.employee_id !== id)) throw new Error('Someone else already uses that email.');
        // Keep contracts that aren't listed any more, so old choices aren't lost by editing.
        const hidden = ((a && a.contract_ids) || []).filter((c) => !won.some(([w]) => w === c));
        return save(() => store.save('hr_portal_access', { ...(a ? { id: a.id } : { employee_id: id }), email, contract_ids: [...hidden, ...won.map(([c]) => c).filter((c) => v['c_' + c])] }), a ? 'Saved' : 'Access given. Next, get their sign-in link.');
      },
    });
  }
  async function portalLink(id) {
    const a = find('hr_portal_access', id);
    if (!confirm(`Make a sign-in link for ${a.email}? It lets whoever opens it set the password, so send it only to them. Any earlier link stops working.`)) return;
    try {
      const token = await store.portalLink(id);
      const url = `${location.origin}/login/#setup=${token}`;
      openForm({ title: 'Sign-in link', save: 'Copy link', data: { url }, fields: [{ html: `Send this to <b>${esc(a.email)}</b>. It works once and expires in about an hour, unless you changed that in Supabase.` }, { k: 'url', label: 'Link', full: true }],
        ready: () => $('#hrf_url').select(), onSave: async () => { await navigator.clipboard.writeText(url); toast('Copied'); return true; } });
    } catch (err) { toast(err.message); }
  }

  // ---------- Actions ----------
  const find = (t, id) => db[t].find((x) => x.id === id);
  const actions = {
    go: (id) => go(id),
    'open-person': (id) => go('people', { person: id }),
    'open-run': (id) => go('payroll', { run: id }),
    'new-person': () => newPerson(),
    'edit-person': (id) => editRow('hr_employees', 'person', [...nameFields(), { k: 'address', label: 'Home address', full: true }, { k: 'city', label: 'City' }, { k: 'state', label: 'State', type: 'select', options: STATES }, { k: 'zip', label: 'ZIP' }, { k: 'emergency_name', label: 'Emergency contact' }, { k: 'emergency_phone', label: 'Emergency phone' }, ...jobFields(),
      { k: 'pto_carryover', label: 'PTO carried into this year', type: 'number', zero: true }, { k: 'status', label: 'Status', type: 'select', options: STATUS.filter(([k]) => k !== 'terminated' || find('hr_employees', id).status === 'terminated'), ...req },
      { section: 'Payment' }, { k: 'pay_method', label: 'Paid by', type: 'select', options: [['direct_deposit', 'Direct deposit'], ['check', 'Check'], ['wire', 'Wire']], ...req }, { k: 'bank_name', label: 'Bank' }, { k: 'bank_last4', label: 'Account, last 4 only', ...LAST4, hint: 'Keep the full number in your bank\'s portal.' }, { k: 'tin_last4', label: 'SSN or tax ID, last 4 only', ...LAST4 }, { section: 'Notes' }, { k: 'notes', label: 'Notes', type: 'textarea' }], find('hr_employees', id),
      // Bringing someone back clears their last day.
      { map: (v) => (v.status !== 'terminated' ? { ...v, termination_date: null, termination_reason: null } : v) }),
    'edit-tax': (id) => editRow('hr_employees', 'tax setup', [
      { section: 'Federal (Form W-4)' }, { k: 'w4_on_file', label: 'Date on their W-4', type: 'date', hint: 'Blank means withhold as single.' }, { k: 'w4_status', label: 'Filing status (1c)', type: 'select', ...req, options: [['single', 'Single or married filing separately'], ['married', 'Married filing jointly'], ['head', 'Head of household']] },
      { k: 'w4_multiple_jobs', label: 'Step 2(c) box is checked (two jobs, or spouse works)', type: 'check' }, { k: 'w4_dependents', label: 'Step 3 total ($)', type: 'number', zero: true }, { k: 'w4_other_income', label: 'Step 4(a) other income ($)', type: 'number', zero: true }, { k: 'w4_deductions', label: 'Step 4(b) deductions ($)', type: 'number', zero: true }, { k: 'w4_extra', label: 'Step 4(c) extra per payroll ($)', type: 'number', zero: true },
      { k: 'w4_exempt', label: 'Claims exempt from federal income tax', type: 'check' }, { k: 'w4_nonresident', label: 'Nonresident alien', type: 'check' },
      { section: `State (${find('hr_employees', id).work_state})` }, { k: 'state_exemptions', label: 'VA-4 personal exemptions', type: 'number', step: 1, zero: true }, { k: 'state_age_blind', label: 'VA-4 age 65 or blind exemptions', type: 'number', step: 1, zero: true }, { k: 'state_extra', label: 'Extra per payroll ($)', type: 'number', zero: true }, { k: 'state_manual_pct', label: 'Flat % (states other than VA)', type: 'number', step: '0.001', max: 19.9 }, { k: 'state_exempt', label: 'Exempt from state income tax', type: 'check' }], find('hr_employees', id)),
    activate: (id) => save(() => store.save('hr_employees', { id, status: 'active' }), 'Marked active'),
    terminate: (id) => openForm({
      title: `End employment: ${nameOf(person(id))}`, save: 'End employment', fields: [{ k: 'termination_date', label: 'Last day', type: 'date', ...req, value: today() }, { k: 'termination_reason', label: 'Reason', type: 'select', ...req, options: opts(['Resigned', 'Laid off', 'Contract ended', 'Let go', 'Retired', 'Other']) }, { html: 'Pay stops after the last day, benefits end that day, and an offboarding checklist is added. Pay out unused PTO with an adjustment in their last payroll.' }],
      onSave: (v) => save(async () => {
        await store.save('hr_employees', { id, status: 'terminated', ...v });
        for (const n of db.hr_enrollments.filter((x) => x.employee_id === id && (!x.end_date || x.end_date > v.termination_date))) await store.save('hr_enrollments', { id: n.id, end_date: n.start_date > v.termination_date ? n.start_date : v.termination_date });
        await addChecklist(id, 'offboarding', 'offboarding', v.termination_date);
      }, 'Employment ended'),
    }),
    'new-comp': (id) => editRow('hr_compensation', 'pay rate', payFields(), null, { fixed: { employee_id: id } }),
    'edit-comp': (id) => editRow('hr_compensation', 'pay rate', payFields(), find('hr_compensation', id)),
    'new-check': (id) => editRow('hr_checklist', 'step', [{ k: 'title', label: 'Step', full: true, ...req }, { k: 'due_date', label: 'Due', type: 'date' }], null, { fixed: { employee_id: id, kind: person(id).status === 'terminated' ? 'offboarding' : 'onboarding' } }),
    'edit-access': (id) => editAccess(id),
    'portal-link': (id) => portalLink(id),
    'remove-access': (id) => confirm(`Remove portal access for ${find('hr_portal_access', id).email}? They lose it right away. Their records stay.`) && save(() => store.remove('hr_portal_access', id), 'Access removed'),
    'edit-announcement': (id) => editRow('hr_announcements', 'announcement', [{ k: 'title', label: 'Title', full: true, ...req }, { k: 'body', label: 'Message', type: 'textarea' }, { k: 'starts_on', label: 'Show from', type: 'date', ...req, value: today() }, { k: 'ends_on', label: 'Until', type: 'date', hint: 'Blank keeps it up.' }], id && find('hr_announcements', id)),
    answer: (id) => {
      const q = find('hr_requests', id);
      const tips = { bank: '<b>Call them on a number you already have before changing where their pay goes.</b> Fake direct deposit requests are a common scam. Then update Payment on their page.', tax: 'Get a signed Form W-4 (or VA-4), update their Tax setup, then mark this done.', benefits: 'Update their enrollment under Benefits, then mark this done.' };
      openForm({ title: `${label(REQUEST_KINDS, q.kind)}: ${nameOf(person(q.employee_id))}`, data: { ...q, status: q.status === 'open' ? 'done' : q.status }, save: 'Save',
        fields: [...(tips[q.kind] ? [{ html: tips[q.kind] }] : []), { k: 'status', label: 'Mark as', type: 'select', options: [['done', 'Done'], ['denied', 'Denied'], ['open', 'Still open']], ...req }, { k: 'response', label: 'Answer they will see', type: 'textarea' }],
        onSave: (v) => save(() => store.save('hr_requests', { id, ...v }), 'Saved') });
    },
    'open-file': async (path) => { try { const a = document.createElement('a'); a.href = await store.fileUrl(path); a.click(); } catch (err) { toast('Could not open the file: ' + err.message); } },
    'new-doc-for': (id) => actions['edit-document'](null, id),

    'edit-job': (id) => editRow('hr_jobs', 'role', [{ k: 'title', label: 'Title', full: true, ...req }, { k: 'status', label: 'Status', type: 'select', options: JOB_STATUS, ...req, value: 'open' }, { k: 'openings', label: 'Openings', type: 'number', step: 1, min: 1, ...req, value: 1 }, { k: 'department', label: 'Department' }, { k: 'location', label: 'Location' }, { k: 'contract_id', label: 'For contract', type: 'select', options: ctx.contracts().map((c) => [c.id, c.title]) }, { k: 'target_date', label: 'Target start', type: 'date' }, { k: 'pay_min', label: 'Pay from ($)', type: 'number' }, { k: 'pay_max', label: 'Pay to ($)', type: 'number' }, { k: 'description', label: 'Description', type: 'textarea' }], id && find('hr_jobs', id)),
    'edit-applicant': (id) => { const a = id && find('hr_applicants', id); editRow('hr_applicants', 'applicant', [{ k: 'first_name', label: 'First name', ...req }, { k: 'last_name', label: 'Last name', ...req }, { k: 'job_id', label: 'Role', type: 'select', options: db.hr_jobs.map((j) => [j.id, j.title]) }, ...(a ? [] : [{ k: 'stage', label: 'Stage', type: 'select', options: STAGES.filter(([k]) => k !== 'hired'), ...req, value: 'applied' }]), { k: 'email', label: 'Email', type: 'email' }, { k: 'phone', label: 'Phone' }, { k: 'source', label: 'Found through' }, { k: 'rating', label: 'Rating (1–5)', type: 'number', step: 1, min: 1, max: 5 }, { k: 'expected_pay', label: 'Expected pay ($)', type: 'number' }, { k: 'next_step_date', label: 'Next step on', type: 'date' }, { k: 'resume_link', label: 'Résumé link', type: 'url', full: true }, { k: 'notes', label: 'Notes', type: 'textarea' }], a); },
    stage: (id) => { view.stage = id; render(); },
    hire: (id) => { const a = find('hr_applicants', id); const j = find('hr_jobs', a.job_id) || {}; newPerson({ first_name: a.first_name, last_name: a.last_name, email: a.email, phone: a.phone, title: j.title, department: j.department, rate: a.expected_pay }, a); },

    week: (n) => { if (!leaveGrid()) return; view.week = addDays(view.week, +n); view.tsRows = []; render(); },
    'open-week': (k) => { if (!leaveGrid()) return; [view.tsPerson, view.week] = k.split('|'); view.tsRows = []; render(); },
    'save-week': () => saveWeek(),
    'approve-week': async () => {
      if (gridChanges().length) { toast('Save the hours first, then approve.'); return; }
      const rows = db.hr_time.filter((t) => t.employee_id === view.tsPerson && t.status === 'submitted' && P.weekStart(t.work_date) === view.week);
      await save(async () => { for (const t of rows) await store.save('hr_time', { id: t.id, status: 'approved' }); }, 'Week approved');
    },

    'edit-leave': (id) => editRow('hr_time_off', 'time off', [{ k: 'employee_id', label: 'Who', type: 'select', options: peopleOpts(), ...req }, { k: 'kind', label: 'Type', type: 'select', options: LEAVE, ...req }, { k: 'start_date', label: 'First day', type: 'date', ...req }, { k: 'end_date', label: 'Last day', type: 'date', ...req }, { k: 'hours', label: 'Hours', type: 'number', hint: 'Blank uses 8 per working day.' }, { k: 'note', label: 'Note' }], id && find('hr_time_off', id), {
      map: (v) => {
        if (v.end_date < v.start_date) throw new Error('The last day is before the first day.');
        if (!v.hours) { v.hours = 0; for (let d = v.start_date; d <= v.end_date; d = addDays(d, 1)) if (v.kind === 'holiday' ? P.dow(d) % 6 : P.isBusinessDay(d)) v.hours += 8; }
        if (!v.hours) throw new Error('There are no working days in those dates. Enter the hours.');
        return v;
      } }),
    'approve-leave': (id) => {
      const t = find('hr_time_off', id);
      if (t.kind === 'pto' || t.kind === 'sick') {
        const b = P.leaveBalance(person(t.employee_id), t.kind, t.start_date, db.hr_time_off);
        if (num(t.hours) > b.balance && !confirm(`${nameOf(person(t.employee_id))} will only have ${b.balance} hours by then. Approve ${num(t.hours)} anyway?`)) return;
      }
      save(() => store.save('hr_time_off', { id, status: 'approved' }), 'Approved');
    },
    'deny-leave': (id) => save(() => store.save('hr_time_off', { id, status: 'denied' }), 'Denied'),

    'new-run': () => startRun('regular'),
    'new-offcycle': () => startRun('offcycle'),
    'edit-run': (id) => runForm(find('hr_pay_runs', id)),
    'delete-run': (id) => confirm('Delete this draft? Nothing has been paid.') && save(() => store.remove('hr_pay_runs', id), 'Draft deleted').then((ok) => ok && go('payroll')),
    adjust: (id) => {
      const run = find('hr_pay_runs', view.run);
      openForm({
        title: `Adjust ${nameOf(person(id))}`, data: (run.inputs || {})[id] || {}, fields: [{ k: 'bonus', label: 'Bonus ($)', type: 'number' }, { k: 'commission', label: 'Commission ($)', type: 'number' }, { k: 'other', label: 'Other pay ($)', type: 'number', hint: 'PTO payout, missed hours. Taxed like normal pay.' }, { k: 'deduct', label: 'One-time deduction ($)', type: 'number', hint: 'Taken after tax.' }, { k: 'deduct_label', label: 'What the deduction is for' }, { k: 'note', label: 'Note on the pay stub' }, { k: 'skip', label: 'Skip this person this time', type: 'check' }],
        onSave: (v) => save(() => store.save('hr_pay_runs', { id: run.id, inputs: { ...run.inputs, [id]: Object.fromEntries(Object.entries(v).filter(([, x]) => x)) } }), 'Updated'),
      });
    },
    'preview-stub': (id) => { const run = find('hr_pay_runs', view.run); const x = draftPay(run).find((p) => p.e.id === id); showStub({ ...x.item, employee_name: nameOf(x.e) }, run, true); },
    stub: (id) => { const i = find('hr_pay_items', id); showStub(i, find('hr_pay_runs', i.run_id)); },
    'approve-run': async (id) => {
      const run = find('hr_pay_runs', id);
      const pay = draftPay(run).filter((x) => x.paying);
      if (!confirm(`Approve this payroll? ${pay.length} ${pay.length === 1 ? 'person' : 'people'}, ${cash(sum(pay.map((x) => x.item), 'net'))} take-home, paid ${fmtDate(run.pay_date)}. This locks the hours and expenses in it.`)) return;
      const ids = (k) => pay.flatMap((x) => x[k]);
      await save(() => store.rpc('hr_approve_run', { p_run: id, p_items: pay.map((x) => x.item), p_time: ids('timeIds'), p_time_off: ids('timeOffIds'), p_expenses: ids('expenseIds'), p_posted: db.hr_pay_runs.filter(posted).length }), 'Payroll approved');
    },
    'pay-run': (id) => openForm({ title: 'Mark payroll paid', save: 'Mark paid', fields: [{ k: 'paid_on', label: 'Date paid', type: 'date', ...req, value: find('hr_pay_runs', id).pay_date }, { k: 'reference', label: 'Bank reference' }, { html: 'This only records that you sent the money. It doesn\'t move any.' }], onSave: (v) => save(() => store.rpc('hr_mark_paid', { p_run: id, p_paid_on: v.paid_on, p_reference: v.reference }), 'Marked paid') }),
    'void-run': (id) => openForm({ title: 'Void payroll', save: 'Void payroll', fields: [{ k: 'reason', label: 'Reason', full: true, ...req }, { html: `This removes it from every total and unlocks its hours and expenses, so they can be paid again.${find('hr_pay_runs', id).status === 'paid' ? ' <b>It was marked paid: you also need to get the money back.</b>' : ''}` }], onSave: (v) => save(() => store.rpc('hr_void_run', { p_run: id, p_reason: v.reason }), 'Payroll voided') }),
    'run-register': (id) => { const run = find('hr_pay_runs', id); download('payroll-' + run.pay_date, [sheet('Payroll', REGISTER, db.hr_pay_items.filter((i) => i.run_id === id).map((i) => ({ ...i, pay_date: run.pay_date })))]); },
    'run-payments': (id) => { const run = find('hr_pay_runs', id); download('payments-' + run.pay_date, [sheet('Payments', [['Name', 'employee_name'], ['Amount', 'net', 'num'], ['Pay by', (i) => ({ direct_deposit: 'Direct deposit', check: 'Check', wire: 'Wire' }[person(i.employee_id).pay_method])], ['Bank', (i) => person(i.employee_id).bank_name], ['Account ending', (i) => person(i.employee_id).bank_last4], ['Pay date', () => run.pay_date, 'date']], db.hr_pay_items.filter((i) => i.run_id === id && num(i.net) > 0))]); },

    'pay-tax': (k) => {
      const [kind, period] = k.split('|');
      const l = taxesOwed().find((x) => x.kind === kind && x.period === period);
      openForm({ title: `Record deposit: ${l.label}`, fields: [{ k: 'amount', label: 'Amount ($)', type: 'number', min: 0.01, ...req, value: l.balance }, { k: 'paid_on', label: 'Date', type: 'date', ...req, value: today() }, { k: 'confirmation', label: 'Confirmation number', full: true }], onSave: (v) => save(() => store.save('hr_tax_payments', { tax_kind: kind, period, ...v }), 'Deposit recorded') });
    },
    'delete-tax': (id) => confirm('Remove this deposit record?') && save(() => store.remove('hr_tax_payments', id), 'Removed'),
    file: (key) => openForm({ title: `Mark filed: ${key}`, fields: [{ k: 'issued_on', label: 'Date filed', type: 'date', ...req, value: today() }, { k: 'location', label: 'Confirmation number' }], onSave: (v) => save(() => store.save('hr_documents', { kind: 'filing', title: key, ...v }), 'Marked filed') }),
    unfile: (id) => confirm('Mark this as not filed?') && save(() => store.remove('hr_documents', id), 'Updated'),

    'edit-plan': (id) => editRow('hr_plans', 'plan', [{ k: 'name', label: 'Name', full: true, ...req }, { k: 'kind', label: 'Type', type: 'select', options: PLAN_KINDS, ...req }, { k: 'tax_treatment', label: 'Tax treatment', type: 'select', options: TREATMENTS, ...req, hint: 'Before-tax health deductions need a written Section 125 plan.' }, { k: 'carrier', label: 'Provider' }, { k: 'policy_number', label: 'Policy number' }, { k: 'renewal_date', label: 'Renews', type: 'date' }, { k: 'active', label: 'Active', type: 'check', value: true }, ...portalFields([{ k: 'employee_info', label: 'What employees see about it', type: 'textarea' }, { k: 'info_link', label: 'Link to plan details', type: 'url', full: true }]), { k: 'notes', label: portalReady ? 'Notes (HR only)' : 'Notes', type: 'textarea' }], id && find('hr_plans', id), {
      ready: (form) => { form.elements.kind.onchange = (ev) => { const k = ev.target.value; form.elements.tax_treatment.value = k === '401k' ? 'traditional' : ['health', 'dental', 'vision', 'hsa', 'fsa'].includes(k) ? 'section125' : 'posttax'; }; } }),
    'edit-enrollment': (id) => editRow('hr_enrollments', 'enrollment', [{ k: 'employee_id', label: 'Who', type: 'select', options: people().filter((e) => e.worker_type === 'employee').map((e) => [e.id, nameOf(e)]), ...req }, { k: 'plan_id', label: 'Plan', type: 'select', options: db.hr_plans.filter((p) => p.active || id).map((p) => [p.id, p.name]), ...req }, { k: 'start_date', label: 'From', type: 'date', ...req, value: today() }, { k: 'end_date', label: 'Until', type: 'date' }, { k: 'coverage', label: 'Coverage', full: true, hint: 'For example: employee and family.' }, { section: 'Per payroll' }, { k: 'employee_amount', label: 'Employee pays ($)', type: 'number', zero: true }, { k: 'employee_pct', label: 'Employee pays (% of pay)', type: 'number', max: 100, zero: true }, { k: 'employer_amount', label: 'Company pays ($)', type: 'number', zero: true }, { k: 'employer_pct', label: 'Company pays (% of pay)', type: 'number', max: 100, zero: true }], id && find('hr_enrollments', id)),
    'edit-expense': (id) => editRow('hr_expenses', 'expense', [{ k: 'employee_id', label: 'Who paid', type: 'select', options: peopleOpts(), ...req }, { k: 'expense_date', label: 'Date', type: 'date', ...req, value: today() }, { k: 'amount', label: 'Amount ($)', type: 'number', min: 0.01, ...req }, { k: 'category', label: 'Category', type: 'select', options: opts(EXPENSE_KINDS), ...req }, { k: 'description', label: 'What it was for', full: true, ...req }, { k: 'contract_id', label: 'Charge to contract', type: 'select', options: wonContracts() }, { k: 'receipt_link', label: 'Receipt link', type: 'url' }], id && find('hr_expenses', id)),
    'approve-expense': (id) => save(() => store.save('hr_expenses', { id, status: 'approved' }), 'Approved'),
    'deny-expense': (id) => save(() => store.save('hr_expenses', { id, status: 'denied' }), 'Denied'),
    'edit-review': (id) => editRow('hr_reviews', 'review or training', [{ k: 'employee_id', label: 'Who', type: 'select', options: peopleOpts(!!id), ...req }, { k: 'kind', label: 'Type', type: 'select', options: REVIEW_KINDS, ...req }, { k: 'title', label: 'Title', full: true, ...req }, { k: 'due_date', label: 'Due', type: 'date' }, { k: 'completed_on', label: 'Completed', type: 'date' }, { k: 'reviewer', label: 'Reviewer' }, { k: 'rating', label: 'Rating (1–5)', type: 'number', step: 1, min: 1, max: 5 }, { k: 'summary', label: 'Summary', type: 'textarea' }, ...portalFields([{ k: 'shared', label: 'Let them see this in the employee portal', type: 'check' }])], id && find('hr_reviews', id)),
    'edit-document': (id, who) => editRow('hr_documents', 'document', [{ k: 'kind', label: 'Type', type: 'select', options: opts(DOC_KINDS), ...req }, { k: 'title', label: 'Name', ...req }, { k: 'employee_id', label: 'Who', type: 'select', options: peopleOpts(true), value: who, hint: 'Blank for a company document.' }, { k: 'issued_on', label: 'Dated', type: 'date' }, { k: 'expires_on', label: 'Expires', type: 'date' }, { k: 'location', label: 'Where it\'s kept', hint: 'A link or a place.' }, ...portalFields([{ k: 'file', label: id && find('hr_documents', id).file_path ? 'Replace the file' : 'File', type: 'file', hint: 'PDF or photo, up to 10 MB.' }, { k: 'shared', label: 'Share in the employee portal (with them, or with everyone if it\'s a company document)', type: 'check' }, { k: 'needs_ack', label: 'Ask people to acknowledge they read it', type: 'check' }]), { k: 'notes', label: portalReady ? 'Notes (HR only)' : 'Notes', type: 'textarea' }], id && find('hr_documents', id),
      { before: async ({ file, ...v }) => (file ? { ...v, file_path: await uploadDocument(file) } : v) }),

    report: async (k) => { try { await makeReport(k); } catch (err) { toast('Download failed: ' + err.message); } },
    'edit-settings': () => openForm({ title: 'Settings', data: settings(), fields: [{ section: 'Company' }, { k: 'company', label: 'Legal name', ...req }, { k: 'ein', label: 'EIN' }, { k: 'address', label: 'Address', full: true }, { section: 'Pay' }, { k: 'frequency', label: 'Pay schedule', type: 'select', options: P.FREQUENCIES, ...req }, { k: 'pay_lag_days', label: 'Days from period end to payday', type: 'number', step: 1, max: 31, ...req }, { k: 'two_person', label: 'The person who starts a payroll can\'t approve it', type: 'check' }, { section: 'Tax deposits' }, { k: 'federal_deposits', label: 'Federal', type: 'select', ...req, options: [['monthly', 'Monthly'], ['semiweekly', 'Semi-weekly']] }, { k: 'va_deposits', label: 'Virginia', type: 'select', ...req, options: [['quarterly', 'Quarterly'], ['monthly', 'Monthly'], ['semiweekly', 'Semi-weekly']] }], onSave: (v) => saveSettings(v) }),
    'edit-suta': (st) => { const s = settings(); const cur = s.suta[st]; openForm({ title: st ? `${st} unemployment` : 'Add state', data: cur ? { st, ...cur } : {}, fields: [{ k: 'st', label: 'State', type: 'select', options: st ? [[st, st]] : STATES, ...req }, { k: 'base', label: 'Taxable wages per person ($)', type: 'number', ...req }, { k: 'rate', label: 'Your rate (%)', type: 'number', step: '0.0001', max: 25, ...req }], onSave: (v) => saveSettings({ suta: { ...s.suta, [v.st]: { base: v.base, rate: v.rate } } }) }); },
  };
  const saveSettings = (v) => save(() => store.save('hr_settings', { id: 1, data: { ...((db.hr_settings[0] || {}).data || {}), ...v } }, !db.hr_settings.length), 'Settings saved');

  function startRun(kind) {
    if (kind === 'regular') {
      const draft = db.hr_pay_runs.find((r) => r.status === 'draft' && r.kind === 'regular');
      if (draft) { go('payroll', { run: draft.id }); toast('You already have a draft payroll open.'); return; }
    }
    runForm(null, kind);
  }
  function runForm(run, kind = run && run.kind) {
    const next = P.nextPeriod(db.hr_pay_runs, settings(), today());
    const off = { period_start: today(), period_end: today(), pay_date: P.nextBusinessDay(today()) };
    openForm({
      title: run ? 'Change dates' : kind === 'regular' ? 'Start payroll' : 'Bonus or off-cycle payroll', save: run ? 'Save' : 'Continue', data: run || (kind === 'regular' ? next : off),
      fields: [...(kind === 'regular' ? [{ k: 'period_start', label: 'Work from', type: 'date', ...req }, { k: 'period_end', label: 'Work to', type: 'date', ...req }] : [{ k: 'notes', label: 'What it\'s for', full: true, ...req }]), { k: 'pay_date', label: 'Pay date', type: 'date', ...req, hint: 'Taxes go by this date.' }],
      onSave: async (v) => {
        if (v.period_end < v.period_start) { $('#hrFormError').textContent = 'The period ends before it starts.'; return false; }
        if (kind === 'regular') {
          const [, end] = P.periodFrom(v.period_start, settings().frequency);
          if (end !== v.period_end && !confirm(`Your pay schedule expects this period to end ${fmtDate(end)}. Salaries are paid for one full pay period either way. Continue?`)) return false;
        }
        let id = run && run.id;
        const ok = await save(async () => { id = (await store.save('hr_pay_runs', { ...(run ? { id } : { kind, status: 'draft', ...(kind === 'offcycle' ? { period_start: v.pay_date, period_end: v.pay_date } : {}) }), ...v })).id; });
        if (ok) go('payroll', { run: id });
        return ok;
      },
    });
  }

  // ---------- Timesheet grid ----------
  function gridChanges() {
    return $$('#hrBody .hr-hours:not([disabled])').map((el) => {
      const [k, date] = [el.dataset.charge, el.dataset.date];
      const old = db.hr_time.find((t) => t.employee_id === view.tsPerson && t.work_date === date && chargeKey(t) === k);
      return { k, date, old, hours: num(el.value), valid: el.validity.valid };
    }).filter((c) => !c.valid || c.hours !== num(c.old && c.old.hours));
  }
  const leaveGrid = () => !gridChanges().length || confirm('Leave without saving these hours?');
  async function saveWeek() {
    const changes = gridChanges();
    if (!changes.length) { toast('Nothing to save'); return; }
    if (changes.some((c) => !c.valid)) { toast('Hours must be between 0 and 24, in quarter hours.'); return; }
    const perDay = {};
    $$('#hrBody .hr-hours').forEach((el) => { perDay[el.dataset.date] = (perDay[el.dataset.date] || 0) + num(el.value); });
    if (Object.values(perDay).some((h) => h > 24)) { toast('A day can\'t have more than 24 hours.'); return; }
    const who = view.tsPerson;
    const ok = await save(async () => {
      for (const c of changes) {
        if (c.old && !c.hours) await store.remove('hr_time', c.old.id);
        else if (c.old) await store.save('hr_time', { id: c.old.id, hours: c.hours, status: 'submitted' });
        else await store.save('hr_time', { employee_id: who, work_date: c.date, hours: c.hours, contract_id: c.k.startsWith('c:') ? c.k.slice(2) : null, charge_code: c.k.startsWith('i:') ? c.k.slice(2) : null });
      }
    }, 'Hours saved');
    if (!ok) await load().catch(() => {});
  }

  // ---------- Setup ----------
  function init(c) {
    ctx = c;
    ({ $, $$, esc, toast, fmtDate, store } = c);
    $('#hrNav').addEventListener('click', (e) => { const b = e.target.closest('[data-section]'); if (b && leaveGrid()) go(b.dataset.section); });
    $('#hrNavSelect').addEventListener('change', (e) => { if (leaveGrid()) go(e.target.value); else e.target.value = view.section; });
    $('#hrBody').addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (b && !b.disabled) actions[b.dataset.act](b.dataset.key); });
    $('#hrBody').addEventListener('change', (e) => {
      const el = e.target;
      const set = (k, v) => { view[k] = v; render(); };
      if (el.id === 'hrPeopleStatus') set('peopleStatus', el.value);
      if (el.id === 'hrYear') set('year', +el.value);
      if (el.id === 'hrQuarter') set('quarter', +el.value);
      if (el.id === 'hrFrom' && el.value) set('reportFrom', el.value);
      if (el.id === 'hrTo' && el.value) set('reportTo', el.value);
      if (el.id === 'hrTsPerson') { if (leaveGrid()) { view.tsRows = []; set('tsPerson', el.value); } else el.value = view.tsPerson; }
      if (el.id === 'hrAddCharge' && el.value) {
        // Keep unsaved hours when a line is added.
        const typed = $$('#hrBody .hr-hours').map((x) => [x.dataset.charge, x.dataset.date, x.value]);
        view.tsRows.push(el.value);
        render();
        $$('#hrBody .hr-hours').forEach((x) => { const t = typed.find((y) => y[0] === x.dataset.charge && y[1] === x.dataset.date); if (t) x.value = t[2]; });
      }
      if (el.dataset.change === 'check') save(() => store.save('hr_checklist', { id: el.dataset.key, done_on: el.checked ? today() : null })).then((ok) => { if (!ok) render(); });
      if (el.dataset.change === 'applicant-stage') save(() => store.save('hr_applicants', { id: el.dataset.key, stage: el.value }), 'Moved to ' + label(STAGES, el.value)).then((ok) => { if (!ok) render(); });
    });
    const dialog = $('#hrDialog');
    $('#hrForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('#hrFormError').textContent = '';
      $('#hrFormSave').disabled = true;
      try { if (await formState.onSave(readForm())) dialog.close(); } catch (err) { $('#hrFormError').textContent = err.message; } finally { $('#hrFormSave').disabled = false; }
    });
    $('#hrFormDelete').addEventListener('click', async () => { if (await formState.onDelete()) { dialog.close(); if (view.person && !person(view.person)) go('people'); } });
    [dialog, $('#hrStub')].forEach((d) => $$('[data-close]', d).forEach((b) => b.addEventListener('click', () => d.close())));
    $('#hrPrint').addEventListener('click', () => window.print());
  }

  window.CarrigonHR = { init, open, clear };
})();
