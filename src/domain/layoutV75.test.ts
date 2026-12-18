// Version 7.5 で足した、レイアウトの操作（全画面編集に合わせた、位置のロック・複数選択・整列）。
// 守りたいこと:
//   - ロックは、編集のための印。図に出るもの・版・個数は、変えない。印の付け外しだけでは、出力済みの版を進めない
//   - まとめて動かす・消す処理（区画の中身・個数の「−」）は、ロックしたものを巻き込まない。複製は、ロックなしで始まる
//   - 複数選択は、グループを、まとまりごとに足す・外す
//   - 整列・等間隔は、選んだもの全体を囲む枠の中で動かす（図面の外に出ない）。グループは、形を保つ。何も変わらない操作は、同じレイアウトを返す
import { describe, expect, it } from 'vitest';
import { Composite, Layout, PartType } from '../types';
import { figureModel, fingerprint } from './figure';
import {
  addComposite, addEnv, addPart, alignItems, bbox, distributeItems, duplicateEnv, duplicateItems, emptyLayout, lockedIds, moveZoneWithContents,
  onlyLockChanged, removeLastPart, selUnits, setEnvLock, setItemsLock, toggleSelected, updateEnv, updateItem, zoneContents,
} from './layout';
import { defaultComposites, defaultPartTypes } from './seed';

const parts = defaultPartTypes();
const TABLE = parts.find((p) => p.id === 'pt-table')!;                 // 150×60
const CHAIR = parts.find((p) => p.id === 'pt-chair')!;
const comp = (id: string): Composite => defaultComposites().find((c) => c.id === id)!;
/** パーツを置いた図面（1440×1130）。位置は、at のとおり */
function placed(pt: PartType, ...at: [number, number][]): { l: Layout; ids: string[] } {
  let l = emptyLayout();
  for (const _ of at) l = addPart(l, pt);
  const ids = l.items.map((i) => i.id);
  at.forEach(([x, y], k) => { l = updateItem(l, ids[k], { x, y }); });
  return { l, ids };
}
const item = (l: Layout, id: string) => l.items.find((i) => i.id === id)!;
const ctx = { mode: 'project' as const, projectName: '検証', venueName: '会場', startDate: '', endDate: '' };

describe('位置のロック: 印の付け外し', () => {
  it('付ける・外すと、その項目だけが変わる。外したあとは、項目そのものを持たない', () => {
    const { l, ids } = placed(TABLE, [100, 100], [400, 100]);
    const on = setItemsLock(l, [ids[0]], true);
    expect(item(on, ids[0]).lock).toBe(true);
    expect(item(on, ids[1]).lock).toBeUndefined();
    expect(item(on, ids[1])).toBe(item(l, ids[1]));
    const off = setItemsLock(on, [ids[0]], false);
    expect('lock' in item(off, ids[0])).toBe(false);
    expect(off.items).toEqual(l.items);
  });
  it('何も変わらないときは、同じレイアウトを返す（履歴・版を、進めない）', () => {
    const { l, ids } = placed(TABLE, [100, 100]);
    expect(setItemsLock(l, [ids[0]], false)).toBe(l);
    expect(setItemsLock(l, ['none'], true)).toBe(l);
    const on = setItemsLock(l, ids, true);
    expect(setItemsLock(on, ids, true)).toBe(on);
    expect(setEnvLock(l, 'none', true)).toBe(l);
  });
  it('周辺環境も、同じ', () => {
    const l = addEnv(emptyLayout(), 'pillar');
    const id = l.env[0].id;
    const on = setEnvLock(l, id, true);
    expect(on.env[0].lock).toBe(true);
    expect(setEnvLock(on, id, true)).toBe(on);
    expect('lock' in setEnvLock(on, id, false).env[0]).toBe(false);
  });
  it('ロックしてあるものの一覧: グループは、1 台でもロックしてあれば、まとまりの全部', () => {
    let l = addComposite(emptyLayout(), comp('cp-l-a'), parts);
    l = addPart(l, CHAIR);
    l = addEnv(l, 'pillar');
    const group = l.items.filter((i) => i.groupId);
    const loose = l.items.find((i) => !i.groupId)!;
    expect(lockedIds(l).size).toBe(0);
    const on = setEnvLock(setItemsLock(l, [group[0].id], true), l.env[0].id, true);
    const ids = lockedIds(on);
    for (const g of group) expect(ids.has(g.id)).toBe(true);
    expect(ids.has(loose.id)).toBe(false);
    expect(ids.has(l.env[0].id)).toBe(true);
  });
});

