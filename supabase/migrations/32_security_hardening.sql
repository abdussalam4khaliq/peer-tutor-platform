-- 32_security_hardening.sql
-- Fixes found while verifying migration 31. Safe to run once, no data is changed.

-- ---------------------------------------------------------------------------
-- 1. Signup: never trust the role sent by the browser.
--    Before: any visitor could call Supabase signUp with { role: 'super_admin' } in the
--    user metadata and the trigger copied it straight into profiles.role.
--    After: only 'student' or 'tutor' are accepted; anything else becomes 'student'.
--    (Admins are still made by a super admin changing the role, as before.)
-- ---------------------------------------------------------------------------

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
  end if;
  return new;
end;
$function$;

-- ---------------------------------------------------------------------------
-- 2. current_user_role(): return 'none' (not NULL) when the caller has no profile.
--    The admin checks are written as  current_user_role() not in ('admin','super_admin').
--    With NULL that expression is NULL, so the check silently passed for visitors who
--    were not logged in and for logged-in accounts that have no profile row.
-- ---------------------------------------------------------------------------

create or replace function public.current_user_role()
returns text
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce((select role from public.profiles where id = auth.uid()), 'none');
$$;

-- ---------------------------------------------------------------------------
-- 3. Admin functions: logged-out visitors should not be able to call them at all.
-- ---------------------------------------------------------------------------

revoke execute on function public.admin_grant_premium_days(uuid, integer) from public, anon;
revoke execute on function public.admin_refund_payment(uuid, text) from public, anon;
revoke execute on function public.admin_resolve_payment(uuid, text) from public, anon;
revoke execute on function public.approve_withdrawal(uuid) from public, anon;
revoke execute on function public.dismiss_topic_flag(uuid) from public, anon;
revoke execute on function public.fulfill_course_request(uuid) from public, anon;
revoke execute on function public.fulfill_structure_request(uuid, uuid) from public, anon;
revoke execute on function public.get_flagged_topics() from public, anon;
revoke execute on function public.mark_bundle_paid(uuid[], uuid) from public, anon;
revoke execute on function public.mark_enrollment_paid(uuid) from public, anon;
revoke execute on function public.reject_course_request(uuid, text) from public, anon;
revoke execute on function public.reject_structure_request(uuid, text) from public, anon;
revoke execute on function public.toggle_topic_hidden(uuid) from public, anon;

-- ---------------------------------------------------------------------------
-- 4. Scheduled jobs: only the database scheduler (pg_cron, runs as postgres) needs these.
--    Right now anyone can call them over the API, e.g. run_league_cycle() resets
--    everyone's weekly EXP and moves them between leagues.
-- ---------------------------------------------------------------------------

revoke execute on function public.run_league_cycle() from public, anon, authenticated;
revoke execute on function public.run_tutor_league_cycle() from public, anon, authenticated;
revoke execute on function public.run_daily_compliance_checks() from public, anon, authenticated;
revoke execute on function public.reset_stale_streaks() from public, anon, authenticated;
revoke execute on function public.send_trial_ending_reminders() from public, anon, authenticated;