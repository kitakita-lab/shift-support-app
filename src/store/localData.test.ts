// 保存されていたデータを読むときの整え方（hydrateProject）のうち、Version 4 で足した項目の確認。
// 手で直したバックアップ・ほかの版のアプリ・ほかの人が書いたデータを読んでも、画面が落ちないこと。
import { describe, expect, it } from 'vitest';
import { defaultJcos, jcosEstimate, withJcosDay } from '../domain/jcos';
import { QUOTE_LIMITS, emptyIssuer, isQuoteBox, newQuote, quoteTotals, withoutQuoteBox } from '../domain/quote';
import { unmatchedGaps, usableReportDays } from '../domain/report';
import { imageId, makeMap } from '../domain/figure';
import { addPart, emptyLayout } from '../domain/layout';
import { PROMO_IMG_HARD_MAX, promoOf, setPromo } from '../domain/promo';
import { defaultPartTypes, quoteBoxProject } from '../domain/seed';
import { mkContent, mkData, mkProject, venue1 } from '../domain/testkit';
import { projectWarnings } from '../domain/warnings';
import { AppData, Project, ReportSync } from '../types';
import { hydrateData, hydrateItem, hydrateProject } from './localData';

const SYNC: ReportSync = {
  at: '2026-11-14T09:00:00.000Z', venueId: 'v1', startDate: '2026-12-05', endDate: '2026-12-06',
  days: [{ date: '2026-12-05', count: 62, rows: 1 }],
  rowsRead: 6, rowsUsed: 1, tests: 1,
  skipped: [{ reason: 'bad-count', rows: 1, dates: ['2026-12-06'] }],
  held: [{ date: '2026-12-06', count: 5, rows: 1, others: ['別の案件'] }],
  unmatched: [{ venue: '別の書き方', rows: 1, count: 9, dates: ['2026-12-06'] }],
};
/** 壊れた値を入れる（型は無視する） */
const broken = (patch: Record<string, unknown>): Project => ({ ...mkProject(), ...patch } as unknown as Project);
/** 読み込んだあと、画面が使う計算がどれも落ちないこと */
function usable(p: Project): void {
  jcosEstimate(p);
  projectWarnings(p, mkData({ projects: [p] }));
  unmatchedGaps(p.reportSync, []);
  usableReportDays(p);
}

describe('Version 4 の項目を持たない案件', () => {
  it('項目を足さない（以前のデータは、これまでと同じ形のまま）', () => {
    const p = mkProject();
    const h = hydrateProject(p);
    expect(h).toEqual(p);
    for (const k of ['jcos', 'reportSync', 'actualsManual', 'reportClaims', 'reportSource']) expect(k in h, k).toBe(false);
  });
});

describe('アプリが書いた Version 4 の項目', () => {
  it('そのまま読める（内容は変わらない）', () => {
    const p = mkProject({
      jcos: withJcosDay({ ...defaultJcos(), unitCost: 250, extraBillings: [{ id: 'x1', name: '予備費', amount: 20000 }] }, '2026-12-06', { billed: false, partTimers: 2 }),
      actualsManual: { '2026-12-05': 40, '2026-12-06': 0 },
      reportSync: SYNC,
      reportClaims: ['2026-12-06'],
      reportSource: { spreadsheetId: 'sheet-1', gid: 1622532141 },
    });
    expect(hydrateProject(p)).toEqual(p);
    expect(hydrateProject(hydrateProject(p))).toEqual(p);
    expect(hydrateData({ projects: [p] }).projects[0]).toEqual(p);
    expect(hydrateProject({ ...p, reportSource: { spreadsheetId: 'sheet-1' } }).reportSource).toEqual({ spreadsheetId: 'sheet-1', gid: null });
  });
});

