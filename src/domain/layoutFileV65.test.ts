// Version 6.5 で足した、レイアウトファイルの中身（斜めの配置・会場図〔背景に敷く画像〕）。
// 守りたいこと:
//   - 傾き・会場図を使っていない図のファイルは、これまでと同じ形・同じ版（版 1。前の版のアプリでも、読み込める）
//   - 傾き・会場図は、書き出して読み込むと、同じ図になる。画像と、置き方は、組で受け渡す（片方だけを、書かない・読まない）
//   - 画像は、このアプリが作る形（JPEG・PNG の data URL）だけを受け取る。読めないものが 1 つでもあれば、丸ごと取り込まない
//   - 画像を取り込まないとき（会場を選んでいない案件 など）は、置き方も取り込まない（いまの置き方を残す）
//   - ファイルには、内部の ID を入れない（画像の id は、読み込んだ側で、画像から作り直す）
import { describe, expect, it } from 'vitest';
import { Layout, LayoutBg, PartType, VenueMap } from '../types';
import { figureModel, fingerprint, makeMap } from './figure';
import { emptyLayout, setEnvAngle, turnItems } from './layout';
import {
  LAYOUT_FILE_VERSION, LayoutFile, applyLayoutImport, buildLayoutFile, buildTemplateFile, fileSummary, mapFromFile, parseLayoutFile, planLayoutImport, templateFromFile,
} from './layoutFile';
import { sampleData } from './seed';

const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
const MAP: VenueMap = makeMap(JPEG, 1200, 800);
const BG: LayoutBg = { x: 0, y: 95, w: 1440, h: 960, opacity: 0.6 };
const CTX = { mode: 'project' as const, projectName: '案件', venueName: '北街モール（中央広場）', startDate: '2027-03-09', endDate: '2027-03-12' };
const fpOf = (l: Layout, pts: PartType[], mapId?: string) => fingerprint(figureModel(l, pts, { ...CTX, ...(mapId ? { map: { id: mapId, w: MAP.w, h: MAP.h } } : {}) }));
const parse = (file: unknown) => parseLayoutFile(JSON.stringify(file));
const parseOk = (file: unknown): LayoutFile => { const r = parse(file); if (!r.ok) throw new Error(r.message); return r.file; };

const data = sampleData();
const parts = data.partTypes;
const venue = data.venues[0];
/** サンプルの配置（傾き・会場図は、使っていない） */
const base: Layout = data.projects[1].layout;
/** サンプルの配置の、パーツ 3 個・グループ 1 組・周辺店舗 1 つを、斜めにしたもの */
function angled(): Layout {
  let l = base;
  const singles = l.items.filter((i) => !i.groupId).slice(0, 3).map((i) => i.id);
  [45, 30, 112.5].forEach((deg, k) => { l = turnItems(l, [singles[k]], deg, parts); });
  const g = l.groups[0];
  l = turnItems(l, l.items.filter((i) => i.groupId === g.id).map((i) => i.id), 15, parts);
  return setEnvAngle(l, l.env.find((e) => e.kind === 'shop')!.id, 20);
}
/** サンプルの配置に、会場図を敷いたもの（90° 回して、縮尺を合わせた、という置き方） */
const laid: Layout = { ...base, bg: { ...BG, angle: 90, scaled: MAP.id } };

