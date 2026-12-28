// Sample HR data for demo mode on localhost. Everyone here is made up, and nothing is saved.
// Mirrors the rules in the HR migration closely enough to click through every workflow.
(function () {
  'use strict';
  const P = window.CarrigonPayroll;
  window.makeHrDemoStore = function (me) {
    const now = new Date().toISOString().slice(0, 10);
    let n = 0;
    const id = () => 'hr' + (++n);
    const stamp = () => new Date().toISOString();
    const db = {};
    const add = (t, row) => { const r = { id: id(), created_at: stamp(), created_by: me, ...row }; (db[t] ||= []).push(r); return r; };
    ['hr_settings', 'hr_employees', 'hr_compensation', 'hr_jobs', 'hr_applicants', 'hr_checklist', 'hr_time', 'hr_time_off', 'hr_plans', 'hr_enrollments', 'hr_expenses', 'hr_pay_runs', 'hr_pay_items', 'hr_tax_payments', 'hr_documents', 'hr_reviews', 'hr_audit', 'hr_portal_access', 'hr_requests', 'hr_announcements', 'hr_acknowledgments'].forEach((t) => { db[t] = []; });
    const BASE = { status: 'active', flsa: 'exempt', w4_status: 'single', w4_multiple_jobs: false, w4_dependents: 0, w4_other_income: 0, w4_deductions: 0, w4_extra: 0, w4_exempt: false, w4_nonresident: false, state_exemptions: 0, state_age_blind: 0, state_extra: 0, state_exempt: false, state_manual_pct: null, pay_method: 'direct_deposit', pto_hours: 0, sick_hours: 0, pto_carryover: 0 };
    const hire = (row, pay_type, rate) => { const e = add('hr_employees', { ...BASE, ...row }); add('hr_compensation', { employee_id: e.id, effective_date: row.hire_date, pay_type, rate, reason: 'Starting pay' }); return e; };

    const start = P.addDays(now, -200);
    hire({ worker_type: 'partner', first_name: 'Pat', last_name: 'Owner', title: 'Managing Member', work_state: 'FL', hire_date: start }, 'fixed', 2000);
    const dana = hire({ worker_type: 'employee', first_name: 'Dana', last_name: 'Reyes', title: 'Cybersecurity Analyst', department: 'Delivery', labor_category: 'Security Analyst II', work_state: 'VA', hire_date: start, w4_on_file: start, w4_status: 'married', state_exemptions: 2, pto_hours: 120, sick_hours: 40, tin_last4: '0000', bank_name: 'Sample Bank', bank_last4: '1111', clearance: 'Secret', clearance_expires: P.addDays(now, 150) }, 'annual', 104000);
    const sam = hire({ worker_type: 'employee', first_name: 'Sam', last_name: 'Lee', title: 'Help Desk Technician', department: 'Delivery', work_state: 'FL', hire_date: start, w4_on_file: start, flsa: 'nonexempt', pto_hours: 80, sick_hours: 40 }, 'hourly', 30);
    const kim = hire({ worker_type: 'contractor', first_name: 'Kim', last_name: 'Novak', title: 'Proposal Writer', work_state: 'MD', hire_date: start }, 'hourly', 85);

    const week = P.addDays(P.weekStart(now), -7);
    const time = (e, day, hours, charge, status) => add('hr_time', { employee_id: e.id, work_date: P.addDays(week, day), hours, contract_id: charge.length === 2 ? charge : null, charge_code: charge.length === 2 ? null : charge, status, approved_by: status === 'approved' ? me : null, run_id: null });
    for (let d = 1; d <= 5; d++) { time(sam, d, 9, 'd1', 'approved'); time(dana, d, 6, 'd1', 'approved'); time(dana, d, 2, 'Overhead', 'approved'); }
    time(kim, 2, 6, 'Bids & proposals', 'approved');
    time(kim, 8, 4, 'Bids & proposals', 'submitted');
    const health = add('hr_plans', { name: 'Sample Health PPO', kind: 'health', tax_treatment: 'section125', carrier: 'Sample Insurer', active: true, renewal_date: P.addDays(now, 40) });
    const k401 = add('hr_plans', { name: '401(k)', kind: '401k', tax_treatment: 'traditional', active: true });
    add('hr_enrollments', { employee_id: dana.id, plan_id: health.id, start_date: start, coverage: 'Employee only', employee_amount: 100, employee_pct: 0, employer_amount: 250, employer_pct: 0 });
    add('hr_enrollments', { employee_id: dana.id, plan_id: k401.id, start_date: start, employee_amount: 0, employee_pct: 5, employer_amount: 0, employer_pct: 3 });
    add('hr_expenses', { employee_id: sam.id, expense_date: P.addDays(now, -5), amount: 64.5, category: 'Travel', description: 'Parking at client site', contract_id: 'd1', status: 'approved', run_id: null });
    add('hr_expenses', { employee_id: dana.id, expense_date: P.addDays(now, -3), amount: 220, category: 'Training', description: 'Certification exam', status: 'submitted', run_id: null });
    add('hr_time_off', { employee_id: dana.id, kind: 'pto', start_date: P.addDays(now, 12), end_date: P.addDays(now, 14), hours: 24, status: 'requested', run_id: null });
    const job = add('hr_jobs', { title: 'Cloud Engineer', department: 'Delivery', location: 'Remote', status: 'open', openings: 1, pay_min: 120000, pay_max: 145000, target_date: P.addDays(now, 45), contract_id: 'd2' });
    add('hr_applicants', { job_id: job.id, first_name: 'Alex', last_name: 'Kim', email: 'alex@example.com', source: 'Referral', stage: 'offer', rating: 4, expected_pay: 132000 });
    add('hr_applicants', { job_id: job.id, first_name: 'Jordan', last_name: 'Shah', email: 'jordan@example.com', source: 'LinkedIn', stage: 'interview', rating: 3 });
    add('hr_checklist', { employee_id: sam.id, kind: 'onboarding', title: 'Security awareness training', due_date: P.addDays(now, -2), done_on: null });
    add('hr_documents', { employee_id: dana.id, kind: 'Certification', title: 'Security+', expires_on: P.addDays(now, 30) });
    add('hr_reviews', { employee_id: dana.id, kind: 'annual', title: 'Annual review', due_date: P.addDays(now, 10) });

    add('hr_portal_access', { employee_id: dana.id, email: 'dana@example.com', contract_ids: ['d1'] });
    add('hr_requests', { employee_id: dana.id, kind: 'letter', message: 'I need a letter confirming my job for an apartment.', details: {}, status: 'open' });
    add('hr_announcements', { title: 'Office closed on federal holidays', body: 'Enjoy the time off.', starts_on: P.addDays(now, -3), ends_on: null });

    const wait = () => new Promise((r) => setTimeout(r, 20));
    const fail = (m) => { throw new Error(m); };
    const GUARDED = ['hr_time', 'hr_time_off', 'hr_expenses'];
    const log = (t, action, before, after) => db.hr_audit.unshift({ at: stamp(), who: me, table_name: t, action, before, after });
    return {
      async list(t) { await wait(); return JSON.parse(JSON.stringify(db[t])); },
      async upload() { await wait(); },
      async fileUrl() { return 'data:text/plain,Sample%20file'; },
      async portalLink() { await wait(); return 'demo'; },
      async recentAudit() { return db.hr_audit.slice(0, 1000); },
      async save(t, row) {
        await wait();
        const cur = db[t].find((x) => x.id === row.id);
        if (cur && GUARDED.includes(t) && cur.run_id) fail('This entry was used in a payroll and is locked. Void that payroll first.');
        if (cur && t === 'hr_pay_runs' && cur.status !== 'draft') fail('Only drafts can be changed.');
        if (t === 'hr_compensation' && !cur && db[t].some((x) => x.employee_id === row.employee_id && x.effective_date === row.effective_date)) fail('There is already a pay rate starting that day.');
        const before = cur && { ...cur };
        let r = cur;
        if (cur) Object.assign(cur, row);
        else r = add(t, { ...(t === 'hr_employees' ? BASE : {}), ...(GUARDED.includes(t) ? { status: t === 'hr_time_off' ? 'requested' : 'submitted', run_id: null } : {}), ...row });
        log(t, cur ? 'update' : 'insert', before, { ...r });
        return { ...r };
      },
      async remove(t, rid) {
        await wait();
        const cur = db[t].find((x) => x.id === rid);
        if (cur && GUARDED.includes(t) && cur.run_id) fail('This entry was used in a payroll and is locked. Void that payroll first.');
        db[t] = db[t].filter((x) => x.id !== rid);
        log(t, 'delete', cur, null);
      },
      async rpc(name, a) {
        await wait();
        if (name === 'is_hr') return true;
        const run = db.hr_pay_runs.find((r) => r.id === a.p_run);
        if (name === 'hr_approve_run') {
          if (run.status !== 'draft') fail('This payroll is already ' + run.status + '.');
          a.p_items.forEach((i) => { const e = db.hr_employees.find((x) => x.id === i.employee_id); add('hr_pay_items', { ...JSON.parse(JSON.stringify(i)), run_id: run.id, employee_name: e.first_name + ' ' + e.last_name }); });
          [['hr_time', a.p_time], ['hr_time_off', a.p_time_off], ['hr_expenses', a.p_expenses]].forEach(([t, ids]) => db[t].forEach((x) => { if (ids.includes(x.id)) x.run_id = run.id; }));
          Object.assign(run, { status: 'approved', approved_by: me, approved_at: stamp() });
        }
        if (name === 'hr_mark_paid') Object.assign(run, { status: 'paid', paid_on: a.p_paid_on, paid_reference: a.p_reference });
        if (name === 'hr_void_run') {
          GUARDED.forEach((t) => db[t].forEach((x) => { if (x.run_id === run.id) x.run_id = null; }));
          Object.assign(run, { status: 'void', void_reason: a.p_reason });
        }
        return null;
      },
    };
  };
})();