describe('形の崩れた Version 4 の項目（画面が落ちない形にそろえる）', () => {
  it('JCOS の条件: 欠けた金額は標準の値、欠けた一覧は空にする。オブジェクトでなければ外す', () => {
    expect(hydrateProject(broken({ jcos: { enabled: true } })).jcos).toEqual(defaultJcos());
    expect(hydrateProject(broken({ jcos: { enabled: 'yes', unitCost: '220', extraBillings: 'x', days: [] } })).jcos).toEqual({ ...defaultJcos(), enabled: false });
    const h = hydrateProject(broken({ jcos: {
      enabled: true, unitCost: 250, extraBillings: [null, { name: '予備費', amount: '3000' }, 5],
      days: { '2026-12-05': { billed: false, partTimers: -2 }, '2026-12-06': 'x', '2026-12-07': { billed: true } },
    } }));
    expect(h.jcos).toEqual({
      ...defaultJcos(), unitCost: 250, extraBillings: [{ id: 'extra-0', name: '予備費', amount: 3000 }],
      days: { '2026-12-05': { billed: false, partTimers: 0 } },
    });
    for (const v of ['x', 5, null, []]) expect('jcos' in hydrateProject(broken({ jcos: v })), String(v)).toBe(false);
  });
  it('同期の結果: 欠けた一覧は空・数でないものは 0 にし、形の合わない要素は落とす。オブジェクトでなければ外す', () => {
    const h = hydrateProject(broken({ reportSync: {
      at: 5, venueId: 'v1', days: [{ date: '2026-12-05', count: '62' }, { count: 3 }, null, 'x'],
      skipped: [{ reason: 'bad-count', rows: 1 }, { reason: 'unknown', rows: 9 }], held: 'x',
      unmatched: [{ venue: '別の書き方', dates: ['2026-12-06', 7] }, { rows: 1 }],
    } }));
    expect(h.reportSync).toEqual({
      at: '', venueId: 'v1', startDate: '', endDate: '',
      days: [{ date: '2026-12-05', count: 0, rows: 0 }], rowsRead: 0, rowsUsed: 0, tests: 0,
      skipped: [{ reason: 'bad-count', rows: 1, dates: [] }], held: [],
      unmatched: [{ venue: '別の書き方', rows: 0, count: 0, dates: ['2026-12-06'] }],
    });
    expect(hydrateProject(broken({ reportSync: {} })).reportSync).toMatchObject({ days: [], skipped: [], held: [], unmatched: [] });
    for (const v of ['x', 5, null, []]) expect('reportSync' in hydrateProject(broken({ reportSync: v })), String(v)).toBe(false);
  });
  it('手入力の実績・決めた日・日報の場所', () => {
    expect(hydrateProject(broken({ actualsManual: { a: 'x', '2026-12-05': 3, '2026-12-06': -1, c: null } })).actualsManual).toEqual({ '2026-12-05': 3 });
    expect('actualsManual' in hydrateProject(broken({ actualsManual: [1, 2] }))).toBe(false);
    expect(hydrateProject(broken({ reportClaims: ['2026-12-05', 5, null] })).reportClaims).toEqual(['2026-12-05']);
    expect('reportClaims' in hydrateProject(broken({ reportClaims: '2026-12-05' }))).toBe(false);
    expect(hydrateProject(broken({ reportSource: { spreadsheetId: 'abc', gid: '7' } })).reportSource).toEqual({ spreadsheetId: 'abc', gid: null });
    for (const v of [{ spreadsheetId: 5 }, { spreadsheetId: '' }, 'abc', null]) expect('reportSource' in hydrateProject(broken({ reportSource: v })), JSON.stringify(v)).toBe(false);
  });
  it('日報から決めた会期の控え（Version 5）: 2 つの日付がそろっていれば残し、形が違えば外す。無い案件には足さない', () => {
    expect(hydrateProject(broken({ reportPeriod: { startDate: '2026-11-13', endDate: '2026-11-14', extra: 1 } })).reportPeriod).toEqual({ startDate: '2026-11-13', endDate: '2026-11-14' });
    for (const v of [{ startDate: '2026-11-13' }, { startDate: 1, endDate: 2 }, 'abc', null, []]) expect('reportPeriod' in hydrateProject(broken({ reportPeriod: v })), JSON.stringify(v)).toBe(false);
    expect('reportPeriod' in hydrateProject(broken({}))).toBe(false);
  });
  it('どんな形でも、読み込んだあとの計算は落ちない', () => {
    const junk: unknown[] = ['x', 5, null, [], {}, { days: 'x' }, { enabled: true, days: null, extraBillings: {} }, { days: [{}], held: [{}], unmatched: [{}], skipped: [{}] }];
    for (const a of junk) for (const b of junk) {
      const p = hydrateProject(broken({ jcos: a, reportSync: b, actualsManual: a, reportClaims: b, reportSource: a, contents: [mkContent()] }));
      expect(() => usable(p), JSON.stringify([a, b])).not.toThrow();
    }
  });
});

