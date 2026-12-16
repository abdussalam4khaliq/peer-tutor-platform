-- 36_notes_refinement.sql
-- One migration for the notes refinement pass. Additive except where a function is replaced.
--
--   1. Premium: earned days no longer raise the upload quota (paid_until vs premium_until)
--   2. Moderation: hide topics / contributions, resolve reports, merge topics
--   3. Background jobs for AI maintenance (rebuild a topic, reorder a course, fill outlines)
--   4. Students can delete their own uploads (quota still counts them)
--   5. Topic ratings
--
-- Run this BEFORE deploying the new site files and the new Edge Function.

-- ---------------------------------------------------------------------------
-- 0. Small helper for the admin functions below
-- ---------------------------------------------------------------------------

create or replace function public.assert_admin()
returns void
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  if public.current_user_role() not in ('admin', 'super_admin') then
    raise exception 'Not authorized';
  end if;
end;
$$;

revoke all on function public.assert_admin() from public, anon;

-- ---------------------------------------------------------------------------
-- 1. Paid premium vs earned premium
--    premium_until : access to premium features (paid OR earned by uploading)
--    paid_until    : a real paid period; this alone decides the upload quota
--    So uploading can earn feature access, but never a bigger (costly) AI quota.
-- ---------------------------------------------------------------------------

alter table public.profiles add column if not exists paid_until timestamptz;

create or replace function public.guard_premium_column()
returns trigger language plpgsql as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.premium_until := null;
    new.paid_until := null;
  elsif new.premium_until is distinct from old.premium_until
     or new.paid_until is distinct from old.paid_until then
    raise exception 'Not allowed to change premium access';
  end if;
  return new;
end;
$$;

create or replace function public.is_premium()
returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce((select greatest(premium_until, paid_until) > now()
                   from public.profiles where id = auth.uid()), false)
      or coalesce(public.current_user_role() in ('admin', 'super_admin'), false);
$$;

create or replace function public.is_paid_premium()
returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce((select paid_until > now() from public.profiles where id = auth.uid()), false)
      or coalesce(public.current_user_role() in ('admin', 'super_admin'), false);
$$;

create or replace function public.my_uploads_remaining()
returns integer language sql stable security definer set search_path to 'public' as $$
  select greatest(
    (select case when public.is_paid_premium() then premium_monthly_uploads else free_monthly_uploads end
       from public.site_settings where id)
    - (select count(*) from public.note_sources
        where uploader_id = auth.uid() and created_at >= date_trunc('month', now()))::integer,
    0);
$$;

-- purchases and admin grants extend BOTH dates; upload rewards and referrals only premium_until
create or replace function public.grant_premium_days_internal(
  p_profile uuid, p_days integer, p_reason text, p_reference uuid default null)
returns integer language plpgsql security definer set search_path to 'public' as $$
declare
  v_cap integer;
  v_used integer;
  v_grant integer := p_days;
begin
  if p_days is null or p_days = 0 then
    return 0;
  end if;

  if p_reason = 'upload_reward' then
    select upload_reward_monthly_cap_days into v_cap from public.site_settings where id;
    select coalesce(sum(days), 0) into v_used
    from public.premium_grants
    where profile_id = p_profile and reason = 'upload_reward'
      and created_at >= date_trunc('month', now());
    v_grant := greatest(least(p_days, coalesce(v_cap, 0) - v_used), 0);
    if v_grant = 0 then
      return 0;
    end if;
  end if;

  insert into public.premium_grants (profile_id, days, reason, reference_id)
  values (p_profile, v_grant, p_reason, p_reference);

  update public.profiles
  set premium_until = case
        when v_grant > 0 then greatest(coalesce(premium_until, now()), now())
        else coalesce(premium_until, now())
      end + make_interval(days => v_grant),
      paid_until = case
        when p_reason in ('purchase', 'admin') then
          case
            when v_grant > 0 then greatest(coalesce(paid_until, now()), now())
            else coalesce(paid_until, now())
          end + make_interval(days => v_grant)
        else paid_until
      end
  where id = p_profile;

  return v_grant;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Moderation support
-- ---------------------------------------------------------------------------

alter table public.school_topics add column if not exists hidden boolean not null default false;

drop policy if exists "view own school topics" on public.school_topics;
create policy "view own school topics"
  on public.school_topics for select to authenticated
  using ((not hidden and exists (select 1 from public.school_courses sc
                                 where sc.id = school_topics.school_course_id
                                   and sc.school_id = public.current_user_school_id()))
         or public.current_user_role() in ('admin', 'super_admin'));

