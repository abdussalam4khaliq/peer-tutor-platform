-- 31_ai_notes_foundation.sql
-- Phase 1 of the contributor + AI model. ADDITIVE ONLY: nothing is dropped.
-- Existing tutor, payment and wallet tables are left untouched (history is kept).
--
-- What this adds
--   * global_courses  : site-wide course, named by title (not by any school's code)
--   * school_courses  : a school's version of a course (school + normalised code)
--   * note_sources    : uploads (images / PDFs) waiting for the AI to process
--   * school_topics   : compiled school-level notes, one row per topic
--   * global_topics   : compiled site-wide notes, one row per topic (premium)
--   * note_contributions : every extracted chunk, stored separately so a topic can be rebuilt
--   * content_reports : "report this note" (auto-hides a contribution after N reports)
--   * profiles.premium_until, premium_grants, grant_premium_days (monthly cap on upload rewards)
--   * ai_usage        : per-call token/cost log, for free-tier caps and cost tracking
--   * site_settings   : admin-editable caps and thresholds
--
-- Assumption to confirm: embeddings are 384-dimensional (Supabase's built-in gte-small,
-- which needs no extra API key). Claude does not provide an embeddings model. If you pick
-- a different embedding model later, change the vector(384) size before any data exists.

create extension if not exists vector with schema extensions;

-- ---------------------------------------------------------------------------
-- 0. Helpers
-- ---------------------------------------------------------------------------

create or replace function public.normalize_course_code(p_code text)
returns text language sql immutable as $$
  select upper(regexp_replace(coalesce(p_code, ''), '\s+', '', 'g'));
$$;

create or replace function public.current_user_school_id()
returns uuid language sql stable security definer set search_path to 'public' as $$
  select f.school_id
  from public.profiles p
  join public.departments d on d.id = p.department_id
  join public.faculties f on f.id = d.faculty_id
  where p.id = auth.uid();
$$;

-- ---------------------------------------------------------------------------
-- 1. Settings (all editable later by admins through site_settings)
-- ---------------------------------------------------------------------------

alter table public.site_settings
  add column if not exists free_monthly_uploads integer not null default 5
    check (free_monthly_uploads >= 0),
  add column if not exists premium_monthly_uploads integer not null default 60
    check (premium_monthly_uploads >= 0),
  add column if not exists upload_reward_days integer not null default 1
    check (upload_reward_days >= 0),
  add column if not exists upload_reward_monthly_cap_days integer not null default 7
    check (upload_reward_monthly_cap_days >= 0),
  add column if not exists report_hide_threshold integer not null default 3
    check (report_hide_threshold >= 1);

-- ---------------------------------------------------------------------------
-- 2. Premium access (user-level; separate from per-course enrollments.paid_until)
-- ---------------------------------------------------------------------------

alter table public.profiles add column if not exists premium_until timestamptz;

-- Clients may never write premium_until; only server code / security-definer functions.
create or replace function public.guard_premium_column()
returns trigger language plpgsql as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.premium_until := null;
  elsif new.premium_until is distinct from old.premium_until then
    raise exception 'Not allowed to change premium_until';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_premium_column on public.profiles;
create trigger guard_premium_column
  before insert or update on public.profiles
  for each row execute function public.guard_premium_column();

create or replace function public.is_premium()
returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce((select premium_until > now() from public.profiles where id = auth.uid()), false)
      or coalesce(public.current_user_role() in ('admin', 'super_admin'), false);
$$;

create table public.premium_grants (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  days integer not null check (days <> 0),
  reason text not null check (reason in ('purchase', 'upload_reward', 'referral', 'admin', 'reversal')),
  reference_id uuid,
  created_at timestamptz not null default now()
);
create index premium_grants_profile_idx on public.premium_grants (profile_id, created_at desc);

-- Internal: service role only. Applies the monthly cap to upload rewards.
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

  if p_reason = 'upload_reward' then
    select upload_reward_monthly_cap_days into v_cap from public.site_settings where id;
    select coalesce(sum(days), 0) into v_used
    from public.premium_grants
    where profile_id = p_profile and reason = 'upload_reward'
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
    end + make_interval(days => v_grant)
  where id = p_profile;

  return v_grant;
end;
$$;

revoke all on function public.grant_premium_days_internal(uuid, integer, text, uuid) from public, anon, authenticated;
grant execute on function public.grant_premium_days_internal(uuid, integer, text, uuid) to service_role;

-- Admin wrapper (manual grants / corrections from the admin pages).
create or replace function public.admin_grant_premium_days(p_profile uuid, p_days integer)
returns integer language plpgsql security definer set search_path to 'public' as $$
begin
  if public.current_user_role() not in ('admin', 'super_admin') then
    raise exception 'Not authorized';
  end if;
  return public.grant_premium_days_internal(p_profile, p_days, 'admin', null);
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Course layers: global course -> school course -> (existing) department course
-- ---------------------------------------------------------------------------

create table public.global_courses (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 2 and 160),
  slug text not null unique,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.school_courses (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  code text not null,
  title text not null,
  global_course_id uuid references public.global_courses(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (school_id, code)
);
create index school_courses_global_idx on public.school_courses (global_course_id);

create or replace function public.school_courses_normalize()
returns trigger language plpgsql as $$
begin
  new.code := public.normalize_course_code(new.code);
  return new;
end;
$$;

create trigger school_courses_normalize
  before insert or update of code on public.school_courses
  for each row execute function public.school_courses_normalize();

alter table public.courses
  add column if not exists school_course_id uuid references public.school_courses(id) on delete set null;

-- Backfill from the existing department-level courses.
insert into public.school_courses (school_id, code, title)
select distinct on (f.school_id, public.normalize_course_code(c.code))
  f.school_id, public.normalize_course_code(c.code), c.title
from public.courses c
join public.departments d on d.id = c.department_id
join public.faculties f on f.id = d.faculty_id
order by f.school_id, public.normalize_course_code(c.code), c.created_at
on conflict (school_id, code) do nothing;

update public.courses c
set school_course_id = sc.id
from public.departments d, public.faculties f, public.school_courses sc
where d.id = c.department_id
  and f.id = d.faculty_id
  and sc.school_id = f.school_id
  and sc.code = public.normalize_course_code(c.code)
  and c.school_course_id is null;

-- New department courses (e.g. from fulfill_course_request) link themselves automatically.
create or replace function public.link_course_to_school_course()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare
  v_school uuid;
  v_id uuid;
begin
  if new.school_course_id is not null then
    return new;
  end if;
  select f.school_id into v_school
  from public.departments d join public.faculties f on f.id = d.faculty_id
  where d.id = new.department_id;
  if v_school is null then
    return new;
  end if;
  insert into public.school_courses (school_id, code, title)
  values (v_school, new.code, new.title)
  on conflict (school_id, code) do nothing;
  select id into v_id from public.school_courses
  where school_id = v_school and code = public.normalize_course_code(new.code);
  new.school_course_id := v_id;
  return new;
end;
$$;

drop trigger if exists link_course_to_school_course on public.courses;
create trigger link_course_to_school_course
  before insert on public.courses
  for each row execute function public.link_course_to_school_course();

-- ---------------------------------------------------------------------------
-- 4. Notes pipeline
-- ---------------------------------------------------------------------------

create table public.note_sources (
  id uuid primary key default gen_random_uuid(),
  school_course_id uuid not null references public.school_courses(id) on delete cascade,
  uploader_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('image', 'pdf')),
  storage_path text not null,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'done', 'failed', 'duplicate')),
  error text,
  added_value boolean,
  created_at timestamptz not null default now(),
  processed_at timestamptz
);
create index note_sources_uploader_idx on public.note_sources (uploader_id, created_at desc);
create index note_sources_status_idx on public.note_sources (status) where status in ('pending', 'processing');

