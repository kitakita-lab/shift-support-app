// Version 6.6 で足した、レイアウトの操作（レイアウト作成機能の改善）。
//   什器 1 台ごとの寸法（sizeItem・dragSizeItem・resetItemSize）／左右・上下の反転（flipItems・flipEnv）／文字の向き・大きさ（setItemsText・setEnvText）／
//   フリーパーツ（図形・線・矢印・テキスト・画像: addEnv・orderEnv・setEnvFlag・dragLineEnd・usedImages）／初期値の直し（L字（逆）・POPパネル（小））
// 守りたいこと:
//   - 1 台だけの寸法は、その 1 台だけ（パーツマスタ・ほかの台は変えない）。寸法を変えていない台は、マスタに従う。複製には、引き継ぐ
//   - 反転しても、個数・種類は変わらない。2 回反転すると、元の並びに戻る
//   - フリーパーツは、パーツ（layout.items）ではない＝個数・備品費・席数・収支に入らない。案件ごとのもの（「会場のもの」にしたものだけ、雛形に入る）
//   - 何も変わらない操作では、同じレイアウトを返す（「元に戻す」の履歴と、版を、進めない）
import { describe, expect, it } from 'vitest';
import { Composite, EnvElement, Layout, PartType } from '../types';
import { IMG_HARD_MAX, hydrateImages, imageId, imagesSize, isImageSrc } from './figure';
import {
  FREE_KINDS, MAX_TEXT_SIZE, MIN_ENV_SIZE, MIN_TEXT_SIZE, addComposite, addEnv, addPart, applyTemplate, dragLineEnd, dragSizeItem, duplicateItems, emptyLayout,
  envAngle, envTurn, flipEnv, flipItems, hasOwnSize, isAreaEl, isEventEl, isFreeKind, isLineKind, isOverEl, itemSize, orderEnv, resetItemSize, setEnvFlag,
  setEnvText, setItemsText, sizeItem, templateOf, textSizeOf, turnItems, updateEnv, updateItem, usedImages, withTextAngle,
} from './layout';
import { defaultComposites, defaultPartTypes, fixSeedComposite, fixSeedPartType } from './seed';

const parts = defaultPartTypes();
const TABLE = parts.find((p) => p.id === 'pt-table')!;                 // 150×60
const comp = (id: string): Composite => defaultComposites().find((c) => c.id === id)!;
/** テーブルを n 台置いた図面（1440×1130）。位置は、at のとおり */
function tables(...at: [number, number][]): { l: Layout; ids: string[] } {
  let l = emptyLayout();
  for (const _ of at) l = addPart(l, TABLE);
  const ids = l.items.map((i) => i.id);
  at.forEach(([x, y], k) => { l = updateItem(l, ids[k], { x, y }); });
  return { l, ids };
}
const item = (l: Layout, id: string) => l.items.find((i) => i.id === id)!;
const env = (l: Layout, id: string) => l.env.find((e) => e.id === id)!;
/** フリーパーツを 1 つ置いた図面 */
function free(kind: EnvElement['kind'], patch: Partial<EnvElement> = {}): { l: Layout; id: string } {
  const l0 = addEnv(emptyLayout(), kind);
  const id = l0.env[0].id;
  return { l: updateEnv(l0, id, patch), id };
}
/** 並びの形（いちばん左上を原点にした、位置・向き）。並び順には、よらない */
const shape = (l: Layout, ids: string[]) => {
  const its = l.items.filter((i) => ids.includes(i.id));
  const mx = Math.min(...its.map((i) => i.x)), my = Math.min(...its.map((i) => i.y));
  return its.map((i) => `${i.x - mx},${i.y - my},${i.rot}`).sort();
};