describe('会場図（会場の行に持つ、背景の画像）と、その置き方・傾き（Version 6.5）', () => {
  const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
  const venues = (raw: unknown[]): AppData['venues'] => hydrateData({ venues: raw } as unknown as Partial<AppData>).venues;
  it('会場図の無い会場には、項目を足さない（保存済みのデータの形を、変えない）', () => {
    const [v] = venues([venue1]);
    expect('map' in v).toBe(false);
    expect(v).toEqual(venue1);
  });
  it('アプリが書いた会場図は、そのまま読める。id は、画像から作り直す（食い違った id を、信じない）', () => {
    const map = makeMap(JPEG, 1200, 800);
    expect(venues([{ ...venue1, map }])[0]).toEqual({ ...venue1, map });
    expect(venues([{ ...venue1, map: { ...map, id: 'ほかの値' } }])[0].map).toEqual(map);
    // 共有データは、1 件ずつ届く（同じ整え方）
    expect(hydrateItem.venues({ ...venue1, map: { ...map, id: 'x' } }).map).toEqual(map);
  });
  it('読めないもの（ほかの場所を指す URL・画像でないもの・形の違うもの）は、会場図なしにする。会場の、ほかの項目は、そのまま', () => {
    for (const map of [null, 'x', 3, [], {}, { src: 'https://example.com/map.png', w: 10, h: 10 }, { src: 'data:image/svg+xml;base64,PHN2Zz4=', w: 10, h: 10 }, { src: JPEG, w: 0, h: 10 }, { src: JPEG }]) {
      const [v] = venues([{ ...venue1, memo: '搬入口は北', map }]);
      expect('map' in v, JSON.stringify(map)).toBe(false);
      expect(v).toEqual({ ...venue1, memo: '搬入口は北' });
    }
  });
  it('レイアウト・雛形の、会場図の置き方: 読めるものは、そのまま。読めないものは、外す。パーツ・周辺環境の傾きは、そのまま読む', () => {
    const bg = { x: 0, y: 95, w: 1440, h: 960, angle: 90, opacity: 0.6, scaled: 'img1' };
    const p = mkProject();
    const layout = { ...p.layout, bg, items: [{ id: 'i1', partTypeId: 'pt-table', x: 100, y: 100, rot: 0 as const, angle: 45 }] };
    const back = hydrateProject({ ...p, layout });
    expect(back.layout.bg).toEqual(bg);
    expect(back.layout.items[0].angle).toBe(45);
    expect('bg' in hydrateProject({ ...p, layout: { ...layout, bg: { x: 0, y: 0, w: 0, h: 10, opacity: 1 } } }).layout).toBe(false);
    expect('bg' in hydrateProject(p).layout).toBe(false);
    expect(venues([{ ...venue1, template: { ...venue1.template, bg } }])[0].template.bg).toEqual(bg);
  });
});

describe('見積書（案件の中に持つ。Version 7）', () => {
  const quote = () => ({
    ...newQuote({ today: '2026-12-04', now: 1000, quotes: [] }, [{ project: mkProject({ jcos: defaultJcos() }), venueName: '会場1' }]),
    toName: 'サンプル商事株式会社', issuer: { ...emptyIssuer(), tel: '000-0000-0000' },
  });
  it('見積書の無い案件には、項目を足さない（保存済みのデータの形を、変えない）', () => {
    expect('quotes' in hydrateProject(mkProject())).toBe(false);
  });
  it('アプリが書いた見積書は、そのまま読める（保存 → 読み込みで、変わらない）。空の一覧は、空のまま', () => {
    const p = mkProject({ quotes: [quote(), { ...quote(), issuedAt: 2000 }] });
    expect(p.quotes![0].lines.length).toBeGreaterThan(3);   // 見出し・材料費・日ごとの人件費が、入っている
    expect(hydrateProject(JSON.parse(JSON.stringify(p)))).toEqual(p);
    expect(hydrateProject(mkProject({ quotes: [] })).quotes).toEqual([]);
  });
  it('一覧でないものは、項目ごと外す。形の違う見積書は外し、欠けた項目は空にする。案件の、ほかの項目は、そのまま', () => {
    for (const quotes of [null, 'x', 3, {}]) {
      const h = hydrateProject(broken({ quotes, memo: '搬入は前日' }));
      expect('quotes' in h, JSON.stringify(quotes)).toBe(false);
      expect(h).toEqual(mkProject({ memo: '搬入は前日' }));
    }
    const h = hydrateProject(broken({ quotes: [null, 'x', { no: 'ID が無い' }, { id: 'q1', lines: [{ name: '運営費', qty: 1, unitPrice: 50000 }, 7], issuer: 5 }] }));
    expect(h.quotes).toHaveLength(1);
    expect(h.quotes![0]).toMatchObject({ id: 'q1', toName: '', payment: '', issuer: { name: '', postal: '', address: '', tel: '', email: '' }, updatedAt: 0 });
    // 税率の無い行（以前の形）は、10%
    expect(h.quotes![0].lines.map((l) => l.taxPct)).toEqual([10]);
    expect(quoteTotals(h.quotes![0])).toMatchObject({ subtotal: 50000, tax: 5000, total: 55000 });
    expect(() => usable(h)).not.toThrow();
  });
  it('読み込みで残す見積書の数は、どの案件も、見積書の入れ物と同じ 40 件まで（共有に反映できなかった入れ物の「控え」は、ふつうの案件として残る。そこで、切り捨てない）', () => {
    const many = Array.from({ length: QUOTE_LIMITS.boxQuotes + 5 }, (_, i) => ({ ...quote(), id: `q${i}` }));
    const box = hydrateProject({ ...quoteBoxProject(), quotes: many });
    expect([isQuoteBox(box), box.quotes?.length]).toEqual([true, QUOTE_LIMITS.boxQuotes]);
    // 入れ物の控え（ID も名前も、ふつうの案件）: 入れ物にあった 40 件が、そのまま残る
    const stash = hydrateProject(mkProject({ id: 'p-stash', quotes: many.slice(0, QUOTE_LIMITS.boxQuotes) }));
    expect(stash.quotes?.map((q) => q.id)).toEqual(many.slice(0, QUOTE_LIMITS.boxQuotes).map((q) => q.id));
    expect(hydrateProject(mkProject({ quotes: many })).quotes).toHaveLength(QUOTE_LIMITS.boxQuotes);
  });
  it('見積書の入れ物は、保存データ・バックアップの読み込みで、ほかの案件と一緒に残る。案件の画面に渡すときだけ、外す', () => {
    const box = { ...quoteBoxProject(), quotes: [quote()], updatedAt: 0 };
    const saved: AppData = mkData({ projects: [mkProject(), box] });
    const loaded = hydrateData(JSON.parse(JSON.stringify(saved)));
    expect(loaded.projects.map((p) => p.id)).toEqual(['p1', box.id]);
    expect(loaded.projects[1].quotes).toEqual(box.quotes);
    expect(withoutQuoteBox(loaded).projects.map((p) => p.id)).toEqual(['p1']);
    expect(() => usable(loaded.projects[1])).not.toThrow();
  });
});

