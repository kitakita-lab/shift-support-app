// 会場の基本レイアウト（Version 7.3）と、レイアウトを写して新しい案件を作る処理の確認。
// 守ること: 写しは、いつも別のもの（案件を変えても基本レイアウトは変わらない・基本レイアウトを登録し直しても案件は変わらない）。
// 新しい案件に写すのは、図と、図に置いた画像だけ（案件名・会期・収支・スタッフ配置・メモ・見積書・日報・販促物の控えは、写さない）。
import { describe, expect, it } from 'vitest';
import { hydrateData, hydrateItem } from '../store/localData';
import { changedFields, sameContent } from '../store/sharedLogic';
import { EnvElement, PartImage, Project, Venue, VenueBase } from '../types';
import {
  VENUE_DOC_MAX, baseFromPlan, baseLabel, baseOf, copyLayout, fitBase, hasArrangement, hasSources, hasSurroundings, hydrateBase, mapFits, pastLayouts, projectFromBase, projectFromLayout,
  stampNow,
} from './base';
import { imageId } from './figure';
import { emptyLayout } from './layout';
import { buildLayoutFile, parseLayoutFile, planLayoutImport } from './layoutFile';
import { setPromo } from './promo';
import { newProject, newVenue, sampleData } from './seed';

const png = (body: string): PartImage => ({ src: `data:image/png;base64,${body}`, w: 40, h: 30 });
const imageEl = (img: string): EnvElement => ({ id: `img-${img}`, kind: 'image', x: 10, y: 10, w: 100, h: 80, label: '', img });

/** サンプルの会場（架空の値）と、その会場の案件（配置あり） */
function fixture() {
  const data = sampleData();
  const venue = data.venues[0];
  const project = data.projects[1];
  return { data, venue, project };
}

describe('レイアウトの写し（copyLayout）', () => {
  it('図に出るもの（周辺環境・パーツ・グループ・注記・体裁）は、そのまま写す。版は V1・出力の記録なしから', () => {
    const { project } = fixture();
    const src = { ...project.layout, version: 4, issued: [{ version: 3, issuedAt: '2026-11-01' }] };
    const copy = copyLayout(src);
    expect(copy.version).toBe(1);
    expect(copy.issued).toEqual([]);
    expect(copy.env).toEqual(src.env);
    expect(copy.items).toEqual(src.items);
    expect(copy.groups).toEqual(src.groups);
    expect([copy.width, copy.height, copy.caption, copy.notes, copy.finish]).toEqual([src.width, src.height, src.caption, src.notes, src.finish]);
  });
  it('販促物の控え（パーツの promo）は、写さない。元のレイアウトの控えは、残る', () => {
    const { project } = fixture();
    const id = project.layout.items[0].id;
    const src = setPromo(project.layout, id, { name: '冬の告知 POP', ver: 'V2' });
    const copy = copyLayout(src);
    expect(copy.items.some((i) => 'promo' in i)).toBe(false);
    expect(src.items.find((i) => i.id === id)?.promo).toEqual({ name: '冬の告知 POP', ver: 'V2' });
  });
  it('写しは、別のもの（写しを書き換えても、元は変わらない）', () => {
    const { project } = fixture();
    const before = JSON.stringify(project.layout);
    const copy = copyLayout(project.layout);
    copy.items[0].x += 500;
    copy.env[0].label = '書き換えた';
    copy.groups.push({ id: 'g-new', name: '足した' });
    expect(JSON.stringify(project.layout)).toBe(before);
  });
});

describe('会場の基本レイアウトに登録する（baseOf）', () => {
  it('案件の図を写す。登録した日時が入る。案件名・会期など、案件のものは入らない', () => {
    const { project } = fixture();
    const base = baseOf(project, '2026-12-17 14:05');
    expect(Object.keys(base).sort()).toEqual(['layout', 'savedAt']);
    expect(base.savedAt).toBe('2026-12-17 14:05');
    expect(base.layout.items).toHaveLength(project.layout.items.length);
    expect(baseLabel(base)).toBe(`2026-12-17 14:05・パーツ ${project.layout.items.length} 個`);
  });
  it('図に置いた画像は、使っているものだけを写す（使っていない画像・販促物のプレビュー画像は、入れない）', () => {
    const { project } = fixture();
    const a = png('AAAA'), b = png('BBBB'), thumb = png('CCCC');
    const p: Project = {
      ...project,
      layout: { ...project.layout, env: [...project.layout.env, imageEl(imageId(a.src))] },
      images: { [imageId(a.src)]: a, [imageId(b.src)]: b },
      promoImages: { [imageId(thumb.src)]: thumb },
    };
    const base = baseOf(p, '2026-12-17 14:05');
    expect(Object.keys(base.images ?? {})).toEqual([imageId(a.src)]);
    expect('promoImages' in base).toBe(false);
  });
  it('案件を、あとから変えても、基本レイアウトは変わらない', () => {
    const { project } = fixture();
    const base = baseOf(project, '2026-12-17 14:05');
    const before = JSON.stringify(base);
    project.layout.items[0].x += 300;
    project.layout.env.pop();
    project.layout.notes = '案件だけの注記';
    expect(JSON.stringify(base)).toBe(before);
  });
  it('登録した日時は、端末の時刻（「2026-12-17 14:05」の形）', () => {
    expect(stampNow(new Date(2026, 11, 17, 9, 5))).toBe('2026-12-17 09:05');
  });
});

