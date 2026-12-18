// Version 7.4: 特殊什器・追加アイテム（パーツの形・色・絵・設置区分・控え）と、パーツの重なり順。
// 守ること: 決めていないパーツ・これまでの図は、何も変わらない（図の指紋・個数・備品費・番号）。
import { describe, expect, it } from 'vitest';
import { estimate, partLines } from './calc';
import { FigureContext, figureModel, fingerprint } from './figure';
import { addPart, drawOrder, emptyLayout, findOverlaps, itemZ, orderItems, updateItem } from './layout';
import { LAYOUT_FILE_VERSION, applyLayoutImport, buildLayoutFile, parseLayoutFile, planLayoutImport } from './layoutFile';
import { defaultPartTypes } from './seed';
import { ITEM_PRESETS, PART_ICONS, draftProblem, emptyDraft, partFromDraft, partLook, presetsLeft } from './special';
import { mkData, mkProject } from './testkit';
import { Layout, PartType } from '../types';

const seed = defaultPartTypes();
const table = seed.find((p) => p.id === 'pt-table')!;
const CTX: FigureContext = { mode: 'project', projectName: '冬のワークショップ', venueName: '北街モール（中央広場）', startDate: '2027-12-10', endDate: '2027-12-12' };

const snowman: PartType = { ...partFromDraft({ ...ITEM_PRESETS.find((p) => p.name === '雪だるま（大型装飾）')! }), id: 'pt-snow' };
const miniTree: PartType = { ...partFromDraft({ ...ITEM_PRESETS.find((p) => p.name === '卓上ツリー')! }), id: 'pt-mini' };
const parts = [...seed, snowman, miniTree];
const labels = (l: Layout, pts = parts) => figureModel(l, pts, CTX).items.map((i) => i.label);

describe('登録の下書き（レイアウトの編集画面の「＋ 新しいアイテム」）', () => {
  it('必須は、名称だけ。寸法は、初めから入っている', () => {
    expect(draftProblem(emptyDraft(), [])).toContain('名称');
    expect(draftProblem({ ...emptyDraft(), name: '  ' }, [])).toContain('名称');
    expect(draftProblem({ ...emptyDraft(), name: '季節の飾り' }, [])).toBeNull();
  });
  it('同じ名称のパーツがあれば、登録しない（前後の空白は、無視する）', () => {
    expect(draftProblem({ ...emptyDraft(), name: ' テーブル ' }, ['テーブル'])).toContain('すでにパーツに登録されています');
    expect(draftProblem({ ...emptyDraft(), name: 'テーブル（丸）' }, ['テーブル'])).toBeNull();
  });
  it('寸法は、1cm 以上・上限まで。高さは、空欄（0）でもよい', () => {
    expect(draftProblem({ ...emptyDraft(), name: 'a', widthCm: 0 }, [])).toContain('幅・奥行');
    expect(draftProblem({ ...emptyDraft(), name: 'a', depthCm: 99999 }, [])).toContain('幅・奥行');
    expect(draftProblem({ ...emptyDraft(), name: 'a', heightCm: -5 }, [])).toContain('高さ');
    expect(draftProblem({ ...emptyDraft(), name: 'a', heightCm: 0 }, [])).toBeNull();
  });
  it('パーツにするとき、任意の項目は、入っているものだけを持つ。単価は 0 円・保有数は管理しない', () => {
    const plain = partFromDraft({ ...emptyDraft(), name: ' 季節の飾り ', shortName: ' 飾り ' });
    expect(plain).toEqual({ id: plain.id, name: '季節の飾り', shortName: '飾り', category: 'other', widthCm: 60, depthCm: 60, numbered: false, unitCost: 0, costUnit: 'event', stockQty: 0 });
    const full = partFromDraft({ ...emptyDraft(), name: 'ライト', shape: 'ellipse', tone: 'yellow', icon: 'light', mount: 'table', heightCm: 30, power: true, source: ' レンタル ', tally: false, memo: ' 延長コード ' });
    expect(full).toMatchObject({ shape: 'ellipse', tone: 'yellow', icon: 'light', mount: 'table', heightCm: 30, power: true, source: 'レンタル', noTally: true, memo: '延長コード' });
  });
  it('区分を「椅子」にしたものは、制作席に数えない（席数・必要な回転数を、黙って変えない）', () => {
    expect(partFromDraft({ ...emptyDraft(), name: 'ベンチ', category: 'chair' }).seatRole).toBe('other');
  });
  it('候補は、どれも、そのまま登録できる。初めからあるパーツと、名称が重ならない。絵は、一覧にあるものだけ', () => {
    const names = seed.map((p) => p.name);
    for (const p of ITEM_PRESETS) {
      expect(draftProblem(p, names), p.name).toBeNull();
      if (p.icon) expect(PART_ICONS.some((i) => i.key === p.icon), p.name).toBe(true);
    }
    expect(new Set(ITEM_PRESETS.map((p) => p.name)).size).toBe(ITEM_PRESETS.length);
    expect(presetsLeft(names)).toHaveLength(ITEM_PRESETS.length);
    // 登録したものは、候補から外れる（重ねて登録しない）
    expect(presetsLeft([...names, '雪だるま（大型装飾）']).map((p) => p.name)).not.toContain('雪だるま（大型装飾）');
  });
  it('知らない値（新しい版で足した絵・壊れた値）は、無いものとして扱う', () => {
    expect(partLook({ shape: 'star', tone: 'gold', icon: 'reindeer', mount: 'wall' } as unknown as PartType)).toEqual({});
    expect(partLook(snowman)).toEqual({ shape: 'ellipse', tone: 'white', icon: 'snowman' });
    expect(partLook(undefined)).toEqual({});
  });
});

