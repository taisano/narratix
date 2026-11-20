-- 買い切り（lifetime）プラン。docs/pricing-plan.md
--   ・AI 機能は一切なし（AI 相談・見出しの提案・Story・コーチ）。スライド作成・PPT 出力は無制限（1日の歯止めだけ）。透かしなし。スライドセットは使える。
--   ・Plus も、スライド作成・出力の月上限をなくす（AI の回数だけが違い）。
--   ・買い切りは user_plans.lifetime（真偽）で持つ。Plus を購読して解約しても、買い切りは消えない（user_plans.plan だけが free に戻る）。
--   ・有効なプラン（effective_plan）＝ pro / team（購読中）→ なければ lifetime → なければ free。
-- 何度流しても同じ結果になるように書いてある。

alter table public.user_plans add column if not exists lifetime boolean not null default false;

create table if not exists public.billing_purchases (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references auth.users (id) on delete cascade,
  stripe_session_id  text not null unique,
  stripe_customer_id text,
  payment_intent     text,
  price_id           text,
  currency           text,
  amount             bigint,
  status             text not null check (status in ('paid', 'refunded')),
  created_at         timestamptz not null default now(),
  refunded_at        timestamptz
);
create index if not exists billing_purchases_user_idx on public.billing_purchases (user_id);
create index if not exists billing_purchases_pi_idx on public.billing_purchases (payment_intent);
alter table public.billing_purchases enable row level security;
drop policy if exists "purchases: read own" on public.billing_purchases;
create policy "purchases: read own" on public.billing_purchases for select to authenticated using (user_id = auth.uid());
revoke all on public.billing_purchases from anon, authenticated;
grant select on public.billing_purchases to authenticated;