describe('ファイルの版（傾き・会場図を使っていなければ、これまでと同じ）', () => {
  it('前提: サンプルの配置は、傾きも、会場図も、使っていない', () => {
    expect(base.items.length).toBeGreaterThan(10);
    expect(base.items.some((i) => i.angle) || base.env.some((e) => e.angle) || !!base.bg).toBe(false);
    expect(base.groups.length).toBeGreaterThan(0);
  });
  it('使っていない図: 版 1。傾き・置き方・画像の項目そのものが、ファイルに無い（会場に画像があっても、この図に敷いていなければ、入れない）', () => {
    const file = buildLayoutFile('北街モール', base, parts, MAP);
    expect(file.version).toBe(1);
    const text = JSON.stringify(file);
    for (const key of ['"angle"', '"bg"', '"map"', JPEG]) expect(text).not.toContain(key);
    expect(fileSummary(file).map).toBe(false);
    // 雛形も、同じ
    const t = buildTemplateFile(venue);
    expect(t.version).toBe(1);
    for (const key of ['"angle"', '"bg"', '"map"']) expect(JSON.stringify(t)).not.toContain(key);
  });
  it('パーツ・周辺環境を傾けた図／会場図を敷いた図／画像のある会場の雛形: 版 2', () => {
    const one = turnItems(base, [base.items[0].id], 45, parts);
    expect(buildLayoutFile('', one, parts).version).toBe(2);
    expect(buildLayoutFile('', setEnvAngle(base, base.env[0].id, 30), parts).version).toBe(2);
    expect(buildLayoutFile('', laid, parts, MAP).version).toBe(2);
    expect(buildTemplateFile({ ...venue, map: MAP }).version).toBe(2);
    // 読み込める、いちばん新しい版は、4（Version 7.4。パーツの形・色・絵・設置区分・重なり順を使ったファイル。special.test.ts）
    expect(LAYOUT_FILE_VERSION).toBe(4);
  });
  it('画像の無い置き方は、書かない（会場から、画像が消えている。読み込んだ側で、敷くものが無い）', () => {
    const f = buildLayoutFile('北街モール', laid, parts);
    expect([f.version, 'bg' in f.layout, 'map' in f]).toEqual([1, false, false]);
    const t = buildTemplateFile({ ...venue, template: { ...venue.template, bg: BG } });
    expect([t.version, 'bg' in t.layout, 'map' in t]).toEqual([1, false, false]);
  });
  it('雛形のファイルには、雛形での置き方が無くても、会場の画像を入れる（画像を、別の端末・別の会場の行へ、受け渡せるように）', () => {
    const t = buildTemplateFile({ ...venue, map: MAP });
    expect(t.map).toEqual({ src: JPEG, w: 1200, h: 800 });
    expect('bg' in t.layout).toBe(false);
    expect(buildTemplateFile({ ...venue, map: MAP, template: { ...venue.template, bg: BG } }).layout.bg).toEqual(BG);
  });
  it('ファイルの画像には、内部の ID を入れない（読み込んだ側で、画像から作り直す）。画像の要約値が入るのは、縮尺を合わせた印（どの画像で合わせたか）だけ', () => {
    const f = buildLayoutFile('北街モール', laid, parts, MAP);
    expect(Object.keys(f.map!).sort()).toEqual(['h', 'src', 'w']);
    expect(f.layout.bg!.scaled).toBe(MAP.id);
    // 読み込んだ側が、画像から作り直す値と、同じ（読み込んだあとも、縮尺を合わせた会場図として扱われる）
    expect(mapFromFile(parseOk(f))!.id).toBe(f.layout.bg!.scaled);
    const { scaled: _scaled, ...plain } = laid.bg!;
    expect(JSON.stringify(buildLayoutFile('北街モール', { ...laid, bg: plain }, parts, MAP))).not.toContain(MAP.id);
  });
});

