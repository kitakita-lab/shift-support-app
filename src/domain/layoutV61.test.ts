// Version 6.1 で足した、レイアウトの操作（スマホで、数値を打たずに直すためのもの）。
//   まとめて回す・複製・周辺環境の複製と大きさの増減・見えている範囲の中心に置く・区画を中身ごと動かす
// 守りたいこと: 図面の外に出さない／グループのまとまりと番号を保つ／元のものを変えない／4 回まわすと元に戻る／
//   何も変わらない操作では、同じレイアウトを返す（「元に戻す」の履歴と、版を、進めない）
import { describe, expect, it } from 'vitest';
import { Layout, PlacedItem } from '../types';
import {
  MIN_ENV_SIZE, addComposite, addEnv, addPart, bbox, buildLabels, duplicateEnv, duplicateItems, emptyLayout, itemSize, moveEnv, moveZoneWithContents, resizeEnv,
  rotateItems, updateEnv, zoneContents,
} from './layout';
import { defaultComposites, defaultPartTypes } from './seed';

const parts = defaultPartTypes();
const part = (id: string) => parts.find((p) => p.id === id)!;
const T = part('pt-table'), CH = part('pt-chair');
const L = defaultComposites()[0];
const place = (l: Layout, id: string, x: number, y: number): Layout => ({ ...l, items: l.items.map((i) => (i.id === id ? { ...i, x, y } : i)) });
const inside = (l: Layout) => {
  for (const i of l.items) {
    const s = itemSize(i, parts.find((p) => p.id === i.partTypeId));
    expect(i.x).toBeGreaterThanOrEqual(0);
    expect(i.y).toBeGreaterThanOrEqual(0);
    expect(i.x + s.w).toBeLessThanOrEqual(l.width);
    expect(i.y + s.h).toBeLessThanOrEqual(l.height);
  }
};
const shape = (items: PlacedItem[]) => items.map((i) => [i.x, i.y, i.rot]);

describe('まとめて回す（rotateItems）', () => {
  const base = (() => { let l = addComposite(emptyLayout(2000, 2000), L, parts); l = { ...l, items: l.items.map((i) => ({ ...i, x: i.x + 800, y: i.y + 800 })) }; return l; })();
  const ids = base.items.map((i) => i.id);
  it('L 字を回すと、全体の外接矩形の中心は動かず、向きが変わる（横 2 台＋縦 1 台 → 縦 2 台＋横 1 台）', () => {
    const r = rotateItems(base, ids, parts);
    const b0 = bbox(base.items, parts), b1 = bbox(r.items, parts);
    expect([b1.x + b1.w / 2, b1.y + b1.h / 2]).toEqual([b0.x + b0.w / 2, b0.y + b0.h / 2]);
    expect([b1.w, b1.h]).toEqual([b0.h, b0.w]);
    expect(r.items.map((i) => i.rot)).toEqual([90, 90, 0]);
    expect(buildLabels(r, parts).groups[0].subtitle).toBe('横1台＋縦2台');
  });
  it('4 回まわすと、元の配置に戻る', () => {
    let l = base;
    for (let i = 0; i < 4; i++) l = rotateItems(l, ids, parts);
    expect(shape(l.items)).toEqual(shape(base.items));
  });
  it('回転であって、裏返しではない（L 字の向きが、鏡写しにならない）。時計回りに回る', () => {
    const centers = (l: Layout) => l.items.map((i) => { const z = itemSize(i, T); return { x: i.x + z.w / 2, y: i.y + z.h / 2 }; });
    // 3 台の中心の並び方（右回りか左回りか）は、回転では変わらず、裏返しでは逆になる
    const turn = (l: Layout) => { const [p, q, r] = centers(l); return Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)); };
    const r = rotateItems(base, ids, parts);
    expect(turn(base)).not.toBe(0);
    expect(turn(r)).toBe(turn(base));
    // 時計回り: 左上にあった 1 台目は、右上へ行く
    const b0 = bbox(base.items, parts), c0 = centers(base)[0], c1 = centers(r)[0];
    const cx = b0.x + b0.w / 2, cy = b0.y + b0.h / 2;
    expect([c0.x < cx, c0.y < cy]).toEqual([true, true]);
    expect([c1.x > cx, c1.y < cy]).toEqual([true, true]);
  });
  it('回したあとも、台どうしは重ならず、つながったまま（L 字の形を保つ）', () => {
    const r = rotateItems(base, ids, parts);
    const rects = r.items.map((i) => ({ ...i, ...itemSize(i, T) }));
    for (let a = 0; a < rects.length; a++) for (let b = a + 1; b < rects.length; b++) {
      const ox = Math.min(rects[a].x + rects[a].w, rects[b].x + rects[b].w) - Math.max(rects[a].x, rects[b].x);
      const oy = Math.min(rects[a].y + rects[a].h, rects[b].y + rects[b].h) - Math.max(rects[a].y, rects[b].y);
      expect(ox > 0.01 && oy > 0.01).toBe(false);
    }
    const b = bbox(r.items, parts);
    expect(b.w * b.h).toBeLessThan(300 * 210 + 1);                  // ばらけていない（外接矩形は、元の 300×210 を回した大きさ）
  });
  it('図面の端で回して、外に出るときは、まとめて中に寄せる', () => {
    let l = addComposite(emptyLayout(400, 1000), L, parts);
    l = { ...l, items: l.items.map((i) => ({ ...i, x: i.x - 30 + 100, y: i.y - 30 })) };     // 上端・右端ぎりぎり
    const r = rotateItems(l, l.items.map((i) => i.id), parts);
    inside(r);
  });
  it('回した形が、図面に入らない（図面より長い）ときは、回さない（外に出さない。同じレイアウトを返す）', () => {
    // 150×60 のテーブル 8 台を、横 1 列のグループにする（1200×60）。図面は 1440×1130 なので、縦にすると（60×1200）入らない
    const row: Layout = {
      ...emptyLayout(1440, 1130),
      items: Array.from({ length: 8 }, (_, i) => ({ id: `r${i}`, partTypeId: T.id, x: i * 150, y: 0, rot: 0 as const, groupId: 'g' })),
      groups: [{ id: 'g', name: '列' }],
    };
    expect(rotateItems(row, row.items.map((i) => i.id), parts)).toBe(row);
    // 入る大きさ（7 台＝1050）なら、回る
    const seven = { ...row, items: row.items.slice(0, 7) };
    const r = rotateItems(seven, seven.items.map((i) => i.id), parts);
    expect(r).not.toBe(seven);
    inside(r);
  });
  it('選んでいないパーツは動かない。1 個だけなら、その場で回る', () => {
    const withChair = addPart(base, CH);
    const chair = withChair.items[withChair.items.length - 1];
    const r = rotateItems(withChair, ids, parts);
    expect(r.items.find((i) => i.id === chair.id)).toEqual(chair);
    const one = rotateItems(base, [ids[0]], parts);
    expect(one.items[0].rot).toBe(90);
    expect(one.items.slice(1)).toEqual(base.items.slice(1));
    expect(rotateItems(base, [], parts)).toBe(base);
    expect(rotateItems(base, ['無い ID'], parts)).toBe(base);
  });
});

