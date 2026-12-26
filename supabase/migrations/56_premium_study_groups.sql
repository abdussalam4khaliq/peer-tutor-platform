-- Study groups need Premium. Creating one needs Premium for its course; joining is free.
-- A group stays active while ANY member has Premium for the course (plus 3 days' grace).
-- A paused group keeps all its data and comes back when someone subscribes.
create function public.group_is_active(p_group uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from study_groups g
    join study_group_members m on m.group_id = g.id
    join profiles p on p.id = m.profile_id
    where g.id = p_group and (
      greatest(p.premium_until, p.paid_until) > now() - interval '3 days'
      or p.role in ('admin', 'super_admin')
      or exists (select 1 from premium_course_access a where a.profile_id = p.id
                 and a.school_course_id = g.school_course_id and a.ends_at > now() - interval '3 days'))) $$;

-- every group function already checks in_group, so a paused group is closed everywhere
create or replace function public.in_group(p_group uuid) returns boolean language sql stable security definer set search_path = public as $$
  select public.is_active_user()
    and exists (select 1 from study_group_members where group_id = p_group and profile_id = auth.uid())
    and public.group_is_active(p_group) $$;

create function public.group_is_paused(p_group uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from study_group_members where group_id = p_group and profile_id = auth.uid())
    and not public.group_is_active(p_group) $$;

revoke all on function public.group_is_active(uuid), public.group_is_paused(uuid) from public, anon, authenticated;
grant execute on function public.group_is_paused(uuid) to authenticated;

create or replace function public.group_enter(p_course uuid default null, p_name text default null, p_code text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare g study_groups;
begin
  if auth.uid() is null or not is_active_user() then raise exception 'Please sign in'; end if;
  if p_code is null then
    if not exists (select 1 from school_courses where id = p_course and school_id = current_user_school_id()) then raise exception 'Course not found'; end if;
    if not is_premium_for_course(p_course) then raise exception 'You need Premium for this course to create a group. Joining one is free.'; end if;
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
