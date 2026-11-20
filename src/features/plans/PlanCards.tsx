'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { useLocale, useT, type MessageKey } from '@/i18n/ui';
import { PLAN_NAMES, STORY_COACH_ENABLED } from '@/lib/ai/plans';
import { interestSourceOf, type PlanReason } from '@/lib/planEvents';
import { CURRENCIES, HAS_TERM_DISCOUNT, LIFETIME_PRICES, LIFETIME_PROMO_LIVE, LIFETIME_PROMO_PERCENT, lifetimeSalePrice, OFFERED_PAID_PLANS, PLAN_MATRIX, PRICES, currencyOfLocale, formatPrice, termSavingPercent, type Billing, type Currency, type PaidPlan, type PlanSpec } from '@/lib/pricing';
import { BILLING_LIVE } from '@/lib/billing/flag';
import { termTotal, type Term } from '@/lib/billing/prices';
import { isSubscriptionActive, openPortal, startCheckout, type BillingError } from '@/lib/repo/billing';
import { recordPlanInterest, type PriceFeel } from '@/lib/repo/plans';
import { useAuth } from '../shell/AppShell';
import { InfoTip } from './InfoTip';
import { useIsAdmin } from '../library/useIsAdmin';
import { useMakeUsage } from './useMakeUsage';
import { useLifetime, useSubscription } from './useSubscription';
import css from './plans.module.css';

const FEELS: readonly PriceFeel[] = ['high', 'fair', 'low'];
type Id = 'free' | 'pro' | 'team';
const IDS: readonly Id[] = ['free', ...OFFERED_PAID_PLANS];

type T = (k: MessageKey, p?: Record<string, string | number>) => string;
/** span＝縦に結合する行数（スライド作成の2行は、上限が合計なので1つのセルにする） */
type Row = { key: string; label: MessageKey; tip: MessageKey; cell: (s: PlanSpec, t: T) => ReactNode; span?: number; skip?: boolean };
const mark = (on: boolean, t: T) => on
  ? <span className={css.yes} role="img" aria-label={t('plans.v.included')}>✓</span>
  : <span className={css.no} role="img" aria-label={t('plans.v.notIncluded')}>—</span>;
const count = (n: number | null, key: MessageKey, t: T) => (n == null ? t('plans.v.unlimited') : t(key, { n }));
const combined = (s: PlanSpec, t: T) => <><span className={css.nowrap}>{count(s.slides, 'plans.v.sheets', t)}</span><small className={css.combined}>{t('plans.v.combined')}</small></>;

/** 比較表の行。AI がすすめる機能（AIコーチ）と、自分で選んで作る機能（スライド作成）を分ける。説明は表に出さず、ⓘ から開く */
const ALL_GROUPS: { title: MessageKey; rows: Row[] }[] = [
  { title: 'plans.g.ai', rows: [
    { key: 'consult', label: 'plans.r.consult', tip: 'plans.tip.consult', cell: (s, t) => t(s.consult.per === 'total' ? 'plans.v.total' : 'plans.v.times', { n: s.consult.n }) },
    { key: 'story', label: 'plans.r.story', tip: 'plans.tip.story', cell: (s, t) => mark(s.story, t) },
    { key: 'coach', label: 'plans.r.coach', tip: 'plans.tip.coach', cell: (s, t) => mark(s.coach, t) },
  ] },
  { title: 'plans.g.make', rows: [
    { key: 'purpose', label: 'plans.r.purpose', tip: 'plans.tip.purpose', cell: combined, span: 2 },
    { key: 'chart', label: 'plans.r.chart', tip: 'plans.tip.chart', cell: combined, skip: true },
    { key: 'slideSet', label: 'plans.r.slideSet', tip: 'plans.tip.slideSet', cell: (s, t) => mark(s.slideSet, t) },
  ] },
  { title: 'plans.g.out', rows: [
    { key: 'exports', label: 'plans.r.exports', tip: 'plans.tip.exports', cell: (s, t) => count(s.exports, 'plans.v.times', t) },
    { key: 'watermark', label: 'plans.r.watermark', tip: 'plans.tip.watermark', cell: (s, t) => t(s.watermark ? 'plans.v.on' : 'plans.v.off') },
  ] },
  { title: 'plans.g.more', rows: [
    { key: 'early', label: 'plans.r.early', tip: 'plans.tip.early', cell: (s, t) => mark(s.earlyAccess, t) },
  ] },
];

