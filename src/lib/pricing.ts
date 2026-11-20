/**
 * 料金（ベータの後の予定）。docs/pricing-plan.md。ドルが基準。ユーロはドルと同じ数字（€9.99 など）、円は指定の値。
 * 決済はまだ作っていない。表示と、関心・価格感の記録にだけ使う。
 */
import { STORY_COACH_ENABLED } from './ai/plans';
export const CURRENCIES = ['USD', 'JPY', 'EUR'] as const;
export type Currency = (typeof CURRENCIES)[number];
export type Billing = 'monthly' | 'term';
/** 有料のプラン。pro＝Plus、team＝Pro（plans.ts の ID のまま） */
export type PaidPlan = 'pro' | 'team';

/**
 * 2026-11〜：Plus 1本（5.99 USD / 5.99 EUR / 790円）。期間割引なし（term＝monthly）。
 * 税の扱い：USD は税別（EU の客にだけ Checkout で VAT を上乗せ）、EUR は VAT 込み（どの国でも総額 €5.99）、JPY は税の加算なし（表示が総額）
 * Pro（team）の値は、Story・Coach を戻す時のために残す（画面には出さない。OFFERED_PAID_PLANS）
 */
export const PRICES: Record<Currency, Record<PaidPlan, Record<Billing, number>>> = {
  USD: { pro: { monthly: 5.99, term: 5.99 }, team: { monthly: 19.99, term: 14.99 } },
  JPY: { pro: { monthly: 790, term: 790 }, team: { monthly: 1980, term: 1480 } },
  EUR: { pro: { monthly: 5.99, term: 5.99 }, team: { monthly: 19.99, term: 14.99 } },
};
/**
 * 買い切り（1回のお支払い。AI 機能は含まない）。税の扱いは Plus と同じ：USD は税別、EUR は VAT 込み、JPY は表示が総額
 */
export const LIFETIME_PRICES: Record<Currency, number> = { USD: 27, EUR: 27, JPY: 2800 };
/** ロンチ特別：買い切りの自動割引（%）。表示は NEXT_PUBLIC_LIFETIME_PROMO=1 の時だけ。Stripe 側は同じ割合のクーポンを STRIPE_LIFETIME_COUPON_ID に入れる（両方そろえる） */
export const LIFETIME_PROMO_PERCENT = 30;
export const LIFETIME_PROMO_LIVE = process.env.NEXT_PUBLIC_LIFETIME_PROMO === '1';
/** 割引後の金額（円は整数、ドル・ユーロはセントまで。Stripe と同じ四捨五入） */
export const lifetimeSalePrice = (c: Currency): number => Math.round(LIFETIME_PRICES[c] * (100 - LIFETIME_PROMO_PERCENT)) / 100;
/** 料金表・購入に出す有料プラン。Story・Coach を隠している間は Plus だけ */
export const OFFERED_PAID_PLANS: readonly PaidPlan[] = STORY_COACH_ENABLED ? ['pro', 'team'] : ['pro'];
/** 期間割引（3か月以上で安くなる）があるか。1本の価格にする間は無し */
export const HAS_TERM_DISCOUNT = PRICES.USD.pro.term < PRICES.USD.pro.monthly;

/**
 * プランごとの内容（比較表の元）。回数の表示用で、強制はサーバー側：
 * 作成・出力は DB の plan_settings（既定値がこの数字）、AI 相談は ai/plans.ts の PLAN_LIMITS（pricing.test.ts で一致を確かめる）。
 * null は無制限（誤作動や不正利用を防ぐ1日の上限は別にある）
 */
export interface PlanSpec {
  /** AI 相談（相談文から、AI が1枚スライドの切り口を提案）。per＝total は登録してからの累計、month は月ごと */
  consult: { n: number; per: 'total' | 'month' };
  /** チャート・目的からのスライド作成（新しく保存した数）。月あたり */
  slides: number | null;
  /** 編集できる PPT の出力。月あたり */
  exports: number | null;
  watermark: boolean;
  story: boolean;
  coach: boolean;
  earlyAccess: boolean;
  /** スライドセット（複数のチャート・テンプレートから1つの資料にまとめる）。Plus 以上 */
  slideSet: boolean;
}
export const PLAN_MATRIX: Record<'free' | PaidPlan | 'lifetime', PlanSpec> = {
  free: { consult: { n: 5, per: 'total' }, slides: 15, exports: 30, watermark: true, story: false, coach: false, earlyAccess: false, slideSet: false },
  pro: { consult: { n: 100, per: 'month' }, slides: null, exports: null, watermark: false, story: false, coach: false, earlyAccess: false, slideSet: true },
  team: { consult: { n: 300, per: 'month' }, slides: null, exports: null, watermark: false, story: true, coach: true, earlyAccess: true, slideSet: true },
  /** 買い切り：AI なし。作成・出力は無制限、透かしなし、スライドセットあり */
  lifetime: { consult: { n: 0, per: 'month' }, slides: null, exports: null, watermark: false, story: false, coach: false, earlyAccess: false, slideSet: true },
};

export const currencyOfLocale = (locale: string): Currency => (locale === 'ja' ? 'JPY' : 'USD');

export function formatPrice(amount: number, currency: Currency, locale: string): string {
  return new Intl.NumberFormat(locale === 'ja' ? 'ja-JP' : 'en-US', {
    style: 'currency', currency,
    minimumFractionDigits: currency === 'JPY' ? 0 : 2, maximumFractionDigits: currency === 'JPY' ? 0 : 2,
  }).format(amount);
}

/** 3か月以上の契約で、月払いより何%安いか（四捨五入） */
export const termSavingPercent = (plan: PaidPlan, currency: Currency): number => {
  const p = PRICES[currency][plan];
  return Math.round((1 - p.term / p.monthly) * 100);
};

export const isCurrency = (v: unknown): v is Currency => (CURRENCIES as readonly string[]).includes(v as string);
