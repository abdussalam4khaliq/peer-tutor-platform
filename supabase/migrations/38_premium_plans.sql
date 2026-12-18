-- 38_premium_plans.sql
-- Premium payments for school notes: per-course passes, group passes, quota tied to what is paid.
--
--   * premium_plans         : the packages (editable prices live here)
--   * premium_orders        : one row per Paystack checkout
--   * premium_subscriptions : an active pass (owner, ends_at, group invite code)
--   * premium_course_access : who has premium on which school course, and until when
--   * premium_group_members : friends added to a group pass
--   * upload limits now depend on paid courses; a PDF counts as several uploads
--   * tests/retakes/AI review check premium PER COURSE (earned days still count everywhere)
--
-- Run this BEFORE deploying the new site files. Nothing here moves money by itself:
-- access is only granted by complete_premium_order(), which the server calls after Paystack confirms.

-- ---------------------------------------------------------------------------
-- 1. Settings
-- ---------------------------------------------------------------------------

alter table public.site_settings
  add column if not exists paid_uploads_per_course integer not null default 12
    check (paid_uploads_per_course >= 0),
  add column if not exists pdf_upload_weight integer not null default 3
    check (pdf_upload_weight >= 1);

-- ---------------------------------------------------------------------------
-- 2. Plans (prices are in naira and can be edited later in the table)
-- ---------------------------------------------------------------------------

