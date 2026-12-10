// Version 6 で足した、図のモデルの決まり（提出用の体裁・凡例・指紋）。
// 守りたいこと:
//   - 体裁を有効にしていないレイアウトの指紋は、Version 5.3 までと 1 文字も変わらない（出力済みの版が「変わった」にならない）
//   - 体裁を有効にする・変えると、図が変わるので、指紋も変わる（同じ版番号の図は 1 種類だけ）
//   - 凡例は、図で使っているものだけ。パーツマスタの名称（利用者が付けた名前）は、凡例にもモデルにも入らない
import { describe, expect, it } from 'vitest';
import { Layout, PartType } from '../types';
import {
  FigureContext, LEGEND_LABEL, LEGEND_ORDER, SECTIONS, changedSections, figureModel, figureState, fingerprint, issue, legendOf, pdfFileName, pngFileName,
} from './figure';
import { addEnv, addPart, emptyLayout, removeItems, setShow, updateEnv, updateItem, withAngle, withFinish } from './layout';
import { defaultPartTypes, sampleData, sampleTemplate } from './seed';

const parts = defaultPartTypes();
const part = (id: string) => parts.find((p) => p.id === id)!;
const CTX: FigureContext = { mode: 'project', projectName: 'ikyu', venueName: '北街モール（中央広場）', startDate: '2027-03-09', endDate: '2027-03-12' };
const model = (l: Layout, ctx: Partial<FigureContext> = {}, pts: PartType[] = parts) => figureModel(l, pts, { ...CTX, ...ctx });
const fpOf = (l: Layout, ctx: Partial<FigureContext> = {}, pts: PartType[] = parts) => fingerprint(model(l, ctx, pts));
/** 凡例を、図に出す体裁にする（Version 6.6 からは、初めは出さない） */
const withLegend = (l: Layout): Layout => ({ ...l, finish: setShow(l.finish!, 'legend', true) });

describe('体裁を有効にしていないレイアウトの指紋は、Version 5.3 までと同じ', () => {
  // 変更前（Version 5.3・commit c0a8613）のコードで計算した値。ここが変わると、利用者の手元で、出力済みの版が「変わった」と表示される。
  // 図を意図して変えるとき以外は、この値を書き換えないこと
  const data = sampleData();
  const ctxOf = (i: number): FigureContext => ({ mode: 'project', projectName: data.projects[i].name, venueName: 'ラソラ札幌', startDate: data.projects[i].startDate, endDate: data.projects[i].endDate });
  // Version 6.5 までのパーツの初期値（POPパネル（小）の表示名が、空）。Version 6.6 で、表示名を「POP小」にした（図に、名前が出る）。
  // 指紋の計算が変わっていないことは、それまでの初期値のパーツで確かめる
  const oldParts = data.partTypes.map((p) => (p.id === 'pt-pop-s' ? { ...p, shortName: '' } : p));
  it('サンプルの案件 2 件', () => {
    expect(fingerprint(figureModel(data.projects[0].layout, oldParts, ctxOf(0)))).toEqual({
      title: '02234dc1d60299', period: '1d9e7e10ae637f', caption: '065c7cbbb90786', notes: '152803aa2b0ffc',
      size: '0562ca0f5da607', env: '130ef3b91c1ff9', items: '05800a350982f1',
    });
    expect(fingerprint(figureModel(data.projects[1].layout, oldParts, ctxOf(1)))).toEqual({
      title: '13805659a8b5c3', period: '0e4f75810c9523', caption: '065c7cbbb90786', notes: '1e4159744dcab7',
      size: '0562ca0f5da607', env: '130ef3b91c1ff9', items: '05800a350982f1',
    });
  });
  it('Version 6.6 のパーツの初期値（POPパネル（小）に、表示名）では、パーツの区分だけが変わる（図に、名前が出るため）', () => {
    for (const i of [0, 1]) {
      const before = fingerprint(figureModel(data.projects[i].layout, oldParts, ctxOf(i)));
      const after = fingerprint(figureModel(data.projects[i].layout, data.partTypes, ctxOf(i)));
      expect(changedSections(before, after)).toEqual(['items']);
      expect(after.items).toBe('1d2c19713d6626');
    }
  });
  it('傾けていないパーツ・文字の向きと大きさを決めていないパーツのモデルには、Version 6.6 の項目（文字の向き・大きさ）が入らない', () => {
    const m = figureModel(data.projects[0].layout, data.partTypes, ctxOf(0));
    for (const it of m.items) {
      expect('textAngle' in it).toBe(false);
      expect('textSize' in it).toBe(false);
    }
  });
  it('会場の雛形と、空のレイアウト', () => {
    expect(fingerprint(figureModel(sampleTemplate(), parts, { mode: 'template', projectName: '', venueName: 'ラソラ札幌', startDate: '', endDate: '' }))).toEqual({
      title: '02418b62fd66ab', period: '0151798dddd9f7', caption: '065c7cbbb90786', notes: '15202279b28c9e',
      size: '0562ca0f5da607', env: '130ef3b91c1ff9', items: '1806ab5b290d3a',
    });
    expect(fingerprint(figureModel({ ...emptyLayout(1000, 800), notes: '電源の位置' }, parts, { mode: 'project', projectName: 'A', venueName: 'B', startDate: '', endDate: '' }))).toEqual({
      title: '0a8792fa9b7feb', period: '0151798dddd9f7', caption: '065c7cbbb90786', notes: '1654203db7fab8',
      size: '021ff938423028', env: '15202279b28c9e', items: '1806ab5b290d3a',
    });
  });
  it('モデルに finish の項目そのものが無い（指紋の区分も 7 つのまま）', () => {
    const m = model(data.projects[1].layout, {}, data.partTypes);
    expect('finish' in m).toBe(false);
    // 会場図（bg）の区分も、会場図を出力に入れるレイアウトだけに付く（Version 6.5）
    expect('bg' in m).toBe(false);
    expect(Object.keys(fingerprint(m))).toEqual(SECTIONS.filter((s) => s !== 'finish' && s !== 'bg'));
  });
});

