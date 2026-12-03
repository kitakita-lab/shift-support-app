// 見積書（quote.ts）のテスト。Version 7。
//   1. 金額・消費税（手計算の値と比べる）
//   2. 独立した計算経路との突き合わせ（整数だけで計算する。実装の、小数を使う計算とは別）
//   3. 番号・発行者の情報の引き継ぎ
//   4. 案件からの下書き（内部の収支の「請求 計」「売上 計」と一致すること・内部の情報が混ざらないこと）
//   5. 作る・複製する・読み込みの整え
//   6. 収支との分離（見積書を足しても、試算・収支は変わらない）
// 金額・名前は、すべて架空の値。
import { describe, expect, it } from 'vitest';
import { JcosTerms, Project, Quote, QuoteLine, QuoteRounding } from '../types';
import { estimate } from './calc';
import { defaultJcos, jcosEstimate, markNotHeld, projectMoney, withJcosDay } from './jcos';
import {
  QUOTE_DEFAULTS, QUOTE_LIMITS, dateJa, draftLines, duplicateQuote, editedAfterIssue, emptyIssuer, hydrateQuotes, issuerFilled, latestIssuer, lineAmount, money,
  newLine, newQuote, nextQuoteNo, periodJa, qtyText, quoteChecks, quoteFileName, quoteTotals, rateText, roundTax, taxRate,
} from './quote';
import { duplicateProject } from './seed';
import { bottle, mkContent, mkData, mkProject, rng } from './testkit';

// ── テスト用の部品 ───────────────────────────────────────────
const L = (qty: number, unitPrice: number, name = '品', unit = '式'): QuoteLine => ({ id: `l-${qty}-${unitPrice}-${name}`, name, qty, unit, unitPrice });
function mkQuote(patch: Partial<Quote> = {}): Quote {
  return {
    id: 'q1', no: '20261204-01', date: '2026-12-04', toName: 'サンプル商事株式会社', toSuffix: '御中', title: 'ワークショップ運営',
    period: '', place: '', validUntil: '', payment: '', lines: [L(1, 10000)],
    taxMode: 'exclusive', taxRatePct: 10, rounding: 'floor', note: '', issuer: emptyIssuer(), updatedAt: 1000, ...patch,
  };
}
const CTX = { today: '2026-12-04', now: 5000, projects: [] as Pick<Project, 'quotes'>[] };
const terms = (patch: Partial<JcosTerms> = {}): JcosTerms => ({ ...defaultJcos(), ...patch });
/** 明細から、行の ID を除く（比べるとき用） */
const bare = (ls: QuoteLine[]) => ls.map(({ id: _id, ...r }) => r);
const sumOf = (ls: QuoteLine[]) => ls.reduce((s, l) => s + lineAmount(l), 0);

// ── 1. 金額・消費税 ──────────────────────────────────────────
describe('明細の金額', () => {
  it('数量 × 単価。円未満は四捨五入（ちょうど 0.5 は切り上げ）', () => {
    expect(lineAmount(L(3, 30000))).toBe(90000);
    expect(lineAmount(L(1.5, 12345))).toBe(18518);   // 18517.5
    expect(lineAmount(L(0.3, 1000))).toBe(300);      // 0.3 × 1000 は、2 進小数では 300 にならないことがある
    expect(lineAmount(L(1, -5000))).toBe(-5000);     // 値引き
  });
  it('読めない値は 0 として扱う（画面を止めない）', () => {
    expect(lineAmount({ qty: Number.NaN, unitPrice: 100 })).toBe(0);
    expect(lineAmount({ qty: 2, unitPrice: Number.POSITIVE_INFINITY })).toBe(0);
  });
});