describe('パーツ 1 台ごとの寸法（sizeItem）', () => {
  it('幅・奥行を変えると、その 1 台だけの寸法になる。ほかの台・パーツマスタは、変わらない', () => {
    const { l, ids: [a, b] } = tables([100, 100], [400, 100]);
    const r = sizeItem(l, a, { w: 180, h: 75 }, parts);
    expect(item(r, a)).toMatchObject({ x: 100, y: 100, w: 180, h: 75 });
    expect(itemSize(item(r, a), TABLE)).toEqual({ w: 180, h: 75 });
    expect(item(r, b)).toBe(item(l, b));
    expect(itemSize(item(r, b), TABLE)).toEqual({ w: 150, h: 60 });
    expect(hasOwnSize(item(r, a))).toBe(true);
    expect(hasOwnSize(item(r, b))).toBe(false);
    expect(TABLE).toMatchObject({ widthCm: 150, depthCm: 60 });
  });
  it('片方の辺だけ変えたら、もう片方は、パーツマスタに従ったまま（マスタの寸法が変わると、変えていない辺・変えていない台は、追従する）', () => {
    const { l, ids: [a, b] } = tables([100, 100], [400, 100]);
    const r = sizeItem(l, a, { w: 180 }, parts);
    expect(item(r, a).h).toBeUndefined();
    const wider: PartType = { ...TABLE, widthCm: 160, depthCm: 70 };
    expect(itemSize(item(r, a), wider)).toEqual({ w: 180, h: 70 });
    expect(itemSize(item(r, b), wider)).toEqual({ w: 160, h: 70 });
  });
  it('パーツマスタと同じ寸法に戻した辺は、1 台だけの寸法を持たない（マスタに従う、に戻る）', () => {
    const { l, ids: [a] } = tables([100, 100]);
    const r = sizeItem(sizeItem(l, a, { w: 180, h: 75 }, parts), a, { w: 150 }, parts);
    expect(item(r, a).w).toBeUndefined();
    expect(item(r, a).h).toBe(75);
    const back = sizeItem(r, a, { h: 60 }, parts);
    expect(hasOwnSize(item(back, a))).toBe(false);
    expect('w' in item(back, a) || 'h' in item(back, a)).toBe(false);
  });
  it('90° 回してある台は、図の上での幅・奥行で決める（持つ値は、回す前の向き）', () => {
    const { l: l0, ids: [a] } = tables([100, 100]);
    const l = updateItem(l0, a, { rot: 90 });
    expect(itemSize(item(l, a), TABLE)).toEqual({ w: 60, h: 150 });
    const r = sizeItem(l, a, { w: 80 }, parts);                           // 図の上での幅 60 → 80 ＝ 回す前の奥行
    expect(item(r, a)).toMatchObject({ h: 80 });
    expect(item(r, a).w).toBeUndefined();
    expect(itemSize(item(r, a), TABLE)).toEqual({ w: 80, h: 150 });
  });
  it('図面の外には出さない（端まで）。小さすぎる値は、1cm まで。0.1cm 単位', () => {
    const { l, ids: [a] } = tables([1300, 1000]);
    expect(itemSize(item(sizeItem(l, a, { w: 9999, h: 9999 }, parts), a), TABLE)).toEqual({ w: 140, h: 130 });
    expect(itemSize(item(sizeItem(l, a, { w: 0.01 }, parts), a), TABLE)).toEqual({ w: 1, h: 60 });
    expect(itemSize(item(sizeItem(l, a, { w: 123.456 }, parts), a), TABLE)).toEqual({ w: 123.5, h: 60 });
  });
  it('変わらないとき・読めない値・無い台は、同じレイアウトを返す', () => {
    const { l, ids: [a] } = tables([100, 100]);
    expect(sizeItem(l, a, { w: 150, h: 60 }, parts)).toBe(l);
    expect(sizeItem(l, a, {}, parts)).toBe(l);
    expect(sizeItem(l, a, { w: Number.NaN }, parts)).toBe(l);
    expect(sizeItem(l, 'none', { w: 200 }, parts)).toBe(l);
  });
});

