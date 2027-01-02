-- One private CGPA record per student. Only the owner can read or change it (admins included: no access).
create table public.cgpa_records (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  data jsonb not null check (pg_column_size(data) < 60000),
  updated_at timestamptz not null default now()
);
alter table public.cgpa_records enable row level security;
revoke all on public.cgpa_records from anon;
grant select, insert, update, delete on public.cgpa_records to authenticated;
create policy "owner only" on public.cgpa_records for all to authenticated
  using (profile_id = auth.uid()) with check (profile_id = auth.uid());
