-- who someone referred. Students get their own list; admins may ask for anyone's, and see who referred them.
create function public.referral_list(p_profile uuid default null) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v uuid := coalesce(p_profile, auth.uid()); is_adm boolean := coalesce(current_user_role() in ('admin', 'super_admin'), false);
begin
  if v is null or not (is_adm or (v = auth.uid() and is_active_user())) then raise exception 'Not allowed'; end if;
  return jsonb_build_object(
    'referred_by', case when is_adm then (select r.full_name from profiles p join profiles r on r.id = p.referred_by where p.id = v) end,
    'people', coalesce((select jsonb_agg(jsonb_build_object(
        'name', case when is_adm then p.full_name else split_part(trim(p.full_name), ' ', 1) end,
        'joined', p.created_at,
        'paid', exists (select 1 from premium_orders o where o.buyer_id = p.id and o.status = 'success'),
        'days', (select coalesce(sum(c.reward_days), 0) from referral_credits c where c.referrer_id = v and c.referred_student_id = p.id)
      ) order by p.created_at desc) from profiles p where p.referred_by = v), '[]'));
end $$;
revoke all on function public.referral_list(uuid) from public, anon;
grant execute on function public.referral_list(uuid) to authenticated;