describe('つまみで、パーツの大きさを変える（dragSizeItem）・寸法を戻す（resetItemSize）', () => {
  it('角を動かした分だけ、幅・奥行が変わる。左上の位置は、変わらない', () => {
    const { l, ids: [a] } = tables([100, 100]);
    expect(item(dragSizeItem(l, a, 30, 20, parts), a)).toMatchObject({ x: 100, y: 100, w: 180, h: 80 });
  });
  it('吸着があれば、動かした角が、吸着の線にそろう。動かしていない向きは、そのまま', () => {
    const { l, ids: [a] } = tables([100, 100]);                           // 右下の角は (250, 160)
    expect(item(dragSizeItem(l, a, 11, 13, parts, 5), a)).toMatchObject({ w: 160, h: 75 });   // (261, 173) → (260, 175)
    const r = dragSizeItem(l, a, 11, 0, parts, 5);
    expect(item(r, a).w).toBe(160);
    expect(item(r, a).h).toBeUndefined();
  });
  it('小さくしすぎない（5cm まで）。動かしていなければ、同じレイアウト', () => {
    const { l, ids: [a] } = tables([100, 100]);
    expect(itemSize(item(dragSizeItem(l, a, -5000, -5000, parts), a), TABLE)).toEqual({ w: MIN_ENV_SIZE, h: MIN_ENV_SIZE });
    expect(dragSizeItem(l, a, 0, 0, parts)).toBe(l);
  });
  it('寸法を戻すと、パーツマスタの寸法に従う（1 台だけの寸法を外す）。寸法を変えていない台だけなら、同じレイアウト', () => {
    const { l, ids: [a, b] } = tables([100, 100], [400, 100]);
    const r = sizeItem(l, a, { w: 180, h: 75 }, parts);
    const back = resetItemSize(r, [a, b], parts);
    expect(hasOwnSize(item(back, a))).toBe(false);
    expect(item(back, a)).toMatchObject({ x: 100, y: 100 });
    expect(item(back, b)).toBe(item(r, b));
    expect(resetItemSize(l, [a, b], parts)).toBe(l);
  });
  it('複製には、変えたあとの寸法・文字の向き・大きさを、引き継ぐ', () => {
    const { l, ids: [a] } = tables([100, 100]);
    const r = setItemsText(sizeItem(l, a, { w: 180, h: 75 }, parts), [a], { angle: 45, size: 18 });
    const d = duplicateItems(r, [a], parts);
    expect(d.ids).toHaveLength(1);
    expect(item(d.layout, d.ids[0])).toMatchObject({ partTypeId: TABLE.id, w: 180, h: 75, textAngle: 45, textSize: 18 });
    expect(item(d.layout, a)).toBe(item(r, a));
  });
});