describe('体裁（finish）と指紋', () => {
  const base = addPart(emptyLayout(), part('pt-chair'));
  const fin = withFinish(base);
  it('体裁を有効にすると、区分「finish」が増える＝図が変わったと分かる。決まり文句の注記を外すので、注記も変わる', () => {
    expect(changedSections(fpOf(base), fpOf(fin))).toEqual(['caption', 'finish']);
    expect(changedSections(fpOf(fin), fpOf(base))).toEqual(['caption', 'finish']);
    expect(changedSections(fpOf({ ...base, caption: '' }), fpOf(fin))).toEqual(['finish']);
  });
  it('出力済みの版で体裁を有効にすると、次の版（未出力）になる', () => {
    const issued = issue(base, fpOf(base), '2026-12-01');
    expect(figureState(issued, fpOf(issued)).status).toBe('issued');
    const next = withFinish(issued);
    const st = figureState(next, fpOf(next));
    expect([st.status, st.version, st.since?.changed]).toEqual(['changed', 2, ['caption', 'finish']]);
  });
  it('寸法の確認状況・確認の根拠・制作表記・凡例の有無を変えると、finish だけが変わる', () => {
    const a = fpOf(fin);
    const f = fin.finish!;
    expect(changedSections(a, fpOf({ ...fin, finish: { ...f, dimension: 'confirmed' } }))).toEqual(['finish']);
    expect(changedSections(a, fpOf({ ...fin, finish: { ...f, dimension: 'partial' } }))).toEqual(['finish']);
    expect(changedSections(a, fpOf({ ...fin, finish: { ...f, credit: '制作：テスト' } }))).toEqual(['finish']);
    expect(changedSections(a, fpOf(withLegend(fin)))).toEqual(['finish']);
    // それまでの「凡例を入れる」（legend）だけでは、凡例は出ない（Version 6.6: 出すと決めたものだけを出す）＝図は変わらない
    expect(changedSections(a, fpOf({ ...fin, finish: { ...f, legend: !f.legend } }))).toEqual([]);
    const partial = { ...fin, finish: { ...f, dimension: 'partial' as const } };
    expect(changedSections(fpOf(partial), fpOf({ ...partial, finish: { ...partial.finish, dimensionNote: '間口のみ' } }))).toEqual(['finish']);
  });
  it('未確認の間は、確認の根拠は図に出ない＝書いても指紋は変わらない。前後の空白も同じ', () => {
    const f = fin.finish!;
    expect(fpOf({ ...fin, finish: { ...f, dimensionNote: '下書き' } })).toEqual(fpOf(fin));
    expect(fpOf({ ...fin, finish: { ...f, credit: `  ${f.credit} ` } })).toEqual(fpOf(fin));
    expect(model({ ...fin, finish: { ...f, dimensionNote: '下書き' } }).finish!.dimensionNote).toBe('');
  });
  it('凡例を出している図では、凡例に出る種類が増減すると、パーツ（または周辺環境）と一緒に finish も変わる', () => {
    const shown = withLegend(fin);
    const a = fpOf(shown);
    expect(changedSections(a, fpOf(addPart(shown, part('pt-table'))))).toEqual(['items', 'finish']);
    expect(changedSections(a, fpOf(addPart(shown, part('pt-chair'))))).toEqual(['items']);            // 同じ種類が増えただけ
    expect(changedSections(a, fpOf(addEnv(shown, 'pillar')))).toEqual(['env', 'finish']);
    expect(changedSections(a, fpOf(addEnv(shown, 'zone')))).toEqual(['env']);                         // 区画は凡例に出ない（図に名前が出る）
  });
  it('凡例を入れない設定なら、種類が増減しても finish は変わらない', () => {
    const off = { ...fin, finish: { ...fin.finish!, legend: false } };
    expect(changedSections(fpOf(off), fpOf(addPart(off, part('pt-table'))))).toEqual(['items']);
    expect(model(off).finish!.legend).toEqual([]);
  });
  it('雛形の編集では、寸法の確認状況だけを出す（凡例・制作表記は、案件の図のもの）', () => {
    const f = model(addEnv(fin, 'pillar'), { mode: 'template' }).finish!;
    expect(f).toEqual({ legend: [], credit: '', dimension: 'unconfirmed', dimensionNote: '', style: 2 });
    // 図に出す項目の選択は、案件の図だけのもの（雛形の図は、確認用。いつも同じ）
    const hidden = { ...fin, notes: '柱の位置', finish: ['title', 'date', 'version', 'notes'].reduce((x, p) => setShow(x, p as 'title', false), fin.finish!) };
    const t = model(hidden, { mode: 'template' });
    expect(t.finish).toEqual({ legend: [], credit: '', dimension: 'unconfirmed', dimensionNote: '', style: 2 });
    expect(t.notes).toEqual(['柱の位置']);
  });
});