describe('消費税と合計（手計算）', () => {
  // 90,000 ＋ 37,035 − 5,000 ＝ 122,035
  const lines = [L(3, 30000, '人件費', '日'), L(3, 12345, '材料費', '日'), L(1, -5000, '値引き')];
  const q = (taxMode: Quote['taxMode'], rounding: QuoteRounding, taxRatePct = 10) => mkQuote({ lines, taxMode, rounding, taxRatePct });

  it('外税: 消費税 ＝ 明細の合計 × 税率。合計 ＝ 明細の合計 ＋ 消費税', () => {
    // 122,035 × 10% ＝ 12,203.5
    expect(quoteTotals(q('exclusive', 'floor'))).toEqual({ mode: 'exclusive', ratePct: 10, sum: 122035, subtotal: 122035, tax: 12203, total: 134238 });
    expect(quoteTotals(q('exclusive', 'round')).tax).toBe(12204);
    expect(quoteTotals(q('exclusive', 'ceil')).total).toBe(134239);
  });
  it('内税: 合計 ＝ 明細の合計。うち消費税 ＝ 合計 × 税率 ÷（100 ＋ 税率）', () => {
    // 122,035 × 10 ÷ 110 ＝ 11,094.09…
    expect(quoteTotals(q('inclusive', 'floor'))).toEqual({ mode: 'inclusive', ratePct: 10, sum: 122035, subtotal: 110941, tax: 11094, total: 122035 });
    expect(quoteTotals(q('inclusive', 'round')).tax).toBe(11094);
    expect(quoteTotals(q('inclusive', 'ceil'))).toMatchObject({ tax: 11095, subtotal: 110940, total: 122035 });
  });
  it('消費税を表示しない: 合計 ＝ 明細の合計。消費税は 0', () => {
    expect(quoteTotals(q('none', 'ceil'))).toEqual({ mode: 'none', ratePct: 10, sum: 122035, subtotal: 122035, tax: 0, total: 122035 });
  });
  it('税率を変えられる（8%）', () => {
    // 122,035 × 8% ＝ 9,762.8
    expect(quoteTotals(q('exclusive', 'floor', 8))).toMatchObject({ tax: 9762, total: 131797 });
    expect(quoteTotals(q('exclusive', 'round', 8)).tax).toBe(9763);
  });
  it('2 進小数の誤差で、1 円ずれない（1,000 × 7% は、ちょうど 70 円。切り上げても 70 円）', () => {
    expect(quoteTotals(mkQuote({ lines: [L(1, 1000)], taxRatePct: 7, rounding: 'ceil' })).tax).toBe(70);
    expect(roundTax(70.00000000000001, 'ceil')).toBe(70);
    expect(roundTax(69.99999999999999, 'floor')).toBe(70);
  });
  it('明細の合計がマイナスのとき（値引きの方が大きい）は、絶対値で丸めて、符号を戻す', () => {
    const t = quoteTotals(mkQuote({ lines: [L(1, 1000), L(1, -2005)] }));   // −1,005 × 10% ＝ −100.5
    expect(t).toMatchObject({ sum: -1005, tax: -100, total: -1105 });
    expect(roundTax(-100.5, 'ceil')).toBe(-101);
    expect(Object.is(roundTax(-0.4, 'floor'), 0)).toBe(true);   // −0 にしない
  });
  it('明細が無ければ、すべて 0', () => {
    expect(quoteTotals(mkQuote({ lines: [] }))).toMatchObject({ sum: 0, subtotal: 0, tax: 0, total: 0 });
  });
  it('税率は 0〜100 に収める（読めない値は 0）', () => {
    expect(taxRate(-5)).toBe(0);
    expect(taxRate(150)).toBe(100);
    expect(taxRate(Number.NaN)).toBe(0);
    expect(taxRate('8')).toBe(8);
    expect(quoteTotals(mkQuote({ taxRatePct: 0 })).tax).toBe(0);
  });
});