/** Story・Coach を隠している間は、その行と「新機能の優先招待」（Pro の特典）を出さない */
const HIDDEN_ROWS = STORY_COACH_ENABLED ? [] : ['story', 'coach', 'early'];
const GROUPS = ALL_GROUPS.map((g) => ({ ...g, rows: g.rows.filter((r) => !HIDDEN_ROWS.includes(r.key)) })).filter((g) => g.rows.length);

/**
 * プランの比較表（ダイアログと /pricing で共通）。
 * 課金が無効の間（NEXT_PUBLIC_BILLING_ENABLED が 1 でない）は、有料プランのボタンは「この料金なら使いたい」＝関心と価格感の記録だけ（docs/pricing-plan.md 4章）。
 * 有効になると、ボタンは Stripe Checkout への申し込みになる（前払い。7章）。
 */
export function PlanCards({ reason, checkoutPending = false }: { reason: PlanReason | 'pricing'; /** 決済から戻った直後（Stripe からの通知でプランが反映されるのを待っている） */ checkoutPending?: boolean }) {
  const t = useT();
  const locale = useLocale();
  const auth = useAuth();
  const usage = useMakeUsage();
  const [currency, setCurrency] = useState<Currency>(currencyOfLocale(locale));
  const [billing, setBilling] = useState<Billing>(HAS_TERM_DISCOUNT ? 'term' : 'monthly');
  const [billErr, setBillErr] = useState<BillingError | 'manage' | null>(null);
  const [billDetail, setBillDetail] = useState<string | null>(null);
  /** Stripe へ移動中のボタン（押したものだけ「移動しています」にする）。buy:プラン／manage:プラン／manage */
  const [going, setGoing] = useState<string | null>(null);
  const sub = useSubscription(BILLING_LIVE);
  const admin = useIsAdmin();
  const [asking, setAsking] = useState<PaidPlan | null>(null);
  const [sent, setSent] = useState<PaidPlan | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const loggedIn = !!auth.client && !!auth.session;
  const plan = usage?.plan ?? 'free';
  const owned = useLifetime(BILLING_LIVE);

  async function send(p: PaidPlan, feel: PriceFeel | null) {
    if (!auth.client) return;
    setBusy(true); setError(false);
    try {
      await recordPlanInterest(auth.client, { plan: p, billing, currency, feel, source: interestSourceOf(reason) });
      setSent(p); setAsking(null);
    } catch { setError(true); } finally { setBusy(false); }
  }
  /** 月払い＝1か月ごと、「3か月以上」＝3か月ごとの前払い */
  const term: Term = billing === 'monthly' ? 'm1' : 'm3';
  const lang = locale === 'ja' ? 'ja' : 'en';

  async function buy(p: PaidPlan | 'lifetime') {
    const token = auth.session?.access_token;
    if (!token) return;
    setBusy(true); setBillErr(null); setBillDetail(null);
    const r = await startCheckout(token, { plan: p, currency, term, locale: lang });
    if (r.ok) { setGoing(`buy:${p}`); window.location.assign(r.url); return; }
    setBusy(false); setBillErr(r.error); setBillDetail(r.detail ?? r.error);
  }
  async function manage(from = 'manage') {
    const token = auth.session?.access_token;
    if (!token) return;
    setBusy(true); setBillErr(null);
    const r = await openPortal(token);
    if (r.ok) { setGoing(from); window.location.assign(r.url); return; }
    setBusy(false); setBillErr('manage');
  }
  const total = (p: PaidPlan) => t(`billing.total.${term}`, { amount: formatPrice(termTotal(p, currency, term), currency, locale) });
  const price = (p: PaidPlan) => formatPrice(PRICES[currency][p][billing], currency, locale);
  const tt = t as T;

  const head = (id: Id) => {
    const isPaid = id !== 'free';
    const current = !!usage && plan === id;
    return (
      <th key={id} scope="col" className={css.colHead} data-plan={id} data-current={current || undefined}>
        <span className={css.name}>{PLAN_NAMES[id][locale === 'ja' ? 'ja' : 'en']}{current && <span className={css.badge}>{t('plans.current')}</span>}</span>
        <span className={css.price}>
          {isPaid ? <><strong>{price(id)}</strong><span>{t('plans.perMonth')}</span></> : <strong>{t('plans.free.price')}</strong>}
        </span>
        {isPaid && <small className={css.taxNote}>{tt(`plans.taxNote.${currency}` as MessageKey)}</small>}
        {isPaid && HAS_TERM_DISCOUNT && billing === 'term' && <span className={css.save}>{t('plans.save', { n: termSavingPercent(id, currency) })}</span>}
        {id === 'free' && !loggedIn && <Link href="/start" className={css.cta}>{t('plans.cta.register')}</Link>}
        {isPaid && BILLING_LIVE && <small className={css.total}>{total(id)}</small>}
        {isPaid && BILLING_LIVE && (
          !loggedIn ? <Link href="/start" className={css.cta}>{t('plans.cta.register')}</Link>
          : current && isSubscriptionActive(sub) ? <span className={css.thanks} role="status">{t('billing.cta.current')}</span>
          : checkoutPending && !isSubscriptionActive(sub) ? <span className={css.thanks} role="status">{t('billing.verifying')}</span>
          : isSubscriptionActive(sub) ? <button type="button" className={css.cta} disabled={busy || going !== null} onClick={() => void manage(`manage:${id}`)}>{going === `manage:${id}` ? t('billing.starting') : t('billing.cta.change')}</button>
          : <button type="button" className={css.cta} disabled={busy || going !== null} onClick={() => void buy(id)}>{going === `buy:${id}` ? t('billing.starting') : t('billing.cta.buy')}</button>
        )}
        {isPaid && !BILLING_LIVE && (
          sent === id ? <span className={css.thanks} role="status">{t('plans.thanks')}</span>
          : asking === id ? (
            <span className={css.feel}>
              <span className={css.feelQ}>{t('plans.feel.q')}</span>
              <span className={css.feelRow}>
                {FEELS.map((f) => <button key={f} type="button" disabled={busy} onClick={() => void send(id, f)}>{t(`plans.feel.${f}`)}</button>)}
              </span>
              <button type="button" className={css.skip} disabled={busy} onClick={() => void send(id, null)}>{t('plans.feel.skip')}</button>
            </span>
          ) : loggedIn ? (
            <button type="button" className={css.cta} onClick={() => { setAsking(id); setError(false); }}>{t('plans.cta')}</button>
          ) : (
            <Link href="/start" className={css.cta}>{t('plans.cta.join')}</Link>
          )
        )}
      </th>
    );
  };

  return (
    <div className={css.cards}>
      {loggedIn && usage && (
        <div className={css.mine} role="status">
          <strong>{t('plans.sum.now', { plan: PLAN_NAMES[plan][lang] })}</strong>
          {admin && <span> {t('plans.sum.admin')}</span>}
          {BILLING_LIVE && sub && (
            <span> {sub.status === 'past_due'
              ? t('billing.pastDue', { plan: PLAN_NAMES[sub.plan][lang] })
              : sub.cancelAtPeriodEnd && sub.periodEnd
                ? t('billing.endsAt', { plan: PLAN_NAMES[sub.plan][lang], date: sub.periodEnd.toLocaleDateString(locale === 'ja' ? 'ja-JP' : 'en-US') })
                : sub.periodEnd ? t('billing.renews', { plan: PLAN_NAMES[sub.plan][lang], date: sub.periodEnd.toLocaleDateString(locale === 'ja' ? 'ja-JP' : 'en-US') }) : null}
              {' '}<button type="button" className={css.skip} disabled={busy || going !== null} onClick={() => void manage()}>{going === 'manage' ? t('billing.starting') : t('billing.manage')}</button>
            </span>
          )}
        </div>
      )}
      <div className={css.toggles}>
        <div className={css.seg} role="group" aria-label={t('plans.currency')}>
          {CURRENCIES.map((c) => <button key={c} type="button" aria-pressed={currency === c} onClick={() => setCurrency(c)}>{c}</button>)}
        </div>
        {HAS_TERM_DISCOUNT && <div className={css.seg} role="group" aria-label={t('plans.billing')}>
          {(['monthly', 'term'] as const).map((b) => <button key={b} type="button" aria-pressed={billing === b} onClick={() => setBilling(b)}>{t(`plans.billing.${b}`)}</button>)}
        </div>}
      </div>
      <div className={css.tableWrap}>
        <table className={css.matrix}>
          <caption className={css.srOnly}>{t('plans.caption')}</caption>
          <thead><tr><td className={css.corner} />{IDS.map(head)}</tr></thead>
          {GROUPS.map((g) => (
            <tbody key={g.title}>
              <tr className={css.group}><th scope="colgroup" colSpan={IDS.length + 1}>{t(g.title)}</th></tr>
              {g.rows.map((r) => (
                <tr key={r.key}>
                  <th scope="row" className={css.rowHead}>
                    <span className={css.nowrap}>{t(r.label)}</span>
                    <InfoTip label={t(r.label)} text={t(r.tip)} />
                  </th>
                  {!r.skip && IDS.map((id) => <td key={id} rowSpan={r.span} data-current={usage && plan === id ? true : undefined}>{r.cell(PLAN_MATRIX[id], tt)}</td>)}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      {BILLING_LIVE && (
        <section className={css.lifetime} aria-label={t('plans.lt.title')}>
          <div>
            <strong>{t('plans.lt.title')}</strong>
            <span className={css.price}>
              {LIFETIME_PROMO_LIVE && <s className={css.was}>{formatPrice(LIFETIME_PRICES[currency], currency, locale)}</s>}
              <strong>{formatPrice(LIFETIME_PROMO_LIVE ? lifetimeSalePrice(currency) : LIFETIME_PRICES[currency], currency, locale)}</strong><span>{t('plans.lt.once')}</span>
            </span>
            {LIFETIME_PROMO_LIVE && <span className={css.save}>{t('plans.lt.promo', { n: LIFETIME_PROMO_PERCENT })}</span>}
            <small className={css.taxNote}>{tt(`plans.taxNote.${currency}` as MessageKey)}</small>
          </div>
          <p>{t('plans.lt.body')}</p>
          <p><small>{t('plans.lt.note')}</small></p>
          {!loggedIn ? <Link href="/start" className={css.cta}>{t('plans.cta.register')}</Link>
            : owned ? <span className={css.thanks} role="status">{t('plans.lt.owned')}</span>
            : checkoutPending ? <span className={css.thanks} role="status">{t('billing.verifying')}</span>
            : <button type="button" className={css.cta} disabled={busy || going !== null} onClick={() => void buy('lifetime')}>{going === 'buy:lifetime' ? t('billing.starting') : t('plans.lt.buy')}</button>}
        </section>
      )}
      {usage && usage.slide.limit != null && usage.export.limit != null && (
        <p className={css.mine}>{t('plans.mine', {
          slide: Math.max(0, usage.slide.limit - usage.slide.used), slideLimit: usage.slide.limit,
          export: Math.max(0, usage.export.limit - usage.export.used), exportLimit: usage.export.limit,
        })}</p>
      )}
      {error && <p className={css.error} role="alert">{t('plans.error')}</p>}
      {billErr && <p className={css.error} role="alert">{t(billErr === 'already_purchased' ? 'plans.lt.owned' : billErr === 'already_subscribed' ? 'billing.already' : billErr === 'manage' || billErr === 'portal_failed' ? 'billing.manageErr' : 'billing.err')}{billDetail && billErr !== 'already_subscribed' && billErr !== 'already_purchased' && billErr !== 'manage' && <small> （{t('billing.errCode')}: {billDetail}）</small>}</p>}
      <p className={css.small}>{t(BILLING_LIVE ? 'billing.note' : 'plans.notCharged')}</p>
      <p className={css.small}>{t('plans.note.reset')}</p>
      <p className={css.small}>{t('plans.fair')}</p>
    </div>
  );
}
