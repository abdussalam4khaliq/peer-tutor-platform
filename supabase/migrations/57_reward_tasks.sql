create table public.reward_tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  newcomer boolean not null default false,  -- true: window_days from signup. false: open until ends_at
  window_days integer not null default 7 check (window_days between 1 and 60),
  ends_at timestamptz,
  reward_days integer not null check (reward_days between 1 and 30),
  tests integer not null default 0, cards integer not null default 0, plans integer not null default 0,
  uploads integer not null default 0, invites integer not null default 0,
  upload_or_invite boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check (tests + cards + plans + uploads + invites > 0),
  check (newcomer or ends_at is not null)
);
create table public.reward_task_claims (
  task_id uuid not null references public.reward_tasks(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  primary key (task_id, profile_id)
);
alter table public.reward_tasks enable row level security;
alter table public.reward_task_claims enable row level security;
alter table public.premium_grants drop constraint premium_grants_reason_check;
alter table public.premium_grants add constraint premium_grants_reason_check check (reason in ('purchase','upload_reward','referral','admin','reversal','task'));

-- the signed-in student's open tasks with progress. Only activity inside the task's window counts.
create function public.my_tasks() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare me profiles; t reward_tasks; s timestamptz; e timestamptz; result jsonb := '[]'; goals jsonb; done boolean;
  a int; b int; c int; d int; f int;
begin
  select * into me from profiles where id = auth.uid();
  if me.id is null or me.role in ('admin', 'super_admin') or not is_active_user() then return result; end if;
  for t in select * from reward_tasks where active order by newcomer desc, created_at loop
    s := case when t.newcomer then me.created_at else t.created_at end;
    e := case when t.newcomer then me.created_at + make_interval(days => t.window_days) else t.ends_at end;
    continue when now() > e or (t.newcomer and me.created_at < t.created_at);
    select count(distinct school_topic_id) into a from school_test_attempts where profile_id = me.id and status = 'submitted' and submitted_at between s and e;
    select count(*) into b from flashcard_progress where profile_id = me.id and last_reviewed_at between s and e;
    select count(*) into c from study_plans where profile_id = me.id and created_at between s and e;
    select count(distinct source_id) into d from note_contributions where contributor_id = me.id and not hidden and created_at between s and e;
    select count(*) into f from profiles p where p.referred_by = me.id and p.created_at between s and e
      and exists (select 1 from school_test_attempts x where x.profile_id = p.id and x.status = 'submitted');
    done := a >= t.tests and b >= t.cards and c >= t.plans and
      case when t.upload_or_invite then (t.uploads > 0 and d >= t.uploads) or (t.invites > 0 and f >= t.invites)
           else d >= t.uploads and f >= t.invites end;
    select coalesce(jsonb_agg(jsonb_build_object('label', label, 'have', least(have, need), 'need', need, 'href', href)), '[]') into goals
      from (values ('Take topic tests', a, t.tests, '/notes'), ('Review flashcards', b, t.cards, '/notes'), ('Create a study plan', c, t.plans, '/planner'),
        (case when t.upload_or_invite then 'Upload a note (or invite a friend instead)' else 'Upload notes' end, d, t.uploads, '/notes'),
        (case when t.upload_or_invite then 'Invite a friend who takes a test (or upload instead)' else 'Invite friends who take a test' end, f, t.invites, '/dashboard')
      ) g(label, have, need, href) where need > 0;
    result := result || jsonb_build_object('id', t.id, 'title', t.title, 'reward', t.reward_days, 'ends_at', e, 'goals', goals, 'done', done,
      'claimed', exists (select 1 from reward_task_claims where task_id = t.id and profile_id = me.id));
  end loop;
  return result;
end $$;

create function public.claim_task(p_task uuid) returns void language plpgsql security definer set search_path = public as $$
declare x jsonb; n int;
begin
  select v into x from jsonb_array_elements(my_tasks()) v where v ->> 'id' = p_task::text;
  if not coalesce((x ->> 'done')::boolean, false) then raise exception 'Not finished yet'; end if;
  insert into reward_task_claims values (p_task, auth.uid()) on conflict do nothing;
  get diagnostics n = row_count;
  if n = 1 then perform grant_premium_days_internal(auth.uid(), (x ->> 'reward')::int, 'task', p_task); end if;
end $$;
revoke all on function public.my_tasks(), public.claim_task(uuid) from public, anon;
grant execute on function public.my_tasks(), public.claim_task(uuid) to authenticated;

-- admins create, switch off and list tasks through the table itself
create policy "admins manage tasks" on public.reward_tasks for all to authenticated
  using (public.current_user_role() in ('admin', 'super_admin')) with check (public.current_user_role() in ('admin', 'super_admin'));

insert into public.reward_tasks (title, newcomer, reward_days, tests, cards, plans, uploads, invites, upload_or_invite)
values ('Your first week', true, 5, 1, 10, 1, 1, 1, true);