// ── 2. 独立した計算経路との突き合わせ ─────────────────────────────
describe('消費税: 整数だけの計算と、一致する', () => {
  /** 整数（BigInt）だけで計算した消費税。num ÷ den を、決められた端数の処理で、整数にする（num・den は、0 以上） */
  const div = (n: bigint, d: bigint, r: QuoteRounding): bigint => (r === 'floor' ? n / d : r === 'ceil' ? (n + d - 1n) / d : (2n * n + d) / (2n * d));
  it('乱数で作った明細 400 件', () => {
    const rand = rng(20261204);
    for (let i = 0; i < 400; i++) {
      const lines = Array.from({ length: 1 + Math.floor(rand() * 8) }, (_, k) => L(1 + Math.floor(rand() * 40), Math.floor(rand() * 60000), `品${k}`));
      const rate = [0, 8, 10, 3, 15][Math.floor(rand() * 5)];
      const rounding = (['floor', 'round', 'ceil'] as const)[Math.floor(rand() * 3)];
      const sum = lines.reduce((s, l) => s + BigInt(l.qty) * BigInt(l.unitPrice), 0n);
      const ex = quoteTotals(mkQuote({ lines, taxRatePct: rate, rounding, taxMode: 'exclusive' }));
      const inc = quoteTotals(mkQuote({ lines, taxRatePct: rate, rounding, taxMode: 'inclusive' }));
      const exTax = div(sum * BigInt(rate), 100n, rounding);
      const incTax = div(sum * BigInt(rate), BigInt(100 + rate), rounding);
      expect([ex.sum, ex.tax, ex.total]).toEqual([Number(sum), Number(exTax), Number(sum + exTax)]);
      expect([inc.total, inc.tax, inc.subtotal]).toEqual([Number(sum), Number(incTax), Number(sum - incTax)]);
      // 内訳を足すと、合計になる
      expect(ex.subtotal + ex.tax).toBe(ex.total);
      expect(inc.subtotal + inc.tax).toBe(inc.total);
    }
  });
});

// ── 3. 番号・発行者 ──────────────────────────────────────────
describe('見積番号', () => {
  it('見積日（8 桁）と、連番。連番は、すべての案件の、同じ日付の番号の、最大 ＋ 1', () => {
    expect(nextQuoteNo([], '2026-12-04')).toBe('20261204-01');
    const projects = [
      { quotes: [mkQuote({ no: '20261204-01' }), mkQuote({ id: 'q2', no: '20261203-07' })] },
      { quotes: [mkQuote({ id: 'q3', no: ' 20261204-03 ' }), mkQuote({ id: 'q4', no: '自由な番号' }), mkQuote({ id: 'q5', no: '' })] },
      {},
    ];
    expect(nextQuoteNo(projects, '2026-12-04')).toBe('20261204-04');
    expect(nextQuoteNo(projects, '2026-12-03')).toBe('20261203-08');
    expect(nextQuoteNo(projects, '2026-12-05')).toBe('20261205-01');
  });
  it('連番が 99 を超えても、続く。日付として読めなければ、空', () => {
    expect(nextQuoteNo([{ quotes: [mkQuote({ no: '20261204-99' })] }], '2026-12-04')).toBe('20261204-100');
    expect(nextQuoteNo([], '')).toBe('');
    expect(nextQuoteNo([], '2026/12/04')).toBe('');
  });
});

describe('発行者の情報の引き継ぎ', () => {
  const a = { ...emptyIssuer(), name: 'サンプル工房', tel: '000-0000-0000' };
  const b = { ...emptyIssuer(), name: 'サンプル工房（新住所）', address: '架空県架空市 1-2-3' };
  it('発行者の情報が入っている見積書のうち、最後に直したものを使う', () => {
    const projects = [
      { quotes: [mkQuote({ id: 'q1', issuer: a, updatedAt: 100 })] },
      { quotes: [mkQuote({ id: 'q2', issuer: b, updatedAt: 300 }), mkQuote({ id: 'q3', issuer: emptyIssuer(), updatedAt: 900 })] },
    ];
    expect(latestIssuer(projects)).toEqual(b);
  });
  it('どこにも入っていなければ、空。返したものを書き換えても、元の見積書は変わらない', () => {
    expect(latestIssuer([{ quotes: [mkQuote()] }, {}])).toEqual(emptyIssuer());
    expect(issuerFilled(emptyIssuer())).toBe(false);
    expect(issuerFilled({ ...emptyIssuer(), person: ' ' })).toBe(false);
    const src = mkQuote({ issuer: a });
    const got = latestIssuer([{ quotes: [src] }]);
    got.name = '書き換え';
    expect(src.issuer.name).toBe('サンプル工房');
  });
});