describe('基本レイアウトから、新しい案件を作る（projectFromBase）', () => {
  it('登録が無ければ、作らない', () => {
    expect(projectFromBase(fixture().venue)).toBeNull();
  });
  it('図は、基本レイアウトの写し。案件名・会期・コンテンツ・費用・スタッフ配置・メモは、空から。会場費は、会場の既定値', () => {
    const { venue, project } = fixture();
    const v: Venue = { ...venue, feeFixed: 1000, feePerDay: 20000, feeRatePct: 5, base: baseOf(project, '2026-12-17 14:05') };
    const p = projectFromBase(v)!;
    expect(p.id).not.toBe(project.id);
    expect([p.name, p.startDate, p.endDate, p.memo, p.status]).toEqual(['', '', '', '', '計画中']);
    expect([p.contents, p.assignments, p.otherCosts]).toEqual([[], [], []]);
    expect([p.venueId, p.venueFeeFixed, p.venueFeePerDay, p.venueFeeRatePct]).toEqual([v.id, 1000, 20000, 5]);
    for (const k of ['quotes', 'jcos', 'reportSync', 'reportSource', 'reportClaims', 'reportPeriod', 'actualsManual', 'promoImages'] as const) expect(k in p).toBe(false);
    expect(p.layout.items).toEqual(v.base!.layout.items);
    expect(p.layout.env).toEqual(v.base!.layout.env);
    expect([p.layout.version, p.layout.issued]).toEqual([1, []]);
  });
  it('作った案件を変えても、基本レイアウトは変わらない。基本レイアウトを登録し直しても、作ってある案件は変わらない', () => {
    const { venue, project } = fixture();
    const v: Venue = { ...venue, base: baseOf(project, '2026-12-17 14:05') };
    const made = projectFromBase(v)!;
    const baseBefore = JSON.stringify(v.base);
    made.layout.items[0].x += 250;
    made.layout.items.pop();
    expect(JSON.stringify(v.base)).toBe(baseBefore);
    // 登録し直す（別の配置で）
    const madeBefore = JSON.stringify(made);
    const other: Project = { ...project, layout: { ...project.layout, items: project.layout.items.slice(0, 3) } };
    const v2: Venue = { ...v, base: baseOf(other, '2026-12-18 10:00') };
    expect(v2.base!.layout.items).toHaveLength(3);
    expect(JSON.stringify(made)).toBe(madeBefore);
  });
  it('会場の未確認事項のうち、基本レイアウトに無い行（登録のあとで、雛形に足した行）は、新しい案件に足す。周辺環境は、登録したときのまま', () => {
    const { venue, project } = fixture();
    const base = baseOf({ ...project, layout: { ...project.layout, notes: '電源の位置' } }, '2026-12-17 14:05');
    // 登録のあとで、雛形を直した（未確認事項を 1 行足し、周辺環境を減らした）
    const later: Venue = { ...venue, base, template: { ...venue.template, notes: '電源の位置\n柱の位置', env: venue.template.env.slice(0, 1) } };
    const p = projectFromBase(later)!;
    expect(p.layout.notes).toBe('電源の位置\n柱の位置');
    expect(p.layout.env).toEqual(base.layout.env);
    expect(base.layout.notes).toBe('電源の位置');
    // 前回・過去のレイアウトから作るときも、同じ
    expect(projectFromLayout(later, { layout: { ...project.layout, notes: '' } }).layout.notes).toBe('電源の位置\n柱の位置');
  });
  it('基本レイアウトの画像は、新しい案件に写す', () => {
    const { venue, project } = fixture();
    const a = png('AAAA');
    const withImage: Project = { ...project, layout: { ...project.layout, env: [...project.layout.env, imageEl(imageId(a.src))] }, images: { [imageId(a.src)]: a } };
    const p = projectFromBase({ ...venue, base: baseOf(withImage, '2026-12-17 14:05') })!;
    expect(p.images).toEqual({ [imageId(a.src)]: a });
  });
});

