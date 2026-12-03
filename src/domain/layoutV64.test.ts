// Version 6.4（Issue #107・#109）で足した、レイアウトの操作。iPhone で、図を見たまま、直に操作するためのもの。
//   図の上で、右下のつまみを動かして、大きさを変える（dragSizeEnv）・広い範囲を覆うもの／備品より上に描くものの区別（isAreaEnv・isOverEnv）
// 守りたいこと: 左上の位置を変えない／角が、吸着の線にそろう／小さくしすぎない・図面の外に出さない／
//   線のもの（壁・入口・動線）は、長さだけが変わる／何も変わらない操作では、同じレイアウトを返す（「元に戻す」の履歴と、版を、進めない）
import { describe, expect, it } from 'vitest';
import { EnvKind, Layout } from '../types';
import { MIN_ENV_SIZE, addEnv, addPart, dragSizeEnv, emptyLayout, isAreaEnv, isOverEnv, updateEnv } from './layout';
import { defaultPartTypes } from './seed';

const KINDS: EnvKind[] = ['booth', 'passage', 'shop', 'wall', 'entrance', 'stairs', 'text', 'zone', 'flow', 'pillar', 'power', 'nogo'];

/** 周辺環境を 1 つ置いた図面（1440×1130）。位置・大きさは、box のとおり */
const withEnv = (kind: EnvKind, box: { x: number; y: number; w: number; h: number }): { l: Layout; id: string } => {
  const l0 = addEnv(emptyLayout(), kind);
  const id = l0.env[0].id;
  return { l: updateEnv(l0, id, box), id };
};
const env = (l: Layout, id: string) => l.env.find((e) => e.id === id)!;

