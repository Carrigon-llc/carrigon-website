-- HR & Payroll: people, hiring, time, leave, benefits, expenses, payroll and taxes.
--
-- Being a portal admin is NOT enough to see this data. The email must also be in
-- public.hr_access. After running this file, let each person in with:
--   insert into public.hr_access (email) values ('name@carrigon.com');
--
-- Full Social Security numbers and bank account numbers are deliberately not
-- stored anywhere here, only the last 4 digits.

create table if not exists public.hr_access (
  email text primary key check (email = lower(email)),
  created_at timestamptz not null default now()
);

create or replace function public.is_hr()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_admin() and exists (
    select 1 from public.hr_access
    where email = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

-- ---------- Tables ----------

create table if not exists public.hr_settings (
  id integer primary key default 1 check (id = 1),
  data jsonb not null default '{}'::jsonb
);

create table if not exists public.hr_employees (
  id uuid primary key default gen_random_uuid(),
  worker_type text not null default 'employee' check (worker_type in ('employee', 'contractor', 'partner')),
  status text not null default 'onboarding' check (status in ('onboarding', 'active', 'leave', 'terminated')),
  first_name text not null check (length(trim(first_name)) > 0),
  last_name text not null check (length(trim(last_name)) > 0),
  email text,
  phone text,
  address text,
  city text,
  state text,
  zip text,
  emergency_name text,
  emergency_phone text,
  title text,
  department text,
  manager_id uuid references public.hr_employees (id) on delete set null,
  labor_category text,
  work_state text not null check (work_state ~ '^[A-Z]{2}$'),
  hire_date date not null,
  termination_date date,
  termination_reason text,
  flsa text not null default 'exempt' check (flsa in ('exempt', 'nonexempt')),
  clearance text,
  clearance_expires date,
  w4_on_file date,
  w4_status text not null default 'single' check (w4_status in ('single', 'married', 'head')),
  w4_multiple_jobs boolean not null default false,
  w4_dependents numeric(12, 2) not null default 0 check (w4_dependents >= 0),
  w4_other_income numeric(12, 2) not null default 0 check (w4_other_income >= 0),
  w4_deductions numeric(12, 2) not null default 0 check (w4_deductions >= 0),
  w4_extra numeric(12, 2) not null default 0 check (w4_extra >= 0),
  w4_exempt boolean not null default false,
  w4_nonresident boolean not null default false,
  state_exemptions integer not null default 0 check (state_exemptions >= 0),
  state_age_blind integer not null default 0 check (state_age_blind >= 0),
  state_extra numeric(12, 2) not null default 0 check (state_extra >= 0),
  state_exempt boolean not null default false,
  state_manual_pct numeric(6, 3) check (state_manual_pct >= 0 and state_manual_pct < 20),
  tin_last4 text check (tin_last4 ~ '^\d{4}$'),
  pay_method text not null default 'direct_deposit' check (pay_method in ('direct_deposit', 'check', 'wire')),
  bank_name text,
  bank_last4 text check (bank_last4 ~ '^\d{4}$'),
  pto_hours numeric(6, 2) not null default 0 check (pto_hours >= 0),
  sick_hours numeric(6, 2) not null default 0 check (sick_hours >= 0),
  pto_carryover numeric(6, 2) not null default 0,
  notes text,
  created_at timestamptz not null default now(),
  check (termination_date is null or termination_date >= hire_date)
);

-- Pay history. The rate for any day is the latest row on or before that day.
create table if not exists public.hr_compensation (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_employees (id) on delete restrict,
  effective_date date not null,
  pay_type text not null check (pay_type in ('annual', 'hourly', 'fixed')),
  rate numeric(12, 2) not null check (rate >= 0),
  reason text,
  created_at timestamptz not null default now(),
  unique (employee_id, effective_date)
);

create table if not exists public.hr_jobs (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  department text,
  location text,
  contract_id uuid references public.contracts (id) on delete set null,
  status text not null default 'open' check (status in ('draft', 'open', 'on_hold', 'filled', 'closed')),
  openings integer not null default 1 check (openings > 0),
  pay_min numeric(12, 2),
  pay_max numeric(12, 2),
  target_date date,
  description text,
  created_at timestamptz not null default now()
);

create table if not exists public.hr_applicants (
  id uuid primary key default gen_random_uuid(),
  job_id uuid references public.hr_jobs (id) on delete restrict,
  first_name text not null,
  last_name text not null,
  email text,
  phone text,
  source text,
  resume_link text,
  stage text not null default 'applied'
    check (stage in ('applied', 'screen', 'interview', 'offer', 'hired', 'rejected', 'withdrawn')),
  rating integer check (rating between 1 and 5),
  expected_pay numeric(12, 2),
  next_step_date date,
  notes text,
  employee_id uuid references public.hr_employees (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.hr_checklist (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_employees (id) on delete cascade,
  kind text not null default 'onboarding' check (kind in ('onboarding', 'offboarding')),
  title text not null,
  due_date date,
  done_on date,
  created_at timestamptz not null default now()
);

create table if not exists public.hr_pay_runs (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'regular' check (kind in ('regular', 'offcycle')),
  period_start date not null,
  period_end date not null,
  pay_date date not null,
  status text not null default 'draft' check (status in ('draft', 'approved', 'paid', 'void')),
  inputs jsonb not null default '{}'::jsonb,
  notes text,
  created_by text,
  created_at timestamptz not null default now(),
  approved_by text,
  approved_at timestamptz,
  paid_on date,
  paid_reference text,
  void_reason text,
  check (period_end >= period_start)
);

-- One line per person per run. Written only by hr_approve_run, never edited.
create table if not exists public.hr_pay_items (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.hr_pay_runs (id) on delete restrict,
  employee_id uuid not null references public.hr_employees (id) on delete restrict,
  worker_type text not null,
  employee_name text not null,
  work_state text not null,
  hours_regular numeric(10, 2) not null default 0,
  hours_ot numeric(10, 2) not null default 0,
  gross numeric(14, 2) not null default 0,
  supplemental numeric(14, 2) not null default 0,
  ot_premium numeric(14, 2) not null default 0,
  reimbursements numeric(14, 2) not null default 0,
  pretax numeric(14, 2) not null default 0,
  posttax numeric(14, 2) not null default 0,
  fit_wages numeric(14, 2) not null default 0,
  ss_wages numeric(14, 2) not null default 0,
  medicare_wages numeric(14, 2) not null default 0,
  addl_medicare_wages numeric(14, 2) not null default 0,
  state_wages numeric(14, 2) not null default 0,
  futa_wages numeric(14, 2) not null default 0,
  suta_wages numeric(14, 2) not null default 0,
  fit numeric(14, 2) not null default 0,
  ss_ee numeric(14, 2) not null default 0,
  medicare_ee numeric(14, 2) not null default 0,
  sit numeric(14, 2) not null default 0,
  net numeric(14, 2) not null default 0,
  ss_er numeric(14, 2) not null default 0,
  medicare_er numeric(14, 2) not null default 0,
  futa numeric(14, 2) not null default 0,
  suta numeric(14, 2) not null default 0,
  benefits_er numeric(14, 2) not null default 0,
  detail jsonb not null default '{}'::jsonb,
  unique (run_id, employee_id)
);

create table if not exists public.hr_time (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_employees (id) on delete restrict,
  work_date date not null,
  hours numeric(5, 2) not null check (hours > 0 and hours <= 24),
  -- Exactly one of these: a contract (direct labor) or an indirect code.
  contract_id uuid references public.contracts (id) on delete restrict,
  charge_code text,
  note text,
  status text not null default 'submitted' check (status in ('submitted', 'approved')),
  approved_by text,
  approved_at timestamptz,
  run_id uuid references public.hr_pay_runs (id) on delete restrict,
  created_by text,
  created_at timestamptz not null default now(),
  check ((contract_id is null) <> (charge_code is null))
);
create unique index if not exists hr_time_one_per_day
  on public.hr_time (employee_id, work_date, coalesce(contract_id::text, charge_code));

create table if not exists public.hr_time_off (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_employees (id) on delete restrict,
  kind text not null check (kind in ('pto', 'sick', 'holiday', 'jury', 'bereavement', 'military', 'parental', 'unpaid')),
  start_date date not null,
  end_date date not null,
  hours numeric(6, 2) not null check (hours > 0),
  status text not null default 'requested' check (status in ('requested', 'approved', 'denied')),
  note text,
  approved_by text,
  approved_at timestamptz,
  run_id uuid references public.hr_pay_runs (id) on delete restrict,
  created_by text,
  created_at timestamptz not null default now(),
  check (end_date >= start_date)
);

create table if not exists public.hr_plans (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null check (kind in ('health', 'dental', 'vision', 'hsa', 'fsa', '401k', 'roth401k', 'life', 'disability', 'garnishment', 'other')),
  -- section125: before all taxes. traditional: before income tax only. posttax: after tax.
  tax_treatment text not null check (tax_treatment in ('section125', 'traditional', 'posttax')),
  carrier text,
  policy_number text,
  renewal_date date,
  active boolean not null default true,
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists public.hr_enrollments (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_employees (id) on delete restrict,
  plan_id uuid not null references public.hr_plans (id) on delete restrict,
  start_date date not null,
  end_date date,
  coverage text,
  employee_amount numeric(12, 2) not null default 0 check (employee_amount >= 0),
  employee_pct numeric(6, 3) not null default 0 check (employee_pct between 0 and 100),
  employer_amount numeric(12, 2) not null default 0 check (employer_amount >= 0),
  employer_pct numeric(6, 3) not null default 0 check (employer_pct between 0 and 100),
  created_at timestamptz not null default now(),
  check (end_date is null or end_date >= start_date)
);

create table if not exists public.hr_expenses (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_employees (id) on delete restrict,
  expense_date date not null,
  amount numeric(12, 2) not null check (amount > 0),
  category text not null,
  description text not null,
  contract_id uuid references public.contracts (id) on delete restrict,
  receipt_link text,
  status text not null default 'submitted' check (status in ('submitted', 'approved', 'denied')),
  approved_by text,
  approved_at timestamptz,
  run_id uuid references public.hr_pay_runs (id) on delete restrict,
  created_by text,
  created_at timestamptz not null default now()
);

create table if not exists public.hr_tax_payments (
  id uuid primary key default gen_random_uuid(),
  tax_kind text not null,
  period text not null,
  amount numeric(14, 2) not null check (amount > 0),
  paid_on date not null,
  confirmation text,
  created_by text,
  created_at timestamptz not null default now()
);

create table if not exists public.hr_documents (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid references public.hr_employees (id) on delete restrict,
  kind text not null,
  title text not null,
  issued_on date,
  expires_on date,
  location text,
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists public.hr_reviews (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_employees (id) on delete restrict,
  kind text not null default 'annual' check (kind in ('annual', 'mid_year', '90_day', 'goal', 'training', 'disciplinary')),
  title text not null,
  due_date date,
  completed_on date,
  rating integer check (rating between 1 and 5),
  reviewer text,
  summary text,
  created_at timestamptz not null default now()
);

-- Every add, change and delete on the tables above. Nobody can edit it from the portal.
create table if not exists public.hr_audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  who text,
  table_name text not null,
  row_id text,
  action text not null,
  before jsonb,
  after jsonb
);

-- ---------- Triggers ----------

-- True only inside the payroll functions below, which may touch locked rows.
create or replace function public.hr_in_payroll()
returns boolean language sql stable as $$
  select coalesce(current_setting('hr.in_payroll', true), '') = 'on';
$$;

-- Stamps who entered/approved a row, and locks rows already used in a payroll.
create or replace function public.hr_guard_entry()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  who text := lower(auth.jwt() ->> 'email');
  skip text[] := array['status', 'approved_by', 'approved_at', 'run_id', 'note'];
begin
  if public.hr_in_payroll() then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' then
    if old.run_id is not null then
      raise exception 'This entry was used in a payroll and is locked. Void that payroll first.';
    end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    new.created_by := coalesce(who, new.created_by);
    new.created_at := now();
    new.run_id := null;
    if new.status = 'approved' then
      new.approved_by := who;
      new.approved_at := now();
    else
      new.approved_by := null;
      new.approved_at := null;
    end if;
    return new;
  end if;
  if old.run_id is not null then
    raise exception 'This entry was used in a payroll and is locked. Void that payroll first.';
  end if;
  new.run_id := null;
  new.created_by := old.created_by;
  new.created_at := old.created_at;
  -- Changing the substance of an approved entry sends it back for approval.
  if old.status = 'approved' and new.status = 'approved'
     and (to_jsonb(new) - skip) is distinct from (to_jsonb(old) - skip) then
    new.status := case when tg_table_name = 'hr_time_off' then 'requested' else 'submitted' end;
  end if;
  if new.status = 'approved' and old.status <> 'approved' then
    new.approved_by := who;
    new.approved_at := now();
  elsif new.status = 'approved' then
    new.approved_by := old.approved_by;
    new.approved_at := old.approved_at;
  else
    new.approved_by := null;
    new.approved_at := null;
  end if;
  return new;
end;
$$;

create or replace function public.hr_stamp_created()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(lower(auth.jwt() ->> 'email'), new.created_by);
    new.created_at := now();
  else
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  return new;
end;
$$;

create or replace function public.hr_write_audit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  b jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  a jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
begin
  if tg_op = 'UPDATE' and a = b then return null; end if;
  insert into public.hr_audit (who, table_name, row_id, action, before, after)
  values (lower(auth.jwt() ->> 'email'), tg_table_name,
          coalesce(a ->> 'id', b ->> 'id', a ->> 'email', b ->> 'email'), lower(tg_op), b, a);
  return null;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array['hr_time', 'hr_time_off', 'hr_expenses'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_guard', t);
    execute format('create trigger %I before insert or update or delete on public.%I for each row execute function public.hr_guard_entry()', t || '_guard', t);
  end loop;
  foreach t in array array['hr_pay_runs', 'hr_tax_payments'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_stamp', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.hr_stamp_created()', t || '_stamp', t);
  end loop;
  foreach t in array array['hr_access', 'hr_settings', 'hr_employees', 'hr_compensation', 'hr_jobs', 'hr_applicants',
    'hr_checklist', 'hr_pay_runs', 'hr_pay_items', 'hr_time', 'hr_time_off', 'hr_plans', 'hr_enrollments',
    'hr_expenses', 'hr_tax_payments', 'hr_documents', 'hr_reviews'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_audit', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.hr_write_audit()', t || '_audit', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
  -- Ordinary tables: HR people can do everything.
  foreach t in array array['hr_settings', 'hr_employees', 'hr_compensation', 'hr_jobs', 'hr_applicants', 'hr_checklist',
    'hr_time', 'hr_time_off', 'hr_plans', 'hr_enrollments', 'hr_expenses', 'hr_tax_payments', 'hr_documents', 'hr_reviews'] loop
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists "hr manages" on public.%I', t);
    execute format('create policy "hr manages" on public.%I for all to authenticated using (public.is_hr()) with check (public.is_hr())', t);
  end loop;
end;
$$;

alter table public.hr_audit enable row level security;
revoke all on public.hr_audit from anon, authenticated;
grant select on public.hr_audit to authenticated;
drop policy if exists "hr reads audit" on public.hr_audit;
create policy "hr reads audit" on public.hr_audit for select to authenticated using (public.is_hr());

-- Access list: read it from the portal, change it only in the SQL Editor.
grant select on public.hr_access to authenticated;
drop policy if exists "hr reads access" on public.hr_access;
create policy "hr reads access" on public.hr_access for select to authenticated using (public.is_hr());

-- Finished pay lines are read-only.
grant select on public.hr_pay_items to authenticated;
drop policy if exists "hr reads pay items" on public.hr_pay_items;
create policy "hr reads pay items" on public.hr_pay_items for select to authenticated using (public.is_hr());

-- Runs can be edited only while they are drafts. Approve, pay and void go through the functions below.
grant select, insert, update, delete on public.hr_pay_runs to authenticated;
drop policy if exists "hr reads runs" on public.hr_pay_runs;
create policy "hr reads runs" on public.hr_pay_runs for select to authenticated using (public.is_hr());
drop policy if exists "hr adds draft runs" on public.hr_pay_runs;
create policy "hr adds draft runs" on public.hr_pay_runs for insert to authenticated
  with check (public.is_hr() and status = 'draft');
drop policy if exists "hr edits draft runs" on public.hr_pay_runs;
create policy "hr edits draft runs" on public.hr_pay_runs for update to authenticated
  using (public.is_hr() and status = 'draft') with check (public.is_hr() and status = 'draft');
drop policy if exists "hr deletes draft runs" on public.hr_pay_runs;
create policy "hr deletes draft runs" on public.hr_pay_runs for delete to authenticated
  using (public.is_hr() and status = 'draft');

-- ---------- Payroll functions ----------

-- Approves a draft: checks the arithmetic, saves the pay lines and locks the
-- time, leave and expenses they were built from. All of it happens or none does.
-- p_posted is how many approved/paid runs the browser knew about; if someone
-- else approved one since, year-to-date totals would be wrong, so we stop.
create or replace function public.hr_approve_run(
  p_run uuid,
  p_items jsonb,
  p_time uuid[],
  p_time_off uuid[],
  p_expenses uuid[],
  p_posted integer
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  who text := lower(auth.jwt() ->> 'email');
  r public.hr_pay_runs;
  bad text;
  n integer;
begin
  if not public.is_hr() then
    raise exception 'not authorized' using errcode = '42501';
  end if;
  -- One approval at a time, so two runs can't both read the same year-to-date.
  perform pg_advisory_xact_lock(hashtext('hr_payroll'));

  select * into r from public.hr_pay_runs where id = p_run for update;
  if not found then raise exception 'Payroll not found.'; end if;
  if r.status <> 'draft' then raise exception 'This payroll is already %.', r.status; end if;
  if (select (data ->> 'two_person')::boolean from public.hr_settings where id = 1) and r.created_by = who then
    raise exception 'A second person must approve this payroll (see Settings).';
  end if;
  select count(*) into n from public.hr_pay_runs where status in ('approved', 'paid');
  if n <> p_posted then
    raise exception 'Another payroll changed since you opened this page. Refresh and review again.';
  end if;
  if exists (
    select 1 from public.hr_pay_runs
    where status in ('approved', 'paid') and pay_date > r.pay_date
      and extract(year from pay_date) = extract(year from r.pay_date)
  ) then
    raise exception 'A payroll with a later pay date is already approved. Use a later pay date or void that one first.';
  end if;
  if coalesce(jsonb_array_length(p_items), 0) = 0 then
    raise exception 'There is nobody to pay in this payroll.';
  end if;

  insert into public.hr_pay_items (
    run_id, employee_id, worker_type, employee_name, work_state, hours_regular, hours_ot, gross, supplemental,
    ot_premium, reimbursements, pretax, posttax, fit_wages, ss_wages, medicare_wages, addl_medicare_wages,
    state_wages, futa_wages, suta_wages, fit, ss_ee, medicare_ee, sit, net, ss_er, medicare_er, futa, suta,
    benefits_er, detail)
  select p_run, i.employee_id, e.worker_type, e.first_name || ' ' || e.last_name, i.work_state, i.hours_regular,
    i.hours_ot, i.gross, i.supplemental, i.ot_premium, i.reimbursements, i.pretax, i.posttax, i.fit_wages,
    i.ss_wages, i.medicare_wages, i.addl_medicare_wages, i.state_wages, i.futa_wages, i.suta_wages, i.fit,
    i.ss_ee, i.medicare_ee, i.sit, i.net, i.ss_er, i.medicare_er, i.futa, i.suta, i.benefits_er,
    coalesce(i.detail, '{}'::jsonb)
  from jsonb_populate_recordset(null::public.hr_pay_items, p_items) i
  join public.hr_employees e on e.id = i.employee_id;
  get diagnostics n = row_count;
  if n <> jsonb_array_length(p_items) then raise exception 'A person in this payroll no longer exists.'; end if;

  select employee_name into bad from public.hr_pay_items
  where run_id = p_run and (
    net <> gross + reimbursements - pretax - posttax - fit - ss_ee - medicare_ee - sit
    or least(net, gross, reimbursements, pretax, posttax, fit, ss_ee, medicare_ee, sit,
             ss_er, medicare_er, futa, suta, benefits_er) < 0
    or abs(ss_ee - ss_wages * 0.062) > 0.011 or abs(ss_er - ss_wages * 0.062) > 0.011
    or abs(medicare_er - medicare_wages * 0.0145) > 0.011
    or (worker_type <> 'employee' and fit + ss_ee + medicare_ee + sit + ss_er + medicare_er + futa + suta <> 0)
  ) limit 1;
  if bad is not null then raise exception 'The pay for % does not add up. Nothing was saved.', bad; end if;

  if r.kind = 'regular' then
    select i.employee_name into bad
    from public.hr_pay_items i
    join public.hr_pay_items o on o.employee_id = i.employee_id and o.run_id <> i.run_id
    join public.hr_pay_runs x on x.id = o.run_id
    where i.run_id = p_run and x.kind = 'regular' and x.status in ('approved', 'paid')
      and x.period_start <= r.period_end and x.period_end >= r.period_start
    limit 1;
    if bad is not null then raise exception '% was already paid for part of this period.', bad; end if;
  end if;

  perform set_config('hr.in_payroll', 'on', true);

  update public.hr_time set run_id = p_run
  where id = any (p_time) and status = 'approved' and run_id is null
    and employee_id in (select employee_id from public.hr_pay_items where run_id = p_run);
  get diagnostics n = row_count;
  if n <> coalesce(cardinality(p_time), 0) then raise exception 'A time entry changed. Refresh and review again.'; end if;

  update public.hr_time_off set run_id = p_run
  where id = any (p_time_off) and status = 'approved' and run_id is null
    and employee_id in (select employee_id from public.hr_pay_items where run_id = p_run);
  get diagnostics n = row_count;
  if n <> coalesce(cardinality(p_time_off), 0) then raise exception 'A time off entry changed. Refresh and review again.'; end if;

  update public.hr_expenses set run_id = p_run
  where id = any (p_expenses) and status = 'approved' and run_id is null;
  get diagnostics n = row_count;
  if n <> coalesce(cardinality(p_expenses), 0) then raise exception 'An expense changed. Refresh and review again.'; end if;

  select i.employee_name into bad from public.hr_pay_items i
  where i.run_id = p_run and i.reimbursements <> coalesce(
    (select sum(amount) from public.hr_expenses x where x.run_id = p_run and x.employee_id = i.employee_id), 0)
  limit 1;
  if bad is not null then raise exception 'The reimbursement for % does not match the approved expenses.', bad; end if;

  update public.hr_pay_runs set status = 'approved', approved_by = who, approved_at = now() where id = p_run;
  perform set_config('hr.in_payroll', 'off', true);
end;
$$;

create or replace function public.hr_mark_paid(p_run uuid, p_paid_on date, p_reference text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_hr() then raise exception 'not authorized' using errcode = '42501'; end if;
  update public.hr_pay_runs set status = 'paid', paid_on = p_paid_on, paid_reference = p_reference
  where id = p_run and status = 'approved';
  if not found then raise exception 'Only an approved payroll can be marked paid.'; end if;
end;
$$;

-- Cancels an approved or paid run and releases its time, leave and expenses.
create or replace function public.hr_void_run(p_run uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.hr_pay_runs;
begin
  if not public.is_hr() then raise exception 'not authorized' using errcode = '42501'; end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'Give a reason for voiding this payroll.'; end if;
  perform pg_advisory_xact_lock(hashtext('hr_payroll'));
  select * into r from public.hr_pay_runs where id = p_run for update;
  if not found or r.status not in ('approved', 'paid') then
    raise exception 'Only an approved or paid payroll can be voided.';
  end if;
  if exists (
    select 1 from public.hr_pay_runs
    where status in ('approved', 'paid') and id <> p_run and approved_at > r.approved_at
      and extract(year from pay_date) = extract(year from r.pay_date)
  ) then
    raise exception 'Void the more recent payrolls first, so year-to-date totals stay right.';
  end if;
  perform set_config('hr.in_payroll', 'on', true);
  update public.hr_time set run_id = null where run_id = p_run;
  update public.hr_time_off set run_id = null where run_id = p_run;
  update public.hr_expenses set run_id = null where run_id = p_run;
  update public.hr_pay_runs set status = 'void', void_reason = trim(p_reason) where id = p_run;
  perform set_config('hr.in_payroll', 'off', true);
end;
$$;

revoke all on function public.is_hr() from public;
revoke all on function public.hr_approve_run(uuid, jsonb, uuid[], uuid[], uuid[], integer) from public;
revoke all on function public.hr_mark_paid(uuid, date, text) from public;
revoke all on function public.hr_void_run(uuid, text) from public;
revoke execute on function public.hr_approve_run(uuid, jsonb, uuid[], uuid[], uuid[], integer) from anon;
revoke execute on function public.hr_mark_paid(uuid, date, text) from anon;
revoke execute on function public.hr_void_run(uuid, text) from anon;
grant execute on function public.is_hr() to authenticated;
grant execute on function public.hr_approve_run(uuid, jsonb, uuid[], uuid[], uuid[], integer) to authenticated;
grant execute on function public.hr_mark_paid(uuid, date, text) to authenticated;
grant execute on function public.hr_void_run(uuid, text) to authenticated;