describe('パーツの複製（duplicateItems）', () => {
  it('1 個を複製すると、右隣に、同じ種類・向き・表示名のものが増える。元は変わらない', () => {
    let l = addPart(emptyLayout(1000, 800), T);
    l = { ...place(l, l.items[0].id, 100, 100), items: [{ ...l.items[0], x: 100, y: 100, rot: 90, label: '受付' }] };
    const r = duplicateItems(l, [l.items[0].id], parts);
    expect(r.layout.items).toHaveLength(2);
    expect(r.layout.items[0]).toEqual(l.items[0]);
    const copy = r.layout.items[1];
    expect(r.ids).toEqual([copy.id]);
    expect(copy.id).not.toBe(l.items[0].id);
    expect([copy.partTypeId, copy.rot, copy.label, copy.x, copy.y]).toEqual([T.id, 90, '受付', 100 + 60 + 10, 100]);
  });
  it('右に入らなければ下に、下にも入らなければ左・上に置く（元のものの真上に、ぴったり重ねない）。図面の中に置く', () => {
    const at = (x: number, y: number, w: number, h: number) => {
      let l = addPart(emptyLayout(w, h), T);
      l = place(l, l.items[0].id, x, y);
      const r = duplicateItems(l, [l.items[0].id], parts);
      inside(r.layout);
      return [r.layout.items[1].x, r.layout.items[1].y];
    };
    expect(at(800, 100, 1000, 800)).toEqual([800, 170]);          // 右に入らない → 下
    expect(at(800, 700, 1000, 800)).toEqual([640, 700]);          // 下にも入らない → 左
    expect(at(100, 700, 250, 800)).toEqual([100, 630]);           // 左にも入らない → 上
    expect(at(850, 740, 1000, 800)).toEqual([690, 740]);          // 図面の右下の角 → 左（真上に重ねない）
    expect(at(50, 40, 200, 100)).toEqual([30, 20]);               // 四方のどこにも入らない → 入る範囲で、少し斜め（右下が端なので、左上へ）
    expect(at(0, 0, 150, 60)).toEqual([0, 0]);                    // どこにも動かせない（図面がパーツと同じ大きさ）→ 同じ場所
  });
  it('複製の ID は、元のパーツ（レイアウトでの並び順）と同じ順で返る（複製のあとで、同じ 1 台を選べるように）', () => {
    const l = addComposite(emptyLayout(2000, 1500), L, parts);
    const r = duplicateItems(l, [l.items[2].id, l.items[0].id, l.items[1].id], parts);          // 選んだ順は、ばらばら
    const copies = r.ids.map((id) => r.layout.items.find((i) => i.id === id)!);
    const d = { x: copies[0].x - l.items[0].x, y: copies[0].y - l.items[0].y };
    expect(copies.map((c, k) => [c.x - l.items[k].x, c.y - l.items[k].y, c.rot])).toEqual(l.items.map((i) => [d.x, d.y, i.rot]));
  });
  it('グループをまるごと複製すると、新しいグループになり、番号が続く（L字② ②-1〜②-3）', () => {
    const l = addComposite(emptyLayout(2000, 1500), L, parts);
    const r = duplicateItems(l, l.items.map((i) => i.id), parts);
    expect(r.layout.groups).toHaveLength(2);
    expect(r.layout.groups[1].name).toBe('L字');
    expect(r.layout.groups[1].id).not.toBe(l.groups[0].id);
    const copies = r.layout.items.slice(3);
    expect(new Set(copies.map((i) => i.groupId))).toEqual(new Set([r.layout.groups[1].id]));
    const labels = buildLabels(r.layout, parts);
    expect(labels.groups.map((g) => g.title)).toEqual(['L字①', 'L字②']);
    expect(copies.map((i) => labels.items.get(i.id))).toEqual(['②-1', '②-2', '②-3']);
    // 形は同じで、右隣に並ぶ
    const b0 = bbox(l.items, parts), b1 = bbox(copies, parts);
    expect([b1.w, b1.h, b1.x, b1.y]).toEqual([b0.w, b0.h, b0.x + b0.w + 10, b0.y]);
  });
  it('グループの一部だけを複製したときは、グループに入れない（元のグループの台数を変えない）', () => {
    const l = addComposite(emptyLayout(2000, 1500), L, parts);
    const r = duplicateItems(l, [l.items[0].id], parts);
    expect(r.layout.groups).toHaveLength(1);
    expect(r.layout.items[3].groupId).toBeUndefined();
    expect(buildLabels(r.layout, parts).groups[0].subtitle).toBe('横2台＋縦1台');
  });
  it('選んだものが無ければ、何も変えない', () => {
    const l = addPart(emptyLayout(), T);
    expect(duplicateItems(l, [], parts)).toEqual({ layout: l, ids: [] });
    expect(duplicateItems(l, ['無い ID'], parts).layout).toBe(l);
  });
});