describe('パーツ・グループの反転（flipItems）', () => {
  it('L字を左右に反転すると、L字（逆）の並びになる（回しただけでは、ならない形）。個数・種類は、変わらない', () => {
    const l = addComposite(emptyLayout(), comp('cp-l-a'), parts);
    const ids = l.items.map((i) => i.id);
    const want = comp('cp-l-b').members.map((m) => `${m.dx},${m.dy},${m.rot}`).sort();
    const f = flipItems(l, ids, 'x', parts);
    expect(shape(f, ids)).toEqual(want);
    expect(shape(l, ids)).not.toEqual(want);
    expect(f.items.map((i) => i.partTypeId)).toEqual(l.items.map((i) => i.partTypeId));
    expect(f.groups).toBe(l.groups);
  });
  it('L字（逆）は、L字を回したもの（90°・180°・270°）と、どれも違う形（Version 6.5 までは、180° 回した形だった）', () => {
    // 形を、台の占める範囲（左上を原点にした矩形の集まり）で比べる
    const rects = (members: Composite['members']) => {
      const r = members.map((m) => { const [w, h] = m.rot === 90 ? [60, 150] : [150, 60]; return { x: m.dx, y: m.dy, w, h }; });
      const mx = Math.min(...r.map((b) => b.x)), my = Math.min(...r.map((b) => b.y));
      return r.map((b) => `${b.x - mx},${b.y - my},${b.w},${b.h}`).sort().join(' ');
    };
    const turn = (members: Composite['members']): Composite['members'] => members.map((m) => {
      const h = m.rot === 90 ? 150 : 60;
      return { partTypeId: m.partTypeId, dx: -(m.dy + h), dy: m.dx, rot: m.rot === 90 ? 0 : 90 };     // 時計回りに 90°
    });
    const a = comp('cp-l-a').members, b = rects(comp('cp-l-b').members);
    const r90 = turn(a), r180 = turn(r90), r270 = turn(r180);
    for (const t of [a, r90, r180, r270]) expect(rects(t)).not.toBe(b);
    // 鏡に映した形（左右）とは、同じ
    const mirror = a.map((m) => { const w = m.rot === 90 ? 60 : 150; return { ...m, dx: -(m.dx + w) }; });
    expect(rects(mirror)).toBe(b);
  });
  it('上下にも反転できる。同じ向きに 2 回反転すると、元の並びに戻る', () => {
    const l = addComposite(emptyLayout(), comp('cp-l-a'), parts);
    const ids = l.items.map((i) => i.id);
    const y = flipItems(l, ids, 'y', parts);
    expect(shape(y, ids)).toEqual(['0,0,90', '0,150,0', '150,150,0']);
    expect(flipItems(y, ids, 'y', parts).items.map((i) => [i.x, i.y])).toEqual(l.items.map((i) => [i.x, i.y]));
    const x2 = flipItems(flipItems(l, ids, 'x', parts), ids, 'x', parts);
    expect(x2.items.map((i) => [i.x, i.y])).toEqual(l.items.map((i) => [i.x, i.y]));
  });
  it('傾けてあるものは、傾きも映す。文字の向きを決めてあるものは、向きを映す（文字は、裏返さない）', () => {
    const { l: l0, ids: [a] } = tables([300, 300]);
    const l = setItemsText(turnItems(l0, [a], 30, parts), [a], { angle: 20 });
    const f = flipItems(l, [a], 'x', parts);
    expect(item(f, a)).toMatchObject({ angle: 150, textAngle: 340 });
    expect(item(flipItems(f, [a], 'x', parts), a)).toMatchObject({ angle: 30, textAngle: 20 });
    // 1 台だけのときは、その場で映す: 位置は、0.01cm も動かない（傾けたものを囲む枠の丸めが、位置に入らない）
    for (const angle of [10, 30, 45, 77]) for (const axis of ['x', 'y'] as const) {
      const { l: m0, ids: [b] } = tables([275, 65]);
      const m = turnItems(m0, [b], angle, parts);
      const g = flipItems(m, [b], axis, parts);
      expect([item(g, b).x, item(g, b).y, item(g, b).angle]).toEqual([item(m, b).x, item(m, b).y, 180 - angle]);
    }
  });
  it('1 台だけで、傾きも無いものは、反転しても同じ形（同じレイアウトを返す）。選んだものが無いときも', () => {
    const { l, ids: [a] } = tables([300, 300]);
    expect(flipItems(l, [a], 'x', parts)).toBe(l);
    expect(flipItems(l, [a], 'y', parts)).toBe(l);
    expect(flipItems(l, [], 'x', parts)).toBe(l);
  });
});

describe('文字の向き・大きさ（setItemsText・setEnvText）', () => {
  it('文字の向きは、0 以上 360 未満。0 のときは、項目を持たない（＝横書き）', () => {
    const { l, ids: [a] } = tables([100, 100]);
    expect(item(setItemsText(l, [a], { angle: 90 }), a).textAngle).toBe(90);
    expect(item(setItemsText(l, [a], { angle: -90 }), a).textAngle).toBe(270);
    expect(item(setItemsText(l, [a], { angle: 450 }), a).textAngle).toBe(90);
    const back = setItemsText(setItemsText(l, [a], { angle: 90 }), [a], { angle: 360 });
    expect('textAngle' in item(back, a)).toBe(false);
    expect(withTextAngle({ textAngle: 30 }, 0)).toEqual({});
  });
  it('文字の大きさは、範囲の中に収める。null で、自動に戻す', () => {
    const { l, ids: [a] } = tables([100, 100]);
    expect(item(setItemsText(l, [a], { size: 20 }), a).textSize).toBe(20);
    expect(item(setItemsText(l, [a], { size: 0.5 }), a).textSize).toBe(MIN_TEXT_SIZE);
    expect(item(setItemsText(l, [a], { size: 99999 }), a).textSize).toBe(MAX_TEXT_SIZE);
    const auto = setItemsText(setItemsText(l, [a], { size: 20 }), [a], { size: null });
    expect('textSize' in item(auto, a)).toBe(false);
    expect([textSizeOf('20'), textSizeOf(-3), textSizeOf(Number.NaN), textSizeOf(12.34)]).toEqual([undefined, undefined, undefined, 12.3]);
  });
  it('グループなら、選んだ全部に効く。変わらないときは、同じレイアウト', () => {
    const { l, ids } = tables([100, 100], [400, 100], [700, 100]);
    const r = setItemsText(l, ids.slice(0, 2), { angle: 45, size: 16 });
    expect(r.items.map((i) => [i.textAngle, i.textSize])).toEqual([[45, 16], [45, 16], [undefined, undefined]]);
    expect(setItemsText(r, ids.slice(0, 2), { angle: 45, size: 16 })).toBe(r);
    expect(setItemsText(l, ids, { angle: 0, size: null })).toBe(l);
    expect(setItemsText(l, ids, {})).toBe(l);
  });
  it('周辺環境（フリーパーツ）も、同じ決まり', () => {
    const { l, id } = free('rect');
    const r = setEnvText(l, id, { angle: 90, size: 30 });
    expect(env(r, id)).toMatchObject({ textAngle: 90, textSize: 30 });
    expect(setEnvText(r, id, { angle: 90 })).toBe(r);
    expect(setEnvText(l, 'none', { angle: 90 })).toBe(l);
    const back = setEnvText(r, id, { angle: 0, size: null });
    expect('textAngle' in env(back, id) || 'textSize' in env(back, id)).toBe(false);
  });
});

