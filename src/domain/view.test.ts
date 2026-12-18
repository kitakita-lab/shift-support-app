// 図の拡大表示の計算（domain/view.ts）。
// 守りたいこと: 見えている範囲が全体の枠からはみ出さない／拡大の中心（指・カーソルの下の点）が画面上で動かない／
//               全体表示に戻ったら null（拡大していないときは、それまでの図と同じ）／おかしな値でも落ちない
import { describe, expect, it } from 'vitest';
import { FIT_MAX_ZOOM, MAX_ZOOM, carryView, clampView, fitTo, normalize, padTo, panBy, pinch, viewBoxOf, zoomBy, zoomPercent } from './view';

const FULL = { x: 0, y: -128, w: 1440, h: 1500 };
const inside = (b: { x: number; y: number; w: number; h: number }) => {
  expect(b.x).toBeGreaterThanOrEqual(FULL.x - 1e-9);
  expect(b.y).toBeGreaterThanOrEqual(FULL.y - 1e-9);
  expect(b.x + b.w).toBeLessThanOrEqual(FULL.x + FULL.w + 1e-9);
  expect(b.y + b.h).toBeLessThanOrEqual(FULL.y + FULL.h + 1e-9);
};
/** 図面上の点が、画面のどこ（0〜1 の割合）に見えるか */
const screenOf = (view: Parameters<typeof viewBoxOf>[1], p: { x: number; y: number }) => {
  const b = viewBoxOf(FULL, view);
  return { x: (p.x - b.x) / b.w, y: (p.y - b.y) / b.h };
};

describe('見えている範囲', () => {
  it('全体表示（null）は、全体の枠そのもの', () => {
    expect(viewBoxOf(FULL, null)).toBe(FULL);
    expect(zoomPercent(null)).toBe(100);
  });
  it('拡大しても、縦横比は全体の枠と同じ（画面上の図の大きさが変わらない）', () => {
    for (const z of [1.5, 2, 3, 8]) {
      const b = viewBoxOf(FULL, { z, cx: 700, cy: 600 });
      expect(b.w / b.h).toBeCloseTo(FULL.w / FULL.h, 9);
      expect(b.w).toBeCloseTo(FULL.w / z, 9);
      inside(b);
    }
  });
  it('中心が端に寄りすぎていても、全体の枠からはみ出さない', () => {
    for (const [cx, cy] of [[-9999, -9999], [9999, 9999], [0, 9999], [1440, -128]]) inside(viewBoxOf(FULL, { z: 3, cx, cy }));
    expect(viewBoxOf(FULL, { z: 2, cx: -9999, cy: -9999 })).toMatchObject({ x: 0, y: -128 });
  });
  it('倍率は 1〜8 倍に収める。数でない値は、全体の中心・1 倍として扱う（落ちない）', () => {
    expect(clampView(FULL, { z: 99, cx: 700, cy: 600 }).z).toBe(MAX_ZOOM);
    expect(clampView(FULL, { z: 0.2, cx: 700, cy: 600 }).z).toBe(1);
    expect(clampView(FULL, { z: NaN, cx: NaN, cy: Infinity })).toEqual({ z: 1, cx: 720, cy: 622 });
    expect(normalize(FULL, { z: 1.01, cx: 700, cy: 600 })).toBeNull();
    expect(normalize(FULL, { z: 1.5, cx: 700, cy: 600 })).not.toBeNull();
  });
});

describe('拡大・縮小', () => {
  it('ボタンでの拡大は、見えている範囲の中心で行う。縮小して 1 倍に戻ると、全体表示（null）になる', () => {
    const a = zoomBy(FULL, null, 1.5)!;
    expect(a).toEqual({ z: 1.5, cx: 720, cy: 622 });
    const b = zoomBy(FULL, a, 1.5)!;
    expect(b.z).toBeCloseTo(2.25, 9);
    expect(zoomBy(FULL, zoomBy(FULL, b, 1 / 1.5), 1 / 1.5)).toBeNull();
    expect(zoomBy(FULL, null, 0.5)).toBeNull();
    expect(zoomPercent(a)).toBe(150);
  });
  it('点を指定した拡大では、その点が、画面の同じ場所に留まる（端で止まらない範囲）', () => {
    const start = { z: 2, cx: 700, cy: 600 };
    const at = { x: 820, y: 640 };
    const before = screenOf(start, at);
    const after = screenOf(zoomBy(FULL, start, 1.6, at), at);
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
  });
  it('拡大は 8 倍で止まる', () => {
    let v = zoomBy(FULL, null, 2);
    for (let i = 0; i < 10; i++) v = zoomBy(FULL, v, 2);
    expect(v!.z).toBe(MAX_ZOOM);
    inside(viewBoxOf(FULL, v));
  });
});

