create function public.admin_content_reports() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(current_user_role(), '') not in ('admin', 'super_admin') then raise exception 'Admins only'; end if;
  return jsonb_build_object(
    'posts', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'body', c.body, 'name', p.full_name, 'course', s.code, 'at', c.created_at, 'reports', cardinality(c.reporters)) order by c.created_at desc)
      from course_posts c join profiles p on p.id = c.author_id join school_courses s on s.id = c.school_course_id where cardinality(c.reporters) > 0), '[]'),
    'voice', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'name', p.full_name, 'group', g.name, 'at', n.created_at) order by n.created_at desc)
      from study_voice_notes n join profiles p on p.id = n.author_id join study_groups g on g.id = n.group_id where n.reported), '[]'));
end $$;

-- remove deletes the item; otherwise the report is cleared and the item is visible again
create function public.admin_resolve_content(p_kind text, p_id uuid, p_remove boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_user_role(), '') not in ('admin', 'super_admin') then raise exception 'Admins only'; end if;
  if p_kind = 'post' then
    if p_remove then delete from course_posts where id = p_id;
    else update course_posts set reporters = '{}' where id = p_id; end if;
  elsif p_kind = 'voice' then
    if p_remove then delete from study_voice_notes where id = p_id;
    else update study_voice_notes set reported = false where id = p_id; end if;
  end if;
end $$;
revoke all on function public.admin_content_reports(), public.admin_resolve_content(text, uuid, boolean) from public, anon;
grant execute on function public.admin_content_reports(), public.admin_resolve_content(text, uuid, boolean) to authenticated;
