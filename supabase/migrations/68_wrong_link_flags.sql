-- "This doesn't belong here". 3 premium students from 2+ schools break up an automatic link.
create table public.course_link_flags (
  global_course_id uuid not null references public.global_courses(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  school_id uuid not null,
  primary key (global_course_id, profile_id)
);
alter table public.course_link_flags enable row level security;

create function public.flag_course_link(p_course uuid) returns void language plpgsql security definer set search_path = public as $$
declare g uuid := shared_course_of(p_course); flags int; schools int; n int; t text;
begin
  if g is null or not coalesce(is_premium_for_course(p_course), false) then raise exception 'Only Premium students of this course can report this'; end if;
  perform pg_advisory_xact_lock(hashtext(g::text));
  insert into course_link_flags values (g, auth.uid(), current_user_school_id()) on conflict do nothing;
  get diagnostics n = row_count;
  if n = 0 then return; end if;
  select count(*), count(distinct school_id) into flags, schools from course_link_flags where global_course_id = g;
  if flags < 3 or schools < 2 then return; end if;

  -- remember these pairs as different, so the matcher doesn't join them again
  update course_match_pairs p set verdict = 'different' from school_courses x, school_courses y
    where p.a = x.id and p.b = y.id and x.global_course_id = g and y.global_course_id = g and not (x.link_locked and y.link_locked);
  update school_courses set global_course_id = null, note_linked = false where global_course_id = g and not link_locked;
  delete from course_link_flags where global_course_id = g;

  select title into t from global_courses where id = g;
  insert into notifications (profile_id, type, title, body, link)
  select id, 'topic_flagged', 'Students flagged a shared course', t || ': check it on Shared courses.', '/admin/shared-courses'
  from profiles where role in ('admin', 'super_admin');
end $$;
revoke all on function public.flag_course_link(uuid) from public, anon;
grant execute on function public.flag_course_link(uuid) to authenticated;