describe('周辺環境の複製と、大きさの増減', () => {
  const zone = (() => { let l = addEnv({ ...emptyLayout(1000, 800), env: [{ id: 'b', kind: 'booth', x: 0, y: 0, w: 1000, h: 800, label: '' }, { id: 't', kind: 'text', x: 10, y: 10, w: 100, h: 30, label: '文字' }] }, 'zone'); l = updateEnv(l, l.env[1].id, { x: 100, y: 100, w: 300, h: 200, label: '区画A', sublabel: '運営', tone: 'pink' }); return l; })();
  const zid = zone.env[1].id;
  it('区画を複製すると、同じ名前・色・大きさの区画が右隣に増え、元の区画のすぐ後ろ（文字より奥）に入る', () => {
    const r = duplicateEnv(zone, zid);
    expect(r.layout.env.map((e) => e.kind)).toEqual(['booth', 'zone', 'zone', 'text']);
    const copy = r.layout.env.find((e) => e.id === r.id)!;
    expect(copy).toMatchObject({ kind: 'zone', label: '区画A', sublabel: '運営', tone: 'pink', w: 300, h: 200, x: 410, y: 100 });
    expect(r.layout.env.find((e) => e.id === zid)).toEqual(zone.env[1]);
  });
  it('複製は、図面の中に置く。無い ID なら、何も変えない', () => {
    const edge = updateEnv(zone, zid, { x: 650, y: 550 });
    const r = duplicateEnv(edge, zid);
    const copy = r.layout.env.find((e) => e.id === r.id)!;
    expect(copy.x + copy.w).toBeLessThanOrEqual(1000);
    expect(copy.y + copy.h).toBeLessThanOrEqual(800);
    expect(duplicateEnv(zone, '無い ID')).toEqual({ layout: zone, id: null });
  });
  it('大きさは、左上を動かさずに増減する。小さくなりすぎず、図面の外にも出ない', () => {
    const get = (l: Layout) => { const e = l.env.find((x) => x.id === zid)!; return [e.x, e.y, e.w, e.h]; };
    expect(get(resizeEnv(zone, zid, 50, 0))).toEqual([100, 100, 350, 200]);
    expect(get(resizeEnv(zone, zid, 0, -50))).toEqual([100, 100, 300, 150]);
    expect(get(resizeEnv(zone, zid, -9999, -9999))).toEqual([100, 100, MIN_ENV_SIZE, MIN_ENV_SIZE]);
    expect(get(resizeEnv(zone, zid, 9999, 9999))).toEqual([100, 100, 900, 700]);
    expect(resizeEnv(zone, zid, 0, 0)).toBe(zone);
    expect(resizeEnv(zone, '無い ID', 50, 50)).toBe(zone);
  });
  it('変えるのは、増減を指定した辺だけ（太さ 3cm の壁の幅を変えても、太さは 3cm のまま。はみ出している辺も、指定しなければ、そのまま）', () => {
    const wall: Layout = { ...emptyLayout(1000, 800), env: [{ id: 'w', kind: 'wall', x: 100, y: 100, w: 600, h: 3, label: '' }, { id: 'big', kind: 'text', x: 100, y: 100, w: 2000, h: 30, label: '長い' }] };
    const get = (l: Layout, id: string) => { const e = l.env.find((x) => x.id === id)!; return [e.w, e.h]; };
    expect(get(resizeEnv(wall, 'w', 5, 0), 'w')).toEqual([605, 3]);
    expect(get(resizeEnv(wall, 'w', 0, 5), 'w')).toEqual([600, 8]);
    expect(get(resizeEnv(wall, 'big', 0, 5), 'big')).toEqual([2000, 35]);
    expect(get(resizeEnv(wall, 'big', 5, 0), 'big')).toEqual([900, 30]);          // 幅を指定したときは、図面の中に収める
    // 下限（5cm）より細い辺を、さらに細くしようとしても、太らせない（そのまま＝同じレイアウト）
    expect(resizeEnv(wall, 'w', 0, -5)).toBe(wall);
    expect(get(resizeEnv(wall, 'w', -700, 0), 'w')).toEqual([MIN_ENV_SIZE, 3]);
  });
  it('変わらないとき（下限・図面の端）は、同じレイアウトを返す（「元に戻す」の履歴と、版を、進めない）', () => {
    const max = resizeEnv(zone, zid, 9999, 9999);
    expect(resizeEnv(max, zid, 50, 0)).toBe(max);
    expect(resizeEnv(max, zid, 0, 50)).toBe(max);
    const min = resizeEnv(zone, zid, -9999, -9999);
    expect(resizeEnv(min, zid, -5, 0)).toBe(min);
    expect(resizeEnv(min, zid, 5, 0)).not.toBe(min);
    // 位置も同じ: 図面の端にあるものを、外へ動かそうとしても、同じレイアウト
    const corner = updateEnv(zone, zid, { x: 0, y: 0 });
    expect(moveEnv(corner, zid, -5, 0)).toBe(corner);
    expect(moveEnv(corner, zid, 0, -50)).toBe(corner);
    expect(moveEnv(corner, zid, 5, 0)).not.toBe(corner);
    expect(moveEnv(corner, '無い ID', 5, 5)).toBe(corner);
  });
});

