-- Employee portal (carrigon.com/login). Run after 20261228000200_hr_payroll.sql.
--
-- Nobody gets in unless HR adds them to hr_portal_access from the HR tab.
-- Employees get no access to any hr_ table. They can only call the my_* functions
-- below, which work out who is asking from the login and touch that person's rows only.

-- ---------- Tables ----------

create table if not exists public.hr_portal_access (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null unique references public.hr_employees (id) on delete cascade,
  email text not null unique check (email = lower(trim(email)) and email like '%_@_%'),
  -- Contracts this person may charge time and expenses to.
  contract_ids uuid[] not null default '{}',
  created_by text,
  created_at timestamptz not null default now()
);

create table if not exists public.hr_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_employees (id) on delete restrict,
  kind text not null check (kind in ('tax', 'bank', 'benefits', 'pay', 'letter', 'correction', 'question')),
  message text not null default '' check (length(message) <= 4000),
  details jsonb not null default '{}'::jsonb check (length(details::text) <= 4000),
  status text not null default 'open' check (status in ('open', 'done', 'denied')),
  response text,
  handled_by text,
  handled_at timestamptz,
  created_by text,
  created_at timestamptz not null default now()
);

create table if not exists public.hr_announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text,
  starts_on date not null default current_date,
  ends_on date,
  created_at timestamptz not null default now()
);

create table if not exists public.hr_acknowledgments (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_employees (id) on delete restrict,
  document_id uuid not null references public.hr_documents (id) on delete restrict,
  created_by text,
  created_at timestamptz not null default now(),
  unique (employee_id, document_id)
);

-- Documents and reviews stay private to HR until someone shares them.
alter table public.hr_documents add column if not exists shared boolean not null default false;
alter table public.hr_documents add column if not exists needs_ack boolean not null default false;
alter table public.hr_documents add column if not exists file_path text;
alter table public.hr_reviews add column if not exists shared boolean not null default false;
alter table public.hr_expenses add column if not exists receipt_path text;
alter table public.hr_plans add column if not exists employee_info text;
alter table public.hr_plans add column if not exists info_link text;

create or replace function public.hr_stamp_request()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status = 'open' then
    new.handled_by := null;
    new.handled_at := null;
  elsif old.status is distinct from new.status or old.response is distinct from new.response then
    new.handled_by := lower(auth.jwt() ->> 'email');
    new.handled_at := now();
  end if;
  return new;
end;
$$;
drop trigger if exists hr_requests_handled on public.hr_requests;
create trigger hr_requests_handled before update on public.hr_requests
  for each row execute function public.hr_stamp_request();

do $$
declare
  t text;