describe('フリーパーツ（図形・線・矢印・テキスト・画像）', () => {
  it('どの種類も、周辺環境として足す。パーツ（個数・備品費・収支に入るもの）は、増えない', () => {
    const { l: l0 } = tables([100, 100]);
    let l = l0;
    for (const k of FREE_KINDS) l = addEnv(l, k);
    expect(l.env.map((e) => e.kind)).toEqual(FREE_KINDS);
    expect(l.items).toBe(l0.items);
    expect(FREE_KINDS.every(isFreeKind)).toBe(true);
    expect(['zone', 'flow', 'wall', 'text', 'booth'].some((k) => isFreeKind(k as EnvElement['kind']))).toBe(false);
    for (const e of l.env) expect(e.w > 0 && e.h > 0 && e.x >= 0 && e.y >= 0 && e.x + e.w <= l.width && e.y + e.h <= l.height).toBe(true);
  });
  it('初期値に重ねて足せる（円＝幅と奥行が同じ楕円・画像の番号と大きさ）', () => {
    const l = addEnv(addEnv(emptyLayout(), 'ellipse', undefined, { w: 160, h: 100 }), 'image', undefined, { img: 'abc', w: 300, h: 200 });
    expect(l.env[0]).toMatchObject({ kind: 'ellipse', w: 160, h: 100 });
    expect(l.env[1]).toMatchObject({ kind: 'image', img: 'abc', w: 300, h: 200 });
  });
  it('案件ごとのもの: 雛形には保存せず、雛形を読み込み直しても残る。「会場のもの」にしたものだけ、雛形に入る（画像は、いつも案件ごと）', () => {
    let l = addEnv(emptyLayout(), 'wall');
    l = addEnv(l, 'rect');
    l = addEnv(l, 'label', undefined, { venue: true });
    l = addEnv(l, 'image', undefined, { img: 'abc', venue: true });
    const [wall, rect, label, image] = l.env;
    expect([wall, rect, label, image].map(isEventEl)).toEqual([false, true, false, true]);
    const tpl = templateOf(l);
    expect(tpl.env.map((e) => e.kind)).toEqual(['wall', 'label']);
    // 別の雛形を読み込み直す: 会場のもの（壁・会場のテキスト）は入れ替わり、案件の図形・画像は残る
    const other = addEnv(emptyLayout(), 'passage');
    const swapped = applyTemplate(l, other);
    expect(swapped.env.map((e) => e.kind).sort()).toEqual(['image', 'passage', 'rect']);
    expect(swapped.env.find((e) => e.kind === 'rect')).toBe(rect);
  });
  it('傾きは、1 回転（0 以上 360 未満）で持つ。それ以外の周辺環境は、半回転のまま', () => {
    expect([envTurn('arrow'), envTurn('triangle'), envTurn('image'), envTurn('wall'), envTurn('zone')]).toEqual([360, 360, 360, 180, 180]);
    expect(envAngle({ kind: 'arrow', angle: 270 })).toBe(270);
    expect(envAngle({ kind: 'wall', angle: 270 })).toBe(90);
    expect([isLineKind('line'), isLineKind('arrow'), isLineKind('rect'), isLineKind('flow')]).toEqual([true, true, false, false]);
  });
  it('重なり: 初めは、備品の上。「備品の下に置く」にすると、下（区画・通路と同じ扱い）', () => {
    const { l, id } = free('rect');
    expect([isOverEl(env(l, id)), isAreaEl(env(l, id))]).toEqual([true, false]);
    const b = setEnvFlag(l, id, 'back', true);
    expect([isOverEl(env(b, id)), isAreaEl(env(b, id))]).toEqual([false, true]);
  });
  it('印（枠線だけ・備品の下・会場のもの）は、付ける・外す。外したら、項目を持たない。変わらなければ、同じレイアウト', () => {
    const { l, id } = free('rect');
    const on = setEnvFlag(l, id, 'hollow', true);
    expect(env(on, id).hollow).toBe(true);
    expect(setEnvFlag(on, id, 'hollow', true)).toBe(on);
    const off = setEnvFlag(on, id, 'hollow', false);
    expect('hollow' in env(off, id)).toBe(false);
    expect(setEnvFlag(l, id, 'venue', false)).toBe(l);
    expect(setEnvFlag(l, 'none', 'venue', true)).toBe(l);
  });
  it('重なりの順: いちばん手前・いちばん奥（フリーパーツどうしの中で。会場のものの順は、変えない）', () => {
    let l = addEnv(emptyLayout(), 'wall');
    for (const k of ['rect', 'round', 'ellipse'] as const) l = addEnv(l, k);
    const [wall, a, b, c] = l.env.map((e) => e.id);
    expect(orderEnv(l, a, 'front').env.map((e) => e.id)).toEqual([wall, b, c, a]);
    expect(orderEnv(l, c, 'back').env.map((e) => e.id)).toEqual([wall, c, a, b]);
    expect(orderEnv(l, c, 'front')).toBe(l);
    expect(orderEnv(l, a, 'back')).toBe(l);
    expect(orderEnv(l, wall, 'front')).toBe(l);
  });
  it('使っている画像の番号を、重ならずに返す（案件の画像から、使っていないものを外すのに使う）', () => {
    let l = addEnv(emptyLayout(), 'image', undefined, { img: 'a' });
    l = addEnv(l, 'image', undefined, { img: 'b' });
    l = addEnv(l, 'image', undefined, { img: 'a' });
    l = addEnv(l, 'image');
    l = addEnv(l, 'rect', undefined, { img: 'zzz' });
    expect(usedImages(l)).toEqual(['a', 'b']);
    expect(usedImages(emptyLayout())).toEqual([]);
  });
});

