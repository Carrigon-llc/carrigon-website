-- Allow any positive number of hours on a time entry (was capped at 24).
alter table public.task_time drop constraint if exists task_time_hours_check;
alter table public.task_time alter column hours type numeric(10, 2);
alter table public.task_time add constraint task_time_hours_check check (hours > 0);
