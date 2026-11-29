import type { Metadata } from 'next';
import { BetaGate } from '@/features/beta/BetaGate';
import { JoinDone } from '@/features/beta/JoinDone';

export const metadata: Metadata = { title: 'アカウント登録 | Biz Slide Coach' };

/** 登録（相談の入り口・料金ページの購入などから来る）。登録が終わったら元の画面へ戻る。?for=buy は購入の前の登録 */
export default async function JoinPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  return <BetaGate reason="join" buy={sp.for === 'buy'}><JoinDone /></BetaGate>;
}
