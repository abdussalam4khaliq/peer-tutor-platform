-- Screens now show this week's EXP (period_exp). total_exp stays as the lifetime record.
-- Make the student leaderboard rank by the week as well.
do $$
declare f regprocedure; d text;
begin
  foreach f in array array['public.get_leaderboard(text,uuid,integer)'::regprocedure, 'public.get_my_rank(text,uuid)'::regprocedure] loop
    d := pg_get_functiondef(f);
    if position('s.total_exp' in d) = 0 then raise exception '% has no s.total_exp, stopping', f; end if;
    execute replace(d, 's.total_exp', 's.period_exp');
  end loop;
end $$;

-- the league job only resets students who have a department; this covers everyone else
select cron.schedule('weekly-exp-reset', '5 0 * * 1', $$update public.student_stats set period_exp = 0 where period_exp <> 0$$);
