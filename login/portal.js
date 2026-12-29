// Employee portal. Everything shown comes from my_portal(), which returns only the
// signed-in person's records. The rules are in supabase/migrations/20261228000300_employee_portal.sql.
(function () {
  'use strict';
  const P = window.CarrigonPayroll;
  const { num, r2, sum, addDays } = P;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const LEAVE = [['pto', 'PTO'], ['sick', 'Sick'], ['jury', 'Jury duty'], ['bereavement', 'Bereavement'], ['military', 'Military'], ['parental', 'Parental'], ['unpaid', 'Unpaid']];
  const INDIRECT = ['Overhead', 'General & administrative', 'Bids & proposals', 'Training'];
  const EXPENSE_KINDS = ['Travel', 'Lodging', 'Meals', 'Mileage', 'Software', 'Equipment', 'Training', 'Other'];
  const PLAN_KINDS = { health: 'Health', dental: 'Dental', vision: 'Vision', hsa: 'HSA', fsa: 'FSA', '401k': '401(k)', roth401k: 'Roth 401(k)', life: 'Life', disability: 'Disability', garnishment: 'Garnishment', other: 'Other' };
  const TREATMENTS = { section125: 'Before taxes', traditional: 'Before income tax', posttax: 'After tax' };
  const REVIEW_KINDS = { annual: 'Annual review', mid_year: 'Mid-year review', '90_day': '90-day review', goal: 'Goal', training: 'Training', disciplinary: 'Disciplinary' };
  const PAY_TYPES = { annual: 'a year', hourly: 'an hour', fixed: 'each payroll' };
  const FILING = [['single', 'Single or married filing separately'], ['married', 'Married filing jointly'], ['head', 'Head of household']];
  const REQUESTS = { tax: 'Tax withholding change', bank: 'Direct deposit change', benefits: 'Benefits change', pay: 'Pay question', letter: 'Employment letter', correction: 'Fix something in my record', question: 'Question' };
  const STATES = 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ').map((s) => [s, s]);
  const FILE_TYPES = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', heic: 'image/heic', webp: 'image/webp' };
  const IDLE_MINUTES = 30;

  // ---------- Data ----------
  const cfg = window.CARRIGON_ADMIN_CONFIG || {};
  const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const DEMO = isLocal && new URLSearchParams(location.search).has('demo');

  function supabaseApi() {
    // Kept in this tab only, so closing it signs the person out.
    const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: true, storage: sessionStorage, storageKey: 'carrigon-portal-auth' } });
    const unwrap = ({ data, error }) => { if (error) throw error; return data; };
    const files = () => sb.storage.from('hr-files');
    return {
      async session() { return (await sb.auth.getSession()).data.session; },
      onAuth(cb) { sb.auth.onAuthStateChange((event) => cb(event)); },
      async signIn(email, password) { unwrap(await sb.auth.signInWithPassword({ email, password })); },
      async signOut() { await sb.auth.signOut({ scope: 'local' }); },
      async resetPassword(email) { unwrap(await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + '/login/' })); },
      async redeem(token) { unwrap(await sb.auth.verifyOtp({ token_hash: token, type: 'recovery' })); },
      async updatePassword(password) { unwrap(await sb.auth.updateUser({ password })); },
      async call(name, args) { return unwrap(await sb.rpc(name, args)); },
      async upload(path, file, contentType) { unwrap(await files().upload(path, file, { contentType })); },
      async fileUrl(path) { return unwrap(await files().createSignedUrl(path, 60, { download: true })).signedUrl; },
    };
  }

  if (!DEMO && !(window.supabase && cfg.supabaseUrl)) {
    document.body.innerHTML = '<section class="login"><div class="login-card"><h1>Can\'t load right now</h1><p class="sub">Check your connection and refresh the page.</p></div></section>';
    return;
  }
  const api = DEMO ? window.makePortalDemoApi() : supabaseApi();
  $('#demoBanner').hidden = !DEMO;

  let d = null; // what my_portal() returned
  let busy = false;
  const view = { section: 'home', week: null, rows: [], year: null };

  // ---------- Helpers ----------
  const iso = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  const today = () => iso(new Date());
  const cash = (v) => { const n = num(v); return (n < 0 ? '−$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  const fmtDate = (v) => (v ? new Date(String(v).length === 10 ? v + 'T12:00:00' : v).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—');
  const range = (a, b) => (a === b ? fmtDate(a) : `${fmtDate(a)} – ${fmtDate(b)}`);
  const label = (list, v) => (list.find((x) => x[0] === v) || [v, v === 'holiday' ? 'Holiday' : v])[1];
  const opts = (list) => list.map((x) => [x, x]);
  const cap = (s) => s[0].toUpperCase() + s.slice(1);
  const settings = () => ({ ...P.DEFAULT_SETTINGS, ...(d.company || {}) });
  const isEmployee = () => d.employee.worker_type === 'employee';
  const hasLeft = () => d.employee.status === 'terminated';
  const chargeName = (t) => (t.contract_id ? (d.charges.find((c) => c.id === t.contract_id) || {}).title || 'Contract' : t.charge_code);
  const openCharges = () => d.charges.filter((c) => c.open).map((c) => [c.id, c.title]);

  const PILL = { approved: 'won', paid: 'won', done: 'won', denied: 'lost', overdue: 'lost', expired: 'lost' };
  const pill = (k, text) => `<span class="pill ${PILL[k] || 'pursuing'}">${esc(text || cap(k))}</span>`;
  const btn = (act, text, key, cls) => `<button type="button" class="btn btn-sm ${cls || ''}" data-act="${act}"${key ? ` data-key="${esc(key)}"` : ''}>${text}</button>`;
  // For buttons that change something: hidden once someone has left.
  const edit = (...a) => (hasLeft() ? '' : btn(...a));
  const link = (act, key, text) => `<button type="button" class="hr-link" data-act="${act}" data-key="${esc(key)}">${esc(text)}</button>`;
  const out = (url, text) => (/^https?:\/\//i.test(url || '') ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>` : '');
  const head = (title, text, actions) => `<div class="page-head"><div><h2>${esc(title)}</h2><p>${text || ''}</p></div><div class="hr-actions">${actions || ''}</div></div>`;
  const card = (title, body, actions) => `<div class="card hr-card"><div class="hr-card-head"><h3>${esc(title)}</h3><div class="hr-actions">${actions || ''}</div></div>${body}</div>`;
  const note = (t) => `<p class="hr-note">${t}</p>`;
  const empty = (t) => `<p class="empty">${t}</p>`;
  const facts = (rows) => `<dl class="hr-facts">${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${v === null || v === undefined || v === '' ? '—' : v}</dd></div>`).join('')}</dl>`;
  const kpis = (tiles) => `<div class="kpis hr-kpis">${tiles.map(([l, v, h]) => `<div class="kpi"><div class="label">${esc(l)}</div><div class="value">${esc(v)}</div><div class="hint">${esc(h || '')}</div></div>`).join('')}</div>`;
  const table = (cols, rows, none, foot) => (rows.length
    ? `<div class="table-wrap"><table><thead><tr>${cols.map(([h, n]) => `<th${n ? ' class="num"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${cols[i][1] ? ' class="num"' : ''}>${c ?? ''}</td>`).join('')}</tr>`).join('')}</tbody>${foot ? `<tfoot><tr>${foot.map((c, i) => `<th${cols[i][1] ? ' class="num"' : ''}>${c}</th>`).join('')}</tr></tfoot>` : ''}</table></div>`
    : empty(none));

  function toast(msg) {
    const t = $('#toast');
    ($$('dialog[open]').pop() || document.body).append(t);
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, 3200);
  }

  // ---------- Sections ----------
  const sections = () => [['home', 'Home'], ['pay', 'Pay'], ['time', 'Timesheet'], ...(isEmployee() ? [['leave', 'Time off'], ['benefits', 'Benefits']] : []), ['expenses', 'Expenses'], ['documents', 'Documents'], ['growth', 'Reviews & training'], ['info', 'My info'], ['help', 'Ask HR']];

  function render() {
    const list = sections();
    if (!list.some(([k]) => k === view.section)) view.section = 'home';
    $('#hrNav').innerHTML = list.map(([k, l]) => `<button type="button" data-section="${k}"${k === view.section ? ' aria-current="page"' : ''}>${esc(l)}</button>`).join('');
    $('#hrNavSelect').innerHTML = list.map(([k, l]) => `<option value="${k}"${k === view.section ? ' selected' : ''}>${esc(l)}</option>`).join('');
    $('#who').textContent = `${d.employee.first_name} ${d.employee.last_name}`;
    $('#leftBanner').hidden = !hasLeft();
    $('#hrBody').innerHTML = pages[view.section]();
  }
  const go = (section) => { view.section = section; view.rows = []; render(); window.scrollTo(0, 0); };

  const balance = (kind, on = today()) => P.leaveBalance(d.employee, kind, on, d.time_off);
  const weekHours = (start) => r2(sum(d.time.filter((t) => t.work_date >= start && t.work_date <= addDays(start, 6)), 'hours'));
  const toSign = () => (hasLeft() ? [] : d.documents.filter((x) => x.needs_ack && !x.acknowledged_at));

  function todos() {
    if (hasLeft()) return [];
    const now = today();
    const list = [];
    const add = (date, text, section) => list.push({ date, text, section, late: !!date && date < now });
    toSign().forEach((x) => add(null, `Read and acknowledge: ${x.title}`, 'documents'));
    const last = addDays(P.weekStart(now), -7);
    if (d.employee.worker_type !== 'partner' && d.employee.status === 'active' && d.employee.hire_date <= addDays(last, 6) && !weekHours(last)
      && !d.time_off.some((t) => t.status === 'approved' && t.start_date <= addDays(last, 1) && t.end_date >= addDays(last, 5))) add(null, `Enter your hours for the week of ${fmtDate(last)}`, 'time');
    d.checklist.filter((c) => !c.done_on && (!c.due_date || c.due_date <= addDays(now, 30))).forEach((c) => add(c.due_date, c.title, 'info'));
    d.documents.filter((x) => !x.company && x.expires_on && x.expires_on <= addDays(now, 60)).forEach((x) => add(x.expires_on, `${x.title} expires`, 'documents'));
    if (d.employee.clearance_expires && d.employee.clearance_expires <= addDays(now, 180)) add(d.employee.clearance_expires, `Your ${d.employee.clearance || ''} clearance expires`, 'info');
    d.reviews.filter((r) => !r.completed_on && r.due_date && r.due_date <= addDays(now, 30)).forEach((r) => add(r.due_date, r.title, 'growth'));
    if (isEmployee() && !d.employee.w4_on_file) add(null, 'Give HR your signed Form W-4. Until then, tax is withheld as single', 'pay');
    if (!d.employee.emergency_name) add(null, 'Add an emergency contact', 'info');
    if (!d.employee.address) add(null, 'Add your home address', 'info');
    return list.sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
  }

  const pages = {
    home() {
      const now = today();
      const next = d.pay.filter((i) => i.pay_date >= now && i.run_status === 'approved').pop();
      const upcoming = P.nextPeriod(d.last_run ? [d.last_run] : [], settings(), now);
      const latest = d.pay.find((i) => i !== next);
      const todo = todos();
      const away = d.time_off.filter((t) => t.status !== 'denied' && t.end_date >= now).sort((a, b) => a.start_date.localeCompare(b.start_date));
      const week = P.weekStart(now);
      const pto = isEmployee() && balance('pto');
      const sick = isEmployee() && balance('sick');
      return head(`Hi, ${d.employee.first_name}`, esc([d.employee.title, d.employee.department].filter(Boolean).join(' · ')), isEmployee() ? edit('new-leave', 'Request time off', '', 'btn-dark') : '') +
        kpis([
          hasLeft() ? ['Last day', fmtDate(d.employee.termination_date)] : next ? ['Next payday', fmtDate(next.pay_date), `${cash(next.net)} take-home`] : ['Next payday', fmtDate(upcoming.pay_date), 'expected'],
          ['Last paid', latest ? cash(latest.net) : '—', latest ? fmtDate(latest.pay_date) : 'no pay yet'],
          ...(isEmployee() ? [['PTO left', `${pto.balance} h`, pto.pending ? `${pto.pending} h waiting for approval` : 'as of today'], ['Sick left', `${sick.balance} h`, sick.pending ? `${sick.pending} h waiting for approval` : 'as of today']]
            : [['Hours this week', weekHours(week)], [`${now.slice(0, 4)} pay`, cash(sum(d.pay.filter((i) => i.pay_date.startsWith(now.slice(0, 4))), 'gross'))]]),
        ]) +
        `<div class="grid-2 hr-even"><div>${card('To do', todo.length ? `<ul class="hr-todo">${todo.map((t) => `<li>${t.date ? `<span class="${t.late ? 'due-soon' : 'sub'}">${t.late ? 'Overdue ' : ''}${fmtDate(t.date)}</span>` : '<span class="sub">Any time</span>'}${link('go', t.section, t.text)}</li>`).join('')}</ul>` : empty('You\'re all caught up.'))}</div>
        <div>${card('Announcements', d.announcements.map((a) => `<div class="notice"><b>${esc(a.title)}</b>${a.body ? `<p>${esc(a.body)}</p>` : ''}<div class="sub">${fmtDate(a.starts_on)}</div></div>`).join('') || empty('Nothing right now.'))}
        ${isEmployee() ? card('My upcoming time off', table([['Dates'], ['Type'], ['Status']], away.map((t) => [range(t.start_date, t.end_date), esc(label(LEAVE, t.kind)), pill(t.status)]), 'None planned.')) : ''}</div></div>`;
    },

    pay() {
      const e = d.employee;
      const years = [...new Set(d.pay.map((i) => i.pay_date.slice(0, 4)))];
      if (!years.includes(view.year)) view.year = years[0] || today().slice(0, 4);
      const rows = d.pay.filter((i) => i.pay_date.startsWith(view.year));
      const taxes = (i) => num(i.fit) + num(i.ss_ee) + num(i.medicare_ee) + num(i.sit);
      const less = (i) => num(i.pretax) + num(i.posttax);
      const w = P.w2Totals(rows, view.year)[0];
      const c = d.comp[0];
      return head('Pay', '', edit('ask', 'Ask about my pay', 'pay')) +
        (years.length > 1 ? `<div class="toolbar"><select id="pYear" aria-label="Year">${years.map((y) => `<option${y === view.year ? ' selected' : ''}>${y}</option>`).join('')}</select></div>` : '') +
        kpis([[`${view.year} gross`, cash(sum(rows, 'gross'))], ...(isEmployee() ? [[`${view.year} taxes`, cash(sum(rows, taxes))], [`${view.year} deductions`, cash(sum(rows, less))]] : []), [`${view.year} take-home`, cash(sum(rows, 'net'))]]) +
        card('Pay stubs', table([['Pay date'], ['For work'], ['Gross', 1], ...(isEmployee() ? [['Taxes', 1], ['Deductions', 1]] : []), ['Take-home', 1], ['Status'], ['']],
          rows.map((i) => [fmtDate(i.pay_date), i.kind === 'regular' ? range(i.period_start, i.period_end) : 'Off-cycle', cash(i.gross), ...(isEmployee() ? [cash(taxes(i)), cash(less(i))] : []), `<b>${cash(i.net)}</b>`, i.run_status === 'paid' ? pill('paid') : pill('scheduled'), btn('stub', 'View stub', i.id)]), 'Your pay stubs show here after your first payroll.')) +
        `<div class="grid-2 hr-even"><div>` +
        card('Pay rate', facts([['Now', c ? `${cash(c.rate)} ${PAY_TYPES[c.pay_type]}` : ''], ...(isEmployee() ? [['Overtime', e.flsa === 'nonexempt' ? 'Paid over 40 hours a week' : 'Exempt']] : [])]) + (d.comp.length > 1 ? table([['From'], ['Rate', 1]], d.comp.map((x) => [fmtDate(x.effective_date), `${cash(x.rate)} ${PAY_TYPES[x.pay_type]}`])) : '')) +
        card('How I\'m paid', facts([['Method', { direct_deposit: 'Direct deposit', check: 'Check', wire: 'Wire' }[e.pay_method]], ...(e.pay_method === 'check' ? [] : [['Account', esc([e.bank_name, e.bank_last4 && '••' + e.bank_last4].filter(Boolean).join(' '))]])]), edit('ask', 'Request a change', 'bank')) +
        '</div><div>' +
        (isEmployee() ? card('Tax withholding', facts([['Form W-4 on file', e.w4_on_file ? fmtDate(e.w4_on_file) : 'Not yet'], ['Filing status', esc(label(FILING, e.w4_status))], ['Two jobs box checked', e.w4_multiple_jobs ? 'Yes' : 'No'], ['Dependents credit', cash(e.w4_dependents)], ['Extra each payroll', cash(e.w4_extra)], ...(e.w4_exempt ? [['Federal', 'Exempt']] : []), ['Work state', esc(e.work_state)], ...(e.work_state === 'VA' ? [['VA-4 exemptions', num(e.state_exemptions) + num(e.state_age_blind)]] : []), ['SSN', e.tin_last4 ? '•••-••-' + esc(e.tin_last4) : '']]), edit('ask', 'Request a change', 'tax')) : '') +
        (w ? card(`${view.year} totals for taxes`, facts([['Wages, federal income tax', cash(w.box1)], ['Federal income tax withheld', cash(w.box2)], ['Social Security wages', cash(w.box3)], ['Social Security withheld', cash(w.box4)], ['Medicare wages', cash(w.box5)], ['Medicare withheld', cash(w.box6)], ...(w.D ? [['401(k) contributions', cash(w.D)]] : []), ...(w.AA ? [['Roth 401(k) contributions', cash(w.AA)]] : []), ...Object.entries(w.states).map(([s, v]) => [`${esc(s)} income tax withheld`, cash(v.tax)])]) + note('This is not your W-2. Use the official form, which HR shares under Documents.')) : '') +
        '</div></div>';
    },

    time() {
      view.week ||= P.weekStart(today());
      const now = today();
      const days = [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(view.week, i));
      const key = (t) => (t.contract_id ? 'c:' + t.contract_id : 'i:' + t.charge_code);
      const name = (k) => chargeName(k.startsWith('c:') ? { contract_id: k.slice(2) } : { charge_code: k.slice(2) });
      const mine = d.time.filter((t) => days.includes(t.work_date));
      const keys = [...new Set([...mine.map(key), ...view.rows])];
      const left = [...openCharges().map(([id, l]) => ['c:' + id, l]), ...INDIRECT.map((c) => ['i:' + c, c])].filter(([k]) => !keys.includes(k));
      const closed = (day) => hasLeft() || day > now || day < addDays(now, -60) || day < d.employee.hire_date;
      const cell = (k, day) => {
        const t = mine.find((x) => key(x) === k && x.work_date === day);
        return `<td><input class="hr-hours" type="number" min="0" max="24" step="0.25" inputmode="decimal" data-charge="${esc(k)}" data-date="${day}" data-old="${t ? num(t.hours) : 0}" value="${t ? num(t.hours) : ''}"${(t && t.locked) || closed(day) ? ' disabled' : ''} aria-label="${esc(name(k))}, ${fmtDate(day)}"/></td>`;
      };
      const st = !mine.length ? '' : mine.every((t) => t.locked) ? pill('paid', 'In payroll') : mine.some((t) => t.status === 'submitted') ? pill('submitted', 'Waiting for approval') : pill('approved');
      const weeks = {};
      d.time.forEach((t) => { const w = P.weekStart(t.work_date); (weeks[w] ||= { hours: 0, wait: 0 }).hours += num(t.hours); if (t.status === 'submitted') weeks[w].wait += num(t.hours); });
      return head('Timesheet', 'Enter your hours each day, charged to the work you did.') +
        `<div class="card hr-card"><div class="toolbar">${btn('week', '← Previous', '-7')}<b>${range(days[0], days[6])}</b>${btn('week', 'Next →', '7')}<span class="hr-grow"></span>${st}</div>
        <div class="table-wrap"><table class="hr-grid"><thead><tr><th>Charge to</th>${days.map((x) => `<th>${new Date(x + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', day: 'numeric' })}</th>`).join('')}<th class="num">Total</th></tr></thead>
        <tbody>${keys.map((k) => `<tr><td>${esc(name(k))}</td>${days.map((x) => cell(k, x)).join('')}<td class="num">${r2(sum(mine.filter((t) => key(t) === k), 'hours'))}</td></tr>`).join('') || `<tr><td colspan="9" class="empty">${hasLeft() ? 'No hours this week.' : 'Add a line to enter hours.'}</td></tr>`}</tbody>
        <tfoot><tr><th>Total</th>${days.map((x) => `<th>${r2(sum(mine.filter((t) => t.work_date === x), 'hours')) || ''}</th>`).join('')}<th class="num">${r2(sum(mine, 'hours'))}</th></tr></tfoot></table></div>
        ${hasLeft() ? '' : `<div class="toolbar hr-ts-foot"><select id="pAddCharge" aria-label="Add a line"><option value="">+ Add a line…</option>${left.map(([k, l]) => `<option value="${esc(k)}">${esc(l)}</option>`).join('')}</select><span class="hr-grow"></span>${btn('save-week', 'Submit hours', '', 'btn-primary')}</div>`}
        ${note('By submitting, you confirm these are the hours you worked. Changing approved hours sends them back for approval. If a contract is missing, ask HR to add it.')}</div>` +
        card('Recent weeks', table([['Week of'], ['Hours', 1], ['Status'], ['']], Object.entries(weeks).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 12).map(([w, x]) => [fmtDate(w), r2(x.hours), x.wait ? pill('submitted', `${r2(x.wait)} h waiting`) : pill('approved'), btn('open-week', 'Open', w)]), 'No hours yet.'));
    },

    leave() {
      const b = ['pto', 'sick'].map((k) => [k, balance(k)]);
      return head('Time off', 'Hours build up evenly through the year.', edit('new-leave', 'Request time off', '', 'btn-dark')) +
        card('Balances today', table([['Type'], ['A year', 1], ['Carried over', 1], ['Earned so far', 1], ['Approved', 1], ['Waiting', 1], ['Left', 1]], b.map(([k, x]) => [label(LEAVE, k), x.yearly, x.carry || '—', x.earned, x.used, x.pending || '—', `<b class="${x.balance < 0 ? 'neg' : ''}">${x.balance}</b>`]))) +
        card('My requests', table([['Dates'], ['Type'], ['Hours', 1], ['Status'], ['']], d.time_off.map((t) => [range(t.start_date, t.end_date) + (t.note ? `<div class="sub">${esc(t.note)}</div>` : ''), esc(label(LEAVE, t.kind)), num(t.hours), pill(t.status), !t.locked && (t.status === 'requested' || (t.status === 'approved' && t.start_date > today())) ? edit('cancel-leave', 'Cancel', t.id) : '']), 'No time off yet.'));
    },

    benefits() {
      const now = today();
      const live = d.enrollments.filter((n) => !n.end_date || n.end_date >= now);
      const past = d.enrollments.filter((n) => n.end_date && n.end_date < now);
      const amount = (a, pct) => [num(a) ? cash(a) : '', num(pct) ? num(pct) + '% of pay' : ''].filter(Boolean).join(' + ') || '—';
      const more = (p) => `${p.employee_info ? `<div class="sub pre">${esc(p.employee_info)}</div>` : ''}${out(p.info_link, 'Plan details')}`;
      const year = now.slice(0, 4);
      const put = {};
      d.pay.filter((i) => i.pay_date.startsWith(year)).forEach((i) => [['deductions', 'me'], ['employer_benefits', 'them']].forEach(([list, who]) => ((i.detail || {})[list] || []).forEach((x) => { (put[x.label] ||= { me: 0, them: 0 })[who] += num(x.amount); })));
      const others = d.plans.filter((p) => !live.some((n) => n.plan_id === p.id));
      return head('Benefits', 'What you\'re enrolled in and what it costs you each payroll.', edit('ask', 'Request a change', 'benefits', 'btn-dark')) +
        card('My plans', table([['Plan'], ['Type'], ['I pay', 1], ['Carrigon pays', 1], ['Taken out'], ['Since']], live.map((n) => [`<b>${esc(n.name)}</b><div class="sub">${esc([n.coverage, n.carrier, n.policy_number && 'Policy ' + n.policy_number].filter(Boolean).join(' · '))}</div>${more(n)}`, PLAN_KINDS[n.kind], amount(n.employee_amount, n.employee_pct), amount(n.employer_amount, n.employer_pct), TREATMENTS[n.tax_treatment], fmtDate(n.start_date) + (n.end_date ? `<div class="sub">ends ${fmtDate(n.end_date)}</div>` : '')]), 'You aren\'t enrolled in anything yet.')) +
        (Object.keys(put).length ? card(`${year} so far`, table([['Plan'], ['From my pay', 1], ['From Carrigon', 1]], Object.entries(put).map(([k, v]) => [esc(k), cash(v.me), cash(v.them)]))) : '') +
        card('Other plans we offer', table([['Plan'], ['Type'], ['Provider']], others.map((p) => [`${esc(p.name)}${more(p)}`, PLAN_KINDS[p.kind], esc(p.carrier || '—')]), 'Nothing else right now.') + note('You can usually change plans only when you\'re hired, during open enrollment, or after a life event such as marriage, a new child, or losing other coverage. Ask HR soon after it happens.')) +
        (past.length ? card('Past plans', table([['Plan'], ['From'], ['Until']], past.map((n) => [esc(n.name), fmtDate(n.start_date), fmtDate(n.end_date)]))) : '');
    },

    expenses() {
      const waiting = d.expenses.filter((x) => x.status !== 'denied' && x.run_status !== 'paid');
      return head('Expenses', 'Approved expenses are paid back, untaxed, with your next pay.', edit('new-expense', '+ Add expense', '', 'btn-dark')) +
        (waiting.length ? kpis([['Waiting to be paid back', cash(sum(waiting, 'amount'))]]) : '') +
        `<div class="card" style="padding:0">${table([['Date'], ['What'], ['Charged to'], ['Amount', 1], ['Status'], ['']], d.expenses.map((x) => [fmtDate(x.expense_date), `${esc(x.description)}<div class="sub">${esc(x.category)}</div>`, esc(x.contract_id ? chargeName(x) : 'Company'), cash(x.amount), x.run_status === 'paid' ? pill('paid', 'Paid back') : x.run_status ? pill('approved', 'In next payroll') : pill(x.status, x.status === 'submitted' ? 'Waiting for approval' : ''),
          `<div class="hr-actions">${x.receipt_path ? btn('file', 'Receipt', x.receipt_path) : out(x.receipt_link, 'Receipt')}${x.status === 'submitted' ? edit('delete-expense', 'Remove', x.id) : ''}</div>`]), 'No expenses yet.')}</div>`;
    },

    documents() {
      const now = today();
      const rows = (list) => table([['Document'], ['Dated'], ['Expires'], ['']], list.map((x) => [`${esc(x.title)}<div class="sub">${esc(x.kind)}</div>`, fmtDate(x.issued_on), x.expires_on && x.expires_on < now ? pill('expired', 'Expired ' + fmtDate(x.expires_on)) : fmtDate(x.expires_on),
        `<div class="hr-actions">${x.file_path ? btn('file', 'Download', x.file_path) : out(x.link, 'Open')}${x.needs_ack ? (x.acknowledged_at ? pill('done', 'Acknowledged ' + fmtDate(x.acknowledged_at)) : edit('ack', 'Acknowledge', x.id, 'btn-primary')) : ''}</div>`]), 'Nothing here yet.');
      return head('Documents', 'Your forms, and company policies.') + card('Mine', rows(d.documents.filter((x) => !x.company))) + card('Company', rows(d.documents.filter((x) => x.company)));
    },

    growth() {
      const now = today();
      return head('Reviews & training', 'Reviews, goals and training that HR has shared with you.') +
        (d.reviews.map((r) => card(r.title, `<p>${r.completed_on ? pill('done', 'Done ' + fmtDate(r.completed_on)) : r.due_date && r.due_date < now ? pill('overdue', 'Was due ' + fmtDate(r.due_date)) : pill('todo', r.due_date ? 'Due ' + fmtDate(r.due_date) : 'To do')}</p>` + note(esc([REVIEW_KINDS[r.kind], r.reviewer && 'with ' + r.reviewer, r.rating && `rated ${r.rating} of 5`].filter(Boolean).join(' · '))) + (r.summary ? `<p class="hr-note pre">${esc(r.summary)}</p>` : ''))).join('') || `<div class="card">${empty('Nothing shared yet.')}</div>`);
    },

    info() {
      const e = d.employee;
      const steps = d.checklist;
      return head('My info', '', edit('ask', 'Fix something else', 'correction')) + '<div class="grid-2 hr-even"><div>' +
        card('Contact', facts([['Email', esc(e.email)], ['Phone', esc(e.phone)], ['Home address', esc([e.address, e.city, [e.state, e.zip].filter(Boolean).join(' ')].filter(Boolean).join(', '))], ['Emergency contact', esc([e.emergency_name, e.emergency_phone].filter(Boolean).join(', '))]]) + note('Moving to another state, or working from one, can change your taxes. Tell HR before you do.'), edit('edit-contact', 'Edit')) +
        card('Job', facts([['Title', esc(e.title)], ['Department', esc(e.department)], ['Manager', esc(e.manager)], ['Started', fmtDate(e.hire_date)], ['Type', { employee: 'Employee', contractor: 'Contractor', partner: 'Partner' }[e.worker_type]], ['Labor category', esc(e.labor_category)], ['Clearance', esc([e.clearance, e.clearance_expires && 'until ' + fmtDate(e.clearance_expires)].filter(Boolean).join(', '))]])) +
        card('Password', note('Changing it here only affects your sign-in to Carrigon.'), btn('password', 'Change password')) + '</div><div>' +
        (steps.length ? card('My checklist', `<ul class="hr-checks">${steps.map((c) => `<li><span style="white-space:normal;font-size:inherit">${c.done_on ? '✓ ' : ''}${esc(c.title)}</span><span class="${!c.done_on && c.due_date && c.due_date < today() ? 'due-soon' : 'sub'}">${c.done_on ? 'Done' : c.due_date ? 'Due ' + fmtDate(c.due_date) : ''}</span></li>`).join('')}</ul>${note('HR ticks these off.')}`) : '') +
        card('Team', table([['Name'], ['Title']], d.team.map((t) => [esc(t.name), esc([t.title, t.department].filter(Boolean).join(' · '))]), 'Nobody yet.')) + '</div></div>';
    },

    help() {
      const detail = (q) => Object.entries(q.details || {}).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join('<br>');
      return head('Ask HR', 'Questions, changes and letters. Answers show up here.', btn('ask', '+ New request', 'question', 'btn-dark')) +
        card('My requests', d.requests.map((q) => `<div class="notice"><b>${esc(REQUESTS[q.kind])}</b> ${q.status === 'open' ? pill('open', 'Waiting for HR') : pill(q.status)}${q.message ? `<p>${esc(q.message)}</p>` : ''}${detail(q) ? `<p>${detail(q)}</p>` : ''}${q.response ? `<p><b>HR:</b> ${esc(q.response)}</p>` : ''}<div class="sub">Sent ${fmtDate(q.created_at)}${q.handled_at ? ` · answered ${fmtDate(q.handled_at)}` : ''}</div>${q.status === 'open' ? `<div class="hr-actions">${btn('cancel-request', 'Cancel request', q.id)}</div>` : ''}</div>`).join('') || empty('No requests yet.'));
    },
  };

  // ---------- Form ----------
  let form = null;
  function openForm(f) {
    form = f;
    const data = f.data || {};
    $('#hrDialogTitle').textContent = f.title;
    $('#hrFormSave').textContent = f.save || 'Send';
    $('#hrFormError').textContent = '';
    $('#hrFormBody').innerHTML = f.fields.map((x) => {
      if (x.html) return `<div class="full hr-form-note">${x.html}</div>`;
      const v = data[x.k] ?? x.value ?? '';
      const id = 'pf_' + x.k;
      const req = x.required ? ' required' : '';
      if (x.type === 'check') return `<div class="field full"><div class="checks"><label><input type="checkbox" id="${id}"${v === true ? ' checked' : ''}/> <span>${esc(x.label)}</span></label></div></div>`;
      const input = x.type === 'select' ? `<select id="${id}"${req}>${x.required && v !== '' ? '' : `<option value="">${esc(x.blank || '—')}</option>`}${x.options.map(([k, l]) => `<option value="${esc(k)}"${String(k) === String(v) ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`
        : x.type === 'textarea' ? `<textarea id="${id}" maxlength="3500"${req}>${esc(v)}</textarea>`
        : x.type === 'file' ? `<input id="${id}" type="file" accept=".pdf,.jpg,.jpeg,.png,.heic,.webp"/>`
        : `<input id="${id}" type="${x.type || 'text'}" value="${esc(v)}"${x.type === 'number' ? ` min="${x.min ?? 0}" step="${x.step || '0.01'}" inputmode="decimal"` : ' maxlength="200"'}${x.max ? ` max="${x.max}"` : ''}${x.pattern ? ` pattern="${x.pattern}" title="${esc(x.hint)}"` : ''}${req} autocomplete="${x.auto || 'off'}"/>`;
      return `<div class="field${x.full || x.type === 'textarea' || x.type === 'file' ? ' full' : ''}"><label for="${id}">${esc(x.label)}${x.required ? ' *' : ''}</label>${input}${x.hint ? `<small>${esc(x.hint)}</small>` : ''}</div>`;
    }).join('');
    $('#hrDialog').showModal();
  }
  const readForm = () => Object.fromEntries(form.fields.filter((x) => x.k).map((x) => {
    const el = $('#pf_' + x.k);
    if (x.type === 'check') return [x.k, el.checked];
    if (x.type === 'file') return [x.k, el.files[0] || null];
    const v = el.value.trim();
    return [x.k, v === '' ? null : x.type === 'number' ? Number(v) : v];
  }));

  async function load() {
    const next = await api.call('my_portal');
    if (!next) throw Object.assign(new Error('This account isn\'t approved for the employee portal. Contact HR.'), { unapproved: true });
    d = next;
    render();
  }

  // Runs a change, reloads and says so. Throws only to an open form, which shows the message.
  async function save(work, message) {
    if (busy) return false;
    busy = true;
    try {
      await work();
    } catch (err) {
      const text = signedOut(err) ? 'You\'ve been signed out. Sign in and try again.' : err.message;
      if ($('#hrDialog').open) $('#hrFormError').textContent = text; else toast(text);
      return false;
    } finally { busy = false; }
    try { await load(); toast(message); } catch (err) { fail(err); }
    return true;
  }
  const signedOut = (err) => err.code === '42501' || /JWT/i.test(err.message || '');
  const call = (name, args, message) => save(() => api.call(name, args), message);

  // ---------- Actions ----------
  const R = { required: true };
  const ASK = {
    tax: () => ({ title: 'Change tax withholding', fields: [
      { html: 'Fill in what you want changed. HR will ask you for a signed <a href="https://www.irs.gov/pub/irs-pdf/fw4.pdf" target="_blank" rel="noopener noreferrer">Form W-4</a> before anything changes. To check your numbers, use the <a href="https://www.irs.gov/W4App" target="_blank" rel="noopener noreferrer">IRS estimator</a>.' },
      { k: 'w4_status', label: 'Filing status', type: 'select', options: FILING, ...R }, { k: 'w4_dependents', label: 'Step 3 dependents total ($)', type: 'number' },
      { k: 'w4_other_income', label: 'Step 4(a) other income ($)', type: 'number' }, { k: 'w4_deductions', label: 'Step 4(b) deductions ($)', type: 'number' }, { k: 'w4_extra', label: 'Step 4(c) extra each payroll ($)', type: 'number' },
      ...(d.employee.work_state === 'VA' ? [{ k: 'state_exemptions', label: 'VA-4 personal exemptions', type: 'number', step: 1 }] : []),
      { k: 'w4_multiple_jobs', label: 'I have two jobs, or my spouse works (Step 2(c))', type: 'check' }, { k: 'message', label: 'Anything else', type: 'textarea' }], data: d.employee,
      details: (v) => ({ 'Filing status': label(FILING, v.w4_status), 'Two jobs box': v.w4_multiple_jobs ? 'Yes' : 'No', 'Dependents total': cash(v.w4_dependents), 'Other income': cash(v.w4_other_income), Deductions: cash(v.w4_deductions), 'Extra each payroll': cash(v.w4_extra), ...(d.employee.work_state === 'VA' ? { 'VA-4 exemptions': num(v.state_exemptions) } : {}) }) }),
    bank: () => ({ title: 'Change direct deposit', fields: [
      { html: '<b>Don\'t type your full account number here.</b> HR will contact you using the phone number they already have, to confirm it\'s you and get the details.' },
      { k: 'method', label: 'Pay me by', type: 'select', options: opts(['Direct deposit', 'Check']), value: 'Direct deposit', ...R }, { k: 'bank', label: 'Bank name' },
      { k: 'last4', label: 'New account, last 4 digits', pattern: '\\d{4}', hint: 'Only the last 4 digits' }, { k: 'message', label: 'Anything else', type: 'textarea' }],
      details: (v) => ({ 'Pay by': v.method, ...(v.bank ? { Bank: v.bank } : {}), ...(v.last4 ? { 'Account ending': v.last4 } : {}) }) }),
    benefits: () => ({ title: 'Change benefits', fields: [
      { k: 'plan', label: 'Plan', type: 'select', options: [...new Set([...d.plans, ...d.enrollments].map((p) => p.name))].map((n) => [n, n]), ...R }, { k: 'action', label: 'I want to', type: 'select', options: opts(['Enroll', 'Change my coverage', 'Change my contribution', 'Stop']), ...R },
      { k: 'reason', label: 'Why now', type: 'select', options: opts(['New hire', 'Open enrollment', 'Marriage or divorce', 'New child', 'Lost other coverage', 'Other life event', 'Retirement plan change']), ...R }, { k: 'event_date', label: 'Date it happened', type: 'date' },
      { k: 'coverage', label: 'Who to cover', type: 'select', options: opts(['Just me', 'Me and spouse', 'Me and children', 'Family']) }, { k: 'contribution', label: 'Contribution', hint: 'For example 6% or $200 each payroll' }, { k: 'message', label: 'Anything else', type: 'textarea', hint: 'Leave out dependents\' Social Security numbers. HR will collect those separately.' }],
      details: (v) => Object.fromEntries([['Plan', v.plan], ['Request', v.action], ['Reason', v.reason], ['Event date', v.event_date], ['Coverage', v.coverage], ['Contribution', v.contribution]].filter((x) => x[1])) }),
  };
  function ask(kind) {
    if (ASK[kind]) {
      const f = ASK[kind]();
      return openForm({ ...f, onSave: ({ message, ...v }) => call('my_send_request', { p_kind: kind, p_message: message || '', p_details: f.details(v) }, 'Sent to HR') });
    }
    openForm({ title: 'Message HR', data: { kind }, fields: [{ k: 'kind', label: 'About', type: 'select', full: true, options: ['question', 'pay', 'letter', 'correction'].map((k) => [k, REQUESTS[k]]), ...R }, { k: 'message', label: 'Message', type: 'textarea', ...R, hint: 'Don\'t include full Social Security or bank account numbers.' }],
      onSave: (v) => call('my_send_request', { p_kind: v.kind, p_message: v.message, p_details: {} }, 'Sent to HR') });
  }

  const changed = () => $$('#hrBody .hr-hours:not([disabled])').filter((el) => !el.validity.valid || num(el.value) !== num(el.dataset.old));
  const leaveGrid = () => !changed().length || confirm('Leave without submitting these hours?');

  const actions = {
    go: (k) => go(k),
    ask,
    stub: (id) => {
      const i = d.pay.find((x) => x.id === id);
      const before = d.pay.slice(d.pay.indexOf(i) + 1).filter((x) => x.pay_date.slice(0, 4) === i.pay_date.slice(0, 4));
      $('#hrStubBody').innerHTML = window.carrigonPayStub({ i, run: i, e: d.employee, s: settings(), before });
      $('#hrStub').showModal();
    },
    week: (n) => { if (!leaveGrid()) return; view.week = addDays(view.week, +n); view.rows = []; render(); },
    'open-week': (w) => { if (!leaveGrid()) return; view.week = w; view.rows = []; render(); window.scrollTo(0, 0); },
    'save-week': () => {
      const cells = changed();
      if (!cells.length) return toast('Nothing new to submit');
      if (cells.some((el) => !el.validity.valid)) return toast('Hours must be between 0 and 24, in quarter hours.');
      call('my_save_time', { p_rows: cells.map((el) => { const k = el.dataset.charge; return { work_date: el.dataset.date, hours: num(el.value), contract_id: k.startsWith('c:') ? k.slice(2) : null, charge_code: k.startsWith('i:') ? k.slice(2) : null }; }) }, 'Hours submitted');
    },
    'new-leave': () => openForm({ title: 'Request time off', fields: [{ k: 'kind', label: 'Type', type: 'select', options: LEAVE, value: 'pto', ...R }, { k: 'hours', label: 'Hours', type: 'number', step: '0.25', hint: 'Blank counts 8 for each working day.' }, { k: 'start', label: 'First day', type: 'date', ...R }, { k: 'end', label: 'Last day', type: 'date', hint: 'Blank means one day.' }, { k: 'note', label: 'Note to HR', full: true, hint: 'Don\'t include medical details.' }],
      onSave: async (v) => {
        const end = v.end || v.start;
        if (end < v.start) throw new Error('The last day is before the first day.');
        if ((new Date(end) - new Date(v.start)) / 864e5 > 730) throw new Error('Check the dates.');
        let hours = v.hours;
        if (!hours) { hours = 0; for (let x = v.start; x <= end; x = addDays(x, 1)) if (P.isBusinessDay(x)) hours += 8; }
        if (!hours) throw new Error('There are no working days in those dates. Enter the hours.');
        if (v.kind === 'pto' || v.kind === 'sick') {
          const b = balance(v.kind, v.start);
          const left = r2(b.balance - b.pending);
          if (hours > left && !confirm(`You'll have about ${left} hours available by then, and this uses ${hours}. Send it anyway?`)) return false;
        }
        return call('my_request_time_off', { p_kind: v.kind, p_start: v.start, p_end: end, p_hours: hours, p_note: v.note }, 'Request sent');
      } }),
    'cancel-leave': (id) => confirm('Cancel this time off?') && call('my_cancel_time_off', { p_id: id }, 'Cancelled'),
    'new-expense': () => openForm({ title: 'Add expense', fields: [{ k: 'date', label: 'Date', type: 'date', value: today(), max: today(), ...R }, { k: 'amount', label: 'Amount ($)', type: 'number', min: 0.01, ...R }, { k: 'category', label: 'Category', type: 'select', options: opts(EXPENSE_KINDS), ...R }, { k: 'contract', label: 'Charge to', type: 'select', options: openCharges(), blank: 'Company' }, { k: 'description', label: 'What it was for', full: true, ...R }, { k: 'receipt', label: 'Receipt', type: 'file', hint: 'PDF or photo, up to 10 MB.' }],
      onSave: (v) => save(async () => {
        let path = null;
        if (v.receipt) {
          const ext = v.receipt.name.split('.').pop().toLowerCase();
          if (!FILE_TYPES[ext]) throw new Error('Use a PDF, JPG, PNG, HEIC or WebP file.');
          if (v.receipt.size > 10485760) throw new Error('That file is over 10 MB.');
          path = `${d.employee.id}/receipts/${crypto.randomUUID()}.${ext}`;
          await api.upload(path, v.receipt, FILE_TYPES[ext]);
        }
        await api.call('my_add_expense', { p_date: v.date, p_amount: v.amount, p_category: v.category, p_description: v.description, p_contract: v.contract, p_receipt_path: path });
      }, 'Expense sent') }),
    'delete-expense': (id) => confirm('Remove this expense?') && call('my_delete_expense', { p_id: id }, 'Removed'),
    file: async (path) => { try { const a = document.createElement('a'); a.href = await api.fileUrl(path); a.click(); } catch (_) { toast('Could not open that file. Try again, or ask HR.'); } },
    ack: (id) => { const x = d.documents.find((y) => y.id === id); if (confirm(`Confirm that you have read and understood "${x.title}"?`)) call('my_acknowledge', { p_document: id }, 'Acknowledged'); },
    'edit-contact': () => openForm({ title: 'Edit contact info', save: 'Save', data: d.employee, fields: [{ k: 'phone', label: 'Phone', type: 'tel', auto: 'tel' }, { k: 'address', label: 'Home address', full: true, auto: 'street-address' }, { k: 'city', label: 'City', auto: 'address-level2' }, { k: 'state', label: 'State', type: 'select', options: STATES }, { k: 'zip', label: 'ZIP', pattern: '\\d{5}(-\\d{4})?', hint: '5 or 9 digits', auto: 'postal-code' }, { k: 'emergency_name', label: 'Emergency contact' }, { k: 'emergency_phone', label: 'Their phone', type: 'tel' }],
      onSave: (v) => call('my_update_contact', Object.fromEntries(Object.entries(v).map(([k, x]) => ['p_' + k, x])), 'Saved') }),
    'cancel-request': (id) => confirm('Cancel this request?') && call('my_cancel_request', { p_id: id }, 'Cancelled'),
    password: () => openReset('change'),
  };

  // ---------- Signing in ----------
  const show = (v) => { $('#loginView').hidden = v !== 'login'; $('#resetView').hidden = v !== 'reset'; $('#appView').hidden = v !== 'app'; };
  const msg = (el, text, kind) => { $(el).textContent = text; $(el).className = 'login-msg ' + (kind || ''); };

  function forget() {
    d = null;
    Object.assign(view, { section: 'home', week: null, rows: [], year: null });
    $$('dialog[open]').forEach((x) => x.close());
    ['#hrBody', '#hrStubBody', '#hrFormBody', '#who'].forEach((s) => { $(s).innerHTML = ''; });
  }
  async function leave(text) {
    forget();
    show('login');
    msg('#loginMsg', text || '', text ? 'error' : '');
    await api.signOut().catch(() => {});
  }
  function fail(err) {
    if (err.unapproved) return leave(err.message);
    if (signedOut(err)) return leave('You\'ve been signed out. Sign in again.');
    if (/my_portal|schema cache/i.test(err.message || '')) return leave('The employee portal isn\'t switched on yet. Contact HR.');
    if (d) return toast('Could not refresh. Check your connection.');
    return leave('Could not load your information. Try again.');
  }
  async function enter() {
    try { await load(); show('app'); } catch (err) { await fail(err); }
  }

  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#loginBtn').disabled = true;
    msg('#loginMsg', '');
    try {
      await api.signIn($('#loginEmail').value.trim(), $('#loginPassword').value);
      $('#loginPassword').value = '';
      await enter();
    } catch (err) { msg('#loginMsg', err.message || 'Sign-in failed.', 'error'); } finally { $('#loginBtn').disabled = false; }
  });
  $('#forgotBtn').addEventListener('click', async () => {
    const email = $('#loginEmail').value.trim();
    if (!email) return msg('#loginMsg', 'Enter your email above first.', 'error');
    try { await api.resetPassword(email); msg('#loginMsg', 'If that account exists, a reset link is on its way. If it doesn\'t arrive, ask HR for a new link.', 'ok'); } catch (_) { msg('#loginMsg', 'Could not send a reset email. Ask HR for a new link.', 'error'); }
  });

  // Three ways here: a link from HR (has a token), an emailed reset link, or changing it while signed in.
  let resetMode = null;
  let token = null;
  function openReset(mode) {
    resetMode = mode;
    $('#resetTitle').textContent = mode === 'change' ? 'Change password' : 'Set your password';
    $('#newPassword').value = $('#confirmPassword').value = '';
    msg('#resetMsg', '');
    show('reset');
    $('#newPassword').focus();
  }
  $('#resetCancel').addEventListener('click', () => { if (resetMode === 'change') show('app'); else { token = null; leave(); } });
  $('#resetForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if ($('#newPassword').value !== $('#confirmPassword').value) return msg('#resetMsg', 'The two passwords don\'t match.', 'error');
    $('#resetBtn').disabled = true;
    try {
      // The link is used up only now, not when it's opened, so email scanners can't spend it.
      if (token) {
        try { await api.redeem(token); token = null; } catch (_) { throw new Error('This link has expired or was already used. Ask HR for a new one.'); }
      }
      await api.updatePassword($('#newPassword').value);
      $('#newPassword').value = $('#confirmPassword').value = '';
      if (resetMode === 'change') show('app'); else await enter();
      if (d) toast('Password saved');
    } catch (err) { msg('#resetMsg', err.message, 'error'); } finally { $('#resetBtn').disabled = false; }
  });
  $('#signOutBtn').addEventListener('click', () => { if (leaveGrid()) leave(); });

  // The logo folds on scroll, as on carrigon.com.
  const onScroll = () => $('header.top').classList.toggle('scrolled', scrollY > 60);
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // Pay details shouldn't sit open on an unattended screen.
  let lastActive = Date.now();
  ['pointerdown', 'keydown', 'scroll'].forEach((x) => addEventListener(x, () => { lastActive = Date.now(); }, { passive: true, capture: true }));
  const checkIdle = () => { if (d && Date.now() - lastActive > IDLE_MINUTES * 60000) leave('Signed out after 30 minutes without activity.'); };
  setInterval(checkIdle, 30000);
  // Timers pause in background tabs, so check again as soon as the tab is opened.
  document.addEventListener('visibilitychange', checkIdle);

  // ---------- Events ----------
  $('#hrNav').addEventListener('click', (e) => { const b = e.target.closest('[data-section]'); if (b && leaveGrid()) go(b.dataset.section); });
  $('#hrNavSelect').addEventListener('change', (e) => { if (leaveGrid()) go(e.target.value); else e.target.value = view.section; });
  $('#hrBody').addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (b) actions[b.dataset.act](b.dataset.key); });
  $('#hrBody').addEventListener('change', (e) => {
    if (e.target.id === 'pYear') { view.year = e.target.value; render(); }
    if (e.target.id === 'pAddCharge' && e.target.value) {
      const typed = $$('#hrBody .hr-hours').map((x) => [x.dataset.charge, x.dataset.date, x.value]);
      view.rows.push(e.target.value);
      render();
      $$('#hrBody .hr-hours').forEach((x) => { const t = typed.find((y) => y[0] === x.dataset.charge && y[1] === x.dataset.date); if (t) x.value = t[2]; });
    }
  });
  $('#hrForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#hrFormError').textContent = '';
    $('#hrFormSave').disabled = true;
    try { if (await form.onSave(readForm())) $('#hrDialog').close(); } catch (err) { $('#hrFormError').textContent = err.message; } finally { $('#hrFormSave').disabled = false; }
  });
  $$('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
  $('#hrPrint').addEventListener('click', () => window.print());
  $('#themeBtn').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('carrigon-admin-theme', next); } catch (_) { /* private browsing */ }
  });

  // ---------- Start ----------
  (async () => {
    const setup = /[#&]setup=([\w-]+)/.exec(location.hash);
    const recovery = /type=recovery|error_code=/.test(location.hash);
    api.onAuth((event) => { if (event === 'SIGNED_OUT' && d) leave('You\'ve been signed out.'); });
    if (setup) {
      token = setup[1];
      history.replaceState(null, '', location.pathname + location.search);
      await api.signOut().catch(() => {});
      return openReset('link');
    }
    const session = await api.session();
    if (recovery) {
      history.replaceState(null, '', location.pathname);
      if (session) return openReset('recovery');
      return leave('That reset link has expired. Ask for a new one.');
    }
    if (session) await enter(); else show('login');
  })();
})();
