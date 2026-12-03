// Version 6.5 で足した、レイアウトの決まり（斜めの配置・会場図〔背景に敷く画像〕）。
// 守りたいこと:
//   - 傾きの無いもの・会場図の無いレイアウトの形は、これまでと同じ（項目を足さない。図の指紋が変わらない＝出力済みの版が「変わった」にならない）
//   - 傾けても、個数・席数・備品費は変わらない（図の見え方だけ）
//   - 傾けたものは、傾けた形で、図面の中に収める・重なりを見る・押した所を判定する
//   - 会場図は、画像（会場ごと）と、置き方（レイアウトごと）に分けて持つ。出力に入れるものと、画面にだけ出すものを区別する
//   - 縮尺を合わせていない会場図は、合わせた印を持たない（大きさを変えたら、印は外れる）
//   - 何も変わらない操作では、同じレイアウトを返す（「元に戻す」の履歴と、版を、進めない）
import { describe, expect, it } from 'vitest';
import { Layout, LayoutBg, PlacedItem, VenueMap } from '../types';
import { countParts, countSeats, partLines } from './calc';
import {
  FigureContext, MAP_HARD_MAX, changedSections, figureBg, figureModel, fingerprint, hydrateMap, isMapSrc, makeMap, withMap,
} from './figure';
import {
  BG_DEFAULT_OPACITY, BG_MIN_OPACITY, addComposite, addEnv, addPart, applyTemplate, bbox, boundsOf, calibrateBg, dragSizeBg, dragSizeEnv, drawAngle,
  duplicateEnv, duplicateItems, emptyLayout, findOverlaps, fitBg, hydrateBg, hydrateLayout, itemBounds, itemSize, markIssued, matchBg, moveBg, moveEnv, moveItems, normAngle, rotateItem, rotateItems,
  onlyScreenBgChanged, pointInBox, resizeEnv, sameBg, scaleBg, setEnvAngle, setItemsAngle, sizeEnv, templateOf, turnBg, turnEnv, turnItems, updateBg, updateEnv, withAngle,
} from './layout';
import { defaultComposites, defaultPartTypes, layoutFromTemplate, sampleData } from './seed';

const parts = defaultPartTypes();
const part = (id: string) => parts.find((p) => p.id === id)!;
const T = part('pt-table');                                   // 150×60
const L = defaultComposites()[0];                             // L 字（テーブル 3 台）
const rad = (deg: number) => (deg * Math.PI) / 180;
const near = (a: number, b: number, tol = 0.11) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol);
/** 中心を軸に傾けた枠の、左上の角の、図の上での位置（実装とは別に、定義どおりに計算する） */
const cornerOf = (b: { x: number; y: number; w: number; h: number }, deg = 0) => {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2, c = Math.cos(rad(deg)), s = Math.sin(rad(deg));
  return { x: cx + (-b.w / 2) * c - (-b.h / 2) * s, y: cy + (-b.w / 2) * s + (-b.h / 2) * c };
};
const centerOf = (i: PlacedItem) => { const s = itemSize(i, parts.find((p) => p.id === i.partTypeId)); return { x: i.x + s.w / 2, y: i.y + s.h / 2 }; };
const one = (x = 600, y = 500): { l: Layout; id: string } => { const l = addPart(emptyLayout(2000, 2000), T); return { l: { ...l, items: [{ ...l.items[0], x, y }] }, id: l.items[0].id }; };
const group = (): { l: Layout; ids: string[] } => {
  let l = addComposite(emptyLayout(2000, 2000), L, parts);
  l = { ...l, items: l.items.map((i) => ({ ...i, x: i.x + 800, y: i.y + 800 })) };
  return { l, ids: l.items.map((i) => i.id) };
};

describe('傾きの値', () => {
  it('0 以上 180 未満（0.1° 単位）にそろえる。数として読めないものは 0', () => {
    expect([0, 45, 180, 190, -45, 360, 44.96, 179.96].map((a) => normAngle(a))).toEqual([0, 45, 0, 10, 135, 0, 45, 0]);
    expect([undefined, null, 'x', NaN, Infinity].map((a) => normAngle(a))).toEqual([0, 0, 0, 0, 0]);
  });
  it('会場図は、1 回転（360）の範囲', () => {
    expect([270, -90, 360, 450, 359.97].map((a) => normAngle(a, 360))).toEqual([270, 270, 0, 90, 0]);
  });
  it('描くときの角度は、−90 より大きく 90 以下（文字が、逆さまにならない）', () => {
    expect([0, 45, 90, 135, 100, 179.9].map((a) => drawAngle(a))).toEqual([0, 45, 90, -45, -80, -0.1]);
    expect(drawAngle(undefined)).toBe(0);
  });
  it('0 のときは、項目そのものを持たない（傾きの無いものの形を、これまでと同じに保つ）', () => {
    const plain: { a: number; angle?: number } = { a: 1 };
    expect(withAngle(plain, 30)).toEqual({ a: 1, angle: 30 });
    expect(withAngle({ a: 1, angle: 30 }, 180)).toEqual({ a: 1 });
    expect('angle' in withAngle({ a: 1, angle: 30 }, 0)).toBe(false);
    const src = { a: 1, angle: 30 };
    withAngle(src, 0);
    expect(src).toEqual({ a: 1, angle: 30 });               // 元のものは、書き換えない
  });
});

describe('傾けた枠（囲む枠・押した所の判定）', () => {
  it('傾きが無ければ、枠そのまま。90° なら、縦横が入れ替わる（中心は、同じ）', () => {
    expect(boundsOf({ x: 10, y: 20, w: 100, h: 40 })).toEqual({ x: 10, y: 20, w: 100, h: 40 });
    expect(boundsOf({ x: 0, y: 0, w: 100, h: 40 }, 90)).toEqual({ x: 30, y: -30, w: 40, h: 100 });
  });
  it('45° の正方形は、対角線の長さの枠になる', () => {
    const b = boundsOf({ x: 0, y: 0, w: 100, h: 100 }, 45);
    near(b.w, 100 * Math.SQRT2, 0.01);
    near(b.h, 100 * Math.SQRT2, 0.01);
    near(b.x + b.w / 2, 50, 0.01);
    near(b.y + b.h / 2, 50, 0.01);
  });
  it('押した所は、傾けた形で判定する（横長の枠を 90° 傾けると、縦長の範囲になる）', () => {
    const box = { x: 0, y: 0, w: 100, h: 20 };                // 中心 (50, 10)
    expect(pointInBox({ x: 5, y: 10 }, box)).toBe(true);
    expect(pointInBox({ x: 50, y: -30 }, box)).toBe(false);
    expect(pointInBox({ x: 5, y: 10 }, box, 90)).toBe(false);
    expect(pointInBox({ x: 50, y: -30 }, box, 90)).toBe(true);
    expect(pointInBox({ x: 50, y: 55 }, box, 90)).toBe(true);
    expect(pointInBox({ x: 50, y: 65 }, box, 90)).toBe(false);
  });
});

