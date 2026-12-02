// Version 6.3（Issue #107）で足した、レイアウトの操作。iPhone で、「＋」の連打・層の切り替え・縦スクロールを減らすためのもの。
//   大きさを数値で決める（sizeEnv）・足したものを見つける（addedIn。足した直後に、それを選ぶ）
// 守りたいこと: 打った値のとおりになる／図面の外に出さない／0 以下にしない／もう一方の辺・位置・ほかの要素を変えない／
//   何も変わらない操作では、同じレイアウトを返す（「元に戻す」の履歴と、版を、進めない）
import { describe, expect, it } from 'vitest';
import { Layout } from '../types';
import { MIN_TYPED_ENV_SIZE, addComposite, addEnv, addPart, addedIn, emptyLayout, sizeEnv, updateEnv } from './layout';
import { defaultComposites, defaultPartTypes } from './seed';

const parts = defaultPartTypes();
const T = parts.find((p) => p.id === 'pt-table')!;
const L = defaultComposites()[0];

/** 通路（初期値 600×120）を 1 つ置いた図面（1440×1130）。位置は (x, y) */
const withPassage = (x = 40, y = 40): { l: Layout; id: string } => {
  const l0 = addEnv(emptyLayout(), 'passage');
  const id = l0.env[0].id;
  return { l: updateEnv(l0, id, { x, y }), id };
};
const env = (l: Layout, id: string) => l.env.find((e) => e.id === id)!;

describe('周辺環境の大きさを、数値で決める（sizeEnv）', () => {
  it('打った値のとおりになる（幅 600 → 1000。「＋」5cm を 80 回押すのと同じ結果）。奥行・位置は、変わらない', () => {
    const { l, id } = withPassage();
    const r = sizeEnv(l, id, { w: 1000 });
    expect(env(r, id)).toMatchObject({ x: 40, y: 40, w: 1000, h: 120 });
  });
  it('奥行だけ・幅と奥行の両方も、決められる', () => {
    const { l, id } = withPassage();
    expect(env(sizeEnv(l, id, { h: 200 }), id)).toMatchObject({ w: 600, h: 200 });
    expect(env(sizeEnv(l, id, { w: 300, h: 80 }), id)).toMatchObject({ w: 300, h: 80 });
  });
  it('図面の外には出さない（左上はそのままで、図面の端までに収める）', () => {
    const { l, id } = withPassage(40, 1000);
    const r = sizeEnv(l, id, { w: 5000, h: 5000 });
    expect(env(r, id)).toMatchObject({ x: 40, y: 1000, w: 1440 - 40, h: 1130 - 1000 });
  });
  it('左上が 0 なら、図面いっぱいの幅にできる', () => {
    const { l, id } = withPassage(0, 0);
    expect(env(sizeEnv(l, id, { w: 1440 }), id).w).toBe(1440);
  });
  it('細いもの（壁の太さ 3cm など）も、打った値のとおりになる。0 以下・マイナスは、1cm にする', () => {
    const { l, id } = withPassage();
    expect(env(sizeEnv(l, id, { h: 3 }), id).h).toBe(3);
    expect(env(sizeEnv(l, id, { h: 0 }), id).h).toBe(MIN_TYPED_ENV_SIZE);
    expect(env(sizeEnv(l, id, { w: -50 }), id).w).toBe(MIN_TYPED_ENV_SIZE);
  });
  it('小数は、0.1cm 単位にそろえる', () => {
    const { l, id } = withPassage();
    expect(env(sizeEnv(l, id, { w: 120.26 }), id).w).toBe(120.3);
  });
  it('数として読めない値・指定しなかった辺は、そのまま', () => {
    const { l, id } = withPassage();
    expect(sizeEnv(l, id, { w: Number.NaN })).toBe(l);
    expect(sizeEnv(l, id, { w: Number.POSITIVE_INFINITY })).toBe(l);
    expect(sizeEnv(l, id, {})).toBe(l);
  });
  it('変わらないとき（同じ値・無い ID）は、同じレイアウトを返す', () => {
    const { l, id } = withPassage();
    expect(sizeEnv(l, id, { w: 600, h: 120 })).toBe(l);
    expect(sizeEnv(l, 'no-such-id', { w: 100 })).toBe(l);
  });
  it('ほかの要素・パーツは、変えない', () => {
    const { l: l0, id } = withPassage();
    const l1 = addPart(addEnv(l0, 'wall'), T);
    const other = l1.env.find((e) => e.id !== id)!;
    const r = sizeEnv(l1, id, { w: 900 });
    expect(env(r, other.id)).toEqual(other);
    expect(r.items).toEqual(l1.items);
  });
  it('左上が、図面の端・外にあるもの（下の表で、位置を直に打ったもの）は、打った値のとおりにする（1cm に、つぶさない）', () => {
    const { l, id } = withPassage(1500, 40);
    expect(env(sizeEnv(l, id, { w: 300 }), id).w).toBe(300);
    const edge = withPassage(1440, 40);
    expect(env(sizeEnv(edge.l, edge.id, { w: 300 }), edge.id).w).toBe(300);
  });
});

describe('足したものを見つける（addedIn）', () => {
  it('パーツを 1 つ足すと、その 1 つ', () => {
    const l0 = addPart(emptyLayout(), T);
    const l1 = addPart(l0, T);
    const a = addedIn(l0, l1);
    expect(a.itemIds).toEqual([l1.items[1].id]);
    expect(a.envId).toBeNull();
  });
  it('組み合わせ配置を足すと、その全部（並び順のまま）', () => {
    const l0 = addPart(emptyLayout(), T);
    const l1 = addComposite(l0, L, parts);
    expect(addedIn(l0, l1).itemIds).toEqual(l1.items.slice(1).map((i) => i.id));
    expect(addedIn(l0, l1).itemIds.length).toBe(L.members.length);
  });
  it('周辺環境を足すと、その 1 つ（区画は、並びの途中に入るが、見つけられる）', () => {
    const l0 = addEnv(addEnv(emptyLayout(), 'booth'), 'text');
    const l1 = addEnv(l0, 'zone');
    const zone = l1.env.find((e) => e.kind === 'zone')!;
    expect(l1.env[l1.env.length - 1].kind).toBe('text');       // 区画は、最後ではなく、会場区画のすぐ後ろに入る
    expect(addedIn(l0, l1)).toEqual({ itemIds: [], envId: zone.id });
  });
  it('何も足していなければ、空', () => {
    const l0 = addPart(emptyLayout(), T);
    expect(addedIn(l0, l0)).toEqual({ itemIds: [], envId: null });
  });
});