describe('前回・過去のレイアウトから、新しい案件を作る（projectFromLayout）', () => {
  it('図だけを写す。案件名・会期・収支・スタッフ配置・メモ・見積書・日報・販促物の控えは、引き継がない。元の案件は、変わらない', () => {
    const { data, venue, project } = fixture();
    const thumb = png('CCCC');
    const source: Project = {
      ...project,
      memo: '内部のメモ',
      layout: { ...setPromo(project.layout, project.layout.items[0].id, { name: '告知 POP', img: imageId(thumb.src) }), version: 3, issued: [{ version: 2, issuedAt: '2026-11-10' }] },
      promoImages: { [imageId(thumb.src)]: thumb },
      actualsManual: { '2026-11-13': 12 },
      reportClaims: ['2026-11-13'],
    };
    const before = JSON.stringify(source);
    const p = projectFromLayout(venue, source);
    expect(JSON.stringify(source)).toBe(before);
    expect([p.name, p.startDate, p.endDate, p.memo]).toEqual(['', '', '', '']);
    expect([p.contents, p.assignments, p.otherCosts]).toEqual([[], [], []]);
    for (const k of ['quotes', 'jcos', 'reportSync', 'reportSource', 'reportClaims', 'reportPeriod', 'actualsManual', 'promoImages'] as const) expect(k in p).toBe(false);
    expect(p.layout.items.some((i) => 'promo' in i)).toBe(false);
    expect(p.layout.items).toHaveLength(source.layout.items.length);
    expect([p.layout.version, p.layout.issued]).toEqual([1, []]);
    expect(p.venueId).toBe(venue.id);
    expect(data.projects).toHaveLength(2);
  });
});

describe('この会場で、これまでに作ったレイアウト（pastLayouts）', () => {
  const at = (venueId: string, startDate: string, updatedAt: number, items = 1): Project => {
    const base = fixture().project;
    return { ...newProject(), id: `${venueId}-${startDate}-${updatedAt}`, venueId, startDate, endDate: startDate, updatedAt, layout: { ...emptyLayout(), items: base.layout.items.slice(0, items) } };
  };
  it('その会場の案件だけ。会期の初日が新しい順（1 件目が「前回」）', () => {
    const list = pastLayouts([at('v1', '2026-09-20', 1), at('v2', '2026-12-01', 9), at('v1', '2026-11-13', 2), at('v1', '2026-10-01', 3)], 'v1');
    expect(list.map((p) => p.startDate)).toEqual(['2026-11-13', '2026-10-01', '2026-09-20']);
  });
  it('会期の無い案件は、最後に更新した日で並べる。同じ日なら、あとから更新したほうが先', () => {
    const day = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
    const list = pastLayouts([at('v1', '2026-11-13', day(2026, 11, 1)), at('v1', '', day(2026, 12, 1)), at('v1', '', day(2026, 12, 1, 15)), at('v1', '', day(2026, 10, 1))], 'v1');
    expect(list.map((p) => [p.startDate, p.updatedAt])).toEqual([
      ['', day(2026, 12, 1, 15)], ['', day(2026, 12, 1)], ['2026-11-13', day(2026, 11, 1)], ['', day(2026, 10, 1)],
    ]);
  });
  it('配置の無い案件（周辺環境だけの図）は、入れない。区画・動線だけでもあれば、入れる', () => {
    const plain = at('v1', '2026-11-13', 1, 0);
    const surroundings: Project = { ...plain, id: 's', layout: { ...plain.layout, env: [{ id: 'e1', kind: 'shop', x: 0, y: 0, w: 100, h: 100, label: '店舗' }] } };
    const zoned: Project = { ...plain, id: 'z', layout: { ...plain.layout, env: [{ id: 'e2', kind: 'zone', x: 0, y: 0, w: 100, h: 100, label: '制作' }] } };
    expect(pastLayouts([plain, surroundings, zoned], 'v1').map((p) => p.id)).toEqual(['z']);
    expect([hasArrangement(plain.layout), hasArrangement(surroundings.layout), hasArrangement(zoned.layout)]).toEqual([false, false, true]);
  });
  it('会場の無い案件は、どの会場のものにもしない', () => {
    expect(pastLayouts([at('', '2026-11-13', 1)], '')).toEqual([]);
  });
});