create table public.global_topics (
  id uuid primary key default gen_random_uuid(),
  global_course_id uuid not null references public.global_courses(id) on delete cascade,
  title text not null,
  summary text,
  body text not null default '',
  embedding extensions.vector(384),
  order_index integer not null default 0,
  contribution_count integer not null default 0,
  dirty boolean not null default false,
  rebuilt_at timestamptz,
  created_at timestamptz not null default now()
);
create index global_topics_course_idx on public.global_topics (global_course_id, order_index);
create index global_topics_embedding_idx on public.global_topics
  using hnsw (embedding extensions.vector_cosine_ops);

create table public.school_topics (
  id uuid primary key default gen_random_uuid(),
  school_course_id uuid not null references public.school_courses(id) on delete cascade,
  title text not null,
  summary text,
  body text not null default '',
  embedding extensions.vector(384),
  order_index integer not null default 0,
  contribution_count integer not null default 0,
  dirty boolean not null default false,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index school_topics_course_idx on public.school_topics (school_course_id, order_index);
create index school_topics_embedding_idx on public.school_topics
  using hnsw (embedding extensions.vector_cosine_ops);

create table public.note_contributions (
  id uuid primary key default gen_random_uuid(),
  source_id uuid references public.note_sources(id) on delete cascade,
  school_course_id uuid not null references public.school_courses(id) on delete cascade,
  school_topic_id uuid references public.school_topics(id) on delete set null,
  global_topic_id uuid references public.global_topics(id) on delete set null,
  contributor_id uuid not null references public.profiles(id) on delete cascade,
  topic_title text not null,
  content text not null,
  hidden boolean not null default false,
  report_count integer not null default 0,
  created_at timestamptz not null default now()
);
create index note_contributions_school_topic_idx on public.note_contributions (school_topic_id);
create index note_contributions_global_topic_idx on public.note_contributions (global_topic_id);
create index note_contributions_contributor_idx on public.note_contributions (contributor_id);

-- Vector matching helpers: server (service role) only.
create or replace function public.match_school_topics(
  p_school_course_id uuid, p_embedding extensions.vector(384),
  p_threshold double precision default 0.80, p_limit integer default 5)
returns table (id uuid, title text, similarity double precision)
language sql stable set search_path to 'public', 'extensions' as $$
  select t.id, t.title, 1 - (t.embedding <=> p_embedding)
  from public.school_topics t
  where t.school_course_id = p_school_course_id
    and t.embedding is not null
    and 1 - (t.embedding <=> p_embedding) >= p_threshold
  order by t.embedding <=> p_embedding
  limit p_limit;
$$;

create or replace function public.match_global_topics(
  p_global_course_id uuid, p_embedding extensions.vector(384),
  p_threshold double precision default 0.80, p_limit integer default 5)
returns table (id uuid, title text, similarity double precision)
language sql stable set search_path to 'public', 'extensions' as $$
  select t.id, t.title, 1 - (t.embedding <=> p_embedding)
  from public.global_topics t
  where t.global_course_id = p_global_course_id
    and t.embedding is not null
    and 1 - (t.embedding <=> p_embedding) >= p_threshold
  order by t.embedding <=> p_embedding
  limit p_limit;
$$;

revoke all on function public.match_school_topics(uuid, extensions.vector, double precision, integer) from public, anon, authenticated;
revoke all on function public.match_global_topics(uuid, extensions.vector, double precision, integer) from public, anon, authenticated;
grant execute on function public.match_school_topics(uuid, extensions.vector, double precision, integer) to service_role;
grant execute on function public.match_global_topics(uuid, extensions.vector, double precision, integer) to service_role;

-- Free users can see WHAT the site-wide note covers (titles only), not the notes themselves.
create or replace function public.get_global_topic_outline(p_global_course_id uuid)
returns table (id uuid, title text, summary text, contribution_count integer, order_index integer)
language sql stable security definer set search_path to 'public' as $$
  select t.id, t.title, t.summary, t.contribution_count, t.order_index
  from public.global_topics t
  where t.global_course_id = p_global_course_id
  order by t.order_index, t.title;
$$;

revoke all on function public.get_global_topic_outline(uuid) from public, anon;
grant execute on function public.get_global_topic_outline(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Quotas and AI usage
-- ---------------------------------------------------------------------------

create table public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid references public.profiles(id) on delete set null,
  kind text not null check (kind in
    ('note_compile', 'topic_match', 'test_generate', 'explain', 'past_question_exam')),
  model text,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cost_usd numeric(10, 5) not null default 0,
  source_id uuid references public.note_sources(id) on delete set null,
  created_at timestamptz not null default now()
);
create index ai_usage_profile_idx on public.ai_usage (profile_id, created_at desc);

create or replace function public.my_uploads_remaining()
returns integer language sql stable security definer set search_path to 'public' as $$
  select greatest(
    (select case when public.is_premium() then premium_monthly_uploads else free_monthly_uploads end
       from public.site_settings where id)
    - (select count(*) from public.note_sources
        where uploader_id = auth.uid() and created_at >= date_trunc('month', now()))::integer,
    0);
$$;

-- ---------------------------------------------------------------------------
-- 6. Reports (no pre-approval; flagged content hides itself after N reporters)
-- ---------------------------------------------------------------------------

create table public.content_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  target_type text not null check (target_type in ('contribution', 'school_topic', 'global_topic')),
  target_id uuid not null,
  reason text not null check (char_length(btrim(reason)) between 3 and 500),
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  admin_note text,
  resolved_by uuid references public.profiles(id),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (reporter_id, target_type, target_id)
);
create index content_reports_status_idx on public.content_reports (status, created_at desc);