describe('位置のロック: 図・版に、関係しない', () => {
  it('ロックしても、図の指紋は、変わらない（出力済みの図と、同じ図のまま）', () => {
    const { l, ids } = placed(TABLE, [100, 100], [400, 100]);
    const withEnv = addEnv(l, 'pillar');
    const on = setEnvLock(setItemsLock(withEnv, [ids[0]], true), withEnv.env[0].id, true);
    expect(fingerprint(figureModel(on, parts, ctx))).toEqual(fingerprint(figureModel(withEnv, parts, ctx)));
  });
  it('ロックの印だけの変更を、見分ける（項目の順番・入れ物が違っても、中身で見る）', () => {
    const { l, ids } = placed(TABLE, [100, 100], [400, 100]);
    const on = setItemsLock(l, [ids[0]], true);
    expect(onlyLockChanged(l, on)).toBe(true);
    expect(onlyLockChanged(on, l)).toBe(true);
    // 保存して読み直した形（別の入れ物・項目の順番が違う）
    const reread: Layout = JSON.parse(JSON.stringify({ ...on, items: on.items.map((i) => Object.fromEntries(Object.entries(i).reverse())) }));
    expect(onlyLockChanged(l, reread)).toBe(true);
  });
  it('位置も変わっていれば、ロックだけの変更ではない', () => {
    const { l, ids } = placed(TABLE, [100, 100]);
    const moved = updateItem(setItemsLock(l, ids, true), ids[0], { x: 105 });
    expect(onlyLockChanged(l, moved)).toBe(false);
    expect(onlyLockChanged(l, addPart(l, CHAIR))).toBe(false);
    const withEnv = addEnv(l, 'pillar');
    expect(onlyLockChanged(withEnv, updateEnv(withEnv, withEnv.env[0].id, { lock: true, w: 99 }))).toBe(false);
    expect(onlyLockChanged(withEnv, setEnvLock(withEnv, withEnv.env[0].id, true))).toBe(true);
  });
});

describe('位置のロック: まとめて動かす・消す・複製', () => {
  it('複製は、ロックなしで始まる（パーツ・周辺環境）。元は、ロックしたまま', () => {
    const { l, ids } = placed(TABLE, [100, 100]);
    const on = setItemsLock(l, ids, true);
    const r = duplicateItems(on, ids, parts);
    expect(item(r.layout, r.ids[0]).lock).toBeUndefined();
    expect(item(r.layout, ids[0]).lock).toBe(true);
    const e0 = addEnv(emptyLayout(), 'pillar');
    const e1 = setEnvLock(e0, e0.env[0].id, true);
    const d = duplicateEnv(e1, e1.env[0].id);
    expect(d.layout.env.find((e) => e.id === d.id)!.lock).toBeUndefined();
    expect(d.layout.env.find((e) => e.id === e1.env[0].id)!.lock).toBe(true);
  });
  it('個数の「−」は、ロックしていないものから消す。ロックしたものだけなら、何も消さない', () => {
    const { l, ids } = placed(TABLE, [100, 100], [400, 100]);
    const on = setItemsLock(l, [ids[1]], true);                       // 最後に置いた 1 台を、ロック
    const out = removeLastPart(on, TABLE.id);
    expect(out.items.map((i) => i.id)).toEqual([ids[1]]);
    expect(removeLastPart(out, TABLE.id)).toBe(out);
  });
  it('区画を、中身ごと動かしても、ロックしたものは、その場に残る', () => {
    let l = emptyLayout();
    l = addEnv(l, 'zone');
    const zone = l.env.find((e) => e.kind === 'zone')!;
    l = updateEnv(l, zone.id, { x: 100, y: 100, w: 600, h: 400 });
    l = addPart(l, TABLE); l = addPart(l, TABLE);
    const [a, b] = l.items.map((i) => i.id);
    l = updateItem(updateItem(l, a, { x: 150, y: 150 }), b, { x: 400, y: 300 });
    expect(zoneContents(l, zone.id, parts).itemIds).toEqual([a, b]);
    const on = setItemsLock(l, [a], true);
    expect(zoneContents(on, zone.id, parts).itemIds).toEqual([b]);
    const moved = moveZoneWithContents(on, zone.id, 50, 0, parts);
    expect(item(moved, a).x).toBe(150);
    expect(item(moved, b).x).toBe(450);
    expect(moved.env.find((e) => e.id === zone.id)!.x).toBe(150);
  });
});

