/**
 * 紹介動画（YouTube）。本番の動画ができたら URL をここで差し替える。
 * いまは仮の URL（動画はまだ無い）。仮のうちは「準備中」と出す。
 */
export const INTRO_VIDEO_URL = 'https://www.youtube.com/watch?v=XXXXXXXXXXX';
/**
 * サイト内に置いた紹介動画（15秒・英語の字幕つき・約0.5MB）。あれば YouTube より先に、これを使う（外部に通信しない）。
 * 外すときは null にする
 */
export const INTRO_VIDEO_FILE: string | null = '/landing/intro-en.mp4';
export const INTRO_VIDEO_POSTER = '/landing/intro-poster-en.webp';
export const INTRO_VIDEO_PLACEHOLDER = !INTRO_VIDEO_FILE && INTRO_VIDEO_URL.includes('XXXXXXXXXXX');

/** watch?v= / youtu.be / embed のどれからでも動画 ID を取り出す */
export function youtubeId(url: string): string | null {
  const m = /(?:v=|youtu\.be\/|embed\/|shorts\/)([A-Za-z0-9_-]{11})/.exec(url);
  return m ? m[1]! : null;
}
