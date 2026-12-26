-- One forum per school course. It needs no setup: it is open whenever the course has notes.
-- RLS on with no policies: all access goes through the functions below.
create table public.course_posts (
  id uuid primary key default gen_random_uuid(),
  school_course_id uuid not null references public.school_courses(id) on delete cascade,
  parent_id uuid references public.course_posts(id) on delete cascade,  -- null = question
  author_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 3 and 2000),
  reporters uuid[] not null default '{}',
  created_at timestamptz not null default now()
);
create index course_posts_course_idx on public.course_posts (school_course_id, created_at desc);
alter table public.course_posts enable row level security;

create function public.forum_open(p_course uuid) returns boolean language sql stable security definer set search_path = public as $$
  select public.is_active_user() and (coalesce(public.current_user_role() in ('admin', 'super_admin'), false) or (
    exists (select 1 from school_courses where id = p_course and school_id = public.current_user_school_id())
    and exists (select 1 from school_topics where school_course_id = p_course and not hidden))) $$;

-- posts with 3 or more reports are hidden from everyone but admins
create function public.forum_list(p_course uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(forum_open(p_course), false) then raise exception 'This forum opens once the course has notes'; end if;
  return coalesce((select jsonb_agg(x order by x.created_at desc) from (
    select c.id, c.parent_id, c.body, c.created_at, p.full_name as name,
      (c.author_id = auth.uid() or coalesce(public.current_user_role() in ('admin', 'super_admin'), false)) as can_delete,
      cardinality(c.reporters) as reports
    from course_posts c join profiles p on p.id = c.author_id
    where c.school_course_id = p_course and (cardinality(c.reporters) < 3 or coalesce(public.current_user_role() in ('admin', 'super_admin'), false))
    order by c.created_at desc limit 300) x), '[]'::jsonb);
end $$;

create function public.forum_post(p_course uuid, p_body text, p_parent uuid default null) returns void language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(forum_open(p_course), false) then raise exception 'You cannot post here'; end if;
  if p_parent is not null and not exists (select 1 from course_posts where id = p_parent and school_course_id = p_course and parent_id is null)
    then raise exception 'Question not found'; end if;
  if (select count(*) from course_posts where author_id = auth.uid() and created_at > now() - interval '10 minutes') >= 10
    then raise exception 'You are posting too fast. Try again shortly.'; end if;
  insert into course_posts (school_course_id, parent_id, author_id, body) values (p_course, p_parent, auth.uid(), trim(p_body));
end $$;

create function public.forum_report(p_post uuid) returns void language sql security definer set search_path = public as $$
  update course_posts set reporters = array_append(reporters, auth.uid())
  where id = p_post and forum_open(school_course_id) and not auth.uid() = any(reporters) $$;

create function public.forum_delete(p_post uuid) returns void language sql security definer set search_path = public as $$
  delete from course_posts where id = p_post and public.is_active_user() and (author_id = auth.uid() or coalesce(public.current_user_role() in ('admin', 'super_admin'), false)) $$;

revoke all on function public.forum_open(uuid), public.forum_list(uuid), public.forum_post(uuid, text, uuid), public.forum_report(uuid), public.forum_delete(uuid) from public, anon;
grant execute on function public.forum_list(uuid), public.forum_post(uuid, text, uuid), public.forum_report(uuid), public.forum_delete(uuid) to authenticated;