// ── 4. 案件からの下書き ──────────────────────────────────────
describe('下書き: JCOS 案件', () => {
  const D = ['2026-11-13', '2026-11-14', '2026-11-15', '2026-11-16', '2026-11-17'];
  const base = (jcos: JcosTerms): Project => mkProject({ startDate: D[0], endDate: D[4], jcos, assignments: [], contents: [mkContent({ plannedCount: 300 })] });

  it('人件費・材料費（日額 × 請求する日数）と、追加の請求', () => {
    const p = base(terms({ billLaborPerDay: 30000, billMaterialPerDay: 20000, extraBillings: [{ id: 'x1', name: '予備費', amount: 15000 }] }));
    expect(bare(draftLines(p, [bottle]))).toEqual([
      { name: '人件費', qty: 5, unit: '日', unitPrice: 30000 },
      { name: '材料費', qty: 5, unit: '日', unitPrice: 20000 },
      { name: '予備費', qty: 1, unit: '式', unitPrice: 15000 },
    ]);
  });
  it('請求しない日・開催していない日は、日数に入れない。金額が 0 の行は、作らない。名前の無い追加の請求には、名前を付ける', () => {
    let t = terms({ billLaborPerDay: 30000, billMaterialPerDay: 0, extraBillings: [{ id: 'x1', name: '', amount: -3000 }, { id: 'x2', name: '無し', amount: 0 }] });
    t = withJcosDay(t, D[1], { billed: false });
    t = markNotHeld(t, [D[4]]);
    expect(bare(draftLines(base(t), [bottle]))).toEqual([
      { name: '人件費', qty: 3, unit: '日', unitPrice: 30000 },
      { name: '追加の請求', qty: 1, unit: '式', unitPrice: -3000 },
    ]);
  });
  it('会期が無い（日数 0）のときは、日額の行を作らない', () => {
    const p = { ...base(terms({ extraBillings: [{ id: 'x1', name: '設営費', amount: 8000 }] })), startDate: '', endDate: '' };
    expect(bare(draftLines(p, [bottle]))).toEqual([{ name: '設営費', qty: 1, unit: '式', unitPrice: 8000 }]);
  });
  it('下書きの合計は、内部の収支の「請求 計」と同じ（乱数で作った案件 150 件）', () => {
    const rand = rng(7);
    for (let i = 0; i < 150; i++) {
      let t = terms({
        billLaborPerDay: Math.floor(rand() * 50000), billMaterialPerDay: Math.floor(rand() * 30000),
        partTimerPerDay: Math.floor(rand() * 15000), unitCost: Math.floor(rand() * 500),
        extraBillings: Array.from({ length: Math.floor(rand() * 3) }, (_, k) => ({ id: `x${k}`, name: `追加${k}`, amount: Math.floor(rand() * 20000) - 2000 })),
      });
      for (const d of D) {
        if (rand() < 0.25) t = withJcosDay(t, d, { billed: false });
        if (rand() < 0.3) t = withJcosDay(t, d, { partTimers: 1 + Math.floor(rand() * 3) });
      }
      if (rand() < 0.3) t = markNotHeld(t, [D[Math.floor(rand() * 5)]]);
      const p = base(t);
      const j = jcosEstimate(p, mkData());
      expect(sumOf(draftLines(p, [bottle]))).toBe(j.planned.billing);
      expect(sumOf(draftLines(p, [bottle]))).toBe(j.current.billing);
    }
  });
});

describe('下書き: 汎用の案件', () => {
  it('実施コンテンツ（予定個数 × 参加費）と、固定売上', () => {
    const p = mkProject({
      fixedRevenue: 150000,
      contents: [
        mkContent({ id: 'pc1', plannedCount: 120 }),                              // マスタの参加費 500 円
        mkContent({ id: 'pc2', plannedCount: 30, priceOverride: 800 }),           // 案件ごとの参加費
        mkContent({ id: 'pc3', plannedCount: 50, priceOverride: 0 }),             // 無料 → 行にしない
        mkContent({ id: 'pc4', plannedCount: 0 }),                                // 0 個 → 行にしない
        mkContent({ id: 'pc5', contentId: '消えたコンテンツ', plannedCount: 10, priceOverride: 300 }),
      ],
    });
    expect(bare(draftLines(p, [bottle]))).toEqual([
      { name: 'フラワーボトル', qty: 120, unit: '個', unitPrice: 500 },
      { name: 'フラワーボトル', qty: 30, unit: '個', unitPrice: 800 },
      { name: '実施コンテンツ', qty: 10, unit: '個', unitPrice: 300 },
      { name: '運営費', qty: 1, unit: '式', unitPrice: 150000 },
    ]);
  });
  it('出せる金額が何も無ければ、空', () => {
    expect(draftLines(mkProject({ contents: [mkContent({ priceOverride: 0 })] }), [bottle])).toEqual([]);
  });
  it('下書きの合計は、内部の試算の「売上 計」と同じ（乱数で作った案件 150 件）', () => {
    const rand = rng(11);
    for (let i = 0; i < 150; i++) {
      const p = mkProject({
        fixedRevenue: rand() < 0.5 ? 0 : Math.floor(rand() * 400000),
        contents: Array.from({ length: Math.floor(rand() * 4) }, (_, k) => mkContent({
          id: `pc${k}`, plannedCount: Math.floor(rand() * 300), priceOverride: rand() < 0.5 ? null : Math.floor(rand() * 2000),
        })),
      });
      expect(sumOf(draftLines(p, [bottle]))).toBe(estimate(p, mkData()).revenue);
    }
  });
});