describe('会場の周辺環境があるか（hasSurroundings）・何から作るかを聞くか（hasSources）', () => {
  it('雛形に、会場のものが 1 つでもあれば、ある。会場図だけを敷いた雛形も、ある（会場図を敷いた図から始める道を、残す）', () => {
    expect(hasSurroundings(fixture().venue)).toBe(true);
    expect(hasSurroundings(newVenue())).toBe(false);
    expect(hasSurroundings({ template: { ...emptyLayout(), bg: { x: 0, y: 0, w: 100, h: 100, opacity: 0.5 } } })).toBe(true);
    // 区画・動線（案件ごとのもの）だけの雛形は、数えない
    expect(hasSurroundings({ template: { ...emptyLayout(), env: [{ id: 'z', kind: 'zone', x: 0, y: 0, w: 10, h: 10, label: '' }] } })).toBe(false);
  });
  it('基本レイアウト・これまでのレイアウト・雛形の、どれも無い会場（登録したばかり）は、聞かない。どれか 1 つでもあれば、聞く', () => {
    const { venue, project } = fixture();
    const fresh = newVenue();
    expect(hasSources(fresh, [project])).toBe(false);
    expect(hasSources(venue, [])).toBe(true);                                             // 雛形がある
    expect(hasSources({ ...fresh, base: baseOf(project, '2026-12-17 14:05') }, [])).toBe(true);   // 基本レイアウトがある
    expect(hasSources(fresh, [{ ...project, venueId: fresh.id }])).toBe(true);            // この会場で作ったレイアウトがある
    expect(hasSources(fresh, [{ ...project, venueId: fresh.id, layout: emptyLayout() }])).toBe(false);   // 配置の無い案件は、数えない
  });
});

describe('レイアウトのファイルの配置から、基本レイアウトを作る（baseFromPlan）', () => {
  it('ファイルの配置（周辺環境・区画・パーツ）が、そのまま入る。パーツは、パーツマスタのものに対応づく。版は V1 から', () => {
    const { data, venue, project } = fixture();
    const text = JSON.stringify(buildLayoutFile(venue.name, { ...project.layout, version: 5 }, data.partTypes));
    const res = parseLayoutFile(text);
    if (!res.ok) throw new Error(res.message);
    const plan = planLayoutImport(res.file, data.partTypes);
    const base = baseFromPlan(plan, '2026-12-17 14:05');
    expect(plan.newParts).toEqual([]);
    expect([base.layout.items.length, base.layout.env.length, base.layout.groups.length]).toEqual([project.layout.items.length, project.layout.env.length, project.layout.groups.length]);
    expect(base.layout.items.map((i) => [i.partTypeId, i.x, i.y, i.rot])).toEqual(project.layout.items.map((i) => [i.partTypeId, i.x, i.y, i.rot]));
    expect([base.layout.width, base.layout.height, base.layout.version, base.layout.issued, base.savedAt]).toEqual([project.layout.width, project.layout.height, 1, [], '2026-12-17 14:05']);
    // 作った基本レイアウトから、案件を作れる
    const made = projectFromBase({ ...venue, base })!;
    expect(made.layout.items).toHaveLength(project.layout.items.length);
  });
  it('パーツマスタに無いパーツは、足すものとして返る（基本レイアウトのパーツは、足したパーツを指す）', () => {
    const { data, venue, project } = fixture();
    const res = parseLayoutFile(JSON.stringify(buildLayoutFile(venue.name, project.layout, data.partTypes)));
    if (!res.ok) throw new Error(res.message);
    const plan = planLayoutImport(res.file, []);
    const base = baseFromPlan(plan, '2026-12-17 14:05');
    expect(plan.newParts.length).toBeGreaterThan(0);
    const ids = new Set(plan.newParts.map((t) => t.id));
    expect(base.layout.items.every((i) => ids.has(i.partTypeId))).toBe(true);
  });
  it('体裁の無いファイル（古い形式）からでも、基本レイアウトには体裁が付く（寸法の確認状況は「未確認」から）。体裁のあるファイルは、ファイルの体裁のまま', () => {
    const { data, venue, project } = fixture();
    const { finish: _finish, ...plain } = project.layout;
    const old = parseLayoutFile(JSON.stringify(buildLayoutFile(venue.name, plain, data.partTypes)));
    if (!old.ok) throw new Error(old.message);
    expect(old.file.layout.finish).toBeUndefined();
    expect(baseFromPlan(planLayoutImport(old.file, data.partTypes), '2026-12-17 14:05').layout.finish?.dimension).toBe('unconfirmed');
    const withFinish = { ...plain, finish: { legend: true, credit: '架空の制作表記', dimension: 'confirmed' as const, dimensionNote: '架空の確認メモ' } };
    const neo = parseLayoutFile(JSON.stringify(buildLayoutFile(venue.name, withFinish, data.partTypes)));
    if (!neo.ok) throw new Error(neo.message);
    expect(baseFromPlan(planLayoutImport(neo.file, data.partTypes), '2026-12-17 14:05').layout.finish).toEqual(withFinish.finish);
  });
});

