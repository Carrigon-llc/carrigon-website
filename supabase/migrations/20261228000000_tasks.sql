-- Task tracker: shared tasks plus a log of hours spent on them.
-- Who added what comes from the signed-in account, set by the triggers below,
-- so it can't be changed from the browser.

-- Friendly names shown in the tracker and the spreadsheet. Set them with:
--   update public.admin_users set display_name = 'Name' where email = 'name@carrigon.com';
alter table public.admin_users add column if not exists display_name text;

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) > 0),
  status text not null default 'todo'
    check (status in ('todo', 'ongoing', 'on_hold', 'complete')),
  assigned_to text,
  due_date date,
  notes text,
  completed_at timestamptz,
  created_by text,
  created_at timestamptz not null default now(),
  updated_by text,
  updated_at timestamptz not null default now()
);

create table if not exists public.task_time (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks (id) on delete cascade,
  work_date date not null,
  hours numeric(5, 2) not null check (hours > 0 and hours <= 24),
  note text,
  created_by text,
  created_at timestamptz not null default now()
);

create index if not exists task_time_task_idx on public.task_time (task_id);

create or replace function public.stamp_task()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  who text := lower(auth.jwt() ->> 'email');
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(who, new.created_by);
    new.created_at := now();
    new.completed_at := case when new.status = 'complete' then now() end;
  else
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.completed_at := case
      when new.status <> 'complete' then null
      when old.status = 'complete' then old.completed_at
      else now()
    end;
  end if;
  new.updated_by := coalesce(who, new.updated_by);
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists tasks_stamp on public.tasks;
create trigger tasks_stamp before insert or update on public.tasks
  for each row execute function public.stamp_task();

create or replace function public.stamp_task_time()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.created_by := coalesce(lower(auth.jwt() ->> 'email'), new.created_by);
  new.created_at := now();
  return new;
end;
$$;

drop trigger if exists task_time_stamp on public.task_time;
create trigger task_time_stamp before insert on public.task_time
  for each row execute function public.stamp_task_time();

alter table public.tasks enable row level security;
alter table public.task_time enable row level security;

grant select, insert, update, delete on public.tasks to authenticated;
grant select, insert, delete on public.task_time to authenticated;

drop policy if exists "admins manage tasks" on public.tasks;
create policy "admins manage tasks" on public.tasks
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- Everyone sees all hours, but people can only remove their own entries.
-- There is no update policy: to correct an entry, remove it and log it again.
drop policy if exists "admins read task time" on public.task_time;
create policy "admins read task time" on public.task_time
  for select to authenticated using (public.is_admin());

drop policy if exists "admins log task time" on public.task_time;
create policy "admins log task time" on public.task_time
  for insert to authenticated with check (public.is_admin());

drop policy if exists "admins delete own task time" on public.task_time;
create policy "admins delete own task time" on public.task_time
  for delete to authenticated
  using (public.is_admin() and created_by = lower(auth.jwt() ->> 'email'));