describe('下書きに、内部の情報が混ざらない', () => {
  // 内部の数字・文字には、ほかと重ならない値を入れておく（スタッフのマスタ＝時給・交通費は、見積書を作る処理に、そもそも渡していない）
  const contents = [{ ...bottle, memo: '内部メモ乙', materials: [{ id: 'm1', name: '内部材料丙', unitCost: 89, qtyPerUnit: 3 }] }];
  const generic = mkProject({
    memo: '内部メモ丁', fixedRevenue: 150000, venueFeeFixed: 4321, venueFeePerDay: 2468, venueFeeRatePct: 13,
    otherCosts: [{ id: 'o1', name: '内部費用戊', amount: 6543 }],
    contents: [mkContent({ plannedCount: 120, sparePct: 17 })],
    assignments: [{ id: 'a1', staffId: 's1', date: '2026-12-05', startTime: '10:00', endTime: '18:00', breakMinutes: 45, rateOverride: 1357, transportOverride: 975, memo: '内部メモ己' }],
  });
  const jcos = mkProject({
    memo: '内部メモ丁', otherCosts: [{ id: 'o1', name: '内部費用戊', amount: 6543 }],
    jcos: withJcosDay(terms({ billLaborPerDay: 30000, billMaterialPerDay: 20000, partTimerPerDay: 7777, unitCost: 333, unitCosts: { ふらわー: 444 } }), '2026-12-05', { partTimers: 2 }),
  });
  const SECRETS = ['内部', '89', '4321', '2468', '6543', '1357', '975', '7777', '333', '444', '17'];

  it.each([['汎用', generic], ['JCOS', jcos]])('%s の案件から作った見積書の、どの項目にも、原価・時給・内部のメモが無い', (_name, p) => {
    const q = newQuote(p, { ...CTX, contents, venueName: '会場1' });
    // ID・日付・番号・時刻は、乱数や日付なので、除いて見る
    const { id: _id, no: _no, date: _date, updatedAt: _at, period: _period, ...rest } = q;
    const shown = JSON.stringify({ ...rest, lines: bare(q.lines) });
    for (const s of SECRETS) expect(shown.includes(s), `「${s}」が入っている: ${shown}`).toBe(false);
    expect(q.lines.length).toBeGreaterThan(0);
  });
  it('原価・支払い側の数字を変えても、下書きは変わらない', () => {
    const before = bare(draftLines(jcos, contents));
    const changed: Project = { ...jcos, memo: '別のメモ', otherCosts: [], jcos: { ...jcos.jcos!, partTimerPerDay: 1, unitCost: 2, unitCosts: {}, days: { '2026-12-05': { partTimers: 9 } } } };
    expect(bare(draftLines(changed, contents))).toEqual(before);
    const g2: Project = { ...generic, venueFeeFixed: 0, venueFeePerDay: 0, venueFeeRatePct: 0, otherCosts: [], assignments: [], contents: generic.contents.map((c) => ({ ...c, sparePct: 0 })) };
    const noMaterials = { ...bottle, materials: [] };
    expect(bare(draftLines(g2, [noMaterials]))).toEqual(bare(draftLines(generic, contents)));
  });
});