-- いまのプラン（制限の判定に使う）
create or replace function public.effective_plan(p_uid uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when p.plan in ('pro', 'team') then p.plan
    when p.lifetime then 'lifetime'
    else 'free'
  end
  from (select 1) x left join public.user_plans p on p.user_id = p_uid
$$;
revoke all on function public.effective_plan(uuid) from public, anon, authenticated;
grant execute on function public.effective_plan(uuid) to service_role;

-- 買い切りの反映（Webhook が service_role で呼ぶ）。同じ通知は二重に処理しない
create or replace function public.apply_stripe_purchase(
  p_event_id text, p_event_type text, p_user uuid, p_customer text, p_session text,
  p_payment_intent text, p_price text, p_currency text, p_amount bigint
) returns text
language plpgsql security definer set search_path = public as $$
begin
  if p_event_id is null or p_user is null or p_session is null then raise exception 'bad_args'; end if;
  insert into public.billing_events (event_id, type) values (p_event_id, p_event_type) on conflict (event_id) do nothing;
  if not found then return 'duplicate'; end if;
  insert into public.billing_purchases (user_id, stripe_session_id, stripe_customer_id, payment_intent, price_id, currency, amount, status)
  values (p_user, p_session, p_customer, p_payment_intent, p_price, p_currency, p_amount, 'paid')
  on conflict (stripe_session_id) do nothing;
  insert into public.user_plans (user_id, plan, lifetime, updated_at) values (p_user, 'free', true, now())
    on conflict (user_id) do update set lifetime = true, updated_at = now();
  return 'applied';
end $$;
revoke all on function public.apply_stripe_purchase(text, text, uuid, text, text, text, text, text, bigint) from public, anon, authenticated;
grant execute on function public.apply_stripe_purchase(text, text, uuid, text, text, text, text, text, bigint) to service_role;

-- 全額返金（charge.refunded）：買い切りを取り消す。ほかに有効な買い切りがなければ lifetime を外す
create or replace function public.apply_stripe_refund(p_event_id text, p_event_type text, p_payment_intent text) returns text
language plpgsql security definer set search_path = public as $$
declare v_user uuid;
begin
  if p_event_id is null or p_payment_intent is null then raise exception 'bad_args'; end if;
  insert into public.billing_events (event_id, type) values (p_event_id, p_event_type) on conflict (event_id) do nothing;
  if not found then return 'duplicate'; end if;
  update public.billing_purchases set status = 'refunded', refunded_at = now()
   where payment_intent = p_payment_intent and status = 'paid' returning user_id into v_user;
  if v_user is null then return 'ignored'; end if;
  update public.user_plans set lifetime = exists (select 1 from public.billing_purchases where user_id = v_user and status = 'paid'), updated_at = now()
   where user_id = v_user;
  return 'applied';
end $$;
revoke all on function public.apply_stripe_refund(text, text, text) from public, anon, authenticated;
grant execute on function public.apply_stripe_refund(text, text, text) to service_role;

-- 作成の上限：基本（free）だけ月の上限。Plus・買い切り・Pro は無制限（1日の歯止めはそのまま）
create or replace function public.consume_make(p_kind text, p_ref uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_plan text;
  v_set public.plan_settings;
  v_used int;
  v_day int;
  v_limit int;
begin
  if v_uid is null then return; end if;
  if p_kind not in ('slide', 'story') then raise exception 'bad kind'; end if;
  if exists (select 1 from public.app_admins where user_id = v_uid) then return; end if;
  perform pg_advisory_xact_lock(hashtext(v_uid::text || ':make'));
  if exists (select 1 from public.make_counts where user_id = v_uid and kind = p_kind and ref_id = p_ref) then return; end if;
  v_plan := public.effective_plan(v_uid);
  select * into v_set from public.plan_settings where id;
  if p_kind = 'story' then
    if v_plan <> 'team' then raise exception 'plan_limit:story'; end if;
  else
    select count(*) into v_used from public.make_counts where user_id = v_uid and kind = 'slide' and created_at >= date_trunc('month', now());
    v_limit := case v_plan when 'free' then v_set.free_slide_limit else null end;
    if v_limit is not null and v_used >= v_limit then raise exception 'plan_limit:slide'; end if;
  end if;
  select count(*) into v_day from public.make_counts where user_id = v_uid and kind = p_kind and created_at > now() - interval '1 day';
  v_limit := case when p_kind = 'slide' then v_set.daily_slide else v_set.daily_story end;
  if v_day >= v_limit then raise exception 'plan_limit:daily'; end if;
  insert into public.make_counts (user_id, kind, ref_id) values (v_uid, p_kind, p_ref);
end $$;

create or replace function public.my_make_usage() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_plan text; v_set public.plan_settings; v_sl int; v_st int; v_ex int;
begin
  if v_uid is null then return null; end if;
  v_plan := public.effective_plan(v_uid);
  if exists (select 1 from public.app_admins where user_id = v_uid) then v_plan := 'team'; end if;
  select * into v_set from public.plan_settings where id;
  select count(*) filter (where kind = 'slide'), count(*) filter (where kind = 'story') into v_sl, v_st
    from public.make_counts where user_id = v_uid and created_at >= date_trunc('month', now());
  select count(*) into v_ex from public.ai_usage
   where public.ai_usage.user_id = v_uid and public.ai_usage.feature = 'ppt_export' and public.ai_usage.ok and public.ai_usage.created_at >= date_trunc('month', now());
  return jsonb_build_object('plan', v_plan,
    'slide', jsonb_build_object('used', v_sl, 'limit', case v_plan when 'free' then v_set.free_slide_limit else null end),
    'story', jsonb_build_object('used', v_st, 'limit', case v_plan when 'team' then null else 0 end),
    'export', jsonb_build_object('used', v_ex, 'limit', case v_plan when 'free' then v_set.free_export_limit else null end));
end $$;

drop function if exists public.record_ppt_export(int);
create function public.record_ppt_export(p_limit int)
returns table (allowed boolean, used int, plan_id text, limit_n int)
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_used int;
  v_admin boolean;
  v_plan text;
  v_set public.plan_settings;
  v_limit int;
begin
  if v_uid is null then return query select false, 0, 'free'::text, null::int; return; end if;
  v_admin := exists (select 1 from public.app_admins a where a.user_id = v_uid);
  if not v_admin and not exists (select 1 from public.beta_members m where m.user_id = v_uid and m.status = 'active') then
    return query select false, 0, 'free'::text, null::int; return;
  end if;
  perform pg_advisory_xact_lock(hashtext(v_uid::text || ':ppt'));
  v_plan := case when v_admin then 'team' else public.effective_plan(v_uid) end;
  select * into v_set from public.plan_settings s where s.id;
  select count(*) into v_used from public.ai_usage u
   where u.user_id = v_uid and u.feature = 'ppt_export' and u.ok and u.created_at >= date_trunc('month', now());
  v_limit := case v_plan when 'free' then v_set.free_export_limit else null end;
  if v_limit is not null and v_used >= v_limit then return query select false, v_used, v_plan, v_limit; return; end if;
  insert into public.ai_usage (user_id, feature, ok) values (v_uid, 'ppt_export', true);
  return query select true, v_used + 1, v_plan, v_limit;
end $$;
revoke all on function public.record_ppt_export(int) from public;
grant execute on function public.record_ppt_export(int) to authenticated;
