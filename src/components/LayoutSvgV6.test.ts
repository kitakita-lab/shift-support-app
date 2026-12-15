// Version 6 の図（提出用の体裁・区画・動線・柱・電源・設置不可）と、守りたい 2 つの約束。
//   1. 体裁を有効にしていないレイアウトの図は、Version 5.3 までと 1 文字も変わらない
//   2. 図には、内部情報（収支・原価・人件費・メモ・日報の実績・管理用の ID・パーツマスタの名称）が入らない
// PDF・画像は、この SVG を画像にしたものなので、ここに無いものは PDF・画像にも入らない（実際の出力は e2e/verify.mjs で確認）。
import { createHash } from 'node:crypto';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FigureContext, figureModel } from '../domain/figure';
import { addComposite, addEnv, addPart, defaultFinish, emptyLayout, setShow, updateEnv, updateItem, withFinish } from '../domain/layout';
import { defaultComposites, defaultPartTypes, sampleData, sampleTemplate } from '../domain/seed';
import { AppData, Dir, EnvKind, Layout, PartType, Project, Warning } from '../types';
import LayoutEditor from './LayoutEditor';
import LayoutSvg, { dimensionText, figureBox, figureScale, fitSize, scaleUnit } from './LayoutSvg';

const parts = defaultPartTypes();
const part = (id: string) => parts.find((p) => p.id === id)!;
const CTX: FigureContext = { mode: 'project', projectName: '冬のワークショップ', venueName: '北街モール（中央広場）', startDate: '2027-03-09', endDate: '2027-03-12' };
const render = (layout: Layout, props: Record<string, unknown> = {}, ctx: Partial<FigureContext> = {}, partTypes: PartType[] = parts) =>
  renderToStaticMarkup(createElement(LayoutSvg, { model: figureModel(layout, partTypes, { ...CTX, ...ctx }), ...props }));
const sha = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);
const viewBox = (svg: string) => /viewBox="(-?[\d.]+) (-?[\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg)!.slice(1).map(Number);
const texts = (svg: string) => [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);
const ys = (svg: string) => [...svg.matchAll(/<text[^>]* y="(-?[\d.]+)"/g)].map((m) => Number(m[1]));
const fontOf = (svg: string, text: string) => Number(new RegExp(`<text[^>]* font-size="([\\d.]+)"[^>]*>${text}</text>`).exec(svg)?.[1]);

/** 区画・動線・柱・電源・設置不可・什器を置いたレイアウト（体裁あり） */
function rich(width = 1440, height = 1130): Layout {
  let l: Layout = withFinish(emptyLayout(width, height));
  const put = (kind: EnvKind, patch: Record<string, unknown>) => {
    const before = new Set(l.env.map((e) => e.id));
    l = addEnv(l, kind);
    l = updateEnv(l, l.env.find((e) => !before.has(e.id))!.id, patch);
  };
  put('passage', { x: 100, y: 80, w: 1200, h: 100, label: '通路' });
  put('booth', { x: 200, y: 200, w: 1000, h: 800, label: 'イベントスペース' });
  put('zone', { x: 230, y: 240, w: 500, h: 400, label: 'ワークショップ', sublabel: '運営：テスト', tone: 'pink' });
  put('zone', { x: 760, y: 240, w: 400, h: 300, label: '商談スペース', tone: 'blue' });
  put('entrance', { x: 190, y: 500, w: 12, h: 160, label: '入口', dir: 'right' });
  put('flow', { x: 240, y: 700, w: 400, h: 40, dir: 'right', label: '受付から制作へ' });
  put('pillar', { x: 200, y: 200, w: 60, h: 60, label: '柱A' });
  put('power', { x: 600, y: 950, w: 30, h: 30, label: '電源' });
  put('nogo', { x: 900, y: 880, w: 280, h: 100, label: '設置不可' });
  l = addComposite(l, defaultComposites()[0], parts);
  for (const id of ['pt-chair', 'pt-chair-other', 'pt-banner', 'pt-display', 'pt-nego']) l = addPart(l, part(id));
  return { ...l, notes: '区画の寸法\n電源の位置' };
}
/** 凡例・未確認事項も、図に出す体裁（Version 6.6 からは、初めは出さない。出すと決めた図） */
const full = (l: Layout): Layout => ({ ...l, finish: setShow(setShow(l.finish!, 'legend', true), 'notes', true) });