// ── 5. 作る・複製する・読み込み ──────────────────────────────────
describe('新しい見積書', () => {
  it('件名・実施期間・実施場所・明細を、案件から入れる。番号・見積日・消費税は、初めの値', () => {
    const issuer = { ...emptyIssuer(), name: 'サンプル工房', regNo: 'T0000000000000' };
    const projects = [{ quotes: [mkQuote({ no: '20261204-02', issuer, updatedAt: 10 })] }];
    const p = mkProject({ name: '  冬のワークショップ ', fixedRevenue: 80000, contents: [] });
    const q = newQuote(p, { today: '2026-12-04', now: 777, projects, contents: [bottle], venueName: ' 会場1 ' });
    expect(q).toMatchObject({
      no: '20261204-03', date: '2026-12-04', toName: '', toSuffix: '御中', title: '冬のワークショップ',
      period: '2026年12月5日（土）〜12月6日（日）', place: '会場1', validUntil: QUOTE_DEFAULTS.validUntil, payment: '',
      taxMode: 'exclusive', taxRatePct: 10, rounding: 'floor', note: '', issuer, updatedAt: 777,
    });
    expect(bare(q.lines)).toEqual([{ name: '運営費', qty: 1, unit: '式', unitPrice: 80000 }]);
    expect('issuedAt' in q).toBe(false);
    expect(q.id).not.toBe('');
  });
  it('空の行は、数量 1・単価 0', () => {
    expect(bare([newLine()])).toEqual([{ name: '', qty: 1, unit: '', unitPrice: 0 }]);
  });
});

describe('見積書の複製', () => {
  it('番号・見積日・ID を新しくし、出力の記録は引き継がない。元の見積書は、変わらない', () => {
    const src = mkQuote({ lines: [L(2, 500, 'A'), L(1, 300, 'B')], issuer: { ...emptyIssuer(), name: 'サンプル工房' }, issuedAt: 2000, updatedAt: 1500, note: '備考' });
    const snapshot = structuredClone(src);
    const copy = duplicateQuote(src, { today: '2026-12-10', now: 9000, projects: [{ quotes: [src] }] });
    expect(copy).toMatchObject({ no: '20261210-01', date: '2026-12-10', updatedAt: 9000, note: '備考', toName: src.toName, title: src.title });
    expect('issuedAt' in copy).toBe(false);
    expect(copy.id).not.toBe(src.id);
    expect(bare(copy.lines)).toEqual(bare(src.lines));
    expect(copy.lines.map((l) => l.id).some((id) => src.lines.some((l) => l.id === id))).toBe(false);
    copy.issuer.name = '書き換え';
    copy.lines[0].name = '書き換え';
    expect(src).toEqual(snapshot);
  });
  it('出力したあとで直したかどうか', () => {
    expect(editedAfterIssue(mkQuote())).toBe(false);
    expect(editedAfterIssue(mkQuote({ issuedAt: 1000, updatedAt: 1000 }))).toBe(false);
    expect(editedAfterIssue(mkQuote({ issuedAt: 1000, updatedAt: 1001 }))).toBe(true);
  });
});