describe('パーツを傾ける（turnItems・setItemsAngle）', () => {
  it('1 個: 中心を軸に回る（枠の位置は、変えない）。45° ずつ、4 回で元に戻る（傾きの項目も、無くなる）', () => {
    const { l, id } = one();
    const a = turnItems(l, [id], 45, parts);
    expect(a.items[0]).toEqual({ ...l.items[0], angle: 45 });
    const b = turnItems(a, [id], 45, parts);
    expect(b.items[0].angle).toBe(90);
    const d = turnItems(turnItems(b, [id], 45, parts), [id], 45, parts);
    expect(d.items).toEqual(l.items);
    expect('angle' in d.items[0]).toBe(false);
  });
  it('回さないとき（0°・360°・数でない）・相手が無いときは、同じレイアウトを返す', () => {
    const { l, id } = one();
    expect(turnItems(l, [id], 0, parts)).toBe(l);
    expect(turnItems(l, [id], 360, parts)).toBe(l);
    expect(turnItems(l, [id], NaN, parts)).toBe(l);
    expect(turnItems(l, ['no-such'], 45, parts)).toBe(l);
  });
  it('グループ: 並びを保ったまま、全体が回る（中心の平均は動かない・台どうしの距離は変わらない・全員が同じ傾き）', () => {
    const { l, ids } = group();
    const r = turnItems(l, ids, 45, parts);
    const mean = (x: Layout) => { const cs = x.items.map(centerOf); return { x: cs.reduce((n, p) => n + p.x, 0) / cs.length, y: cs.reduce((n, p) => n + p.y, 0) / cs.length }; };
    near(mean(r).x, mean(l).x);
    near(mean(r).y, mean(l).y);
    const dist = (x: Layout, i: number, j: number) => { const a = centerOf(x.items[i]), b = centerOf(x.items[j]); return Math.hypot(a.x - b.x, a.y - b.y); };
    for (const [i, j] of [[0, 1], [0, 2], [1, 2]]) near(dist(r, i, j), dist(l, i, j), 0.2);
    expect(r.items.map((i) => i.angle)).toEqual([45, 45, 45]);
    expect(r.items.map((i) => [i.id, i.partTypeId, i.rot, i.groupId])).toEqual(l.items.map((i) => [i.id, i.partTypeId, i.rot, i.groupId]));
    expect(r.groups).toBe(l.groups);
    // 時計回り: 中心より右にあった台は、下へ動く（画面は y が下向き）
    const m = mean(l), right = l.items.findIndex((i) => centerOf(i).x > m.x + 1);
    expect(centerOf(r.items[right]).y).toBeGreaterThan(centerOf(l.items[right]).y);
  });
  it('グループを、45° ずつ 4 回（半回転）まわすと、形は、元の配置を逆さにしたもの＝同じ見え方に戻る（位置のずれは、わずか）', () => {
    const { l, ids } = group();
    let r = l;
    for (let i = 0; i < 4; i++) r = turnItems(r, ids, 45, parts);
    expect(r.items.every((i) => !('angle' in i))).toBe(true);
    // 半回転なので、各台の中心は、全体の中心をはさんで、反対側に来る
    const cs = l.items.map(centerOf), m = { x: cs.reduce((n, p) => n + p.x, 0) / 3, y: cs.reduce((n, p) => n + p.y, 0) / 3 };
    r.items.forEach((i, k) => { near(centerOf(i).x, 2 * m.x - cs[k].x, 0.5); near(centerOf(i).y, 2 * m.y - cs[k].y, 0.5); });
  });
  it('回したあとで図面の外に出るときは、中に寄せる（傾けた形を囲む枠が、図面の中に収まる）', () => {
    const { l, id } = one(0, 0);                              // 左上の角に、ぴったり
    const r = turnItems(l, [id], 45, parts);
    const b = itemBounds(r.items[0], T);
    expect(b.x).toBeGreaterThanOrEqual(-0.02);
    expect(b.y).toBeGreaterThanOrEqual(-0.02);
    expect(b.x + b.w).toBeLessThanOrEqual(l.width + 0.02);
    expect(b.y + b.h).toBeLessThanOrEqual(l.height + 0.02);
    expect(r.items[0].angle).toBe(45);
  });
  it('数値で決める: その傾きになる（200 と打てば 20）。変わらなければ、同じレイアウト。グループは、選んだ 1 台がその傾きになるように、全体が回る', () => {
    const { l, id } = one();
    expect(setItemsAngle(l, [id], id, 30, parts).items[0].angle).toBe(30);
    expect(setItemsAngle(l, [id], id, 200, parts).items[0].angle).toBe(20);
    const a = setItemsAngle(l, [id], id, 30, parts);
    expect(setItemsAngle(a, [id], id, 30, parts)).toBe(a);
    expect(setItemsAngle(a, [id], id, 0, parts).items).toEqual(l.items);
    expect(setItemsAngle(l, [id], 'no-such', 30, parts)).toBe(l);
    expect(setItemsAngle(l, [id], id, NaN, parts)).toBe(l);
    const g = group();
    const r = setItemsAngle(turnItems(g.l, g.ids, 10, parts), g.ids, g.ids[0], 40, parts);
    expect(r.items.map((i) => i.angle)).toEqual([40, 40, 40]);
  });
  it('傾けても、個数・席数・備品の行（個数・金額）は変わらない', () => {
    const data = sampleData();
    const l = data.projects[1].layout, ids = l.items.map((i) => i.id);
    let r = l;
    for (const id of ids.slice(0, 12)) r = turnItems(r, [id], 30, data.partTypes);
    expect(r.items.some((i) => i.angle === 30)).toBe(true);
    expect([...countParts(r)]).toEqual([...countParts(l)]);
    expect(countSeats(r, data.partTypes)).toEqual(countSeats(l, data.partTypes));
    expect(partLines(r, data.partTypes, 5)).toEqual(partLines(l, data.partTypes, 5));
  });
  it('複製・移動は、傾きを保つ。移動は、傾けた形で、図面の中に収める', () => {
    const { l, id } = one(600, 500);
    const a = turnItems(l, [id], 45, parts);
    const d = duplicateItems(a, [id], parts);
    expect(d.layout.items[1].angle).toBe(45);
    const m = moveItems(a, [id], -5000, -5000, parts);
    expect(m.items[0].angle).toBe(45);
    const b = itemBounds(m.items[0], T);
    near(b.x, 0, 0.02);
    near(b.y, 0, 0.02);
    // 囲む枠（bbox）も、傾けた形で数える
    const bb = bbox(a.items, parts), s = (150 + 60) * Math.SQRT1_2;
    near(bb.w, s, 0.02);
    near(bb.h, s, 0.02);
  });
});

