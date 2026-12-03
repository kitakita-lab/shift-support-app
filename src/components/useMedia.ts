// 画面の幅などの条件（メディアクエリ）に合っているかを返す。合う・合わないが変わったら描き直す。
import { useEffect, useState } from 'react';

/** スマホ幅（案件一覧をカード表示にする、など） */
export const PHONE = '(max-width: 700px)';

export function useMediaQuery(query: string): boolean {
  const read = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
  const [on, setOn] = useState(read);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return undefined;
    const m = window.matchMedia(query);
    const update = () => setOn(m.matches);
    update();
    // 古い Safari（iOS 13 以前）の MediaQueryList には addEventListener が無い（addListener だけ）。無いものを呼ぶと画面ごと落ちるので、分けて呼ぶ
    if (typeof m.addEventListener === 'function') {
      m.addEventListener('change', update);
      return () => m.removeEventListener('change', update);
    }
    m.addListener(update);
    return () => m.removeListener(update);
  }, [query]);
  return on;
}

/**
 * 画面の上に固定される見出しと帯（.app__head・.spacebar）の、固定されたときの下端（画面の上からの px）。ここより下が、見える範囲。
 * 画面を送って、ある要素を「上端」に合わせるときの基準にする。いまの帯の位置ではなく、固定されたときの位置を使う
 * （送る前は、帯が、まだ固定の位置まで上がっていないことがある。見出しが 2 行に折り返している、など）
 */
export function stickyBottom(): number {
  const bar = document.querySelector<HTMLElement>('.spacebar');
  if (!bar) return 44;
  const top = parseFloat(getComputedStyle(bar).top);
  return (Number.isFinite(top) ? top : 44) + bar.offsetHeight;
}