describe('保存されていた基本レイアウトを読む（hydrateBase）', () => {
  it('形の正しいものは、中身を変えない（読むたびに、送り直すことにならない）', () => {
    const base = baseOf(fixture().project, '2026-12-17 14:05');
    const stored = JSON.parse(JSON.stringify(base)) as VenueBase;
    expect(sameContent(hydrateBase(stored), stored)).toBe(true);
    expect(sameContent(hydrateBase(hydrateBase(stored)), stored)).toBe(true);
  });
  it('読めないもの（図が無い・形が違う）は、未登録として扱う', () => {
    for (const bad of [undefined, null, 'x', 3, [], {}, { layout: 'x' }, { layout: [] }, { savedAt: '2026-12-17' }]) expect(hydrateBase(bad)).toBeUndefined();
  });
  it('番号と画像が合わない画像は、外す。登録した日時が読めなければ、空にする', () => {
    const a = png('AAAA');
    const got = hydrateBase({ layout: emptyLayout(), images: { [imageId(a.src)]: a, wrong: a }, savedAt: 5 });
    expect(Object.keys(got?.images ?? {})).toEqual([imageId(a.src)]);
    expect(got?.savedAt).toBe('');
  });
  it('会場の行を読むとき: 基本レイアウトのある会場は、そのまま。無い会場には、足さない。読めないものは、外す', () => {
    const { venue, project } = fixture();
    const withBase: Venue = { ...venue, base: baseOf(project, '2026-12-17 14:05') };
    expect(sameContent(hydrateItem.venues(JSON.parse(JSON.stringify(withBase))), withBase)).toBe(true);
    expect('base' in hydrateItem.venues(venue)).toBe(false);
    expect('base' in hydrateItem.venues({ ...venue, base: { layout: 'x' } } as unknown as Venue)).toBe(false);
  });
  it('バックアップ（JSON）にして戻しても、基本レイアウトは残る', () => {
    const { data, venue, project } = fixture();
    const next = { ...data, venues: [{ ...venue, base: baseOf(project, '2026-12-17 14:05') }] };
    const back = hydrateData(JSON.parse(JSON.stringify(next)));
    expect(back.venues[0].base?.layout.items).toHaveLength(project.layout.items.length);
    expect(back.venues[0].base?.savedAt).toBe('2026-12-17 14:05');
  });
});

describe('共有データに送る項目', () => {
  it('基本レイアウトを登録すると、会場の「base」だけが変わる（雛形・会場情報・会場図・会場費・メモには、触れない）', () => {
    const { venue, project } = fixture();
    const v: Venue = { ...venue, facts: [{ id: 'f1', label: '面積', value: '約 20㎡', basis: 'official', source: '公式サイト', checkedAt: '2026-12-17' }] };
    const patch = changedFields(v as unknown as Record<string, unknown>, { ...v, base: baseOf(project, '2026-12-17 14:05') } as unknown as Record<string, unknown>);
    expect(Object.keys(patch)).toEqual(['base']);
  });
  it('基本レイアウトのある会場の、ほかの項目を直しても、基本レイアウトは送り直さない', () => {
    const { venue, project } = fixture();
    const v: Venue = { ...venue, base: baseOf(project, '2026-12-17 14:05') };
    const stored = hydrateItem.venues(JSON.parse(JSON.stringify(v)));
    expect(Object.keys(changedFields(stored as unknown as Record<string, unknown>, { ...stored, memo: '直した' } as unknown as Record<string, unknown>))).toEqual(['memo']);
  });
  it('登録を解除すると、「base」を消す', () => {
    const { venue, project } = fixture();
    const v: Venue = { ...venue, base: baseOf(project, '2026-12-17 14:05') };
    const { base: _base, ...rest } = v;
    const patch = changedFields(v as unknown as Record<string, unknown>, rest as unknown as Record<string, unknown>);
    expect(Object.keys(patch)).toEqual(['base']);
    expect(patch.base).toBeUndefined();
  });
});

