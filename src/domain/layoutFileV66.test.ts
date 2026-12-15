// Version 6.6 で足した、レイアウトファイルの中身（版 3）: フリーパーツ（図形・線・矢印・テキスト・画像）・
// パーツ 1 台ごとの寸法・文字の向きと大きさ・図に出す項目（finish.show）・PDF の用紙の向き。
// 守りたいこと:
//   - これらを使っていない図のファイルは、これまでと同じ形・同じ版（版 1・2。前の版のアプリでも、読み込める）
//   - 書き出して読み込むと、同じ図になる（指紋が同じ）。画像は、案件の images と組で受け渡す（番号は、読み込んだ側で、画像から作り直す）
//   - 画像は、このアプリが作る形（JPEG・PNG の data URL）だけ。読めないもの・ファイルに無い画像を指すものが 1 つでもあれば、丸ごと取り込まない
//   - ファイルには、内部の ID を入れない。使っていない画像は、書き出さない・読み込まない
//   - 会場の雛形には、「会場のもの」にした図形だけが入る（案件ごとの図形・画像は、入らない）
import { describe, expect, it } from 'vitest';
import { Layout, PartImage, PartType } from '../types';
import { IMG_TOTAL_MAX, figureModel, fingerprint, imageId } from './figure';
import { addEnv, emptyLayout, setEnvFlag, setEnvText, setItemsText, setShow, sizeItem, updateEnv, withFinish } from './layout';
import { LAYOUT_FILE_VERSION, LayoutFile, applyLayoutImport, buildLayoutFile, buildTemplateFile, fileSummary, parseLayoutFile, planLayoutImport, templateFromFile } from './layoutFile';
import { sampleData } from './seed';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
const IMG: PartImage = { src: PNG, w: 640, h: 480 };
const ID = imageId(PNG);
const CTX = { mode: 'project' as const, projectName: '案件', venueName: '北街モール（中央広場）', startDate: '2027-03-09', endDate: '2027-03-12' };
const fpOf = (l: Layout, pts: PartType[], images?: Record<string, PartImage>) => fingerprint(figureModel(l, pts, { ...CTX, ...(images ? { images } : {}) }));
const parse = (file: unknown) => parseLayoutFile(JSON.stringify(file));
const parseOk = (file: unknown): LayoutFile => { const r = parse(file); if (!r.ok) throw new Error(r.message); return r.file; };

const data = sampleData();
const parts = data.partTypes;
const venue = data.venues[0];
/** サンプルの配置（Version 6.6 の機能は、使っていない） */
const base: Layout = data.projects[1].layout;
/** サンプルの配置に、フリーパーツ（四角形・矢印・テキスト・画像）を足し、1 台の寸法と文字を変えたもの */
function rich(): { l: Layout; images: Record<string, PartImage> } {
  let l = base;
  l = addEnv(l, 'rect', undefined, { x: 300, y: 300, w: 180, h: 90, label: '受付', tone: 'red' });
  l = setEnvFlag(setEnvFlag(l, l.env[l.env.length - 1].id, 'hollow', true), l.env[l.env.length - 1].id, 'back', true);
  l = addEnv(l, 'arrow', undefined, { x: 500, y: 500, w: 240, h: 30, angle: 270, tone: 'black' });
  l = addEnv(l, 'label', undefined, { x: 200, y: 700, w: 300, h: 60, label: 'ご案内', tone: 'white' });
  l = setEnvText(l, l.env[l.env.length - 1].id, { size: 40 });
  l = addEnv(l, 'triangle', undefined, { x: 800, y: 200, venue: true });
  l = addEnv(l, 'image', undefined, { x: 600, y: 300, w: 320, h: 240, img: ID, angle: 15 });
  l = updateEnv(l, l.env[l.env.length - 1].id, { flipX: true });
  const table = l.items.find((i) => i.partTypeId === 'pt-table' && !i.groupId) ?? l.items.find((i) => i.partTypeId === 'pt-table')!;
  l = sizeItem(l, table.id, { w: 177, h: 66 }, parts);
  l = setItemsText(l, [table.id], { angle: 90, size: 22 });
  return { l, images: { [ID]: IMG } };
}