begin
  foreach t in array array['hr_portal_access', 'hr_requests', 'hr_acknowledgments'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_stamp', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.hr_stamp_created()', t || '_stamp', t);
  end loop;
  foreach t in array array['hr_portal_access', 'hr_requests', 'hr_announcements', 'hr_acknowledgments'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_audit', t);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.hr_write_audit()', t || '_audit', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('drop policy if exists "hr manages" on public.%I', t);
    execute format('create policy "hr manages" on public.%I for all to authenticated using (public.is_hr()) with check (public.is_hr())', t);
  end loop;
end;
$$;
grant select, insert, update, delete on public.hr_portal_access, public.hr_requests, public.hr_announcements to authenticated;
-- Only the person can acknowledge a document, so HR can read these but not write them.
grant select on public.hr_acknowledgments to authenticated;

-- ---------- Who is asking ----------

-- The employee behind this login, or null if HR hasn't approved it.
-- Uses the confirmed address on the account, so an unconfirmed sign-up gets nothing.
create or replace function public.my_employee_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select a.employee_id
  from auth.users u
  join public.hr_portal_access a on a.email = lower(u.email)
  where u.id = auth.uid() and u.email_confirmed_at is not null;
$$;

-- Same, for anything that changes data. People who have left can look but not change.
create or replace function public.my_active_id()
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid := public.my_employee_id();
begin
  if me is null then raise exception 'not authorized' using errcode = '42501'; end if;
  if exists (select 1 from public.hr_employees where id = me and status = 'terminated') then
    raise exception 'Your account is read-only now. Contact HR for any changes.';
  end if;
  return me;
end;
$$;

create or replace function public.hr_today()
returns date language sql stable as $$
  select (now() at time zone 'America/New_York')::date;
$$;

-- ---------- Reading ----------

-- Everything the portal shows, for the signed-in person only. Null if not approved.
-- Columns are listed one by one so HR's private notes can never slip through.
create or replace function public.my_portal()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid := public.my_employee_id();
  today date := public.hr_today();
  mine uuid[];
begin
  if me is null then return null; end if;
  select contract_ids into mine from public.hr_portal_access where employee_id = me;

  return jsonb_build_object(
    'employee', (
      select jsonb_build_object(
        'id', e.id, 'worker_type', e.worker_type, 'status', e.status, 'first_name', e.first_name, 'last_name', e.last_name,
        'email', e.email, 'phone', e.phone, 'address', e.address, 'city', e.city, 'state', e.state, 'zip', e.zip,
        'emergency_name', e.emergency_name, 'emergency_phone', e.emergency_phone, 'title', e.title, 'department', e.department,
        'manager', (select m.first_name || ' ' || m.last_name from public.hr_employees m where m.id = e.manager_id),
        'labor_category', e.labor_category, 'work_state', e.work_state, 'hire_date', e.hire_date,
        'termination_date', e.termination_date, 'flsa', e.flsa, 'clearance', e.clearance, 'clearance_expires', e.clearance_expires,
        'w4_on_file', e.w4_on_file, 'w4_status', e.w4_status, 'w4_multiple_jobs', e.w4_multiple_jobs, 'w4_dependents', e.w4_dependents,
        'w4_other_income', e.w4_other_income, 'w4_deductions', e.w4_deductions, 'w4_extra', e.w4_extra, 'w4_exempt', e.w4_exempt,
        'state_exemptions', e.state_exemptions, 'state_age_blind', e.state_age_blind, 'state_extra', e.state_extra,
        'tin_last4', e.tin_last4, 'pay_method', e.pay_method, 'bank_name', e.bank_name, 'bank_last4', e.bank_last4,
        'pto_hours', e.pto_hours, 'sick_hours', e.sick_hours, 'pto_carryover', e.pto_carryover)
      from public.hr_employees e where e.id = me),
    'company', (
      select jsonb_strip_nulls(jsonb_build_object('company', data -> 'company', 'address', data -> 'address',
        'frequency', data -> 'frequency', 'pay_lag_days', data -> 'pay_lag_days'))
      from public.hr_settings where id = 1),
    'last_run', (
      select jsonb_build_object('kind', r.kind, 'status', r.status, 'period_start', r.period_start, 'period_end', r.period_end, 'pay_date', r.pay_date)
      from public.hr_pay_runs r where r.kind = 'regular' and r.status in ('approved', 'paid') order by r.period_end desc limit 1),
    'comp', coalesce((
      select jsonb_agg(jsonb_build_object('effective_date', c.effective_date, 'pay_type', c.pay_type, 'rate', c.rate) order by c.effective_date desc)
      from public.hr_compensation c where c.employee_id = me and c.effective_date <= today), '[]'),
    'pay', coalesce((
      select jsonb_agg(to_jsonb(i) || jsonb_build_object('pay_date', r.pay_date, 'period_start', r.period_start, 'period_end', r.period_end,
        'kind', r.kind, 'run_status', r.status, 'approved_at', r.approved_at, 'paid_on', r.paid_on) order by r.pay_date desc, r.approved_at desc)
      from public.hr_pay_items i join public.hr_pay_runs r on r.id = i.run_id
      where i.employee_id = me and r.status in ('approved', 'paid')), '[]'),
    'charges', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'open', c.id = any (mine) and c.status = 'won') order by c.title)
      from public.contracts c
      where c.id = any (mine) or c.id in (select contract_id from public.hr_time where employee_id = me union select contract_id from public.hr_expenses where employee_id = me)), '[]'),
    'time', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'work_date', t.work_date, 'hours', t.hours, 'contract_id', t.contract_id,
        'charge_code', t.charge_code, 'status', t.status, 'locked', t.run_id is not null))
      from public.hr_time t where t.employee_id = me and t.work_date >= today - 400), '[]'),
    'time_off', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'employee_id', t.employee_id, 'kind', t.kind, 'start_date', t.start_date, 'end_date', t.end_date,
        'hours', t.hours, 'status', t.status, 'note', t.note, 'locked', t.run_id is not null) order by t.start_date desc)
      from public.hr_time_off t where t.employee_id = me), '[]'),
    'enrollments', coalesce((
      select jsonb_agg(jsonb_build_object('id', n.id, 'plan_id', n.plan_id, 'start_date', n.start_date, 'end_date', n.end_date, 'coverage', n.coverage,
        'employee_amount', n.employee_amount, 'employee_pct', n.employee_pct, 'employer_amount', n.employer_amount, 'employer_pct', n.employer_pct,
        'name', p.name, 'kind', p.kind, 'tax_treatment', p.tax_treatment, 'carrier', p.carrier, 'policy_number', p.policy_number,
        'employee_info', p.employee_info, 'info_link', p.info_link) order by n.start_date desc)
      from public.hr_enrollments n join public.hr_plans p on p.id = n.plan_id where n.employee_id = me), '[]'),
    'plans', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'kind', p.kind, 'carrier', p.carrier, 'tax_treatment', p.tax_treatment,
        'employee_info', p.employee_info, 'info_link', p.info_link) order by p.name)
      from public.hr_plans p where p.active and p.kind <> 'garnishment'), '[]'),
    'expenses', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'expense_date', x.expense_date, 'amount', x.amount, 'category', x.category, 'description', x.description,
        'contract_id', x.contract_id, 'receipt_link', x.receipt_link, 'receipt_path', x.receipt_path, 'status', x.status,
        'run_status', (select r.status from public.hr_pay_runs r where r.id = x.run_id)) order by x.expense_date desc, x.created_at desc)
      from public.hr_expenses x where x.employee_id = me), '[]'),
    'documents', coalesce((
      select jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'title', d.title, 'issued_on', d.issued_on, 'expires_on', d.expires_on,
        'link', case when d.location ~* '^https?://' then d.location end, 'file_path', d.file_path, 'company', d.employee_id is null, 'needs_ack', d.needs_ack,
        'acknowledged_at', (select k.created_at from public.hr_acknowledgments k where k.document_id = d.id and k.employee_id = me)) order by d.created_at desc)
      from public.hr_documents d where d.shared and d.kind <> 'filing' and (d.employee_id = me or d.employee_id is null)), '[]'),
    'reviews', coalesce((
      select jsonb_agg(jsonb_build_object('id', v.id, 'kind', v.kind, 'title', v.title, 'due_date', v.due_date, 'completed_on', v.completed_on,
        'rating', v.rating, 'reviewer', v.reviewer, 'summary', v.summary) order by coalesce(v.completed_on, v.due_date) desc nulls first)
      from public.hr_reviews v where v.employee_id = me and v.shared), '[]'),
    'checklist', coalesce((
      select jsonb_agg(jsonb_build_object('title', c.title, 'due_date', c.due_date, 'done_on', c.done_on, 'kind', c.kind) order by c.due_date nulls last)
      from public.hr_checklist c where c.employee_id = me), '[]'),
    'requests', coalesce((
      select jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.kind, 'message', q.message, 'details', q.details, 'status', q.status, 'response', q.response,
        'handled_at', q.handled_at, 'created_at', q.created_at) order by q.created_at desc)
      from public.hr_requests q where q.employee_id = me), '[]'),
    'announcements', coalesce((
      select jsonb_agg(jsonb_build_object('title', a.title, 'body', a.body, 'starts_on', a.starts_on) order by a.starts_on desc, a.created_at desc)
      from public.hr_announcements a where a.starts_on <= today and (a.ends_on is null or a.ends_on >= today)), '[]'),
    'team', coalesce((
      select jsonb_agg(jsonb_build_object('name', e.first_name || ' ' || e.last_name, 'title', e.title, 'department', e.department) order by e.last_name, e.first_name)
      from public.hr_employees e where e.status in ('active', 'leave')), '[]')
  );
