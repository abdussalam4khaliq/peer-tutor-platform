-- How-to videos shown on the Help page. Students read them; only admins change them.
create table public.help_videos (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 3 and 120),
  youtube_id text not null check (youtube_id ~ '^[A-Za-z0-9_-]{11}$'),
  position integer not null default 0,
  created_at timestamptz not null default now()
);
alter table public.help_videos enable row level security;

revoke all on public.help_videos from anon;
grant select, insert, update, delete on public.help_videos to authenticated;

create policy "signed in users read help videos" on public.help_videos
  for select to authenticated using (true);
create policy "admins manage help videos" on public.help_videos
  for all to authenticated
  using (public.current_user_role() in ('admin', 'super_admin'))
  with check (public.current_user_role() in ('admin', 'super_admin'));
