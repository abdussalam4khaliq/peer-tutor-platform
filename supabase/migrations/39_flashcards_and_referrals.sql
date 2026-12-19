-- 39_flashcards_and_referrals.sql
-- Batch 1 of the student-requested features.
--
--   * Referral rewards in premium days: when a friend you invited buys their first pass, you earn
--     premium days (earned days work on every course). Capped per month. Reversed on a refund.
--   * Flashcards: AI writes cards from each topic's notes (cheap model, shared by the whole school);
--     each student gets a spaced-repetition schedule (Again / Hard / Good / Easy).
--
-- Run this BEFORE deploying the new site files.

-- ---------------------------------------------------------------------------
-- 1. Settings and constraint updates
-- ---------------------------------------------------------------------------

alter table public.site_settings
  add column if not exists referral_premium_days integer not null default 14
    check (referral_premium_days >= 0),
  add column if not exists referral_monthly_cap_days integer not null default 60
    check (referral_monthly_cap_days >= 0);

alter table public.school_topics
  add column if not exists flashcards_for_count integer not null default 0;

do $$
declare c text;
begin
  select conname into c from pg_constraint
  where conrelid = 'public.note_jobs'::regclass and contype = 'c'
    and pg_get_constraintdef(oid) like '%generate_questions%';
  if c is not null then
    execute format('alter table public.note_jobs drop constraint %I', c);
  end if;

  select conname into c from pg_constraint
  where conrelid = 'public.ai_usage'::regclass and contype = 'c'
    and pg_get_constraintdef(oid) like '%note_compile%';
  if c is not null then
    execute format('alter table public.ai_usage drop constraint %I', c);
  end if;
end $$;

alter table public.note_jobs add constraint note_jobs_kind_check
  check (kind in ('rebuild_topic', 'reorder_course', 'backfill_outline', 'generate_questions',
                  'review_attempt', 'generate_flashcards'));

alter table public.ai_usage add constraint ai_usage_kind_check
  check (kind in ('note_compile', 'topic_match', 'test_generate', 'explain', 'past_question_exam',
                  'flashcard_generate'));

-- ---------------------------------------------------------------------------
-- 2. Flashcards
-- ---------------------------------------------------------------------------

create table if not exists public.school_topic_flashcards (
  id uuid primary key default gen_random_uuid(),
  school_topic_id uuid not null references public.school_topics(id) on delete cascade,
  front text not null check (char_length(btrim(front)) between 2 and 400),
  back text not null check (char_length(btrim(back)) between 1 and 800),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists school_topic_flashcards_topic_idx
  on public.school_topic_flashcards (school_topic_id) where active;

create table if not exists public.flashcard_progress (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  flashcard_id uuid not null references public.school_topic_flashcards(id) on delete cascade,
  due_at timestamptz not null default now(),
  interval_days integer not null default 0,
  ease numeric(3, 2) not null default 2.50,
  reps integer not null default 0,
  lapses integer not null default 0,
  last_reviewed_at timestamptz,
  primary key (profile_id, flashcard_id)
);
create index if not exists flashcard_progress_due_idx on public.flashcard_progress (profile_id, due_at);

alter table public.school_topic_flashcards enable row level security;
alter table public.flashcard_progress enable row level security;

drop policy if exists "view flashcards of own school topics" on public.school_topic_flashcards;
create policy "view flashcards of own school topics"
  on public.school_topic_flashcards for select to authenticated
  using (exists (select 1 from public.school_topics st
                 join public.school_courses sc on sc.id = st.school_course_id
                 where st.id = school_topic_flashcards.school_topic_id
                   and not st.hidden
                   and sc.school_id = public.current_user_school_id())
         or public.current_user_role() in ('admin', 'super_admin'));

drop policy if exists "view own flashcard progress" on public.flashcard_progress;
create policy "view own flashcard progress"
  on public.flashcard_progress for select to authenticated
  using (profile_id = auth.uid());

-- One call returns today's session: cards that are due, then a few new ones.
create or replace function public.get_flashcard_session(p_topic uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid := auth.uid();
  v_topic public.school_topics;
  v_total integer;
  v_due integer;
  v_new integer;
  v_learned integer;
  v_cards jsonb;
begin
  if v_uid is null then
    raise exception 'Not signed in';
  end if;

  select st.* into v_topic
  from public.school_topics st
  join public.school_courses sc on sc.id = st.school_course_id
  where st.id = p_topic and not st.hidden and sc.school_id = public.current_user_school_id();
  if not found then
    raise exception 'Topic not found';
  end if;

  select count(*) into v_total
  from public.school_topic_flashcards where school_topic_id = p_topic and active;

  if v_total < 4 then
    if exists (select 1 from public.note_jobs
               where kind = 'generate_flashcards' and school_topic_id = p_topic
                 and status = 'failed' and processed_at > now() - interval '30 minutes') then
      return jsonb_build_object('status', 'unavailable');
    end if;
    perform public.enqueue_note_job('generate_flashcards', v_topic.school_course_id, p_topic, v_uid);
    return jsonb_build_object('status', 'preparing');
  end if;

  -- the notes have grown: add cards for the new material in the background
  if v_topic.contribution_count - v_topic.flashcards_for_count >= 3 then
    perform public.enqueue_note_job('generate_flashcards', v_topic.school_course_id, p_topic, v_uid);
  end if;

  select count(*) filter (where p.flashcard_id is not null and p.due_at <= now()),
         count(*) filter (where p.flashcard_id is null),
         count(*) filter (where p.interval_days >= 21)
  into v_due, v_new, v_learned
  from public.school_topic_flashcards f
  left join public.flashcard_progress p on p.flashcard_id = f.id and p.profile_id = v_uid
  where f.school_topic_id = p_topic and f.active;

  with base as (
    select f.id, f.front, f.back, (p.flashcard_id is null) as is_new, p.due_at,
           row_number() over (partition by (p.flashcard_id is null) order by p.due_at, random()) as rn
    from public.school_topic_flashcards f
    left join public.flashcard_progress p on p.flashcard_id = f.id and p.profile_id = v_uid
    where f.school_topic_id = p_topic and f.active
      and (p.flashcard_id is null or p.due_at <= now())
  ),
  picked as (
    select * from base where (not is_new and rn <= 20) or (is_new and rn <= 10)
  ),
  ordered as (
    select *, row_number() over (order by is_new, due_at, random()) as pos from picked
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'front', front, 'back', back, 'is_new', is_new)
                            order by pos), '[]'::jsonb)
  into v_cards
  from ordered;

  return jsonb_build_object(
    'status', 'ready',
    'cards', v_cards,
    'stats', jsonb_build_object('total', v_total, 'due', v_due, 'new', v_new, 'learned', v_learned)
  );