describe('フリーパーツの反転（flipEnv）', () => {
  it('三角形は、上下の反転で、逆さま（180°）。左右は、対称なので、変わらない', () => {
    const { l, id } = free('triangle');
    expect(env(flipEnv(l, id, 'y'), id).angle).toBe(180);
    expect(flipEnv(l, id, 'x')).toBe(l);
  });
  it('矢印は、左右の反転で、逆向き（180°）。上下は、対称なので、変わらない。傾いた矢印は、傾きを映す', () => {
    const { l, id } = free('arrow');
    expect(env(flipEnv(l, id, 'x'), id).angle).toBe(180);
    expect(flipEnv(l, id, 'y')).toBe(l);
    const t = updateEnv(l, id, { angle: 30 });
    expect(env(flipEnv(t, id, 'x'), id).angle).toBe(150);
    expect(env(flipEnv(t, id, 'y'), id).angle).toBe(330);
  });
  it('四角形・楕円・線・テキストは、傾いているときだけ、傾きの向きが変わる', () => {
    for (const k of ['rect', 'round', 'ellipse', 'line', 'label'] as const) {
      const { l, id } = free(k);
      expect(flipEnv(l, id, 'x')).toBe(l);
      const t = updateEnv(l, id, { angle: 30 });
      expect(env(flipEnv(t, id, 'x'), id).angle).toBe(330);
      expect(env(flipEnv(t, id, 'y'), id).angle).toBe(330);
    }
  });
  it('画像は、反転の印を持つ（もう一度で、外れる）', () => {
    const { l, id } = free('image', { img: 'abc' });
    const x = flipEnv(l, id, 'x');
    expect(env(x, id).flipX).toBe(true);
    expect('flipX' in env(flipEnv(x, id, 'x'), id)).toBe(false);
    expect(env(flipEnv(x, id, 'y'), id)).toMatchObject({ flipX: true, flipY: true });
  });
  it('位置・大きさは、変えない。フリーパーツでないもの（壁・区画 など）は、反転しない', () => {
    const { l, id } = free('arrow', { x: 200, y: 300, w: 240, h: 30, angle: 30 });
    expect(env(flipEnv(l, id, 'x'), id)).toMatchObject({ x: 200, y: 300, w: 240, h: 30 });
    const w = addEnv(emptyLayout(), 'wall');
    expect(flipEnv(updateEnv(w, w.env[0].id, { angle: 30 }), w.env[0].id, 'x').env[0].angle).toBe(30);
  });
});

