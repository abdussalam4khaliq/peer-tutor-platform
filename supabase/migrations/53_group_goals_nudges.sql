alter table public.study_groups
  add column goal_topics integer check (goal_topics between 1 and 100),  -- "pass the first N topics"
  add column goal_due date,
  add column exam_date date;

create table public.study_group_nudges (
  from_id uuid not null references public.profiles(id) on delete cascade,
  to_id uuid not null references public.profiles(id) on delete cascade,
  day date not null,
  primary key (from_id, to_id, day)
);
alter table public.study_group_nudges enable row level security;

-- allow one more notification type without rewriting the existing list
do $$
declare d text;
begin
  select pg_get_constraintdef(oid) into d from pg_constraint where conname = 'notifications_type_check' and conrelid = 'public.notifications'::regclass;
  if d is null or position('ARRAY[' in d) = 0 then raise exception 'Unexpected notifications type check, stopping'; end if;
  alter table public.notifications drop constraint notifications_type_check;
  execute 'alter table public.notifications add constraint notifications_type_check ' || replace(d, 'ARRAY[', 'ARRAY[''group_nudge''::text, ');
end $$;

create function public.group_plan_set(p_group uuid, p_topics integer, p_due date, p_exam date) returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(in_group(p_group), false) then raise exception 'Not a member'; end if;
  update study_groups set goal_topics = p_topics, goal_due = p_due, exam_date = p_exam where id = p_group;
end $$;

-- goal progress, group streak (days when at least half the group took a test) and who has been quiet for 3 days
create function public.group_plan_get(p_group uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare g study_groups; today date := (now() at time zone 'Africa/Lagos')::date; streak int := 0; d date; need int;
begin
  if not coalesce(in_group(p_group), false) then raise exception 'Not a member'; end if;
  select * into g from study_groups where id = p_group;
  select ceil(count(*) / 2.0) into need from study_group_members where group_id = p_group;
  for i in 0..60 loop
    d := today - i;
    if (select count(distinct m.profile_id) from study_group_members m where m.group_id = p_group and (
          exists (select 1 from school_test_attempts a join school_topics t on t.id = a.school_topic_id
                  where a.profile_id = m.profile_id and t.school_course_id = g.school_course_id and (a.submitted_at at time zone 'Africa/Lagos')::date = d)
          or exists (select 1 from study_group_entries e join study_group_tests x on x.id = e.test_id
                  where x.group_id = p_group and e.profile_id = m.profile_id and (e.submitted_at at time zone 'Africa/Lagos')::date = d))) >= need
    then streak := streak + 1;
    elsif i > 0 then exit;  -- today is not over yet
    end if;
  end loop;
  return jsonb_build_object('goal_topics', g.goal_topics, 'goal_due', g.goal_due, 'exam_date', g.exam_date,
    'days_to_exam', g.exam_date - today, 'streak', streak,
    'members', (select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'me', p.id = auth.uid(),
        'done', (select count(distinct a.school_topic_id) from school_test_attempts a
                 where a.profile_id = p.id and a.passed and a.school_topic_id in (
                   select id from school_topics where school_course_id = g.school_course_id and not hidden order by order_index, id limit coalesce(g.goal_topics, 0))),
        'quiet', not exists (select 1 from school_test_attempts a join school_topics t on t.id = a.school_topic_id
                 where a.profile_id = p.id and t.school_course_id = g.school_course_id and a.submitted_at > now() - interval '3 days')
             and not exists (select 1 from study_group_entries e join study_group_tests x on x.id = e.test_id
                 where x.group_id = p_group and e.profile_id = p.id and e.submitted_at > now() - interval '3 days')))
      from study_group_members m join profiles p on p.id = m.profile_id where m.group_id = p_group));
end $$;

create function public.group_nudge(p_group uuid, p_to uuid) returns void language plpgsql security definer set search_path = public as $$
declare n int; gname text;
begin
  if not coalesce(in_group(p_group), false) or p_to = auth.uid()
     or not exists (select 1 from study_group_members where group_id = p_group and profile_id = p_to)
    then raise exception 'You cannot nudge that person'; end if;
  insert into study_group_nudges values (auth.uid(), p_to, (now() at time zone 'Africa/Lagos')::date) on conflict do nothing;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'You already nudged them today'; end if;
  select name into gname from study_groups where id = p_group;
  insert into notifications (profile_id, type, title, body, link)
  values (p_to, 'group_nudge', 'Your study group misses you', 'Someone in ' || gname || ' nudged you to study.', '/groups/' || p_group);
end $$;

revoke all on function public.group_plan_set(uuid, integer, date, date), public.group_plan_get(uuid), public.group_nudge(uuid, uuid) from public, anon;
grant execute on function public.group_plan_set(uuid, integer, date, date), public.group_plan_get(uuid), public.group_nudge(uuid, uuid) to authenticated;