end;
$$;

-- Spaced repetition (a simple SM-2 style schedule)
create or replace function public.review_flashcard(p_card uuid, p_rating text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid := auth.uid();
  pr public.flashcard_progress;
  v_ease numeric := 2.5;
  v_int integer := 0;
  v_reps integer := 0;
  v_lapses integer := 0;
  v_due timestamptz;
begin
  if v_uid is null then
    raise exception 'Not signed in';
  end if;
  if p_rating not in ('again', 'hard', 'good', 'easy') then
    raise exception 'Unknown rating';
  end if;

  if not exists (
    select 1 from public.school_topic_flashcards f
    join public.school_topics st on st.id = f.school_topic_id
    join public.school_courses sc on sc.id = st.school_course_id
    where f.id = p_card and f.active and not st.hidden and sc.school_id = public.current_user_school_id()
  ) then
    raise exception 'Card not found';
  end if;

  select * into pr from public.flashcard_progress where profile_id = v_uid and flashcard_id = p_card;
  if found then
    v_ease := pr.ease;
    v_int := pr.interval_days;
    v_reps := pr.reps;
    v_lapses := pr.lapses;
  end if;

  if p_rating = 'again' then
    v_lapses := v_lapses + 1;
    v_reps := 0;
    v_int := 0;
    v_ease := greatest(1.3, v_ease - 0.2);
    v_due := now() + interval '10 minutes';
  else
    if p_rating = 'hard' then
      v_int := greatest(1, round(v_int * 1.2)::integer);
      v_ease := greatest(1.3, v_ease - 0.15);
    elsif p_rating = 'good' then
      v_int := case when v_reps = 0 then 1 when v_reps = 1 then 3 else round(v_int * v_ease)::integer end;
    else
      v_int := case when v_reps = 0 then 3 when v_reps = 1 then 6 else round(v_int * v_ease * 1.3)::integer end;
      v_ease := least(3.0, v_ease + 0.15);
    end if;
    v_reps := v_reps + 1;
    v_due := now() + make_interval(days => v_int);
  end if;

  insert into public.flashcard_progress
    (profile_id, flashcard_id, due_at, interval_days, ease, reps, lapses, last_reviewed_at)
  values (v_uid, p_card, v_due, v_int, v_ease, v_reps, v_lapses, now())
  on conflict (profile_id, flashcard_id) do update
    set due_at = excluded.due_at, interval_days = excluded.interval_days, ease = excluded.ease,
        reps = excluded.reps, lapses = excluded.lapses, last_reviewed_at = excluded.last_reviewed_at;

  perform public.bump_student_streak(v_uid, current_date);

  return jsonb_build_object('interval_days', v_int, 'due_at', v_due);
end;
$$;

-- per-topic numbers for the reader and the progress page
create or replace function public.my_flashcard_summary()
returns table (school_topic_id uuid, school_course_id uuid, total_cards bigint,
               due_cards bigint, new_cards bigint, learned_cards bigint)
language sql
stable
security definer
set search_path to 'public'
as $$
  select st.id, st.school_course_id,
         count(f.id),
         count(*) filter (where p.flashcard_id is not null and p.due_at <= now()),
         count(*) filter (where p.flashcard_id is null),
         count(*) filter (where p.interval_days >= 21)
  from public.school_topics st
  join public.school_courses sc on sc.id = st.school_course_id
                               and sc.school_id = public.current_user_school_id()
  join public.school_topic_flashcards f on f.school_topic_id = st.id and f.active
  left join public.flashcard_progress p on p.flashcard_id = f.id and p.profile_id = auth.uid()
  where not st.hidden
  group by st.id, st.school_course_id;
$$;

revoke all on function public.get_flashcard_session(uuid) from public, anon;
revoke all on function public.review_flashcard(uuid, text) from public, anon;
revoke all on function public.my_flashcard_summary() from public, anon;

-- ---------------------------------------------------------------------------
-- 3. Referral summary for the Premium page
-- ---------------------------------------------------------------------------

create or replace function public.my_referral_summary()
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
  select jsonb_build_object(
    'reward_days', (select referral_premium_days from public.site_settings where id),
    'friends_rewarded', (select count(*) from public.referral_credits
                         where referrer_id = auth.uid() and enrollment_id is null and coalesce(reward_days, 0) > 0),
    'days_earned', coalesce((select sum(reward_days) from public.referral_credits
                             where referrer_id = auth.uid() and enrollment_id is null), 0)
  );
$$;

revoke all on function public.my_referral_summary() from public, anon;

-- ---------------------------------------------------------------------------
-- 4. Replaced functions (referral rewards)
--    grant_premium_days_internal: also caps 'referral' days per month
--    complete_premium_order: rewards the inviter on the buyer's first paid pass
--    process_premium_refund: takes the referral reward back if the pass is refunded
-- ---------------------------------------------------------------------------

create or replace function public.grant_premium_days_internal(
  p_profile uuid, p_days integer, p_reason text, p_reference uuid default null)
returns integer language plpgsql security definer set search_path to 'public' as $$
declare
  v_cap integer;
  v_used integer;
  v_grant integer := p_days;
begin
  if p_days is null or p_days = 0 then
    return 0;
  end if;

  if p_reason in ('upload_reward', 'referral') then
    select case when p_reason = 'referral' then referral_monthly_cap_days else upload_reward_monthly_cap_days end
    into v_cap from public.site_settings where id;
    select coalesce(sum(days), 0) into v_used
    from public.premium_grants
    where profile_id = p_profile and reason = p_reason
      and created_at >= date_trunc('month', now());
    v_grant := greatest(least(p_days, coalesce(v_cap, 0) - v_used), 0);
    if v_grant = 0 then
      return 0;
    end if;
  end if;

  insert into public.premium_grants (profile_id, days, reason, reference_id)
  values (p_profile, v_grant, p_reason, p_reference);

  update public.profiles
  set premium_until = case
        when v_grant > 0 then greatest(coalesce(premium_until, now()), now())
        else coalesce(premium_until, now())
      end + make_interval(days => v_grant),
      paid_until = case
        when p_reason in ('purchase', 'admin') then
          case
            when v_grant > 0 then greatest(coalesce(paid_until, now()), now())
            else coalesce(paid_until, now())
          end + make_interval(days => v_grant)
        else paid_until
      end
  where id = p_profile;

  return v_grant;
end;
$$;

create or replace function public.complete_premium_order(
  p_reference text, p_amount_kobo bigint, p_currency text,
  p_transaction_id text default null, p_channel text default null, p_fee_kobo bigint default null)
returns text
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  o public.premium_orders;
  pl public.premium_plans;
  v_sub uuid;
  v_ends timestamptz;
  v_code text;
  c uuid;
  v_referrer uuid;
  v_ref_days integer;
  v_ref_granted integer;
begin
  select * into o from public.premium_orders where reference = p_reference for update;
  if not found then
    return 'not_found';
  end if;
  if o.status = 'success' then
    return 'already_processed';
  end if;
  if o.status <> 'pending' then
    return 'invalid_status';
  end if;

  if p_currency is distinct from 'NGN' or p_amount_kobo is distinct from o.amount_kobo then
    update public.premium_orders
    set status = 'failed',
        note = format('Amount or currency mismatch: expected %s kobo NGN, got %s kobo %s', o.amount_kobo, p_amount_kobo, p_currency)
    where id = o.id;
    return 'amount_mismatch';
  end if;

  select * into pl from public.premium_plans where id = o.plan_id;
  v_ends := now() + make_interval(months => pl.duration_months);
  v_code := case when pl.seats > 1
                 then upper(substr(md5(random()::text || clock_timestamp()::text || o.id::text), 1, 10))
                 else null end;

  insert into public.premium_subscriptions
    (order_id, owner_id, plan_id, course_slots, seats, starts_at, ends_at, invite_code)
  values (o.id, o.buyer_id, pl.id, pl.course_count, pl.seats, now(), v_ends, v_code)
  returning id into v_sub;

  foreach c in array o.school_course_ids loop
    insert into public.premium_course_access (subscription_id, profile_id, school_course_id, ends_at)
    values (v_sub, o.buyer_id, c, v_ends)
    on conflict do nothing;
  end loop;

  update public.premium_orders
  set status = 'success', paid_at = now(),
      paystack_transaction_id = p_transaction_id, channel = p_channel, fee_kobo = p_fee_kobo
  where id = o.id;

  -- the person who invited the buyer earns premium days on the buyer's first paid pass
  select referred_by into v_referrer from public.profiles where id = o.buyer_id;
  if v_referrer is not null and v_referrer <> o.buyer_id
     and not exists (select 1 from public.referral_credits
                     where referred_student_id = o.buyer_id and enrollment_id is null) then
    select referral_premium_days into v_ref_days from public.site_settings where id;
    if coalesce(v_ref_days, 0) > 0 then
      v_ref_granted := public.grant_premium_days_internal(v_referrer, v_ref_days, 'referral', o.id);
      insert into public.referral_credits (referrer_id, referred_student_id, amount, reward_days)
      values (v_referrer, o.buyer_id, 0, v_ref_granted);
      if v_ref_granted > 0 then
        perform public.notify(
          v_referrer, 'payment', 'Referral reward',
          format('A friend you invited just got premium. You earned %s premium days.', v_ref_granted),
          '/premium');
      end if;
    end if;
  end if;

  perform public.notify(
    o.buyer_id, 'payment', 'Premium is active',
    format('Your %s is active until %s.', pl.name, to_char(v_ends at time zone 'Africa/Lagos', 'DD Mon YYYY')),
    '/premium');

  return 'success';
end;
$$;

create or replace function public.process_premium_refund(p_reference text, p_note text default null)
returns text
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  o public.premium_orders;
  v_sub uuid;
  g record;
begin
  select * into o from public.premium_orders where reference = p_reference for update;
  if not found then
    return 'not_found';
  end if;
  if o.status = 'refunded' then
    return 'already_refunded';
  end if;
  if o.status <> 'success' then
    return 'invalid_status';
  end if;

  select id into v_sub from public.premium_subscriptions where order_id = o.id;
  if v_sub is not null then
    update public.premium_subscriptions set status = 'refunded', ends_at = now() where id = v_sub;
    update public.premium_course_access set ends_at = now() where subscription_id = v_sub;
  end if;
  update public.premium_orders
  set status = 'refunded', note = coalesce(p_note, note)
  where id = o.id;

  -- take back any referral reward this order earned
  for g in
    select profile_id, sum(days) as days from public.premium_grants
    where reference_id = o.id and reason = 'referral'
    group by profile_id having sum(days) > 0
  loop
    perform public.grant_premium_days_internal(g.profile_id, -g.days::integer, 'reversal', o.id);
  end loop;

  return 'refunded';
end;
$$;

revoke all on function public.grant_premium_days_internal(uuid, integer, text, uuid) from public, anon, authenticated;
grant execute on function public.grant_premium_days_internal(uuid, integer, text, uuid) to service_role;
revoke all on function public.complete_premium_order(text, bigint, text, text, text, bigint) from public, anon, authenticated;
grant execute on function public.complete_premium_order(text, bigint, text, text, text, bigint) to service_role;
revoke all on function public.process_premium_refund(text, text) from public, anon, authenticated;
grant execute on function public.process_premium_refund(text, text) to service_role;