describe('傾けたパーツを、90° 回す（これまでの「回転」。縦横の入れ替え）', () => {
  it('1 個: 縦横（rot）が入れ替わり、傾きは、そのまま（図の上では、90° 分、回る）。中心は、動かない', () => {
    const { l, id } = one(600, 500);
    const a = turnItems(l, [id], 30, parts);
    const r = rotateItem(a, id, parts);
    expect(r.items[0]).toMatchObject({ rot: 90, angle: 30 });
    expect(centerOf(r.items[0])).toEqual(centerOf(a.items[0]));
    expect(rotateItem(r, id, parts).items).toEqual(a.items);
  });
  it('図面の端では、傾けた形を囲む枠で、中に収める（傾ける前の枠だけを見ると、形が、外に残る）', () => {
    // 150×60 を 90° 傾けて、左上の角に置く: 枠は (−45, 45)。形は、図面の中（x 0〜60・y 0〜150）
    const base = one(-45, 45);
    const a: Layout = { ...base.l, items: [{ ...base.l.items[0], angle: 90 }] };
    expect(itemBounds(a.items[0], T)).toEqual({ x: 0, y: 0, w: 60, h: 150 });
    // 90° 回す → 形は、横 150×縦 60。中心 (30, 75) のままだと、左に 45cm はみ出すので、中に寄せる
    const r = rotateItem(a, base.id, parts);
    expect(itemBounds(r.items[0], T)).toEqual({ x: 0, y: 45, w: 150, h: 60 });
    // もう一度回す → 形は、縦 60×横 150 に戻る。中にあるので、動かさない（枠の位置は、中心から決まる）
    expect(itemBounds(rotateItem(r, base.id, parts).items[0], T)).toEqual({ x: 45, y: 0, w: 60, h: 150 });
  });
  it('グループ: 傾けたパーツを含んでいても、まとめて回せる（傾きは、そのまま）。図面の角では、まとめて中に寄せ、どの台も、外に残らない', () => {
    const g = group();
    let l = turnItems(g.l, g.ids, 30, parts);                 // 斜めの L 字
    l = moveItems(l, g.ids, -9000, -9000, parts);             // 左上の角へ
    const r = rotateItems(l, g.ids, parts);
    expect(r).not.toBe(l);
    expect(r.items.map((i) => [i.angle, i.rot])).toEqual(l.items.map((i) => [i.angle, i.rot === 0 ? 90 : 0]));
    for (const x of [l, r, turnItems(l, g.ids, 45, parts)]) for (const i of x.items) {
      const b = itemBounds(i, T);
      expect(Math.min(b.x, b.y)).toBeGreaterThanOrEqual(-0.02);
      expect(Math.max(b.x + b.w - x.width, b.y + b.h - x.height)).toBeLessThanOrEqual(0.02);
    }
  });
});

describe('傾けたパーツの重なり（findOverlaps）', () => {
  const two = (bx: number, by: number, angle?: number): Layout => {
    let l = addPart(addPart(emptyLayout(2000, 2000), T), T);
    l = { ...l, items: [{ ...l.items[0], x: 500, y: 500 }, { ...l.items[1], x: bx, y: by, ...(angle ? { angle } : {}) }] };
    return l;
  };
  it('斜めに置いて、角が、となりの台に食い込めば、重なり（傾ける前の枠どうしは、離れていても）', () => {
    // 下に、10cm あけて並べた台（重ならない）を、45° 傾けると、上の角が、上の台に入る（中心 (575, 600)。角の 1 つが (543.2, 525.8)＝上の台の中）
    expect(findOverlaps(two(500, 570), parts)).toEqual([]);
    expect(findOverlaps(two(500, 570, 45), parts)).toHaveLength(1);
  });
  it('囲む枠どうしが重なっていても、傾けた形が離れていれば、重なりではない（斜めに並べただけで、警告を出さない）', () => {
    // 45° の台（左上から右下へ、斜め）の、囲む枠は 148.5cm 四方。その枠の、右上の隅には、台が無い。そこに、もう 1 台の左下の角が入っている（台どうしは、30cm あまり離れている）
    const l = two(375, 570, 45);
    const a = itemBounds(l.items[0], T), b = itemBounds(l.items[1], T);
    expect(Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)).toBeGreaterThan(5);
    expect(Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)).toBeGreaterThan(5);
    expect(findOverlaps(l, parts)).toEqual([]);
  });
  it('傾きの無い台どうしは、これまでどおり（接しているだけ・5cm 以下は、重なりではない）', () => {
    expect(findOverlaps(two(650, 500), parts)).toEqual([]);
    expect(findOverlaps(two(645, 500), parts)).toEqual([]);
    expect(findOverlaps(two(640, 500), parts)).toHaveLength(1);
  });
});

