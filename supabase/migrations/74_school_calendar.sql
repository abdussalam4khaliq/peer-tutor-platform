-- A calendar per school, filled in by its students. Tables are reached only through the functions below,
-- so students never see who added or disputed an event.
create table public.school_events (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  title text not null check (char_length(title) between 3 and 100),
  category text not null check (category in ('resumption','registration','lectures','exams','holiday','other')),
  starts_on date not null,
  ends_on date not null check (ends_on >= starts_on),
  official boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create table public.school_event_votes (
  event_id uuid not null references public.school_events(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  wrong boolean not null,
  primary key (event_id, profile_id)
);
alter table public.school_events enable row level security;
alter table public.school_event_votes enable row level security;
revoke all on public.school_events, public.school_event_votes from anon, authenticated;

create function public.my_school_id() returns uuid language sql stable security definer set search_path = public as $$
  select f.school_id from profiles p join departments d on d.id = p.department_id
  join faculties f on f.id = d.faculty_id where p.id = auth.uid() $$;

create function public.is_calendar_admin() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(current_user_role(), '') in ('admin','super_admin') $$;

-- p_school null: a student gets their own school, an admin gets every school
create function public.calendar_events(p_school uuid default null) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x.starts_on, x.title), '[]') from (
    select e.id, e.school_id, s.name as school, e.title, e.category, e.starts_on, e.ends_on, e.official,
      e.created_by is not distinct from auth.uid() as mine,
      count(v.*) filter (where not v.wrong) as confirms,
      count(v.*) filter (where v.wrong) as wrongs,
      bool_or(v.wrong) filter (where v.profile_id = auth.uid()) as my_vote
    from school_events e join schools s on s.id = e.school_id
    left join school_event_votes v on v.event_id = e.id
    where auth.uid() is not null and is_active_user()
      and e.ends_on >= (now() at time zone 'Africa/Lagos')::date - 30
      and case when is_calendar_admin() then p_school is null or e.school_id = p_school
               else e.school_id = my_school_id() end
    group by e.id, s.name) x $$;

create function public.save_event(p_id uuid, p_school uuid, p_title text, p_category text, p_start date, p_end date)
returns void language plpgsql security definer set search_path = public as $$
declare admin boolean := is_calendar_admin(); sid uuid;
begin
  if auth.uid() is null or not is_active_user() then raise exception 'Please log in'; end if;
  sid := case when admin then coalesce(p_school, my_school_id()) else my_school_id() end;
  if p_start is null or p_start < date '2020-01-01' or coalesce(p_end, p_start) > current_date + 800 then raise exception 'Check the dates'; end if;
  if coalesce(p_end, p_start) < p_start then raise exception 'The end date is before the start date'; end if;
  if p_id is null then
    if sid is null then raise exception 'Choose your department first'; end if;
    if not admin and (select count(*) from school_events where created_by = auth.uid() and created_at > now() - interval '1 day') >= 15 then
      raise exception 'You have added many events today. Try again tomorrow.';
    end if;
    insert into school_events (school_id, title, category, starts_on, ends_on, official, created_by)
    values (sid, btrim(p_title), p_category, p_start, coalesce(p_end, p_start), admin, auth.uid());
  else
    update school_events set title = btrim(p_title), category = p_category, starts_on = p_start,
      ends_on = coalesce(p_end, p_start), official = admin
    where id = p_id and (admin or (created_by = auth.uid() and school_id = my_school_id()));
    if not found then raise exception 'You cannot edit this event'; end if;
    delete from school_event_votes where event_id = p_id; -- old votes were about the old details
  end if;
end $$;

create function public.delete_event(p_id uuid) returns void language sql security definer set search_path = public as $$
  delete from school_events where id = p_id and is_active_user()
    and (is_calendar_admin() or (created_by = auth.uid() and school_id = my_school_id())) $$;

create function public.vote_event(p_id uuid, p_wrong boolean) returns void language sql security definer set search_path = public as $$
  insert into school_event_votes
  select id, auth.uid(), p_wrong from school_events
  where id = p_id and school_id = my_school_id() and created_by is distinct from auth.uid() and is_active_user()
  on conflict (event_id, profile_id) do update set wrong = excluded.wrong $$;

create function public.set_event_official(p_id uuid, p_official boolean) returns void language sql security definer set search_path = public as $$
  update school_events set official = p_official where id = p_id and is_calendar_admin() $$;

revoke all on function public.my_school_id(), public.is_calendar_admin(), public.calendar_events(uuid),
  public.save_event(uuid, uuid, text, text, date, date), public.delete_event(uuid), public.vote_event(uuid, boolean),
  public.set_event_official(uuid, boolean) from public, anon;
grant execute on function public.my_school_id(), public.calendar_events(uuid),
  public.save_event(uuid, uuid, text, text, date, date), public.delete_event(uuid), public.vote_event(uuid, boolean),
  public.set_event_official(uuid, boolean) to authenticated;
