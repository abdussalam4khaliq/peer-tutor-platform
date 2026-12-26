-- 42_planner_videos_reminders.sql
-- Batch 2 of the student-requested features.
--
--   * Study planner: a plan per course (exam date, study days, minutes per day) that schedules
--     study, test, flashcard and revision tasks. No AI involved, so it costs nothing to run.
--   * Reminders: an hourly job adds a notification (delivered as web push by your existing
--     push pipeline) at the hour each student chose.
--   * Video links: students add YouTube links under a topic; reports hide a video automatically.
--   * Switches off three tutor-era scheduled jobs that no longer apply.
--
-- Run this BEFORE deploying the new site files.

-- ---------------------------------------------------------------------------
-- 1. Notification type for reminders
-- ---------------------------------------------------------------------------

do $$
declare c text;
begin
  select conname into c from pg_constraint
  where conrelid = 'public.notifications'::regclass and contype = 'c'
    and pg_get_constraintdef(oid) like '%quiz_to_mark%';
  if c is not null then
    execute format('alter table public.notifications drop constraint %I', c);
  end if;
end $$;

alter table public.notifications add constraint notifications_type_check check (type = any (array[
  'course_request', 'forum_reply', 'league_change', 'missed_posting_day', 'new_topic',
  'payment', 'quiz_closing', 'quiz_new', 'quiz_open', 'quiz_results', 'quiz_to_mark',
  'quota_not_met', 'structure_request', 'topic_flagged', 'trial_ending',
  'tutor_application', 'withdrawal',
  'note_ready', 'note_failed', 'premium_granted', 'study_reminder']));

-- ---------------------------------------------------------------------------
-- 2. Study planner tables
-- ---------------------------------------------------------------------------

