-- Voice notes for study groups. Audio lives in Cloudflare R2; this holds only who sent what.
create table public.study_voice_notes (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.study_groups(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  topic text,
  reported boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.study_voice_notes enable row level security;

create function public.voice_add(p_group uuid, p_topic text default null) returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if not coalesce(in_group(p_group), false) then raise exception 'Not a member'; end if;
  if (select count(*) from study_voice_notes where author_id = auth.uid() and created_at > now() - interval '1 day') >= 10
    then raise exception 'You can send 10 voice notes a day'; end if;
  insert into study_voice_notes (group_id, author_id, topic) values (p_group, auth.uid(), left(p_topic, 200)) returning id into v;
  return v;
end $$;

create function public.voice_can_play(p_id uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from study_voice_notes n where n.id = p_id and (
    coalesce(public.current_user_role() in ('admin', 'super_admin'), false)
    or (not n.reported and n.created_at > now() - interval '3 days' and public.in_group(n.group_id)))) $$;

-- recent notes, plus weak topics this student has passed and could explain
create function public.voice_list(p_group uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(in_group(p_group), false) then raise exception 'Not a member'; end if;
  return jsonb_build_object(
    'notes', (select jsonb_agg(jsonb_build_object('id', n.id, 'name', p.full_name, 'topic', n.topic, 'at', n.created_at, 'mine', n.author_id = auth.uid()) order by n.created_at desc)
      from study_voice_notes n join profiles p on p.id = n.author_id
      where n.group_id = p_group and not n.reported and n.created_at > now() - interval '3 days'),
    'explain', (select jsonb_agg(w.title) from (
      select t.title from study_groups g
      join school_topics t on t.school_course_id = g.school_course_id and not t.hidden
      join study_group_members m on m.group_id = g.id
      join school_test_attempts a on a.profile_id = m.profile_id and a.school_topic_id = t.id and a.status = 'submitted'
      where g.id = p_group
      group by t.id, t.title
      having avg(a.score_percent) < 60 and bool_or(a.profile_id = auth.uid() and a.passed) limit 2) w));
end $$;

create function public.voice_report(p_id uuid) returns boolean language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(voice_can_play(p_id), false) then return false; end if;
  update study_voice_notes set reported = true where id = p_id;
  return true;
end $$;

create function public.voice_delete(p_id uuid) returns boolean language plpgsql security definer set search_path = public as $$
begin
  delete from study_voice_notes where id = p_id and author_id = auth.uid() and not reported;
  return found;
end $$;

revoke all on function public.voice_add(uuid, text), public.voice_can_play(uuid), public.voice_list(uuid), public.voice_report(uuid), public.voice_delete(uuid) from public, anon;
grant execute on function public.voice_add(uuid, text), public.voice_can_play(uuid), public.voice_list(uuid), public.voice_report(uuid), public.voice_delete(uuid) to authenticated;