describe('表示の移動', () => {
  it('動かした分だけ、見えている範囲が動く', () => {
    const { view, moved } = panBy(FULL, { z: 3, cx: 700, cy: 600 }, 100, -50);
    expect([view.cx, view.cy]).toEqual([800, 550]);
    expect(moved).toEqual({ x: 100, y: -50 });
  });
  it('端で止まる。止まった分は moved に入らない（残りを、ページのスクロールに回せる）', () => {
    const { view, moved } = panBy(FULL, { z: 2, cx: 700, cy: 600 }, 0, 99999);
    inside(viewBoxOf(FULL, view));
    expect(moved.y).toBeCloseTo(FULL.y + FULL.h - FULL.h / 4 - 600, 9);
    expect(panBy(FULL, view, 0, 500).moved.y).toBe(0);
  });
});

describe('2 本の指での拡大・縮小', () => {
  const mid = { x: 0.5, y: 0.5 };
  it('指の間が 2 倍に開くと、2 倍になる。中点の下の点は、中点の下のまま', () => {
    const v = pinch(FULL, { view: null, dist: 100, mid: { x: 0.25, y: 0.4 } }, { dist: 200, mid: { x: 0.25, y: 0.4 } })!;
    expect(v.z).toBe(2);
    const anchor = { x: FULL.x + 0.25 * FULL.w, y: FULL.y + 0.4 * FULL.h };
    const s = screenOf(v, anchor);
    expect(s.x).toBeCloseTo(0.25, 9);
    expect(s.y).toBeCloseTo(0.4, 9);
  });
  it('指を閉じて 1 倍まで戻すと、全体表示（null）になる', () => {
    expect(pinch(FULL, { view: { z: 2, cx: 700, cy: 600 }, dist: 200, mid }, { dist: 100, mid })).toBeNull();
    expect(pinch(FULL, { view: { z: 2, cx: 700, cy: 600 }, dist: 200, mid }, { dist: 20, mid })).toBeNull();
  });
  it('2 本の指を、開かずに動かすと、表示が一緒に動く', () => {
    const start = { view: { z: 4, cx: 700, cy: 600 }, dist: 100, mid: { x: 0.5, y: 0.5 } };
    const v = pinch(FULL, start, { dist: 100, mid: { x: 0.6, y: 0.5 } })!;
    expect(v.z).toBe(4);
    expect(v.cx).toBeCloseTo(700 - 0.1 * (FULL.w / 4), 9);        // 指を右へ動かす＝見えている範囲は左へ
    expect(v.cy).toBeCloseTo(600, 9);
  });
  it('距離が 0 などの、おかしな値でも落ちない', () => {
    expect(() => pinch(FULL, { view: null, dist: 0, mid }, { dist: 50, mid })).not.toThrow();
    expect(pinch(FULL, { view: null, dist: 0, mid }, { dist: 50, mid })).toBeNull();
    inside(viewBoxOf(FULL, pinch(FULL, { view: null, dist: 1, mid }, { dist: 1e9, mid: { x: 9, y: -9 } })));
  });
});

describe('範囲に合わせて拡大', () => {
  it('選んだ範囲が、余白つきで収まる倍率にする', () => {
    const target = { x: 400, y: 300, w: 360, h: 300 };
    const v = fitTo(FULL, target)!;
    const b = viewBoxOf(FULL, v);
    expect(b.x).toBeLessThanOrEqual(target.x);
    expect(b.y).toBeLessThanOrEqual(target.y);
    expect(b.x + b.w).toBeGreaterThanOrEqual(target.x + target.w);
    expect(b.y + b.h).toBeGreaterThanOrEqual(target.y + target.h);
    expect(v.z).toBeGreaterThan(2);
  });
  it('全体より大きい範囲は、全体表示のまま。とても小さい範囲でも、寄りすぎない（4 倍まで。まわりが見える）', () => {
    expect(fitTo(FULL, { x: -500, y: -500, w: 5000, h: 5000 })).toBeNull();
    expect(fitTo(FULL, { x: 700, y: 600, w: 1, h: 1 })!.z).toBe(FIT_MAX_ZOOM);
    expect(FIT_MAX_ZOOM).toBe(4);
    expect(FIT_MAX_ZOOM).toBeLessThan(MAX_ZOOM);
  });
});

