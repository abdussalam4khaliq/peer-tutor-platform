-- "malformed array literal" when creating a plan: Postgres read 'test' as a whole array, not one item.
do $$
declare d text; k text;
begin
  d := pg_get_functiondef('public.generate_study_plan(uuid)'::regprocedure);
  foreach k in array array['test', 'revise', 'flashcards'] loop
    d := replace(d, format('v_kinds || %L;', k), format('v_kinds || %L::text;', k));
  end loop;
  if d !~ 'v_kinds \|\| ''test''::text' then raise exception 'generate_study_plan looks different, stopping'; end if;
  execute d;
end $$;
