-- Lets the daily Scout job on the Carrigon PC upload its reports without an
-- admin login or the service_role key. The job holds a random key (in
-- carrigon-league/.env); only its SHA-256 hash is stored here. The key can do
-- one thing: insert or replace rows in public.scout_reports.

create table if not exists public.ingest_keys (
  name text primary key,
  key_sha256 text not null,
  created_at timestamptz not null default now()
);

-- No policies: only security definer functions and the dashboard can read it.
alter table public.ingest_keys enable row level security;

create or replace function public.ingest_scout_report(
  p_key text,
  p_file_name text,
  p_report_date date,
  p_markdown text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.ingest_keys
    where name = 'scout'
      and key_sha256 = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex')
  ) then
    raise exception 'invalid ingest key' using errcode = '28000';
  end if;
  if p_file_name !~ '^\d{4}-\d{2}-\d{2}[A-Za-z0-9._-]*\.md$' then
    raise exception 'file name must look like YYYY-MM-DD[-name].md';
  end if;
  if length(p_markdown) > 500000 then
    raise exception 'report is too large';
  end if;

  insert into public.scout_reports (file_name, report_date, markdown, uploaded_by, uploaded_at)
  values (p_file_name, p_report_date, p_markdown, 'scout (daily job)', now())
  on conflict (file_name) do update
    set report_date = excluded.report_date,
        markdown = excluded.markdown,
        uploaded_by = excluded.uploaded_by,
        uploaded_at = excluded.uploaded_at;
end;
$$;

revoke all on function public.ingest_scout_report(text, text, date, text) from public;
grant execute on function public.ingest_scout_report(text, text, date, text) to anon, authenticated;