describe('複数選択', () => {
  it('押したパーツを足す。もう一度押すと、外す', () => {
    const { l, ids } = placed(TABLE, [100, 100], [400, 100], [700, 100]);
    const one = toggleSelected(l, [], ids[0]);
    expect(one).toEqual([ids[0]]);
    const two = toggleSelected(l, one, ids[2]);
    expect(two).toEqual([ids[0], ids[2]]);
    expect(toggleSelected(l, two, ids[0])).toEqual([ids[2]]);
    expect(toggleSelected(l, two, 'none')).toBe(two);
  });
  it('グループは、まとまりごと足す・外す。一部だけ選ばれていたら、全部を足す', () => {
    let l = addComposite(emptyLayout(), comp('cp-l-a'), parts);
    l = addPart(l, CHAIR);
    const group = l.items.filter((i) => i.groupId).map((i) => i.id);
    const loose = l.items.find((i) => !i.groupId)!.id;
    const all = toggleSelected(l, [loose], group[0]);
    expect(all).toEqual([loose, ...group]);
    expect(toggleSelected(l, all, group[1])).toEqual([loose]);
    expect(toggleSelected(l, [group[0]], group[1])).toEqual(group);
  });
  it('まとまりに分ける: グループは 1 つ、グループ外は 1 台ずつ', () => {
    let l = addComposite(emptyLayout(), comp('cp-l-a'), parts);
    l = addPart(l, CHAIR); l = addPart(l, CHAIR);
    const units = selUnits(l, l.items.map((i) => i.id));
    expect(units.map((u) => u.length)).toEqual([l.items.filter((i) => i.groupId).length, 1, 1]);
    expect(selUnits(l, [])).toEqual([]);
  });
});