describe('約束 1: 体裁を有効にしていない図は、Version 5.3 までと 1 文字も変わらない', () => {
  // 変更前（Version 5.3・commit c0a8613）のコードで描いた図の要約値。図を意図して変えるとき以外は、書き換えないこと。
  // 値が変わったら、既存の案件の図（と、それを出力した PDF）が変わっている
  const data = sampleData();
  // Version 6.5 までのパーツの初期値（POPパネル（小）の表示名が、空）。Version 6.6 で、表示名を「POP小」にした（図に、名前が出る）。
  // 描き方が変わっていないことは、それまでの初期値のパーツで描いて確かめる
  const oldParts = data.partTypes.map((p) => (p.id === 'pt-pop-s' ? { ...p, shortName: '' } : p));
  const svgOf = (i: number, partTypes: PartType[] = oldParts) => renderToStaticMarkup(createElement(LayoutSvg, {
    model: figureModel(data.projects[i].layout, partTypes, { mode: 'project', projectName: data.projects[i].name, venueName: 'ラソラ札幌', startDate: data.projects[i].startDate, endDate: data.projects[i].endDate }),
    version: 1, stamp: '作成日 2026-12-01',
  }));
  it('サンプルの案件 2 件（周辺環境 17 個・パーツ 42 個・L 字 2 組・未確認事項つき）', () => {
    expect([sha(svgOf(0)), svgOf(0).length]).toEqual(['245a2945bc0e832b', 21480]);
    expect([sha(svgOf(1)), svgOf(1).length]).toEqual(['d259b89769911dfc', 21559]);
  });
  it('Version 6.6 のパーツの初期値では、POPパネル（小）に、名前（POP小）が出る。図で変わるのは、その文字だけ', () => {
    for (const i of [0, 1]) {
      const now = svgOf(i, data.partTypes);
      const labels = now.match(/<text[^>]*><tspan[^>]*>POP小<\/tspan><\/text>/g) ?? [];
      expect(labels).toHaveLength(2);
      expect(now.replace(/<text[^>]*><tspan[^>]*>POP小<\/tspan><\/text>/g, '')).toBe(svgOf(i));
    }
  });
  it('会場の雛形と、空のレイアウト', () => {
    const t = renderToStaticMarkup(createElement(LayoutSvg, { model: figureModel(sampleTemplate(), parts, { mode: 'template', projectName: '', venueName: 'ラソラ札幌', startDate: '', endDate: '' }) }));
    expect([sha(t), t.length]).toEqual(['dd847ccc19b480e6', 8139]);
    const e = renderToStaticMarkup(createElement(LayoutSvg, {
      model: figureModel({ ...emptyLayout(1000, 800), notes: '電源の位置' }, parts, { mode: 'project', projectName: 'A', venueName: 'B', startDate: '', endDate: '' }), version: 2,
    }));
    expect([sha(e), e.length]).toEqual(['8ee97b4e8901d1c6', 787]);
  });
  it('体裁なしの図には、凡例・制作表記・寸法の確認状況・斜線の定義が入らない', () => {
    const svg = svgOf(1);
    for (const s of ['凡例', '企画・運営設計', '寸法：', '配置イメージ', '<defs>', 'figure-legend', 'figure-credit']) expect(svg).not.toContain(s);
  });
});

describe('提出用の体裁', () => {
  // Version 6.6: 寸法を確認していない間は、図の下に、短い注意書きを 1 つだけ入れる（それまでは、タイトルの下の枠と、図の下の長い文の、2 か所に入れていた）
  it('寸法が未確認の図: 図の下に「※ 配置イメージ（寸法未確認）」とだけ入り、縮尺は入らない', () => {
    const svg = render(rich());
    expect(texts(svg).filter((t) => t.includes('未確認'))).toEqual(['※ 配置イメージ（寸法未確認）']);
    expect(svg).not.toContain('figure-dimension-badge');
    expect(svg).not.toContain('縮尺は正確ではありません');
    expect(svg).not.toContain('figure-scale');
  });
  it('一部確認の図: 「※ 一部の寸法は未確認」と入り、根拠は出すが、縮尺は入らない', () => {
    const l = rich();
    const svg = render({ ...l, finish: { ...l.finish!, dimension: 'partial', dimensionNote: '間口のみ確認' } });
    // 注意が先、根拠が後（根拠が長くても、注意が後ろへ押し出されない）
    expect(texts(svg).filter((t) => t.includes('未確認'))).toEqual(['※ 一部の寸法は未確認（間口のみ確認）']);
    expect(svg).not.toContain('figure-scale');
    expect(svg).not.toContain('配置イメージ');
  });
  it('確認済みの図だけ、縮尺（スケールバー）が入る。「未確認」の表示は消える', () => {
    const l = rich();
    const svg = render({ ...l, finish: { ...l.finish!, dimension: 'confirmed', dimensionNote: '12/2 区画図' } });
    expect(svg).toContain('figure-scale');
    expect(texts(svg)).toContain('寸法：確認済み（12/2 区画図）');
    expect(svg).not.toContain('figure-dimension-badge');
    expect(svg).not.toContain('未確認／');
    // スケールバーは、図面の単位（cm）そのまま: 幅 1440cm の図では 1 目盛り 100cm ＝「0・1m・2m」
    expect(texts(svg)).toEqual(expect.arrayContaining(['0', '1m', '2m']));
    expect(svg).toMatch(/data-testid="figure-scale"[^>]*><rect[^>]* width="100"/);
  });
  it('スケールバーの 1 目盛りは、図面の幅に合わせて切りのよい長さにする', () => {
    expect([600, 1000, 1440, 2000, 2400, 5000, 12000].map(scaleUnit)).toEqual([50, 100, 100, 200, 200, 500, 1000]);
    // 幅の狭い図でも、2 目盛りぶんが、図面の幅の 1/5 に収まる
    expect([100, 300, 499].map(scaleUnit)).toEqual([10, 20, 20]);
    for (const w of [100, 150, 240, 300, 499, 500, 777, 1440, 9999]) expect(scaleUnit(w) * 2).toBeLessThanOrEqual(w / 5);
  });
  it('寸法の確認状況の文', () => {
    expect(dimensionText({ dimension: 'confirmed', dimensionNote: '' })).toBe('寸法：確認済み');
    expect(dimensionText({ dimension: 'confirmed', dimensionNote: '12/2 区画図' })).toBe('寸法：確認済み（12/2 区画図）');
    expect(dimensionText({ dimension: 'partial', dimensionNote: '間口のみ' })).toBe('※ 一部の寸法は未確認（間口のみ）');
    // 未確認の間は、根拠を出さない（確認していないので）
    expect(dimensionText({ dimension: 'unconfirmed', dimensionNote: '区画図' })).toBe('※ 配置イメージ（寸法未確認）');
  });
  it('制作表記が入る。空にすれば入らない', () => {
    const l = rich();
    expect(texts(render(l))).toContain('企画・運営設計：KitaKita Lab');
    const none = render({ ...l, finish: { ...l.finish!, credit: '  ' } });
    expect(none).not.toContain('figure-credit');
  });
  it('凡例は、初めは出さない（Version 6.6）。出すと決めた図には、図で使っているものだけが、決まった言葉で入る', () => {
    expect(render(rich())).not.toContain('figure-legend');
    // それまでに作ったレイアウト（凡例を「入れる」で保存してあるもの）も、同じ（出すと決めるまで、出さない）
    expect(render({ ...rich(), finish: { ...defaultFinish(), legend: true } })).not.toContain('figure-legend');
    const svg = render(full(rich()));
    const legend = /data-testid="figure-legend">(.*?)<\/g><\/g>/s.exec(svg)![1];
    expect(texts(legend)).toEqual(['凡例', 'テーブル', '参加者席', '椅子（商談・待合など）', '展示台・花材バー', 'バナー・POP', '通路', '入口', '参加者の動線', '柱', '電源', '設置不可']);
    expect(render(full(withFinish(emptyLayout())))).not.toContain('figure-legend');     // 何も置いていなければ、凡例の枠も出さない
  });
  it('会場名・案件名・会期・作成日は、体裁ありでも入る。未確認事項は、初めは出さない（出すと決めた図にだけ、入る）', () => {
    const svg = render(rich(), { version: 2, stamp: '作成日 2026-12-01' });
    expect(texts(svg)).toEqual(expect.arrayContaining(['冬のワークショップ｜北街モール（中央広場） イベント配置図 V2', '会期 2027/3/9(火)〜3/12(金)', '作成日 2026-12-01']));
    expect(svg).not.toContain('未確認事項（要確認）');
    expect(svg).not.toContain('区画の寸法');
    const shown = render(full(rich()), { version: 2, stamp: '作成日 2026-12-01' });
    expect(texts(shown)).toEqual(expect.arrayContaining(['未確認事項（要確認）', '・区画の寸法', '・電源の位置']));
  });
  it('雛形の編集では、寸法の確認状況だけが入る（凡例・制作表記は入らない）。未確認事項は、雛形では、いつも出る（確認用の図）', () => {
    const svg = render(full(rich()), {}, { mode: 'template' });
    expect(texts(svg)).toContain('※ 配置イメージ（寸法未確認）');
    expect(svg).not.toContain('figure-legend');
    expect(svg).not.toContain('figure-credit');
    expect(texts(render(rich(), {}, { mode: 'template' }))).toEqual(expect.arrayContaining(['未確認事項（要確認）', '・区画の寸法']));
  });
});