describe('図に出す項目（Version 6.6）', () => {
  const base = { ...withFinish(addPart(emptyLayout(), part('pt-chair'))), notes: '電源の位置\n柱の位置' };
  const off = (l: Layout, ...p: Parameters<typeof setShow>[1][]): Layout => ({ ...l, finish: p.reduce((f, x) => setShow(f, x, false), l.finish!) });
  it('初めは、タイトル・会期・制作表記・作成日・版番号を出し、凡例・未確認事項は出さない。未確認事項の内容は、レイアウトに残る', () => {
    const m = model(base);
    expect(m.finish).toEqual({ legend: [], credit: '企画・運営設計：KitaKita Lab', dimension: 'unconfirmed', dimensionNote: '', style: 2 });
    expect(m.period).toBe('2027/3/9(火)〜3/12(金)');
    expect(m.notes).toEqual([]);
    expect(base.notes).toBe('電源の位置\n柱の位置');
    expect(model({ ...base, finish: setShow(base.finish!, 'notes', true) }).notes).toEqual(['電源の位置', '柱の位置']);
  });
  it('出さない項目は、モデルに入らない（図にも、指紋にも、出ない）', () => {
    const m = model(off(base, 'title', 'period', 'credit', 'date', 'version'));
    expect(m.finish).toEqual({ legend: [], credit: '', dimension: 'unconfirmed', dimensionNote: '', style: 2, noTitle: true, noDate: true, noVersion: true });
    expect(m.period).toBe('');
  });
  it('出す・出さないを変えると、図が変わる＝出力済みの版は、次の版になる', () => {
    const issued = issue(base, fpOf(base), '2026-12-01');
    for (const p of ['title', 'period', 'credit', 'date', 'version'] as const) {
      const next = off(issued, p);
      expect(figureState(next, fpOf(next)).status).toBe('changed');
    }
    const shown = { ...issued, finish: setShow(setShow(issued.finish!, 'legend', true), 'notes', true) };
    expect(figureState(shown, fpOf(shown)).since?.changed).toEqual(['notes', 'finish']);
  });
  it('出していない未確認事項は、書き換えても、図は変わらない（内部の記録）', () => {
    expect(fpOf({ ...base, notes: '別のメモ' })).toEqual(fpOf(base));
    const shown = { ...base, finish: setShow(base.finish!, 'notes', true) };
    expect(changedSections(fpOf(shown), fpOf({ ...shown, notes: '別のメモ' }))).toEqual(['notes']);
  });
  it('体裁の無いレイアウト（それまでの図）は、これまでどおり、未確認事項を出す', () => {
    const { finish: _f, ...plain } = base;
    expect(model(plain).notes).toEqual(['電源の位置', '柱の位置']);
  });
});