describe('線・矢印の端を、つまみで動かす（dragLineEnd）', () => {
  /** (100,103) から (300,103) への、横向きの線（太さ 6） */
  const line = () => free('line', { x: 100, y: 100, w: 200, h: 6 });
  const ends = (e: EnvElement) => {
    const a = ((e.angle ?? 0) * Math.PI) / 180, cx = e.x + e.w / 2, cy = e.y + e.h / 2;
    const r = (n: number) => Math.round(n * 10) / 10;
    return { start: [r(cx - (e.w / 2) * Math.cos(a)), r(cy - (e.w / 2) * Math.sin(a))], end: [r(cx + (e.w / 2) * Math.cos(a)), r(cy + (e.w / 2) * Math.sin(a))] };
  };
  it('終わりの端を伸ばすと、長さが変わる。始まりの端・太さは、変わらない', () => {
    const { l, id } = line();
    const r = env(dragLineEnd(l, id, 100, 0), id);
    expect(r).toMatchObject({ x: 100, y: 100, w: 300, h: 6 });
    expect(ends(r)).toEqual({ start: [100, 103], end: [400, 103] });
  });
  it('端を、始まりの真下へ動かすと、縦の線（90°）になる。始まりの端は、動かない', () => {
    const { l, id } = line();
    const r = env(dragLineEnd(l, id, -200, 200), id);
    expect(r).toMatchObject({ w: 200, h: 6, angle: 90 });
    expect(ends(r)).toEqual({ start: [100, 103], end: [100, 303] });
  });
  it('左向き・斜めにもできる（1 回転）。45° の倍数に近い傾きは、そろえる', () => {
    const { l, id } = line();
    // 終わりの端を、始まりの端（x=100）より左へ: 左向き（180°）。図面の左端（x=0）までなので、長さは 100
    expect(env(dragLineEnd(l, id, -400, 0), id)).toMatchObject({ angle: 180, w: 100 });
    expect(ends(env(dragLineEnd(l, id, -400, 0), id))).toEqual({ start: [100, 103], end: [0, 103] });
    expect(env(dragLineEnd(l, id, 0, 195), id).angle).toBe(45);            // 44.3° → 45°
    expect(env(dragLineEnd(l, id, 0, 100), id).angle).toBe(26.6);          // そろえる幅の外は、そのまま
  });
  it('長さは、吸着の間隔にそろえる。短くしすぎない（5cm まで）。端は、図面の外に出さない', () => {
    const { l, id } = line();
    expect(env(dragLineEnd(l, id, 13, 0, 5), id).w).toBe(215);
    expect(env(dragLineEnd(l, id, -199, 0), id).w).toBe(MIN_ENV_SIZE);
    expect(ends(env(dragLineEnd(l, id, 99999, 0), id)).end).toEqual([1440, 103]);
  });
  it('変わらないとき・線でないものは、同じレイアウトを返す', () => {
    const { l, id } = line();
    expect(dragLineEnd(l, id, 0, 0)).toBe(l);
    expect(dragLineEnd(l, id, 2, 1, 5)).toBe(l);
    const { l: r, id: rid } = free('rect');
    expect(dragLineEnd(r, rid, 50, 50)).toBe(r);
  });
});

