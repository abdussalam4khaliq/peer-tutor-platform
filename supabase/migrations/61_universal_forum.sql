create table public.universal_posts (
  id uuid primary key default gen_random_uuid(),
  global_course_id uuid not null references public.global_courses(id) on delete cascade,
  parent_id uuid references public.universal_posts(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 3 and 2000),
  reporters uuid[] not null default '{}',
  created_at timestamptz not null default now()
);
-- kept apart from the posts, so deleting a question doesn't give the weekly one back
create table public.universal_free_asks (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  asked_at timestamptz not null
);
alter table public.universal_free_asks enable row level security;
create index universal_posts_course_idx on public.universal_posts (global_course_id, created_at desc);
alter table public.universal_posts enable row level security;

-- the shared course behind a school course, only for people of that school (or admins)
create function public.shared_course_of(p_course uuid) returns uuid language sql stable security definer set search_path = public as $$
  select global_course_id from school_courses where id = p_course and public.is_active_user()
    and (school_id = public.current_user_school_id() or coalesce(public.current_user_role() in ('admin','super_admin'), false)) $$;
revoke all on function public.shared_course_of(uuid) from public, anon, authenticated;

create function public.universal_list(p_course uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare g uuid := shared_course_of(p_course); adm boolean := coalesce(current_user_role() in ('admin','super_admin'), false);
begin
  if g is null then raise exception 'This course is not shared across schools yet'; end if;
  return jsonb_build_object('premium', coalesce(is_premium_for_course(p_course), false) or adm,
    'posts', coalesce((select jsonb_agg(x order by x.created_at desc) from (
      select c.id, c.parent_id, c.body, c.created_at, split_part(trim(p.full_name), ' ', 1) as name, s.name as school,
        (c.author_id = auth.uid() or adm) as can_delete
      from universal_posts c join profiles p on p.id = c.author_id
      left join departments d on d.id = p.department_id left join faculties f on f.id = d.faculty_id left join schools s on s.id = f.school_id
      where c.global_course_id = g and (cardinality(c.reporters) < 3 or adm)
      order by c.created_at desc limit 300) x), '[]'));
end $$;

-- premium: questions and replies. Free: one question every 7 days.
create function public.universal_post(p_course uuid, p_body text, p_parent uuid default null) returns void language plpgsql security definer set search_path = public as $$
declare g uuid := shared_course_of(p_course);
  full_access boolean := coalesce(is_premium_for_course(p_course), false) or coalesce(current_user_role() in ('admin','super_admin'), false);
begin
  if g is null then raise exception 'You cannot post here'; end if;
  perform pg_advisory_xact_lock(hashtext(auth.uid()::text));
  if not full_access then
    if p_parent is not null then raise exception 'Replying needs Premium for this course'; end if;
    if exists (select 1 from universal_free_asks where profile_id = auth.uid() and asked_at > now() - interval '7 days')
      then raise exception 'Free accounts can ask one question a week. Premium removes the limit.'; end if;
  end if;
  if p_parent is not null and not exists (select 1 from universal_posts where id = p_parent and global_course_id = g and parent_id is null)
    then raise exception 'Question not found'; end if;
  if (select count(*) from universal_posts where author_id = auth.uid() and created_at > now() - interval '10 minutes') >= 10
    then raise exception 'You are posting too fast. Try again shortly.'; end if;
  insert into universal_posts (global_course_id, parent_id, author_id, body) values (g, p_parent, auth.uid(), trim(p_body));
  if not full_access then
    insert into universal_free_asks values (auth.uid(), now()) on conflict (profile_id) do update set asked_at = excluded.asked_at;
  end if;
end $$;

create function public.universal_report(p_post uuid) returns void language sql security definer set search_path = public as $$
  update universal_posts set reporters = array_append(reporters, auth.uid())
  where id = p_post and public.is_active_user() and not auth.uid() = any(reporters) $$;
create function public.universal_delete(p_post uuid) returns void language sql security definer set search_path = public as $$
  delete from universal_posts where id = p_post and public.is_active_user()
    and (author_id = auth.uid() or coalesce(public.current_user_role() in ('admin','super_admin'), false)) $$;

create function public.notify_universal_reply() returns trigger language plpgsql security definer set search_path = public as $$
declare asker uuid; link_course uuid;
begin
  select author_id into asker from universal_posts where id = new.parent_id;
  select c.id into link_course from school_courses c join faculties f on f.school_id = c.school_id join departments d on d.faculty_id = f.id
    join profiles p on p.department_id = d.id where p.id = asker and c.global_course_id = new.global_course_id limit 1;
  if asker <> new.author_id and link_course is not null then
    insert into notifications (profile_id, type, title, body, link)
    values (asker, 'forum_reply', 'New reply in the all-schools forum', left(new.body, 120), '/notes/' || link_course || '/universal');
  end if;
  return new;
end $$;
create trigger trg_notify_universal_reply after insert on public.universal_posts
  for each row when (new.parent_id is not null) execute function public.notify_universal_reply();

-- admin: put a school course under a shared name (empty name removes it)
create function public.admin_link_course(p_course uuid, p_title text) returns void language plpgsql security definer set search_path = public as $$
declare t text := btrim(coalesce(p_title, '')); g uuid; k text;
begin
  if coalesce(current_user_role(), '') not in ('admin','super_admin') then raise exception 'Admins only'; end if;
  if t <> '' then
    k := trim(both '-' from regexp_replace(lower(t), '[^a-z0-9]+', '-', 'g'));
    insert into global_courses (title, slug, created_by) values (t, k, auth.uid()) on conflict (slug) do nothing;
    select id into g from global_courses where slug = k;
  end if;
  update school_courses set global_course_id = g where id = p_course;
end $$;

create function public.admin_course_links() returns table (id uuid, school text, code text, title text, shared text) language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(current_user_role(), '') not in ('admin','super_admin') then raise exception 'Admins only'; end if;
  -- same code next to each other, so likely matches are easy to spot
  return query select c.id, s.name::text, c.code::text, c.title::text, g.title from school_courses c join schools s on s.id = c.school_id
    left join global_courses g on g.id = c.global_course_id order by regexp_replace(upper(c.code), '[^A-Z0-9]', '', 'g'), s.name;
end $$;

revoke all on function public.universal_list(uuid), public.universal_post(uuid, text, uuid), public.universal_report(uuid), public.universal_delete(uuid), public.admin_link_course(uuid, text), public.admin_course_links() from public, anon;
grant execute on function public.universal_list(uuid), public.universal_post(uuid, text, uuid), public.universal_report(uuid), public.universal_delete(uuid), public.admin_link_course(uuid, text), public.admin_course_links() to authenticated;

-- reported posts from this forum show up on the existing reports screen
do $$
declare d text;
begin
  d := pg_get_functiondef('public.admin_content_reports()'::regprocedure);
  if position('''voice'', coalesce' in d) = 0 then raise exception 'admin_content_reports changed, stopping'; end if;
  execute replace(d, '''voice'', coalesce', '''shared'', coalesce((select jsonb_agg(jsonb_build_object(''id'', u.id, ''body'', u.body, ''name'', p.full_name, ''course'', g.title, ''at'', u.created_at, ''reports'', cardinality(u.reporters))) from universal_posts u join profiles p on p.id = u.author_id join global_courses g on g.id = u.global_course_id where cardinality(u.reporters) > 0), ''[]''), ''voice'', coalesce');
  d := pg_get_functiondef('public.admin_resolve_content(text,uuid,boolean)'::regprocedure);
  if position('elsif p_kind = ''voice''' in d) = 0 then raise exception 'admin_resolve_content changed, stopping'; end if;
  execute replace(d, 'elsif p_kind = ''voice''', 'elsif p_kind = ''shared'' then
    if p_remove then delete from universal_posts where id = p_id;
    else update universal_posts set reporters = ''{}'' where id = p_id; end if;
  elsif p_kind = ''voice''');
end $$;