describe('周辺環境を傾ける（setEnvAngle・turnEnv）', () => {
  const base = (() => { const l = addEnv(emptyLayout(2000, 2000), 'passage'); const e = l.env[0]; return { l: updateEnv(l, e.id, { x: 600, y: 700, w: 400, h: 100 }), id: e.id }; })();
  const env = (l: Layout) => l.env.find((e) => e.id === base.id)!;
  it('枠の位置・大きさは変えずに、傾きだけを持つ。180 で、傾きの項目が無くなる。変わらなければ、同じレイアウト', () => {
    const a = setEnvAngle(base.l, base.id, 30);
    expect(env(a)).toEqual({ ...env(base.l), angle: 30 });
    expect(setEnvAngle(a, base.id, 30)).toBe(a);
    expect(env(setEnvAngle(a, base.id, 180))).toEqual(env(base.l));
    expect(setEnvAngle(base.l, 'no-such', 30)).toBe(base.l);
    expect(setEnvAngle(base.l, base.id, NaN)).toBe(base.l);
    expect(env(turnEnv(turnEnv(base.l, base.id, 45), base.id, 45)).angle).toBe(90);
    expect(turnEnv(base.l, base.id, 180)).toBe(base.l);
  });
  it('複製は、傾きを保つ', () => {
    const a = setEnvAngle(base.l, base.id, 30);
    const d = duplicateEnv(a, base.id);
    expect(d.layout.env.find((e) => e.id === d.id)!.angle).toBe(30);
  });
  it('傾けたものの大きさを変えても、図の上で、左上の角は動かない（ボタン・数値・つまみ）', () => {
    const a = setEnvAngle(base.l, base.id, 30), c0 = cornerOf(env(a), 30);
    for (const r of [resizeEnv(a, base.id, 50, 0), resizeEnv(a, base.id, 0, -20), sizeEnv(a, base.id, { w: 620, h: 80 }), dragSizeEnv(a, base.id, 40, 25, 5)]) {
      expect(r).not.toBe(a);
      const c = cornerOf(env(r), 30);
      near(c.x, c0.x);
      near(c.y, c0.y);
      expect(env(r).angle).toBe(30);
    }
  });
  it('つまみ: 指の動きを、その傾きに合わせて読む（90° 傾けたものは、下へなぞると、幅が伸びる）', () => {
    const a = setEnvAngle(base.l, base.id, 90);
    const r = dragSizeEnv(a, base.id, 0, 50, 5);
    expect([env(r).w, env(r).h]).toEqual([450, 100]);
    const s = dragSizeEnv(a, base.id, -30, 0, 5);          // 左へなぞると、奥行が伸びる
    expect([env(s).w, env(s).h]).toEqual([400, 130]);
    expect(dragSizeEnv(a, base.id, 0, 0, 5)).toBe(a);
  });
  it('90° を超える傾き（図には、180° 引いた向きで描く）でも、つまみは、指に付いてくる。動かないのは、図の上での左上の角', () => {
    const a = setEnvAngle(base.l, base.id, 135), d = drawAngle(135);       // 図には −45° で描く。つまみ（右下の角）は、右上にある
    expect(d).toBe(-45);
    /** 図の上での、右下の角（つまみのある角）: 中心 ＋ 回した（w/2, h/2） */
    const gripOf = (b: { x: number; y: number; w: number; h: number }) => {
      const c = Math.cos(rad(d)), s = Math.sin(rad(d));
      return { x: b.x + b.w / 2 + (b.w / 2) * c - (b.h / 2) * s, y: b.y + b.h / 2 + (b.w / 2) * s + (b.h / 2) * c };
    };
    const c0 = cornerOf(env(a), d), g0 = gripOf(env(a)), k = 40 * Math.SQRT1_2;
    expect(g0.x).toBeGreaterThan(c0.x);
    expect(g0.y).toBeLessThan(c0.y);
    // つまみを、要素の長さの向き（右上）へ、40cm なぞる: 幅が 40 伸び、つまみの角は、指と同じだけ動く
    const r = dragSizeEnv(a, base.id, k, -k, 5);
    expect([env(r).w, env(r).h]).toEqual([440, 100]);
    near(cornerOf(env(r), d).x, c0.x);
    near(cornerOf(env(r), d).y, c0.y);
    near(gripOf(env(r)).x, g0.x + k);
    near(gripOf(env(r)).y, g0.y - k);
    // 逆（左下）へなぞると、縮む。奥行の向き（右下）へなぞると、奥行が伸びる
    expect([env(dragSizeEnv(a, base.id, -k, k, 5)).w, env(dragSizeEnv(a, base.id, -k, k, 5)).h]).toEqual([360, 100]);
    expect([env(dragSizeEnv(a, base.id, k, k, 5)).w, env(dragSizeEnv(a, base.id, k, k, 5)).h]).toEqual([400, 140]);
    // ボタン・数値でも、図の上での左上の角は動かない
    for (const z of [resizeEnv(a, base.id, 50, 0), resizeEnv(a, base.id, 0, -20), sizeEnv(a, base.id, { w: 620, h: 80 })]) {
      expect(z).not.toBe(a);
      near(cornerOf(env(z), d).x, c0.x);
      near(cornerOf(env(z), d).y, c0.y);
      expect(env(z).angle).toBe(135);
    }
  });
  it('傾きの無いものの大きさ変更は、これまでどおり（左上の位置は、そのまま）', () => {
    const r = resizeEnv(base.l, base.id, 50, 0);
    expect([env(r).x, env(r).y, env(r).w, env(r).h]).toEqual([600, 700, 450, 100]);
    expect('angle' in env(r)).toBe(false);
  });
  it('移動は、傾けた形を囲む枠で、図面の中に収める', () => {
    const a = setEnvAngle(base.l, base.id, 90);            // 400×100 → 図の上では 100×400
    const m = moveEnv(a, base.id, -5000, -5000);
    const b = boundsOf(env(m), 90);
    near(b.x, 0, 0.02);
    near(b.y, 0, 0.02);
    expect([env(m).x, env(m).y]).toEqual([-150, 150]);
  });
});

// ── 会場図（背景に敷く画像）の置き方 ──
const BG: LayoutBg = { x: 0, y: 95, w: 1440, h: 960, opacity: 0.6 };
const withBg = (bg: LayoutBg = BG, l: Layout = emptyLayout(1440, 1150)): Layout => ({ ...l, bg });

