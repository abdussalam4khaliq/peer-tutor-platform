-- 40_premium_amount_tolerance.sql
-- Hotfix: a premium payment was refused when Paystack added its processing fee to the price
-- (charged 71,066 kobo for a 70,000 kobo plan). The amount check now accepts the price plus a
-- small fee margin, and still refuses anything below the price.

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

  -- Paystack can add its processing fee on top of the price (when the account is set so that customers
  -- pay the fee), so the amount charged may be a little MORE than the plan price. Paying less than the
  -- price is never accepted, and neither is a charge far above it.
  if p_currency is distinct from 'NGN'
     or p_amount_kobo is null
     or p_amount_kobo < o.amount_kobo
     or p_amount_kobo > o.amount_kobo + least(greatest(o.amount_kobo / 10, 30000), 200000) then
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

revoke all on function public.complete_premium_order(text, bigint, text, text, text, bigint) from public, anon, authenticated;
grant execute on function public.complete_premium_order(text, bigint, text, text, text, bigint) to service_role;
