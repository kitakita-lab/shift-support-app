// レイアウトファイル（会場の雛形・案件のレイアウトの受け渡し）。
// 守りたいこと:
//   - 書き出して読み込んだ図は、元の図と同じ（別の端末・空のパーツマスタでも）
//   - ファイルには、内部情報（会場費・メモ・別名・パーツマスタの名称・単価・保有数・内部の ID）が入らない
//   - 形のおかしいファイルは、1 か所でもおかしければ丸ごと取り込まない。どんな中身でも、例外で落ちない
//   - 雛形の取り込みは、会場のものだけ（区画・動線・パーツは入れない）
//   - 足すパーツは単価 0 円・保有数 0（試算の金額を変えない）。配置に使っていないパーツは足さない
//   - 寸法の出どころが入れ替わるときに、前の「確認済み」を残さない
//   - 会場情報（根拠の記録）は、取り込みで消さない（足すだけ）
import { describe, expect, it } from 'vitest';
import { hydrateFacts } from '../store/localData';
import { EnvKind, Layout, PartType, Venue, VenueFact } from '../types';
import { estimate } from './calc';
import { figureModel, fingerprint } from './figure';
import { DEFAULT_CAPTION, addEnv, applyTemplate, defaultFinish, emptyLayout, isEventEnv, markIssued, updateEnv, withFinish } from './layout';
import {
  LAYOUT_FILE_FORMAT, LAYOUT_FILE_VERSION, LayoutFile, SUBLABEL_KINDS, applyLayoutImport, buildLayoutFile, buildTemplateFile, differentVenueName, factsFromFile, fileSummary,
  importedPartName, layoutFileName, mergeFacts, parseLayoutFile, partRef, planLayoutImport, templateFromFile,
} from './layoutFile';
import { sampleData } from './seed';

const CTX = { mode: 'project' as const, projectName: '案件', venueName: '北街モール（中央広場）', startDate: '2027-03-09', endDate: '2027-03-12' };
const fpOf = (l: Layout, pts: PartType[]) => fingerprint(figureModel(l, pts, CTX));
const parseOk = (text: string): LayoutFile => { const r = parseLayoutFile(text); if (!r.ok) throw new Error(r.message); return r.file; };
const roundTrip = (file: LayoutFile) => parseOk(JSON.stringify(file));

/** サンプルの配置に、区画・動線・柱・電源・設置不可と、体裁を足したレイアウト */
function rich(): { layout: Layout; data: ReturnType<typeof sampleData> } {
  const data = sampleData();
  let l: Layout = withFinish(data.projects[1].layout);
  for (const k of ['zone', 'zone', 'flow', 'pillar', 'power', 'nogo'] as const) l = addEnv(l, k);
  const zone = l.env.find((e) => e.kind === 'zone')!;
  l = updateEnv(l, zone.id, { label: 'ワークショップ', sublabel: '運営：テスト', tone: 'pink' });
  l = { ...l, caption: '搬入は前日', notes: '区画の寸法\n電源の位置', finish: { ...defaultFinish(), dimension: 'partial', dimensionNote: '間口のみ' } };
  return { layout: l, data };
}

describe('書き出して読み込むと、同じ図になる', () => {
  it('同じパーツマスタに読み込む: 図（指紋）が同じ。パーツは足さない', () => {
    const { layout, data } = rich();
    const file = roundTrip(buildLayoutFile('北街モール（中央広場）', layout, data.partTypes));
    const plan = planLayoutImport(file, data.partTypes);
    expect(plan.newParts).toEqual([]);
    expect(plan.reusedParts).toBe(file.parts.length);
    const back = applyLayoutImport(emptyLayout(), plan);
    expect(fpOf(back, data.partTypes)).toEqual(fpOf(layout, data.partTypes));
  });
  it('パーツマスタが空の端末に読み込む: 足りないパーツを足したうえで、図（指紋）が同じ', () => {
    const { layout, data } = rich();
    const file = roundTrip(buildLayoutFile('北街モール（中央広場）', layout, data.partTypes));
    const plan = planLayoutImport(file, []);
    expect(plan.newParts).toHaveLength(file.parts.length);
    expect(fpOf(applyLayoutImport(emptyLayout(), plan), plan.newParts)).toEqual(fpOf(layout, data.partTypes));
  });
  it('読み込んだ要素・パーツ・グループには、新しい ID を振る（元のレイアウトと同じものを指さない）', () => {
    const { layout, data } = rich();
    const plan = planLayoutImport(roundTrip(buildLayoutFile('', layout, data.partTypes)), data.partTypes);
    const old = new Set([...layout.env.map((e) => e.id), ...layout.items.map((i) => i.id), ...layout.groups.map((g) => g.id)]);
    for (const id of [...plan.content.env.map((e) => e.id), ...plan.content.items.map((i) => i.id), ...plan.content.groups.map((g) => g.id)]) expect(old.has(id)).toBe(false);
    // グループのまとまりは保つ（L 字 2 組）
    expect(plan.content.groups).toHaveLength(2);
    expect(new Set(plan.content.items.map((i) => i.groupId).filter(Boolean)).size).toBe(2);
  });
  it('種別を削除済みのパーツ（寸法が分からない）は書き出さない。その分だけ減り、ほかは同じ', () => {
    const { layout, data } = rich();
    const without = data.partTypes.filter((p) => p.id !== 'pt-display');
    const file = roundTrip(buildLayoutFile('', layout, without));
    const gone = layout.items.filter((i) => i.partTypeId === 'pt-display').length;
    expect(gone).toBeGreaterThan(0);
    expect(file.layout.items).toHaveLength(layout.items.length - gone);
  });
  it('版と出力の記録は、読み込み先のものを残す（ファイルには入っていない）', () => {
    const { layout, data } = rich();
    const file = roundTrip(buildLayoutFile('', markIssued({ ...layout, version: 4 }, '2026-12-01'), data.partTypes));
    expect(JSON.stringify(file)).not.toContain('issued');
    const current = markIssued({ ...emptyLayout(), version: 2 }, '2026-11-30');
    const back = applyLayoutImport(current, planLayoutImport(file, data.partTypes));
    expect([back.version, back.issued]).toEqual([2, current.issued]);
  });
  it('体裁: ファイルにあればファイルのもの、無ければ読み込み先のもの。体裁ありに、体裁なしの頃の決まり文句の注記は持ち込まない', () => {
    const data = sampleData();
    const legacyFile = roundTrip(buildLayoutFile('', data.projects[1].layout, data.partTypes));
    expect(legacyFile.layout.caption).toBe(DEFAULT_CAPTION);
    const intoFinish = applyLayoutImport(withFinish(emptyLayout()), planLayoutImport(legacyFile, data.partTypes));
    expect(intoFinish.finish).toEqual(defaultFinish());
    expect(intoFinish.caption).toBe('');
    const intoLegacy = applyLayoutImport(emptyLayout(), planLayoutImport(legacyFile, data.partTypes));
    expect('finish' in intoLegacy).toBe(false);
    expect(intoLegacy.caption).toBe(DEFAULT_CAPTION);
    const { layout } = rich();
    expect(applyLayoutImport(emptyLayout(), planLayoutImport(roundTrip(buildLayoutFile('', layout, data.partTypes)), data.partTypes)).finish).toEqual(layout.finish);
  });
  it('体裁の無いファイルを、寸法が「確認済み」のレイアウトに読み込むと、「未確認」に戻る（配置と寸法が入れ替わるので、前の確認を残さない）', () => {
    const data = sampleData();
    const legacyFile = roundTrip(buildLayoutFile('', data.projects[1].layout, data.partTypes));
    const confirmed: Layout = { ...emptyLayout(), finish: { legend: false, credit: '制作：テスト', dimension: 'confirmed', dimensionNote: '実測' } };
    expect(applyLayoutImport(confirmed, planLayoutImport(legacyFile, data.partTypes)).finish)
      .toEqual({ legend: false, credit: '制作：テスト', dimension: 'unconfirmed', dimensionNote: '' });
  });
});