create table if not exists public.premium_plans (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text not null default '',
  course_count integer not null check (course_count between 1 and 10),
  duration_months integer not null check (duration_months between 1 and 12),
  seats integer not null default 1 check (seats between 1 and 10),
  price_naira integer not null check (price_naira >= 100),
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

insert into public.premium_plans (name, description, course_count, duration_months, seats, price_naira, sort_order)
select * from (values
  ('1 course · 1 month',   'Premium on one course for a month. Good for exam rush.',                    1, 1, 1,  700, 1),
  ('1 course · semester',  'Premium on one course for a full 4-month semester.',                       1, 4, 1, 1800, 2),
  ('3 courses · semester', 'Premium on up to 3 courses for a full 4-month semester.',                  3, 4, 1, 4500, 3),
  ('5 courses · semester', 'Premium on up to 5 courses for a full 4-month semester.',                  5, 4, 1, 7500, 4),
  ('Study group · semester', 'One course for you and up to 3 friends, for a full 4-month semester.',   1, 4, 4, 5500, 5)
) as v(name, description, course_count, duration_months, seats, price_naira, sort_order)
where not exists (select 1 from public.premium_plans);

-- the tutor-era plans are retired (their history stays in the database)
update public.payment_plans set active = false where active;

-- ---------------------------------------------------------------------------
-- 3. Orders, subscriptions, access
-- ---------------------------------------------------------------------------

create table if not exists public.premium_orders (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  buyer_id uuid not null references public.profiles(id) on delete cascade,
  plan_id uuid not null references public.premium_plans(id),
  school_course_ids uuid[] not null,
  amount_kobo bigint not null check (amount_kobo > 0),
  status text not null default 'pending' check (status in ('pending', 'success', 'failed', 'refunded')),
  paystack_transaction_id text,
  channel text,
  fee_kobo bigint,
  note text,
  paid_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists premium_orders_buyer_idx on public.premium_orders (buyer_id, created_at desc);

create table if not exists public.premium_subscriptions (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.premium_orders(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  plan_id uuid not null references public.premium_plans(id),
  course_slots integer not null,
  seats integer not null,
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  status text not null default 'active' check (status in ('active', 'refunded')),
  invite_code text unique,
  created_at timestamptz not null default now()
);
create index if not exists premium_subscriptions_owner_idx on public.premium_subscriptions (owner_id);

create table if not exists public.premium_group_members (
  subscription_id uuid not null references public.premium_subscriptions(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (subscription_id, profile_id)
);

create table if not exists public.premium_course_access (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.premium_subscriptions(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  school_course_id uuid not null references public.school_courses(id) on delete cascade,
  ends_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (subscription_id, profile_id, school_course_id)
);
create index if not exists premium_course_access_lookup_idx
  on public.premium_course_access (profile_id, school_course_id, ends_at);

alter table public.premium_plans enable row level security;
alter table public.premium_orders enable row level security;
alter table public.premium_subscriptions enable row level security;
alter table public.premium_group_members enable row level security;
alter table public.premium_course_access enable row level security;

drop policy if exists "signed-in users view active plans" on public.premium_plans;
create policy "signed-in users view active plans"
  on public.premium_plans for select to authenticated
  using (active or public.current_user_role() in ('admin', 'super_admin'));

drop policy if exists "view own premium orders" on public.premium_orders;
create policy "view own premium orders"
  on public.premium_orders for select to authenticated
  using (buyer_id = auth.uid() or public.current_user_role() in ('admin', 'super_admin'));

drop policy if exists "view own premium subscriptions" on public.premium_subscriptions;
create policy "view own premium subscriptions"
  on public.premium_subscriptions for select to authenticated
  using (owner_id = auth.uid() or public.current_user_role() in ('admin', 'super_admin'));

drop policy if exists "view own premium access" on public.premium_course_access;
create policy "view own premium access"
  on public.premium_course_access for select to authenticated
  using (profile_id = auth.uid() or public.current_user_role() in ('admin', 'super_admin'));

drop policy if exists "view own group membership" on public.premium_group_members;
create policy "view own group membership"
  on public.premium_group_members for select to authenticated
  using (profile_id = auth.uid() or public.current_user_role() in ('admin', 'super_admin'));

-- ---------------------------------------------------------------------------
-- 4. Who has premium where, and the upload limit
-- ---------------------------------------------------------------------------

create or replace function public.is_premium_for_course(p_school_course uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select public.is_premium()
      or exists (select 1 from public.premium_course_access a
                 where a.profile_id = auth.uid()
                   and a.school_course_id = p_school_course
                   and a.ends_at > now());
$$;

-- true when the user has paid for anything (or is an admin): used for the upload limit
create or replace function public.is_paid_premium()
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select coalesce((select paid_until > now() from public.profiles where id = auth.uid()), false)
      or coalesce(public.current_user_role() in ('admin', 'super_admin'), false)
      or exists (select 1 from public.premium_course_access a
                 where a.profile_id = auth.uid() and a.ends_at > now());
$$;

create or replace function public.upload_weight(p_kind text)
returns integer
language sql
stable
security definer
set search_path to 'public'
as $$
  select case when p_kind = 'pdf'
              then coalesce((select pdf_upload_weight from public.site_settings where id), 3)
              else 1 end;
$$;

create or replace function public.my_uploads_remaining()
returns integer
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  s public.site_settings;
  v_limit integer;
  v_used integer;
  v_courses integer;
  v_global_paid boolean;
begin
  select * into s from public.site_settings where id;

  select count(distinct school_course_id) into v_courses
  from public.premium_course_access
  where profile_id = auth.uid() and ends_at > now();

  v_global_paid := coalesce((select paid_until > now() from public.profiles where id = auth.uid()), false)
                   or coalesce(public.current_user_role() in ('admin', 'super_admin'), false);

  if v_global_paid then
    v_limit := s.premium_monthly_uploads;
  elsif v_courses > 0 then
    v_limit := least(s.premium_monthly_uploads, v_courses * s.paid_uploads_per_course);
  else
    v_limit := s.free_monthly_uploads;
  end if;

  -- a PDF counts as several uploads; a file refused for being too long was never billed, so it is free
  select coalesce(sum(case when kind = 'pdf' then s.pdf_upload_weight else 1 end), 0) into v_used
  from public.note_sources
  where uploader_id = auth.uid()
    and created_at >= date_trunc('month', now())
    and not (status = 'failed' and error like 'This file is too long%');

  return greatest(v_limit - v_used, 0);
end;
$$;

drop policy if exists "upload to own school course within quota" on public.note_sources;
create policy "upload to own school course within quota"
  on public.note_sources for insert to authenticated
  with check (uploader_id = auth.uid()
              and status = 'pending'
              and added_value is null
              and attempts = 0
              and rewarded = false
              and split_part(storage_path, '/', 1) = auth.uid()::text
              and public.is_active_user()
              and public.my_uploads_remaining() >= public.upload_weight(kind)
              and exists (select 1 from public.school_courses sc
                          where sc.id = note_sources.school_course_id
                            and sc.school_id = public.current_user_school_id()));

-- ---------------------------------------------------------------------------
-- 5. Paying: called by the server only, after Paystack has confirmed the money
-- ---------------------------------------------------------------------------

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
  return 'refunded';
end;
$$;

create or replace function public.flag_premium_order(p_reference text, p_note text)
returns void
language sql
security definer
set search_path to 'public'
as $$
  update public.premium_orders
  set note = left(coalesce(note || E'\n', '') || p_note, 1000)
  where reference = p_reference;
$$;

revoke all on function public.complete_premium_order(text, bigint, text, text, text, bigint) from public, anon, authenticated;
revoke all on function public.process_premium_refund(text, text) from public, anon, authenticated;
revoke all on function public.flag_premium_order(text, text) from public, anon, authenticated;
grant execute on function public.complete_premium_order(text, bigint, text, text, text, bigint) to service_role;
grant execute on function public.process_premium_refund(text, text) to service_role;
grant execute on function public.flag_premium_order(text, text) to service_role;

-- ---------------------------------------------------------------------------
-- 6. Group passes and course slots
-- ---------------------------------------------------------------------------

create or replace function public.preview_premium_invite(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  s public.premium_subscriptions;
  v_used integer;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  select * into s from public.premium_subscriptions
  where invite_code = upper(btrim(p_code)) and status = 'active' and ends_at > now();
  if not found then
    return jsonb_build_object('valid', false);
  end if;
  select 1 + count(*) into v_used from public.premium_group_members where subscription_id = s.id;
  return jsonb_build_object(
    'valid', true,
    'plan_name', (select name from public.premium_plans where id = s.plan_id),
    'owner_name', coalesce((select split_part(full_name, ' ', 1) from public.profiles where id = s.owner_id), 'A classmate'),
    'seats_left', greatest(s.seats - v_used, 0),
    'ends_at', s.ends_at,
    'is_owner', s.owner_id = auth.uid(),
    'already_member', exists (select 1 from public.premium_group_members m
                              where m.subscription_id = s.id and m.profile_id = auth.uid()),
    'courses', coalesce((select jsonb_agg(jsonb_build_object('id', sc.id, 'code', sc.code, 'title', sc.title))
                         from public.school_courses sc
                         where sc.id in (select school_course_id from public.premium_course_access
                                         where subscription_id = s.id and profile_id = s.owner_id)), '[]'::jsonb)
  );
end;
$$;

create or replace function public.join_premium_group(p_code text)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  s public.premium_subscriptions;
  v_used integer;
  v_school uuid := public.current_user_school_id();
  r record;
  v_added integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  if not public.is_active_user() then
    raise exception 'Your account cannot join a group pass';
  end if;

  select * into s from public.premium_subscriptions
  where invite_code = upper(btrim(p_code)) and status = 'active' and ends_at > now()
  for update;
  if not found then
    raise exception 'This invite link is not valid any more';
  end if;
  if s.owner_id = auth.uid() then
    raise exception 'This is your own group pass';
  end if;
  if exists (select 1 from public.premium_group_members where subscription_id = s.id and profile_id = auth.uid()) then
    raise exception 'You have already joined this group pass';
  end if;

  select 1 + count(*) into v_used from public.premium_group_members where subscription_id = s.id;
  if v_used >= s.seats then
    raise exception 'This group pass is full';
  end if;

  -- the pass covers the owner's courses; members must be at the same school
  for r in
    select a.school_course_id
    from public.premium_course_access a
    join public.school_courses sc on sc.id = a.school_course_id
    where a.subscription_id = s.id and a.profile_id = s.owner_id and sc.school_id = v_school
  loop
    insert into public.premium_course_access (subscription_id, profile_id, school_course_id, ends_at)
    values (s.id, auth.uid(), r.school_course_id, s.ends_at)
    on conflict do nothing;
    v_added := v_added + 1;
  end loop;

  if v_added = 0 then
    raise exception 'This pass is for a different school';
  end if;

  insert into public.premium_group_members (subscription_id, profile_id) values (s.id, auth.uid());

  perform public.notify(
    s.owner_id, 'payment', 'A friend joined your group pass',
    format('%s joined your %s.', coalesce((select split_part(full_name, ' ', 1) from public.profiles where id = auth.uid()), 'Someone'),
           (select name from public.premium_plans where id = s.plan_id)),
    '/premium');

  return jsonb_build_object('status', 'joined', 'courses', v_added);
end;
$$;

create or replace function public.remove_premium_member(p_subscription uuid, p_member uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if not exists (select 1 from public.premium_subscriptions where id = p_subscription and owner_id = auth.uid()) then
    raise exception 'Only the person who bought the pass can remove members';
  end if;
  delete from public.premium_course_access where subscription_id = p_subscription and profile_id = p_member;
  delete from public.premium_group_members where subscription_id = p_subscription and profile_id = p_member;
end;
$$;

create or replace function public.leave_premium_group(p_subscription uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  delete from public.premium_course_access where subscription_id = p_subscription and profile_id = auth.uid()
    and not exists (select 1 from public.premium_subscriptions where id = p_subscription and owner_id = auth.uid());
  delete from public.premium_group_members where subscription_id = p_subscription and profile_id = auth.uid();
end;
$$;

-- fill an empty course slot on a pass (3- and 5-course passes can be filled later)
create or replace function public.assign_premium_course(p_subscription uuid, p_school_course uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  s public.premium_subscriptions;
  v_filled integer;
  m record;
begin
  select * into s from public.premium_subscriptions
  where id = p_subscription and owner_id = auth.uid() and status = 'active' and ends_at > now()
  for update;
  if not found then
    raise exception 'Pass not found or no longer active';
  end if;

  if not exists (select 1 from public.school_courses
                 where id = p_school_course and school_id = public.current_user_school_id()) then
    raise exception 'Choose a course from your own school';
  end if;
  if exists (select 1 from public.premium_course_access
             where subscription_id = s.id and profile_id = s.owner_id and school_course_id = p_school_course) then
    raise exception 'That course is already on this pass';
  end if;

  select count(*) into v_filled from public.premium_course_access
  where subscription_id = s.id and profile_id = s.owner_id;
  if v_filled >= s.course_slots then
    raise exception 'All the courses on this pass are already chosen';
  end if;

  insert into public.premium_course_access (subscription_id, profile_id, school_course_id, ends_at)
  values (s.id, s.owner_id, p_school_course, s.ends_at);

  for m in select profile_id from public.premium_group_members where subscription_id = s.id loop
    insert into public.premium_course_access (subscription_id, profile_id, school_course_id, ends_at)
    select s.id, m.profile_id, p_school_course, s.ends_at
    where exists (select 1 from public.school_courses sc
                  join public.profiles p on p.id = m.profile_id
                  join public.departments d on d.id = p.department_id
                  join public.faculties f on f.id = d.faculty_id
                  where sc.id = p_school_course and sc.school_id = f.school_id)
    on conflict do nothing;
  end loop;
end;
$$;

-- everything the Premium page needs in one call
create or replace function public.my_premium_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
  v_owned jsonb;
  v_member jsonb;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'subscription_id', s.id,
    'plan_name', pl.name,
    'ends_at', s.ends_at,
    'course_slots', s.course_slots,
    'seats', s.seats,
    'invite_code', s.invite_code,
    'courses', coalesce((select jsonb_agg(jsonb_build_object('id', sc.id, 'code', sc.code, 'title', sc.title) order by sc.code)
                         from public.premium_course_access a
                         join public.school_courses sc on sc.id = a.school_course_id
                         where a.subscription_id = s.id and a.profile_id = s.owner_id), '[]'::jsonb),
    'members', coalesce((select jsonb_agg(jsonb_build_object(
                                  'profile_id', m.profile_id,
                                  'name', coalesce(p.full_name, 'Member'),
                                  'joined_at', m.joined_at) order by m.joined_at)
                         from public.premium_group_members m
                         join public.profiles p on p.id = m.profile_id
                         where m.subscription_id = s.id), '[]'::jsonb)
  ) order by s.ends_at desc), '[]'::jsonb)
  into v_owned
  from public.premium_subscriptions s
  join public.premium_plans pl on pl.id = s.plan_id
  where s.owner_id = auth.uid() and s.status = 'active' and s.ends_at > now();

  select coalesce(jsonb_agg(jsonb_build_object(
    'subscription_id', s.id,
    'plan_name', pl.name,
    'ends_at', s.ends_at,
    'owner_name', coalesce((select split_part(full_name, ' ', 1) from public.profiles where id = s.owner_id), 'A classmate'),
    'courses', coalesce((select jsonb_agg(jsonb_build_object('id', sc.id, 'code', sc.code, 'title', sc.title) order by sc.code)
                         from public.premium_course_access a
                         join public.school_courses sc on sc.id = a.school_course_id
                         where a.subscription_id = s.id and a.profile_id = auth.uid()), '[]'::jsonb)
  ) order by s.ends_at desc), '[]'::jsonb)
  into v_member
  from public.premium_group_members gm
  join public.premium_subscriptions s on s.id = gm.subscription_id
  join public.premium_plans pl on pl.id = s.plan_id
  where gm.profile_id = auth.uid() and s.status = 'active' and s.ends_at > now();

  return jsonb_build_object(
    'owned', v_owned,
    'memberships', v_member,
    'earned_until', (select case when premium_until > now() then premium_until end from public.profiles where id = auth.uid())
  );
end;
$$;

revoke all on function public.is_premium_for_course(uuid) from public, anon;
revoke all on function public.is_paid_premium() from public, anon;
revoke all on function public.upload_weight(text) from public, anon;
revoke all on function public.preview_premium_invite(text) from public, anon;
revoke all on function public.join_premium_group(text) from public, anon;
revoke all on function public.remove_premium_member(uuid, uuid) from public, anon;
revoke all on function public.leave_premium_group(uuid) from public, anon;
revoke all on function public.assign_premium_course(uuid, uuid) from public, anon;
revoke all on function public.my_premium_overview() from public, anon;

-- ---------------------------------------------------------------------------
-- 7. Tests, retakes and AI review now check premium for the topic's COURSE
--    (these three functions are the migration 37 versions with that one rule changed)
-- ---------------------------------------------------------------------------

create or replace function public.start_school_test(p_topic uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid := auth.uid();
  v_topic public.school_topics;
  v_attempt public.school_test_attempts;
  v_premium boolean;
  v_bank integer;
  v_n integer;
  v_seen uuid[];
  v_questions jsonb;
  v_key jsonb;
begin
  if v_uid is null then
    raise exception 'Not signed in';
  end if;
  if not public.is_active_user() then
    raise exception 'Your account cannot take tests';
  end if;

  select st.* into v_topic
  from public.school_topics st
  join public.school_courses sc on sc.id = st.school_course_id
  where st.id = p_topic and not st.hidden and sc.school_id = public.current_user_school_id();
  if not found then
    raise exception 'Topic not found';
  end if;

  v_premium := public.is_premium_for_course(v_topic.school_course_id);

  -- pick up an unfinished test where the student left off
  select * into v_attempt
  from public.school_test_attempts
  where profile_id = v_uid and school_topic_id = p_topic
    and status = 'in_progress' and started_at > now() - interval '3 hours'
  order by started_at desc
  limit 1;
  if found then
    return jsonb_build_object('status', 'ready', 'attempt_id', v_attempt.id, 'questions', v_attempt.questions);
  end if;

  -- free accounts: one finished attempt per topic
  if not v_premium and exists (
    select 1 from public.school_test_attempts
    where profile_id = v_uid and school_topic_id = p_topic and status = 'submitted'
  ) then
    raise exception 'Free accounts get one attempt per topic. Premium lets you retake tests with fresh questions.';
  end if;

  if (select count(*) from public.school_test_attempts
      where profile_id = v_uid and school_topic_id = p_topic
        and started_at > now() - interval '1 hour') >= 5 then
    raise exception 'Too many attempts. Please wait before trying again.';
  end if;

  select count(*) into v_bank
  from public.school_topic_questions where school_topic_id = p_topic and active;

  if v_bank < 3 then
    -- no questions yet: ask for them, unless generating recently failed
    if exists (select 1 from public.note_jobs
               where kind = 'generate_questions' and school_topic_id = p_topic
                 and status = 'failed' and processed_at > now() - interval '30 minutes') then
      return jsonb_build_object('status', 'unavailable');
    end if;
    perform public.enqueue_note_job('generate_questions', v_topic.school_course_id, p_topic, v_uid);
    return jsonb_build_object('status', 'preparing');
  end if;

  -- the notes changed a lot since the questions were written: refresh them for next time
  if v_topic.contribution_count - v_topic.questions_for_count >= 3 then
    perform public.enqueue_note_job('generate_questions', v_topic.school_course_id, p_topic, v_uid);
  end if;

  select school_test_questions into v_n from public.site_settings where id;

  -- questions this student has already answered come last
  select coalesce(array_agg(distinct (q ->> 'id')::uuid), '{}') into v_seen
  from public.school_test_attempts a, jsonb_array_elements(a.questions) q
  where a.profile_id = v_uid and a.school_topic_id = p_topic and a.status = 'submitted';

  with ranked as (
    select q.id, q.question, q.options, q.correct_index, q.explanation,
           row_number() over (order by (q.id = any(v_seen)), random()) as pos
    from public.school_topic_questions q
    where q.school_topic_id = p_topic and q.active
  ),
  picked as (select * from ranked where pos <= coalesce(v_n, 10))
  select jsonb_agg(jsonb_build_object('id', id, 'question', question, 'options', options) order by pos),
         jsonb_agg(jsonb_build_object('id', id, 'correct_index', correct_index, 'explanation', explanation) order by pos)
  into v_questions, v_key
  from picked;

  insert into public.school_test_attempts (profile_id, school_topic_id, questions, total)
  values (v_uid, p_topic, v_questions, jsonb_array_length(v_questions))
  returning * into v_attempt;

  insert into public.school_test_attempt_keys (attempt_id, answer_key) values (v_attempt.id, v_key);

  return jsonb_build_object('status', 'ready', 'attempt_id', v_attempt.id, 'questions', v_questions);
end;
$$;

create or replace function public.submit_school_test(p_attempt uuid, p_answers jsonb)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid := auth.uid();
  v_att public.school_test_attempts;
  v_key jsonb;
  v_pass integer;
  v_exp_per integer;
  v_results jsonb := '[]'::jsonb;
  v_correct integer := 0;
  v_percent numeric;
  v_passed boolean;
  v_had_prior boolean;
  v_earned integer := 0;
  v_course uuid;
  v_streak integer;
  i integer;
  v_sel integer;
  v_right integer;
  q jsonb;
  k jsonb;
begin
  if v_uid is null then
    raise exception 'Not signed in';
  end if;

  select * into v_att from public.school_test_attempts
  where id = p_attempt and profile_id = v_uid
  for update;
  if not found then
    raise exception 'Test not found';
  end if;
  if v_att.status <> 'in_progress' then
    raise exception 'This test was already submitted';
  end if;
  if jsonb_typeof(p_answers) <> 'array' or jsonb_array_length(p_answers) <> v_att.total then
    raise exception 'Please answer every question';
  end if;

  select answer_key into v_key from public.school_test_attempt_keys where attempt_id = p_attempt;
  select school_test_pass_percent, school_test_exp_per_question
  into v_pass, v_exp_per from public.site_settings where id;

  for i in 0 .. v_att.total - 1 loop
    q := v_att.questions -> i;
    k := v_key -> i;
    v_right := (k ->> 'correct_index')::integer;
    v_sel := case when jsonb_typeof(p_answers -> i) = 'number' then (p_answers ->> i)::integer else null end;

    if v_sel is not null and v_sel = v_right then
      v_correct := v_correct + 1;
    end if;

    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'id', q ->> 'id',
      'question', q ->> 'question',
      'options', q -> 'options',
      'selected', v_sel,
      'correct_index', v_right,
      'correct', (v_sel is not null and v_sel = v_right),
      'explanation', k ->> 'explanation'
    ));
  end loop;

  v_percent := round(v_correct::numeric / v_att.total * 100, 1);
  v_passed := v_percent >= coalesce(v_pass, 80);

  select exists (
    select 1 from public.school_test_attempts
    where profile_id = v_uid and school_topic_id = v_att.school_topic_id
      and status = 'submitted' and passed
  ) into v_had_prior;

  -- same rule as the tutor tests: a topic you already passed pays a fifth
  v_earned := round(v_correct * coalesce(v_exp_per, 0) * (case when v_had_prior then 0.2 else 1 end));

  update public.school_test_attempts
  set answers = p_answers, results = v_results, correct_count = v_correct,
      score_percent = v_percent, passed = v_passed, earned_exp = v_earned,
      status = 'submitted', submitted_at = now()
  where id = p_attempt;

  if v_earned > 0 then
    insert into public.student_stats (student_id, total_exp, period_exp)
    values (v_uid, v_earned, v_earned)
    on conflict (student_id) do update
      set total_exp = student_stats.total_exp + v_earned,
          period_exp = student_stats.period_exp + v_earned;

    insert into public.exp_ledger (profile_id, amount, source) values (v_uid, v_earned, 'test');
  end if;

  perform public.bump_student_streak(v_uid, current_date);
  select current_streak into v_streak from public.student_stats where student_id = v_uid;

  -- premium (for this course): queue the personal AI review when there is something to review
  select school_course_id into v_course from public.school_topics where id = v_att.school_topic_id;
  if v_correct < v_att.total and v_course is not null and public.is_premium_for_course(v_course) then
    perform public.enqueue_note_job('review_attempt', v_course, v_att.school_topic_id, v_uid, p_attempt);
  end if;

  return jsonb_build_object(
    'score_percent', v_percent,
    'passed', v_passed,
    'correct_count', v_correct,
    'total', v_att.total,
    'earned_exp', v_earned,
    'reduced', v_had_prior,
    'current_streak', coalesce(v_streak, 0),
    'results', v_results
  );
end;
$$;

create or replace function public.request_school_test_review(p_attempt uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_att public.school_test_attempts;
  v_course uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  select * into v_att from public.school_test_attempts
  where id = p_attempt and profile_id = auth.uid() and status = 'submitted';
  if not found then
    raise exception 'Test not found';
  end if;
  if v_att.ai_review is not null then
    return;
  end if;
  if v_att.correct_count >= v_att.total then
    raise exception 'Nothing to review: you got every question right';
  end if;

  select school_course_id into v_course from public.school_topics where id = v_att.school_topic_id;
  if v_course is null then
    raise exception 'Topic not found';
  end if;
  if not public.is_premium_for_course(v_course) then
    raise exception 'The AI review is a premium feature';
  end if;
  perform public.enqueue_note_job('review_attempt', v_course, v_att.school_topic_id, auth.uid(), p_attempt);
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Nothing but a login can call the user-facing ones
-- ---------------------------------------------------------------------------

revoke all on function public.start_school_test(uuid) from public, anon;
revoke all on function public.submit_school_test(uuid, jsonb) from public, anon;
revoke all on function public.request_school_test_review(uuid) from public, anon;