describe('Version 7.1 の項目（販促物の控え・プレビュー画像）', () => {
  const thumb = { src: 'data:image/jpeg;base64,/9j/4AAQAAAA', w: 283, h: 400 };
  const id = imageId(thumb.src);
  const pop = defaultPartTypes().find((t) => t.id === 'pt-pop-l')!;
  const withPromo = () => {
    const l = addPart(emptyLayout(), pop);
    return setPromo(l, l.items[0].id, { name: '体験メニュー', ver: 'v2', url: 'https://example.com/print/a1.pdf', img: id });
  };
  it('控えと、プレビュー画像は、保存して読み直しても、そのまま残る（何度読んでも、同じ）', () => {
    const p = mkProject({ layout: withPromo(), promoImages: { [id]: thumb } });
    const h = hydrateProject(JSON.parse(JSON.stringify(p)) as Project);
    expect(h.promoImages).toEqual({ [id]: thumb });
    expect(promoOf(h.layout.items[0])).toEqual({ name: '体験メニュー', ver: 'v2', url: 'https://example.com/print/a1.pdf', img: id });
    expect(hydrateProject(h)).toEqual(h);
    expect(() => usable(h)).not.toThrow();
  });
  it('これまでの案件（控えを持たない）には、項目を足さない', () => {
    const h = hydrateProject(mkProject());
    expect('promoImages' in h).toBe(false);
    expect(h.layout.items.every((i) => !('promo' in i))).toBe(true);
  });
  it('形の違うプレビュー画像（画像でない・番号が合わない・大きすぎる）は、外す。1 枚も残らなければ、項目ごと持たない', () => {
    const big = { src: `data:image/jpeg;base64,${'A'.repeat(PROMO_IMG_HARD_MAX)}`, w: 400, h: 400 };
    const mixed = hydrateProject(broken({ promoImages: { [id]: thumb, wrong: thumb, [imageId(big.src)]: big, x: 5 } }));
    expect(mixed.promoImages).toEqual({ [id]: thumb });
    for (const v of ['x', 5, null, [], {}, { [id]: { src: 'https://example.com/a.jpg', w: 1, h: 1 } }]) {
      expect('promoImages' in hydrateProject(broken({ promoImages: v })), JSON.stringify(v)).toBe(false);
    }
  });
  it('形の違う控え（文字でない・長すぎる）が入っていても、読むときに整える（画面が落ちない）', () => {
    const l = withPromo();
    const junk = { ...l, items: [{ ...l.items[0], promo: { name: 5, ver: 'v'.repeat(500), img: 'not-an-id', memo: '   ' } }] };
    const h = hydrateProject(broken({ layout: junk }));
    expect(promoOf(h.layout.items[0])).toEqual({ ver: 'v'.repeat(20) });
    expect(() => usable(h)).not.toThrow();
  });
});