describe('レイアウトファイル（版 3）: 使っていない図は、これまでの版のまま', () => {
  it('Version 6.6 の機能を使っていない図は、版 1。画像の欄も、持たない', () => {
    const f = buildLayoutFile(venue.name, base, parts);
    expect(f.version).toBe(1);
    expect('images' in f).toBe(false);
    expect(JSON.stringify(f)).not.toMatch(/"(textAngle|textSize|hollow|back|venue|img|flipX|flipY|paper|show)"/);
  });
  it('フリーパーツ・1 台だけの寸法・文字の向き/大きさ・図に出す項目・用紙の向きの、どれかを使うと、版 3', () => {
    const table = base.items.find((i) => i.partTypeId === 'pt-table')!;
    const uses: Layout[] = [
      addEnv(base, 'rect'),
      addEnv(base, 'label'),
      sizeItem(base, table.id, { w: 177 }, parts),
      setItemsText(base, [table.id], { angle: 90 }),
      setItemsText(base, [table.id], { size: 22 }),
      { ...base, paper: 'portrait' },
      { ...withFinish(base), finish: setShow(withFinish(base).finish!, 'version', false) },
      updateEnv(base, base.env.find((e) => e.kind === 'shop')!.id, { tone: 'red' }),
    ];
    for (const l of uses) expect(buildLayoutFile(venue.name, l, parts).version).toBe(LAYOUT_FILE_VERSION);
    // 体裁を有効にしただけ（図に出す項目は、初期値のまま）では、版は上がらない
    expect(buildLayoutFile(venue.name, withFinish(base), parts).version).toBe(1);
  });
});

describe('レイアウトファイル（版 3）: 書き出して読み込むと、同じ図になる', () => {
  it('フリーパーツ・画像・1 台だけの寸法・文字の向きと大きさが、そのまま戻る（図の指紋が同じ）', () => {
    const { l, images } = rich();
    const file = parseOk(buildLayoutFile(venue.name, l, parts, undefined, images));
    expect(file.version).toBe(3);
    const plan = planLayoutImport(file, parts);
    expect(plan.newParts).toEqual([]);
    expect(plan.images).toEqual({ [ID]: IMG });
    const back = applyLayoutImport(emptyLayout(), plan);
    expect(fpOf(back, parts, plan.images)).toEqual(fpOf(l, parts, images));
    const strip = (e: Layout['env'][number]) => { const { id: _id, ...rest } = e; return rest; };
    expect(back.env.map(strip)).toEqual(l.env.map(strip));
    const table = back.items.find((i) => i.w === 177)!;
    expect(table).toMatchObject({ partTypeId: 'pt-table', w: 177, h: 66, textAngle: 90, textSize: 22 });
    // 寸法を変えていない台は、寸法を持たない（パーツマスタに従うまま）
    expect(back.items.filter((i) => i.w !== undefined || i.h !== undefined)).toHaveLength(1);
  });
  it('図に出す項目・用紙の向きも、そのまま戻る', () => {
    let fin = withFinish(base).finish!;
    for (const [part, on] of [['legend', true], ['notes', true], ['credit', false], ['version', false]] as const) fin = setShow(fin, part, on);
    const l: Layout = { ...withFinish(base), finish: fin, paper: 'portrait' };
    const back = applyLayoutImport(emptyLayout(), planLayoutImport(parseOk(buildLayoutFile(venue.name, l, parts)), parts));
    expect(back.finish?.show).toEqual(fin.show);
    expect(back.paper).toBe('portrait');
    expect(fpOf(back, parts)).toEqual(fpOf(l, parts));
    // ファイルに、用紙の向きが無ければ、いまの向きを残す
    const keep = applyLayoutImport({ ...emptyLayout(), paper: 'landscape' }, planLayoutImport(parseOk(buildLayoutFile(venue.name, base, parts)), parts));
    expect(keep.paper).toBe('landscape');
  });
  it('1 台だけの寸法が、対応づけたパーツの寸法と同じ辺は、寸法を持たない（パーツに従う）', () => {
    const table = base.items.find((i) => i.partTypeId === 'pt-table')!;
    const file = parseOk(buildLayoutFile(venue.name, sizeItem(base, table.id, { w: 177, h: 66 }, parts), parts));
    const own = file.layout.items.find((i) => i.w === 177)!;
    expect(own).toMatchObject({ w: 177, h: 66 });
    // ファイルの 1 台の幅を、パーツの幅（150）と同じにする → 読み込むと、幅は持たず、奥行だけを持つ
    own.w = 150;
    const plan = planLayoutImport(file, parts);
    const item = plan.content.items.find((i) => i.h === 66)!;
    expect(item.partTypeId).toBe('pt-table');
    expect('w' in item).toBe(false);
  });
  it('読み込み先のパーツマスタに、同じ寸法のパーツが無ければ、パーツを足す。その 1 台の寸法は、そのまま', () => {
    const table = base.items.find((i) => i.partTypeId === 'pt-table')!;
    const file = parseOk(buildLayoutFile(venue.name, sizeItem(base, table.id, { w: 177 }, parts), parts));
    // 読み込み先では、テーブルの寸法が違う（160×70）→ ファイルのテーブル（150×60）は、単価 0 円の新しいパーツになる
    const other = parts.map((p) => (p.id === 'pt-table' ? { ...p, widthCm: 160, depthCm: 70 } : p));
    const plan = planLayoutImport(file, other);
    const added = plan.newParts.find((p) => p.widthCm === 150 && p.depthCm === 60 && p.category === 'table')!;
    expect(added).toMatchObject({ unitCost: 0, stockQty: 0 });
    const own = plan.content.items.filter((i) => i.w !== undefined || i.h !== undefined);
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ partTypeId: added.id, w: 177 });
  });
});