describe('傾き: 書き出して読み込むと、同じ図になる', () => {
  it('同じパーツマスタに読み込む: 図（指紋）が同じ。傾きは、パーツ・グループ・周辺環境の、どれも残る', () => {
    const l = angled();
    const file = parseOk(buildLayoutFile('北街モール', l, parts));
    expect(file.layout.items.filter((i) => i.angle).length).toBe(l.items.filter((i) => i.angle).length);
    expect(file.layout.items.filter((i) => i.angle).length).toBeGreaterThanOrEqual(5);
    expect(file.layout.env.filter((e) => e.angle).map((e) => e.angle)).toEqual([20]);
    const back = applyLayoutImport(emptyLayout(), planLayoutImport(file, parts));
    expect(fpOf(back, parts)).toEqual(fpOf(l, parts));
    expect(back.items.map((i) => i.angle)).toEqual(l.items.map((i) => i.angle));
    // 傾けていないものには、項目を足さない
    expect(back.items.filter((i) => 'angle' in i).length).toBe(l.items.filter((i) => i.angle).length);
    expect(back.env.filter((e) => 'angle' in e).length).toBe(1);
  });
  it('パーツマスタが空の端末に読み込んでも、同じ図', () => {
    const l = angled();
    const plan = planLayoutImport(parseOk(buildLayoutFile('', l, parts)), []);
    expect(fpOf(applyLayoutImport(emptyLayout(), plan), plan.newParts)).toEqual(fpOf(l, parts));
  });
  it('雛形のファイル: 会場のもの（周辺店舗 など）の傾きが、残る', () => {
    const tpl = setEnvAngle(venue.template, venue.template.env.find((e) => e.kind === 'shop')!.id, 20);
    const file = parseOk(buildTemplateFile({ ...venue, template: tpl }));
    expect(file.version).toBe(2);
    expect(templateFromFile(file, emptyLayout()).env.filter((e) => e.angle).map((e) => [e.kind, e.angle])).toEqual([['shop', 20]]);
  });
  it('読むとき: 傾きは、0 以上 180 未満にそろえる（0・180 は、項目を持たない）。数でないもの・けた外れの値は、取り込まない', () => {
    const good = (): Record<string, any> => JSON.parse(JSON.stringify(buildLayoutFile('', turnItems(base, [base.items[0].id], 45, parts), parts)));
    const withAngle = (v: unknown, where: 'items' | 'env' = 'items') => { const f = good(); f.layout[where][0].angle = v; return parse(f); };
    const angleOf = (v: unknown, where: 'items' | 'env' = 'items') => { const r = withAngle(v, where); if (!r.ok) throw new Error(r.message); return r.file.layout[where][0].angle; };
    expect([200, -45, 90, 44.96].map((v) => angleOf(v))).toEqual([20, 135, 90, 45]);
    expect([0, 180, 360, null].map((v) => angleOf(v))).toEqual([undefined, undefined, undefined, undefined]);
    expect(angleOf(30, 'env')).toBe(30);
    for (const v of ['45', true, {}, [], 99999, -99999]) for (const where of ['items', 'env'] as const) {
      const r = withAngle(v, where);
      expect(r.ok, `${where}: ${JSON.stringify(v)}`).toBe(false);
    }
  });
});