describe('文字の向き・大きさ（Version 6.6）: パーツの傾きとは別に決める', () => {
  const l0 = addPart(emptyLayout(), part('pt-banner'));
  const id = l0.items[0].id;
  const item = (l: Layout) => model(l).items[0];
  it('傾けたパーツの文字は、決めていなければ、横書き（文字の向き 0 を、モデルに持つ）。傾けていなければ、項目を持たない', () => {
    expect('textAngle' in item(l0)).toBe(false);
    const tilted = { ...l0, items: l0.items.map((i) => withAngle(i, 45)) };
    expect(item(tilted)).toMatchObject({ angle: 45, textAngle: 0 });
    // 文字の向きを決めると、その向き
    expect(item(updateItem(tilted, id, { textAngle: 45 }))).toMatchObject({ angle: 45, textAngle: 45 });
    expect(item(updateItem(l0, id, { textAngle: 90 }))).toMatchObject({ textAngle: 90 });
  });
  it('文字の大きさは、決めたものだけが、モデルに入る', () => {
    expect('textSize' in item(l0)).toBe(false);
    expect(item(updateItem(l0, id, { textSize: 24 }))).toMatchObject({ textSize: 24 });
  });
  it('文字の向き・大きさを変えると、パーツの区分が変わる（図が変わる）', () => {
    expect(changedSections(fpOf(l0), fpOf(updateItem(l0, id, { textAngle: 90 })))).toEqual(['items']);
    expect(changedSections(fpOf(l0), fpOf(updateItem(l0, id, { textSize: 24 })))).toEqual(['items']);
  });
  it('文字の無いパーツ（椅子など）は、傾けても、文字の向きを持たない', () => {
    const c = addPart(emptyLayout(), part('pt-chair'));
    expect('textAngle' in model({ ...c, items: c.items.map((i) => withAngle(i, 45)) }).items[0]).toBe(false);
  });
});

