import type { Metadata } from 'next';
import { Analytics } from '@vercel/analytics/next';
import './globals.css';
import { AppShell } from '@/features/shell/AppShell';
import { SITE_URL } from '@/lib/site';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: 'Biz Slide Coach',
  description: '言いたいことからチャートを設計し、編集できる PPT で出力するスライド作成コーチ',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // ブラウザ拡張が <html> に属性を足すことによる警告を抑える（<html> 要素のみに効く）
    <html lang="ja" suppressHydrationWarning>
      <body>
        <AppShell>{children}</AppShell>
        {/* ページ閲覧数の計測（Cookie を使わない。相談文・データは送らない） */}
        <Analytics />
      </body>
    </html>
  );
}