create or replace function public.apply_content_report()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare
  v_threshold integer;
begin
  select report_hide_threshold into v_threshold from public.site_settings where id;

  if new.target_type = 'contribution' then
    update public.note_contributions
    set report_count = report_count + 1,
        hidden = hidden or (report_count + 1 >= coalesce(v_threshold, 3))
    where id = new.target_id;

    -- if it just got hidden, flag its topics so the nightly job rebuilds them without it
    update public.school_topics st set dirty = true
    from public.note_contributions nc
    where nc.id = new.target_id and nc.hidden and st.id = nc.school_topic_id;

    update public.global_topics gt set dirty = true
    from public.note_contributions nc
    where nc.id = new.target_id and nc.hidden and gt.id = nc.global_topic_id;
  end if;
  return new;
end;
$$;

create trigger apply_content_report
  after insert on public.content_reports
  for each row execute function public.apply_content_report();

-- ---------------------------------------------------------------------------
-- 7. New notification types and EXP source
-- ---------------------------------------------------------------------------

do $$
declare c text;
begin
  select conname into c from pg_constraint
  where conrelid = 'public.notifications'::regclass and contype = 'c'
    and pg_get_constraintdef(oid) like '%quiz_to_mark%';
  if c is not null then
    execute format('alter table public.notifications drop constraint %I', c);
  end if;
