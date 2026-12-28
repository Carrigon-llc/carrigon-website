// Made-up data for http://localhost:3000/login/?demo. Any email and password work, and nothing is saved.
(function () {
  'use strict';
  const P = window.CarrigonPayroll;
  window.makePortalDemoApi = function () {
    const now = new Date().toISOString().slice(0, 10);
    // Sample stubs may fall in a year with no tax tables. Borrow the nearest one, in this preview only.
    [now.slice(0, 4), String(now.slice(0, 4) - 1)].forEach((y) => { P.TAX[y] ||= Object.values(P.TAX)[0]; });
    const store = window.makeHrDemoStore('hr@example.com');
    const contracts = [{ id: 'd1', title: 'Sample Help Desk Support', open: true }, { id: 'd2', title: 'Sample Cloud Migration', open: true }];
    const requests = [{ id: 'q1', kind: 'letter', message: 'I need a letter confirming my job for an apartment.', details: {}, status: 'done', response: 'Done. It\'s under Documents.', handled_at: now, created_at: P.addDays(now, -6) }];
    const shared = [
      { id: 's1', kind: 'Policy', title: 'Employee handbook', issued_on: P.addDays(now, -20), link: 'https://example.com/handbook', company: true, needs_ack: true, acknowledged_at: null },
      { id: 's2', kind: 'Other', title: 'Employment letter', issued_on: P.addDays(now, -2), file_path: 'sample.pdf', company: false, needs_ack: false },
    ];
    const settings = { ...P.DEFAULT_SETTINGS, frequency: 'biweekly', address: '100 Sample Street, Arlington, VA' };
    let signedIn = !!sessionStorage.getItem('demo-portal');
    let made = null;

    async function setup() {
      const all = Object.fromEntries(await Promise.all(['hr_employees', 'hr_compensation', 'hr_time', 'hr_time_off', 'hr_expenses', 'hr_plans', 'hr_enrollments', 'hr_documents', 'hr_reviews'].map(async (t) => [t, await store.list(t)])));
      const e = all.hr_employees.find((x) => x.first_name === 'Dana');
      const mine = (t) => all[t].filter((x) => x.employee_id === e.id);
      const enrollments = mine('hr_enrollments').map((n) => ({ ...n, plan: all.hr_plans.find((p) => p.id === n.plan_id) }));
      const pay = [];
      for (let n = 6; n >= 1; n--) {
        const end = P.addDays(P.weekStart(now), -14 * n + 6);
        const run = { id: 'r' + n, kind: 'regular', status: 'paid', period_start: P.addDays(end, -13), period_end: end, pay_date: P.previousBusinessDay(P.addDays(end, 6)) };
        const res = P.computePay({ run, employee: e, comps: mine('hr_compensation'), time: [], timeOff: [], expenses: [], enrollments, items: pay.filter((i) => i.pay_date.slice(0, 4) === run.pay_date.slice(0, 4)), adjust: {}, settings });
        pay.unshift({ ...res.item, id: 'i' + n, employee_name: 'Dana Reyes', worker_type: 'employee', work_state: e.work_state, pay_date: run.pay_date, period_start: run.period_start, period_end: run.period_end, kind: 'regular', run_status: run.pay_date <= now ? 'paid' : 'approved' });
      }
      made = {
        employee: { ...e, manager: 'Pat Owner', email: 'dana@example.com', phone: '555-0100', address: '1 Sample Way', city: 'Arlington', state: 'VA', zip: '22201', emergency_name: '', emergency_phone: '' },
        company: settings, last_run: { ...pay[0], status: 'paid' }, comp: mine('hr_compensation'), pay, charges: contracts,
        time: mine('hr_time').map((t) => ({ ...t, locked: false })), time_off: mine('hr_time_off'),
        enrollments: enrollments.map((n) => ({ ...n.plan, ...n })), plans: [...all.hr_plans, { id: 'pd', name: 'Sample Dental', kind: 'dental', carrier: 'Sample Insurer', tax_treatment: 'section125', employee_info: 'Two cleanings a year at no cost.' }],
        expenses: mine('hr_expenses'), documents: [...shared, ...mine('hr_documents')], reviews: mine('hr_reviews'),
        checklist: [{ title: 'Signed offer letter', due_date: e.hire_date, done_on: e.hire_date }, { title: 'Security awareness training', due_date: P.addDays(now, 9), done_on: null }], requests,
        announcements: [{ title: 'Office closed on federal holidays', body: 'Enjoy the time off.\nMessage HR with any questions.', starts_on: P.addDays(now, -3) }],
        team: all.hr_employees.filter((x) => x.worker_type !== 'contractor').map((x) => ({ name: x.first_name + ' ' + x.last_name, title: x.title, department: x.department })),
      };
    }
    let n = 0;
    const id = () => 'new' + (++n);
    const drop = (list, a) => { made[list] = made[list].filter((x) => x.id !== a.p_id); };
    const calls = {
      my_portal: () => JSON.parse(JSON.stringify(made)),
      my_update_contact: (a) => Object.entries(a).forEach(([k, v]) => { made.employee[k.slice(2)] = v; }),
      my_save_time: (a) => a.p_rows.forEach((r) => { made.time = made.time.filter((t) => !(t.work_date === r.work_date && t.contract_id == r.contract_id && t.charge_code == r.charge_code)); if (r.hours) made.time.push({ ...r, id: id(), status: 'submitted' }); }),
      my_request_time_off: (a) => made.time_off.unshift({ id: id(), employee_id: made.employee.id, kind: a.p_kind, start_date: a.p_start, end_date: a.p_end, hours: a.p_hours, note: a.p_note, status: 'requested' }),
      my_cancel_time_off: (a) => drop('time_off', a),
      my_add_expense: (a) => made.expenses.unshift({ id: id(), expense_date: a.p_date, amount: a.p_amount, category: a.p_category, description: a.p_description, contract_id: a.p_contract, receipt_path: a.p_receipt_path, status: 'submitted' }),
      my_delete_expense: (a) => drop('expenses', a),
      my_send_request: (a) => made.requests.unshift({ id: id(), kind: a.p_kind, message: a.p_message, details: a.p_details, status: 'open', created_at: new Date().toISOString() }),
      my_cancel_request: (a) => drop('requests', a),
      my_acknowledge: (a) => { made.documents.find((x) => x.id === a.p_document).acknowledged_at = new Date().toISOString(); },
    };
    return {
      async session() { return signedIn ? {} : null; },
      onAuth() {},
      async signIn() { signedIn = true; sessionStorage.setItem('demo-portal', '1'); },
      async signOut() { signedIn = false; sessionStorage.removeItem('demo-portal'); },
      async resetPassword() {}, async redeem() { await this.signIn(); }, async updatePassword() {},
      async call(name, args) { if (!made) await setup(); return calls[name](args); },
      async upload() {},
      async fileUrl() { return 'data:text/plain,Sample%20file'; },
    };
  };
})();