describe('図に出す項目（Version 6.6）: 出さない項目のぶんの余白は取らず、図面を、そのぶん大きく出す', () => {
  const hide = (l: Layout, ...off: Parameters<typeof setShow>[1][]): Layout => ({ ...l, finish: off.reduce((f, p) => setShow(f, p, false), l.finish!) });
  const height = (l: Layout, props: Record<string, unknown> = { version: 1, stamp: '作成日 2026-12-01' }) => viewBox(render(l, props))[3];
  it('タイトル・会期・制作表記・作成日・版番号は、1 つずつ、出す・出さないを選べる', () => {
    const base = render(rich(), { version: 3, stamp: '作成日 2026-12-01' });
    for (const id of ['figure-title', 'figure-period', 'figure-credit', 'figure-stamp']) expect(base).toContain(id);
    expect(texts(base)).toContain('冬のワークショップ｜北街モール（中央広場） イベント配置図 V3');
    const at = (...off: Parameters<typeof setShow>[1][]) => render(hide(rich(), ...off), { version: 3, stamp: '作成日 2026-12-01' });
    expect(at('title')).not.toContain('figure-title');
    expect(at('title')).toContain('figure-period');
    expect(at('period')).not.toContain('figure-period');
    expect(at('credit')).not.toContain('figure-credit');
    expect(at('date')).not.toContain('figure-stamp');
    expect(at('date')).not.toContain('作成日');
    // 版番号だけを外す: タイトルは残り、「V3」が付かない
    expect(texts(at('version'))).toContain('冬のワークショップ｜北街モール（中央広場） イベント配置図');
    expect(at('version')).not.toContain('イベント配置図 V3');
  });
  it('出さない項目のぶんだけ、図の全体（用紙に収める枠）が、低くなる＝図面が、大きく出る。図面そのものの大きさ（幅・高さ）は、変わらない', () => {
    const l = rich();
    const all = height(full(l)), std = height(l);
    expect(std).toBeLessThan(all);                                                         // 凡例・未確認事項を出さないぶん
    const noHead = height(hide(l, 'title', 'period'));
    expect(noHead).toBeLessThan(std);
    const bare = hide(l, 'title', 'period', 'credit', 'date', 'version');
    const min = height(bare);
    expect(min).toBeLessThan(noHead);
    // 何も出さない図: 図面の上に、わずかな余白（8）。下は、寸法の注意書きの 1 行だけ
    const [x, top, w, h] = viewBox(render(bare, { version: 1, stamp: '作成日 2026-12-01' }));
    expect([x, top, w]).toEqual([0, -8, l.width]);
    expect(h - l.height).toBeLessThan(70);
    const box = figureBox(figureModel(bare, parts, CTX));
    expect([box.x, box.y, box.w, box.h]).toEqual([x, top, w, h]);
  });
  it('出す・出さないは、案件の図だけ。雛形の図（確認用）は、これまでどおり', () => {
    const bare = hide(rich(), 'title', 'period', 'credit', 'date', 'version');
    const svg = render(bare, {}, { mode: 'template' });
    expect(texts(svg)).toContain('北街モール（中央広場） 雛形');
  });
});

