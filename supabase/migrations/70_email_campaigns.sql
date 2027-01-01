create table public.email_prefs (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  token uuid not null unique default gen_random_uuid(),
  unsubscribed boolean not null default false
);
create table public.email_campaigns (
  id uuid primary key default gen_random_uuid(),
  subject text not null check (char_length(subject) between 3 and 150),
  body text not null check (char_length(body) between 10 and 5000),
  is_test boolean not null default false,
  created_at timestamptz not null default now()
);
create table public.email_sends (
  campaign_id uuid not null references public.email_campaigns(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','sending','sent','failed','cancelled')),
  sent_at timestamptz,
  primary key (campaign_id, profile_id)
);
alter table public.email_prefs enable row level security;
alter table public.email_campaigns enable row level security;
alter table public.email_sends enable row level security;

-- p_test sends only to the admin who pressed the button
create function public.admin_queue_campaign(p_subject text, p_body text, p_test boolean) returns void language plpgsql security definer set search_path = public as $$
declare c uuid;
begin
  if coalesce(current_user_role(), '') not in ('admin','super_admin') then raise exception 'Admins only'; end if;
  insert into email_campaigns (subject, body, is_test) values (btrim(p_subject), btrim(p_body), p_test) returning id into c;
  insert into email_prefs (profile_id) select id from profiles on conflict do nothing;
  insert into email_sends (campaign_id, profile_id)
  select c, p.id from profiles p join auth.users u on u.id = p.id join email_prefs e on e.profile_id = p.id
  where u.email_confirmed_at is not null and p.status = 'active'
    and case when p_test then p.id = auth.uid() else not e.unsubscribed end;
end $$;

create function public.admin_campaigns() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(current_user_role(), '') not in ('admin','super_admin') then raise exception 'Admins only'; end if;
  return coalesce((select jsonb_agg(x order by x.created_at desc) from (
    select c.id, c.subject, c.is_test, c.created_at,
      count(*) filter (where s.status = 'sent') as sent, count(*) filter (where s.status in ('pending','sending')) as waiting,
      count(*) filter (where s.status = 'failed') as failed
    from email_campaigns c left join email_sends s on s.campaign_id = c.id group by c.id order by c.created_at desc limit 20) x), '[]');
end $$;

create function public.admin_cancel_campaign(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_user_role(), '') not in ('admin','super_admin') then raise exception 'Admins only'; end if;
  update email_sends set status = 'cancelled' where campaign_id = p_id and status = 'pending';
end $$;

create function public.unsubscribe_email(p_token uuid) returns boolean language sql security definer set search_path = public as $$
  with done as (update email_prefs set unsubscribed = true where token = p_token returning 1) select exists (select 1 from done) $$;

-- worker only: take the next batch without passing the daily cap. Tests go first.
create function public.claim_campaign_emails(p_cap integer) returns table (campaign_id uuid, profile_id uuid, email text, subject text, body text, token uuid)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare room int;
begin
  perform pg_advisory_xact_lock(hashtext('campaign-claim'));
  -- people who unsubscribed after the campaign was queued
  update email_sends s set status = 'cancelled' from email_prefs e, email_campaigns c
    where s.status = 'pending' and e.profile_id = s.profile_id and e.unsubscribed and c.id = s.campaign_id and not c.is_test;
  select p_cap - count(*) into room from email_sends where sent_at > now() - interval '24 hours';
  return query
    with picked as (
      select s.campaign_id, s.profile_id from email_sends s join email_campaigns c on c.id = s.campaign_id
      where s.status = 'pending' order by c.is_test desc, c.created_at limit greatest(least(room, 100), 0) for update of s skip locked),
    taken as (
      update email_sends s set status = 'sending', sent_at = now() from picked p
      where s.campaign_id = p.campaign_id and s.profile_id = p.profile_id returning s.campaign_id, s.profile_id)
    select t.campaign_id, t.profile_id, u.email::text, c.subject, c.body, e.token
    from taken t join email_campaigns c on c.id = t.campaign_id join auth.users u on u.id = t.profile_id join email_prefs e on e.profile_id = t.profile_id;
end $$;

revoke all on function public.admin_queue_campaign(text, text, boolean), public.admin_campaigns(), public.admin_cancel_campaign(uuid), public.unsubscribe_email(uuid), public.claim_campaign_emails(integer) from public, anon, authenticated;
grant execute on function public.admin_queue_campaign(text, text, boolean), public.admin_campaigns(), public.admin_cancel_campaign(uuid) to authenticated;
grant execute on function public.unsubscribe_email(uuid) to anon, authenticated;
grant execute on function public.claim_campaign_emails(integer) to service_role;

create function public.kick_campaign_sender() returns void language plpgsql security definer set search_path = public, extensions, vault as $$
declare v_url text; v_secret text;
begin
  if not exists (select 1 from email_sends where status = 'pending') then return; end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'note_worker_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'note_worker_secret';
  if v_url is null or v_secret is null or position('process-note' in v_url) = 0 then return; end if;
  perform net.http_post(url := replace(v_url, 'process-note', 'send-campaign'),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-worker-secret', v_secret), body := '{}'::jsonb, timeout_milliseconds := 5000);
end $$;
revoke all on function public.kick_campaign_sender() from public, anon, authenticated;
select cron.schedule('send-email-campaigns', '*/5 * * * *', $$select public.kick_campaign_sender();$$);
