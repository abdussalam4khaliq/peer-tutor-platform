-- "My department" on School notes: courses that anyone in the caller's department has added,
-- uploaded to or taken a test in. The caller's own courses count even without a department.
create function public.my_department_course_ids() returns setof uuid language sql stable security definer set search_path = public as $$
  with people as (
    select auth.uid() as id
    union
    select p.id from profiles p join profiles me on me.id = auth.uid() and p.department_id = me.department_id
  )
  select c.id from school_courses c
  where public.is_active_user() and c.school_id = public.current_user_school_id() and (
    c.created_by in (select id from people)
    or exists (select 1 from note_sources n where n.school_course_id = c.id and n.status <> 'deleted' and n.uploader_id in (select id from people))
    or exists (select 1 from school_topics t join school_test_attempts a on a.school_topic_id = t.id
               where t.school_course_id = c.id and a.profile_id in (select id from people)))
$$;
revoke all on function public.my_department_course_ids() from public, anon;
grant execute on function public.my_department_course_ids() to authenticated;