describe('体裁ありの図の枠と文字の大きさ', () => {
  it('凡例・未確認事項・いちばん下の行のぶんだけ、図が縦に伸びる。どの文字も、図の中に収まる', () => {
    for (const l of [full(rich()), full(rich(2880, 1800)), { ...full(rich(600, 500)), notes: Array.from({ length: 12 }, (_, i) => `確認事項その${i + 1}`).join('\n') }, rich()]) {
      const svg = render(l, { version: 1, stamp: '作成日 2026-12-01' });
      const [x, top, w, h] = viewBox(svg);
      expect([x, w]).toEqual([0, l.width]);
      for (const y of ys(svg)) {
        expect(y).toBeGreaterThan(top);
        expect(y).toBeLessThan(top + h);
      }
      const box = figureBox(figureModel(l, parts, CTX));
      expect([box.x, box.y, box.w, box.h]).toEqual([x, top, w, h]);
    }
  });
  it('大きな図面では、タイトル・凡例・未確認事項の文字を、図面の幅に合わせて大きくする（印刷したときに読める大きさを保つ）', () => {
    expect(figureScale({ width: 1440, finish: undefined })).toBe(1);
    expect(figureScale({ width: 2880, finish: undefined })).toBe(1);                 // 体裁なしは、従来どおり
    const f = { style: 2 as const, legend: [], credit: '', dimension: 'unconfirmed' as const, dimensionNote: '' };
    expect([900, 1440, 2160, 2880].map((width) => figureScale({ width, finish: f }))).toEqual([1, 1, 1.5, 2]);
    const big = render(full(rich(2880, 1800)));
    expect(fontOf(big, '凡例')).toBe(30);
    expect(fontOf(big, '・区画の寸法')).toBe(32);
    expect(fontOf(render(full(rich())), '凡例')).toBe(15);
  });
  it('図の中の文字（グループ名・入口の名前・テーブルの番号）も、同じ倍率で大きくする。体裁なしは、従来の大きさのまま', () => {
    const big = render(rich(2880, 1800));
    expect(fontOf(big, 'L字①')).toBe(44);
    expect(fontOf(big, '入口')).toBe(36);
    expect(Number(/<tspan[^>]* font-size="([\d.]+)"[^>]*>①-1<\/tspan>/.exec(big)![1])).toBe(30);
    const { finish: _f, ...plain } = rich(2880, 1800);
    const legacy = render(plain);
    expect(fontOf(legacy, 'L字①')).toBe(22);
    expect(fontOf(legacy, '入口')).toBe(18);
    expect(Number(/<tspan[^>]* font-size="([\d.]+)"[^>]*>①-1<\/tspan>/.exec(legacy)![1])).toBe(15);
  });
  it('長いタイトルは、図面の幅に収まる大きさに縮める', () => {
    const svg = render(rich(), {}, { projectName: 'とても長い名前のイベント'.repeat(4) });
    const size = fontOf(svg, 'とても長い名前のイベント'.repeat(4) + '｜北街モール（中央広場） イベント配置図 V1');
    expect(size).toBeLessThan(36);
    expect(size * (12 * 4 + 22)).toBeLessThanOrEqual(1440);
  });
  it('幅の狭い図・長い根拠・長い制作表記でも、寸法の確認状況（未確認の注意書き）・制作表記・スケールバーが、図の外にはみ出さない', () => {
    // 文字幅の概算（全角 1・半角 0.58）。実際の字形での確認は、e2e/verify.mjs の F13
    const units = (t: string) => [...t].reduce((s, ch) => s + (ch.charCodeAt(0) < 0x2000 ? 0.58 : 1), 0);
    const num = (tag: string, name: string) => Number(new RegExp(` ${name}="(-?[\\d.]+)"`).exec(tag)![1]);
    const long = 'あ'.repeat(80);
    let checked = 0;
    for (const W of [100, 160, 300, 600, 1440, 2880]) {
      for (const dimension of ['unconfirmed', 'partial', 'confirmed'] as const) {
        for (const [credit, note] of [[long, long], ['企画・運営設計：KitaKita Lab', '12/2 区画図'], ['', '']]) {
          const svg = render({ ...withFinish(emptyLayout(W, 400)), finish: { legend: true, credit, dimension, dimensionNote: note } });
          const dim = /<text[^>]*data-testid="figure-dimension"[^>]*>([^<]*)<\/text>/.exec(svg)!;
          expect(num(dim[0], 'x') + units(dim[1]) * num(dim[0], 'font-size')).toBeLessThanOrEqual(W);
          expect(num(dim[0], 'font-size')).toBeGreaterThan(1);                                  // 読めない大きさ（0）にしない
          // 確認の根拠が 1 行に入らないときは、根拠だけが次の行に分かれる（その行も、図の中に収まる）
          const noteRow = /<text[^>]*data-testid="figure-dimension-note"[^>]*>([^<]*)<\/text>/.exec(svg);
          if (noteRow) {
            expect(dimension).not.toBe('unconfirmed');
            expect(noteRow[1]).toBe(`（${note}）`);
            expect(num(noteRow[0], 'x') + units(noteRow[1]) * num(noteRow[0], 'font-size')).toBeLessThanOrEqual(W);
            expect(num(noteRow[0], 'y')).toBeGreaterThan(num(dim[0], 'y'));
          }
          // 根拠は、未確認でなければ、必ずどこかに出る
          if (dimension !== 'unconfirmed' && note) expect(dim[1].endsWith(`（${note}）`) || !!noteRow).toBe(true);
          const cr = /<text[^>]*data-testid="figure-credit"[^>]*>([^<]*)<\/text>/.exec(svg);
          expect(!!cr).toBe(credit !== '');
          if (cr) expect(num(cr[0], 'x') - units(cr[1]) * num(cr[0], 'font-size')).toBeGreaterThanOrEqual(0);
          // タイトルの下の枠（「配置イメージ・寸法未確認」）は、Version 6.6 で無くした（注意書きは、図の下の 1 行だけ）
          expect(svg).not.toContain('figure-dimension-badge');
          expect(dim[1].startsWith(dimension === 'confirmed' ? '寸法：確認済み' : dimension === 'partial' ? '※ 一部の寸法は未確認' : '※ 配置イメージ（寸法未確認）')).toBe(true);
          const bar = /data-testid="figure-scale"[^>]*><rect([^>]*)><\/rect><rect([^>]*)>/.exec(svg);
          expect(!!bar).toBe(dimension === 'confirmed');
          if (bar) expect(num(bar[2], 'x') + num(bar[2], 'width')).toBeLessThanOrEqual(W);
          checked += 1;
        }
      }
    }
    expect(checked).toBe(6 * 3 * 3);
    // ふつうの幅・ふつうの長さでは、縮めない（読みやすい大きさのまま）
    expect(fitSize('※ 配置イメージ（寸法未確認）', 1440 - 40, 15)).toBe(15);
    expect(fitSize('あ'.repeat(100), 500, 15)).toBeCloseTo(4.7, 1);
    expect(fitSize('', 500, 15)).toBe(15);
    expect(fitSize('あ', -10, 15)).toBe(0);
  });
  it('幅の狭い図でも、凡例の項目が、図の外にはみ出さない（いちばん長い項目が 1 行に入らないときは、凡例の全体を小さくする）', () => {
    const units = (t: string) => [...t].reduce((s, ch) => s + (ch.charCodeAt(0) < 0x2000 ? 0.58 : 1), 0);
    for (const W of [100, 160, 240, 300, 600, 1440, 2880]) {
      const l = { ...full(rich()), width: W };                             // 凡例の項目が、すべて出るレイアウト
      const svg = render(l);
      const k = Math.max(1, W / 1440);
      const legend = /data-testid="figure-legend">(.*?)<\/g><\/g>/s.exec(svg)![1];
      const box = /^<rect x="([\d.]+)"[^>]* width="([\d.]+)"/.exec(legend)!.slice(1).map(Number);
      const labels = [...legend.matchAll(/<text x="([\d.]+)"[^>]*font-size="([\d.]+)"[^>]*>([^<]*)<\/text>/g)].map((m) => ({ text: m[3], x: Number(m[1]), size: Number(m[2]) }));
      expect(labels.map((t) => t.text)).toEqual(['凡例', 'テーブル', '参加者席', '椅子（商談・待合など）', '展示台・花材バー', 'バナー・POP', '通路', '入口', '参加者の動線', '柱', '電源', '設置不可']);
      // どの文字も、凡例の枠（＝図の幅から、左右の余白を引いた範囲）の中に収まる
      for (const t of labels) {
        expect(t.x).toBeGreaterThanOrEqual(box[0]);
        expect(t.x + units(t.text) * t.size).toBeLessThanOrEqual(box[0] + box[1] + 0.001);
        expect(t.size).toBeGreaterThan(2);
      }
      // いちばん長い項目が 1 行に入る幅（600cm 以上）では、文字の大きさは、これまでどおり（図の倍率どおり）
      const item = labels.find((t) => t.text === 'テーブル')!.size;
      if (W >= 600) expect(item).toBe(14 * k);
      else expect(item).toBeLessThan(14);
    }
  });
  it('確認の根拠が長いときは、根拠だけを次の行に分ける。注意の文（一部の寸法は未確認）は、元の大きさのまま', () => {
    const size = (svg: string, id: string) => Number(new RegExp(`<text[^>]* font-size="([\\d.]+)"[^>]*data-testid="${id}"`).exec(svg)?.[1]);
    const text = (svg: string, id: string) => new RegExp(`data-testid="${id}"[^>]*>([^<]*)</text>`).exec(svg)?.[1];
    const long = '確認の根拠'.repeat(20);                                               // 注意の文と続けては、1 行に入らない長さ
    const at = (dimension: 'partial' | 'confirmed', note: string, w = 1440) => render({ ...withFinish(emptyLayout(w, 900)), finish: { ...defaultFinish(), dimension, dimensionNote: note } });
    // 短い根拠: 1 行に続けて書く
    const short = at('partial', '間口のみ確認');
    expect(text(short, 'figure-dimension')).toBe('※ 一部の寸法は未確認（間口のみ確認）');
    expect(short).not.toContain('figure-dimension-note');
    // 長い根拠: 注意の文は 15（元の大きさ）のまま。根拠は、次の行に、幅に収まる大きさで
    const split = at('partial', long);
    expect(text(split, 'figure-dimension')).toBe('※ 一部の寸法は未確認');
    expect(size(split, 'figure-dimension')).toBe(15);
    expect(text(split, 'figure-dimension-note')).toBe(`（${long}）`);
    expect(size(split, 'figure-dimension-note')).toBeLessThanOrEqual(15);
    expect(size(split, 'figure-dimension-note')).toBeGreaterThan(8);
    // 確認済みでも同じ
    const done = at('confirmed', long);
    expect(text(done, 'figure-dimension')).toBe('寸法：確認済み');
    expect(text(done, 'figure-dimension-note')).toBe(`（${long}）`);
    // 幅の狭い「確認済み」の図: 寸法の文は、スケールバーの右に入らないので、次の行の左端から書く（読める大きさ）
    const narrow = at('confirmed', '', 110);
    expect(size(narrow, 'figure-dimension')).toBeGreaterThan(5);
    expect(Number(/<text x="([\d.]+)"[^>]*data-testid="figure-dimension"/.exec(narrow)![1])).toBe(20);
  });
  it('未確認事項の長い行は、枠の幅に収まるように、文字を小さくする（体裁あり）。ふつうの長さの行は、元の大きさ', () => {
    const units = (t: string) => [...t].reduce((s, ch) => s + (ch.charCodeAt(0) < 0x2000 ? 0.58 : 1), 0);
    const long = '区画の形状と寸法'.repeat(12);                                             // 96 文字
    for (const W of [600, 1440, 2880]) {
      const svg = render(full({ ...withFinish(emptyLayout(W, 600)), notes: `電源の位置\n${long}` }));
      const k = Math.max(1, W / 1440);
      const line = (t: string) => new RegExp(`<text x="([\\d.]+)"[^>]* font-size="([\\d.]+)"[^>]*>・${t}</text>`).exec(svg)!.slice(1).map(Number);
      expect(line('電源の位置')[1]).toBe(16 * k);
      const [x, size] = line(long);
      expect(size).toBeLessThan(16 * k);
      expect(x + units(`・${long}`) * size).toBeLessThanOrEqual(W - 20 * k);
    }
    // 体裁なしの図は、従来のまま（文字を小さくしない）
    const { finish: _f, ...plain } = { ...withFinish(emptyLayout(600, 600)), notes: long };
    expect(fontOf(render(plain), `・${long}`)).toBe(16);
  });
  it('文字（周辺環境の「文字」）も、体裁ありの大きな図では、同じ倍率で大きくできる。体裁なしは、従来の上限のまま', () => {
    let l = addEnv(withFinish(emptyLayout(2880, 1800)), 'text');
    l = updateEnv(l, l.env[0].id, { x: 100, y: 100, w: 600, h: 100, label: '搬入口' });
    const size = (svg: string) => Number(/<tspan[^>]* font-size="([\d.]+)"[^>]*>搬入口<\/tspan>/.exec(svg)![1]);
    expect(size(render(l))).toBe(52);
    const { finish: _f, ...plain } = l;
    expect(size(render(plain))).toBe(26);
  });
  it('幅の狭い図では、寸法の確認状況と制作表記を 2 行に分ける（重ならない）', () => {
    const y = (svg: string, id: string) => Number(new RegExp(`<text[^>]* y="([\\d.]+)"[^>]*data-testid="${id}"`).exec(svg)![1]);
    // 注意書きが短くなったので（Version 6.6）、幅 600 では、1 行に並ぶ。もっと狭い図で、2 行に分かれる
    const narrow = render(withFinish(emptyLayout(400, 500)));
    expect(y(narrow, 'figure-credit')).toBeGreaterThan(y(narrow, 'figure-dimension'));
    const mid = render(withFinish(emptyLayout(600, 500)));
    expect(y(mid, 'figure-credit')).toBe(y(mid, 'figure-dimension'));
    const wide = render(withFinish(emptyLayout(1440, 900)));
    expect(y(wide, 'figure-credit')).toBe(y(wide, 'figure-dimension'));
  });
});