create table if not exists public.study_plans (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  school_course_id uuid not null references public.school_courses(id) on delete cascade,
  exam_date date not null,
  study_days smallint[] not null default '{1,2,3,4,5,6}',
  minutes_per_day integer not null check (minutes_per_day between 15 and 240),
  reminder_hour smallint check (reminder_hour between 0 and 23),
  last_reminded_on date,
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists study_plans_one_active_per_course
  on public.study_plans (profile_id, school_course_id) where status = 'active';

create table if not exists public.study_tasks (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.study_plans(id) on delete cascade,
  due_date date not null,
  kind text not null check (kind in ('study', 'revise', 'test', 'flashcards', 'exam_eve')),
  school_topic_id uuid references public.school_topics(id) on delete cascade,
  minutes integer not null check (minutes > 0),
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists study_tasks_plan_idx on public.study_tasks (plan_id, due_date);

alter table public.study_plans enable row level security;
alter table public.study_tasks enable row level security;

drop policy if exists "view own study plans" on public.study_plans;
create policy "view own study plans"
  on public.study_plans for select to authenticated
  using (profile_id = auth.uid());

drop policy if exists "view own study tasks" on public.study_tasks;
create policy "view own study tasks"
  on public.study_tasks for select to authenticated
  using (exists (select 1 from public.study_plans p where p.id = study_tasks.plan_id and p.profile_id = auth.uid()));

-- ---------------------------------------------------------------------------
-- 3. The plan generator
--    Puts topics you have not passed first (study or revise, then a test), then rounds of revision
--    and flashcards, and a light review the day before the exam. Tasks you already ticked off stay.
-- ---------------------------------------------------------------------------

create or replace function public.generate_study_plan(p_plan uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  p public.study_plans;
  v_today date := (now() at time zone 'Africa/Lagos')::date;
  v_days date[] := '{}';
  d date;
  r record;
  v_kinds text[] := '{}';
  v_topics uuid[] := '{}';
  v_mins integer[] := '{}';
  v_n integer;
  v_capacity integer;
  v_queued integer := 0;
  v_round integer := 0;
  v_i integer := 1;
  v_day_count integer;
  v_day_idx integer;
  v_left integer;
  v_inserted integer := 0;
  v_eve_day date;
  v_has_topics boolean := false;
begin
  select * into p from public.study_plans
  where id = p_plan and profile_id = auth.uid() and status = 'active';
  if not found then
    raise exception 'Plan not found';
  end if;
  if p.exam_date <= v_today then
    raise exception 'Choose an exam date in the future';
  end if;

  -- days you can study: from today until the day before the exam
  for d in select generate_series(v_today, least(p.exam_date - 1, v_today + 180), interval '1 day')::date loop
    if extract(isodow from d)::integer = any (p.study_days::integer[]) then
      v_days := v_days || d;
    end if;
  end loop;
  v_day_count := coalesce(array_length(v_days, 1), 0);
  if v_day_count = 0 then
    raise exception 'There are no study days before your exam. Pick more days or a later exam date.';
  end if;

  delete from public.study_tasks where plan_id = p.id and done_at is null and due_date >= v_today;

  -- the day before the exam is kept for a light review (when there is more than one study day)
  if v_day_count >= 2 then
    v_eve_day := v_days[v_day_count];
  end if;
  v_capacity := p.minutes_per_day * (v_day_count - case when v_eve_day is not null then 1 else 0 end);

  -- 1. learning queue: topics not passed yet, in course order
  for r in
    select st.id, st.order_index,
           coalesce(max(a.score_percent), -1) as best,
           coalesce(bool_or(a.passed), false) as passed
    from public.school_topics st
    left join public.school_test_attempts a
      on a.school_topic_id = st.id and a.profile_id = p.profile_id and a.status = 'submitted'
    where st.school_course_id = p.school_course_id and not st.hidden
    group by st.id, st.order_index
    order by st.order_index
  loop
    v_has_topics := true;
    if not r.passed then
      v_kinds := v_kinds || (case when r.best < 0 then 'study' else 'revise' end);
      v_topics := v_topics || r.id;
      v_mins := v_mins || (case when r.best < 0 then 25 else 20 end);
      v_kinds := v_kinds || 'test';
      v_topics := v_topics || r.id;
      v_mins := v_mins || 10;
      v_queued := v_queued + (case when r.best < 0 then 35 else 30 end);
    end if;
  end loop;

  if not v_has_topics then
    raise exception 'This course has no notes yet. Add notes or wait for your classmates, then make a plan.';
  end if;

  -- 2. revision rounds: weakest topics first, until the days are full
  while v_queued < v_capacity and v_round < 8 loop
    v_round := v_round + 1;
    for r in
      select st.id,
             coalesce(max(a.score_percent), -1) as best,
             coalesce(bool_or(a.passed), false) as passed
      from public.school_topics st
      left join public.school_test_attempts a
        on a.school_topic_id = st.id and a.profile_id = p.profile_id and a.status = 'submitted'
      where st.school_course_id = p.school_course_id and not st.hidden
      group by st.id
      order by coalesce(max(a.score_percent), -1), st.id
    loop
      exit when v_queued >= v_capacity;
      if not r.passed then
        v_kinds := v_kinds || 'revise';
        v_topics := v_topics || r.id;
        v_mins := v_mins || 15;
        v_queued := v_queued + 15;
      end if;
      v_kinds := v_kinds || 'flashcards';
      v_topics := v_topics || r.id;
      v_mins := v_mins || 10;
      v_queued := v_queued + 10;
    end loop;
  end loop;

  v_n := coalesce(array_length(v_kinds, 1), 0);

  -- 3. fill the days in order, never more than minutes_per_day (a day always gets at least one task)
  for v_day_idx in 1 .. v_day_count loop
    exit when v_i > v_n;
    d := v_days[v_day_idx];
    if v_eve_day is not null and d = v_eve_day then
      continue;
    end if;
    v_left := p.minutes_per_day;
    while v_i <= v_n and (v_mins[v_i] <= v_left or v_left = p.minutes_per_day) loop
      insert into public.study_tasks (plan_id, due_date, kind, school_topic_id, minutes)
      values (p.id, d, v_kinds[v_i], v_topics[v_i], v_mins[v_i]);
      v_left := v_left - v_mins[v_i];
      v_inserted := v_inserted + 1;
      v_i := v_i + 1;
    end loop;
  end loop;

  if v_eve_day is not null then
    insert into public.study_tasks (plan_id, due_date, kind, school_topic_id, minutes)
    values (p.id, v_eve_day, 'exam_eve', null, least(p.minutes_per_day, 30));
    v_inserted := v_inserted + 1;
  end if;

  update public.study_plans set updated_at = now() where id = p.id;

  return jsonb_build_object(
    'study_days', v_day_count,
    'tasks', v_inserted,
    'not_scheduled', greatest(v_n - (v_i - 1), 0)
  );
end;
$$;

create or replace function public.create_study_plan(
  p_course uuid, p_exam_date date, p_days integer[], p_minutes integer, p_reminder_hour integer default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_today date := (now() at time zone 'Africa/Lagos')::date;
  v_plan uuid;
  v_result jsonb;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  if not public.is_active_user() then
    raise exception 'Your account cannot make plans';
  end if;
  if not exists (select 1 from public.school_courses
                 where id = p_course and school_id = public.current_user_school_id()) then
    raise exception 'Choose a course from your own school';
  end if;
  if p_exam_date is null or p_exam_date <= v_today or p_exam_date > v_today + 366 then
    raise exception 'Choose an exam date between tomorrow and a year from now';
  end if;
  if p_days is null or array_length(p_days, 1) is null
     or exists (select 1 from unnest(p_days) x where x < 1 or x > 7) then
    raise exception 'Choose at least one study day';
  end if;
  if p_minutes is null or p_minutes < 15 or p_minutes > 240 then
    raise exception 'Choose between 15 and 240 minutes a day';
  end if;
  if p_reminder_hour is not null and (p_reminder_hour < 0 or p_reminder_hour > 23) then
    raise exception 'Invalid reminder time';
  end if;

  update public.study_plans set status = 'archived', updated_at = now()
  where profile_id = auth.uid() and school_course_id = p_course and status = 'active';

  insert into public.study_plans (profile_id, school_course_id, exam_date, study_days, minutes_per_day, reminder_hour)
  values (auth.uid(), p_course, p_exam_date, (select array_agg(distinct x)::smallint[] from unnest(p_days) x),
          p_minutes, p_reminder_hour)
  returning id into v_plan;

  begin
    v_result := public.generate_study_plan(v_plan);
  exception when others then
    -- a plan with no tasks is useless: remove it and tell the student why
    delete from public.study_plans where id = v_plan;
    raise;
  end;

  return v_result || jsonb_build_object('plan_id', v_plan);
end;
$$;

create or replace function public.archive_study_plan(p_plan uuid)
returns void
language sql
security definer
set search_path to 'public'
as $$
  update public.study_plans set status = 'archived', updated_at = now()
  where id = p_plan and profile_id = auth.uid();
$$;

create or replace function public.set_study_task_done(p_task uuid, p_done boolean)
returns void
language sql
security definer
set search_path to 'public'
as $$
  update public.study_tasks t
  set done_at = case when p_done then now() else null end
  from public.study_plans p
  where t.id = p_task and p.id = t.plan_id and p.profile_id = auth.uid();
$$;

create or replace function public.set_study_reminder(p_plan uuid, p_hour integer)
returns void
language sql
security definer
set search_path to 'public'
as $$
  update public.study_plans
  set reminder_hour = case when p_hour between 0 and 23 then p_hour else null end,
      last_reminded_on = null, updated_at = now()
  where id = p_plan and profile_id = auth.uid();
$$;

revoke all on function public.generate_study_plan(uuid) from public, anon;
revoke all on function public.create_study_plan(uuid, date, integer[], integer, integer) from public, anon;
revoke all on function public.archive_study_plan(uuid) from public, anon;
revoke all on function public.set_study_task_done(uuid, boolean) from public, anon;
revoke all on function public.set_study_reminder(uuid, integer) from public, anon;

-- ---------------------------------------------------------------------------
-- 4. Tests and flashcards tick off their planner tasks by themselves
-- ---------------------------------------------------------------------------

create or replace function public.complete_planner_test_task()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if new.status = 'submitted' and (tg_op = 'INSERT' or old.status is distinct from 'submitted') then
    update public.study_tasks t
    set done_at = now()
    from public.study_plans p
    where t.plan_id = p.id and p.profile_id = new.profile_id and p.status = 'active'
      and t.kind = 'test' and t.school_topic_id = new.school_topic_id and t.done_at is null
      and t.due_date <= (now() at time zone 'Africa/Lagos')::date + 1;
  end if;
  return new;
end;
$$;

drop trigger if exists complete_planner_test_task on public.school_test_attempts;
create trigger complete_planner_test_task
  after insert or update of status on public.school_test_attempts
  for each row execute function public.complete_planner_test_task();

create or replace function public.complete_planner_flashcard_task()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_topic uuid;
  v_today date := (now() at time zone 'Africa/Lagos')::date;
  v_reviewed integer;
begin
  select school_topic_id into v_topic from public.school_topic_flashcards where id = new.flashcard_id;
  if v_topic is null then
    return new;
  end if;

  select count(*) into v_reviewed
  from public.flashcard_progress fp
  join public.school_topic_flashcards f on f.id = fp.flashcard_id
  where fp.profile_id = new.profile_id and f.school_topic_id = v_topic
    and (fp.last_reviewed_at at time zone 'Africa/Lagos')::date = v_today;

  if v_reviewed >= 5 then
    update public.study_tasks t
    set done_at = now()
    from public.study_plans p
    where t.plan_id = p.id and p.profile_id = new.profile_id and p.status = 'active'
      and t.kind = 'flashcards' and t.school_topic_id = v_topic and t.done_at is null
      and t.due_date <= v_today + 1;
  end if;
  return new;
end;
$$;

drop trigger if exists complete_planner_flashcard_task on public.flashcard_progress;
create trigger complete_planner_flashcard_task
  after insert or update on public.flashcard_progress
  for each row execute function public.complete_planner_flashcard_task();

-- ---------------------------------------------------------------------------
-- 5. Reminders: run every hour; each student gets one at the hour they chose
-- ---------------------------------------------------------------------------

create or replace function public.send_study_reminders()
returns integer
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_today date := (now() at time zone 'Africa/Lagos')::date;
  v_hour integer := extract(hour from (now() at time zone 'Africa/Lagos'))::integer;
  r record;
  v_today_n integer;
  v_today_min integer;
  v_overdue integer;
  v_days_left integer;
  v_sent integer := 0;
  v_body text;
begin
  -- plans whose exam has passed are finished
  update public.study_plans set status = 'archived' where status = 'active' and exam_date < v_today;

  for r in
    select p.id, p.profile_id, p.exam_date, sc.code
    from public.study_plans p
    join public.school_courses sc on sc.id = p.school_course_id
    where p.status = 'active' and p.reminder_hour = v_hour
      and p.last_reminded_on is distinct from v_today
  loop
    select count(*), coalesce(sum(minutes), 0) into v_today_n, v_today_min
    from public.study_tasks where plan_id = r.id and due_date = v_today and done_at is null;
    select count(*) into v_overdue
    from public.study_tasks where plan_id = r.id and due_date < v_today and done_at is null;
    v_days_left := r.exam_date - v_today;

    if v_today_n > 0 or v_overdue > 0 then
      v_body := case when v_today_n > 0
                     then format('%s task%s today for %s (about %s min).', v_today_n, case when v_today_n = 1 then '' else 's' end, r.code, v_today_min)
                     else format('You have tasks waiting for %s.', r.code) end
                || case when v_overdue > 0 then format(' %s earlier task%s still open.', v_overdue, case when v_overdue = 1 then '' else 's' end) else '' end
                || format(' Exam in %s day%s.', v_days_left, case when v_days_left = 1 then '' else 's' end);
      perform public.notify(r.profile_id, 'study_reminder', 'Your study plan for today', v_body, '/planner');
      v_sent := v_sent + 1;
    end if;

    update public.study_plans set last_reminded_on = v_today where id = r.id;
  end loop;

  return v_sent;
end;
$$;

revoke all on function public.send_study_reminders() from public, anon, authenticated;

select cron.schedule('hourly-study-reminders', '0 * * * *', $$select public.send_study_reminders();$$);

-- ---------------------------------------------------------------------------
-- 6. Retire three tutor-era scheduled jobs (their functions stay in the database)
-- ---------------------------------------------------------------------------

do $$
begin
  perform cron.unschedule(jobname) from cron.job
  where jobname in ('daily-compliance-check', 'daily-trial-reminders', 'weekly-tutor-league-cycle');
end $$;

-- ---------------------------------------------------------------------------
-- 7. Video links under topics (YouTube only; reports hide a video automatically)
-- ---------------------------------------------------------------------------

create table if not exists public.school_topic_videos (
  id uuid primary key default gen_random_uuid(),
  school_topic_id uuid not null references public.school_topics(id) on delete cascade,
  youtube_id text not null check (youtube_id ~ '^[A-Za-z0-9_-]{11}$'),
  title text not null check (char_length(btrim(title)) between 3 and 120),
  added_by uuid references public.profiles(id) on delete set null,
  hidden boolean not null default false,
  report_count integer not null default 0,
  created_at timestamptz not null default now(),
  unique (school_topic_id, youtube_id)
);
create index if not exists school_topic_videos_topic_idx on public.school_topic_videos (school_topic_id);

alter table public.school_topic_videos enable row level security;

drop policy if exists "view videos of own school topics" on public.school_topic_videos;
create policy "view videos of own school topics"
  on public.school_topic_videos for select to authenticated
  using ((not hidden and exists (select 1 from public.school_topics st
                                 join public.school_courses sc on sc.id = st.school_course_id
                                 where st.id = school_topic_videos.school_topic_id
                                   and not st.hidden
                                   and sc.school_id = public.current_user_school_id()))
         or added_by = auth.uid()
         or public.current_user_role() in ('admin', 'super_admin'));

create or replace function public.add_topic_video(p_topic uuid, p_url text, p_title text)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid := auth.uid();
  v_ytid text;
  v_title text := btrim(coalesce(p_title, ''));
  v_new uuid;
begin
  if v_uid is null then
    raise exception 'Not signed in';
  end if;
  if not public.is_active_user() then
    raise exception 'Your account cannot add videos';
  end if;

  if not exists (select 1 from public.school_topics st
                 join public.school_courses sc on sc.id = st.school_course_id
                 where st.id = p_topic and not st.hidden and sc.school_id = public.current_user_school_id()) then
    raise exception 'Topic not found';
  end if;

  v_ytid := substring(coalesce(p_url, '') from '(?:youtu\.be/|youtube(?:-nocookie)?\.com/(?:watch\?(?:[^#]*&)?v=|embed/|shorts/|live/))([A-Za-z0-9_-]{11})');
  if v_ytid is null then
    raise exception 'Paste a YouTube link, for example https://www.youtube.com/watch?v=...';
  end if;
  if char_length(v_title) < 3 or char_length(v_title) > 120 then
    raise exception 'Give the video a short title (3 to 120 characters)';
  end if;
  if (select count(*) from public.school_topic_videos where school_topic_id = p_topic and not hidden) >= 5 then
    raise exception 'This topic already has 5 videos';
  end if;
  if (select count(*) from public.school_topic_videos
      where added_by = v_uid and created_at > now() - interval '1 day') >= 10 then
    raise exception 'You have added a lot of videos today. Please try again tomorrow.';
  end if;

  insert into public.school_topic_videos (school_topic_id, youtube_id, title, added_by)
  values (p_topic, v_ytid, v_title, v_uid)
  returning id into v_new;
  return v_new;
exception when unique_violation then
  raise exception 'That video is already on this topic';
end;
$$;

create or replace function public.delete_my_video(p_video uuid)
returns void
language sql
security definer
set search_path to 'public'
as $$
  delete from public.school_topic_videos
  where id = p_video and (added_by = auth.uid() or public.current_user_role() in ('admin', 'super_admin'));
$$;

create or replace function public.admin_set_video_hidden(p_video uuid, p_hidden boolean)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  perform public.assert_admin();
  update public.school_topic_videos
  set hidden = p_hidden, report_count = case when p_hidden then report_count else 0 end
  where id = p_video;
end;
$$;

revoke all on function public.add_topic_video(uuid, text, text) from public, anon;
revoke all on function public.delete_my_video(uuid) from public, anon;
revoke all on function public.admin_set_video_hidden(uuid, boolean) from public, anon;

-- reports can now point at a video
do $$
declare c text;
begin
  select conname into c from pg_constraint
  where conrelid = 'public.content_reports'::regclass and contype = 'c'
    and pg_get_constraintdef(oid) like '%global_topic%';
  if c is not null then
    execute format('alter table public.content_reports drop constraint %I', c);
  end if;
end $$;

alter table public.content_reports add constraint content_reports_target_type_check
  check (target_type in ('contribution', 'school_topic', 'global_topic', 'video'));


-- reports on videos hide them after enough different students report them
create or replace function public.apply_content_report()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare
  v_threshold integer;
begin
  select report_hide_threshold into v_threshold from public.site_settings where id;

  if new.target_type = 'contribution' then
    update public.note_contributions
    set report_count = report_count + 1,
        hidden = hidden or (report_count + 1 >= coalesce(v_threshold, 3))
    where id = new.target_id;

    -- if it just got hidden, flag its topics so the nightly job rebuilds them without it
    update public.school_topics st set dirty = true
    from public.note_contributions nc
    where nc.id = new.target_id and nc.hidden and st.id = nc.school_topic_id;

    update public.global_topics gt set dirty = true
    from public.note_contributions nc
    where nc.id = new.target_id and nc.hidden and gt.id = nc.global_topic_id;

  elsif new.target_type = 'video' then
    update public.school_topic_videos
    set report_count = report_count + 1,
        hidden = hidden or (report_count + 1 >= coalesce(v_threshold, 3))
    where id = new.target_id;
  end if;
  return new;
end;
$$;