describe('見えている範囲の中心に置く（拡大表示している間）', () => {
  it('パーツ: 指定した点が、パーツの中心になる。続けて足すと、少しずつずれる。図面の外には出ない', () => {
    const l = addPart(emptyLayout(1000, 800), T, { x: 500, y: 400 });
    expect([l.items[0].x, l.items[0].y]).toEqual([425, 370]);
    const l2 = addPart(l, T, { x: 500, y: 400 });
    expect([l2.items[1].x, l2.items[1].y]).toEqual([445, 390]);
    inside(addPart(emptyLayout(1000, 800), T, { x: 99999, y: -99999 }));
  });
  it('同じ点に続けて足しても、ぴったり重ならない（組み合わせ配置・周辺環境も）。初めの 1 つは、ちょうど中心', () => {
    const at = { x: 1000, y: 700 };
    let l = addComposite(emptyLayout(2000, 1500), L, parts, at);
    l = addComposite(l, L, parts, at);
    l = addComposite(l, L, parts, at);
    const tops = l.groups.map((g) => { const b = bbox(l.items.filter((i) => i.groupId === g.id), parts); return `${b.x},${b.y}`; });
    expect(new Set(tops).size).toBe(3);
    let e = addEnv(emptyLayout(2000, 1500), 'pillar', at);
    expect(e.env[0]).toMatchObject({ x: at.x - e.env[0].w / 2, y: at.y - e.env[0].h / 2 });
    e = addEnv(addEnv(e, 'pillar', at), 'pillar', at);
    expect(new Set(e.env.map((x) => `${x.x},${x.y}`)).size).toBe(3);
    // 途中のものを動かして、中心が空けば、次は、また中心に置く
    const moved = { ...e, env: e.env.map((x, i) => (i === 0 ? { ...x, x: 0, y: 0 } : x)) };
    const again = addEnv(moved, 'pillar', at);
    expect(again.env[again.env.length - 1]).toMatchObject({ x: at.x - 30, y: at.y - 30 });
  });
  it('大きく拡大している（見えている範囲が狭い）ときは、ずらす幅を狭めて、続けて足したものも、見えている範囲の中に置く', () => {
    // 8 倍: 見えている範囲は 180×157.5cm。その中心に、40×40 の椅子を 6 脚
    const view = { x: 630, y: 451, w: 180, h: 157.5 };
    const at = { x: view.x + view.w / 2, y: view.y + view.h / 2, spread: Math.min(view.w, view.h) / 4 };
    let l = emptyLayout(1440, 1130);
    for (let i = 0; i < 6; i++) l = addPart(l, CH, at);
    expect(new Set(l.items.map((i) => `${i.x},${i.y}`)).size).toBe(6);
    for (const i of l.items) {
      expect(i.x).toBeGreaterThanOrEqual(view.x);
      expect(i.y).toBeGreaterThanOrEqual(view.y);
      expect(i.x + 40).toBeLessThanOrEqual(view.x + view.w);
      expect(i.y + 40).toBeLessThanOrEqual(view.y + view.h);
    }
    // 幅を渡さなければ、20cm ずつ（6 脚目は、中心から 100cm 先）
    let wide = emptyLayout(1440, 1130);
    for (let i = 0; i < 6; i++) wide = addPart(wide, CH, { x: at.x, y: at.y });
    expect(wide.items[5].x - wide.items[0].x).toBe(100);
    // 7 つ目からは、逆向き（左上）にずらす。11 か所まで、重ならず、見えている範囲の中
    for (let i = 0; i < 5; i++) l = addPart(l, CH, at);
    expect(new Set(l.items.map((i) => `${i.x},${i.y}`)).size).toBe(11);
    expect(Math.min(...l.items.map((i) => i.x))).toBeGreaterThanOrEqual(view.x);
    expect(Math.min(...l.items.map((i) => i.y))).toBeGreaterThanOrEqual(view.y);
  });
  it('図面の右下の角（右下へずらしても、同じ所に収め直される所）に続けて足しても、ぴったり重ならない（内側へずらす）', () => {
    const at = { x: 5000, y: 5000 };          // 図面（1440×1130）の外。置く位置は、角に収める
    let l = addEnv(emptyLayout(1440, 1130), 'pillar', at);
    expect(l.env[0]).toMatchObject({ x: 1440 - l.env[0].w, y: 1130 - l.env[0].h });
    l = addEnv(addEnv(l, 'pillar', at), 'pillar', at);
    expect(new Set(l.env.map((e) => `${e.x},${e.y}`)).size).toBe(3);
    for (const e of l.env) { expect(e.x + e.w).toBeLessThanOrEqual(1440); expect(e.y + e.h).toBeLessThanOrEqual(1130); }
    let p = emptyLayout(1440, 1130);
    for (let i = 0; i < 3; i++) p = addPart(p, T, at);
    expect(new Set(p.items.map((i) => `${i.x},${i.y}`)).size).toBe(3);
    inside(p);
  });
  it('点を指定しなければ、これまでどおりの位置（会場区画の左上から）に置く', () => {
    expect(addPart(emptyLayout(), T).items[0]).toMatchObject({ x: 30, y: 30 });
    expect(addComposite(emptyLayout(), L, parts).items.map((i) => [i.x, i.y])).toEqual([[30, 30], [180, 30], [30, 90]]);
  });
  it('組み合わせ配置: 全体の中心を、指定した点に合わせる', () => {
    const l = addComposite(emptyLayout(2000, 2000), L, parts, { x: 1000, y: 1000 });
    const b = bbox(l.items, parts);
    expect([b.x + b.w / 2, b.y + b.h / 2]).toEqual([1000, 1000]);
    inside(addComposite(emptyLayout(400, 300), L, parts, { x: 0, y: 0 }));
  });
  it('周辺環境: 指定した点が中心になる。区画は、これまでどおり会場区画のすぐ後ろに入る', () => {
    const base: Layout = { ...emptyLayout(2000, 1500), env: [{ id: 'b', kind: 'booth', x: 0, y: 0, w: 2000, h: 1500, label: '' }, { id: 't', kind: 'text', x: 0, y: 0, w: 100, h: 30, label: '文字' }] };
    const l = addEnv(base, 'zone', { x: 1000, y: 700 });
    expect(l.env.map((e) => e.kind)).toEqual(['booth', 'zone', 'text']);
    expect(l.env[1]).toMatchObject({ x: 1000 - 180, y: 700 - 150, w: 360, h: 300 });
  });
});