describe('パーツの対応づけ', () => {
  const data = sampleData();
  const file = (): LayoutFile => roundTrip(buildLayoutFile('', data.projects[1].layout, data.partTypes));
  it('図に出る性質（表示名・区分・寸法・番号の有無・椅子の役割）が同じものは、マスタのものを使う（名称・単価・保有数はマスタのまま）', () => {
    // マスタの名称を変えてあっても（名称はファイルに入っていない）、同じパーツに対応づく
    const renamed = data.partTypes.map((p) => ({ ...p, name: `${p.name}（自社の呼び名）`, unitCost: 500 }));
    const plan = planLayoutImport(file(), renamed);
    const ids = new Set(renamed.map((p) => p.id));
    expect(plan.newParts).toEqual([]);
    expect(plan.content.items.every((i) => ids.has(i.partTypeId))).toBe(true);
  });
  it('寸法が違えば、別のパーツとして足す。足すパーツは単価 0 円・保有数 0。名称は、区分・表示名・寸法から付ける', () => {
    const wider = data.partTypes.map((p) => (p.id === 'pt-table' ? { ...p, widthCm: 180 } : p));
    const plan = planLayoutImport(file(), wider);
    expect(plan.newParts.map((p) => [p.name, p.widthCm, p.unitCost, p.stockQty, p.costUnit])).toEqual([['テーブル「T」 150×60', 150, 0, 0, 'event']]);
  });
  it('表示名・番号の有無が違えば、別のパーツ（図の見え方が変わるため）', () => {
    const relabeled = data.partTypes.map((p) => (p.id === 'pt-table' ? { ...p, shortName: '机' } : p));
    expect(planLayoutImport(file(), relabeled).newParts.map((p) => p.shortName)).toEqual(['T']);
    const unnumbered = data.partTypes.map((p) => (p.id === 'pt-table' ? { ...p, numbered: false } : p));
    expect(planLayoutImport(file(), unnumbered).newParts.map((p) => [p.shortName, p.numbered])).toEqual([['T', true]]);
  });
  it('椅子は、役割（制作席・その他）が違えば別のパーツ。足したパーツも役割を保つ', () => {
    const swapped = data.partTypes.map((p) => (p.id === 'pt-chair' ? { ...p, seatRole: 'other' as const } : p));
    const added = planLayoutImport(file(), swapped).newParts;
    expect(added.map((p) => [p.name, p.seatRole])).toEqual([['椅子（制作席） 40×40', 'work']]);
  });
  it('足すパーツの名称', () => {
    const n = (shortName: string, category: PartType['category'], seatRole?: 'work' | 'other') => importedPartName({ shortName, category, widthCm: 120, depthCm: 60, seatRole });
    expect(n('T', 'table')).toBe('テーブル「T」 120×60');
    expect(n('', 'table')).toBe('テーブル 120×60');
    expect(n('バナー', 'banner')).toBe('バナー 120×60');                             // 表示名が区分名と同じなら、重ねて書かない
    expect(n('花材\nバー', 'display')).toBe('展示台「花材 バー」 120×60');             // 改行は空白にする
    expect(n('', 'chair', 'other')).toBe('椅子（その他） 120×60');
    expect(n('', 'chair')).toBe('椅子（制作席） 120×60');
  });
  it('配置に使っていないパーツは、ファイルにあっても足さない', () => {
    const f = file();
    f.parts.push({ key: 'unused', shortName: '使っていない', category: 'other', widthCm: 77, depthCm: 77, numbered: false });
    const plan = planLayoutImport(roundTrip(f), []);
    expect(plan.newParts.some((p) => p.shortName === '使っていない')).toBe(false);
    expect(plan.newParts).toHaveLength(f.parts.length - 1);
  });
});