end;
$$;

-- ---------- Changing ----------

create or replace function public.my_update_contact(
  p_phone text, p_address text, p_city text, p_state text, p_zip text, p_emergency_name text, p_emergency_phone text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.my_active_id();
begin
  if p_state is not null and p_state !~ '^[A-Z]{2}$' then raise exception 'Choose a state.'; end if;
  if greatest(length(p_phone), length(p_address), length(p_city), length(p_zip), length(p_emergency_name), length(p_emergency_phone)) > 200 then
    raise exception 'One of these is too long.';
  end if;
  update public.hr_employees set phone = p_phone, address = p_address, city = p_city, state = p_state, zip = p_zip,
    emergency_name = p_emergency_name, emergency_phone = p_emergency_phone
  where id = me;
end;
$$;

-- p_rows: [{ work_date, hours, contract_id | charge_code }]. Zero hours removes the entry.
create or replace function public.my_save_time(p_rows jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.my_active_id();
  today date := public.hr_today();
  allowed uuid[];
  started date;
  x record;
  cur public.hr_time;
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 200 then raise exception 'Nothing to save.'; end if;
  select contract_ids into allowed from public.hr_portal_access where employee_id = me;
  -- Saves for one person run one at a time, so the 24-hour check below can't be raced.
  select hire_date into started from public.hr_employees where id = me for update;
  for x in select * from jsonb_to_recordset(p_rows) as r(work_date date, hours numeric, contract_id uuid, charge_code text) loop
    if x.work_date is null or x.hours is null or x.hours < 0 or x.hours > 24 or x.hours * 4 <> trunc(x.hours * 4) then
      raise exception 'Hours must be between 0 and 24, in quarter hours.';
    end if;
    if (x.contract_id is null) = (x.charge_code is null) then raise exception 'Choose what each line is charged to.'; end if;
    if x.work_date > today then raise exception 'You can''t enter hours for a future day.'; end if;
    if x.work_date < today - 60 or x.work_date < started then raise exception 'Ask HR to change hours that far back.'; end if;
    select * into cur from public.hr_time t
    where t.employee_id = me and t.work_date = x.work_date
      and t.contract_id is not distinct from x.contract_id and t.charge_code is not distinct from x.charge_code;
    if found then
      if x.hours = 0 then
        delete from public.hr_time where id = cur.id;
      elsif x.hours <> cur.hours then
        update public.hr_time set hours = x.hours, status = 'submitted' where id = cur.id;
      end if;
    elsif x.hours > 0 then
      if x.contract_id is not null and not exists (
        select 1 from public.contracts c where c.id = x.contract_id and c.status = 'won' and c.id = any (allowed)
      ) then
        raise exception 'You aren''t set up to charge to that contract.';
      end if;
      if x.charge_code is not null and x.charge_code not in ('Overhead', 'General & administrative', 'Bids & proposals', 'Training') then
        raise exception 'That isn''t a valid charge code.';
      end if;
      insert into public.hr_time (employee_id, work_date, hours, contract_id, charge_code, status)
      values (me, x.work_date, x.hours, x.contract_id, x.charge_code, 'submitted');
    end if;
  end loop;
  if exists (
    select 1 from public.hr_time where employee_id = me
      and work_date in (select (r ->> 'work_date')::date from jsonb_array_elements(p_rows) r)
    group by work_date having sum(hours) > 24
  ) then
    raise exception 'A day can''t have more than 24 hours.';
  end if;
end;
$$;

create or replace function public.my_request_time_off(p_kind text, p_start date, p_end date, p_hours numeric, p_note text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.my_active_id();
begin
  perform 1 from public.hr_employees where id = me and worker_type = 'employee' for update;
  if not found then raise exception 'Time off is for employees.'; end if;
  if p_kind is null or p_kind not in ('pto', 'sick', 'jury', 'bereavement', 'military', 'parental', 'unpaid') then raise exception 'Choose a type of time off.'; end if;
  if p_start is null or p_end is null or p_end < p_start then raise exception 'Check the dates.'; end if;
  if p_start < public.hr_today() - 60 or p_end > public.hr_today() + 730 then raise exception 'Ask HR about dates that far away.'; end if;
  if p_hours is null or p_hours <= 0 or p_hours > (p_end - p_start + 1) * 24 then raise exception 'Check the hours.'; end if;
  if length(p_note) > 1000 then raise exception 'The note is too long.'; end if;
  if exists (select 1 from public.hr_time_off where employee_id = me and kind = p_kind and status <> 'denied' and start_date <= p_end and end_date >= p_start) then
    raise exception 'You already have a request for some of those days.';
  end if;
  insert into public.hr_time_off (employee_id, kind, start_date, end_date, hours, note, status)
  values (me, p_kind, p_start, p_end, p_hours, p_note, 'requested');
end;
$$;

create or replace function public.my_cancel_time_off(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.my_active_id();
begin
  delete from public.hr_time_off
  where id = p_id and employee_id = me and run_id is null
    and (status = 'requested' or (status = 'approved' and start_date > public.hr_today()));
  if not found then raise exception 'This can''t be cancelled here. Ask HR.'; end if;
end;
$$;

create or replace function public.my_add_expense(
  p_date date, p_amount numeric, p_category text, p_description text, p_contract uuid, p_receipt_path text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.my_active_id();
begin
  if p_date is null or p_date > public.hr_today() then raise exception 'Check the date.'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 100000 or p_amount <> round(p_amount, 2) then raise exception 'Check the amount.'; end if;
  if length(trim(coalesce(p_description, ''))) = 0 or length(p_description) > 1000 then raise exception 'Say what it was for.'; end if;
  if p_category is null or p_category not in ('Travel', 'Lodging', 'Meals', 'Mileage', 'Software', 'Equipment', 'Training', 'Other') then raise exception 'Choose a category.'; end if;
  if p_contract is not null and not exists (
    select 1 from public.contracts c join public.hr_portal_access a on c.id = any (a.contract_ids)
    where a.employee_id = me and c.id = p_contract and c.status = 'won'
  ) then
    raise exception 'You aren''t set up to charge to that contract.';
  end if;
  if p_receipt_path is not null and not starts_with(p_receipt_path, me || '/receipts/') then raise exception 'That receipt isn''t yours.'; end if;
  insert into public.hr_expenses (employee_id, expense_date, amount, category, description, contract_id, receipt_path, status)
  values (me, p_date, p_amount, p_category, trim(p_description), p_contract, p_receipt_path, 'submitted');
end;
$$;

create or replace function public.my_delete_expense(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.my_active_id();
begin
  delete from public.hr_expenses where id = p_id and employee_id = me and status = 'submitted' and run_id is null;
  if not found then raise exception 'HR has already looked at this one. Ask them to change it.'; end if;
end;
$$;

create or replace function public.my_send_request(p_kind text, p_message text, p_details jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.my_employee_id();
begin
  -- People who have left can still ask HR something.
  if me is null then raise exception 'not authorized' using errcode = '42501'; end if;
  if (select count(*) from public.hr_requests where employee_id = me and status = 'open') >= 25 then
    raise exception 'You have a lot of open requests. Wait for HR to answer some first.';
  end if;
  insert into public.hr_requests (employee_id, kind, message, details, status)
  values (me, p_kind, coalesce(trim(p_message), ''), coalesce(p_details, '{}'::jsonb), 'open');
end;
$$;

create or replace function public.my_cancel_request(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.my_employee_id();
begin
  if me is null then raise exception 'not authorized' using errcode = '42501'; end if;
  delete from public.hr_requests where id = p_id and employee_id = me and status = 'open';
  if not found then raise exception 'HR has already answered this one.'; end if;
end;
$$;

create or replace function public.my_acknowledge(p_document uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := public.my_active_id();
begin
  if not exists (select 1 from public.hr_documents where id = p_document and shared and needs_ack and (employee_id = me or employee_id is null)) then
    raise exception 'That document isn''t available.';
  end if;
  insert into public.hr_acknowledgments (employee_id, document_id) values (me, p_document) on conflict do nothing;
end;
$$;

-- ---------- Files (receipts, shared documents) ----------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('hr-files', 'hr-files', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- HR reads everything. Others read their own receipts and documents shared with them.
create or replace function public.hr_can_read_file(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid;
begin
  if public.is_hr() then return true; end if;
  me := public.my_employee_id();
  if me is null then return false; end if;
  return starts_with(p_name, me || '/receipts/') or exists (
    select 1 from public.hr_documents d
    where d.file_path = p_name and d.shared and d.kind <> 'filing' and (d.employee_id = me or d.employee_id is null));
end;
$$;

-- HR adds documents. Others can only add receipts to their own folder.
create or replace function public.hr_can_add_file(p_name text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (public.is_hr() and starts_with(p_name, 'documents/'))
    or exists (select 1 from public.hr_employees e where e.id = public.my_employee_id() and e.status <> 'terminated'
                 and starts_with(p_name, e.id || '/receipts/')),
    false);
$$;

drop policy if exists "hr files read" on storage.objects;
create policy "hr files read" on storage.objects for select to authenticated
  using (bucket_id = 'hr-files' and public.hr_can_read_file(name));
drop policy if exists "hr files add" on storage.objects;
create policy "hr files add" on storage.objects for insert to authenticated
  with check (bucket_id = 'hr-files' and public.hr_can_add_file(name));
drop policy if exists "hr files delete" on storage.objects;
create policy "hr files delete" on storage.objects for delete to authenticated
  using (bucket_id = 'hr-files' and public.is_hr());

-- ---------- Permissions ----------

do $$
declare
  f text;
begin
  foreach f in array array[
    'my_employee_id()', 'my_portal()', 'my_update_contact(text, text, text, text, text, text, text)', 'my_save_time(jsonb)',
    'my_request_time_off(text, date, date, numeric, text)', 'my_cancel_time_off(uuid)',
    'my_add_expense(date, numeric, text, text, uuid, text)', 'my_delete_expense(uuid)',
    'my_send_request(text, text, jsonb)', 'my_cancel_request(uuid)', 'my_acknowledge(uuid)',
    'hr_can_read_file(text)', 'hr_can_add_file(text)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
  -- Only called by the functions above.
  revoke all on function public.my_active_id() from public, anon, authenticated;
end;
$$;

-- Tell the API about the new functions right away.
notify pgrst, 'reload schema';
