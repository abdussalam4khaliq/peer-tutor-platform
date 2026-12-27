alter table public.school_courses
  add column link_locked boolean not null default false,  -- an admin decided: the matcher leaves it alone
  add column note_linked boolean not null default false;  -- topics overlap, so it may feed the universal note
update public.school_courses set link_locked = true, note_linked = true where global_course_id is not null;

create table public.course_match_pairs (
  a uuid not null references public.school_courses(id) on delete cascade,
  b uuid not null references public.school_courses(id) on delete cascade,
  signature text not null,
  verdict text not null check (verdict in ('same', 'different', 'unsure')),
  topics_match boolean not null default false,
  checked_at timestamptz not null default now(),
  primary key (a, b)
);
alter table public.course_match_pairs enable row level security;

-- an admin's choice on the Shared courses screen always wins
create or replace function public.admin_link_course(p_course uuid, p_title text) returns void language plpgsql security definer set search_path = public as $$
declare t text := btrim(coalesce(p_title, '')); g uuid; k text;
begin
  if coalesce(current_user_role(), '') not in ('admin','super_admin') then raise exception 'Admins only'; end if;
  if t <> '' then
    select id into g from global_courses where lower(title) = lower(t) limit 1;
    if g is null then
      k := trim(both '-' from regexp_replace(lower(t), '[^a-z0-9]+', '-', 'g'));
      insert into global_courses (title, slug, created_by) values (t, k, auth.uid()) on conflict (slug) do nothing;
      select id into g from global_courses where slug = k;
    end if;
  end if;
  update school_courses set global_course_id = g, link_locked = true, note_linked = g is not null where id = p_course;
end $$;

create function public.kick_course_matcher() returns void language plpgsql security definer set search_path = public, extensions, vault as $$
declare v_url text; v_secret text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'note_worker_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'note_worker_secret';
  if v_url is null or v_secret is null or position('process-note' in v_url) = 0 then return; end if;
  perform net.http_post(url := replace(v_url, 'process-note', 'match-courses'),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-worker-secret', v_secret), body := '{}'::jsonb, timeout_milliseconds := 5000);
end $$;
revoke all on function public.kick_course_matcher() from public, anon, authenticated;
select cron.schedule('match-courses', '20 * * * *', $$select public.kick_course_matcher();$$);
