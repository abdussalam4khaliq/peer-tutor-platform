-- 33_note_pipeline.sql
-- Phase 2 plumbing for the upload -> AI notes pipeline. Additive; safe to run once.
--
--   * private storage bucket for uploaded notes (images / PDFs, 10 MB max)
--   * note_sources: attempt counter, reward flag
--   * claim_note_source(): hands the worker one pending upload at a time
--   * award_note_upload(): EXP + premium days for an upload that added something new
--   * kick_note_worker(): called every minute by pg_cron; wakes the Edge Function
--
-- After running this you still need to (see the chat message for details):
--   1. set the Edge Function secrets (ANTHROPIC_API_KEY, NOTE_WORKER_SECRET)
--   2. deploy the process-note Edge Function
--   3. store note_worker_url and note_worker_secret in Vault

alter table public.note_sources
  add column if not exists attempts integer not null default 0,
  add column if not exists rewarded boolean not null default false,
  add column if not exists started_at timestamptz;

alter table public.site_settings
  add column if not exists note_upload_exp integer not null default 10
    check (note_upload_exp >= 0);

-- ---------------------------------------------------------------------------
-- 1. Storage: one private bucket, each user can only touch their own folder
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('note-uploads', 'note-uploads', false, 10485760,
        array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update
  set file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types,
      public = false;

drop policy if exists "users upload own note files" on storage.objects;
create policy "users upload own note files"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'note-uploads'
              and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "users read own note files" on storage.objects;
create policy "users read own note files"
  on storage.objects for select to authenticated
  using (bucket_id = 'note-uploads'
         and (storage.foldername(name))[1] = auth.uid()::text);

-- An upload row may only point at the uploader's own folder. Without this, someone could
-- register another user's file path and have the AI read it back to them.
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
              and public.my_uploads_remaining() > 0
              and exists (select 1 from public.school_courses sc
                          where sc.id = note_sources.school_course_id
                            and sc.school_id = public.current_user_school_id()));

-- ---------------------------------------------------------------------------
-- 2. Work queue
-- ---------------------------------------------------------------------------

-- Returns at most one upload, marked 'processing'. Only one upload is processed at a
-- time across the whole site, so two uploads can't rewrite the same topic at once.
create or replace function public.claim_note_source()
returns setof public.note_sources
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  -- recover uploads whose worker died
  update public.note_sources
  set status = 'pending'
  where status = 'processing' and started_at < now() - interval '10 minutes' and attempts < 3;

  update public.note_sources
  set status = 'failed', error = coalesce(error, 'Timed out while processing')
  where status = 'processing' and started_at < now() - interval '10 minutes' and attempts >= 3;

  if exists (select 1 from public.note_sources
             where status = 'processing' and started_at >= now() - interval '10 minutes') then
    return;
  end if;

  return query
  update public.note_sources s
  set status = 'processing', attempts = s.attempts + 1, started_at = now()
  where s.id = (select n.id from public.note_sources n
                where n.status = 'pending' and n.attempts < 3
                order by n.created_at
                limit 1
                for update skip locked)
  returning s.*;
end;
$$;

revoke all on function public.claim_note_source() from public, anon, authenticated;
grant execute on function public.claim_note_source() to service_role;

-- ---------------------------------------------------------------------------
-- 3. Rewards: only for uploads that added something new, only once per upload
-- ---------------------------------------------------------------------------

create or replace function public.award_note_upload(p_source uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_profile uuid;
  v_exp integer;
  v_days integer;
  v_granted integer := 0;
begin
  update public.note_sources
  set rewarded = true
  where id = p_source and not rewarded and added_value is true
  returning uploader_id into v_profile;

  if v_profile is null then
    return jsonb_build_object('exp', 0, 'premium_days', 0);
  end if;

  select note_upload_exp, upload_reward_days into v_exp, v_days
  from public.site_settings where id;

  if coalesce(v_exp, 0) > 0 then
    insert into public.student_stats (student_id, total_exp, period_exp)
    values (v_profile, v_exp, v_exp)
    on conflict (student_id) do update
      set total_exp = student_stats.total_exp + v_exp,
          period_exp = student_stats.period_exp + v_exp;

    insert into public.exp_ledger (profile_id, amount, source)
    values (v_profile, v_exp, 'note_upload');
  end if;

  perform public.bump_student_streak(v_profile, current_date);

  if coalesce(v_days, 0) > 0 then
    v_granted := public.grant_premium_days_internal(v_profile, v_days, 'upload_reward', p_source);
  end if;

  return jsonb_build_object('exp', coalesce(v_exp, 0), 'premium_days', v_granted);
end;
$$;

revoke all on function public.award_note_upload(uuid) from public, anon, authenticated;
grant execute on function public.award_note_upload(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Wake the worker every minute, but only when there is something to do
--    Needs two Vault secrets (added by you, not by this file):
--      note_worker_url    = https://<project-ref>.supabase.co/functions/v1/process-note
--      note_worker_secret = the same value as the NOTE_WORKER_SECRET function secret
-- ---------------------------------------------------------------------------

create or replace function public.kick_note_worker()
returns void
language plpgsql
security definer
set search_path to 'public', 'extensions', 'vault'
as $$
declare
  v_url text;
  v_secret text;
begin
  if not exists (select 1 from public.note_sources
                 where (status = 'pending' and attempts < 3)
                    or (status = 'processing' and started_at < now() - interval '10 minutes')) then
    return;
  end if;

  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'note_worker_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'note_worker_secret';
  if v_url is null or v_secret is null then
    return;
  end if;

  perform net.http_post(
    url := v_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-worker-secret', v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 5000
  );
end;
$$;

revoke all on function public.kick_note_worker() from public, anon, authenticated;

select cron.schedule('process-note-uploads', '* * * * *', $$select public.kick_note_worker();$$);