describe('右下のつまみで、周辺環境の大きさを変える（dragSizeEnv）', () => {
  it('角を動かした分だけ、幅・奥行が変わる。左上の位置は、変わらない（吸着なし）', () => {
    const { l, id } = withEnv('zone', { x: 100, y: 200, w: 300, h: 200 });
    expect(env(dragSizeEnv(l, id, 50, 30), id)).toMatchObject({ x: 100, y: 200, w: 350, h: 230 });
    expect(env(dragSizeEnv(l, id, -120, -80), id)).toMatchObject({ x: 100, y: 200, w: 180, h: 120 });
  });
  it('吸着があれば、動かした角が、吸着の線にそろう（左上が、線の上に無くても）', () => {
    const { l, id } = withEnv('zone', { x: 102, y: 201, w: 300, h: 200 });      // 右下の角は (402, 401)
    const r = env(dragSizeEnv(l, id, 11, 13, 5), id);                            // (413, 414) → (415, 415)
    expect([r.x, r.y, r.x + r.w, r.y + r.h]).toEqual([102, 201, 415, 415]);
  });
  it('動かしていない向きの辺は、そのまま（吸着で、端数が丸められない）', () => {
    const { l, id } = withEnv('zone', { x: 100, y: 101, w: 300, h: 203 });
    expect(env(dragSizeEnv(l, id, 20, 0, 5), id)).toMatchObject({ w: 320, h: 203 });
    expect(env(dragSizeEnv(l, id, 0, 20, 5), id)).toMatchObject({ w: 300, h: 224 });   // 下の辺 304 → 324 → 325
  });
  it('小さくしすぎない（5cm まで）。図面の外にも出ない（図面の端まで）', () => {
    const { l, id } = withEnv('shop', { x: 1000, y: 900, w: 240, h: 150 });
    expect(env(dragSizeEnv(l, id, -5000, -5000, 5), id)).toMatchObject({ x: 1000, y: 900, w: MIN_ENV_SIZE, h: MIN_ENV_SIZE });
    expect(env(dragSizeEnv(l, id, 5000, 5000, 5), id)).toMatchObject({ x: 1000, y: 900, w: 1440 - 1000, h: 1130 - 900 });
  });
  it('壁・入口・動線の、細長いものは、長さだけが変わる（指のぶれで、太さが変わらない）', () => {
    const wall = withEnv('wall', { x: 100, y: 100, w: 600, h: 8 });
    expect(env(dragSizeEnv(wall.l, wall.id, 100, 40, 5), wall.id)).toMatchObject({ w: 700, h: 8 });
    const entrance = withEnv('entrance', { x: 100, y: 100, w: 12, h: 180 });       // 縦に長い
    expect(env(dragSizeEnv(entrance.l, entrance.id, 40, 100, 5), entrance.id)).toMatchObject({ w: 12, h: 280 });
    const flow = withEnv('flow', { x: 100, y: 100, w: 240, h: 40 });
    expect(env(dragSizeEnv(flow.l, flow.id, -40, 30, 5), flow.id)).toMatchObject({ w: 200, h: 40 });
  });
  it('壁でも、細長くない形（長い辺が、短い辺の 4 倍未満）なら、幅・奥行の両方が変わる', () => {
    const { l, id } = withEnv('wall', { x: 100, y: 100, w: 300, h: 100 });        // 3 倍
    expect(env(dragSizeEnv(l, id, 50, 50, 5), id)).toMatchObject({ w: 350, h: 150 });
    const just = withEnv('wall', { x: 100, y: 100, w: 400, h: 100 });             // ちょうど 4 倍 → 細長い
    expect(env(dragSizeEnv(just.l, just.id, 50, 50, 5), just.id)).toMatchObject({ w: 450, h: 100 });
  });
  it('通路・区画・店舗などは、細長くても、幅・奥行の両方が変わる（通路の幅を、図の上で直せる）', () => {
    const passage = withEnv('passage', { x: 100, y: 100, w: 600, h: 120 });        // 5 倍
    expect(env(dragSizeEnv(passage.l, passage.id, 100, 30, 5), passage.id)).toMatchObject({ w: 700, h: 150 });
    const zone = withEnv('zone', { x: 100, y: 100, w: 800, h: 100 });
    expect(env(dragSizeEnv(zone.l, zone.id, -100, 50, 5), zone.id)).toMatchObject({ w: 700, h: 150 });
  });
  it('何も変わらないとき・相手が無いときは、同じレイアウトを返す（履歴も、版も、進まない）', () => {
    const { l, id } = withEnv('zone', { x: 100, y: 200, w: 300, h: 200 });
    expect(dragSizeEnv(l, id, 0, 0, 5)).toBe(l);
    expect(dragSizeEnv(l, id, 1, 1, 5)).toBe(l);                                   // 吸着で、元の角に戻る
    expect(dragSizeEnv(l, 'no-such-id', 50, 50, 5)).toBe(l);
    const wall = withEnv('wall', { x: 100, y: 100, w: 600, h: 8 });
    expect(dragSizeEnv(wall.l, wall.id, 0, 80, 5)).toBe(wall.l);                   // 壁を、太さの向きにだけ動かした
  });
  it('変えていない辺は、そのまま（0.1cm にそろえ直さない・図面の端で切らない）', () => {
    // 図面（奥行 1130）の下の端から、太さがはみ出している壁。長さだけを変えても、太さは、はみ出したまま（8 → 4 に切られない）
    const over = withEnv('wall', { x: 100, y: 1126, w: 600, h: 8 });
    expect(env(over.l, over.id)).toMatchObject({ y: 1126, h: 8 });                 // 前提: はみ出した形で、置けている
    expect(env(dragSizeEnv(over.l, over.id, 100, 0, 5), over.id)).toMatchObject({ w: 700, h: 8 });
    expect(env(dragSizeEnv(over.l, over.id, 100, 3, 5), over.id)).toMatchObject({ w: 700, h: 8 });      // 細長い壁は、指がぶれても、太さは変わらない
    // 奥行に、0.1cm より細かい端数のある区画。横にだけ動かしても、奥行は、そのまま（200.25 → 200.3 に、そろえ直さない）
    const fine = withEnv('zone', { x: 100, y: 100, w: 300, h: 200.25 });
    expect(env(dragSizeEnv(fine.l, fine.id, 50, 0, 5), fine.id)).toMatchObject({ w: 350, h: 200.25 });
    // 図面の右の端から、はみ出している区画。縦にだけ動かしても、幅は、はみ出したまま
    const wide = withEnv('zone', { x: 1300, y: 100, w: 300, h: 200 });
    expect(env(dragSizeEnv(wide.l, wide.id, 0, 50, 5), wide.id)).toMatchObject({ w: 300, h: 250 });
  });
  it('ほかの周辺環境・備品は、変えない', () => {
    const a = withEnv('zone', { x: 100, y: 200, w: 300, h: 200 });
    const table = defaultPartTypes().find((p) => p.id === 'pt-table')!;
    const l = addPart(addEnv(a.l, 'pillar'), table);
    const r = dragSizeEnv(l, a.id, 50, 50, 5);
    expect(r.items).toBe(l.items);
    expect(r.env.filter((e) => e.id !== a.id)).toEqual(l.env.filter((e) => e.id !== a.id));
    expect(r.env.map((e) => e.id)).toEqual(l.env.map((e) => e.id));                // 並び順（重なりの順）も、そのまま
  });
});

describe('図の上で触れたときの扱いを決める区別', () => {
  it('広い範囲を覆い、その上に備品を置くもの（isAreaEnv）は、会場区画・通路・区画だけ（「パーツ配置」の間は、図の上で選ばない）', () => {
    expect(KINDS.filter(isAreaEnv)).toEqual(['booth', 'passage', 'zone']);
  });
  it('備品より上に描くもの（isOverEnv）は、動線・柱・電源・設置不可だけ', () => {
    expect(KINDS.filter(isOverEnv)).toEqual(['flow', 'pillar', 'power', 'nogo']);
  });
  it('広い範囲を覆うものは、備品より下に描く（備品より上に描くものとは、重ならない。上に描くもの＝動線・柱など＝は、「パーツ配置」の間も、図の上で選べる）', () => {
    expect(KINDS.filter((k) => isAreaEnv(k) && isOverEnv(k))).toEqual([]);
  });
});
