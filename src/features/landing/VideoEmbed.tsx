'use client';

import { useState } from 'react';
import { useT } from '@/i18n/ui';
import { INTRO_VIDEO_FILE, INTRO_VIDEO_PLACEHOLDER, INTRO_VIDEO_POSTER, INTRO_VIDEO_URL, youtubeId } from './config';
import css from './landing.module.css';

/**
 * 紹介動画。サイト内の動画（INTRO_VIDEO_FILE）があればそれを、無ければ YouTube を使う。押すまでは画像だけを出し、押したら読み込む（ページを軽く保ち、押す前は YouTube に通信しない）。
 * 動画の URL は config.ts。仮の URL のうちは「準備中」と出す。
 */
export function VideoEmbed({ poster }: { poster: string }) {
  const t = useT();
  const [play, setPlay] = useState(false);
  const id = youtubeId(INTRO_VIDEO_URL);
  return (
    <div className={css.videoBox}>
      {play && INTRO_VIDEO_FILE ? (
        // eslint-disable-next-line jsx-a11y/media-has-caption -- 字幕は映像に入っている（英語）
        <video src={INTRO_VIDEO_FILE} poster={INTRO_VIDEO_POSTER} controls autoPlay playsInline preload="metadata" aria-label={t('landing.video.title')} />
      ) : play && id ? (
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`}
          title={t('landing.video.title')}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
        />
      ) : (
        <button type="button" className={css.videoPoster} onClick={() => setPlay(true)} aria-label={t('landing.video.play')}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={INTRO_VIDEO_FILE ? INTRO_VIDEO_POSTER : poster} alt="" loading="lazy" decoding="async" />
          <span className={css.videoPlay} aria-hidden="true">▶</span>
          {INTRO_VIDEO_PLACEHOLDER && <span className={css.videoSoon}>{t('landing.video.soon')}</span>}
        </button>
      )}
    </div>
  );
}