end $$;

alter table public.notifications add constraint notifications_type_check check (type = any (array[
  'course_request', 'forum_reply', 'league_change', 'missed_posting_day', 'new_topic',
  'payment', 'quiz_closing', 'quiz_new', 'quiz_open', 'quiz_results', 'quiz_to_mark',
  'quota_not_met', 'structure_request', 'topic_flagged', 'trial_ending',
  'tutor_application', 'withdrawal',
  'note_ready', 'note_failed', 'premium_granted']));

do $$
declare c text;
begin
  select conname into c from pg_constraint
  where conrelid = 'public.exp_ledger'::regclass and contype = 'c'
    and pg_get_constraintdef(oid) like '%topic_upload%';
  if c is not null then
    execute format('alter table public.exp_ledger drop constraint %I', c);
  end if;
end $$;

alter table public.exp_ledger add constraint exp_ledger_source_check check (source = any (array[
  'test', 'rating_reply', 'rating_question', 'rating_topic', 'forum_post',
  'topic_upload', 'quiz', 'note_upload']));

-- ---------------------------------------------------------------------------
-- 8. Row level security
--    Pattern matches the rest of the project. Everything the AI pipeline writes
--    (topics, contributions, usage, grants) is written by the server with the
--    service role, so clients get read access only.
-- ---------------------------------------------------------------------------

alter table public.global_courses enable row level security;
alter table public.school_courses enable row level security;
alter table public.note_sources enable row level security;
alter table public.school_topics enable row level security;
alter table public.global_topics enable row level security;
alter table public.note_contributions enable row level security;
alter table public.content_reports enable row level security;
alter table public.premium_grants enable row level security;
alter table public.ai_usage enable row level security;

create policy "signed-in users view global courses"
  on public.global_courses for select to authenticated using (true);

create policy "view own school courses"
  on public.school_courses for select to authenticated
  using (school_id = public.current_user_school_id()
         or public.current_user_role() in ('admin', 'super_admin'));

create policy "create course for own school"
  on public.school_courses for insert to authenticated
  with check (school_id = public.current_user_school_id()
              and created_by = auth.uid()
              and global_course_id is null
              and public.is_active_user());

create policy "view own uploads"
  on public.note_sources for select to authenticated
  using (uploader_id = auth.uid()
         or public.current_user_role() in ('admin', 'super_admin'));

create policy "upload to own school course within quota"
  on public.note_sources for insert to authenticated
  with check (uploader_id = auth.uid()
              and status = 'pending'
              and added_value is null
              and public.is_active_user()
              and public.my_uploads_remaining() > 0
              and exists (select 1 from public.school_courses sc
                          where sc.id = note_sources.school_course_id
                            and sc.school_id = public.current_user_school_id()));

create policy "view own school topics"
  on public.school_topics for select to authenticated
  using (exists (select 1 from public.school_courses sc
                 where sc.id = school_topics.school_course_id
                   and sc.school_id = public.current_user_school_id())
         or public.current_user_role() in ('admin', 'super_admin'));

create policy "premium users view site-wide topics"
  on public.global_topics for select to authenticated
  using (public.is_premium());

create policy "view own school contributions"
  on public.note_contributions for select to authenticated
  using ((not hidden and exists (select 1 from public.school_courses sc
                                 where sc.id = note_contributions.school_course_id
                                   and sc.school_id = public.current_user_school_id()))
         or contributor_id = auth.uid()
         or public.current_user_role() in ('admin', 'super_admin'));

create policy "file a content report"
  on public.content_reports for insert to authenticated
  with check (reporter_id = auth.uid() and status = 'open' and public.is_active_user());

create policy "reporter or admin views content reports"
  on public.content_reports for select to authenticated
  using (reporter_id = auth.uid()
         or public.current_user_role() in ('admin', 'super_admin'));

create policy "admin updates content reports"
  on public.content_reports for update to authenticated
  using (public.current_user_role() in ('admin', 'super_admin'));

create policy "view own premium grants"
  on public.premium_grants for select to authenticated
  using (profile_id = auth.uid()
         or public.current_user_role() in ('admin', 'super_admin'));

create policy "view own ai usage"
  on public.ai_usage for select to authenticated
  using (profile_id = auth.uid()
         or public.current_user_role() in ('admin', 'super_admin'));