-- ---------------------------------------------------------------------------
-- 3. Background jobs (the Edge Function picks these up, same as uploads)
-- ---------------------------------------------------------------------------

create table if not exists public.note_jobs (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('rebuild_topic', 'reorder_course', 'backfill_outline')),
  school_course_id uuid references public.school_courses(id) on delete cascade,
  school_topic_id uuid references public.school_topics(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'processing', 'done', 'failed')),
  attempts integer not null default 0,
  error text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  processed_at timestamptz
);

create index if not exists note_jobs_status_idx on public.note_jobs (status, created_at)
  where status in ('pending', 'processing');

-- never queue the same job twice while one is still waiting
create unique index if not exists note_jobs_pending_dedupe
  on public.note_jobs (kind, (coalesce(school_topic_id, school_course_id)))
  where status = 'pending';

alter table public.note_jobs enable row level security;

drop policy if exists "admins view note jobs" on public.note_jobs;
create policy "admins view note jobs"
  on public.note_jobs for select to authenticated
  using (public.current_user_role() in ('admin', 'super_admin'));

create or replace function public.enqueue_note_job(
  p_kind text, p_course uuid, p_topic uuid default null, p_by uuid default null)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  insert into public.note_jobs (kind, school_course_id, school_topic_id, created_by)
  values (p_kind, p_course, p_topic, p_by)
  on conflict (kind, (coalesce(school_topic_id, school_course_id))) where status = 'pending'
  do nothing;
end;
$$;