describe('図（形・色・絵）', () => {
  const base = addPart(addPart(emptyLayout(900, 600), table, { x: 200, y: 200 }), table, { x: 500, y: 200 });
  it('決めていないパーツの図は、これまでと同じ（形・色・絵の項目を、持たない）。控え（高さ・電源・手配元・集計・メモ）を足しても、図は変わらない', () => {
    const before = figureModel(base, seed, CTX);
    for (const it of before.items) expect(Object.keys(it).some((k) => k === 'shape' || k === 'tone' || k === 'icon')).toBe(false);
    const noted = seed.map((p) => (p.id === table.id ? { ...p, heightCm: 70, power: true as const, source: '自社', noTally: true as const, memo: '入口側' } : p));
    expect(fingerprint(figureModel(base, noted, CTX))).toEqual(fingerprint(before));
  });
  it('形・色・絵を決めたパーツは、図に、その形・色・絵で出る（図が変わるので、指紋も変わる）', () => {
    const l = addPart(base, snowman, { x: 700, y: 400 });
    const it = figureModel(l, parts, CTX).items.find((i) => i.label === '雪だるま')!;
    expect([it.shape, it.tone, it.icon, it.category]).toEqual(['ellipse', 'white', 'snowman', 'other']);
    const plain = parts.map((p) => (p.id === snowman.id ? { ...p, icon: undefined } : p));
    expect(fingerprint(figureModel(l, plain, CTX)).items).not.toBe(fingerprint(figureModel(l, parts, CTX)).items);
  });
  it('絵のあるパーツの表示名は、枠の下に 1 行で出す（改行は、空白でつなぐ）', () => {
    let l = addPart(base, snowman, { x: 700, y: 400 });
    l = updateItem(l, l.items[2].id, { label: '雪だるま\n（入口）' });
    expect(figureModel(l, parts, CTX).items.find((i) => i.icon === 'snowman')!.label).toBe('雪だるま （入口）');
  });
});