describe('図に出る性質が同じパーツが 2 つあるとき（例: 自社のテーブルと、同じ寸法のレンタルのテーブル）', () => {
  // マスタに、テーブルと同じ表示名・区分・寸法・番号ありの「レンタルのテーブル」を足し、両方を 2 台ずつ、グループの外に置く
  const base = sampleData();
  const own = base.partTypes.find((p) => p.id === 'pt-table')!;
  const rental: PartType = { ...own, id: 'pt-table-rental', name: 'テーブル（レンタル）', unitCost: 3000, costUnit: 'day' };
  const master = [...base.partTypes, rental];
  const twins = (): Layout => ({
    ...withFinish(emptyLayout()),
    items: [
      { id: 'a1', partTypeId: own.id, x: 100, y: 100, rot: 0 }, { id: 'b1', partTypeId: rental.id, x: 300, y: 100, rot: 0 },
      { id: 'a2', partTypeId: own.id, x: 100, y: 300, rot: 0 }, { id: 'b2', partTypeId: rental.id, x: 300, y: 300, rot: 0 },
    ],
  });
  const countBy = (l: Layout) => { const m: Record<string, number> = {}; for (const i of l.items) m[i.partTypeId] = (m[i.partTypeId] ?? 0) + 1; return m; };
  const exported = () => roundTrip(buildLayoutFile('', twins(), master));
  it('前提: ファイルの中では、2 つのパーツは、図に出る性質が同じ（違うのは、照合用の値だけ）', () => {
    const f = exported();
    expect(f.parts).toHaveLength(2);
    const { key: _k1, ref: r1, ...p1 } = f.parts[0];
    const { key: _k2, ref: r2, ...p2 } = f.parts[1];
    expect(p1).toEqual(p2);
    expect(r1).not.toBe(r2);
    expect([r1, r2]).toEqual([partRef(own.id), partRef(rental.id)]);
    // 照合用の値は、内部の ID そのものではない（ID を含まない）
    expect(JSON.stringify(f)).not.toContain(own.id);
    expect(JSON.stringify(f)).not.toContain(rental.id);
  });
  it('同じデータに読み込む: それぞれ、元と同じパーツに戻る（種別ごとの個数・図・備品費が変わらない）', () => {
    const plan = planLayoutImport(exported(), master);
    const back = applyLayoutImport(withFinish(emptyLayout()), plan);
    expect(plan.newParts).toEqual([]);
    expect(countBy(back)).toEqual({ [own.id]: 2, [rental.id]: 2 });
    expect(back.items.map((i) => i.partTypeId)).toEqual(twins().items.map((i) => i.partTypeId));
    expect(fpOf(back, master)).toEqual(fpOf(twins(), master));
    const p = base.projects[1];
    const cost = (l: Layout) => estimate({ ...p, layout: l }, { ...base, partTypes: master }).partsCost;
    expect(cost(back)).toBe(cost(twins()));
    expect(cost(twins())).toBeGreaterThan(0);
    // マスタの並びが逆でも（レンタルが上にあっても）、取り違えない
    const reversed = [rental, ...base.partTypes];
    expect(countBy(applyLayoutImport(emptyLayout(), planLayoutImport(exported(), reversed)))).toEqual({ [own.id]: 2, [rental.id]: 2 });
    expect(applyLayoutImport(emptyLayout(), planLayoutImport(exported(), reversed)).items.map((i) => i.partTypeId)).toEqual(twins().items.map((i) => i.partTypeId));
  });
  it('別のデータ（パーツマスタが空）に読み込む: 2 つを 1 つにまとめず、別々のパーツとして足す（番号の振り方＝図が変わらない）。名称は重ならない', () => {
    const plan = planLayoutImport(exported(), []);
    expect(plan.newParts).toHaveLength(2);
    expect(plan.newParts.map((p) => p.name)).toEqual(['テーブル「T」 150×60', 'テーブル「T」 150×60（2）']);
    const back = applyLayoutImport(withFinish(emptyLayout()), plan);
    expect(Object.values(countBy(back)).sort()).toEqual([2, 2]);
    expect(fpOf(back, plan.newParts)).toEqual(fpOf(twins(), master));
  });
  it('別のデータに、同じ性質のパーツが 1 つだけある: 1 つはそれを使い、もう 1 つは足す（まとめない）', () => {
    const other: PartType = { ...own, id: 'other-store-table', name: 'よそのテーブル', unitCost: 700 };
    const plan = planLayoutImport(exported(), [other]);
    expect(plan.newParts).toHaveLength(1);
    expect(plan.reusedParts).toBe(1);
    const back = applyLayoutImport(emptyLayout(), plan);
    expect(Object.values(countBy(back)).sort()).toEqual([2, 2]);
    expect(countBy(back)[other.id]).toBe(2);
  });
  it('照合用の値が同じでも、図に出る性質が変わっていれば、そのパーツには戻さない（寸法を変えたあとの古いファイル）', () => {
    const changed = master.map((p) => (p.id === rental.id ? { ...p, widthCm: 180 } : p));
    const plan = planLayoutImport(exported(), changed);
    // 自社のテーブルは元のまま。レンタルのテーブル（寸法が変わった）には戻さず、150×60 のパーツを足す
    expect(plan.newParts.map((p) => [p.widthCm, p.unitCost])).toEqual([[150, 0]]);
    expect(plan.content.items.filter((i) => i.partTypeId === own.id)).toHaveLength(2);
    expect(plan.content.items.some((i) => i.partTypeId === rental.id)).toBe(false);
  });
  it('ファイルのパーツが 1 つで、マスタに同じ性質のパーツが 2 つある: 元のパーツ（照合用の値が同じもの）に戻る。値が合わなければ、上にあるもの', () => {
    const only: Layout = { ...emptyLayout(), items: [{ id: 'b1', partTypeId: rental.id, x: 100, y: 100, rot: 0 }] };
    const f = roundTrip(buildLayoutFile('', only, master));
    expect(planLayoutImport(f, master).content.items[0].partTypeId).toBe(rental.id);
    const noRef = JSON.parse(JSON.stringify(f));
    delete noRef.parts[0].ref;
    expect(planLayoutImport(parseOk(JSON.stringify(noRef)), master).content.items[0].partTypeId).toBe(own.id);
  });
  it('足したパーツは単価 0 円なので、読み込んだだけでは備品費が増えない', () => {
    const data = sampleData();
    const p = data.projects[1];
    const plan = planLayoutImport(roundTrip(buildLayoutFile('', p.layout, data.partTypes)), []);
    const est = estimate({ ...p, layout: applyLayoutImport(p.layout, plan) }, { ...data, partTypes: plan.newParts });
    expect(est.partsCost).toBe(0);
  });
});