revoke all on function public.enqueue_note_job(text, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.enqueue_note_job(text, uuid, uuid, uuid) to service_role;

-- Only one piece of work touches the notes at a time (an upload OR a job).
create or replace function public.claim_note_job()
returns setof public.note_jobs
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  update public.note_jobs set status = 'pending'
  where status = 'processing' and started_at < now() - interval '10 minutes' and attempts < 3;

  update public.note_jobs
  set status = 'failed', error = coalesce(error, 'Timed out while processing')
  where status = 'processing' and started_at < now() - interval '10 minutes' and attempts >= 3;

  if exists (select 1 from public.note_jobs
             where status = 'processing' and started_at >= now() - interval '10 minutes')
     or exists (select 1 from public.note_sources
                where status = 'processing' and started_at >= now() - interval '10 minutes') then
    return;
  end if;

  return query
  update public.note_jobs j
  set status = 'processing', attempts = j.attempts + 1, started_at = now()
  where j.id = (select n.id from public.note_jobs n
                where n.status = 'pending' and n.attempts < 3
                order by n.created_at
                limit 1
                for update skip locked)
  returning j.*;
end;
$$;

revoke all on function public.claim_note_job() from public, anon, authenticated;
grant execute on function public.claim_note_job() to service_role;

create or replace function public.claim_note_source()
returns setof public.note_sources
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  update public.note_sources
  set status = 'pending'
  where status = 'processing' and started_at < now() - interval '10 minutes' and attempts < 3;

  update public.note_sources
  set status = 'failed', error = coalesce(error, 'Timed out while processing')
  where status = 'processing' and started_at < now() - interval '10 minutes' and attempts >= 3;

  if exists (select 1 from public.note_sources
             where status = 'processing' and started_at >= now() - interval '10 minutes')
     or exists (select 1 from public.note_jobs
                where status = 'processing' and started_at >= now() - interval '10 minutes') then
    return;
  end if;

  return query
  update public.note_sources s
  set status = 'processing', attempts = s.attempts + 1, started_at = now()
  where s.id = (select n.id from public.note_sources n
                where n.status = 'pending' and n.attempts < 3
                order by n.created_at
                limit 1
                for update skip locked)
  returning s.*;
end;
$$;

create or replace function public.kick_note_worker()
returns void
language plpgsql
security definer
set search_path to 'public', 'extensions', 'vault'
as $$
declare
  v_url text;
  v_secret text;
begin
  if not exists (select 1 from public.note_sources
                 where (status = 'pending' and attempts < 3)
                    or (status = 'processing' and started_at < now() - interval '10 minutes'))
     and not exists (select 1 from public.note_jobs
                     where (status = 'pending' and attempts < 3)
                        or (status = 'processing' and started_at < now() - interval '10 minutes')) then
    return;
  end if;

  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'note_worker_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'note_worker_secret';
  if v_url is null or v_secret is null then
    return;
  end if;

  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-worker-secret', v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 5000
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Admin tools
-- ---------------------------------------------------------------------------

create or replace function public.admin_set_contribution_hidden(p_contribution uuid, p_hidden boolean)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v public.note_contributions;
begin
  perform public.assert_admin();
  update public.note_contributions set hidden = p_hidden where id = p_contribution returning * into v;
  if v.id is null then
    raise exception 'Contribution not found';
  end if;
  if v.school_topic_id is not null then
    perform public.enqueue_note_job('rebuild_topic', v.school_course_id, v.school_topic_id, auth.uid());
  end if;
end;
$$;

create or replace function public.admin_set_topic_hidden(p_topic uuid, p_hidden boolean)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  perform public.assert_admin();
  update public.school_topics set hidden = p_hidden where id = p_topic;
  if not found then
    raise exception 'Topic not found';
  end if;
end;
$$;

create or replace function public.admin_queue_topic_rebuild(p_topic uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_course uuid;
begin
  perform public.assert_admin();
  select school_course_id into v_course from public.school_topics where id = p_topic;
  if v_course is null then
    raise exception 'Topic not found';
  end if;
  perform public.enqueue_note_job('rebuild_topic', v_course, p_topic, auth.uid());
end;
$$;

create or replace function public.admin_resolve_topic_reports(p_topic uuid, p_status text, p_note text default null)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  perform public.assert_admin();
  if p_status not in ('resolved', 'dismissed') then
    raise exception 'Status must be resolved or dismissed';
  end if;
  update public.content_reports
  set status = p_status,
      admin_note = nullif(btrim(coalesce(p_note, '')), ''),
      resolved_by = auth.uid(),
      resolved_at = now()
  where target_type = 'school_topic' and target_id = p_topic and status = 'open';
end;
$$;

create or replace function public.admin_merge_topics(p_from uuid, p_into uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_from_course uuid;
  v_into_course uuid;
begin
  perform public.assert_admin();
  select school_course_id into v_from_course from public.school_topics where id = p_from;
  select school_course_id into v_into_course from public.school_topics where id = p_into;
  if v_from_course is null or v_into_course is null or v_from_course <> v_into_course or p_from = p_into then
    raise exception 'Choose two different topics from the same course';
  end if;

  update public.note_contributions set school_topic_id = p_into where school_topic_id = p_from;

  update public.content_reports
  set status = 'resolved', admin_note = 'Topic merged into another topic',
      resolved_by = auth.uid(), resolved_at = now()
  where target_type = 'school_topic' and target_id = p_from and status = 'open';

  delete from public.school_topics where id = p_from;
  perform public.enqueue_note_job('rebuild_topic', v_into_course, p_into, auth.uid());
end;
$$;

create or replace function public.admin_queue_outline_backfill()
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  r record;
  n integer := 0;
begin
  perform public.assert_admin();
  for r in
    select id, school_course_id from public.school_topics
    where not hidden and jsonb_array_length(learning_objectives) = 0
  loop
    perform public.enqueue_note_job('backfill_outline', r.school_course_id, r.id, auth.uid());
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Students delete their own upload (the quota still counts it)
-- ---------------------------------------------------------------------------

do $$
declare c text;
begin
  select conname into c from pg_constraint
  where conrelid = 'public.note_sources'::regclass and contype = 'c'
    and pg_get_constraintdef(oid) like '%duplicate%';
  if c is not null then
    execute format('alter table public.note_sources drop constraint %I', c);
  end if;
end $$;

alter table public.note_sources add constraint note_sources_status_check
  check (status in ('pending', 'processing', 'done', 'failed', 'duplicate', 'deleted'));

drop policy if exists "users delete own note files" on storage.objects;
create policy "users delete own note files"
  on storage.objects for delete to authenticated
  using (bucket_id = 'note-uploads' and (storage.foldername(name))[1] = auth.uid()::text);

-- Returns the file path so the browser can remove the stored file.
create or replace function public.delete_my_upload(p_source uuid)
returns text
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_src public.note_sources;
  v_topic uuid;
  v_days integer;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;

  select * into v_src from public.note_sources
  where id = p_source and uploader_id = auth.uid()
  for update;
  if not found then
    raise exception 'Upload not found';
  end if;
  if v_src.status = 'processing' then
    raise exception 'This upload is being read right now. Please try again in a minute.';
  end if;
  if v_src.status = 'deleted' then
    return null;
  end if;

  for v_topic in
    select distinct school_topic_id from public.note_contributions
    where source_id = p_source and school_topic_id is not null
  loop
    perform public.enqueue_note_job('rebuild_topic', v_src.school_course_id, v_topic, auth.uid());
  end loop;
  delete from public.note_contributions where source_id = p_source;

  -- take back the premium days this upload earned (EXP is kept)
  select coalesce(sum(days), 0) into v_days
  from public.premium_grants
  where reference_id = p_source and reason = 'upload_reward';
  if v_days > 0 then
    perform public.grant_premium_days_internal(auth.uid(), -v_days, 'reversal', p_source);
  end if;

  update public.note_sources set status = 'deleted' where id = p_source;
  return v_src.storage_path;
end;
$$;

revoke all on function public.delete_my_upload(uuid) from public, anon;

-- ---------------------------------------------------------------------------
-- 6. Topic ratings
-- ---------------------------------------------------------------------------

create table if not exists public.school_topic_ratings (
  school_topic_id uuid not null references public.school_topics(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  stars smallint not null check (stars between 1 and 5),
  created_at timestamptz not null default now(),
  primary key (school_topic_id, profile_id)
);

alter table public.school_topic_ratings enable row level security;

drop policy if exists "view own topic ratings" on public.school_topic_ratings;
create policy "view own topic ratings"
  on public.school_topic_ratings for select to authenticated
  using (profile_id = auth.uid() or public.current_user_role() in ('admin', 'super_admin'));

create or replace function public.rate_school_topic(p_topic uuid, p_stars integer)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_course uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  if p_stars is null or p_stars not between 1 and 5 then
    raise exception 'Stars must be between 1 and 5';
  end if;
  if not public.is_active_user() then
    raise exception 'Your account cannot rate topics';
  end if;

  select st.school_course_id into v_course
  from public.school_topics st
  join public.school_courses sc on sc.id = st.school_course_id
  where st.id = p_topic and not st.hidden and sc.school_id = public.current_user_school_id();
  if v_course is null then
    raise exception 'Topic not found';
  end if;

  insert into public.school_topic_ratings (school_topic_id, profile_id, stars)
  values (p_topic, auth.uid(), p_stars)
  on conflict do nothing;
  if not found then
    raise exception 'You have already rated this topic';
  end if;
end;
$$;

revoke all on function public.rate_school_topic(uuid, integer) from public, anon;

create or replace function public.school_topic_rating_summary(p_course uuid)
returns table (topic_id uuid, avg_rating numeric, rating_count bigint, my_rating smallint)
language sql
stable
security definer
set search_path to 'public'
as $$
  select st.id,
         round(avg(r.stars)::numeric, 1),
         count(r.stars),
         max(case when r.profile_id = auth.uid() then r.stars end)
  from public.school_topics st
  join public.school_courses sc on sc.id = st.school_course_id
  left join public.school_topic_ratings r on r.school_topic_id = st.id
  where st.school_course_id = p_course
    and not st.hidden
    and sc.school_id = public.current_user_school_id()
  group by st.id;
$$;

revoke all on function public.school_topic_rating_summary(uuid) from public, anon;

create or replace function public.admin_low_rated_school_topics()
returns table (topic_id uuid, title text, school_course_id uuid, course_code text,
               avg_rating numeric, rating_count bigint, hidden boolean)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
begin
  perform public.assert_admin();
  return query
  select st.id, st.title, st.school_course_id, sc.code,
         round(avg(r.stars)::numeric, 1), count(r.stars), st.hidden
  from public.school_topics st
  join public.school_courses sc on sc.id = st.school_course_id
  join public.school_topic_ratings r on r.school_topic_id = st.id
  group by st.id, st.title, st.school_course_id, sc.code, st.hidden
  having count(r.stars) >= 5 and avg(r.stars) < 2.5
  order by avg(r.stars);
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Who may call what: admin tools need a login, internals stay server-only
-- ---------------------------------------------------------------------------

revoke all on function public.admin_set_contribution_hidden(uuid, boolean) from public, anon;
revoke all on function public.admin_set_topic_hidden(uuid, boolean) from public, anon;
revoke all on function public.admin_queue_topic_rebuild(uuid) from public, anon;
revoke all on function public.admin_resolve_topic_reports(uuid, text, text) from public, anon;
revoke all on function public.admin_merge_topics(uuid, uuid) from public, anon;
revoke all on function public.admin_queue_outline_backfill() from public, anon;
revoke all on function public.admin_low_rated_school_topics() from public, anon;
revoke all on function public.is_paid_premium() from public, anon;

revoke all on function public.grant_premium_days_internal(uuid, integer, text, uuid) from public, anon, authenticated;
grant execute on function public.grant_premium_days_internal(uuid, integer, text, uuid) to service_role;
revoke all on function public.claim_note_source() from public, anon, authenticated;
grant execute on function public.claim_note_source() to service_role;
revoke all on function public.kick_note_worker() from public, anon, authenticated;