describe('初期値の直し（保存されているデータを読むとき）', () => {
  const OLD_L_B: Composite = { id: 'cp-l-b', name: 'L字（逆）', members: [
    { partTypeId: 'pt-table', dx: 0, dy: 150, rot: 0 }, { partTypeId: 'pt-table', dx: 150, dy: 150, rot: 0 }, { partTypeId: 'pt-table', dx: 240, dy: 0, rot: 90 },
  ] };
  it('L字（逆）: Version 6.5 までの初期値のままの行だけ、鏡に映した形に直す。名前は、そのまま', () => {
    const fixed = fixSeedComposite({ ...OLD_L_B, name: '逆 L' });
    expect(fixed.members).toEqual(comp('cp-l-b').members);
    expect(fixed.name).toBe('逆 L');
  });
  it('L字（逆）: 利用者が並びを変えた行・ほかの組み合わせは、そのまま', () => {
    const edited: Composite = { ...OLD_L_B, members: OLD_L_B.members.map((m, i) => (i === 2 ? { ...m, dx: 250 } : m)) };
    expect(fixSeedComposite(edited)).toBe(edited);
    const fewer: Composite = { ...OLD_L_B, members: OLD_L_B.members.slice(0, 2) };
    expect(fixSeedComposite(fewer)).toBe(fewer);
    const other: Composite = { ...OLD_L_B, id: 'cp-mine' };
    expect(fixSeedComposite(other)).toBe(other);
    for (const c of defaultComposites()) expect(fixSeedComposite(c)).toBe(c);
  });
  it('POPパネル（小）: 表示名が空の、初期値のままの行だけ、表示名を「POP小」にする（図に、名前が出る）', () => {
    const pops = parts.find((p) => p.id === 'pt-pop-s')!;
    expect(pops.shortName).toBe('POP小');
    const old: PartType = { ...pops, shortName: '', unitCost: 500, stockQty: 3 };
    expect(fixSeedPartType(old)).toEqual({ ...old, shortName: 'POP小' });
    for (const keep of [{ ...old, name: 'POPパネル（小）改' }, { ...old, shortName: ' ' }, { ...old, shortName: 'P' }, { ...old, id: 'pt-mine' }, { ...old, category: 'other' as const }]) {
      expect(fixSeedPartType(keep)).toBe(keep);
    }
    for (const p of parts) expect(fixSeedPartType(p)).toBe(p);
  });
});

describe('レイアウトに置く画像（案件に持つ）', () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
  it('受け取るのは、JPEG・PNG の data URL（base64）だけ。ほかの場所を指す URL・SVG・大きすぎるものは、受け取らない', () => {
    expect([isImageSrc(PNG), isImageSrc(JPEG)]).toEqual([true, true]);
    for (const bad of ['https://example.com/a.png', 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', 'data:image/png;base64,@@@', 'data:text/html;base64,AAAA', '', null, 12, `data:image/png;base64,${'A'.repeat(IMG_HARD_MAX)}`]) {
      expect(isImageSrc(bad)).toBe(false);
    }
  });
  it('番号は、画像から決まる（同じ画像なら、同じ番号）', () => {
    expect(imageId(PNG)).toBe(imageId(PNG));
    expect(imageId(PNG)).not.toBe(imageId(JPEG));
  });
  it('読むときは、形の正しいものだけを残す（番号と画像が合わないもの・読めないものは、外す）。1 枚も残らなければ undefined', () => {
    const good = { [imageId(PNG)]: { src: PNG, w: 300.4, h: 200 } };
    expect(hydrateImages({ ...good, wrong: { src: JPEG, w: 10, h: 10 }, [imageId(JPEG)]: { src: JPEG, w: 0, h: 10 }, x: null, y: 'str' }))
      .toEqual({ [imageId(PNG)]: { src: PNG, w: 300, h: 200 } });
    for (const none of [undefined, null, [], 'x', {}, { a: { src: 'https://example.com/a.png', w: 1, h: 1 } }]) expect(hydrateImages(none)).toBeUndefined();
    expect(imagesSize(good)).toBe(PNG.length);
    expect(imagesSize(undefined)).toBe(0);
  });
});