describe('レイアウトファイル（版 3）: ファイルの中身', () => {
  it('内部の ID（要素・画像の番号）を入れない。画像は、ファイルの中だけの見出し（m1…）で指す', () => {
    const { l, images } = rich();
    const f = buildLayoutFile(venue.name, l, parts, undefined, images);
    const text = JSON.stringify(f);
    for (const e of l.env) expect(text.includes(e.id)).toBe(false);
    for (const i of l.items) expect(text.includes(i.id)).toBe(false);
    expect(text.includes(ID)).toBe(false);
    expect(Object.keys(f.images ?? {})).toEqual(['m1']);
    expect(f.layout.env.find((e) => e.kind === 'image')).toMatchObject({ img: 'm1', flipX: true, angle: 15 });
  });
  it('使っていない画像・案件に無い画像は、書き出さない（画像の無い画像パーツは、画像なしのまま）', () => {
    const { l } = rich();
    const extra = { [ID]: IMG, [imageId(JPEG)]: { src: JPEG, w: 10, h: 10 } };
    expect(Object.keys(buildLayoutFile(venue.name, l, parts, undefined, extra).images ?? {})).toEqual(['m1']);
    const none = buildLayoutFile(venue.name, l, parts);
    expect('images' in none).toBe(false);
    expect(none.layout.env.find((e) => e.kind === 'image')?.img).toBeUndefined();
    expect(parse(none).ok).toBe(true);
  });
  it('件数の要約: 案件ごとの図形（「会場のもの」にしていないフリーパーツ）は、区画・動線の側に数える', () => {
    const { l, images } = rich();
    const n0 = fileSummary(buildLayoutFile(venue.name, base, parts));
    const n = fileSummary(buildLayoutFile(venue.name, l, parts, undefined, images));
    expect(n.zones - n0.zones).toBe(4);                // 四角形・矢印・テキスト・画像
    expect(n.venueEnv - n0.venueEnv).toBe(1);          // 会場のものにした三角形
    expect(n.items).toBe(n0.items);
  });
});