describe('会場図の置き方を、読める形にそろえる（hydrateBg）', () => {
  it('形の正しいものは、そのまま。知らない項目は、落とす（以前の試作の「固定」の印 など）', () => {
    expect(hydrateBg(BG)).toEqual(BG);
    expect(hydrateBg({ ...BG, angle: 15, hidden: true, scaled: 'img1', noPrint: true })).toEqual({ ...BG, angle: 15, hidden: true, scaled: 'img1', noPrint: true });
    expect(hydrateBg({ ...BG, locked: true, extra: 'x' })).toEqual(BG);
  });
  it('印（非表示・出力に入れない）は、true のときだけ持つ。縮尺の印は、合わせた画像の要約値（文字）のときだけ。傾きは、1 回転の範囲（0 なら、持たない）', () => {
    expect(hydrateBg({ ...BG, hidden: false, scaled: 0, noPrint: 'yes', angle: 360 })).toEqual(BG);
    for (const scaled of [true, '', 1, null, {}, 'x'.repeat(65)]) expect(hydrateBg({ ...BG, scaled })).toEqual(BG);
    expect(hydrateBg({ ...BG, angle: -90 })!.angle).toBe(270);
  });
  it('濃さは、10%〜100% に収める。無ければ 100%', () => {
    expect(hydrateBg({ ...BG, opacity: 0 })!.opacity).toBe(BG_MIN_OPACITY);
    expect(hydrateBg({ ...BG, opacity: 7 })!.opacity).toBe(1);
    expect(hydrateBg({ x: 0, y: 0, w: 10, h: 10 })!.opacity).toBe(1);
  });
  it('読めないもの（位置・大きさが無い・0 以下・数でない・形が違う）は、置き方なし', () => {
    for (const raw of [undefined, null, 'x', 3, [], {}, { ...BG, w: 0 }, { ...BG, h: -5 }, { ...BG, x: 'a' }, { ...BG, y: NaN }, { x: 0, y: 0, w: 10 }]) expect(hydrateBg(raw)).toBeUndefined();
  });
  it('レイアウトを読むとき: 読める置き方だけを残す。置き方の無いレイアウトには、項目を足さない', () => {
    expect(hydrateLayout({ bg: BG }).bg).toEqual(BG);
    expect('bg' in hydrateLayout({ bg: { x: 0 } as unknown as LayoutBg })).toBe(false);
    expect('bg' in hydrateLayout({})).toBe(false);
  });
});

describe('会場図を置く・動かす・大きさを変える', () => {
  it('図面に合わせる: 縦横比を保って、図面の中に、いっぱいに置く（中央）。初めの濃さは 60%', () => {
    expect(fitBg({ width: 1440, height: 1150 }, { w: 1200, h: 800 })).toEqual({ x: 0, y: 95, w: 1440, h: 960, opacity: BG_DEFAULT_OPACITY });
    expect(fitBg({ width: 1440, height: 1150 }, { w: 500, h: 1000 })).toEqual({ x: 432.5, y: 0, w: 575, h: 1150, opacity: BG_DEFAULT_OPACITY });
  });
  it('置き直すとき: 濃さと「出力に入れない」は残す。傾き・縮尺を合わせた印・非表示は、外す', () => {
    const keep: LayoutBg = { x: 5, y: 5, w: 50, h: 50, angle: 30, opacity: 0.3, hidden: true, scaled: 'img1', noPrint: true };
    expect(fitBg({ width: 1440, height: 1150 }, { w: 1200, h: 800 }, keep)).toEqual({ x: 0, y: 95, w: 1440, h: 960, opacity: 0.3, noPrint: true });
  });
  it('書き換え: 置き方が無い・読めない形になる・変わらないときは、同じレイアウト', () => {
    const l = withBg();
    expect(updateBg(l, { opacity: 0.4 }).bg).toEqual({ ...BG, opacity: 0.4 });
    expect(updateBg(l, { opacity: 0.6 })).toBe(l);
    expect(updateBg(l, { w: 0 })).toBe(l);
    expect(updateBg(emptyLayout(), { opacity: 0.4 })).toEqual(emptyLayout());
    expect(updateBg(l, { hidden: true }).bg!.hidden).toBe(true);
    expect('hidden' in updateBg(updateBg(l, { hidden: true }), { hidden: false }).bg!).toBe(false);
  });
  it('移動: 中心が、図面の外に出ない範囲で動く（全体が外に出て、見失わない）', () => {
    const l = withBg({ x: 100, y: 100, w: 200, h: 100, opacity: 1 });
    expect(moveBg(l, 30, -20).bg).toEqual({ x: 130, y: 80, w: 200, h: 100, opacity: 1 });
    expect(moveBg(l, -9000, -9000).bg).toEqual({ x: -100, y: -50, w: 200, h: 100, opacity: 1 });
    expect(moveBg(l, 9000, 9000).bg).toEqual({ x: 1340, y: 1100, w: 200, h: 100, opacity: 1 });
    expect(moveBg(l, 0, 0)).toBe(l);
    expect(moveBg(emptyLayout(), 5, 5)).toEqual(emptyLayout());
  });
  it('拡大・縮小: 縦横比を保つ。中心を動かさない（ボタン）／左上の角を動かさない（数値・つまみ）', () => {
    const l = withBg({ x: 100, y: 100, w: 200, h: 100, opacity: 1 });
    expect(scaleBg(l, 2).bg).toEqual({ x: 0, y: 50, w: 400, h: 200, opacity: 1 });
    expect(scaleBg(l, 2, 'corner').bg).toEqual({ x: 100, y: 100, w: 400, h: 200, opacity: 1 });
    expect(scaleBg(l, 1)).toBe(l);
    for (const k of [0, -1, NaN]) expect(scaleBg(l, k)).toBe(l);
    // 小さくしすぎない（短い辺が 10cm まで）
    expect(scaleBg(l, 0.0001).bg).toMatchObject({ w: 20, h: 10 });
  });
  it('傾けた会場図の大きさを変えても、図の上で、左上の角は動かない', () => {
    const l = withBg({ x: 100, y: 100, w: 200, h: 100, angle: 90, opacity: 1 });
    const c0 = cornerOf(l.bg!, 90);
    for (const r of [scaleBg(l, 1.5, 'corner'), dragSizeBg(l, -40, 80)]) {
      expect(r).not.toBe(l);
      const c = cornerOf(r.bg!, 90);
      near(c.x, c0.x);
      near(c.y, c0.y);
      near(r.bg!.w / r.bg!.h, 2, 0.01);
    }
  });
  it('つまみ: 対角線の向きに動かした分だけ、大きさが変わる（対角線の長さ分で 2 倍）。対角線と直角の動きでは、変わらない', () => {
    const l = withBg({ x: 100, y: 100, w: 200, h: 100, opacity: 1 });
    expect(dragSizeBg(l, 200, 100).bg).toEqual({ x: 100, y: 100, w: 400, h: 200, opacity: 1 });
    expect(dragSizeBg(l, 100, -200)).toBe(l);
    expect(dragSizeBg(emptyLayout(), 10, 10)).toEqual(emptyLayout());
  });
  it('回す: 中心を軸に、時計回り。4 回で元に戻る（傾きの項目も、無くなる）', () => {
    const l = withBg();
    const a = turnBg(l, 90);
    expect(a.bg).toEqual({ ...BG, angle: 90 });
    expect(turnBg(turnBg(turnBg(a, 90), 90), 90).bg).toEqual(BG);
    expect(turnBg(l, 360)).toBe(l);
  });
  it('大きさを変えると、縮尺を合わせた印は外れる（合わせた縮尺では、なくなるので）。動かす・回す・濃さでは、外れない', () => {
    const l = withBg({ ...BG, scaled: 'img1' });
    expect('scaled' in scaleBg(l, 1.1).bg!).toBe(false);
    expect('scaled' in dragSizeBg(l, 50, 30).bg!).toBe(false);
    expect(moveBg(l, 10, 10).bg!.scaled).toBe('img1');
    expect(turnBg(l, 90).bg!.scaled).toBe('img1');
    expect(updateBg(l, { opacity: 0.3 }).bg!.scaled).toBe('img1');
    expect('scaled' in updateBg(l, { scaled: undefined }).bg!).toBe(false);          // 印を外す（「縮尺は、合っている」の印を、外したとき）
  });
});