describe('ファイルに内部情報が入らない', () => {
  const SECRET = 'ひみつ';
  it('レイアウトのファイル: 単価・保有数・パーツの内部 ID・要素の ID が入らない', () => {
    const { layout, data } = rich();
    const pts = data.partTypes.map((p) => ({ ...p, unitCost: 7654321, stockQty: 8765432 }));
    const text = JSON.stringify(buildLayoutFile('北街モール', layout, pts));
    for (const s of ['7654321', '8765432', 'unitCost', 'stockQty', 'costUnit', ...pts.map((p) => p.id), ...layout.env.map((e) => e.id), ...layout.items.map((i) => i.id)]) {
      expect(text).not.toContain(s);
    }
  });
  it('レイアウトのファイル: パーツマスタの名称（自由に書ける、内部の名前）が入らない', () => {
    const { layout, data } = rich();
    const pts = data.partTypes.map((p) => ({ ...p, name: `${p.name}／${SECRET}の仕入先 @500` }));
    const file = buildLayoutFile('北街モール', layout, pts);
    expect(JSON.stringify(file)).not.toContain(SECRET);
    expect(file.parts.length).toBeGreaterThan(0);
    for (const p of file.parts) expect(Object.keys(p).sort()).toEqual((p.category === 'chair'
      ? ['category', 'depthCm', 'key', 'numbered', 'ref', 'seatRole', 'shortName', 'widthCm'] : ['category', 'depthCm', 'key', 'numbered', 'ref', 'shortName', 'widthCm']));
    // 照合用の値は、ID の要約値（14 桁の 16 進）。ID そのものは入らない
    for (const p of file.parts) expect(p.ref).toMatch(/^[0-9a-f]{14}$/);
    // 図は、名称が無くても同じ
    expect(fpOf(applyLayoutImport(emptyLayout(), planLayoutImport(roundTrip(file), pts)), pts)).toEqual(fpOf(layout, pts));
  });
  it('図に描かれない「補足」は、ファイルに入らない（補足を描くのは、周辺店舗と区画だけ。ほかの種別の補足は、メモ代わりに使われやすい）', () => {
    const kinds: EnvKind[] = ['booth', 'passage', 'shop', 'wall', 'entrance', 'stairs', 'text', 'zone', 'flow', 'pillar', 'power', 'nogo'];
    const layout: Layout = { ...withFinish(emptyLayout()), env: kinds.map((kind, i) => ({ id: `e${i}`, kind, x: i * 50, y: 0, w: 40, h: 40, label: kind, sublabel: `${SECRET}_${kind}` })) };
    // 図（モデル）に補足が出る種別と、ファイルに補足を書く種別は、同じ
    const inFigure = figureModel(layout, [], CTX).env.filter((e) => 'sublabel' in e && e.sublabel).map((e) => e.kind).sort();
    expect(inFigure).toEqual([...SUBLABEL_KINDS].sort());
    for (const file of [buildLayoutFile('', layout, []), buildTemplateFile({ name: '', template: layout, facts: [] })]) {
      const withSub = file.layout.env.filter((e) => e.sublabel).map((e) => e.kind).sort();
      expect(withSub).toEqual(file.kind === 'layout' ? ['shop', 'zone'] : ['shop']);          // 雛形のファイルに、区画は入らない
      expect(JSON.stringify(file).match(new RegExp(SECRET, 'g'))).toHaveLength(withSub.length);
    }
    // 読み込むときも、ほかの種別の補足は受け取らない（名称を書き出していた頃のファイルなど）
    const dirty = JSON.parse(JSON.stringify(buildLayoutFile('', layout, [])));
    for (const e of dirty.layout.env) e.sublabel = `${SECRET}_${e.kind}`;
    expect(parseOk(JSON.stringify(dirty)).layout.env.filter((e) => e.sublabel).map((e) => e.kind).sort()).toEqual(['shop', 'zone']);
  });
  it('寸法が「未確認」の間は、確認の根拠（図にも入力欄にも出ない）を、ファイルに入れない', () => {
    const hidden: Layout = { ...emptyLayout(), finish: { ...defaultFinish(), dimension: 'unconfirmed', dimensionNote: `${SECRET}の根拠` } };
    for (const file of [buildLayoutFile('', hidden, []), buildTemplateFile({ name: '', template: hidden, facts: [] })]) {
      expect(JSON.stringify(file)).not.toContain(SECRET);
      expect(file.layout.finish).toMatchObject({ dimension: 'unconfirmed', dimensionNote: '' });
    }
    const shown: Layout = { ...hidden, finish: { ...hidden.finish!, dimension: 'partial' } };
    expect(buildLayoutFile('', shown, []).layout.finish!.dimensionNote).toBe(`${SECRET}の根拠`);     // 図に出る状況なら、入る
  });
  it('雛形のファイル: 会場費・メモ・日報での別名・会場の ID が入らない。会場情報は入る', () => {
    const venue: Venue = {
      id: 'venue-internal-id', name: '北街モール（中央広場）', feeFixed: 7654321, feePerDay: 8765432, feeRatePct: 13.5,
      memo: `${SECRET}のメモ`, reportNames: [`${SECRET}の別名`],
      template: { ...emptyLayout(), notes: '柱の位置', env: [{ id: 'env-internal-id', kind: 'booth', x: 0, y: 0, w: 500, h: 400, label: 'イベントスペース' }] },
      facts: [{ id: 'fact-internal-id', label: '面積', value: '約100㎡', basis: 'official', source: '施設の案内', checkedAt: '2026-12-01' }],
    };
    const file = buildTemplateFile(venue);
    const text = JSON.stringify(file);
    for (const s of ['7654321', '8765432', '13.5', SECRET, 'venue-internal-id', 'env-internal-id', 'fact-internal-id', 'feeFixed', 'memo', 'reportNames']) expect(text).not.toContain(s);
    expect(file.facts).toEqual([{ label: '面積', value: '約100㎡', basis: 'official', source: '施設の案内', checkedAt: '2026-12-01' }]);
    expect(file.name).toBe('北街モール（中央広場）');
    expect(file.layout.notes).toBe('柱の位置');
  });
});

