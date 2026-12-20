-- 41_admin_rework.sql
-- Database support for the rebuilt admin panel. Additive, except two small function replacements.
--
--   * site_settings.usd_to_ngn         : exchange rate used to show AI cost in naira
--   * premium_orders.reviewed_at       : an admin has looked at this order (clears "needs attention")
--   * admin_resolve_premium_order()    : approve / dismiss / refund / clear note on a premium order
--   * admin_*_school_course()          : edit school courses from the Schools & courses page
--   * ai_usage cost backfill           : fills the cost of calls logged before the price secrets were set
--
-- Run this BEFORE deploying the new admin files.

alter table public.site_settings
  add column if not exists usd_to_ngn numeric(10, 2) not null default 1500
    check (usd_to_ngn > 0);

alter table public.premium_orders add column if not exists reviewed_at timestamptz;

-- A fresh flag from Paystack (dispute, refund trouble) puts the order back on the "needs attention" list.
create or replace function public.flag_premium_order(p_reference text, p_note text)
returns void
language sql
security definer
set search_path to 'public'
as $$
  update public.premium_orders
  set note = left(coalesce(note || E'\n', '') || p_note, 1000),
      reviewed_at = null
  where reference = p_reference;
$$;

revoke all on function public.flag_premium_order(text, text) from public, anon, authenticated;
grant execute on function public.flag_premium_order(text, text) to service_role;

-- ---------------------------------------------------------------------------
-- Premium orders: what an admin can do
-- ---------------------------------------------------------------------------

create or replace function public.admin_resolve_premium_order(p_order uuid, p_action text)
returns text
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  o public.premium_orders;
  v_result text;
begin
  perform public.assert_admin();

  select * into o from public.premium_orders where id = p_order for update;
  if not found then
    raise exception 'Order not found';
  end if;

  if p_action = 'approve' then
    -- only after the admin has confirmed in Paystack that the money really arrived
    if o.status not in ('failed', 'pending') then
      raise exception 'Only pending or failed orders can be approved';
    end if;
    update public.premium_orders
    set status = 'pending',
        note = left(coalesce(note || E'\n', '') || 'Approved by an admin after checking Paystack.', 1000)
    where id = o.id;
    v_result := public.complete_premium_order(o.reference, o.amount_kobo, 'NGN', o.paystack_transaction_id, o.channel, o.fee_kobo);
    update public.premium_orders set reviewed_at = now() where id = o.id;
    return v_result;

  elsif p_action = 'dismiss' then
    if o.status = 'success' or o.status = 'refunded' then
      update public.premium_orders set reviewed_at = now() where id = o.id;
    else
      update public.premium_orders
      set status = 'failed',
          note = left(coalesce(note || E'\n', '') || 'Closed by an admin without activating.', 1000),
          reviewed_at = now()
      where id = o.id;
    end if;
    return 'dismissed';

  elsif p_action = 'refund' then
    v_result := public.process_premium_refund(o.reference, 'Marked refunded by an admin');
    update public.premium_orders set reviewed_at = now() where id = o.id;
    return v_result;

  elsif p_action = 'clear_note' then
    update public.premium_orders set reviewed_at = now() where id = o.id;
    return 'cleared';
  end if;

  raise exception 'Unknown action';
end;
$$;

revoke all on function public.admin_resolve_premium_order(uuid, text) from public, anon;

-- ---------------------------------------------------------------------------
-- School courses: admins may add, rename and delete them
-- ---------------------------------------------------------------------------

create or replace function public.admin_add_school_course(p_school uuid, p_code text, p_title text)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_id uuid;
begin
  perform public.assert_admin();
  if btrim(coalesce(p_code, '')) = '' or btrim(coalesce(p_title, '')) = '' then
    raise exception 'Please give both a course code and a title';
  end if;
  insert into public.school_courses (school_id, code, title, created_by)
  values (p_school, btrim(p_code), btrim(p_title), auth.uid())
  returning id into v_id;
  return v_id;
exception when unique_violation then
  raise exception 'That school already has a course with that code';
end;
$$;

create or replace function public.admin_update_school_course(p_id uuid, p_code text, p_title text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  perform public.assert_admin();
  if btrim(coalesce(p_code, '')) = '' or btrim(coalesce(p_title, '')) = '' then
    raise exception 'Please give both a course code and a title';
  end if;
  update public.school_courses set code = btrim(p_code), title = btrim(p_title) where id = p_id;
  if not found then
    raise exception 'Course not found';
  end if;
exception when unique_violation then
  raise exception 'That school already has a course with that code';
end;
$$;

-- Deleting a school course also deletes its notes, topics, test questions, flashcards, uploads and passes on it.
create or replace function public.admin_delete_school_course(p_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  perform public.assert_admin();
  delete from public.school_courses where id = p_id;
  if not found then
    raise exception 'Course not found';
  end if;
end;
$$;

revoke all on function public.admin_add_school_course(uuid, text, text) from public, anon;
revoke all on function public.admin_update_school_course(uuid, text, text) from public, anon;
revoke all on function public.admin_delete_school_course(uuid) from public, anon;

-- ---------------------------------------------------------------------------
-- AI cost: fill in calls that were logged before the price secrets were added
-- (uses the published per-million-token prices for the two models you use)
-- ---------------------------------------------------------------------------

update public.ai_usage
set cost_usd = round((
      (input_tokens * case model when 'claude-sonnet-5-5' then 2.0 when 'claude-haiku-5-5' then 0.10 else 0 end
       + output_tokens * case model when 'claude-sonnet-5-5' then 10.0 when 'claude-haiku-5-5' then 0.50 else 0 end)
      / 1000000.0)::numeric, 5)
where cost_usd = 0
  and (input_tokens > 0 or output_tokens > 0)
  and model in ('claude-sonnet-5-5', 'claude-haiku-5-5');
