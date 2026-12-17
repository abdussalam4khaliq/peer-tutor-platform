-- 37_school_tests.sql
-- Tests, practice questions and corrections on school notes.
--
--   * AI writes a bank of ~20 multiple-choice questions per topic (background job, made the
--     first time someone opens the test, refreshed when the notes change a lot)
--   * a test draws 10 of them, preferring questions the student has not seen
--   * answers never reach the browser before submitting (answer keys live in a table clients can't read)
--   * same rules as the tutor tests: 80% to pass, EXP per correct answer (x0.2 after a first pass),
--     at most 5 attempts per hour
--   * FREE: one attempt per topic, with the correct answers and explanations afterwards
--     PREMIUM (paid or earned days): unlimited retakes with fresh questions + a personal AI review
--
-- Run this BEFORE deploying the new site files and the new Edge Function.

-- ---------------------------------------------------------------------------
-- 1. Settings and topic bookkeeping
-- ---------------------------------------------------------------------------

alter table public.site_settings
  add column if not exists school_test_questions integer not null default 10
    check (school_test_questions between 3 and 30),
  add column if not exists school_test_pass_percent integer not null default 80
    check (school_test_pass_percent between 1 and 100),
  add column if not exists school_test_exp_per_question integer not null default 2
    check (school_test_exp_per_question >= 0);

alter table public.school_topics
  add column if not exists questions_generated_at timestamptz,
  add column if not exists questions_for_count integer not null default 0;

-- ---------------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------------

create table if not exists public.school_topic_questions (
  id uuid primary key default gen_random_uuid(),
  school_topic_id uuid not null references public.school_topics(id) on delete cascade,
  question text not null check (char_length(btrim(question)) between 5 and 500),
  options jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) = 4),
  correct_index smallint not null check (correct_index between 0 and 3),
  explanation text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists school_topic_questions_topic_idx
  on public.school_topic_questions (school_topic_id) where active;

create table if not exists public.school_test_attempts (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  school_topic_id uuid not null references public.school_topics(id) on delete cascade,
  questions jsonb not null,               -- what the student sees: [{id, question, options}]
  answers jsonb,                          -- what the student picked: [index | null]
  results jsonb,                          -- filled at submit: [{..., selected, correct_index, correct, explanation}]
  total integer not null,
  correct_count integer,
  score_percent numeric(5, 1),
  passed boolean not null default false,
  earned_exp integer not null default 0,
  status text not null default 'in_progress' check (status in ('in_progress', 'submitted')),
  ai_review jsonb,                        -- premium: {summary, revise:[{focus, tip}]}
  started_at timestamptz not null default now(),
  submitted_at timestamptz
);
create index if not exists school_test_attempts_student_idx
  on public.school_test_attempts (profile_id, school_topic_id, started_at desc);

-- the answer key for an attempt; no policy exists, so only server-side functions can read it
create table if not exists public.school_test_attempt_keys (
  attempt_id uuid primary key references public.school_test_attempts(id) on delete cascade,
  answer_key jsonb not null               -- [{id, correct_index, explanation}] in the same order as questions
);

alter table public.school_topic_questions enable row level security;
alter table public.school_test_attempts enable row level security;
alter table public.school_test_attempt_keys enable row level security;

drop policy if exists "admins view question bank" on public.school_topic_questions;
create policy "admins view question bank"
  on public.school_topic_questions for select to authenticated
  using (public.current_user_role() in ('admin', 'super_admin'));

drop policy if exists "view own school test attempts" on public.school_test_attempts;
create policy "view own school test attempts"
  on public.school_test_attempts for select to authenticated
  using (profile_id = auth.uid() or public.current_user_role() in ('admin', 'super_admin'));

-- ---------------------------------------------------------------------------
-- 3. Background jobs: two new kinds, and jobs that belong to one attempt
-- ---------------------------------------------------------------------------

alter table public.note_jobs
  add column if not exists attempt_id uuid references public.school_test_attempts(id) on delete cascade;

do $$
declare c text;
begin
  select conname into c from pg_constraint
  where conrelid = 'public.note_jobs'::regclass and contype = 'c'
    and pg_get_constraintdef(oid) like '%rebuild_topic%';
  if c is not null then
    execute format('alter table public.note_jobs drop constraint %I', c);
  end if;
end $$;

alter table public.note_jobs add constraint note_jobs_kind_check
  check (kind in ('rebuild_topic', 'reorder_course', 'backfill_outline', 'generate_questions', 'review_attempt'));

-- one waiting job per (kind, attempt-or-topic-or-course)
drop index if exists public.note_jobs_pending_dedupe;
create unique index note_jobs_pending_dedupe
  on public.note_jobs (kind, (coalesce(attempt_id, school_topic_id, school_course_id)))
  where status = 'pending';

drop function if exists public.enqueue_note_job(text, uuid, uuid, uuid);