describe('凡例', () => {
  it('図で使っているものだけを、決まった順に出す', () => {
    let l = withLegend(withFinish(emptyLayout()));
    expect(model(l).finish!.legend).toEqual([]);
    for (const id of ['pt-banner', 'pt-chair-other', 'pt-table', 'pt-chair', 'pt-display', 'pt-reg', 'pt-eye', 'pt-pop-l']) l = addPart(l, part(id));
    for (const k of ['nogo', 'power', 'pillar', 'flow', 'entrance', 'passage', 'zone', 'booth', 'shop', 'wall', 'stairs', 'text'] as const) l = addEnv(l, k);
    expect(model(l).finish!.legend).toEqual(LEGEND_ORDER);
    expect(model(l).finish!.legend.map((k) => LEGEND_LABEL[k])).toEqual([
      'テーブル', '参加者席', '椅子（商談・待合など）', '展示台・花材バー', 'バナー・POP', 'パーテーション', '装飾・その他',
      '通路', '入口', '参加者の動線', '柱', '電源', '設置不可',
    ]);
  });
  it('バナーと POP は 1 つにまとめる。制作席とその他の椅子は分ける', () => {
    const m = model(addPart(addPart(addPart(withLegend(withFinish(emptyLayout())), part('pt-pop-s')), part('pt-banner')), part('pt-chair-other')));
    expect(m.finish!.legend).toEqual(['chair', 'sign']);
  });
  it('種別が削除済みのパーツ（破線で描くもの）は、凡例に数えない', () => {
    const l = addPart(withFinish(emptyLayout()), part('pt-table'));
    expect(legendOf([], model(l, {}, []).items)).toEqual([]);
    expect(model(l, {}, []).finish!.legend).toEqual([]);
  });
  it('置いていたものを全部消すと、凡例からも消える', () => {
    const l = addPart(withFinish(emptyLayout()), part('pt-table'));
    expect(model(removeItems(l, [l.items[0].id])).finish!.legend).toEqual([]);
  });
  it('凡例の言葉は決まった語彙だけ。パーツマスタの名称（内部の名前）は、モデルのどこにも入らない', () => {
    const named = parts.map((p) => ({ ...p, name: `${p.name}＠仕入れ値あり` }));
    let l = withFinish(emptyLayout());
    for (const p of named) l = addPart(l, p);
    expect(JSON.stringify(model(l, {}, named))).not.toContain('仕入れ値');
  });
});

describe('新しい種別の、図に出る項目', () => {
  const one = (kind: Parameters<typeof addEnv>[1], patch: Record<string, unknown> = {}) => {
    const l = addEnv(emptyLayout(), kind);
    return model(updateEnv(l, l.env[0].id, patch)).env[0];
  };
  it('区画は、名称・補足・色。動線は、向きと色。柱・電源・設置不可は、位置と名称だけ', () => {
    expect(Object.keys(one('zone')).sort()).toEqual(['h', 'id', 'kind', 'label', 'sublabel', 'tone', 'w', 'x', 'y']);
    expect(Object.keys(one('flow')).sort()).toEqual(['dir', 'h', 'id', 'kind', 'label', 'tone', 'w', 'x', 'y']);
    for (const k of ['pillar', 'power', 'nogo'] as const) expect(Object.keys(one(k)).sort()).toEqual(['h', 'id', 'kind', 'label', 'w', 'x', 'y']);
  });
  it('図に使わない項目（柱の色など）を変えても、指紋は変わらない', () => {
    const l = addEnv(emptyLayout(), 'pillar');
    expect(fpOf(updateEnv(l, l.env[0].id, { tone: 'pink', sublabel: 'メモ', dir: 'up' }))).toEqual(fpOf(l));
  });
  it('色・向きが未設定のときは、初期値で描く（区画は紫・動線は右向きの橙）', () => {
    expect(one('zone', { tone: undefined })).toMatchObject({ tone: 'purple', sublabel: '' });
    expect(one('flow', { tone: undefined, dir: undefined })).toMatchObject({ tone: 'orange', dir: 'right' });
  });
});

describe('ファイル名', () => {
  it('画像（PNG）は、PDF と同じ名前で、拡張子だけが違う', () => {
    expect(pdfFileName(CTX, 3)).toBe('ikyu_北街モール（中央広場）_20270309_イベント配置図_V3.pdf');
    expect(pngFileName(CTX, 3)).toBe('ikyu_北街モール（中央広場）_20270309_イベント配置図_V3.png');
    expect(pngFileName({ ...CTX, mode: 'template' }, 1)).toBe('北街モール（中央広場）_雛形.png');
  });
});