describe('雛形のファイル', () => {
  const { layout, data } = rich();
  it('雛形として書き出すと、会場のものだけ（区画・動線・パーツは入らない）', () => {
    const file = roundTrip(buildTemplateFile({ name: '北街モール', template: layout, facts: [] }));
    expect(file.kind).toBe('venue-template');
    expect(file.layout.env.some((e) => isEventEnv(e.kind))).toBe(false);
    expect(file.layout.env.map((e) => e.kind)).toContain('pillar');
    expect([file.layout.items, file.parts]).toEqual([[], []]);
    expect(file.layout.finish).toEqual({ ...defaultFinish(), dimension: 'partial', dimensionNote: '間口のみ' });
  });
  it('案件のレイアウトのファイルを雛形として読み込んでも、区画・動線・パーツは入らない。会場のもの・図面サイズ・未確認事項・寸法の確認状況だけ', () => {
    const file = roundTrip(buildLayoutFile('北街モール', layout, data.partTypes));
    const prev: Layout = { ...emptyLayout(), version: 3, caption: '雛形の注記' };
    const t = templateFromFile(file, prev);
    expect(t.env.some((e) => isEventEnv(e.kind))).toBe(false);
    expect(t.env).toHaveLength(layout.env.filter((e) => !isEventEnv(e.kind)).length);
    expect([t.items, t.groups]).toEqual([[], []]);
    expect([t.width, t.height, t.notes]).toEqual([layout.width, layout.height, layout.notes]);
    expect(t.finish).toEqual({ ...defaultFinish(), dimension: 'partial', dimensionNote: '間口のみ' });
    expect([t.version, t.caption]).toEqual([3, '雛形の注記']);
  });
  it('ファイルに寸法の確認状況が無ければ、雛形の確認状況を「未確認」に戻す（前の「確認済み」を残さない）。雛形に体裁が無ければ、無いまま', () => {
    const file = roundTrip(buildLayoutFile('', sampleData().projects[1].layout, data.partTypes));
    const prev: Layout = { ...emptyLayout(), finish: { ...defaultFinish(), dimension: 'confirmed', dimensionNote: '実測' } };
    expect(templateFromFile(file, prev).finish).toEqual({ ...defaultFinish(), dimension: 'unconfirmed', dimensionNote: '' });
    expect('finish' in templateFromFile(file, emptyLayout())).toBe(false);
  });
  it('体裁の付いた雛形には、体裁なしの頃の決まり文句の注記（「縮尺なし…」）を残さない。自分で書いた注記は残す', () => {
    const file = roundTrip(buildTemplateFile({ name: '', template: withFinish(emptyLayout()), facts: [] }));
    expect(emptyLayout().caption).toBe(DEFAULT_CAPTION);
    expect(templateFromFile(file, emptyLayout()).caption).toBe('');
    expect(templateFromFile(file, { ...emptyLayout(), caption: '雛形の注記' }).caption).toBe('雛形の注記');
  });
  it('雛形のファイルを案件に読み込む: 会場のものだけを置き換え、パーツ・区画・動線は残す（「会場雛形を読み込み直す」と同じ）', () => {
    const file = roundTrip(buildTemplateFile({
      name: '南港アウトレット ゲート前',
      template: {
        ...emptyLayout(1800, 1200), notes: '柱の位置\n区画の寸法',
        env: [{ id: 'x1', kind: 'booth', x: 100, y: 100, w: 900, h: 600, label: '新しい区画' }, { id: 'x2', kind: 'pillar', x: 50, y: 50, w: 60, h: 60, label: '' }],
        finish: { ...defaultFinish(), dimension: 'confirmed', dimensionNote: '区画図' },
      },
      facts: [],
    }));
    const before: Layout = { ...layout, finish: { legend: false, credit: '制作：案件', dimension: 'partial', dimensionNote: '間口のみ' } };
    const after = applyTemplate(before, templateFromFile(file, emptyLayout()));
    expect(after.items).toEqual(before.items);                                                         // パーツは消えない
    expect(after.groups).toEqual(before.groups);
    expect(after.env.filter((e) => isEventEnv(e.kind)).map((e) => e.id).sort()).toEqual(before.env.filter((e) => isEventEnv(e.kind)).map((e) => e.id).sort());
    expect(after.env.filter((e) => !isEventEnv(e.kind)).map((e) => e.kind)).toEqual(['booth', 'pillar']);
    expect([after.width, after.height]).toEqual([1800, 1200]);
    expect(after.notes).toBe('区画の寸法\n電源の位置\n柱の位置');                                        // 案件の行を残し、無い行だけを足す
    expect(after.caption).toBe(before.caption);
    expect(after.finish).toEqual({ legend: false, credit: '制作：案件', dimension: 'confirmed', dimensionNote: '区画図' });
    // 確認状況の無い雛形のファイルなら、「未確認」に戻る
    const plain = roundTrip(buildTemplateFile({ name: '', template: emptyLayout(), facts: [] }));
    expect(applyTemplate({ ...before, finish: { ...before.finish!, dimension: 'confirmed' } }, templateFromFile(plain, emptyLayout())).finish!.dimension).toBe('unconfirmed');
  });
  it('会場情報は、いまの行に足す。同じ内容の行は足さない（同じファイルを 2 回読み込んでも増えない）。いまの行は消さない・書き換えない', () => {
    const cur: VenueFact[] = [
      { id: 'a', label: '面積', value: '約100㎡', basis: 'official', source: '施設の案内', checkedAt: '2026-12-01' },
      { id: 'b', label: '電源', value: '2 口', basis: 'measured', source: '現地', checkedAt: '' },
    ];
    const file = roundTrip(buildTemplateFile({ name: '', template: emptyLayout(), facts: [
      { id: 'x', label: '面積', value: '約100㎡', basis: 'official', source: '施設の案内', checkedAt: '2026-12-01' },      // いまの行と同じ
      { id: 'y', label: '面積', value: '約100㎡', basis: 'estimated', source: '', checkedAt: '' },                          // 根拠が違う → 別の行
      { id: 'z', label: '柱', value: '4 本', basis: 'photo', source: '自社で撮影', checkedAt: '2026-12-02' },
    ] }));
    const once = mergeFacts(cur, factsFromFile(file));
    expect(once.slice(0, 2)).toEqual(cur);
    expect(once.slice(2).map((f) => [f.label, f.basis])).toEqual([['面積', 'estimated'], ['柱', 'photo']]);
    expect(mergeFacts(once, factsFromFile(file))).toEqual(once);
    expect(mergeFacts(cur, [])).toEqual(cur);
    // ファイルの中で同じ行が重なっていても、足すのは 1 行
    const dup = factsFromFile(file);
    expect(mergeFacts([], [...dup, ...dup])).toHaveLength(3);
  });
  it('ファイルの会場名が、読み込み先の会場と違うかどうか（確認の文で知らせるため。記号・空白だけの違いは、同じ名前。別名も見る）', () => {
    expect(differentVenueName('北街モール（中央広場）', { name: '北街モール・中央広場' })).toBe(false);
    expect(differentVenueName('北街モール 中央広場', { name: '北街モール（中央広場）' })).toBe(false);
    expect(differentVenueName('北街モール（中央広場）', { name: '北街モール（東口前）' })).toBe(true);
    expect(differentVenueName('北街モール（中央広場）', { name: '南港アウトレット ゲート前', reportNames: ['北街モール中央広場'] })).toBe(false);
    expect(differentVenueName('北街モール（中央広場）', { name: '南港アウトレット ゲート前', reportNames: ['西の森モール（センターコート）'] })).toBe(true);
    // どちらかの名前が無いときは、分からない（知らせない）
    expect(differentVenueName('', { name: '北街モール（中央広場）' })).toBe(false);
    expect(differentVenueName('北街モール（中央広場）', { name: '' })).toBe(false);
    expect(differentVenueName('（）', { name: '北街モール（中央広場）' })).toBe(false);
  });
  it('会場情報は、新しい ID を振って取り出す', () => {
    const file = roundTrip(buildTemplateFile({ name: '', template: emptyLayout(), facts: [{ id: 'old', label: '電源', value: '2 口', basis: 'measured', source: '現地', checkedAt: '' }] }));
    const facts = factsFromFile(file);
    expect(facts).toHaveLength(1);
    expect(facts[0]).toMatchObject({ label: '電源', value: '2 口', basis: 'measured', source: '現地' });
    expect(facts[0].id).not.toBe('old');
  });
  it('取り込む前に見せる数（会場のもの・区画と動線・パーツ・会場情報）', () => {
    const file = buildLayoutFile('', layout, data.partTypes);
    // map は、会場図（背景の画像）がファイルにあるか（Version 6.5。会場図を敷いていない図のファイルには、無い）
    expect(fileSummary(file)).toEqual({
      venueEnv: layout.env.filter((e) => !isEventEnv(e.kind)).length, zones: 3, items: layout.items.length, facts: 0, map: false,
    });
  });
  it('ファイル名: 種類と名前が分かる。使えない文字は置き換える', () => {
    expect(layoutFileName('venue-template', '北街モール（中央広場）')).toBe('会場雛形_北街モール（中央広場）.json');
    expect(layoutFileName('layout', '冬の案件 / 北街:モール')).toBe('レイアウト_冬の案件_北街_モール.json');
    expect(layoutFileName('layout', '')).toBe('レイアウト_名称未設定.json');
  });
});