describe('重なり順', () => {
  // 卓上ツリーを先に置いてから、テーブルを置く（並び順では、テーブルが後ろ＝手前）
  const first = addPart(emptyLayout(900, 600), miniTree, { x: 300, y: 300 });
  const l0 = addPart(addPart(first, table, { x: 300, y: 300 }), table, { x: 600, y: 300 });
  const ids = l0.items.map((i) => i.id);
  it('卓上のものは、並び順によらず、床置きのものより手前に描く。番号は、並び順のまま', () => {
    expect(drawOrder(l0.items, parts).map((i) => i.id)).toEqual([ids[1], ids[2], ids[0]]);
    expect(figureModel(l0, parts, CTX).items.map((i) => i.label)).toEqual(['T1', 'T2', '']);
  });
  it('卓上・吊り下げのもの・重なり順を決めたものが無ければ、並び順そのまま（同じ配列）', () => {
    const plain = addPart(addPart(emptyLayout(900, 600), table), table);
    expect(drawOrder(plain.items, seed)).toBe(plain.items);
  });
  it('最前面へ: ほかの全部より手前になる。番号は、変わらない', () => {
    const up = orderItems(l0, [ids[1]], 'front', parts);
    expect(drawOrder(up.items, parts).map((i) => i.id)).toEqual([ids[2], ids[0], ids[1]]);
    expect(up.items.map((i) => i.id)).toEqual(ids);                          // 並び順は、変えない
    expect(labels(up).slice().sort()).toEqual(['', 'T1', 'T2']);
    expect(labels(up)[2]).toBe('T1');                                        // 手前に出したテーブルは、T1 のまま
    // すでに、いちばん手前なら、何も変えない
    expect(orderItems(up, [ids[1]], 'front', parts)).toBe(up);
  });
  it('最背面へ: ほかの全部より奥になる。すでに奥なら、何も変えない', () => {
    expect(orderItems(l0, [ids[1]], 'back', parts)).toBe(l0);                // 1 台目のテーブルは、初めから、いちばん奥
    const down = orderItems(l0, [ids[0]], 'back', parts);                    // 卓上ツリーを、奥へ
    expect(drawOrder(down.items, parts).map((i) => i.id)).toEqual([ids[0], ids[1], ids[2]]);
    expect(itemZ(down.items[0], miniTree)).toBe(-1);
  });
  it('まとめて選んだもの（グループ）は、その中での順を保って、手前・奥へ動く', () => {
    const both = orderItems(l0, [ids[1], ids[2]], 'front', parts);
    expect(drawOrder(both.items, parts).map((i) => i.id)).toEqual([ids[0], ids[1], ids[2]]);
    expect(orderItems(both, [ids[1], ids[2]], 'front', parts)).toBe(both);
    // グループの中の、卓上のものは、テーブルより手前のまま（同じ値にそろえると、並び順に戻って、先に置いた卓上のものが、テーブルの下に回る）
    const pair = [ids[0], ids[1]];
    const up = orderItems(l0, pair, 'front', parts);
    expect(drawOrder(up.items, parts).map((i) => i.id)).toEqual([ids[2], ids[1], ids[0]]);
    expect(orderItems(up, pair, 'front', parts)).toBe(up);
    const down = orderItems(l0, pair, 'back', parts);
    expect(drawOrder(down.items, parts).map((i) => i.id)).toEqual([ids[1], ids[0], ids[2]]);
    expect(orderItems(down, pair, 'back', parts)).toBe(down);
    expect(down.items.map((i) => i.id)).toEqual(ids);
  });
  it('1 個だけの図・選んでいないときは、何も変えない', () => {
    expect(orderItems(first, [first.items[0].id], 'front', parts)).toBe(first);
    expect(orderItems(l0, [], 'front', parts)).toBe(l0);
  });
  it('重なりの警告: 卓上のものがテーブルに重なっても、数えない。床置きどうしは、これまでどおり数える', () => {
    expect(findOverlaps(l0, parts)).toHaveLength(0);
    const two = addPart(addPart(emptyLayout(900, 600), table, { x: 300, y: 300 }), snowman, { x: 320, y: 300 });
    expect(findOverlaps(two, parts)).toHaveLength(1);
  });
});

describe('備品の集計', () => {
  const l = addPart(addPart(emptyLayout(900, 600), table), snowman);
  it('決めていなければ、これまでどおり、置いたものの全部が、明細に出る（追加アイテムは、単価 0 円）', () => {
    expect(partLines(l, parts, 2).map((x) => [x.name, x.count, x.cost])).toEqual([[table.name, 1, 0], ['雪だるま（大型装飾）', 1, 0]]);
  });
  it('「集計に入れない」パーツは、明細に出ない。金額・席数は、変わらない', () => {
    const off = parts.map((p) => (p.id === snowman.id ? { ...p, noTally: true as const } : p));
    expect(partLines(l, off, 2).map((x) => x.name)).toEqual([table.name]);
    const p = mkProject({ layout: l });
    const a = estimate(p, mkData({ partTypes: parts })), b = estimate(p, mkData({ partTypes: off }));
    expect([b.partsCost, b.totalCost, b.profit, b.seats]).toEqual([a.partsCost, a.totalCost, a.profit, a.seats]);
  });
});