describe('置き方を、いまの画像のものに直す（matchBg。画像を置き換えたあとの、同じ会場の、ほかのレイアウト・雛形）', () => {
  it('いまの画像のための置き方（縦横比が合っている・縮尺の印が、その画像のもの）は、同じものを返す。大きさを 0.1cm にそろえた端数は、許す', () => {
    expect(matchBg(BG, IMG1)).toBe(BG);
    const small: LayoutBg = { x: 5, y: 5, w: 1309.1, h: 872.7, opacity: 0.6, scaled: 'img1' };   // 1440×960 を、1.1 で割って、0.1cm にそろえたもの
    expect(matchBg(small, IMG1)).toBe(small);
    // 小さい枠: 0.1cm にそろえた端数で、縦横比は 2% を超えてずれるが、辺の違いは 0.1cm 以内なので、合っているとみなす（1600:6 の画像を、幅 300cm に → 高さ 1.125 → 1.1）
    const thin: LayoutBg = { x: 0, y: 0, w: 300, h: 1.1, opacity: 1 };
    expect(matchBg(thin, { id: 'img1', w: 1600, h: 6 })).toBe(thin);
    for (const img of [{ w: 0, h: 800 }, { w: 1200, h: 0 }, { w: NaN, h: 800 }]) expect(matchBg(BG, { id: 'img1', ...img })).toBe(BG);
  });
  it('縮尺を合わせた印が、ほかの画像のもの: 印だけを外す（同じ縦横比の、別の画像に置き換えたとき。枠は、そのまま）', () => {
    const before: LayoutBg = { ...BG, angle: 90, scaled: 'img0', noPrint: true };
    expect(matchBg(before, IMG1)).toEqual({ ...BG, angle: 90, noPrint: true });
    expect(before.scaled).toBe('img0');                          // 元の置き方は、書き換えない
  });
  it('横長の枠に、縦長の画像: 枠の中に、縦横比を保って、中央に収める。縮尺を合わせた印は、外す。傾き・濃さ・出力の設定は、そのまま', () => {
    const before: LayoutBg = { ...BG, angle: 90, scaled: 'img1', noPrint: true };
    expect(matchBg(before, { id: 'img2', w: 800, h: 1200 })).toEqual({ x: 400, y: 95, w: 640, h: 960, angle: 90, opacity: 0.6, noPrint: true });
    expect(before.scaled).toBe('img1');
  });
  it('縦長の枠に、横長の画像: 幅は、そのまま。高さを縮めて、中央に', () => {
    expect(matchBg({ x: 100, y: 100, w: 600, h: 900, opacity: 1 }, IMG1)).toEqual({ x: 100, y: 350, w: 600, h: 400, opacity: 1 });
  });
  it('枠を収め直すときは、その画像で付けた印でも、外す（大きさが変わるので）', () => {
    expect(matchBg({ x: 0, y: 0, w: 1000, h: 600, opacity: 1, scaled: 'img1' }, IMG1)).toEqual({ x: 50, y: 0, w: 900, h: 600, opacity: 1 });
  });
  it('直したあとの置き方は、もう一度かけても、変わらない', () => {
    for (const img of [{ id: 'img3', w: 1000, h: 333 }, { id: 'img3', w: 333, h: 1000 }, { id: 'img3', w: 1600, h: 9 }, { id: 'img3', w: 9, h: 1600 }]) {
      const once = matchBg({ ...BG, scaled: 'img1' }, img);
      expect(once).not.toBe(BG);
      expect(matchBg(once, img)).toBe(once);
    }
  });
});

describe('縮尺を合わせる（calibrateBg）', () => {
  it('図の上の 2 点の間が、実際の長さになるように、拡大・縮小する。1 点目の下の絵は、動かない。合わせた印が付く', () => {
    const l = withBg();
    // 図の上で 500cm 離れた 2 点が、実際は 1000cm → 2 倍
    const r = calibrateBg(l, { x: 300, y: 400 }, { x: 800, y: 400 }, 1000, 'img1');
    expect(r.bg).toEqual({ x: -300, y: -210, w: 2880, h: 1920, opacity: 0.6, scaled: 'img1' });
    // 1 点目が、画像の中で指していた所（左上からの割合）は、変わらない
    const frac = (b: LayoutBg) => [(300 - b.x) / b.w, (400 - b.y) / b.h];
    expect(frac(r.bg!).map((v) => Math.round(v * 1e4))).toEqual(frac(BG).map((v) => Math.round(v * 1e4)));
  });
  it('縮める場合・斜めの 2 点でも、同じ', () => {
    const r = calibrateBg(withBg(), { x: 0, y: 95 }, { x: 300, y: 495 }, 250, 'img1');   // 500cm → 250cm ＝ 0.5 倍
    expect(r.bg).toEqual({ x: 0, y: 95, w: 720, h: 480, opacity: 0.6, scaled: 'img1' });
  });
  it('合わせられないとき（長さが読めない・2 点が近すぎる・極端な大きさ・置き方が無い）は、同じレイアウト', () => {
    const l = withBg();
    for (const real of [0, -5, NaN, Infinity]) expect(calibrateBg(l, { x: 0, y: 0 }, { x: 500, y: 0 }, real, 'img1')).toBe(l);
    expect(calibrateBg(l, { x: 10, y: 10 }, { x: 10.5, y: 10 }, 100, 'img1')).toBe(l);
    expect(calibrateBg(l, { x: 0, y: 0 }, { x: 500, y: 0 }, 0.5, 'img1')).toBe(l);          // 1/1000 倍 → 小さすぎる
    expect(calibrateBg(l, { x: 0, y: 0 }, { x: 2, y: 0 }, 5000, 'img1')).toBe(l);           // 2500 倍 → 大きすぎる
    expect(calibrateBg(l, { x: 0, y: 0 }, { x: 500, y: 0 }, 1000, '')).toBe(l);             // どの画像で合わせたかが、分からない
    expect(calibrateBg(emptyLayout(), { x: 0, y: 0 }, { x: 500, y: 0 }, 100, 'img1')).toEqual(emptyLayout());
  });
});