describe('区画・動線・柱・電源・設置不可の描き方', () => {
  const svg = render(rich());
  const at = (s: string) => { const i = svg.indexOf(s); expect(i).toBeGreaterThan(-1); return i; };
  it('区画の名前・補足が図に出る。名前は、パーツより上（後ろ）に描く', () => {
    expect(texts(svg)).toEqual(expect.arrayContaining(['ワークショップ', '運営：テスト', '商談スペース']));
    expect(at('>ワークショップ</text>')).toBeGreaterThan(at('>L字①</text>'));
  });
  it('柱・電源・動線・設置不可は、パーツより上（後ろ）に描く。区画そのものは、パーツより下（前）', () => {
    const lastItem = at('>L字①</text>');
    for (const s of ['<ellipse', '<polygon', '>受付から制作へ</text>', `url(#kkl-hatch)" stroke="#b3261e" stroke-width="1.6"`]) expect(at(s)).toBeGreaterThan(lastItem);
    expect(at('fill-opacity="0.62"')).toBeLessThan(at('>①-1</tspan>'));
  });
  it('斜線の定義は、設置不可があるときだけ入る', () => {
    expect(svg).toContain('<defs><pattern id="kkl-hatch"');
    let l = withFinish(emptyLayout());
    l = addEnv(l, 'zone');
    expect(render(l)).not.toContain('<defs>');
  });
  it('動線の矢印は、向きのとおりに描く', () => {
    const arrow = (dir: Dir) => {
      let l = addEnv(emptyLayout(), 'flow');
      l = updateEnv(l, l.env[0].id, { x: 100, y: 200, w: 300, h: 40, dir });
      return /<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)"/.exec(render(l))!.slice(1).map(Number);
    };
    expect(arrow('right')).toEqual([100, 220, 400, 220]);
    expect(arrow('left')).toEqual([400, 220, 100, 220]);
    expect(arrow('down')).toEqual([250, 200, 250, 240]);
    expect(arrow('up')).toEqual([250, 240, 250, 200]);
  });
  it('体裁なしのレイアウトにも、区画・柱などは置ける（描ける）', () => {
    let l = emptyLayout();
    for (const k of ['zone', 'flow', 'pillar', 'power', 'nogo'] as EnvKind[]) l = addEnv(l, k);
    const plain = render(l);
    expect(texts(plain)).toEqual(expect.arrayContaining(['区画名', '電源', '設置不可']));
    expect(plain).not.toContain('figure-legend');
  });
});