describe('整列', () => {
  it('左・右・上・下に、そろえる（基準は、選んだもの全体を囲む枠）', () => {
    const { l, ids } = placed(TABLE, [100, 100], [300, 250], [520, 400]);
    const left = alignItems(l, ids, 'left', parts);
    expect(ids.map((id) => item(left, id).x)).toEqual([100, 100, 100]);
    expect(ids.map((id) => item(left, id).y)).toEqual([100, 250, 400]);
    const right = alignItems(l, ids, 'right', parts);
    expect(ids.map((id) => item(right, id).x)).toEqual([520, 520, 520]);
    const top = alignItems(l, ids, 'top', parts);
    expect(ids.map((id) => item(top, id).y)).toEqual([100, 100, 100]);
    const bottom = alignItems(l, ids, 'bottom', parts);
    expect(ids.map((id) => item(bottom, id).y)).toEqual([400, 400, 400]);
  });
  it('中央に、そろえる（大きさの違うものは、中心がそろう）', () => {
    let l = addPart(addPart(emptyLayout(), TABLE), CHAIR);
    const [t, c] = l.items.map((i) => i.id);
    l = updateItem(updateItem(l, t, { x: 100, y: 100 }), c, { x: 500, y: 300 });
    const out = alignItems(l, [t, c], 'middle', parts);
    const bt = bbox([item(out, t)], parts), bc = bbox([item(out, c)], parts);
    expect(bt.y + bt.h / 2).toBeCloseTo(bc.y + bc.h / 2, 5);
    const cen = alignItems(l, [t, c], 'center', parts);
    const ct = bbox([item(cen, t)], parts), cc = bbox([item(cen, c)], parts);
    expect(ct.x + ct.w / 2).toBeCloseTo(cc.x + cc.w / 2, 5);
  });
  it('そろえても、選んだもの全体を囲む枠の外には、出ない', () => {
    const { l, ids } = placed(TABLE, [0, 0], [1290, 1070]);
    for (const to of ['left', 'center', 'right', 'top', 'middle', 'bottom'] as const) {
      const b = bbox(alignItems(l, ids, to, parts).items, parts);
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.x + b.w).toBeLessThanOrEqual(l.width);
      expect(b.y + b.h).toBeLessThanOrEqual(l.height);
    }
  });
  it('グループは、形を保って、まとまりごと動く', () => {
    let l = addComposite(emptyLayout(), comp('cp-l-a'), parts);
    l = addPart(l, CHAIR);
    const group = l.items.filter((i) => i.groupId);
    const loose = l.items.find((i) => !i.groupId)!;
    l = updateItem(l, loose.id, { x: 900, y: 800 });
    const before = group.map((g) => ({ x: g.x - group[0].x, y: g.y - group[0].y }));
    const out = alignItems(l, l.items.map((i) => i.id), 'bottom', parts);
    const after = group.map((g) => ({ x: item(out, g.id).x - item(out, group[0].id).x, y: item(out, g.id).y - item(out, group[0].id).y }));
    expect(after).toEqual(before);
    const gb = bbox(group.map((g) => item(out, g.id)), parts), lb = bbox([item(out, loose.id)], parts);
    expect(gb.y + gb.h).toBeCloseTo(lb.y + lb.h, 5);
  });
  it('まとまりが 1 つ・すでにそろっているときは、同じレイアウト', () => {
    const { l, ids } = placed(TABLE, [100, 100], [400, 100]);
    expect(alignItems(l, [ids[0]], 'left', parts)).toBe(l);
    expect(alignItems(l, ids, 'top', parts)).toBe(l);
    const g = addComposite(emptyLayout(), comp('cp-l-a'), parts);
    expect(alignItems(g, g.items.map((i) => i.id), 'left', parts)).toBe(g);
  });
  it('選んでいないものは、動かない', () => {
    const { l, ids } = placed(TABLE, [100, 100], [300, 250], [520, 400]);
    const out = alignItems(l, [ids[0], ids[1]], 'left', parts);
    expect(item(out, ids[2])).toBe(item(l, ids[2]));
  });
});

describe('等間隔', () => {
  it('横: 両端は動かさず、間を、すき間が同じになるように置く', () => {
    const { l, ids } = placed(TABLE, [100, 100], [260, 100], [700, 100]);     // 幅 150
    const out = distributeItems(l, ids, 'x', parts);
    expect(item(out, ids[0]).x).toBe(100);
    expect(item(out, ids[2]).x).toBe(700);
    expect(item(out, ids[1]).x).toBe(400);                                   // すき間 150 ずつ
    expect(item(out, ids[1]).y).toBe(100);
  });
  it('縦: 並び順は、いまの位置の順（選んだ順・置いた順では、ない）', () => {
    const { l, ids } = placed(TABLE, [100, 700], [100, 100], [100, 150], [100, 520]);   // 奥行 60
    const out = distributeItems(l, ids, 'y', parts);
    expect(item(out, ids[1]).y).toBe(100);
    expect(item(out, ids[0]).y).toBe(700);
    expect(item(out, ids[2]).y).toBe(300);
    expect(item(out, ids[3]).y).toBe(500);
  });
  it('まとまりが 3 つ未満・すでに等間隔のときは、同じレイアウト', () => {
    const { l, ids } = placed(TABLE, [100, 100], [400, 100], [700, 100]);
    expect(distributeItems(l, ids.slice(0, 2), 'x', parts)).toBe(l);
    expect(distributeItems(l, ids, 'x', parts)).toBe(l);
  });
  it('重なっていても、同じ重なりで並べる（両端の外には、出ない）', () => {
    const { l, ids } = placed(TABLE, [100, 100], [110, 100], [300, 100]);
    const out = distributeItems(l, ids, 'x', parts);
    expect(item(out, ids[1]).x).toBe(200);
    expect(item(out, ids[0]).x).toBe(100);
    expect(item(out, ids[2]).x).toBe(300);
  });
});
