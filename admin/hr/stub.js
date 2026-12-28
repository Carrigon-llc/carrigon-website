// The pay stub, shared by the HR tab and the employee portal so both always show the same figures.
(function () {
  'use strict';
  const { num, sum } = window.CarrigonPayroll;
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cash = (v) => { const n = num(v); return (n < 0 ? '−$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
  const fmtDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

  // i: the pay line. before: this person's earlier pay lines in the same year. s: company settings.
  window.carrigonPayStub = function ({ i, run, e, s, before, preview }) {
    const ytd = (k) => cash(sum(before, k) + num(i[k]));
    const d = i.detail || {};
    const w2 = i.worker_type === 'employee';
    const line = (l, v, y) => `<tr><td>${esc(l)}</td><td class="num">${v}</td><td class="num">${y || ''}</td></tr>`;
    return `<div class="hr-stub"><div class="hr-stub-top"><div><b>${esc(s.company)}</b><br>${esc(s.address || '')}</div><div class="num"><b>${preview ? 'Preview' : w2 ? 'Pay stub' : 'Payment statement'}</b><br>Pay date ${fmtDate(run.pay_date)}<br>${run.kind === 'regular' ? `${fmtDate(run.period_start)} – ${fmtDate(run.period_end)}` : 'Off-cycle'}</div></div>
      <p><b>${esc(i.employee_name)}</b>${e.tin_last4 && w2 ? ' · SSN ending ' + esc(e.tin_last4) : ''}<br>${esc([e.address, e.city, e.state, e.zip].filter(Boolean).join(', '))}</p>
      <table><thead><tr><th>Pay</th><th class="num">This payroll</th><th class="num">Year to date</th></tr></thead><tbody>
      ${(d.earnings || []).map((x) => line(x.label + (x.hours ? ` (${x.hours} h${x.rate ? ' at ' + cash(x.rate) : ''})` : ''), cash(x.amount))).join('')}${line('Gross pay', `<b>${cash(i.gross)}</b>`, ytd('gross'))}
      ${w2 ? line('Federal income tax', cash(-i.fit), ytd('fit')) + line('Social Security', cash(-i.ss_ee), ytd('ss_ee')) + line('Medicare', cash(-i.medicare_ee), ytd('medicare_ee')) + (num(i.state_wages) ? line(i.work_state + ' income tax', cash(-i.sit), ytd('sit')) : '') : ''}
      ${(d.deductions || []).map((x) => line(x.label, cash(-x.amount))).join('')}${num(i.pretax) + num(i.posttax) ? line('Total deductions', cash(-(num(i.pretax) + num(i.posttax))), cash(sum(before, 'pretax') + sum(before, 'posttax') + num(i.pretax) + num(i.posttax))) : ''}
      ${num(i.reimbursements) ? line('Expenses paid back', cash(i.reimbursements), ytd('reimbursements')) : ''}${line('Take-home', `<b>${cash(i.net)}</b>`, ytd('net'))}</tbody></table>
      ${w2 ? `<p class="sub">Paid by ${esc(s.company)} on top of this: Social Security ${cash(i.ss_er)}, Medicare ${cash(i.medicare_er)}, unemployment ${cash(num(i.futa) + num(i.suta))}${num(i.benefits_er) ? `, benefits ${cash(i.benefits_er)}` : ''}.</p>` : '<p class="sub">No taxes are withheld from this payment. You are responsible for your own taxes on it.</p>'}${d.note ? `<p class="sub">${esc(d.note)}</p>` : ''}</div>`;
  };
})();