// ── 全画面編集（Version 7.5） ──
describe('全画面編集: 図の欄の形に合わせた「全体の枠」', () => {
  const inner = { x: -10, y: -10, w: 1020, h: 620 };
  it('縦長の欄（スマホの縦向き）では、上下に余白を足す。図は、中央のまま', () => {
    const b = padTo(inner, 0.5);
    expect(b.w).toBe(1020);
    expect(b.h).toBeCloseTo(2040, 6);
    expect(b.x).toBe(-10);
    expect(b.y + b.h / 2).toBeCloseTo(inner.y + inner.h / 2, 6);
  });
  it('横長の欄（スマホの横向き）では、左右に余白を足す', () => {
    const b = padTo(inner, 2.5);
    expect(b.h).toBe(620);
    expect(b.w).toBeCloseTo(1550, 6);
    expect(b.x + b.w / 2).toBeCloseTo(inner.x + inner.w / 2, 6);
  });
  it('同じ縦横比なら、そのまま。縦横比が読めないときも、そのまま', () => {
    expect(padTo(inner, 1020 / 620)).toEqual(inner);
    expect(padTo(inner, 0)).toBe(inner);
    expect(padTo(inner, Number.NaN)).toBe(inner);
    expect(padTo({ x: 0, y: 0, w: 0, h: 10 }, 2)).toEqual({ x: 0, y: 0, w: 0, h: 10 });
  });
});

describe('全画面編集: 切り替え・画面の回転で、表示を引き継ぐ', () => {
  const figure = { x: 0, y: -100, w: 1000, h: 800 };
  const tall = padTo({ x: -20, y: -20, w: 1040, h: 640 }, 390 / 700);
  const wide = padTo({ x: -20, y: -20, w: 1040, h: 640 }, 740 / 340);
  it('全体表示は、全体表示のまま', () => {
    expect(carryView({ full: figure, view: null, px: 370 }, { full: tall, px: 390 })).toBeNull();
  });
  it('拡大しているときは、見ている場所（中心）と、画面上の縮尺を保つ', () => {
    const from = { full: figure, view: { z: 4, cx: 300, cy: 200 }, px: 370 };
    const v = carryView(from, { full: tall, px: 390 });
    expect(v).not.toBeNull();
    expect(v!.cx).toBeCloseTo(300, 6);
    expect(v!.cy).toBeCloseTo(200, 6);
    // 1cm あたりの px が、前後で同じ
    expect(390 / (tall.w / v!.z)).toBeCloseTo(370 / (figure.w / 4), 6);
  });
  it('画面を回して、戻すと、元の表示に戻る', () => {
    const start = { z: 3, cx: 400, cy: 300 };
    const a = carryView({ full: tall, view: start, px: 390 }, { full: wide, px: 740 });
    const b = carryView({ full: wide, view: a, px: 740 }, { full: tall, px: 390 });
    expect(b!.z).toBeCloseTo(3, 6);
    expect(b!.cx).toBeCloseTo(400, 6);
    expect(b!.cy).toBeCloseTo(300, 6);
  });
  it('新しい枠では、全体表示より引いた形になるときは、全体表示にする。寄りすぎるときは、上限まで', () => {
    // 広い図の欄に移ると、同じ縮尺では、図の全体より広く見える → 全体表示
    expect(carryView({ full: figure, view: { z: 1.1, cx: 500, cy: 300 }, px: 300 }, { full: figure, px: 900 })).toBeNull();
    const v = carryView({ full: figure, view: { z: MAX_ZOOM, cx: 500, cy: 300 }, px: 900 }, { full: figure, px: 300 });
    expect(v!.z).toBe(MAX_ZOOM);
  });
  it('幅が読めないときは、全体表示に戻す（おかしな倍率にしない）', () => {
    expect(carryView({ full: figure, view: { z: 2, cx: 500, cy: 300 }, px: 0 }, { full: tall, px: 390 })).toBeNull();
    expect(carryView({ full: figure, view: { z: 2, cx: 500, cy: 300 }, px: 370 }, { full: tall, px: 0 })).toBeNull();
  });
});
