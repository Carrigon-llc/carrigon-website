// Payroll math for the HR & Payroll tab. No page code and no network in here.
//
// Tax figures are per calendar year of the PAY DATE. A year with no table can't
// be paid, on purpose: add it to TAX each December from the sources listed.
(function (root) {
  'use strict';

  const TAX = {
    2027: {
      // SSA Oct 14, 2026; IRS Pub. 15 (2027)
      ss: { rate: 0.062, base: 192300 },
      medicare: { rate: 0.0145, extraRate: 0.009, extraOver: 200000 },
      futa: { rate: 0.006, base: 7000, depositOver: 500 },
      supplementalRate: 0.22,
      supplementalMax: 1000000,
      deferralLimit: 25500, // IRS Notice 2026-66, under age 50
      necThreshold: 2100, // IRS Pub. 15 (2027)
      // IRS Pub. 15-T (2027), Worksheet 1A line 1g
      step2Allowance: { married: 12900, single: 8600, head: 8600 },
      // IRS Pub. 15-T (2027), annual percentage method tables: [over, base tax, rate]
      standard: {
        married: [[0, 0, 0], [20300, 0, 0.10], [45900, 2560, 0.12], [124350, 11974, 0.22], [238550, 37098, 0.24], [436950, 84714, 0.32], [549400, 120698, 0.35], [813950, 213290.5, 0.37]],
        single: [[0, 0, 0], [8000, 0, 0.10], [20800, 1280, 0.12], [60025, 5987, 0.22], [117125, 18549, 0.24], [216325, 42357, 0.32], [272550, 60349, 0.35], [669375, 199237.75, 0.37]],
        head: [[0, 0, 0], [16325, 0, 0.10], [34575, 1825, 0.12], [85975, 7993, 0.22], [125425, 16672, 0.24], [224625, 40480, 0.32], [280875, 58480, 0.35], [677675, 197360, 0.37]],
      },
      step2: {
        married: [[0, 0, 0], [16600, 0, 0.10], [29400, 1280, 0.12], [68625, 5987, 0.22], [125725, 18549, 0.24], [224925, 42357, 0.32], [281150, 60349, 0.35], [413425, 106645.25, 0.37]],
        single: [[0, 0, 0], [8300, 0, 0.10], [14700, 640, 0.12], [34313, 2993.5, 0.22], [62863, 9274.5, 0.24], [112463, 21178.5, 0.32], [140575, 30174.5, 0.35], [338988, 99618.88, 0.37]],
        head: [[0, 0, 0], [12463, 0, 0.10], [21588, 912.5, 0.12], [47288, 3996.5, 0.22], [67013, 8336, 0.24], [116613, 20240, 0.32], [144738, 29240, 0.35], [343138, 98680, 0.37]],
      },
      // Virginia Tax, "Withholding Table for Wages Paid January 1, 2027, to December 31, 2027"
      VA: { deduction: 9200, exemption: 930, ageBlind: 800, supplementalRate: 0.0575,
        table: [[0, 0, 0.02], [3000, 60, 0.03], [5000, 120, 0.05], [17000, 720, 0.0575]] },
    },
  };

  const NO_INCOME_TAX = ['AK', 'FL', 'NV', 'NH', 'SD', 'TN', 'TX', 'WA', 'WY'];
  // Daily or 7th-day overtime rules this engine doesn't do.
  const OTHER_OVERTIME = ['AK', 'CA', 'CO', 'KY', 'NV', 'OR'];
  const PERIODS = { weekly: 52, biweekly: 26, semimonthly: 24, monthly: 12 };
  const FREQUENCIES = [['weekly', 'Every week'], ['biweekly', 'Every two weeks'], ['semimonthly', 'Twice a month (1st–15th, 16th–end)'], ['monthly', 'Once a month']];

  const DEFAULT_SETTINGS = {
    company: 'Carrigon, LLC', address: '', ein: '',
    frequency: 'semimonthly', pay_lag_days: 5, two_person: false,
    federal_deposits: 'monthly', va_deposits: 'quarterly',
    // Unemployment: each state's taxable wage base and the rate on your rate notice (%).
    suta: { VA: { base: 8000, rate: 2.5 }, FL: { base: 7000, rate: 2.7 } },
  };

  // ---------- Numbers and dates ----------
  const num = (v) => (v === null || v === undefined || v === '' ? 0 : Number(v));
  const r2 = (x) => { const c = Math.round(Number((Math.abs(x) * 100).toFixed(6))) / 100; return x < 0 ? (c ? -c : 0) : c; };
  const sum = (rows, f) => r2(rows.reduce((s, x) => s + num(typeof f === 'function' ? f(x) : x[f]), 0));

  // Dates are 'YYYY-MM-DD' strings, handled in UTC so time zones can't shift them.
  const toDate = (s) => new Date(s + 'T00:00:00Z');
  const toIso = (d) => d.toISOString().slice(0, 10);
  const addDays = (s, n) => { const d = toDate(s); d.setUTCDate(d.getUTCDate() + n); return toIso(d); };
  const dow = (s) => toDate(s).getUTCDay();
  const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 86400000);
  const ymd = (y, m, d) => toIso(new Date(Date.UTC(y, m - 1, d)));
  const monthEnd = (s) => ymd(+s.slice(0, 4), +s.slice(5, 7) + 1, 0);
  const weekStart = (s) => addDays(s, -dow(s)); // workweek is Sunday to Saturday
  const quarterOf = (s) => Math.ceil(+s.slice(5, 7) / 3);

  function holidays(y) {
    const nth = (m, wd, n) => { const first = ymd(y, m, 1); return addDays(first, ((wd - dow(first) + 7) % 7) + (n - 1) * 7); };
    const lastMonday = () => { const end = ymd(y, 6, 0); return addDays(end, -((dow(end) + 6) % 7)); };
    const observed = (s) => (dow(s) === 6 ? addDays(s, -1) : dow(s) === 0 ? addDays(s, 1) : s);
    return [
      observed(ymd(y, 1, 1)), observed(ymd(y + 1, 1, 1)), nth(1, 1, 3), nth(2, 1, 3), observed(ymd(y, 4, 16)), lastMonday(),
      observed(ymd(y, 6, 19)), observed(ymd(y, 7, 4)), nth(9, 1, 1), nth(10, 1, 2), observed(ymd(y, 11, 11)), nth(11, 4, 4), observed(ymd(y, 12, 25)),
    ];
  }
  const isBusinessDay = (s) => dow(s) !== 0 && dow(s) !== 6 && !holidays(+s.slice(0, 4)).includes(s);
  const nextBusinessDay = (s) => { while (!isBusinessDay(s)) s = addDays(s, 1); return s; };
  const previousBusinessDay = (s) => { while (!isBusinessDay(s)) s = addDays(s, -1); return s; };
  const addBusinessDays = (s, n) => { while (n > 0) { s = addDays(s, 1); if (isBusinessDay(s)) n--; } return s; };

  // The pay period that starts on (or contains) a date.
  function periodFrom(start, frequency) {
    if (frequency === 'weekly') return [start, addDays(start, 6)];
    if (frequency === 'biweekly') return [start, addDays(start, 13)];
    if (frequency === 'monthly') return [start.slice(0, 8) + '01', monthEnd(start)];
    return +start.slice(8) <= 15 ? [start.slice(0, 8) + '01', start.slice(0, 8) + '15'] : [start.slice(0, 8) + '16', monthEnd(start)];
  }
  function nextPeriod(runs, settings, today) {
    const last = runs.filter((r) => r.kind === 'regular' && r.status !== 'void').map((r) => r.period_end).sort().pop();
    const weekly = settings.frequency === 'weekly' || settings.frequency === 'biweekly';
    const [start, end] = periodFrom(last ? addDays(last, 1) : weekly ? weekStart(today) : today, settings.frequency);
    return { period_start: start, period_end: end, pay_date: previousBusinessDay(addDays(end, num(settings.pay_lag_days))) };
  }

  // ---------- Withholding ----------
  const fromTable = (rows, amount) => {
    let row = rows[0];
    for (const x of rows) if (amount > x[0]) row = x;
    return row[1] + (amount - row[0]) * row[2];
  };

  // IRS Pub. 15-T Worksheet 1A, for a 2020-or-later Form W-4.
  function federalWithholding(wages, e, periods, tax) {
    if (e.w4_exempt || wages <= 0) return 0;
    const status = e.w4_status || 'single';
    const allowance = e.w4_multiple_jobs ? 0 : tax.step2Allowance[status];
    const annual = Math.max(0, wages * periods + num(e.w4_other_income) - num(e.w4_deductions) - allowance);
    const tentative = fromTable(tax[e.w4_multiple_jobs ? 'step2' : 'standard'][status], annual) / periods;
    return r2(Math.max(0, tentative - num(e.w4_dependents) / periods) + num(e.w4_extra));
  }

  function virginiaWithholding(wages, e, periods, tax) {
    const va = tax.VA;
    const taxable = wages * periods - va.deduction - num(e.state_exemptions) * va.exemption - num(e.state_age_blind) * va.ageBlind;
    return taxable <= 0 ? 0 : r2(fromTable(va.table, taxable) / periods);
  }

  // Splits off what fits under an annual cap.
  const underCap = (wages, ytd, cap) => r2(Math.max(0, Math.min(wages, cap - ytd)));

  // ---------- One person's pay ----------
  const rateOn = (comps, date) => comps.filter((c) => c.effective_date <= date).sort((a, b) => b.effective_date.localeCompare(a.effective_date))[0];
  const isPaidLeave = (t) => t.kind !== 'unpaid';

  // Overtime over 40 hours in a Sunday-to-Saturday week. Hours already paid in an
  // earlier run count first, so a week split across two periods is still right.
  function splitOvertime(all, payable) {
    const ids = new Set(payable.map((t) => t.id));
    const weeks = {};
    all.filter((t) => t.run_id || ids.has(t.id)).forEach((t) => { (weeks[weekStart(t.work_date)] ||= []).push(t); });
    const out = [];
    Object.values(weeks).forEach((entries) => {
      let worked = 0;
      entries.sort((a, b) => (ids.has(a.id) - ids.has(b.id)) || a.work_date.localeCompare(b.work_date) || String(a.id).localeCompare(String(b.id))).forEach((t) => {
        const h = num(t.hours);
        const ot = Math.max(0, Math.min(h, worked + h - 40));
        worked += h;
        if (ids.has(t.id)) out.push({ entry: t, regular: h - ot, ot });
      });
    });
    return out;
  }

  // ctx: { run, employee, comps, time, timeOff, enrollments (with .plan), expenses, items (this person's
  //        lines from approved runs paid this year), adjust, settings }. Pass everything for the person; this picks what applies.
  function computePay(ctx) {
    const { run, employee: e, settings } = ctx;
    const adjust = ctx.adjust || {};
    const comps = ctx.comps || [];
    const items = ctx.items || [];
    const regularRun = run.kind === 'regular';
    const isEmployee = e.worker_type === 'employee';
    const errors = [];
    const warnings = [];
    const earnings = [];
    const add = (label, amount, extra) => { if (r2(amount)) earnings.push({ label, amount: r2(amount), ...extra }); };
    const tax = TAX[run.pay_date.slice(0, 4)];
    const periods = PERIODS[settings.frequency];

    // --- Hours: approved, unpaid, and dated in this period or earlier (late approvals catch up).
    const allTime = ctx.time || [];
    const due = regularRun ? allTime.filter((t) => !t.run_id && t.work_date <= run.period_end) : [];
    const time = due.filter((t) => t.status === 'approved');
    const waiting = sum(due.filter((t) => t.status !== 'approved'), 'hours');
    if (waiting) warnings.push(`${waiting} hours aren't approved yet, so they aren't included.`);
    const timeOff = regularRun ? (ctx.timeOff || []).filter((t) => !t.run_id && t.status === 'approved' && t.start_date <= run.period_end) : [];

    const pay = rateOn(comps, run.period_end);
    let hoursRegular = sum(time, 'hours');
    let hoursOt = 0;
    let otPremium = 0;

    // --- Salary: paid by weekday, so a start, exit or raise mid-period is prorated.
    if (regularRun && pay) {
      let weekdays = 0;
      let salary = 0;
      let fixedDays = 0;
      for (let d = run.period_start; d <= run.period_end; d = addDays(d, 1)) {
        if (dow(d) === 0 || dow(d) === 6) continue;
        weekdays++;
        if (d < e.hire_date || (e.termination_date && d > e.termination_date)) continue;
        const c = rateOn(comps, d);
        if (c && c.pay_type === 'annual') salary += num(c.rate) / periods;
        if (c && c.pay_type === 'fixed') fixedDays++;
      }
      if (salary) add(isEmployee ? 'Salary' : 'Guaranteed payment', salary / weekdays);
      if (fixedDays && pay.pay_type === 'fixed') add(e.worker_type === 'contractor' ? 'Contract fee' : 'Fixed pay', pay.rate);
      if (salary && salary / weekdays < (pay.pay_type === 'annual' ? num(pay.rate) / periods : 0) - 0.01) warnings.push('Salary is prorated for a partial period or a rate change.');
      const unpaid = sum(timeOff.filter((t) => !isPaidLeave(t)), 'hours');
      if (unpaid && pay.pay_type === 'annual') add('Unpaid leave', -Math.min(salary / weekdays, unpaid * num(pay.rate) / 2080), { hours: unpaid });
    }

    // --- Hourly work, at the rate in effect on the day it was done.
    if (regularRun) {
      const hourly = time.filter((t) => (rateOn(comps, t.work_date) || {}).pay_type === 'hourly');
      const missingRate = time.filter((t) => !rateOn(comps, t.work_date));
      if (missingRate.length) errors.push('Some hours are dated before any pay rate was set.');
      const split = isEmployee && e.flsa === 'nonexempt' ? splitOvertime(allTime, time).filter((x) => hourly.includes(x.entry)) : hourly.map((t) => ({ entry: t, regular: num(t.hours), ot: 0 }));
      const lines = {};
      split.forEach((x) => {
        const rate = num(rateOn(comps, x.entry.work_date).rate);
        const l = (lines[rate] ||= { rate, regular: 0, ot: 0 });
        l.regular += x.regular;
        l.ot += x.ot;
      });
      Object.values(lines).forEach((l) => {
        add('Regular hours', l.regular * l.rate, { hours: r2(l.regular), rate: l.rate });
        add('Overtime (1.5×)', l.ot * l.rate * 1.5, { hours: r2(l.ot), rate: r2(l.rate * 1.5) });
        hoursOt = r2(hoursOt + l.ot);
        otPremium = r2(otPremium + l.ot * l.rate * 0.5);
      });
      hoursRegular = r2(hoursRegular - hoursOt);
      if (isEmployee) {
        timeOff.filter(isPaidLeave).forEach((t) => {
          const c = rateOn(comps, t.start_date);
          if (c && c.pay_type === 'hourly') add(t.kind === 'pto' ? 'PTO' : t.kind[0].toUpperCase() + t.kind.slice(1) + ' leave', num(t.hours) * num(c.rate), { hours: num(t.hours), rate: num(c.rate) });
        });
      }
      if (hoursOt && OTHER_OVERTIME.includes(e.work_state)) warnings.push(`${e.work_state} has its own overtime rules. Only the federal over-40-hours rule was applied.`);
    }

    add(isEmployee ? 'Other pay' : 'Other payment', num(adjust.other));
    const basePay = sum(earnings, 'amount');
    add('Bonus', num(adjust.bonus), { supplemental: true });
    add('Commission', num(adjust.commission), { supplemental: true });
    const supplementalPay = r2(num(adjust.bonus) + num(adjust.commission));
    const gross = r2(basePay + supplementalPay);
    if (['bonus', 'commission', 'other', 'deduct'].some((k) => num(adjust[k]) < 0)) errors.push('Adjustments can\'t be negative.');

    // --- Deductions and employer benefit costs.
    const deductions = [];
    const employerBenefits = [];
    if (regularRun && isEmployee && gross > 0) {
      let deferred = sum(items, (i) => sum(((i.detail || {}).deductions || []).filter((d) => d.kind === '401k' || d.kind === 'roth401k'), 'amount'));
      (ctx.enrollments || []).filter((n) => n.start_date <= run.period_end && (!n.end_date || n.end_date >= run.period_start)).forEach((n) => {
        let amount = r2(num(n.employee_amount) + gross * num(n.employee_pct) / 100);
        if (tax && (n.plan.kind === '401k' || n.plan.kind === 'roth401k')) {
          const allowed = Math.max(0, r2(tax.deferralLimit - deferred));
          if (amount > allowed) {
            warnings.push(`401(k) deferral capped at the ${tax.deferralLimit.toLocaleString('en-US')} yearly limit.`);
            amount = allowed;
          }
          deferred = r2(deferred + amount);
        }
        if (amount) deductions.push({ label: n.plan.name, kind: n.plan.kind, treatment: n.plan.tax_treatment, amount });
        const er = r2(num(n.employer_amount) + gross * num(n.employer_pct) / 100);
        if (er) employerBenefits.push({ label: n.plan.name, kind: n.plan.kind, amount: er });
      });
    }
    if (num(adjust.deduct)) deductions.push({ label: adjust.deduct_label || 'Other deduction', kind: 'other', treatment: 'posttax', amount: r2(num(adjust.deduct)) });
    const s125 = sum(deductions.filter((d) => d.treatment === 'section125'), 'amount');
    const traditional = sum(deductions.filter((d) => d.treatment === 'traditional'), 'amount');
    const posttax = sum(deductions.filter((d) => d.treatment === 'posttax'), 'amount');
    const pretax = r2(s125 + traditional);

    // --- Taxes. Contractors and partners have none withheld.
    const t = { fit_wages: 0, ss_wages: 0, medicare_wages: 0, addl_medicare_wages: 0, state_wages: 0, futa_wages: 0, suta_wages: 0, fit: 0, ss_ee: 0, medicare_ee: 0, sit: 0, ss_er: 0, medicare_er: 0, futa: 0, suta: 0 };
    if (!tax) errors.push(`No ${run.pay_date.slice(0, 4)} tax tables are loaded, so this pay date can't be used.`);
    if (tax && isEmployee && gross > 0) {
      if (e.w4_nonresident) errors.push('Nonresident alien withholding isn\'t supported. Use a payroll provider for this person.');
      if (!e.w4_on_file) warnings.push('No W-4 on file: withheld as single with no adjustments.');
      const w4 = e.w4_on_file ? e : { w4_status: 'single', w4_extra: 0 };

      const taxable = Math.max(0, r2(gross - pretax));
      const supplemental = Math.min(supplementalPay, taxable);
      const regular = r2(taxable - supplemental);
      t.fit_wages = taxable;
      t.fit = r2(federalWithholding(regular, w4, periods, tax) + (w4.w4_exempt ? 0 : supplemental * tax.supplementalRate));
      if (sum(items, 'supplemental') + supplementalPay > tax.supplementalMax) errors.push('Over $1 million in bonuses this year needs 37% withholding, which isn\'t supported here.');

      const ficaWages = Math.max(0, r2(gross - s125));
      t.medicare_wages = ficaWages;
      t.ss_wages = underCap(ficaWages, sum(items, 'ss_wages'), tax.ss.base);
      t.ss_ee = t.ss_er = r2(t.ss_wages * tax.ss.rate);
      const ytdMedicare = sum(items, 'medicare_wages');
      t.addl_medicare_wages = r2(Math.max(0, ytdMedicare + ficaWages - Math.max(tax.medicare.extraOver, ytdMedicare)));
      t.medicare_er = r2(ficaWages * tax.medicare.rate);
      t.medicare_ee = r2(t.medicare_er + t.addl_medicare_wages * tax.medicare.extraRate);

      t.futa_wages = underCap(ficaWages, sum(items, 'futa_wages'), tax.futa.base);
      t.futa = r2(t.futa_wages * tax.futa.rate);

      const s = (settings.suta || {})[e.work_state];
      if (s && num(s.base) > 0) {
        t.suta_wages = underCap(gross, sum(items.filter((i) => i.work_state === e.work_state), 'suta_wages'), num(s.base));
        t.suta = r2(t.suta_wages * num(s.rate) / 100);
      } else errors.push(`Add the ${e.work_state} unemployment rate in Settings.`);

      if (!NO_INCOME_TAX.includes(e.work_state)) {
        t.state_wages = taxable;
        if (e.state_exempt) t.sit = 0;
        else if (tax[e.work_state] && e.work_state === 'VA') {
          t.sit = r2(virginiaWithholding(regular, e, periods, tax) + supplemental * tax.VA.supplementalRate + num(e.state_extra));
        } else if (e.state_manual_pct !== null && e.state_manual_pct !== undefined && e.state_manual_pct !== '') {
          t.sit = r2(taxable * num(e.state_manual_pct) / 100 + num(e.state_extra));
          warnings.push(`${e.work_state} income tax uses the flat ${num(e.state_manual_pct)}% on this person's profile, not the state's tables.`);
        } else errors.push(`${e.work_state} income tax isn't built in. Set a withholding % on this person's profile.`);
      }
      if (regularRun && pay && pay.pay_type === 'annual' && e.flsa === 'nonexempt') errors.push('Nonexempt staff need an hourly rate so overtime can be paid.');
    }
    if (regularRun && !pay) errors.push('No pay rate set.');

    const expenses = (ctx.expenses || []).filter((x) => x.status === 'approved' && !x.run_id);
    const reimbursements = sum(expenses, 'amount');
    const net = r2(gross + reimbursements - pretax - posttax - t.fit - t.ss_ee - t.medicare_ee - t.sit);
    if (gross < 0 || net < 0) errors.push('Deductions are more than the pay.');
    if (gross < pretax) errors.push('Pre-tax deductions are more than the pay.');

    const benefitsEr = sum(employerBenefits, 'amount');
    return {
      errors, warnings,
      timeIds: time.map((x) => x.id), timeOffIds: timeOff.map((x) => x.id), expenseIds: expenses.map((x) => x.id),
      item: {
        employee_id: e.id, worker_type: e.worker_type, work_state: e.work_state,
        hours_regular: hoursRegular, hours_ot: hoursOt, gross, supplemental: supplementalPay, ot_premium: otPremium, reimbursements,
        pretax, posttax, ...t, net, benefits_er: benefitsEr,
        detail: { earnings, deductions, employer_benefits: employerBenefits, note: adjust.note || undefined },
      },
    };
  }

  const employerTaxes = (i) => r2(num(i.ss_er) + num(i.medicare_er) + num(i.futa) + num(i.suta));
  const employerCost = (i) => r2(num(i.gross) + employerTaxes(i) + num(i.benefits_er));

  // ---------- Taxes owed ----------
  const TAX_KINDS = { federal: 'Federal payroll taxes (941)', futa: 'Federal unemployment (940)', va: 'Virginia withholding' };
  const kindLabel = (k) => TAX_KINDS[k] || (k.startsWith('sit-') ? `${k.slice(4)} income tax withholding` : k.startsWith('suta-') ? `${k.slice(5)} unemployment` : k);

  function dueForSchedule(payDate, schedule) {
    if (schedule === 'semiweekly') {
      // Paid Wed–Fri: due next Wednesday. Paid Sat–Tue: due next Friday.
      const d = dow(payDate);
      const add = d >= 3 && d <= 5 ? 10 - d : (5 - d + 7) % 7;
      const due = nextBusinessDay(addDays(payDate, add));
      return { period: `week of ${addDays(payDate, add)}`, due };
    }
    return null;
  }

  // rows: approved/paid pay lines joined with their run's pay_date. Returns one line per deposit owed.
  function liabilities(rows, payments, settings) {
    const out = {};
    const put = (kind, period, due, amount) => {
      const key = kind + '|' + period;
      (out[key] ||= { kind, period, due, amount: 0 }).amount += num(amount);
    };
    const quarterEnd = (d) => monthEnd(`${d.slice(0, 4)}-${String(quarterOf(d) * 3).padStart(2, '0')}-01`);
    const quarterDue = (d) => nextBusinessDay(monthEnd(addDays(quarterEnd(d), 1)));
    const quarterName = (d) => `${d.slice(0, 4)}-Q${quarterOf(d)}`;
    rows.filter((r) => r.worker_type === 'employee').forEach((r) => {
      const d = r.pay_date;
      const semi = dueForSchedule(d, 'semiweekly');
      const month = d.slice(0, 7);
      const nextMonth = addDays(monthEnd(d), 1);
      const fed = num(r.fit) + num(r.ss_ee) + num(r.ss_er) + num(r.medicare_ee) + num(r.medicare_er);
      if (settings.federal_deposits === 'semiweekly') put('federal', semi.period, semi.due, fed);
      else put('federal', month, nextBusinessDay(nextMonth.slice(0, 8) + '15'), fed);
      if (num(r.sit)) {
        if (r.work_state === 'VA') {
          if (settings.va_deposits === 'semiweekly') put('va', semi.period, semi.due, r.sit);
          else if (settings.va_deposits === 'monthly') put('va', month, nextBusinessDay(nextMonth.slice(0, 8) + '25'), r.sit);
          else put('va', quarterName(d), quarterDue(d), r.sit);
        } else put('sit-' + r.work_state, quarterName(d), quarterDue(d), r.sit);
      }
      if (num(r.suta)) put('suta-' + r.work_state, quarterName(d), quarterDue(d), r.suta);
    });
    // FUTA carries forward until it passes $500, then the year's remainder is due with Form 940.
    [...new Set(rows.map((r) => r.pay_date.slice(0, 4)))].forEach((y) => {
      let carried = 0;
      for (let q = 1; q <= 4; q++) {
        const d = ymd(+y, q * 3, 1);
        carried = r2(carried + sum(rows.filter((r) => r.pay_date.slice(0, 4) === y && quarterOf(r.pay_date) === q), 'futa'));
        if (carried && (carried > (TAX[y] || TAX[2027]).futa.depositOver || q === 4 || !rows.some((r) => r.pay_date.slice(0, 4) === y && quarterOf(r.pay_date) > q))) {
          const small = carried <= 500;
          put('futa', small ? `${y}-year` : quarterName(d), small ? nextBusinessDay(ymd(+y + 1, 1, 31)) : quarterDue(d), carried);
          carried = 0;
        }
      }
    });
    // Payments for a period that no longer has a liability (for example a voided run) still show, as a credit.
    payments.forEach((p) => { if (!out[p.tax_kind + '|' + p.period]) out[p.tax_kind + '|' + p.period] = { kind: p.tax_kind, period: p.period, due: null, amount: 0 }; });
    return Object.values(out).map((l) => {
      const paid = sum(payments.filter((p) => p.tax_kind === l.kind && p.period === l.period), 'amount');
      return { ...l, label: kindLabel(l.kind), amount: r2(l.amount), paid, balance: r2(l.amount - paid) };
    }).sort((a, b) => String(a.due || '').localeCompare(String(b.due || '')) || a.kind.localeCompare(b.kind));
  }

  // Numbers for each line of Form 941.
  function form941(rows, year, quarter) {
    const q = rows.filter((r) => r.worker_type === 'employee' && r.pay_date.slice(0, 4) === String(year) && quarterOf(r.pay_date) === quarter);
    const tax = TAX[year] || TAX[2027];
    const twelfth = `${year}-${String(quarter * 3).padStart(2, '0')}-12`;
    const wages = sum(q, 'fit_wages');
    const fit = sum(q, 'fit');
    const ss = sum(q, 'ss_wages');
    const med = sum(q, 'medicare_wages');
    const extra = sum(q, 'addl_medicare_wages');
    const l5a = r2(ss * tax.ss.rate * 2);
    const l5c = r2(med * tax.medicare.rate * 2);
    const l5d = r2(extra * tax.medicare.extraRate);
    const l5e = r2(l5a + l5c + l5d);
    const owed = (r) => num(r.fit) + num(r.ss_ee) + num(r.ss_er) + num(r.medicare_ee) + num(r.medicare_er);
    const total = sum(q, owed);
    const months = [2, 1, 0].map((back) => { const m = `${year}-${String(quarter * 3 - back).padStart(2, '0')}`; return [m, sum(q.filter((r) => r.pay_date.startsWith(m)), owed)]; });
    return {
      lines: [
        ['1', 'Employees paid for the pay period that includes the 12th of the last month', new Set(q.filter((r) => r.period_start <= twelfth && r.period_end >= twelfth).map((r) => r.employee_id)).size, 'count'],
        ['2', 'Wages, tips and other compensation', wages], ['3', 'Federal income tax withheld', fit],
        ['5a', 'Taxable Social Security wages', ss], ['5a', 'Social Security tax (× 12.4%)', l5a],
        ['5c', 'Taxable Medicare wages', med], ['5c', 'Medicare tax (× 2.9%)', l5c],
        ['5d', 'Wages subject to Additional Medicare Tax', extra], ['5d', 'Additional Medicare Tax (× 0.9%)', l5d],
        ['5e', 'Total Social Security and Medicare taxes', l5e], ['6', 'Total taxes before adjustments', r2(fit + l5e)],
        ['7', 'Adjustment for fractions of cents', r2(total - fit - l5e)], ['12', 'Total taxes after adjustments', total],
        ...months.map(([m, v], i) => ['16', `Month ${i + 1} liability (${m})`, v]),
      ],
      total,
    };
  }

  // Yearly totals per person, laid out by W-2 box.
  function w2Totals(rows, year) {
    const out = {};
    rows.filter((r) => r.worker_type === 'employee' && r.pay_date.startsWith(String(year))).forEach((r) => {
      const w = (out[r.employee_id] ||= { employee_id: r.employee_id, name: r.employee_name, box1: 0, box2: 0, box3: 0, box4: 0, box5: 0, box6: 0, D: 0, AA: 0, W: 0, TT: 0, states: {} });
      const d = r.detail || {};
      const kind = (list, k) => sum((list || []).filter((x) => x.kind === k), 'amount');
      w.box1 += num(r.fit_wages); w.box2 += num(r.fit); w.box3 += num(r.ss_wages); w.box4 += num(r.ss_ee); w.box5 += num(r.medicare_wages); w.box6 += num(r.medicare_ee);
      w.D += kind(d.deductions, '401k'); w.AA += kind(d.deductions, 'roth401k');
      w.W += kind((d.deductions || []).filter((x) => x.treatment === 'section125'), 'hsa') + kind(d.employer_benefits, 'hsa');
      w.TT += num(r.ot_premium);
      if (num(r.state_wages)) { const s = (w.states[r.work_state] ||= { wages: 0, tax: 0 }); s.wages += num(r.state_wages); s.tax += num(r.sit); }
    });
    return Object.values(out).map((w) => {
      Object.keys(w).forEach((k) => { if (typeof w[k] === 'number') w[k] = r2(w[k]); });
      Object.values(w.states).forEach((s) => { s.wages = r2(s.wages); s.tax = r2(s.tax); });
      return w;
    });
  }

  // ---------- Leave ----------
  // Yearly hours build up evenly from Jan 1 (or the hire date).
  function leaveBalance(e, kind, asOf, timeOff) {
    const y = asOf.slice(0, 4);
    const from = e.hire_date > y + '-01-01' ? e.hire_date : y + '-01-01';
    const yearly = num(kind === 'pto' ? e.pto_hours : e.sick_hours);
    const until = e.termination_date && e.termination_date < asOf ? e.termination_date : asOf;
    const days = daysBetween(y + '-01-01', ymd(+y + 1, 1, 1));
    const earned = until < from ? 0 : yearly * (daysBetween(from, until) + 1) / days;
    const carry = kind === 'pto' ? num(e.pto_carryover) : 0;
    const mine = timeOff.filter((t) => t.employee_id === e.id && t.kind === kind && t.start_date.startsWith(y));
    const used = sum(mine.filter((t) => t.status === 'approved'), 'hours');
    return { yearly, earned: r2(earned), carry, used, pending: sum(mine.filter((t) => t.status === 'requested'), 'hours'), balance: r2(earned + carry - used) };
  }

  // Spreads each paid person's full cost over what they charged time to in that run.
  // rows: pay lines with pay_date; time: all entries. Anyone with no time is 'unallocated'.
  function laborCost(rows, time) {
    const out = {};
    const put = (key, hours, cost) => { const x = (out[key] ||= { key, hours: 0, cost: 0 }); x.hours += hours; x.cost += cost; };
    rows.forEach((r) => {
      const mine = time.filter((t) => t.run_id === r.run_id && t.employee_id === r.employee_id);
      const total = sum(mine, 'hours');
      const cost = employerCost(r);
      if (!total) { put('unallocated', 0, cost); return; }
      mine.forEach((t) => put(t.contract_id ? 'c:' + t.contract_id : 'i:' + t.charge_code, num(t.hours), cost * num(t.hours) / total));
    });
    const lines = Object.values(out).map((x) => ({ ...x, hours: r2(x.hours), cost: r2(x.cost) })).sort((a, b) => b.cost - a.cost);
    // Put any rounding cents on the largest line so the total matches the payrolls.
    if (lines.length) lines[0].cost = r2(lines[0].cost + sum(rows, employerCost) - sum(lines, 'cost'));
    return lines;
  }

  root.CarrigonPayroll = {
    TAX, NO_INCOME_TAX, PERIODS, FREQUENCIES, DEFAULT_SETTINGS,
    num, r2, sum, addDays, dow, daysBetween, monthEnd, weekStart, quarterOf, ymd, nextBusinessDay, previousBusinessDay, addBusinessDays, isBusinessDay,
    nextPeriod, periodFrom, rateOn, federalWithholding, virginiaWithholding, computePay, employerTaxes, employerCost,
    liabilities, kindLabel, form941, w2Totals, leaveBalance, laborCost,
  };
})(typeof window !== 'undefined' ? window : globalThis);
