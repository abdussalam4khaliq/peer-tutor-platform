create table public.past_papers (
  id uuid primary key default gen_random_uuid(),
  school_course_id uuid not null references public.school_courses(id) on delete cascade,
  uploader_id uuid not null references public.profiles(id) on delete cascade,
  year integer not null check (year between 1990 and 2100),
  storage_path text not null unique,
  status text not null default 'pending' check (status in ('pending','processing','review','approved','rejected','failed')),
  questions jsonb not null default '[]',
  attempts integer not null default 0,
  started_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.past_papers enable row level security;

create function public.paper_add(p_course uuid, p_year integer, p_path text) returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or not is_active_user() or not exists (select 1 from school_courses where id = p_course and school_id = current_user_school_id()) then raise exception 'Course not found'; end if;
  if split_part(p_path, '/', 1) <> auth.uid()::text then raise exception 'Invalid file'; end if;
  perform pg_advisory_xact_lock(hashtext(auth.uid()::text));
  if (select count(*) from past_papers where uploader_id = auth.uid() and created_at > now() - interval '1 day') >= 3 then raise exception 'You can upload 3 past papers a day'; end if;
  insert into past_papers (school_course_id, uploader_id, year, storage_path) values (p_course, auth.uid(), p_year, p_path);
end $$;

-- approved papers for the course, plus the status of your own uploads
create function public.paper_list(p_course uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'year', year, 'status', status, 'questions', case when status = 'approved' then questions else '[]' end) order by year desc), '[]')
  from past_papers where school_course_id = p_course and public.is_active_user() and (status = 'approved' or uploader_id = auth.uid())
    and exists (select 1 from school_courses c where c.id = p_course and (c.school_id = public.current_user_school_id() or public.current_user_role() in ('admin','super_admin'))) $$;

create function public.admin_papers() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(current_user_role(), '') not in ('admin','super_admin') then raise exception 'Admins only'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'year', p.year, 'course', c.code, 'path', p.storage_path, 'questions', p.questions) order by p.created_at)
    from past_papers p join school_courses c on c.id = p.school_course_id where p.status = 'review'), '[]');
end $$;

create function public.admin_paper_decide(p_id uuid, p_approve boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_user_role(), '') not in ('admin','super_admin') then raise exception 'Admins only'; end if;
  update past_papers set status = case when p_approve then 'approved' else 'rejected' end where id = p_id and status = 'review';
end $$;

revoke all on function public.paper_add(uuid, integer, text), public.paper_list(uuid), public.admin_papers(), public.admin_paper_decide(uuid, boolean) from public, anon;
grant execute on function public.paper_add(uuid, integer, text), public.paper_list(uuid), public.admin_papers(), public.admin_paper_decide(uuid, boolean) to authenticated;

create function public.kick_paper_worker() returns void language plpgsql security definer set search_path = public, extensions, vault as $$
declare v_url text; v_secret text;
begin
  if not exists (select 1 from past_papers where attempts < 3 and (status = 'pending' or (status = 'processing' and started_at < now() - interval '10 minutes'))) then return; end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'note_worker_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'note_worker_secret';
  if v_url is null or v_secret is null or position('process-note' in v_url) = 0 then return; end if;
  perform net.http_post(url := replace(v_url, 'process-note', 'process-paper'),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-worker-secret', v_secret), body := '{}'::jsonb, timeout_milliseconds := 5000);
end $$;
revoke all on function public.kick_paper_worker() from public, anon, authenticated;
select cron.schedule('process-past-papers', '* * * * *', $$select public.kick_paper_worker();$$);
