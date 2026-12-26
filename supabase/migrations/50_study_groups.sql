-- Study groups. Tables have RLS on and no policies: all access goes through the functions below.
create table public.study_groups (
  id uuid primary key default gen_random_uuid(),
  school_course_id uuid not null references public.school_courses(id) on delete cascade,
  name text not null check (char_length(name) between 2 and 40),
  code text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 8),
  created_at timestamptz not null default now()
);
create table public.study_group_members (
  group_id uuid not null references public.study_groups(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  primary key (group_id, profile_id)
);
create table public.study_group_tests (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.study_groups(id) on delete cascade,
  title text not null,
  questions jsonb not null,
  answer_key jsonb not null,
  ends_at timestamptz not null default now() + interval '24 hours'
);
create table public.study_group_entries (
  test_id uuid not null references public.study_group_tests(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  correct integer not null,
  submitted_at timestamptz not null default now(),
  primary key (test_id, profile_id)
);
alter table public.study_groups enable row level security;
alter table public.study_group_members enable row level security;
alter table public.study_group_tests enable row level security;
alter table public.study_group_entries enable row level security;

create function public.in_group(p_group uuid) returns boolean language sql stable security definer set search_path = public as $$
  select public.is_active_user() and exists (select 1 from study_group_members where group_id = p_group and profile_id = auth.uid()) $$;

-- create (p_course + p_name) or join (p_code)
create function public.group_enter(p_course uuid default null, p_name text default null, p_code text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare g study_groups;
begin
  if auth.uid() is null or not is_active_user() then raise exception 'Please sign in'; end if;
  if p_code is null then
    if not exists (select 1 from school_courses where id = p_course and school_id = current_user_school_id()) then raise exception 'Course not found'; end if;
    if (select count(*) from study_group_members where profile_id = auth.uid()) >= 5 then raise exception 'You can be in 5 groups at most'; end if;
    insert into study_groups (school_course_id, name) values (p_course, trim(p_name)) returning * into g;
  else
    select s.* into g from study_groups s join school_courses c on c.id = s.school_course_id
      where s.code = lower(trim(p_code)) and c.school_id = current_user_school_id() for update of s;
    if not found then raise exception 'No group with that code at your school'; end if;
    if (select count(*) from study_group_members where group_id = g.id and profile_id <> auth.uid()) >= 10 then raise exception 'That group is full'; end if;
  end if;
  insert into study_group_members values (g.id, auth.uid()) on conflict do nothing;
  return g.id;
end $$;

create function public.group_leave(p_group uuid) returns void language sql security definer set search_path = public as $$
  delete from study_group_members where group_id = p_group and profile_id = auth.uid() $$;

create function public.group_test_start(p_group uuid, p_topic uuid) returns void language plpgsql security definer set search_path = public as $$
declare t text; q jsonb; k jsonb;
begin
  if not in_group(p_group) then raise exception 'Not a member'; end if;
  perform 1 from study_groups where id = p_group for update;
  if exists (select 1 from study_group_tests where group_id = p_group and ends_at > now()) then raise exception 'A group test is already open'; end if;
  select st.title into t from school_topics st join study_groups g on g.school_course_id = st.school_course_id
    where g.id = p_group and st.id = p_topic and not st.hidden;
  if t is null then raise exception 'Topic not found'; end if;
  select jsonb_agg(jsonb_build_object('question', question, 'options', options) order by n), jsonb_agg(correct_index order by n) into q, k
  from (select question, options, correct_index, row_number() over () n from
        (select * from school_topic_questions where school_topic_id = p_topic and active order by random() limit 10) r) x;
  if coalesce(jsonb_array_length(q), 0) < 3 then raise exception 'No questions for this topic yet. Open its solo test once to create them.'; end if;
  insert into study_group_tests (group_id, title, questions, answer_key) values (p_group, t, q, k);
end $$;

create function public.group_test_submit(p_test uuid, p_answers jsonb) returns void language plpgsql security definer set search_path = public as $$
declare x study_group_tests;
begin
  select * into x from study_group_tests where id = p_test and ends_at > now();
  if not found or not in_group(x.group_id) then raise exception 'This test is closed'; end if;
  insert into study_group_entries (test_id, profile_id, correct)
  select p_test, auth.uid(), count(*) from jsonb_array_elements_text(x.answer_key) with ordinality k(v, i)
  where p_answers ->> (i::int - 1) = v;
end $$;

-- everything the group page shows. Points (last 7 days): 10 per topic passed + 2 per correct group answer
create function public.group_view(p_group uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not in_group(p_group) then raise exception 'Not a member'; end if;
  return (select jsonb_build_object('name', g.name, 'code', g.code,
    'topics', (select jsonb_agg(jsonb_build_object('id', id, 'title', title) order by order_index) from school_topics where school_course_id = g.school_course_id and not hidden),
    'board', (select jsonb_agg(b order by b.points desc) from (
        select p.full_name as name,
          10 * (select count(distinct a.school_topic_id) from school_test_attempts a join school_topics t on t.id = a.school_topic_id
                where a.profile_id = p.id and t.school_course_id = g.school_course_id and a.passed and a.submitted_at > now() - interval '7 days')
          + 2 * (select coalesce(sum(e.correct), 0) from study_group_entries e join study_group_tests x on x.id = e.test_id
                where x.group_id = g.id and e.profile_id = p.id and e.submitted_at > now() - interval '7 days') as points
        from study_group_members m join profiles p on p.id = m.profile_id where m.group_id = g.id) b),
    'weak', (select jsonb_agg(w) from (
        select title, round(avg(best)) as score from (
          select t.title, a.profile_id, max(a.score_percent) best from school_test_attempts a
          join school_topics t on t.id = a.school_topic_id join study_group_members m on m.profile_id = a.profile_id and m.group_id = g.id
          where t.school_course_id = g.school_course_id and not t.hidden and a.status = 'submitted' group by t.title, a.profile_id) y
        group by title having avg(best) < 60 order by 2 limit 3) w),
    'test', (select jsonb_build_object('id', x.id, 'title', x.title, 'ends_at', x.ends_at, 'questions', x.questions,
        'mine', (select correct from study_group_entries where test_id = x.id and profile_id = auth.uid()))
      from study_group_tests x where x.group_id = g.id and x.ends_at > now() limit 1))
  from study_groups g where g.id = p_group);
end $$;

revoke all on function public.in_group(uuid), public.group_enter(uuid, text, text), public.group_leave(uuid), public.group_test_start(uuid, uuid), public.group_test_submit(uuid, jsonb), public.group_view(uuid) from public, anon;
grant execute on function public.group_enter(uuid, text, text), public.group_leave(uuid), public.group_test_start(uuid, uuid), public.group_test_submit(uuid, jsonb), public.group_view(uuid) to authenticated;

create function public.my_groups() returns table (id uuid, name text) language sql stable security definer set search_path = public as $$
  select g.id, g.name from study_groups g join study_group_members m on m.group_id = g.id where m.profile_id = auth.uid() order by g.name $$;
revoke all on function public.my_groups() from public, anon;
grant execute on function public.my_groups() to authenticated;
