-- Daily Contract Search: Scout agent reports (drafts/scout/*.md), one row per file.
-- A date can have several reports (e.g. 2026-12-08.md and 2026-12-08-cyber.md).

create table if not exists public.scout_reports (
  file_name text primary key,
  report_date date not null,
  markdown text not null,
  uploaded_by text default (auth.jwt() ->> 'email'),
  uploaded_at timestamptz not null default now()
);

create index if not exists scout_reports_date_idx on public.scout_reports (report_date desc);

alter table public.scout_reports enable row level security;

drop policy if exists "admins manage scout reports" on public.scout_reports;
create policy "admins manage scout reports" on public.scout_reports
  for all to authenticated
  using (public.is_admin())
  with check (public.is_admin());