describe('会場図: 画像と、置き方を、組で受け渡す', () => {
  const file = parseOk(buildLayoutFile('北街モール', laid, parts, MAP));
  it('書き出したファイルに、画像（そのまま）と、置き方が入る。読み込むと、同じ画像（同じ id）・同じ置き方になる', () => {
    expect(file.map).toEqual({ src: JPEG, w: 1200, h: 800 });
    expect(file.layout.bg).toEqual(laid.bg);
    expect(mapFromFile(file)).toEqual(MAP);
    expect(fileSummary(file).map).toBe(true);
    expect(mapFromFile(parseOk(buildLayoutFile('', base, parts, MAP)))).toBeNull();
  });
  it('画像も取り込むとき: 置き方は、ファイルのもの（写し）。図（指紋）は、会場図を含めて、同じ', () => {
    const plan = planLayoutImport(file, parts, true);
    expect(plan.content.bg).toEqual(laid.bg);
    expect(plan.content.bg).not.toBe(file.layout.bg);
    const back = applyLayoutImport(emptyLayout(), plan);
    expect(fpOf(back, parts, MAP.id)).toEqual(fpOf(laid, parts, MAP.id));
    expect(Object.keys(fpOf(back, parts, MAP.id))).toContain('bg');
    // 読み込み先に、別の置き方があっても、ファイルのものにする
    expect(applyLayoutImport({ ...emptyLayout(), bg: { x: 5, y: 5, w: 100, h: 50, opacity: 1 } }, plan).bg).toEqual(laid.bg);
  });
  it('画像を取り込まないとき（会場を選んでいない案件 など）: 置き方も取り込まない。読み込み先の置き方は、そのまま残す', () => {
    const plan = planLayoutImport(file, parts);
    expect('bg' in plan.content).toBe(false);
    const mine: LayoutBg = { x: 5, y: 5, w: 100, h: 50, opacity: 1 };
    expect(applyLayoutImport({ ...emptyLayout(), bg: mine }, plan).bg).toEqual(mine);
    expect('bg' in applyLayoutImport(emptyLayout(), plan)).toBe(false);
    // 配置そのものは、取り込む
    expect(applyLayoutImport(emptyLayout(), plan).items).toHaveLength(base.items.length);
  });
  it('雛形として取り込む: 画像も取り込むときだけ、置き方を、ファイルのものにする。ファイルに置き方が無ければ、いまの置き方を残す', () => {
    const tfile = parseOk(buildTemplateFile({ ...venue, map: MAP, template: { ...venue.template, bg: BG } }));
    const prevBg: LayoutBg = { x: 1, y: 2, w: 300, h: 200, opacity: 0.4 };
    const prev: Layout = { ...emptyLayout(), bg: prevBg };
    expect(templateFromFile(tfile, prev, true).bg).toEqual(BG);
    expect(templateFromFile(tfile, prev, true).bg).not.toBe(tfile.layout.bg);
    expect(templateFromFile(tfile, prev).bg).toEqual(prevBg);
    expect('bg' in templateFromFile(tfile, emptyLayout())).toBe(false);
    const noPlace = parseOk(buildTemplateFile({ ...venue, map: MAP }));
    expect(mapFromFile(noPlace)).toEqual(MAP);
    expect(templateFromFile(noPlace, prev, true).bg).toEqual(prevBg);
    // 案件のレイアウトのファイルを、雛形として取り込むときも、同じ（会場のものだけを写す。パーツは、入れない）
    const t = templateFromFile(file, emptyLayout(), true);
    expect([t.bg, t.items]).toEqual([laid.bg, []]);
  });
});