describe('会場 1 件の大きさに収める（fitBase）', () => {
  const big = (chars: number): PartImage => png('A'.repeat(chars));
  const withImage = (p: Project, im: PartImage): Project => ({ ...p, layout: { ...p.layout, env: [...p.layout.env, imageEl(imageId(im.src))] }, images: { [imageId(im.src)]: im } });
  it('ふつうの大きさなら、そのまま（画像も入る）', () => {
    const { venue, project } = fixture();
    const base = baseOf(withImage(project, big(60_000)), '2026-12-17 14:05');
    expect(fitBase(venue, base)).toEqual({ base, dropped: false });
  });
  it('会場図（背景の画像）と合わせて、上限を超えるときは、画像を外して登録する', () => {
    const { venue, project } = fixture();
    const map = { id: 'm', src: `data:image/jpeg;base64,${'B'.repeat(700_000)}`, w: 100, h: 100 };
    const base = baseOf(withImage(project, big(190_000)), '2026-12-17 14:05');
    const fit = fitBase({ ...venue, map }, base);
    expect(fit.dropped).toBe(true);
    expect(fit.base && 'images' in fit.base).toBe(false);
    expect(fit.base?.layout).toEqual(base.layout);
    expect(JSON.stringify({ ...venue, map, base: fit.base }).length).toBeLessThan(1_000_000);
  });
  it('画像を外しても収まらないときは、登録しない', () => {
    const { venue, project } = fixture();
    const map = { id: 'm', src: `data:image/jpeg;base64,${'B'.repeat(VENUE_DOC_MAX)}`, w: 100, h: 100 };
    expect(fitBase({ ...venue, map }, baseOf(project, '2026-12-17 14:05'))).toEqual({ base: null, dropped: false });
  });
  it('登録し直すときは、いまの基本レイアウトの大きさを、数えない（置き換えるので）', () => {
    const { venue, project } = fixture();
    const map = { id: 'm', src: `data:image/jpeg;base64,${'B'.repeat(600_000)}`, w: 100, h: 100 };
    const first = baseOf(withImage(project, big(190_000)), '2026-12-17 14:05');
    const v: Venue = { ...venue, map, base: first };
    expect(fitBase(v, baseOf(withImage(project, big(190_000)), '2026-12-18 09:00')).dropped).toBe(false);
  });
  it('会場図の入れ替え（mapFits）: 基本レイアウトと合わせて、上限を超える会場図は、収まらない。基本レイアウトの無い会場は、確かめない', () => {
    const { venue, project } = fixture();
    const mapOf = (id: string, chars: number) => ({ id, src: `data:image/jpeg;base64,${'B'.repeat(chars)}`, w: 100, h: 100 });
    const small = mapOf('s', 300_000), huge = mapOf('h', 690_000);
    expect(mapFits(venue, huge)).toBe(true);
    // 画像の無い基本レイアウトなら、大きな会場図も入る
    expect(mapFits({ ...venue, base: baseOf(project, '2026-12-17 14:05') }, huge)).toBe(true);
    // 画像を多く置いた基本レイアウト（合計 38 万字）: このアプリで取り込んだ会場図（30 万字まで）は入る。ファイルの大きな会場図は、入らない
    const a = big(190_000), b = png('C'.repeat(190_000));
    const two: Project = {
      ...project,
      layout: { ...project.layout, env: [...project.layout.env, imageEl(imageId(a.src)), imageEl(imageId(b.src))] },
      images: { [imageId(a.src)]: a, [imageId(b.src)]: b },
    };
    const heavy: Venue = { ...venue, base: baseOf(two, '2026-12-17 14:05') };
    expect(Object.keys(heavy.base?.images ?? {})).toHaveLength(2);
    expect(mapFits(heavy, small)).toBe(true);
    expect(mapFits(heavy, huge)).toBe(false);
    expect(JSON.stringify({ ...heavy, map: huge }).length).toBeGreaterThan(1_048_576);
    // いまの会場図の大きさは、数えない（置き換えるので）
    expect(mapFits({ ...heavy, map: huge }, small)).toBe(true);
  });
});