describe('読み込みの整え（hydrateQuotes）', () => {
  it('正しい形の見積書は、そのまま読める（保存 → 読み込みで、変わらない）', () => {
    const q = mkQuote({ lines: [L(1.5, 1200, 'A', '日'), L(1, -500, '値引き')], issuedAt: 3000, note: '1 行目\n2 行目', issuer: { ...emptyIssuer(), name: 'サンプル工房', address: '架空県\n架空市' } });
    expect(hydrateQuotes(JSON.parse(JSON.stringify([q])))).toEqual([q]);
  });
  it('配列でなければ、項目ごと外す（undefined）', () => {
    for (const v of [null, 'x', 3, {}, true]) expect(hydrateQuotes(v)).toBeUndefined();
    expect(hydrateQuotes([])).toEqual([]);
  });
  it('形の違うもの・ID の無いもの・ID が重なるものは、外す', () => {
    const got = hydrateQuotes([null, 'x', 5, {}, { id: '' }, { id: 7 }, { id: 'a' }, { id: 'a', title: '2 つ目' }, { id: 'b' }]);
    expect(got?.map((q) => q.id)).toEqual(['a', 'b']);
  });
  it('欠けた項目・読めない値は、初めの値にする（画面が落ちない）', () => {
    const [q] = hydrateQuotes([{ id: 'a', lines: 'x', taxMode: 'weird', rounding: 9, taxRatePct: 'ten', issuer: null, updatedAt: 'x', issuedAt: 'y', title: 12, note: null }])!;
    expect(q).toEqual({
      id: 'a', no: '', date: '', toName: '', toSuffix: '', title: '', period: '', place: '', validUntil: '', payment: '', lines: [],
      taxMode: 'exclusive', taxRatePct: 10, rounding: 'floor', note: '', issuer: emptyIssuer(), updatedAt: 0,
    });
    expect(quoteTotals(q).total).toBe(0);
  });
  it('明細: 数値でない数量・単価は 0。ID の無い行・ID が重なる行には、ID を付け直す（行は落とさない）', () => {
    const [q] = hydrateQuotes([{ id: 'a', lines: [{ id: 'x', name: 'A', qty: '2', unitPrice: Number.NaN }, { name: 'B', qty: 1, unitPrice: 100 }, { id: 'x', name: 'C', qty: 3, unitPrice: 5 }, null, 4] }])!;
    expect(bare(q.lines)).toEqual([{ name: 'A', qty: 0, unit: '', unitPrice: 0 }, { name: 'B', qty: 1, unit: '', unitPrice: 100 }, { name: 'C', qty: 3, unit: '', unitPrice: 5 }]);
    expect(new Set(q.lines.map((l) => l.id)).size).toBe(3);
    expect(q.lines[0].id).toBe('x');
  });
  it('税率は 0〜100 に収める。消費税の扱い・端数は、決められた値だけ', () => {
    const got = hydrateQuotes([{ id: 'a', taxRatePct: 250, taxMode: 'inclusive', rounding: 'ceil' }, { id: 'b', taxRatePct: -3, taxMode: 'none', rounding: 'round' }])!;
    expect(got.map((q) => [q.taxRatePct, q.taxMode, q.rounding])).toEqual([[100, 'inclusive', 'ceil'], [0, 'none', 'round']]);
  });
  it('数・長さは、上限に収める', () => {
    const many = Array.from({ length: QUOTE_LIMITS.quotes + 5 }, (_, i) => ({ id: `q${i}` }));
    expect(hydrateQuotes(many)).toHaveLength(QUOTE_LIMITS.quotes);
    const long = 'あ'.repeat(3000);
    const [q] = hydrateQuotes([{
      id: 'a', no: long, toName: long, toSuffix: long, title: long, period: long, place: long, validUntil: long, payment: long, note: long,
      issuer: { name: long, postal: long, address: long, tel: long, email: long, regNo: long, person: long },
      lines: Array.from({ length: QUOTE_LIMITS.lines + 5 }, (_, i) => ({ id: `l${i}`, name: long, unit: long, qty: 1, unitPrice: 1 })),
    }])!;
    const M = QUOTE_LIMITS;
    expect([q.no, q.toName, q.title, q.period, q.place, q.validUntil, q.payment, q.note].map((t) => t.length)).toEqual([M.no, M.toName, M.info, M.info, M.info, M.info, M.info, M.note]);
    expect(Object.values(q.issuer).map((t) => t.length)).toEqual([M.issuer, M.issuer, M.address, M.issuer, M.issuer, M.issuer, M.issuer]);
    expect(q.lines).toHaveLength(M.lines);
    expect([q.lines[0].name.length, q.lines[0].unit.length, q.toSuffix.length]).toEqual([M.name, M.unit, 10]);
  });
  it('どの項目も上限いっぱい（全角）の見積書を、上限の件数だけ持っても、共有データの 1 件の上限（1MiB）の半分に収まる', () => {
    // 案件 1 件は、共有データでは 1 つのドキュメント。見積書だけで上限に届くと、レイアウトなどの、ほかの変更まで保存できなくなる
    const long = '漢'.repeat(5000);
    const raw = Array.from({ length: QUOTE_LIMITS.quotes + 3 }, (_, i) => ({
      id: `quote-${String(i).padStart(6, '0')}`, no: long, date: '2026-12-04', toName: long, toSuffix: '御中', title: long, period: long, place: long, validUntil: long, payment: long, note: long,
      taxMode: 'exclusive', taxRatePct: 10, rounding: 'floor', updatedAt: 1796300000000, issuedAt: 1796300000000,
      issuer: { name: long, postal: long, address: long, tel: long, email: long, regNo: long, person: long },
      lines: Array.from({ length: QUOTE_LIMITS.lines + 3 }, (_, k) => ({ id: `line-${String(k).padStart(6, '0')}`, name: long, unit: long, qty: 123456.789, unitPrice: 98765432.1 })),
    }));
    const kept = hydrateQuotes(raw)!;
    expect([kept.length, kept[0].lines.length]).toEqual([QUOTE_LIMITS.quotes, QUOTE_LIMITS.lines]);
    const bytes = new TextEncoder().encode(JSON.stringify(kept)).length;
    expect(bytes).toBeGreaterThan(100 * 1024);            // 確かめる対象が、空でないこと
    expect(bytes).toBeLessThan((1024 * 1024) / 2);
  });
});