describe('会場図: 形のおかしいものは、取り込まない', () => {
  const good = (): Record<string, any> => JSON.parse(JSON.stringify(buildLayoutFile('北街モール', laid, parts, MAP)));
  const reject = (mutate: (f: Record<string, any>) => void, hint: string) => {
    const f = good();
    mutate(f);
    const r = parse(f);
    expect(r.ok, hint).toBe(false);
    if (!r.ok) expect(r.message).toContain(hint);
  };
  it('正しいファイルは、読める', () => {
    expect(parse(good()).ok).toBe(true);
  });
  it('画像: JPEG・PNG の data URL（base64）でなければ、丸ごと取り込まない（ほかの場所を指す URL・SVG・HTML・途中に空白のあるもの・大きすぎるもの）', () => {
    for (const src of ['https://example.com/map.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:text/html;base64,PGI+', 'data:image/png;base64,AA AA', 'javascript:alert(1)', '', 3, {}, ['x'],
      `data:image/png;base64,${'A'.repeat(700_001)}`]) reject((f) => { f.map.src = src; }, '会場図の画像');
    for (const m of ['x', 3, [], true]) reject((f) => { f.map = m; }, '会場図の画像');
    reject((f) => { delete f.map.src; }, '会場図の画像');
  });
  it('画像の大きさ（幅・高さ）が、読めない・0 以下・けた外れ', () => {
    for (const v of [0, -1, 'x', null, NaN, 1e9]) {
      reject((f) => { f.map.w = v; }, '会場図の画像の幅');
      reject((f) => { f.map.h = v; }, '会場図の画像の高さ');
    }
    // 小数は、整数にそろえる
    const f = good();
    f.map.w = 1200.4;
    expect(parseOk(f).map!.w).toBe(1200);
  });
  it('置き方: 位置・大きさが読めない・図面から、けた外れに離れている', () => {
    for (const patch of [{ w: 0 }, { h: -1 }, { x: 'a' }, { y: null }]) reject((f) => { Object.assign(f.layout.bg, patch); }, '会場図の置き方');
    for (const bad of ['x', 3, [], true]) reject((f) => { f.layout.bg = bad; }, '会場図の置き方');
    for (const patch of [{ x: 1e6 }, { y: -1e6 }, { w: 1e6 }, { h: 1e6 }]) reject((f) => { Object.assign(f.layout.bg, patch); }, '範囲の外');
  });
  it('置き方の、細かい値は、読める形にそろえる（濃さは 10%〜100%・傾きは 1 回転の範囲・知らない項目は、落とす）', () => {
    const f = good();
    Object.assign(f.layout.bg, { opacity: 9, angle: 450, hidden: 'yes', noPrint: true, locked: true });
    expect(parseOk(f).layout.bg).toEqual({ ...BG, opacity: 1, angle: 90, scaled: MAP.id, noPrint: true });
    const g = good();
    g.layout.bg.opacity = 0;
    expect(parseOk(g).layout.bg!.opacity).toBe(0.1);
  });
  it('画像の無いファイルの置き方は、読まない（敷くものが無い）。画像・置き方が null のものは、無いものとして読む', () => {
    const f = good();
    delete f.map;
    const a = parseOk(f);
    expect(['map' in a, 'bg' in a.layout]).toEqual([false, false]);
    const g = good();
    g.map = null;
    g.layout.bg = { x: 'こわれた値' };                       // 画像が無ければ、置き方は、見ない
    const b = parseOk(g);
    expect(['map' in b, 'bg' in b.layout]).toEqual([false, false]);
    const h = good();
    h.layout.bg = null;
    const c = parseOk(h);
    expect([!!c.map, 'bg' in c.layout]).toEqual([true, false]);
  });
  it('どんな中身でも、例外で落ちない（読めたものは、そのまま取り込める）', () => {
    const weird: unknown[] = [null, undefined, 0, -1, 1.5, NaN, Infinity, '', 'x', true, [], {}, [[]], { a: 1 }, 'あ'.repeat(5000), 1e308];
    const paths: ((f: Record<string, any>, v: unknown) => void)[] = [
      (f, v) => { f.map = v; }, (f, v) => { f.map.src = v; }, (f, v) => { f.map.w = v; }, (f, v) => { f.map.h = v; },
      (f, v) => { f.layout.bg = v; }, (f, v) => { f.layout.bg.x = v; }, (f, v) => { f.layout.bg.w = v; }, (f, v) => { f.layout.bg.angle = v; },
      (f, v) => { f.layout.bg.opacity = v; }, (f, v) => { f.layout.bg.hidden = v; }, (f, v) => { f.layout.items[0].angle = v; }, (f, v) => { f.layout.env[0].angle = v; },
    ];
    let checked = 0;
    for (const set of paths) for (const v of weird) {
      const f = good();
      set(f, v);
      let r: ReturnType<typeof parseLayoutFile> | undefined;
      expect(() => { r = parse(f); }).not.toThrow();
      if (r?.ok) {
        const file = r.file;
        expect(() => applyLayoutImport(emptyLayout(), planLayoutImport(file, [], true))).not.toThrow();
        expect(() => templateFromFile(file, emptyLayout(), true)).not.toThrow();
        expect(() => mapFromFile(file)).not.toThrow();
      }
      checked += 1;
    }
    expect(checked).toBe(paths.length * weird.length);
  });
});
