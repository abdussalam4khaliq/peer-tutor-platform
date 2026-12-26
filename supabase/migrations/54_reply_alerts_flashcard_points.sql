-- 1. tell the asker when someone replies
create function public.notify_course_reply() returns trigger language plpgsql security definer set search_path = public as $$
declare asker uuid;
begin
  select author_id into asker from course_posts where id = new.parent_id;
  if asker is not null and asker <> new.author_id then
    insert into notifications (profile_id, type, title, body, link)
    values (asker, 'forum_reply', 'New reply to your question', left(new.body, 120), '/notes/' || new.school_course_id || '/forum');
  end if;
  return new;
end $$;
create trigger trg_notify_course_reply after insert on public.course_posts
  for each row when (new.parent_id is not null) execute function public.notify_course_reply();

-- 2. flashcard reviews count on the group scoreboard
create or replace function public.group_view(p_group uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not in_group(p_group) then raise exception 'Not a member'; end if;
  return (select jsonb_build_object('name', g.name, 'code', g.code,
    'topics', (select jsonb_agg(jsonb_build_object('id', id, 'title', title) order by order_index) from school_topics where school_course_id = g.school_course_id and not hidden),
    'board', (select jsonb_agg(b order by b.points desc) from (
        select p.full_name as name,
          10 * (select count(distinct a.school_topic_id) from school_test_attempts a join school_topics t on t.id = a.school_topic_id
                where a.profile_id = p.id and t.school_course_id = g.school_course_id and a.passed and a.submitted_at > now() - interval '7 days')
          + 2 * (select coalesce(sum(e.correct), 0) from study_group_entries e join study_group_tests x on x.id = e.test_id
                where x.group_id = g.id and e.profile_id = p.id and e.submitted_at > now() - interval '7 days')
          + least(20, (select count(*) from flashcard_progress f join school_topic_flashcards c on c.id = f.flashcard_id join school_topics t on t.id = c.school_topic_id
                where f.profile_id = p.id and t.school_course_id = g.school_course_id and f.last_reviewed_at > now() - interval '7 days') / 5) as points
        from study_group_members m join profiles p on p.id = m.profile_id where m.group_id = g.id) b),
    'weak', (select jsonb_agg(w) from (
        select title, round(avg(best)) as score from (
          select t.title, a.profile_id, max(a.score_percent) best from school_test_attempts a
          join school_topics t on t.id = a.school_topic_id join study_group_members m on m.profile_id = a.profile_id and m.group_id = g.id
          where t.school_course_id = g.school_course_id and not t.hidden and a.status = 'submitted' group by t.title, a.profile_id) y
        group by title having avg(best) < 60 order by 2 limit 3) w),
    'test', (select jsonb_build_object('id', x.id, 'title', x.title, 'ends_at', x.ends_at, 'questions', x.questions,
        'mine', (select correct from study_group_entries where test_id = x.id and profile_id = auth.uid()))
      from study_group_tests x where x.group_id = g.id and x.ends_at > now() limit 1))
  from study_groups g where g.id = p_group);
end $$;