describe('レイアウトのファイル（版 4）', () => {
  const plain = addPart(addPart(emptyLayout(900, 600), table, { x: 200, y: 200 }), table, { x: 500, y: 200 });
  it('形・色・絵・設置区分・重なり順を使っていない図は、これまでの版のまま（前の版のアプリでも、読める）', () => {
    const f = buildLayoutFile('北街モール', plain, seed);
    expect(f.version).toBe(1);
    expect(JSON.stringify(f)).not.toMatch(/"(shape|icon|mount|z)"/);
    expect(LAYOUT_FILE_VERSION).toBe(4);
  });
  it('使っている図は、版 4。読み込むと、形・色・絵・設置区分・重なり順が、元に戻る（別のデータでは、パーツを足す）', () => {
    let l = addPart(addPart(plain, snowman, { x: 700, y: 400 }), miniTree, { x: 210, y: 210 });
    l = orderItems(l, [l.items[0].id], 'front', parts);
    const f = buildLayoutFile('北街モール', l, parts);
    expect(f.version).toBe(4);
    const parsed = parseLayoutFile(JSON.stringify(f));
    if (!parsed.ok) throw new Error(parsed.message);
    // 別のデータ（追加アイテムを登録していない）に読み込む: 足すパーツは 2 つ。形・色・絵・設置区分を持つ
    const plan = planLayoutImport(parsed.file, seed);
    expect(plan.newParts.map((p) => [p.shortName, p.shape, p.tone, p.icon, p.mount, p.unitCost])).toEqual([
      ['雪だるま', 'ellipse', 'white', 'snowman', undefined, 0],
      ['', 'ellipse', 'green', 'tree', 'table', 0],
    ]);
    const got = applyLayoutImport(emptyLayout(), plan);
    const all = [...seed, ...plan.newParts];
    const a = figureModel(l, parts, CTX), b = figureModel(got, all, CTX);
    expect(b.items.map(({ id: _id, ...i }) => i)).toEqual(a.items.map(({ id: _id, ...i }) => i));
    // 同じデータに読み込む: パーツは、足さない
    expect(planLayoutImport(parsed.file, parts).newParts).toHaveLength(0);
  });
  it('形・色・絵の違うパーツは、寸法・区分が同じでも、別のパーツとして扱う（取り違えない）', () => {
    const box: PartType = { ...partFromDraft({ ...emptyDraft(), name: '台', shortName: '雪だるま', widthCm: 100, depthCm: 100 }), id: 'pt-box' };
    const l = addPart(emptyLayout(900, 600), snowman, { x: 300, y: 300 });
    const parsed = parseLayoutFile(JSON.stringify(buildLayoutFile('', l, parts)));
    if (!parsed.ok) throw new Error(parsed.message);
    // 同じ表示名・区分・寸法の、絵の無いパーツしか無いデータ: それには対応づけず、足す
    expect(planLayoutImport(parsed.file, [...seed, box]).newParts).toHaveLength(1);
  });
  it('知らない絵・色のファイルも、読める（その項目は、無いものとして読む）', () => {
    const l = addPart(emptyLayout(900, 600), snowman, { x: 300, y: 300 });
    const f = JSON.parse(JSON.stringify(buildLayoutFile('', l, parts)));
    f.parts[0].icon = 'reindeer';
    f.parts[0].tone = 'gold';
    const parsed = parseLayoutFile(JSON.stringify(f));
    if (!parsed.ok) throw new Error(parsed.message);
    expect([parsed.file.parts[0].icon, parsed.file.parts[0].tone, parsed.file.parts[0].shape]).toEqual([undefined, undefined, 'ellipse']);
  });
});