describe('約束 2: 図に内部情報が入らない', () => {
  /** 文字と数値を、目印（LEAK_n・7 桁の数）に置き換える。真偽値・null はそのまま */
  let n = 0;
  const poison = <T>(v: T): T => {
    if (typeof v === 'string') return `LEAK_${++n}` as T;
    if (typeof v === 'number') return (7000000 + ++n) as T;
    if (Array.isArray(v)) return v.map(poison) as T;
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, poison(x)])) as T;
    return v;
  };
  // 数の目印は「7 で始まる 7 桁ちょうど」。座標の小数（…57999999…）を拾わないよう、前後が数字・小数点でないものだけを見る
  const LEAK = /LEAK_\d+|(?<![\d.])7\d{6}(?![\d.])/;

  /** 内部の欄すべてに目印を入れた、案件とマスタ */
  function poisoned(): { data: AppData; project: Project } {
    n = 0;
    const base = sampleData();
    const src = base.projects[1];
    // 図に出るもの（そのまま残す）: 配置（位置・向き・表示名）・周辺環境・注記・未確認事項・体裁（凡例・未確認事項も、出す）
    let layout: Layout = { ...full(rich()), items: [], groups: [] };
    layout = addComposite(layout, defaultComposites()[0], parts);
    for (const p of parts) layout = addPart(layout, p);
    layout = updateItem(layout, layout.items[0].id, { label: '受付' });
    // 管理用の ID を、目印に置き換える（パーツ・要素・グループ・パーツの種別）
    const typeId = new Map(parts.map((p) => [p.id, poison(p.id)]));
    const groupId = new Map(layout.groups.map((g) => [g.id, poison(g.id)]));
    layout = {
      ...layout,
      env: layout.env.map((e) => ({ ...e, id: poison(e.id) })),
      items: layout.items.map((i) => ({ ...i, id: poison(i.id), partTypeId: typeId.get(i.partTypeId)!, ...(i.groupId ? { groupId: groupId.get(i.groupId)! } : {}) })),
      groups: layout.groups.map((g) => ({ ...g, id: groupId.get(g.id)! })),
      // 出力の記録（版・日付・指紋）も、図には出ない
      version: 3, issued: [{ version: 1, issuedAt: poison('2026-11-01'), fp: { title: poison('x'), env: poison('y') } }],
    };
    const partTypes = parts.map((p) => ({
      ...p, id: typeId.get(p.id)!,
      // 図に使うのは、表示名・区分・寸法・番号の有無・椅子の役割。名称・単価・単位・保有数は、内部のもの
      name: poison(p.name), unitCost: poison(p.unitCost), stockQty: poison(p.stockQty),
    }));
    const venue = {
      ...base.venues[0], id: poison('v'), name: '北街モール（中央広場）',
      feeFixed: poison(0), feePerDay: poison(0), feeRatePct: poison(0), memo: poison(''), reportNames: [poison('')],
      facts: [poison({ id: '', label: '', value: '', basis: 'official' as const, source: '', checkedAt: '' })],
      template: { ...base.venues[0].template, notes: poison('') },
    };
    const project: Project = {
      ...poison({ ...src, layout: undefined, name: '', startDate: '', endDate: '' }),
      name: CTX.projectName, startDate: CTX.startDate, endDate: CTX.endDate,
      status: src.status, venueId: venue.id, layout,
      jcos: poison({ enabled: true, unitPrice: 1, unitCost: 2, unitCosts: { a: 3 }, dailyFee: 4, partTimerPay: 5, days: { '2027-03-09': { partTimers: 2 } }, extras: [{ id: 'x', name: '追加', amount: 6 }] }) as unknown as Project['jcos'],
      actualsManual: poison({ '2027-03-09': 12 }),
      reportSync: poison({ venueId: 'v', syncedAt: 't', days: [{ date: 'd', count: 1, groups: 2, people: 3, contents: [{ name: 'c', count: 4 }] }], unmatched: [{ name: 'u', dates: ['d'] }] }) as unknown as Project['reportSync'],
      reportSource: poison({ url: 'https://example.invalid/sheet', sheet: 's' }) as unknown as Project['reportSource'],
    };
    const data: AppData = {
      staff: poison(base.staff), contents: poison(base.contents), composites: poison(base.composites),
      venues: [venue], partTypes, projects: [project],
    };
    return { data, project };
  }

  it('目印を入れた内部の欄（収支・原価・人件費・メモ・日報の実績・会場費・会場情報・単価・保有数・名称・ID）が、図のどこにも出ない', () => {
    const { data, project } = poisoned();
    // 目印が実際に入っていることを先に確かめる（何も入っていなければ、この検査は意味がない）
    const all = JSON.stringify(data);
    expect(all.match(/LEAK_\d+/g)!.length).toBeGreaterThan(150);
    expect(all.match(/(?<![\d.])7\d{6}(?![\d.])/g)!.length).toBeGreaterThan(60);
    for (const status of ['unconfirmed', 'partial', 'confirmed'] as const) {
      const layout = { ...project.layout, finish: { ...project.layout.finish!, dimension: status, dimensionNote: '区画図で確認' } };
      const svg = renderToStaticMarkup(createElement(LayoutSvg, {
        model: figureModel(layout, data.partTypes, { ...CTX, venueName: data.venues[0].name }), version: 3, stamp: '作成日 2026-12-01',
        selectedItemIds: [layout.items[0].id], selectedEnvId: layout.env[0].id, gridCm: 50,
      }));
      expect(svg.match(LEAK)).toBeNull();
      // 図として成り立っていること（中身が空なら、漏れていないのは当たり前なので）
      expect(texts(svg)).toEqual(expect.arrayContaining(['冬のワークショップ｜北街モール（中央広場） イベント配置図 V3', '凡例', 'ワークショップ', '設置不可', '企画・運営設計：KitaKita Lab']));
      expect(svg).toContain('>受付</tspan>');
      expect((svg.match(/<rect /g) ?? []).length).toBeGreaterThan(30);
    }
  });
  it('編集画面ごと描いても、図の部分（PDF・画像になる SVG）には内部情報が出ない。図の外の操作欄には、パーツの名称などが出ている', () => {
    const { data, project } = poisoned();
    // 図の外に出る警告（パーツの名称が入る）も渡す
    const warnings: Warning[] = [
      { severity: 'warn', target: 'layout:outside', message: `図面の外にパーツがあります（${data.partTypes[0].name}）` },
      { severity: 'warn', target: `part:${data.partTypes[1].id}`, message: `${data.partTypes[1].name} が保有数を超えています` },
    ];
    for (const mode of ['project', 'template'] as const) {
      // 雛形の未確認事項は、図に出すために書くもの（図に出る）。ここでは、図に出ないはずのものだけに目印を入れる
      const html = renderToStaticMarkup(createElement(LayoutEditor, {
        mode, layout: mode === 'project' ? project.layout : { ...data.venues[0].template, notes: '柱の位置', finish: defaultFinish() }, onChange: () => {},
        partTypes: data.partTypes, composites: data.composites, projectName: project.name, venueName: data.venues[0].name,
        startDate: project.startDate, endDate: project.endDate, warnings, facts: data.venues[0].facts,
      }));
      const figures = html.match(/<svg[^>]*class="layout-svg"[\s\S]*?<\/svg>/g)!;
      expect(figures).toHaveLength(1);
      expect(figures[0].match(LEAK)).toBeNull();
      expect(texts(figures[0]).length).toBeGreaterThan(mode === 'project' ? 20 : 3);
      // 目印は、画面までは届いている（図の外の操作欄に、パーツの名称が出ている）。届いていなければ、この検査は意味がない
      if (mode === 'project') expect(html.replace(figures[0], '').match(/LEAK_\d+/g)!.length).toBeGreaterThan(10);
    }
  });
  it('雛形の図にも、会場の内部情報（会場費・メモ・別名・会場情報・ID）が出ない', () => {
    const { data } = poisoned();
    const v = data.venues[0];
    const svg = renderToStaticMarkup(createElement(LayoutSvg, {
      model: figureModel({ ...v.template, notes: '柱の位置', finish: defaultFinish() }, data.partTypes, { mode: 'template', projectName: '', venueName: v.name, startDate: '', endDate: '' }),
    }));
    expect(svg.match(LEAK)).toBeNull();
    expect(texts(svg)).toContain('北街モール（中央広場） 雛形');
  });
  it('図に出る属性は、描くためのものだけ（要素の ID・data- の内部情報を持たない）', () => {
    const { data, project } = poisoned();
    const svg = renderToStaticMarkup(createElement(LayoutSvg, { model: figureModel(project.layout, data.partTypes, CTX), version: 1 }));
    expect([...svg.matchAll(/ id="([^"]+)"/g)].map((m) => m[1])).toEqual(['kkl-hatch']);          // 斜線の定義だけ
    expect([...new Set([...svg.matchAll(/ (data-[a-z-]+)=/g)].map((m) => m[1]))].sort()).toEqual(['data-testid']);
    expect([...new Set([...svg.matchAll(/ data-testid="([^"]+)"/g)].map((m) => m[1]))].sort()).toEqual(['figure-credit', 'figure-dimension', 'figure-legend', 'figure-period', 'figure-title']);
  });
  it('図形・テキスト・画像（フリーパーツ）を置いた図でも、同じ。足すのは、種別（data-free）と、画像の置き方（data-img。位置・大きさ・傾き・反転だけ）', () => {
    const { data, project } = poisoned();
    let layout = project.layout;
    const put = (kind: EnvKind, patch: Record<string, unknown>) => {
      const before = new Set(layout.env.map((e) => e.id));
      layout = addEnv(layout, kind);
      layout = updateEnv(layout, layout.env.find((e) => !before.has(e.id))!.id, patch);
    };
    put('rect', { x: 300, y: 300, w: 200, h: 100, label: '受付台' });
    put('arrow', { x: 300, y: 450, w: 300, h: 40, label: '' });
    put('label', { x: 600, y: 300, w: 300, h: 60, label: 'ご案内' });
    put('image', { x: 700, y: 500, w: 200, h: 100, img: 'img-1', label: '社内用の画像の名前' });
    layout = { ...layout, env: layout.env.map((e) => (e.kind === 'rect' || e.kind === 'arrow' || e.kind === 'label' || e.kind === 'image' ? { ...e, id: poison(e.id) } : e)) };
    const src = 'data:image/png;base64,AAAA';
    const svg = renderToStaticMarkup(createElement(LayoutSvg, { model: figureModel(layout, data.partTypes, CTX), version: 1, images: { 'img-1': { src } } }));
    expect(svg.match(LEAK)).toBeNull();
    expect(svg).not.toContain('社内用の画像の名前');                                        // 画像の名称は、図に出ない
    expect(svg).not.toContain('img-1');                                                    // 画像の番号も、図に出ない
    expect(svg).toContain('>ご案内</tspan>');
    expect(svg).toContain('>受付台</tspan>');
    expect([...svg.matchAll(/ id="([^"]+)"/g)].map((m) => m[1])).toEqual(['kkl-hatch']);
    expect([...new Set([...svg.matchAll(/ (data-[a-z-]+)=/g)].map((m) => m[1]))].sort()).toEqual(['data-free', 'data-img', 'data-testid']);
    expect([...new Set([...svg.matchAll(/ data-free="([^"]+)"/g)].map((m) => m[1]))].sort()).toEqual(['arrow', 'image', 'label', 'rect']);
    const img = /data-img="([^"]+)"/.exec(svg)![1].replace(/&quot;/g, '"');
    expect(JSON.parse(img)).toEqual({ x: 700, y: 500, w: 200, h: 100, angle: 0, flipX: false, flipY: false });
  });
});