// ── 6. 収支との分離・表記 ─────────────────────────────────────
describe('見積書は、収支の計算に使わない', () => {
  it('見積書を足しても、汎用の試算・JCOS の収支・一覧の金額は、変わらない', () => {
    const quotes = [mkQuote({ lines: [L(10, 99999)] })];
    const g = mkProject({ fixedRevenue: 150000 });
    const data = mkData();
    expect(estimate({ ...g, quotes }, data)).toEqual(estimate(g, data));
    expect(projectMoney({ ...g, quotes }, data)).toEqual(projectMoney(g, data));
    const j = mkProject({ jcos: terms() });
    expect(jcosEstimate({ ...j, quotes }, data)).toEqual(jcosEstimate(j, data));
    expect(projectMoney({ ...j, quotes }, data)).toEqual(projectMoney(j, data));
  });
  it('案件を複製しても、見積書は引き継がない（元の案件の書面なので）', () => {
    const copy = duplicateProject(mkProject({ quotes: [mkQuote()] }));
    expect('quotes' in copy).toBe(false);
  });
});

describe('表記', () => {
  it('金額・数量・税率・日付', () => {
    expect(money(1234567)).toBe('¥1,234,567');
    expect(money(-5000)).toBe('-¥5,000');
    expect(money(0)).toBe('¥0');
    expect(qtyText(1200)).toBe('1,200');
    expect(qtyText(1.5)).toBe('1.5');
    expect(rateText(10)).toBe('10%');
    expect(rateText(7.5)).toBe('7.5%');
    expect(dateJa('2026-12-04')).toBe('2026年12月4日');
    expect(dateJa('未定')).toBe('未定');
    expect(dateJa('')).toBe('');
  });
  it('実施期間（書面用）: 曜日つき。1 日だけ・年をまたぐ・読めない日付', () => {
    expect(periodJa('2026-11-13', '2026-11-17')).toBe('2026年11月13日（金）〜11月17日（火）');
    expect(periodJa('2026-11-13', '2026-11-13')).toBe('2026年11月13日（金）');
    expect(periodJa('2026-12-30', '2027-01-03')).toBe('2026年12月30日（水）〜2027年1月3日（日）');
    for (const [a, b] of [['', ''], ['2026-11-17', '2026-11-13'], ['2026-02-30', '2026-03-01'], ['2026/11/13', '2026/11/17']]) expect(periodJa(a, b), `${a}〜${b}`).toBe('');
  });
  it('出す前に見ておくこと（入れ忘れ）: 宛先・発行者・見積日・明細・品名', () => {
    const full = mkQuote({ issuer: { ...emptyIssuer(), name: 'サンプル工房' } });
    expect(quoteChecks(full)).toEqual([]);
    expect(quoteChecks(mkQuote({ toName: ' ', date: '', lines: [] }))).toHaveLength(4);
    expect(quoteChecks({ ...full, lines: [L(1, 500, ' ')] })).toEqual(['品名の入っていない明細があります。']);
    // 品名の無い、金額 0 の行（空けてあるだけの行）は、指摘しない
    expect(quoteChecks({ ...full, lines: [L(1, 0, '')] })).toEqual([]);
  });
  it('PDF のファイル名（使えない文字は「_」。空の部分は入れない）', () => {
    expect(quoteFileName({ toName: 'サンプル商事 株式会社', no: '20261204-01' })).toBe('御見積書_サンプル商事_株式会社_20261204-01.pdf');
    expect(quoteFileName({ toName: '', no: '' })).toBe('御見積書.pdf');
    expect(quoteFileName({ toName: 'A/B:C', no: '1?2' })).toBe('御見積書_A_B_C_1_2.pdf');
  });
});
