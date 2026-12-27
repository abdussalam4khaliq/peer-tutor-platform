-- Moves unused tutor-era tables out of the way. Nothing is deleted.
-- To undo one:  alter table archive.<name> set schema public;
begin;

create schema if not exists archive;
revoke all on schema archive from public, anon, authenticated;

-- the daily streak job also updated tutor_stats, which is moving
create or replace function public.reset_stale_streaks() returns void language sql security definer set search_path = public as $$
  update public.student_stats set current_streak = 0
  where current_streak <> 0 and last_activity_date < current_date - 1;
$$;

select cron.unschedule(jobid) from cron.job where jobname = 'quiz-notifications';

do $$
declare t text;
begin
  foreach t in array array['topics','course_content','course_lesson_plans','course_requests','quizzes','quiz_questions',
    'quiz_attempts','quiz_answers','test_attempts','question_bank','forum_questions','forum_replies','forum_ratings',
    'tutor_stats','tutor_applications','posting_compliance_log','missed_posting_days_log'] loop
    if to_regclass('public.' || t) is not null then
      execute format('alter table public.%I set schema archive', t);
    end if;
  end loop;
end $$;

commit;