describe('区画を、中のパーツ・動線ごと動かす（寸法が分かって、区画の位置を直すとき）', () => {
  // 区画 Z（200,200 から 600×400）。中に: テーブル a・L 字（グループ）・動線 f。外に: テーブル b・動線 g。区画の中に、会場のもの（入口・柱）
  const base = (): Layout => {
    let l: Layout = {
      ...emptyLayout(2000, 1500),
      env: [
        { id: 'booth', kind: 'booth', x: 0, y: 0, w: 2000, h: 1500, label: '' },
        { id: 'Z', kind: 'zone', x: 200, y: 200, w: 600, h: 400, label: '区画' },
        { id: 'f', kind: 'flow', x: 300, y: 500, w: 100, h: 40, label: '', dir: 'right' },
        { id: 'g', kind: 'flow', x: 1000, y: 500, w: 100, h: 40, label: '', dir: 'right' },
        { id: 'ent', kind: 'entrance', x: 400, y: 594, w: 120, h: 12, label: '入口', dir: 'up' },
        { id: 'pil', kind: 'pillar', x: 500, y: 300, w: 60, h: 60, label: '' },
      ],
      items: [
        { id: 'a', partTypeId: T.id, x: 250, y: 250, rot: 0 },
        { id: 'b', partTypeId: T.id, x: 1200, y: 250, rot: 0 },
        // 区画の左上の角をまたぐテーブル（中心は、区画の外）
        { id: 'c', partTypeId: T.id, x: 100, y: 180, rot: 0 },
      ],
    };
    l = addComposite(l, L, parts, { x: 600, y: 400 });
    return l;
  };
  const groupIds = (l: Layout) => l.items.filter((i) => i.groupId).map((i) => i.id);
  const pos = (l: Layout, ids: string[]) => ids.map((id) => { const i = l.items.find((x) => x.id === id)!; return [i.x, i.y]; });
  it('中にあるもの: 中心が区画の中にあるパーツ・動線。グループは、まとまりの中心で決める。会場のもの（入口・柱）は含めない', () => {
    const l = base();
    const c = zoneContents(l, 'Z', parts);
    expect(c.itemIds.sort()).toEqual(['a', ...groupIds(l)].sort());
    expect(c.envIds).toEqual(['f']);
    expect(zoneContents(l, 'booth', parts)).toEqual({ itemIds: [], envIds: [] });       // 区画でないものには、中身は無い
    expect(zoneContents(l, '無い ID', parts)).toEqual({ itemIds: [], envIds: [] });
  });
  it('グループは、一部が区画の外にはみ出していても、まとまりの中心が中にあれば、グループごと動く（崩さない）', () => {
    let l = base();
    const ids = groupIds(l);
    // L 字を、区画の右端にかかる位置へ（中心は、区画の中）
    const b0 = bbox(l.items.filter((i) => ids.includes(i.id)), parts);
    const shift = 780 - (b0.x + b0.w / 2);
    l = { ...l, items: l.items.map((i) => (ids.includes(i.id) ? { ...i, x: i.x + shift } : i)) };
    expect(zoneContents(l, 'Z', parts).itemIds).toEqual(expect.arrayContaining(ids));
    const far = { ...l, items: l.items.map((i) => (ids.includes(i.id) ? { ...i, x: i.x + 100 } : i)) };
    for (const id of ids) expect(zoneContents(far, 'Z', parts).itemIds).not.toContain(id);
  });
  it('区画を動かすと、中のパーツ・動線が、同じ量だけ動く（相対位置を保つ）。外のもの・会場のものは動かない', () => {
    const l = base();
    const ids = ['a', ...groupIds(l)];
    const m = moveZoneWithContents(l, 'Z', 130, -70, parts, 0);
    expect(m.env.find((e) => e.id === 'Z')).toMatchObject({ x: 330, y: 130 });
    expect(pos(m, ids)).toEqual(pos(l, ids).map(([x, y]) => [x + 130, y - 70]));
    expect(m.env.find((e) => e.id === 'f')).toMatchObject({ x: 430, y: 430 });
    expect(pos(m, ['b', 'c'])).toEqual(pos(l, ['b', 'c']));
    for (const id of ['g', 'ent', 'pil', 'booth']) expect(m.env.find((e) => e.id === id)).toEqual(l.env.find((e) => e.id === id));
    // パーツの大きさ・向き・グループは、変わらない
    expect(m.items.map((i) => [i.id, i.partTypeId, i.rot, i.groupId])).toEqual(l.items.map((i) => [i.id, i.partTypeId, i.rot, i.groupId]));
    expect(m.groups).toEqual(l.groups);
  });
  it('区画が図面の端で止まったら、中身も、区画が実際に動いた量だけ動く。吸着も、区画に合わせる', () => {
    const l = base();
    const m = moveZoneWithContents(l, 'Z', -5000, 0, parts, 0);          // 左端で止まる（200 だけ動く）
    expect(m.env.find((e) => e.id === 'Z')!.x).toBe(0);
    expect(pos(m, ['a'])).toEqual([[50, 250]]);
    const s = moveZoneWithContents(l, 'Z', 23, 0, parts, 50);            // 50cm に吸着 → 区画は 200 のまま＝動かない
    expect(s).toBe(l);
    const s2 = moveZoneWithContents(l, 'Z', 30, 0, parts, 50);           // 250 に吸着 → 50 動く
    expect(pos(s2, ['a'])).toEqual([[300, 250]]);
  });
  it('中身が、区画からはみ出していても、図面の外に出さない（区画と中身の全体が、端に当たった所で止まる。相対位置は保つ）', () => {
    // 区画（1000,100 から 360×300）。テーブル（150×60）は、中心（1345）が区画の中だが、右の辺（1420）は、区画（1360）からはみ出している
    const l: Layout = {
      ...emptyLayout(1440, 1130),
      env: [
        { id: 'Z', kind: 'zone', x: 1000, y: 100, w: 360, h: 300, label: '区画' },
        // 動線は、中心（1010）が区画の中で、左の辺（960）が、区画からはみ出している
        { id: 'f', kind: 'flow', x: 960, y: 150, w: 100, h: 40, label: '', dir: 'right' },
      ],
      items: [
        { id: 't', partTypeId: T.id, x: 1270, y: 200, rot: 0 },
        // 縦置きのテーブル（60×150）。中心（375）は区画の中だが、下の辺（450）は、区画（400）からはみ出している
        { id: 'v', partTypeId: T.id, x: 1100, y: 300, rot: 90 },
      ],
    };
    const r = moveZoneWithContents(l, 'Z', 500, 0, parts, 0);          // 区画だけなら 80 動けるが、テーブルが 20 で端に当たる
    expect(r.env.find((e) => e.id === 'Z')!.x).toBe(1020);
    expect(r.items[0].x).toBe(1290);
    expect(r.env.find((e) => e.id === 'f')!.x).toBe(980);
    inside(r);
    const left = moveZoneWithContents(l, 'Z', -5000, -5000, parts, 0); // 左は、動線が先に端に当たる（960）。上は、区画（100）
    expect([left.env.find((e) => e.id === 'Z')!.x, left.env.find((e) => e.id === 'f')!.x, left.items[0].x]).toEqual([40, 0, 310]);
    expect([left.env.find((e) => e.id === 'Z')!.y, left.env.find((e) => e.id === 'f')!.y, left.items[0].y]).toEqual([0, 50, 100]);
    // 縦も同じ: 下は、縦置きのテーブル（下の辺 450）が先に端（1130）に当たる
    const down = moveZoneWithContents(l, 'Z', 0, 5000, parts, 0);
    expect([down.env.find((e) => e.id === 'Z')!.y, down.items.find((i) => i.id === 'v')!.y]).toEqual([780, 980]);
    inside(down);
    // 端に当たっていて、もう動けない向きには、同じレイアウトを返す
    expect(moveZoneWithContents(r, 'Z', 5, 0, parts, 0)).toBe(r);
    // 「一緒に動かす」を使わない動かし方（moveEnv）では、区画だけが動く（中身は、そのまま）
    expect(moveEnv(l, 'Z', 500, 0, 0).items).toEqual(l.items);
  });
  it('すでに図面の外にはみ出している中身があっても、縦に動かしただけで、横に引き戻さない（それ以上、外へ出さないだけ）', () => {
    const l: Layout = {
      ...emptyLayout(1440, 1130),
      env: [
        { id: 'Z', kind: 'zone', x: 1000, y: 100, w: 360, h: 300, label: '区画' },
        // 動線は、中心（1350）が区画の中。右の辺（1470）は、図面（1440）の外（図面を小さくした・表で数値を入れた、など）
        { id: 'f', kind: 'flow', x: 1230, y: 150, w: 240, h: 40, label: '', dir: 'right' },
      ],
    };
    const xy = (m: Layout) => m.env.map((e) => [e.id, e.x, e.y]);
    expect(xy(moveZoneWithContents(l, 'Z', 0, 5, parts, 0))).toEqual([['Z', 1000, 105], ['f', 1230, 155]]);
    expect(moveZoneWithContents(l, 'Z', 5, 0, parts, 0)).toBe(l);                      // 右（外）へは、動かない
    expect(xy(moveZoneWithContents(l, 'Z', -40, 0, parts, 0))).toEqual([['Z', 960, 100], ['f', 1190, 150]]);   // 左（内）へは、動く
  });
  it('区画の中の、小さい区画は、その中身ごと一緒に動く。同じ大きさの区画は、重なっていても、引っぱらない', () => {
    const l: Layout = {
      ...emptyLayout(2000, 1500),
      env: [
        { id: 'Z', kind: 'zone', x: 200, y: 200, w: 600, h: 400, label: '大きい区画' },
        // 小さい区画 N は、中心（220,375）が Z の中。左へ、はみ出している
        { id: 'N', kind: 'zone', x: 120, y: 300, w: 200, h: 150, label: '受付' },
        // Z と同じ大きさの区画 M。中心（550,420）は Z の中だが、引っぱらない
        { id: 'M', kind: 'zone', x: 250, y: 220, w: 600, h: 400, label: '隣' },
        { id: 'fn', kind: 'flow', x: 130, y: 400, w: 40, h: 40, label: '', dir: 'right' },      // N の中（Z の外）
      ],
      // 椅子 n は、N の中（Z の外）。椅子 m は、M の中だけ（Z の外）
      items: [{ id: 'n', partTypeId: CH.id, x: 130, y: 320, rot: 0 }, { id: 'm', partTypeId: CH.id, x: 805, y: 300, rot: 0 }],
    };
    const c = zoneContents(l, 'Z', parts);
    expect(c).toEqual({ itemIds: ['n'], envIds: ['N', 'fn'] });
    const r = moveZoneWithContents(l, 'Z', 100, 50, parts, 0);
    expect(r.env.map((e) => [e.id, e.x, e.y])).toEqual([['Z', 300, 250], ['N', 220, 350], ['M', 250, 220], ['fn', 230, 450]]);
    expect(r.items.map((i) => [i.id, i.x, i.y])).toEqual([['n', 230, 370], ['m', 805, 300]]);
    // 小さいほうを動かしても、大きいほうは動かない
    expect(zoneContents(l, 'N', parts)).toEqual({ itemIds: ['n'], envIds: ['fn'] });
    // 同じ大きさどうしは、どちらを動かしても、相手を引っぱらない
    expect(zoneContents(l, 'M', parts).envIds).toEqual([]);
  });
  it('続けて動かす間は、初めに中にあったものだけを動かす（少しずつ動かす途中で、通り道にあるものを、巻き込まない）', () => {
    const l = { ...base(), items: [...base().items.filter((i) => !i.groupId), { id: 'out', partTypeId: CH.id, x: 820, y: 300, rot: 0 as const }] };
    const keep = zoneContents(l, 'Z', parts);
    expect(keep.itemIds).toEqual(['a']);
    // 5cm ずつ、20 回、右へ（区画の右の辺は 800 → 900。外にあった椅子〔中心 840〕を、通り過ぎる）
    let kept = l, swept = l;
    for (let i = 0; i < 20; i++) {
      kept = moveZoneWithContents(kept, 'Z', 5, 0, parts, 0, keep);
      swept = moveZoneWithContents(swept, 'Z', 5, 0, parts, 0);          // 毎回、決め直すと、巻き込む
    }
    expect(kept.items.find((i) => i.id === 'out')!.x).toBe(820);
    expect(kept.items.find((i) => i.id === 'a')!.x).toBe(350);
    expect(swept.items.find((i) => i.id === 'out')!.x).toBeGreaterThan(820);
    // 1 回で 100cm 動かしたとき（ドラッグ）と、同じ結果になる
    expect(kept).toEqual(moveZoneWithContents(l, 'Z', 100, 0, parts, 0));
    // 控えにあっても、もう無いもの（消したパーツ）は、無視する
    const gone = { ...l, items: l.items.filter((i) => i.id !== 'a') };
    expect(moveZoneWithContents(gone, 'Z', 5, 0, parts, 0, keep).env.find((e) => e.id === 'Z')!.x).toBe(205);
  });
  it('区画でないもの・中身の無い区画は、周辺環境を 1 つ動かすのと同じ', () => {
    const l = base();
    expect(moveZoneWithContents(l, 'pil', 40, 40, parts, 0)).toEqual(moveEnv(l, 'pil', 40, 40, 0));
    const empty: Layout = { ...l, items: [], env: l.env.filter((e) => e.id !== 'f') };
    expect(moveZoneWithContents(empty, 'Z', 40, 40, parts, 0)).toEqual(moveEnv(empty, 'Z', 40, 40, 0));
  });
});
