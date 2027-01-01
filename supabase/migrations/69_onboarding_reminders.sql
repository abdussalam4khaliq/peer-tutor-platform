-- Nudge students who signed up and then did nothing. At most 3 reminders, 4 days apart.
create function public.send_onboarding_reminders() returns void language sql security definer set search_path = public as $$
  insert into notifications (profile_id, type, title, body, link)
  select p.id, 'study_reminder', 'Your notes are waiting', 'Open or add a course and take your first test. It takes a few minutes.', '/notes'
  from profiles p
  where p.role = 'student' and p.status = 'active' and p.department_id is not null
    and p.created_at < now() - interval '2 days'
    and not exists (select 1 from school_test_attempts a where a.profile_id = p.id)
    and not exists (select 1 from note_sources n where n.uploader_id = p.id)
    and not exists (select 1 from study_plans s where s.profile_id = p.id)
    and (select count(*) from notifications n where n.profile_id = p.id and n.title = 'Your notes are waiting') < 3
    and not exists (select 1 from notifications n where n.profile_id = p.id and n.title = 'Your notes are waiting' and n.created_at > now() - interval '4 days')
$$;
revoke all on function public.send_onboarding_reminders() from public, anon, authenticated;
select cron.schedule('onboarding-reminders', '0 17 * * *', $$select public.send_onboarding_reminders();$$);  -- 6 pm Nigeria