create or replace function public.enqueue_note_job(
  p_kind text, p_course uuid, p_topic uuid default null, p_by uuid default null, p_attempt uuid default null)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  insert into public.note_jobs (kind, school_course_id, school_topic_id, created_by, attempt_id)
  values (p_kind, p_course, p_topic, p_by, p_attempt)
  on conflict (kind, (coalesce(attempt_id, school_topic_id, school_course_id))) where status = 'pending'
  do nothing;
end;
$$;

revoke all on function public.enqueue_note_job(text, uuid, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.enqueue_note_job(text, uuid, uuid, uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Start a test
--    returns {status: 'ready', attempt_id, questions} | {status: 'preparing'} | {status: 'unavailable'}
-- ---------------------------------------------------------------------------

create or replace function public.start_school_test(p_topic uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid := auth.uid();
  v_topic public.school_topics;
  v_attempt public.school_test_attempts;
  v_premium boolean;
  v_bank integer;
  v_n integer;
  v_seen uuid[];
  v_questions jsonb;
  v_key jsonb;
begin
  if v_uid is null then
    raise exception 'Not signed in';
  end if;
  if not public.is_active_user() then
    raise exception 'Your account cannot take tests';
  end if;

  select st.* into v_topic
  from public.school_topics st
  join public.school_courses sc on sc.id = st.school_course_id
  where st.id = p_topic and not st.hidden and sc.school_id = public.current_user_school_id();
  if not found then
    raise exception 'Topic not found';
  end if;

  v_premium := public.is_premium();

  -- pick up an unfinished test where the student left off
  select * into v_attempt
  from public.school_test_attempts
  where profile_id = v_uid and school_topic_id = p_topic
    and status = 'in_progress' and started_at > now() - interval '3 hours'
  order by started_at desc
  limit 1;
  if found then
    return jsonb_build_object('status', 'ready', 'attempt_id', v_attempt.id, 'questions', v_attempt.questions);
  end if;

  -- free accounts: one finished attempt per topic
  if not v_premium and exists (
    select 1 from public.school_test_attempts
    where profile_id = v_uid and school_topic_id = p_topic and status = 'submitted'
  ) then
    raise exception 'Free accounts get one attempt per topic. Premium lets you retake tests with fresh questions.';
  end if;

  if (select count(*) from public.school_test_attempts
      where profile_id = v_uid and school_topic_id = p_topic
        and started_at > now() - interval '1 hour') >= 5 then
    raise exception 'Too many attempts. Please wait before trying again.';
  end if;

  select count(*) into v_bank
  from public.school_topic_questions where school_topic_id = p_topic and active;

  if v_bank < 3 then
    -- no questions yet: ask for them, unless generating recently failed
    if exists (select 1 from public.note_jobs
               where kind = 'generate_questions' and school_topic_id = p_topic
                 and status = 'failed' and processed_at > now() - interval '30 minutes') then
      return jsonb_build_object('status', 'unavailable');
    end if;
    perform public.enqueue_note_job('generate_questions', v_topic.school_course_id, p_topic, v_uid);
    return jsonb_build_object('status', 'preparing');
  end if;

  -- the notes changed a lot since the questions were written: refresh them for next time
  if v_topic.contribution_count - v_topic.questions_for_count >= 3 then
    perform public.enqueue_note_job('generate_questions', v_topic.school_course_id, p_topic, v_uid);
  end if;

  select school_test_questions into v_n from public.site_settings where id;

  -- questions this student has already answered come last
  select coalesce(array_agg(distinct (q ->> 'id')::uuid), '{}') into v_seen
  from public.school_test_attempts a, jsonb_array_elements(a.questions) q
  where a.profile_id = v_uid and a.school_topic_id = p_topic and a.status = 'submitted';

  with ranked as (
    select q.id, q.question, q.options, q.correct_index, q.explanation,
           row_number() over (order by (q.id = any(v_seen)), random()) as pos
    from public.school_topic_questions q
    where q.school_topic_id = p_topic and q.active
  ),
  picked as (select * from ranked where pos <= coalesce(v_n, 10))
  select jsonb_agg(jsonb_build_object('id', id, 'question', question, 'options', options) order by pos),
         jsonb_agg(jsonb_build_object('id', id, 'correct_index', correct_index, 'explanation', explanation) order by pos)
  into v_questions, v_key
  from picked;

  insert into public.school_test_attempts (profile_id, school_topic_id, questions, total)
  values (v_uid, p_topic, v_questions, jsonb_array_length(v_questions))
  returning * into v_attempt;

  insert into public.school_test_attempt_keys (attempt_id, answer_key) values (v_attempt.id, v_key);

  return jsonb_build_object('status', 'ready', 'attempt_id', v_attempt.id, 'questions', v_questions);
end;
$$;

revoke all on function public.start_school_test(uuid) from public, anon;

-- ---------------------------------------------------------------------------
-- 5. Submit and grade a test
-- ---------------------------------------------------------------------------

create or replace function public.submit_school_test(p_attempt uuid, p_answers jsonb)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid := auth.uid();
  v_att public.school_test_attempts;
  v_key jsonb;
  v_pass integer;
  v_exp_per integer;
  v_results jsonb := '[]'::jsonb;
  v_correct integer := 0;
  v_percent numeric;
  v_passed boolean;
  v_had_prior boolean;
  v_earned integer := 0;
  v_course uuid;
  v_streak integer;
  i integer;
  v_sel integer;
  v_right integer;
  q jsonb;
  k jsonb;
begin
  if v_uid is null then
    raise exception 'Not signed in';
  end if;

  select * into v_att from public.school_test_attempts
  where id = p_attempt and profile_id = v_uid
  for update;
  if not found then
    raise exception 'Test not found';
  end if;
  if v_att.status <> 'in_progress' then
    raise exception 'This test was already submitted';
  end if;
  if jsonb_typeof(p_answers) <> 'array' or jsonb_array_length(p_answers) <> v_att.total then
    raise exception 'Please answer every question';
  end if;

  select answer_key into v_key from public.school_test_attempt_keys where attempt_id = p_attempt;
  select school_test_pass_percent, school_test_exp_per_question
  into v_pass, v_exp_per from public.site_settings where id;

  for i in 0 .. v_att.total - 1 loop
    q := v_att.questions -> i;
    k := v_key -> i;
    v_right := (k ->> 'correct_index')::integer;
    v_sel := case when jsonb_typeof(p_answers -> i) = 'number' then (p_answers ->> i)::integer else null end;

    if v_sel is not null and v_sel = v_right then
      v_correct := v_correct + 1;
    end if;

    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'id', q ->> 'id',
      'question', q ->> 'question',
      'options', q -> 'options',
      'selected', v_sel,
      'correct_index', v_right,
      'correct', (v_sel is not null and v_sel = v_right),
      'explanation', k ->> 'explanation'
    ));
  end loop;

  v_percent := round(v_correct::numeric / v_att.total * 100, 1);
  v_passed := v_percent >= coalesce(v_pass, 80);

  select exists (
    select 1 from public.school_test_attempts
    where profile_id = v_uid and school_topic_id = v_att.school_topic_id
      and status = 'submitted' and passed
  ) into v_had_prior;

  -- same rule as the tutor tests: a topic you already passed pays a fifth
  v_earned := round(v_correct * coalesce(v_exp_per, 0) * (case when v_had_prior then 0.2 else 1 end));

  update public.school_test_attempts
  set answers = p_answers, results = v_results, correct_count = v_correct,
      score_percent = v_percent, passed = v_passed, earned_exp = v_earned,
      status = 'submitted', submitted_at = now()
  where id = p_attempt;

  if v_earned > 0 then
    insert into public.student_stats (student_id, total_exp, period_exp)
    values (v_uid, v_earned, v_earned)
    on conflict (student_id) do update
      set total_exp = student_stats.total_exp + v_earned,
          period_exp = student_stats.period_exp + v_earned;

    insert into public.exp_ledger (profile_id, amount, source) values (v_uid, v_earned, 'test');
  end if;

  perform public.bump_student_streak(v_uid, current_date);
  select current_streak into v_streak from public.student_stats where student_id = v_uid;

  -- premium: queue the personal AI review when there is something to review
  if v_correct < v_att.total and public.is_premium() then
    select school_course_id into v_course from public.school_topics where id = v_att.school_topic_id;
    if v_course is not null then
      perform public.enqueue_note_job('review_attempt', v_course, v_att.school_topic_id, v_uid, p_attempt);
    end if;
  end if;

  return jsonb_build_object(
    'score_percent', v_percent,
    'passed', v_passed,
    'correct_count', v_correct,
    'total', v_att.total,
    'earned_exp', v_earned,
    'reduced', v_had_prior,
    'current_streak', coalesce(v_streak, 0),
    'results', v_results
  );
end;
$$;

revoke all on function public.submit_school_test(uuid, jsonb) from public, anon;

-- ---------------------------------------------------------------------------
-- 6. Premium: ask for an AI review of an old attempt
-- ---------------------------------------------------------------------------

create or replace function public.request_school_test_review(p_attempt uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_att public.school_test_attempts;
  v_course uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  if not public.is_premium() then
    raise exception 'The AI review is a premium feature';
  end if;

  select * into v_att from public.school_test_attempts
  where id = p_attempt and profile_id = auth.uid() and status = 'submitted';
  if not found then
    raise exception 'Test not found';
  end if;
  if v_att.ai_review is not null then
    return;
  end if;
  if v_att.correct_count >= v_att.total then
    raise exception 'Nothing to review: you got every question right';
  end if;

  select school_course_id into v_course from public.school_topics where id = v_att.school_topic_id;
  if v_course is null then
    raise exception 'Topic not found';
  end if;
  perform public.enqueue_note_job('review_attempt', v_course, v_att.school_topic_id, auth.uid(), p_attempt);
end;
$$;

revoke all on function public.request_school_test_review(uuid) from public, anon;