describe('レイアウトファイル（版 3）: 読めないものは、丸ごと取り込まない', () => {
  const good = () => { const { l, images } = rich(); return JSON.parse(JSON.stringify(buildLayoutFile(venue.name, l, parts, undefined, images))) as LayoutFile; };
  it('前提: 手を入れていないファイルは、読める', () => {
    expect(parse(good()).ok).toBe(true);
  });
  it('画像が、JPEG・PNG の data URL でない／大きさが読めない／合計が大きすぎる', () => {
    for (const src of ['https://example.com/a.png', 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', 'javascript:alert(1)', '']) {
      const f = good(); f.images!.m1.src = src;
      expect(parse(f).ok).toBe(false);
    }
    const f = good(); (f.images!.m1 as { w: unknown }).w = 'wide';
    expect(parse(f).ok).toBe(false);
    const big = good();
    const pad = `data:image/png;base64,${'A'.repeat(150_000)}`;
    big.images = { m1: big.images!.m1, m2: { src: pad, w: 10, h: 10 }, m3: { src: `${pad}AAAA`, w: 10, h: 10 }, m4: { src: `${pad}AAAAAAAA`, w: 10, h: 10 } };
    big.layout.env.push({ kind: 'image', x: 0, y: 0, w: 10, h: 10, label: '', img: 'm2' }, { kind: 'image', x: 0, y: 0, w: 10, h: 10, label: '', img: 'm3' }, { kind: 'image', x: 0, y: 0, w: 10, h: 10, label: '', img: 'm4' });
    expect(150_000 * 3).toBeGreaterThan(IMG_TOTAL_MAX);
    expect(parse(big).ok).toBe(false);
  });
  it('画像パーツが、ファイルに無い画像を指している', () => {
    const f = good();
    f.layout.env.find((e) => e.kind === 'image')!.img = 'm9';
    expect(parse(f).ok).toBe(false);
  });
  it('フリーパーツの傾き・文字の向き・文字の大きさ・1 台だけの寸法が、数でない／範囲の外', () => {
    const bad: ((f: LayoutFile) => void)[] = [
      (f) => { (f.layout.env.find((e) => e.kind === 'arrow') as { angle: unknown }).angle = '270'; },
      (f) => { f.layout.env.find((e) => e.kind === 'arrow')!.angle = 99999; },
      (f) => { (f.layout.env.find((e) => e.kind === 'label') as { textSize: unknown }).textSize = 'big'; },
      (f) => { (f.layout.items.find((i) => i.w !== undefined) as { w: unknown }).w = -5; },
      (f) => { (f.layout.items.find((i) => i.textAngle !== undefined) as { textAngle: unknown }).textAngle = 'up'; },
    ];
    bad.forEach((breakIt, k) => { const f = good(); breakIt(f); expect([k, parse(f).ok]).toEqual([k, false]); });
    // 1 回転を超える傾き（−3600〜3600 の中）は、同じ向きの、0 以上 360 未満に直して読む（フリーパーツ以外は、180 未満。版 2 と同じ決まり）
    const f = good();
    f.layout.env.find((e) => e.kind === 'arrow')!.angle = 400;
    expect(parseOk(f).layout.env.find((e) => e.kind === 'arrow')!.angle).toBe(40);
  });
  it('使われていない画像（どの画像パーツも指していない）は、読み込まない（捨てる）', () => {
    const f = good();
    f.images!.m2 = { src: JPEG, w: 10, h: 10 };
    const r = parseOk(f);
    expect(Object.keys(r.images ?? {})).toEqual(['m1']);
  });
});

describe('会場の雛形とフリーパーツ', () => {
  it('雛形のファイルには、「会場のもの」にした図形だけが入る。案件ごとの図形・画像は、入らない', () => {
    const { l } = rich();
    const tplFile = buildTemplateFile({ name: venue.name, template: { ...venue.template, env: l.env.filter((e) => e.venue === true || !['rect', 'arrow', 'label', 'image', 'zone', 'flow'].includes(e.kind)) }, facts: [], map: undefined });
    expect(tplFile.layout.env.filter((e) => e.kind === 'triangle')).toHaveLength(1);
    expect('images' in tplFile).toBe(false);
  });
  it('レイアウトのファイルを、会場の雛形として読み込むと、会場のものにした図形は入り、案件ごとの図形・画像は入らない', () => {
    const { l, images } = rich();
    const file = parseOk(buildLayoutFile(venue.name, l, parts, undefined, images));
    const tpl = templateFromFile(file, emptyLayout());
    const kinds = tpl.env.map((e) => e.kind);
    expect(kinds).toContain('triangle');
    for (const k of ['rect', 'arrow', 'label', 'image', 'zone', 'flow']) expect(kinds).not.toContain(k);
    expect(tpl.items).toEqual([]);
  });
});
