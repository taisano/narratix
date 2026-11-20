import { NextResponse } from 'next/server';
import { isCurrency } from '@/lib/pricing';
import { isPaidPlan, isTerm, lifetimePriceId, priceIdOf } from '@/lib/billing/prices';
import { ACTIVE_STATUSES, billingState, userFromRequest } from '@/lib/billing/server';
import { StripeError, createCheckoutSession } from '@/lib/billing/stripe';
import { SITE_URL } from '@/lib/site';

/** 有料プランの申し込み（Stripe Checkout へ進む URL を返す）。プランの反映は Webhook が行う。docs/pricing-plan.md 7章 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 鍵が本番用かテスト用かだけ（接頭辞の種類。鍵そのものは返さない）。モードの食い違いを見つけるため */
const keyMode = (k: string): 'live' | 'test' | 'other' => (/^(sk|rk)_live_/.test(k) ? 'live' : /^(sk|rk)_test_/.test(k) ? 'test' : 'other');

export async function POST(req: Request) {
  const st = billingState();
  if (!st.ok) return NextResponse.json({ error: st.reason }, { status: 503 });
  const user = await userFromRequest(req);
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const b = (await req.json().catch(() => null)) as { plan?: unknown; currency?: unknown; term?: unknown; locale?: unknown } | null;
  const lifetime = b?.plan === 'lifetime';
  if (!b || !isCurrency(b.currency) || (!lifetime && (!isPaidPlan(b.plan) || !isTerm(b.term)))) return NextResponse.json({ error: 'bad_input' }, { status: 400 });

  if (lifetime) {
    const { data: owned } = await user.sb.from('billing_purchases').select('id').eq('status', 'paid').limit(1);
    if (owned && owned.length > 0) return NextResponse.json({ error: 'already_purchased' }, { status: 409 });
  }
  const priceId = lifetime ? lifetimePriceId(b.currency) : priceIdOf(b.plan as 'pro' | 'team', b.currency, b.term as 'm1' | 'm3' | 'm12');
  if (!priceId) return NextResponse.json({ error: 'prices_not_configured' }, { status: 503 });

  // すでに有効な購読があれば二重に申し込ませない（変更・解約はポータルで）
  const { data: cur } = await user.sb.from('billing_subscriptions').select('stripe_customer_id,status').maybeSingle();
  // 買い切りは、Plus を購読中でも買える（購読の有無は関係しない）
  if (!lifetime && cur && (ACTIVE_STATUSES as readonly string[]).includes(cur.status as string)) return NextResponse.json({ error: 'already_subscribed' }, { status: 409 });

  try {
    const s = await createCheckoutSession(st.secretKey, {
      priceId, oneTime: lifetime,
      couponId: lifetime && /^[A-Za-z0-9_-]{1,64}$/.test(process.env.STRIPE_LIFETIME_COUPON_ID ?? '') ? process.env.STRIPE_LIFETIME_COUPON_ID! : null,
      userId: user.id, email: user.email, customerId: (cur?.stripe_customer_id as string | undefined) ?? null,
      successUrl: `${SITE_URL}/pricing?checkout=success`, cancelUrl: `${SITE_URL}/pricing?checkout=cancel`,
      locale: b.locale === 'ja' ? 'ja' : 'en',
      managedPayments: process.env.STRIPE_MANAGED_PAYMENTS === '1',
      automaticTax: process.env.STRIPE_AUTOMATIC_TAX === '1',
    });
    if (!s.url) return NextResponse.json({ error: 'checkout_failed' }, { status: 502 });
    return NextResponse.json({ url: s.url });
  } catch (e) {
    // Stripe の内部メッセージは画面に出さない（サーバーのログにだけ）
    console.error('[billing] checkout failed', e instanceof StripeError ? `${e.status} ${e.code}` : 'unknown');
    // 画面には、原因をたどるための短い番号だけ返す（Stripe の文面や秘密は返さない）
    return NextResponse.json({ error: 'checkout_failed', detail: `${e instanceof StripeError ? `stripe_${e.status}${e.code ? `_${e.code}` : ''}` : 'unknown'}_key${keyMode(st.secretKey)}` }, { status: 502 });
  }
}