describe('画面にだけ出す会場図の変更では、版を進めない（onlyScreenBgChanged）', () => {
  const l = withBg();
  const np = withBg({ ...BG, noPrint: true });
  it('出力に入れる会場図の、置き方・濃さが変わった → 図が変わる', () => {
    expect(onlyScreenBgChanged(l, updateBg(l, { opacity: 0.4 }))).toBe(false);
    expect(onlyScreenBgChanged(l, moveBg(l, 10, 0))).toBe(false);
  });
  it('出力に入れない会場図の、置き方・濃さ・表示が変わった → 図は同じ', () => {
    expect(onlyScreenBgChanged(np, updateBg(np, { opacity: 0.4 }))).toBe(true);
    expect(onlyScreenBgChanged(np, moveBg(np, 10, 0))).toBe(true);
    expect(onlyScreenBgChanged(np, updateBg(np, { hidden: true }))).toBe(true);
    const { bg: _bg, ...none } = np;
    expect(onlyScreenBgChanged(none as Layout, np)).toBe(true);      // 出力に入れない会場図を、敷いた
  });
  it('出力に入れる・入れない／表示する・しない を切り替えた → 図が変わる（出力に入れるものの有無が変わる）', () => {
    expect(onlyScreenBgChanged(l, np)).toBe(false);
    expect(onlyScreenBgChanged(np, l)).toBe(false);
    expect(onlyScreenBgChanged(l, updateBg(l, { hidden: true }))).toBe(false);
    const { bg: _bg, ...none } = l;
    expect(onlyScreenBgChanged(none as Layout, l)).toBe(false);       // 出力に入れる会場図を、敷いた
  });
  it('表示していない会場図の置き方が変わった → 図は同じ', () => {
    const h = updateBg(l, { hidden: true });
    expect(onlyScreenBgChanged(h, updateBg(h, { opacity: 0.2 }))).toBe(true);
  });
  it('会場図のほかに、変わったものがある → 図が変わる', () => {
    expect(onlyScreenBgChanged(np, { ...updateBg(np, { opacity: 0.4 }), notes: '電源' })).toBe(false);
    expect(onlyScreenBgChanged(np, { ...np, items: [] })).toBe(false);
  });
  it('置き方が同じかは、項目の並び順によらない（sameBg）', () => {
    expect(sameBg({ x: 0, y: 95, w: 1440, h: 960, opacity: 0.6 }, { opacity: 0.6, h: 960, w: 1440, y: 95, x: 0 })).toBe(true);
    expect(sameBg(undefined, undefined)).toBe(true);
    expect(sameBg(BG, undefined)).toBe(false);
    expect(sameBg(BG, { ...BG, opacity: 0.5 })).toBe(false);
    expect(sameBg(BG, { ...BG, noPrint: true })).toBe(false);
  });
});

// ── 図のモデル・指紋 ──
const CTX: FigureContext = { mode: 'project', projectName: '案件', venueName: '北街モール（中央広場）', startDate: '2027-03-09', endDate: '2027-03-12' };
/** 会場図の画像（要約値と、画素数。BG と同じ縦横比＝3:2） */
const IMG1 = { id: 'img1', w: 1200, h: 800 };
const fp = (l: Layout, mapId?: string) => fingerprint(figureModel(l, parts, { ...CTX, ...(mapId ? { map: { ...IMG1, id: mapId } } : {}) }));

describe('図のモデルと指紋: 傾き', () => {
  it('傾きの無いレイアウトのモデルには、傾きの項目そのものが無い（これまでの指紋のまま）', () => {
    const { l } = group();
    const m = figureModel(addEnv(l, 'passage'), parts, CTX);
    expect(m.items.every((i) => !('angle' in i))).toBe(true);
    expect(m.env.every((e) => !('angle' in e))).toBe(true);
  });
  it('パーツを傾けると、パーツの区分だけが変わる。周辺環境を傾けると、周辺環境の区分だけが変わる。戻せば、同じ図', () => {
    const base = addEnv(one().l, 'passage');
    const id = base.items[0].id, eid = base.env[0].id;
    const a = turnItems(base, [id], 45, parts);
    expect(changedSections(fp(base), fp(a))).toEqual(['items']);
    expect(figureModel(a, parts, CTX).items[0].angle).toBe(45);
    const b = setEnvAngle(base, eid, 30);
    expect(changedSections(fp(base), fp(b))).toEqual(['env']);
    expect(figureModel(b, parts, CTX).env[0].angle).toBe(30);
    expect(fp(turnItems(a, [id], 135, parts))).toEqual(fp(base));
    expect(fp(setEnvAngle(b, eid, 0))).toEqual(fp(base));
  });
});

