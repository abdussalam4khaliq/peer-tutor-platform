-- Timed mock exams drawn from the question bank across a course's topics. Marked in the database.
create table public.mock_exams (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  school_course_id uuid not null references public.school_courses(id) on delete cascade,
  questions jsonb not null,
  answer_key jsonb not null,
  ends_at timestamptz not null,
  answers jsonb,
  score integer,
  created_at timestamptz not null default now()
);
create index mock_exams_owner_idx on public.mock_exams (profile_id, school_course_id, created_at desc);
alter table public.mock_exams enable row level security;

-- premium: up to 5 a day. Free: one per course every 30 days.
create function public.mock_start(p_course uuid, p_count integer) returns uuid language plpgsql security definer set search_path = public as $$
declare q jsonb; k jsonb; v uuid; full_access boolean;
begin
  if auth.uid() is null or not is_active_user() or not exists (select 1 from school_courses where id = p_course and
     (school_id = current_user_school_id() or coalesce(current_user_role() in ('admin','super_admin'), false))) then raise exception 'Course not found'; end if;
  perform pg_advisory_xact_lock(hashtext(auth.uid()::text));
  select id into v from mock_exams where profile_id = auth.uid() and school_course_id = p_course and score is null and ends_at > now();
  if v is not null then return v; end if;  -- carry on with the open one
  full_access := coalesce(is_premium_for_course(p_course), false) or coalesce(current_user_role() in ('admin','super_admin'), false);
  if full_access then
    if (select count(*) from mock_exams where profile_id = auth.uid() and created_at > now() - interval '1 day') >= 5 then raise exception 'You can take 5 mock exams a day'; end if;
  elsif exists (select 1 from mock_exams where profile_id = auth.uid() and school_course_id = p_course and created_at > now() - interval '30 days') then
    raise exception 'Free accounts get one mock exam per course every 30 days. Premium gives you more.';
  end if;
  p_count := least(greatest(coalesce(p_count, 30), 10), 60);
  select jsonb_agg(jsonb_build_object('question', question, 'options', options, 'topic', title)),
         jsonb_agg(jsonb_build_object('correct', correct_index, 'why', explanation)) into q, k
  from (select x.*, row_number() over () n from (
          select sq.question, sq.options, sq.correct_index, sq.explanation, t.title
          from school_topic_questions sq join school_topics t on t.id = sq.school_topic_id
          where t.school_course_id = p_course and not t.hidden and sq.active order by random() limit p_count) x) y;
  if coalesce(jsonb_array_length(q), 0) < 10 then raise exception 'Not enough questions yet. Take a few topic tests in this course first.'; end if;
  insert into mock_exams (profile_id, school_course_id, questions, answer_key, ends_at)
  values (auth.uid(), p_course, q, k, now() + make_interval(mins => jsonb_array_length(q))) returning id into v;  -- 1 minute a question
  return v;
end $$;

-- answers after a 2 minute allowance for slow networks score nothing
create function public.mock_submit(p_exam uuid, p_answers jsonb) returns void language plpgsql security definer set search_path = public as $$
declare e mock_exams; a jsonb;
begin
  select * into e from mock_exams where id = p_exam and profile_id = auth.uid() and score is null for update;
  if not found or not is_active_user() then return; end if;
  a := case when now() <= e.ends_at + interval '2 minutes' then p_answers else '[]'::jsonb end;
  update mock_exams set answers = a, score = (select count(*) from jsonb_array_elements(e.answer_key) with ordinality k(v, i)
    where a ->> (i::int - 1) = v ->> 'correct') where id = p_exam;
end $$;

-- the latest exam for a course (the key only once submitted or out of time) and recent scores
create function public.mock_latest(p_course uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'exam', (select jsonb_build_object('id', id, 'questions', questions, 'answers', answers, 'score', score,
        'seconds_left', greatest(0, extract(epoch from ends_at - now()))::int,
        'key', case when score is not null then answer_key end)
      from mock_exams where profile_id = auth.uid() and school_course_id = p_course order by created_at desc limit 1),
    'history', (select jsonb_agg(h) from (select score, jsonb_array_length(questions) as total, created_at from mock_exams
      where profile_id = auth.uid() and school_course_id = p_course and score is not null order by created_at desc limit 5) h))
  where public.is_active_user() $$;

revoke all on function public.mock_start(uuid, integer), public.mock_submit(uuid, jsonb), public.mock_latest(uuid) from public, anon;
grant execute on function public.mock_start(uuid, integer), public.mock_submit(uuid, jsonb), public.mock_latest(uuid) to authenticated;