describe('形のおかしいファイルは取り込まない', () => {
  const good = (): Record<string, any> => JSON.parse(JSON.stringify(buildLayoutFile('北街モール', rich().layout, sampleData().partTypes)));
  const reject = (mutate: (f: Record<string, any>) => void, hint?: string) => {
    const f = good();
    mutate(f);
    const r = parseLayoutFile(JSON.stringify(f));
    expect(r.ok).toBe(false);
    if (!r.ok && hint) expect(r.message).toContain(hint);
  };
  it('正しいファイルは読める', () => {
    expect(parseLayoutFile(JSON.stringify(good())).ok).toBe(true);
  });
  it('JSON でない・このアプリのファイルでない・バックアップのファイル', () => {
    expect(parseLayoutFile('これは JSON ではない')).toEqual({ ok: false, message: 'ファイルを読み込めませんでした（JSON 形式ではありません）。' });
    for (const text of ['null', '[]', '"x"', '3', '{}', JSON.stringify({ format: 'other' }), JSON.stringify(sampleData())]) {
      const r = parseLayoutFile(text);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.message).toContain('このアプリのレイアウトファイルではありません');
    }
  });
  it('新しい版のアプリで作られたファイルは、読まずに知らせる', () => {
    // 読み込めるのは、版 2 まで（Version 6.5 で、傾き・会場図を足した版）。それより新しい版は、読まずに知らせる
    reject((f) => { f.version = LAYOUT_FILE_VERSION + 1; }, '新しい版のアプリ');
    reject((f) => { f.version = '1'; }, '版が読めません');
    reject((f) => { f.version = 0; }, '版が読めません');
  });
  it('種類・図面サイズ', () => {
    reject((f) => { f.kind = 'backup'; }, 'ファイルの種類');
    reject((f) => { delete f.layout; }, 'レイアウト');
    reject((f) => { f.layout.width = 50; }, '図面の幅');
    reject((f) => { f.layout.height = null; }, '図面の高さ');
    reject((f) => { f.layout.width = 1e9; }, '図面の幅');
  });
  it('周辺環境: 知らない種別・数値でない位置・0 以下の大きさ・知らない色や矢印・長すぎる名前', () => {
    reject((f) => { f.layout.env[0].kind = 'tree'; }, '周辺環境 1 件目の種別');
    reject((f) => { f.layout.env[1].x = '10'; }, '周辺環境 2 件目の位置');
    reject((f) => { f.layout.env[0].y = null; }, '周辺環境 1 件目の位置');
    reject((f) => { f.layout.env[0].w = 0; }, '周辺環境 1 件目の幅');
    reject((f) => { f.layout.env[0].h = -5; }, '周辺環境 1 件目の奥行');
    reject((f) => { f.layout.env[0].tone = 'rainbow'; }, '色');
    reject((f) => { f.layout.env[0].dir = 'north'; }, '矢印');
    reject((f) => { f.layout.env[0].label = 'あ'.repeat(201); }, '表示名');
    reject((f) => { f.layout.env = 'x'; }, '周辺環境');
    reject((f) => { f.layout.env[0] = null; }, '周辺環境 1 件目');
  });
  it('パーツ: 知らない区分・0 以下や大きすぎる寸法・番号の重複', () => {
    reject((f) => { f.parts[0].category = 'sofa'; }, 'パーツ 1 件目の区分');
    reject((f) => { f.parts[0].widthCm = 0; }, 'パーツ 1 件目の幅');
    reject((f) => { f.parts[0].depthCm = 99999; }, 'パーツ 1 件目の奥行');
    reject((f) => { f.parts[1].key = f.parts[0].key; }, 'パーツの番号');
    reject((f) => { f.parts[0].shortName = 5; }, 'パーツ 1 件目の表示名');
  });
  it('パーツの名称が入っているファイル（名称を書き出していた頃の形）も読める。名称は受け取らない', () => {
    const f = good();
    f.parts[0].name = '内部の呼び名 @500';
    const file = parseOk(JSON.stringify(f));
    expect(JSON.stringify(file)).not.toContain('内部の呼び名');
    expect(planLayoutImport(file, []).newParts.some((p) => p.name.includes('内部の呼び名'))).toBe(false);
  });
  it('制御文字の入った文字は取り込まない（図を画像にできなくなるため）。改行・タブは使える', () => {
    reject((f) => { f.layout.env[0].label = '区画\u0001'; }, '使えない文字');
    reject((f) => { f.layout.notes = '未確認\u0000事項'; }, '使えない文字');
    reject((f) => { f.name = '会場\u007f'; }, '使えない文字');
    reject((f) => { f.parts[0].shortName = 'T\u001b'; }, '使えない文字');
    reject((f) => { f.facts = [{ label: '面積', value: '約\u0008100㎡' }]; }, '使えない文字');
    // 体裁の文字（制作表記・確認の根拠）も同じ
    reject((f) => { f.layout.finish = { ...f.layout.finish, credit: '制作\u0001表記' }; }, '体裁（使えない文字');
    reject((f) => { f.layout.finish = { ...f.layout.finish, dimension: 'partial', dimensionNote: '区画図\u0000' }; }, '体裁（使えない文字');
    const f = good();
    f.layout.notes = '1 行目\n2 行目\r\n3 行目\tタブ';
    f.layout.env[0].label = '2 行の\n表示名';
    expect(parseLayoutFile(JSON.stringify(f)).ok).toBe(true);
  });
  it('配置: 一覧に無いパーツ・一覧に無いグループ・おかしな向き・数値でない位置', () => {
    reject((f) => { f.layout.items[0].part = 'p999'; }, '配置 1 件目のパーツ');
    reject((f) => { f.layout.items[0].group = 'g999'; }, '配置 1 件目のグループ');
    reject((f) => { f.layout.items[0].rot = 45; }, '配置 1 件目の向き');
    reject((f) => { f.layout.items[0].x = NaN; }, '配置 1 件目の位置');
    reject((f) => { f.layout.groups[1].key = f.layout.groups[0].key; }, 'グループの番号');
  });
  it('多すぎる（上限を超える）一覧', () => {
    reject((f) => { f.layout.items = Array.from({ length: 2001 }, () => f.layout.items[0]); }, 'パーツの配置');
    reject((f) => { f.layout.env = Array.from({ length: 501 }, () => f.layout.env[0]); }, '周辺環境');
    reject((f) => { f.layout.notes = 'あ'.repeat(4001); }, '未確認事項');
  });
  it('体裁・会場情報: 形がおかしければ取り込まない。根拠が読めない会場情報は「未確認」として受け取る', () => {
    reject((f) => { f.layout.finish = 'yes'; }, '体裁');
    reject((f) => { f.facts = [3]; }, '会場情報 1 件目');
    const f = good();
    f.facts = [{ label: '面積', value: '約100㎡', basis: '公式' }, { label: '柱', value: '4 本', basis: 'photo', source: '自社で撮影', checkedAt: '2026-12-01' }];
    expect(parseOk(JSON.stringify(f)).facts).toEqual([
      { label: '面積', value: '約100㎡', basis: 'unconfirmed', source: '', checkedAt: '' },
      { label: '柱', value: '4 本', basis: 'photo', source: '自社で撮影', checkedAt: '2026-12-01' },
    ]);
    const g = good();
    g.layout.finish = { dimension: 'confirmed!!' };
    expect(parseOk(JSON.stringify(g)).layout.finish!.dimension).toBe('unconfirmed');       // 読めない確認状況は、未確認として受け取る
  });
  it('知らない項目が混ざっていても、知っている項目だけを受け取る（内部情報を持ち込まない）', () => {
    const f = good();
    f.secret = '内部メモ';
    f.layout.env[0].unitCost = 7654321;
    f.parts[0].unitCost = 7654321;
    f.parts[0].stockQty = 99;
    const file = parseOk(JSON.stringify(f));
    expect(JSON.stringify(file)).not.toContain('7654321');
    expect(JSON.stringify(file)).not.toContain('内部メモ');
    expect(planLayoutImport(file, []).newParts.every((p) => p.unitCost === 0 && p.stockQty === 0)).toBe(true);
  });
  it('どんな値を入れても、例外で落ちない（必ず「読めた」か「理由つきで断る」のどちらか）', () => {
    const weird: unknown[] = [null, undefined, 0, -1, 1.5, NaN, Infinity, '', 'x', true, [], {}, [[]], { a: 1 }, 'あ'.repeat(5000), 1e308];
    const paths: [string, (f: Record<string, any>, v: unknown) => void][] = [
      ['kind', (f, v) => { f.kind = v; }], ['name', (f, v) => { f.name = v; }], ['layout', (f, v) => { f.layout = v; }],
      ['width', (f, v) => { f.layout.width = v; }], ['env', (f, v) => { f.layout.env = v; }], ['env0', (f, v) => { f.layout.env[0] = v; }],
      ['env.kind', (f, v) => { f.layout.env[0].kind = v; }], ['env.x', (f, v) => { f.layout.env[0].x = v; }], ['env.label', (f, v) => { f.layout.env[0].label = v; }],
      ['env.tone', (f, v) => { f.layout.env[0].tone = v; }], ['items', (f, v) => { f.layout.items = v; }], ['item0', (f, v) => { f.layout.items[0] = v; }],
      ['item.part', (f, v) => { f.layout.items[0].part = v; }], ['item.rot', (f, v) => { f.layout.items[0].rot = v; }], ['item.group', (f, v) => { f.layout.items[0].group = v; }],
      ['groups', (f, v) => { f.layout.groups = v; }], ['parts', (f, v) => { f.parts = v; }], ['part0', (f, v) => { f.parts[0] = v; }],
      ['part.key', (f, v) => { f.parts[0].key = v; }], ['part.w', (f, v) => { f.parts[0].widthCm = v; }], ['facts', (f, v) => { f.facts = v; }],
      ['finish', (f, v) => { f.layout.finish = v; }], ['caption', (f, v) => { f.layout.caption = v; }], ['notes', (f, v) => { f.layout.notes = v; }],
    ];
    let checked = 0;
    for (const [, set] of paths) {
      for (const v of weird) {
        const f = good();
        set(f, v);
        const r = parseLayoutFile(JSON.stringify(f));
        expect(typeof r.ok).toBe('boolean');
        if (r.ok) {
          // 読めたものは、そのまま取り込める形になっている（取り込みでも落ちない）
          expect(() => applyLayoutImport(emptyLayout(), planLayoutImport(r.file, []))).not.toThrow();
          expect(() => templateFromFile(r.file, emptyLayout())).not.toThrow();
        } else expect(r.message.length).toBeGreaterThan(5);
        checked += 1;
      }
    }
    expect(checked).toBe(paths.length * weird.length);
  });
  it('ファイルの形式名', () => {
    expect(LAYOUT_FILE_FORMAT).toBe('kkl-layout-file');
    expect(good().format).toBe('kkl-layout-file');
  });
});

describe('保存済みの会場情報を読む（hydrateFacts）', () => {
  it('形の正しい行だけを読む。根拠が読めない行は「未確認」。ID の無い行には振る', () => {
    const facts = hydrateFacts([
      { id: 'a', label: '面積', value: '約100㎡', basis: 'official', source: '施設の案内', checkedAt: '2026-12-01' },
      { label: '柱', value: 4, basis: 'たぶん' }, null, 'x', [1],
    ]);
    expect(facts).toHaveLength(2);
    expect(facts[0]).toEqual({ id: 'a', label: '面積', value: '約100㎡', basis: 'official', source: '施設の案内', checkedAt: '2026-12-01' });
    expect(facts[1]).toMatchObject({ label: '柱', value: '', basis: 'unconfirmed', source: '', checkedAt: '' });
    expect(facts[1].id).toBeTruthy();
    for (const bad of [null, undefined, 'x', {}, 3]) expect(hydrateFacts(bad)).toEqual([]);
  });
});