describe('図のモデルと指紋: 会場図', () => {
  it('図に出るのは、画像があり・置き方があり・表示しているときだけ', () => {
    expect(figureBg(BG, IMG1)).toEqual({ image: 'img1', x: 0, y: 95, w: 1440, h: 960, angle: 0, opacity: 0.6, scaled: false });
    expect(figureBg({ ...BG, angle: 90, scaled: 'img1' }, IMG1)).toMatchObject({ angle: 90, scaled: true });
    expect(figureBg(BG, undefined)).toBeUndefined();
    expect(figureBg(undefined, IMG1)).toBeUndefined();
    expect(figureBg({ ...BG, hidden: true }, IMG1)).toBeUndefined();
  });
  it('縮尺を合わせた印は、いまの画像で付けたものだけを、数える（同じ縦横比の、別の画像に置き換えたあとは、「縮尺は未確認」に戻る）', () => {
    expect(figureBg({ ...BG, scaled: 'img1' }, IMG1)!.scaled).toBe(true);
    expect(figureBg({ ...BG, scaled: 'img1' }, { ...IMG1, id: 'img2' })).toEqual({ image: 'img2', x: 0, y: 95, w: 1440, h: 960, angle: 0, opacity: 0.6, scaled: false });
  });
  it('枠が、画像の縦横比と違うとき（画像を置き換えたあとの、ほかのレイアウト）は、枠の中に収めた形で出る（引き伸ばさない）。縮尺の印は、無いものとする', () => {
    expect(figureBg({ ...BG, scaled: 'img1' }, { id: 'img2', w: 800, h: 1200 }))
      .toEqual({ image: 'img2', x: 400, y: 95, w: 640, h: 960, angle: 0, opacity: 0.6, scaled: false });
    // 図の指紋も、収めた形で決まる（画面・出力と、同じ形）
    const m = figureModel(withBg({ ...BG, scaled: 'img1' }), parts, { ...CTX, map: { id: 'img2', w: 800, h: 1200 } });
    expect(m.bg).toMatchObject({ x: 400, w: 640, h: 960, scaled: false });
  });
  it('出力に入れる会場図があるレイアウトだけ、モデルと指紋に「会場図」の区分が付く', () => {
    const l = withBg();
    expect(figureModel(l, parts, { ...CTX, map: IMG1 }).bg).toMatchObject({ image: 'img1', opacity: 0.6 });
    expect(changedSections(fp(emptyLayout(1440, 1150)), fp(l, 'img1'))).toEqual(['bg']);
    // 画像が無い（会場から消えた）・出力に入れない・表示しない → 会場図の無いレイアウトと、同じ図（同じ指紋）
    const none = fp(emptyLayout(1440, 1150));
    expect(fp(l)).toEqual(none);
    expect(fp(withBg({ ...BG, noPrint: true }), 'img1')).toEqual(none);
    expect(fp(withBg({ ...BG, hidden: true }), 'img1')).toEqual(none);
    expect('bg' in figureModel(withBg({ ...BG, noPrint: true }), parts, { ...CTX, map: IMG1 })).toBe(false);
  });
  it('置き方・濃さ・縮尺の印・画像が変わると、「会場図」の区分が変わる（同じ版番号の図は、1 種類だけ）', () => {
    const l = withBg(), f0 = fp(l, 'img1');
    for (const next of [updateBg(l, { opacity: 0.5 }), moveBg(l, 5, 0), turnBg(l, 90), updateBg(l, { scaled: 'img1' })]) expect(changedSections(f0, fp(next, 'img1'))).toEqual(['bg']);
    expect(changedSections(f0, fp(l, 'img2'))).toEqual(['bg']);
  });
  it('出力済みの版の記録は、会場図を敷く前のものと比べて「会場図が変わった」と分かる', () => {
    const l = markIssued(emptyLayout(1440, 1150), '2027-03-01');
    expect(changedSections(fp(l), fp({ ...l, bg: BG }, 'img1'))).toEqual(['bg']);
  });
});

describe('会場図の画像（会場マスタの行）', () => {
  const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==', PNG = 'data:image/png;base64,iVBORw0KGgo=';
  it('受け取るのは、JPEG・PNG の data URL（base64）だけ。ほかの場所を指す URL・ほかの形式・大きすぎるものは、受け取らない', () => {
    expect([JPEG, PNG].map(isMapSrc)).toEqual([true, true]);
    for (const src of ['https://example.com/a.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:text/html;base64,AAAA', 'data:image/png;base64,AA AA', 'data:image/png,AAAA',
      'javascript:alert(1)', '', 3, null, undefined, { src: JPEG }]) expect(isMapSrc(src)).toBe(false);
    expect(isMapSrc(`data:image/png;base64,${'A'.repeat(MAP_HARD_MAX)}`)).toBe(false);
  });
  it('id は、画像の要約値（同じ画像なら同じ・違う画像なら違う）。大きさは、整数（1 以上）', () => {
    const a = makeMap(JPEG, 1600.4, 0.2);
    expect(a).toEqual({ id: makeMap(JPEG, 5, 5).id, src: JPEG, w: 1600, h: 1 });
    expect(makeMap(PNG, 10, 10).id).not.toBe(a.id);
  });
  it('会場の行に入れる・外す。外すときは、項目そのものを持たない。元の行は、書き換えない', () => {
    const v: { id: string; name: string; map?: VenueMap } = { id: 'v1', name: '北街モール' };
    const m = makeMap(JPEG, 10, 10);
    const a = withMap(v, m);
    expect(a).toEqual({ ...v, map: m });
    expect(withMap(a, null)).toEqual(v);
    expect('map' in withMap(a, null)).toBe(false);
    expect('map' in v).toBe(false);
    expect(withMap(a, makeMap(PNG, 3, 3)).map!.src).toBe(PNG);
  });
  it('保存されていたものを読むとき: id は、画像から作り直す（食い違った id を、信じない）。読めないものは、会場図なし', () => {
    expect(hydrateMap({ id: 'wrong', src: JPEG, w: 100, h: 50 })).toEqual(makeMap(JPEG, 100, 50));
    for (const raw of [undefined, null, 'x', [], {}, { src: 'https://example.com/a.png', w: 10, h: 10 }, { src: JPEG, w: 0, h: 10 }, { src: JPEG, w: 10 }, { src: JPEG, w: 'a', h: 10 }]) expect(hydrateMap(raw)).toBeUndefined();
  });
});

describe('会場の雛形と、会場図の置き方', () => {
  const tplBg: LayoutBg = { x: 10, y: 20, w: 800, h: 600, opacity: 0.5, scaled: 'img1' };
  it('雛形から作る新しいレイアウトに、置き方を引き継ぐ（写し。雛形のものと、同じ入れ物にしない）。置き方の無い雛形からは、項目を作らない', () => {
    const tpl = { ...emptyLayout(), bg: tplBg };
    const l = layoutFromTemplate(tpl);
    expect(l.bg).toEqual(tplBg);
    expect(l.bg).not.toBe(tplBg);
    expect('bg' in layoutFromTemplate(emptyLayout())).toBe(false);
  });
  it('会場雛形を読み込み直す: 雛形に置き方があれば、雛形のもの。無ければ、案件の置き方を残す', () => {
    const mine: Layout = { ...emptyLayout(), bg: BG };
    expect(applyTemplate(mine, { ...emptyLayout(), bg: tplBg }).bg).toEqual(tplBg);
    expect(applyTemplate(mine, emptyLayout()).bg).toEqual(BG);
    expect('bg' in applyTemplate(emptyLayout(), emptyLayout())).toBe(false);
  });
  it('案件の周辺環境を、会場雛形として保存する: 案件に置き方があれば、それを写す。無ければ、雛形の置き方を残す', () => {
    const prev: Layout = { ...emptyLayout(), bg: tplBg };
    expect(templateOf({ ...emptyLayout(), bg: BG }, prev).bg).toEqual(BG);
    expect(templateOf(emptyLayout(), prev).bg).toEqual(tplBg);
    expect('bg' in templateOf(emptyLayout(), emptyLayout())).toBe(false);
  });
});
