// 会場図（背景の画像）の取り込みの、純関数部分。実際のブラウザでの取り込み（縮小・JPEG への変換）は e2e/v4.mjs で確認する。
import { describe, expect, it } from 'vitest';
import { MAP_HARD_MAX, MAP_MAX_CHARS } from '../domain/figure';
import { PROMO_IMG_MAX_CHARS } from '../domain/promo';
import { MAP_STEPS, THUMB_STEPS, fitSide, isPdfFile } from './image';

describe('画像を、保存できる大きさに縮める', () => {
  it('長辺を、決めた画素数に収める（縦横比は、そのまま）。小さい画像は、拡大しない', () => {
    expect(fitSide(4032, 3024, 1600)).toEqual({ w: 1600, h: 1200 });
    expect(fitSide(3024, 4032, 1600)).toEqual({ w: 1200, h: 1600 });
    expect(fitSide(800, 600, 1600)).toEqual({ w: 800, h: 600 });
    expect(fitSide(1600, 1600, 1600)).toEqual({ w: 1600, h: 1600 });
  });
  it('極端に細長い画像でも、1 画素より小さくしない', () => {
    expect(fitSide(10000, 2, 640)).toEqual({ w: 640, h: 1 });
    expect(fitSide(1, 30000, 640)).toEqual({ w: 1, h: 640 });
  });
  it('縮める手順は、上から順に、細かさ・画質を下げていく（同じ長辺の間は、画質だけを下げる）', () => {
    for (let i = 1; i < MAP_STEPS.length; i++) {
      const a = MAP_STEPS[i - 1], b = MAP_STEPS[i];
      expect(b.side <= a.side && (b.side < a.side || b.quality < a.quality), `${i} 番目`).toBe(true);
      expect(b.quality).toBeGreaterThan(0.3);
    }
    expect(MAP_STEPS[0].side).toBe(1600);
  });
  it('保存する大きさの目安は、共有データの 1 件の上限（1MB）より、十分に小さい（読むときの上限は、それより大きく、1MB より小さい）', () => {
    expect(MAP_MAX_CHARS).toBeLessThanOrEqual(400_000);
    expect(MAP_HARD_MAX).toBeGreaterThan(MAP_MAX_CHARS);
    expect(MAP_HARD_MAX).toBeLessThan(1_000_000);
  });
});

describe('販促物のプレビュー画像（Version 7.1）を縮める手順', () => {
  it('上から順に、細かさ・画質を下げていく。初めは、長辺 400px（見分けるための、小さい画像。原本の代わりには、しない）', () => {
    for (let i = 1; i < THUMB_STEPS.length; i++) {
      const a = THUMB_STEPS[i - 1], b = THUMB_STEPS[i];
      expect(b.side <= a.side && (b.side < a.side || b.quality < a.quality), `${i} 番目`).toBe(true);
    }
    expect(THUMB_STEPS[0].side).toBe(400);
    expect(THUMB_STEPS[THUMB_STEPS.length - 1].side).toBeLessThanOrEqual(160);
    expect(THUMB_STEPS.every((st) => st.quality > 0.2 && st.quality <= 0.7)).toBe(true);
  });
  it('いちばん小さい手順（長辺 120px）なら、1 画素あたり 1 バイトを使ったとしても、1 枚の上限に収まる', () => {
    const last = THUMB_STEPS[THUMB_STEPS.length - 1];
    // JPEG は、粗い画質なら、ふつう、1 画素あたり 1 バイトを大きく下回る（base64 で、文字数は 4/3 倍）
    expect(Math.ceil((last.side * last.side * 4) / 3)).toBeLessThan(PROMO_IMG_MAX_CHARS);
  });
});

describe('PDF は、取り込まない（画像にする仕組みを、持っていない。スクリーンショットを取り込んでもらう）', () => {
  it('種類か、拡張子で、PDF と見分ける', () => {
    expect(isPdfFile({ type: 'application/pdf', name: 'floor' })).toBe(true);
    expect(isPdfFile({ type: '', name: 'フロアマップ.PDF' })).toBe(true);
    expect(isPdfFile({ type: 'application/octet-stream', name: 'map.pdf' })).toBe(true);
    expect(isPdfFile({ type: 'image/png', name: 'map.png' })).toBe(false);
    expect(isPdfFile({ type: 'image/jpeg', name: 'pdf.jpg' })).toBe(false);
    expect(isPdfFile({ type: '', name: 'IMG_0001.HEIC' })).toBe(false);
  });
});
