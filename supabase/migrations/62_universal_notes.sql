create table public.universal_topics (
  id uuid primary key default gen_random_uuid(),
  global_course_id uuid not null references public.global_courses(id) on delete cascade,
  source_hash text not null,
  title text not null,
  body text not null,
  order_index integer not null default 0,
  unique (global_course_id, source_hash)
);
create table public.universal_state (
  global_course_id uuid primary key references public.global_courses(id) on delete cascade,
  signature text not null,
  groups jsonb not null
);
alter table public.universal_topics enable row level security;
alter table public.universal_state enable row level security;

create function public.universal_notes(p_course uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare g uuid := shared_course_of(p_course); allowed boolean;
begin
  if g is null then raise exception 'This course is not shared across schools yet'; end if;
  allowed := coalesce(is_premium_for_course(p_course), false) or coalesce(current_user_role() in ('admin','super_admin'), false);
  return jsonb_build_object('allowed', allowed, 'topics', case when allowed then coalesce(
    (select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'body', body) order by order_index) from universal_topics where global_course_id = g), '[]') else '[]' end);
end $$;
revoke all on function public.universal_notes(uuid) from public, anon;
grant execute on function public.universal_notes(uuid) to authenticated;

-- Mondays, every 10 minutes from 1 to 4 am UTC; unchanged topics cost nothing
create function public.kick_universal_merge() returns void language plpgsql security definer set search_path = public, extensions, vault as $$
declare v_url text; v_secret text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'note_worker_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'note_worker_secret';
  if v_url is null or v_secret is null or position('process-note' in v_url) = 0 then return; end if;
  perform net.http_post(url := replace(v_url, 'process-note', 'merge-universal'),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-worker-secret', v_secret), body := '{}'::jsonb, timeout_milliseconds := 5000);
end $$;
revoke all on function public.kick_universal_merge() from public, anon, authenticated;
select cron.schedule('weekly-universal-merge', '*/10 1-3 * * 1', $$select public.kick_universal_merge();$$);
