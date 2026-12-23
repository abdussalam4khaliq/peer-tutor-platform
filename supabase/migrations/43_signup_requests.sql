-- 43_signup_requests.sql
-- Bug fix: school / faculty / department requests made at sign-up were never saved.
--
-- Cause: the sign-up form tried to save the request from the browser right after sign-up, but with email
-- confirmation on there is no logged-in session yet, so the database's row-level security refused it and
-- the form never checked for the error. The table has never held a request.
--
-- Fix:
--   1. The request is now saved by the sign-up trigger inside the database (no session needed).
--   2. Students who ended up with no department can pick one, or ask for a new one, themselves.

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  ref_code text;
  referrer uuid;
  v_role text;
begin
  if new.raw_user_meta_data ->> 'role' is not null then
    v_role := case
      when new.raw_user_meta_data ->> 'role' in ('student', 'tutor')
        then new.raw_user_meta_data ->> 'role'
      else 'student'
    end;

    ref_code := upper(substr(replace(new.id::text, '-', ''), 1, 8));

    if coalesce(new.raw_user_meta_data ->> 'referral_code', '') <> '' then
      select id into referrer
      from public.profiles
      where upper(referral_code) = upper(new.raw_user_meta_data ->> 'referral_code')
      limit 1;
    end if;

    insert into public.profiles (id, full_name, role, school, department_id, email, referral_code, referred_by)
    values (
      new.id,
      new.raw_user_meta_data ->> 'full_name',
      v_role,
      new.raw_user_meta_data ->> 'school',
      nullif(new.raw_user_meta_data ->> 'department_id', '')::uuid,
      new.email,
      ref_code,
      referrer
    )
    on conflict (id) do nothing;

    -- The student asked for a school/department that is not listed yet. Save the request here, inside the
    -- database, because at sign-up (before email confirmation) the browser has no session yet and cannot save it.
    if found
       and nullif(new.raw_user_meta_data ->> 'department_id', '') is null
       and btrim(coalesce(new.raw_user_meta_data ->> 'requested_department', '')) <> ''
       and btrim(coalesce(new.raw_user_meta_data ->> 'school', '')) <> '' then
      insert into public.structure_requests (requester_id, requested_school, requested_faculty, requested_department)
      values (
        new.id,
        left(btrim(new.raw_user_meta_data ->> 'school'), 150),
        left(coalesce(nullif(btrim(coalesce(new.raw_user_meta_data ->> 'requested_faculty', '')), ''), '(not given)'), 150),
        left(btrim(new.raw_user_meta_data ->> 'requested_department'), 150)
      );
    end if;
  end if;
  return new;
end;
$function$;

-- A student with no department picks an existing one (only possible while it is still empty).
create or replace function public.set_my_department(p_department uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_school text;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  if exists (select 1 from public.profiles where id = auth.uid() and department_id is not null) then
    raise exception 'Your department is already set. Email support if it needs changing.';
  end if;

  select s.name into v_school
  from public.departments d
  join public.faculties f on f.id = d.faculty_id
  join public.schools s on s.id = f.school_id
  where d.id = p_department;
  if v_school is null then
    raise exception 'Department not found';
  end if;

  update public.profiles set department_id = p_department, school = v_school where id = auth.uid();
end;
$$;

-- A student with no department asks for a school / faculty / department to be added.
create or replace function public.request_my_structure(p_school text, p_faculty text, p_department text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_school text := btrim(coalesce(p_school, ''));
  v_faculty text := btrim(coalesce(p_faculty, ''));
  v_department text := btrim(coalesce(p_department, ''));
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  if exists (select 1 from public.profiles where id = auth.uid() and department_id is not null) then
    raise exception 'Your department is already set.';
  end if;
  if v_school = '' or v_faculty = '' or v_department = '' then
    raise exception 'Please fill in the school, faculty and department.';
  end if;
  if exists (select 1 from public.structure_requests where requester_id = auth.uid() and status = 'pending') then
    raise exception 'You already have a request waiting. We will set it up soon.';
  end if;

  insert into public.structure_requests (requester_id, requested_school, requested_faculty, requested_department)
  values (auth.uid(), left(v_school, 150), left(v_faculty, 150), left(v_department, 150));

  update public.profiles set school = left(v_school, 150) where id = auth.uid() and (school is null or school = '');
end;
$$;

revoke all on function public.set_my_department(uuid) from public, anon;
revoke all on function public.request_my_structure(text, text, text) from public, anon;
