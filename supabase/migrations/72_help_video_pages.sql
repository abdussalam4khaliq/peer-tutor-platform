-- Lets a video also show on one page of the app, and lets visitors watch without an account.
alter table public.help_videos add column page text check (page ~ '^[a-z]{2,20}$');

grant select on public.help_videos to anon;
create policy "visitors read help videos" on public.help_videos
  for select to anon using (true);
