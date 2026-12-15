// 見積書（quote.ts）のテスト。Version 7。
//   1. 金額・消費税（手計算の値と比べる。税率ごとに、税抜の合計に掛けて、1 円未満を四捨五入）
//   2. 独立した計算経路との突き合わせ（整数だけで計算する。実装の、小数を使う計算とは別）
//   3. 見積番号（7 桁）・発行者と取引先の引き継ぎ・日付
//   4. 案件（会場・会期）からの明細（請求の条件だけを読む。内部の情報が混ざらない）
//   5. 作る・案件の明細を足す・複製する・読み込みの整え
//   6. 見積書の置き場所（案件・見積書の入れ物）
//   7. 収支との分離（見積書を足しても、試算・収支は変わらない）・表記
// 金額・名前は、すべて架空の値。
import { describe, expect, it } from 'vitest';
import { JcosTerms, Project, Quote, QuoteLine } from '../types';
import { estimate } from './calc';
import { defaultJcos, jcosEstimate, markNotHeld, projectMoney, withJcosDay } from './jcos';
import {
  QUOTE_BOX_ID, QUOTE_BOX_NAME, QUOTE_DEFAULTS, QUOTE_LIMITS, QuoteContext, addSection, allQuotes, dateSlash, duplicateQuote, editedAfterIssue, emptyIssuer,
  endOfNextMonth, hydrateQuotes, isQuoteBox, isQuoteBoxId, issuerContactFilled, latestIssuer, lineAmount, money, newHeading, newLine, newQuote, newQuoteBoxId, nextQuoteNo,
  pastClients, priceText, projectSection, qtyText, quoteCap, quoteChecks, quoteFileName, quoteTotals, quotesOfProject, roundTax, sectionTitle, sourceLineCount, taxPctOf,
  withoutQuoteBox,
} from './quote';
import { duplicateProject, quoteBoxProject } from './seed';
import { mkData, mkProject, rng } from './testkit';

// ── テスト用の部品 ───────────────────────────────────────────
const L = (qty: number, unitPrice: number, name = '品', unit = '式', taxPct = 10): QuoteLine =>
  ({ id: `l-${qty}-${unitPrice}-${name}-${taxPct}`, name, qty, unit, unitPrice, taxPct });
const H = (name: string): QuoteLine => ({ id: `h-${name}`, kind: 'heading', name, qty: 0, unit: '', unitPrice: 0, taxPct: 10 });
const ISSUER = { ...emptyIssuer(), postal: '000-0000', address: '架空県架空市見本町 1-2-3', tel: '000-0000-0000', email: 'info@example.com' };
function mkQuote(patch: Partial<Quote> = {}): Quote {
  return {
    id: 'q1', no: '0000012', date: '2026-12-04', toName: 'サンプル商事株式会社', toSuffix: '御中',
    delivery: '2026-12-20', payment: '月末締め翌月末払い', validUntil: '2027-01-31',
    lines: [L(1, 10000)], note: '', issuer: { ...ISSUER }, updatedAt: 1000, ...patch,
  };
}
const ctx = (quotes: Quote[] = [], today = '2026-12-04', now = 5000): QuoteContext => ({ today, now, quotes });
const terms = (patch: Partial<JcosTerms> = {}): JcosTerms => ({ ...defaultJcos(), ...patch });
/** 明細から、行の ID を除く（比べるとき用） */
const bare = (ls: QuoteLine[]) => ls.map(({ id: _id, ...r }) => r);
/** 明細を、[内容, 数量, 単位, 単価] の並びにする（見出しは、[内容] だけ） */
const rows = (ls: QuoteLine[]) => ls.map((l) => (l.kind === 'heading' ? [l.name] : [l.name, l.qty, l.unit, l.unitPrice]));

// ── 1. 金額・消費税 ──────────────────────────────────────────
describe('明細の金額（税抜）', () => {
  it('数量 × 単価。円未満は四捨五入（ちょうど 0.5 は切り上げ）', () => {
    expect(lineAmount(L(3, 30000))).toBe(90000);
    expect(lineAmount(L(1.5, 12345))).toBe(18518);   // 18517.5
    expect(lineAmount(L(0.3, 1000))).toBe(300);      // 0.3 × 1000 は、2 進小数では 300 にならないことがある
    expect(lineAmount(L(1, -5000))).toBe(-5000);     // 値引き
    expect(lineAmount(L(1.5, -12345))).toBe(-18518); // マイナスは、絶対値で丸めて、符号を戻す
  });
  it('見出しの行は、数が入っていても 0', () => {
    expect(lineAmount({ ...L(3, 30000), kind: 'heading' })).toBe(0);
  });
  it('読めない値は 0 として扱う（画面を止めない）', () => {
    expect(lineAmount({ qty: Number.NaN, unitPrice: 100 })).toBe(0);
    expect(lineAmount({ qty: 2, unitPrice: Number.POSITIVE_INFINITY })).toBe(0);
  });
  it('行の税率は、8 のときだけ軽減税率。ほかは 10', () => {
    expect([8, 10, 0, 5, Number.NaN, -8].map((taxPct) => taxPctOf({ taxPct }))).toEqual([8, 10, 10, 10, 10, 10]);
  });
});

describe('消費税と合計（手計算）', () => {
  it('税率ごとに、税抜の合計に掛けて、1 円未満を四捨五入する。合計 ＝ 小計 ＋ 消費税', () => {
    // 10% 対象: 90,000 ＋ 12,345 − 5,000 ＝ 97,345 → 9,734.5 → 9,735
    //  8% 対象: 7 × 149 ＝ 1,043 → 83.44 → 83
    const q = mkQuote({ lines: [
      H('（2026/12/05-2026/12/06）：架空モール'),
      L(3, 30000, '人件費', '名'), L(1, 12345, '材料費'), L(1, -5000, '値引き'), L(7, 149, '飲料', '本', 8),
    ] });
    expect(quoteTotals(q)).toEqual({
      subtotal: 98388,
      buckets: [{ pct: 10, base: 97345, tax: 9735 }, { pct: 8, base: 1043, tax: 83 }],
      tax: 9818,
      total: 108206,
    });
  });
  it('書式の見本と同じ形（見出し・材料費 2 行・日ごとの人件費）: 小計 295,000／消費税 29,500／合計 324,500', () => {
    // 70,000 ＋ 15,000 ＋ 30,000 ×（1 ＋ 2 ＋ 2 ＋ 1 ＋ 1）＝ 295,000
    const heads = [1, 2, 2, 1, 1];
    const q = mkQuote({ lines: [
      H('（2026/12/05-2026/12/09）：架空モール'), L(1, 70000, '材料費（予算分）'), L(1, 15000, '材料費（予備費）'),
      ...heads.map((n, i) => L(n, 30000, `人件費（2026/12/0${5 + i}）`, '名')),
    ] });
    expect(quoteTotals(q)).toMatchObject({ subtotal: 295000, tax: 29500, total: 324500 });
  });
  it('四捨五入の境目（10%: 税抜の 1 の位が 5 のとき、ちょうど 0.5）', () => {
    const tax = (base: number, pct = 10) => quoteTotals({ lines: [L(1, base, '品', '式', pct)] }).tax;
    expect([4, 5, 14, 15, 1005].map((b) => tax(b))).toEqual([0, 1, 1, 2, 101]);
    // 8%: 6 → 0.48、7 → 0.56、31 → 2.48、32 → 2.56
    expect([6, 7, 31, 32].map((b) => tax(b, 8))).toEqual([0, 1, 2, 3]);
    expect(roundTax(9734.5)).toBe(9735);
    expect(roundTax(83.44)).toBe(83);
  });
  it('端数は、行ごとではなく、税率ごとの合計に 1 回（5 円 × 3 行 → 15 円 × 10% ＝ 1.5 → 2 円）', () => {
    expect(quoteTotals({ lines: [L(1, 5, 'A'), L(1, 5, 'B'), L(1, 5, 'C')] })).toMatchObject({ subtotal: 15, tax: 2, total: 17 });
  });
  it('端数は、税率ごと（全体に 1 回ではない）: 10% の 0.5 円と、8% の 0.56 円は、それぞれ 1 円', () => {
    const t = quoteTotals({ lines: [L(1, 5, 'A'), L(1, 7, 'B', '式', 8)] });
    expect(t.buckets.map((b) => b.tax)).toEqual([1, 1]);
    expect(t).toMatchObject({ subtotal: 12, tax: 2, total: 14 });
  });
  it('税抜の合計がマイナスのとき（値引きの方が大きい）は、絶対値で丸めて、符号を戻す', () => {
    // −12,345 × 10% ＝ −1,234.5 → −1,235
    expect(quoteTotals({ lines: [L(1, -12345)] })).toMatchObject({ subtotal: -12345, tax: -1235, total: -13580 });
  });
  it('明細が無い・見出しだけなら、すべて 0（税率ごとの欄は、10%・8% の順に、いつも入る）', () => {
    const zero = { subtotal: 0, buckets: [{ pct: 10, base: 0, tax: 0 }, { pct: 8, base: 0, tax: 0 }], tax: 0, total: 0 };
    expect(quoteTotals({ lines: [] })).toEqual(zero);
    expect(quoteTotals({ lines: [H('見出し')] })).toEqual(zero);
  });
});

// ── 2. 独立した計算経路 ──────────────────────────────────────
describe('消費税: 整数だけの計算と、一致する', () => {
  /** n ÷ d を、四捨五入（ちょうど半分は、0 から遠い方へ）。整数だけで計算する */
  const divRound = (n: number, d: number): number => (n < 0 ? -Math.floor((-n * 2 + d) / (2 * d)) : Math.floor((n * 2 + d) / (2 * d)));
  it('乱数で作った見積書 400 件（数量は 0.1 きざみ・単価はマイナスを含む・税率は 10% と 8%）', () => {
    const r = rng(20261204);
    for (let i = 0; i < 400; i += 1) {
      const lines: QuoteLine[] = [];
      const base = { 10: 0, 8: 0 };
      const n = 1 + Math.floor(r() * 12);
      for (let k = 0; k < n; k += 1) {
        const tenths = 1 + Math.floor(r() * 300);                    // 数量 × 10（0.1〜30.0）
        const price = Math.floor(r() * 60000) - (r() < 0.15 ? 60000 : 0);
        const pct = r() < 0.3 ? 8 : 10;
        lines.push({ id: `l${k}`, name: '品', qty: tenths / 10, unit: '式', unitPrice: price, taxPct: pct });
        base[pct] += divRound(tenths * price, 10);
      }
      const tax10 = divRound(base[10] * 10, 100);
      const tax8 = divRound(base[8] * 8, 100);
      expect(quoteTotals({ lines }), `${i} 件目`).toEqual({
        subtotal: base[10] + base[8],
        buckets: [{ pct: 10, base: base[10], tax: tax10 }, { pct: 8, base: base[8], tax: tax8 }],
        tax: tax10 + tax8,
        total: base[10] + base[8] + tax10 + tax8,
      });
    }
  });
});

// ── 3. 見積番号・発行者と取引先・日付 ─────────────────────────
describe('見積番号（7 桁の通し番号）', () => {
  const no = (...nos: string[]) => nextQuoteNo(nos.map((n) => ({ no: n })));
  it('初めは 0000001。これまでの、数字だけの番号の、最大 ＋ 1', () => {
    expect(no()).toBe('0000001');
    expect(no('0000041')).toBe('0000042');
    expect(no('0000041', '0000058', '0000047')).toBe('0000059');
    expect(no('12')).toBe('0000013');
    expect(no(' 0000020 ')).toBe('0000021');
  });
  it('数字だけでない番号・空の番号・長すぎる数字は、数えない', () => {
    expect(no('A-7', '20261204-01', '', '第 9 号')).toBe('0000001');
    expect(no('0000008', 'Q-0000099')).toBe('0000009');
    expect(no('1234567890123')).toBe('0000001');
  });
  it('7 桁を超えても、続く', () => {
    expect(no('9999999')).toBe('10000000');
  });
});

describe('発行者の情報の引き継ぎ', () => {
  it('初めの値は、名前（きたきた）だけ。住所・連絡先は、空', () => {
    expect(emptyIssuer()).toEqual({ name: 'きたきた', postal: '', address: '', tel: '', email: '' });
    expect(latestIssuer([])).toEqual(emptyIssuer());
    expect(issuerContactFilled(emptyIssuer())).toBe(false);
    expect(issuerContactFilled({ ...emptyIssuer(), tel: '000-0000-0000' })).toBe(true);
  });
  it('発行者の情報が入っている見積書のうち、最後に直したものを使う', () => {
    const old = mkQuote({ id: 'a', updatedAt: 100, issuer: { ...ISSUER, name: 'テスト工房', tel: '000-1111-2222' } });
    const recent = mkQuote({ id: 'b', updatedAt: 300, issuer: { ...ISSUER, name: 'きたきた', tel: '000-3333-4444' } });
    const blank = mkQuote({ id: 'c', updatedAt: 900, issuer: { name: ' ', postal: '', address: '', tel: '', email: '' } });
    expect(latestIssuer([old, recent, blank]).tel).toBe('000-3333-4444');
    expect(latestIssuer([recent, old]).tel).toBe('000-3333-4444');
  });
  it('住所・連絡先の入っている見積書を、先に使う（住所を入れる前に作った、名前だけの見積書を、あとから直しても、登録した住所・連絡先は、引き継がれる）', () => {
    const NAME_ONLY = { name: 'きたきた', postal: '', address: '', tel: '', email: '' };
    const withContact = mkQuote({ id: 'a', updatedAt: 300, issuer: { ...ISSUER, tel: '000-3333-4444' } });
    const nameOnlyLater = mkQuote({ id: 'b', updatedAt: 900, issuer: NAME_ONLY });
    expect(latestIssuer([nameOnlyLater, withContact])).toEqual(withContact.issuer);
    // 住所・連絡先の入っている見積書が、1 つも無ければ、名前の入っている見積書のうち、最後に直したもの
    const renamed = mkQuote({ id: 'c', updatedAt: 500, issuer: { ...NAME_ONLY, name: 'テスト工房' } });
    expect(latestIssuer([renamed, nameOnlyLater]).name).toBe('きたきた');
    expect(latestIssuer([renamed, mkQuote({ id: 'd', updatedAt: 100, issuer: NAME_ONLY })]).name).toBe('テスト工房');
  });
  it('返したものを書き換えても、元の見積書は変わらない', () => {
    const q = mkQuote();
    latestIssuer([q]).name = '書き換え';
    expect(q.issuer.name).toBe('きたきた');
  });
});

describe('これまでの取引先', () => {
  it('名前ごとに 1 つ。最後に直したものが先。名前の無いものは、入れない', () => {
    const quotes = [
      mkQuote({ id: 'a', toName: '架空商事株式会社', toSuffix: '御中', updatedAt: 100 }),
      mkQuote({ id: 'b', toName: 'サンプル 太郎', toSuffix: '様', updatedAt: 300 }),
      mkQuote({ id: 'c', toName: ' 架空商事株式会社 ', toSuffix: '', updatedAt: 200 }),
      mkQuote({ id: 'd', toName: '  ', updatedAt: 900 }),
    ];
    expect(pastClients(quotes)).toEqual([{ toName: 'サンプル 太郎', toSuffix: '様' }, { toName: '架空商事株式会社', toSuffix: '' }]);
    expect(pastClients(quotes, 1)).toEqual([{ toName: 'サンプル 太郎', toSuffix: '様' }]);
    expect(pastClients([])).toEqual([]);
  });
});

describe('日付', () => {
  it('書面の日付は、YYYY/MM/DD。日付として読めなければ、入っていた文字のまま', () => {
    expect(dateSlash('2026-03-05')).toBe('2026/03/05');
    expect(dateSlash('未定')).toBe('未定');
    expect(dateSlash('2026-02-30')).toBe('2026-02-30');
    expect(dateSlash('')).toBe('');
  });
  it('有効期限の初めの値は、見積日の、翌月の末日', () => {
    expect(endOfNextMonth('2026-03-05')).toBe('2026-04-30');
    expect(endOfNextMonth('2026-12-04')).toBe('2027-01-31');   // 年をまたぐ
    expect(endOfNextMonth('2026-01-31')).toBe('2026-02-28');
    expect(endOfNextMonth('2028-01-15')).toBe('2028-02-29');   // うるう年
    expect(endOfNextMonth('2026-08-31')).toBe('2026-09-30');
    expect(endOfNextMonth('')).toBe('');
    expect(endOfNextMonth('2026/03/05')).toBe('');
  });
});

// ── 4. 案件（会場・会期）からの明細 ───────────────────────────
describe('見出しの行（会期：会場名）', () => {
  const p = (startDate: string, endDate: string, name = 'テスト案件') => ({ name, startDate, endDate });
  it('会期と会場名。1 日だけなら、日付は 1 つ', () => {
    expect(sectionTitle(p('2026-03-06', '2026-03-10'), '架空モール')).toBe('（2026/03/06-2026/03/10）：架空モール');
    expect(sectionTitle(p('2026-03-06', '2026-03-06'), '架空モール')).toBe('（2026/03/06）：架空モール');
    expect(sectionTitle(p('2026-12-30', '2027-01-03'), '架空モール')).toBe('（2026/12/30-2027/01/03）：架空モール');
  });
  it('会場名が無ければ、案件名。会期が無ければ、場所だけ。どちらも無ければ、その旨', () => {
    expect(sectionTitle(p('2026-03-06', '2026-03-07'), ' ')).toBe('（2026/03/06-2026/03/07）：テスト案件');
    expect(sectionTitle(p('', ''), '架空モール')).toBe('架空モール');
    expect(sectionTitle(p('2026-03-10', '2026-03-06'), '架空モール')).toBe('架空モール');
    expect(sectionTitle(p('2026-03-06', '2026-03-07', ''), '')).toBe('（2026/03/06-2026/03/07）');
    expect(sectionTitle(p('', '', ''), '')).toBe('（会場・会期が、入っていません）');
  });
});

describe('案件の明細: JCOS の収支を使っている案件', () => {
  const base = { startDate: '2026-12-05', endDate: '2026-12-09' };
  it('見出し／材料費（予算分）／材料費（予備費）／人件費（請求する日ごと）／そのほかの追加の請求、の並び', () => {
    let t = terms({
      billLaborPerDay: 60000, billMaterialPerDay: 12000,
      extraBillings: [{ id: 'x1', name: '材料予備費', amount: 17000 }, { id: 'x2', name: '交通費', amount: 8000 }, { id: 'x3', name: ' ', amount: 3000 }, { id: 'x4', name: '0 円の行', amount: 0 }],
    });
    t = withJcosDay(t, '2026-12-07', { billed: false });   // 請求しない日
    t = markNotHeld(t, ['2026-12-09']);                    // 開催していない日
    const got = projectSection(mkProject({ ...base, jcos: t }), '架空モール');
    expect(rows(got)).toEqual([
      ['（2026/12/05-2026/12/09）：架空モール'],
      ['材料費（予算分）', 1, '式', 36000],      // 12,000 × 請求する 3 日
      ['材料費（予備費）', 1, '式', 17000],      // 名前に「予備」が入っている追加の請求
      ['人件費（2026/12/05）', 2, '名', 30000],  // 60,000 ÷ 30,000 ＝ 2 名
      ['人件費（2026/12/06）', 2, '名', 30000],
      ['人件費（2026/12/08）', 2, '名', 30000],
      ['交通費', 1, '式', 8000],
      ['追加の請求', 1, '式', 3000],              // 名前の無い追加の請求
    ]);
    expect(got.every((l) => l.taxPct === 10)).toBe(true);
    expect(got.map((l) => l.kind)).toEqual(['heading', ...Array(7).fill(undefined)]);
    expect(new Set(got.map((l) => l.id)).size).toBe(got.length);
  });
  it('標準の条件（人件費 30,000 円・材料費 10,000 円／日）: 1 名 × 30,000 円が、日ごとに並ぶ。予備費は 0 円', () => {
    const got = projectSection(mkProject({ ...base, endDate: '2026-12-06', jcos: terms() }), '架空モール');
    expect(rows(got)).toEqual([
      ['（2026/12/05-2026/12/06）：架空モール'],
      ['材料費（予算分）', 1, '式', 20000],
      ['材料費（予備費）', 1, '式', 0],
      ['人件費（2026/12/05）', 1, '名', 30000],
      ['人件費（2026/12/06）', 1, '名', 30000],
    ]);
  });
  it('人件費の日額 ÷ 30,000 円が、きりのよい人数なら「その人数 × 30,000 円」。ほかは「1 名 × その日額」（どちらも、行の金額は、案件の人件費の日額と同じ）', () => {
    const heads = (billLaborPerDay: number) => projectSection(mkProject({ ...base, endDate: '2026-12-05', jcos: terms({ billLaborPerDay }) }), '会場')[3];
    expect([30000, 90000, 45000, 0, 20000].map((v) => [heads(v).qty, heads(v).unitPrice])).toEqual([[1, 30000], [3, 30000], [1, 45000], [1, 0], [1, 20000]]);
    for (const v of [30000, 90000, 45000, 0, 20000, 61000]) expect(lineAmount(heads(v)), String(v)).toBe(v);
  });
  it('作った直後の小計は、案件の請求の条件（人件費 ＋ 材料費 ＋ 追加の請求）の合計と同じ（人件費の日額が、30,000 円の倍数でなくても）', () => {
    for (const [labor, material] of [[45000, 12500], [30000, 10000], [0, 8000], [100000, 0]]) {
      const t = terms({ billLaborPerDay: labor, billMaterialPerDay: material, extraBillings: [{ id: 'x1', name: '材料予備費', amount: 17000 }, { id: 'x2', name: '交通費', amount: 8000 }] });
      const lines = projectSection(mkProject({ ...base, jcos: t }), '会場');      // 5 日
      expect(quoteTotals({ lines }).subtotal, `${labor}/${material}`).toBe((labor + material) * 5 + 17000 + 8000);
    }
  });
  it('予備費がいくつかあれば、合計する。会期が無ければ、人件費の行は作らない', () => {
    const t = terms({ extraBillings: [{ id: 'a', name: '予備費（材料）', amount: 10000 }, { id: 'b', name: '予備', amount: 2500 }] });
    expect(rows(projectSection(mkProject({ startDate: '', endDate: '', jcos: t }), '架空モール'))).toEqual([
      ['架空モール'], ['材料費（予算分）', 1, '式', 0], ['材料費（予備費）', 1, '式', 12500],
    ]);
  });
});

describe('案件の明細: JCOS の収支を使っていない案件', () => {
  it('会期のすべての日に、1 名 × 30,000 円。材料費は 0 円から', () => {
    for (const jcos of [undefined, { ...terms({ billLaborPerDay: 90000, billMaterialPerDay: 50000 }), enabled: false }]) {
      const got = projectSection(mkProject({ startDate: '2026-12-05', endDate: '2026-12-07', ...(jcos ? { jcos } : {}) }), '架空モール');
      expect(rows(got)).toEqual([
        ['（2026/12/05-2026/12/07）：架空モール'],
        ['材料費（予算分）', 1, '式', 0],
        ['材料費（予備費）', 1, '式', 0],
        ['人件費（2026/12/05）', 1, '名', 30000],
        ['人件費（2026/12/06）', 1, '名', 30000],
        ['人件費（2026/12/07）', 1, '名', 30000],
      ]);
    }
  });
});

describe('案件の明細に、内部の情報が混ざらない', () => {
  const p0 = mkProject({ startDate: '2026-12-05', endDate: '2026-12-07', jcos: terms({ billLaborPerDay: 60000, extraBillings: [{ id: 'x', name: '予備費', amount: 5000 }] }) });
  it('請求する人数は、実際に配置したアルバイトの人数とは、別（配置の人数を変えても、明細は変わらない）', () => {
    const jcos = withJcosDay(withJcosDay(p0.jcos!, '2026-12-05', { partTimers: 5 }), '2026-12-06', { partTimers: 1 });
    expect(bare(projectSection({ ...p0, jcos }, '会場'))).toEqual(bare(projectSection(p0, '会場')));
  });
  it('原価・支払い側の数字（アルバイト代・材料原価・会場費・その他費用・スタッフ配置・メモ）を変えても、明細は変わらない', () => {
    const changed: Project = {
      ...p0,
      jcos: { ...p0.jcos!, partTimerPerDay: 99999, unitCost: 777, unitCosts: { 'フラワーボトル': 555 } },
      venueFeeFixed: 123456, venueFeePerDay: 2345, venueFeeRatePct: 12, otherCosts: [{ id: 'o', name: '内部の費用', amount: 34567 }],
      fixedRevenue: 45678, assignments: [], memo: '内部のメモ', contents: [],
    };
    expect(bare(projectSection(changed, '会場'))).toEqual(bare(projectSection(p0, '会場')));
    // 行の ID は、無作為に振られる（たまたま、下の数字と同じ並びを含むことがある）ので、ID を除いた内容だけを見る
    const text = JSON.stringify(bare(projectSection(changed, '会場')));
    for (const hidden of ['99999', '777', '555', '123456', '2345', '34567', '45678', '内部']) expect(text, hidden).not.toContain(hidden);
  });
});

// ── 5. 作る・足す・複製する・読み込み ─────────────────────────
describe('新しい見積書', () => {
  const pA = mkProject({ id: 'pA', startDate: '2026-12-12', endDate: '2026-12-13', jcos: terms() });
  const pB = mkProject({ id: 'pB', startDate: '2026-12-05', endDate: '2026-12-05' });
  it('案件を使わずに作る: 明細は空。番号・見積日・支払条件・有効期限・発行者は、初めの値', () => {
    const q = newQuote(ctx());
    expect(q).toEqual({
      id: q.id, no: '0000001', date: '2026-12-04', toName: '', toSuffix: '御中', delivery: '', payment: '月末締め翌月末払い', validUntil: '2027-01-31',
      lines: [], note: '', issuer: emptyIssuer(), updatedAt: 5000,
    });
    expect('projectIds' in q).toBe(false);
    expect(q.id).not.toBe('');
  });
  it('案件から作る: 会場・会期ごとの明細。納期は、会期の初日。元にした案件を覚える', () => {
    const q = newQuote(ctx(), [{ project: pA, venueName: '架空モール' }]);
    expect(rows(q.lines)).toEqual([
      ['（2026/12/12-2026/12/13）：架空モール'], ['材料費（予算分）', 1, '式', 20000], ['材料費（予備費）', 1, '式', 0],
      ['人件費（2026/12/12）', 1, '名', 30000], ['人件費（2026/12/13）', 1, '名', 30000],
    ]);
    expect([q.delivery, q.projectIds]).toEqual(['2026-12-12', ['pA']]);
  });
  it('いくつかの会場・会期を、1 枚にまとめる（選んだ順に並ぶ。納期は、いちばん早い初日）', () => {
    const q = newQuote(ctx(), [{ project: pA, venueName: '架空モール' }, { project: pB, venueName: 'サンプル広場' }, { project: pA, venueName: '架空モール' }]);
    expect(q.lines.filter((l) => l.kind === 'heading').map((l) => l.name)).toEqual([
      '（2026/12/12-2026/12/13）：架空モール', '（2026/12/05）：サンプル広場', '（2026/12/12-2026/12/13）：架空モール',
    ]);
    expect([q.delivery, q.projectIds]).toEqual(['2026-12-05', ['pA', 'pB']]);
    // 5 行 ＋ 4 行 ＋ 5 行
    expect(q.lines).toHaveLength(14);
    expect(quoteTotals(q)).toMatchObject({ subtotal: 190000, tax: 19000, total: 209000 });
  });
  it('番号は、これまでの続き。取引先・発行者は、最後に直した見積書から引き継ぐ', () => {
    const prev = [
      mkQuote({ id: 'a', no: '0000041', toName: '架空商事株式会社', toSuffix: '御中', updatedAt: 100, issuer: { ...ISSUER, tel: '000-1111-2222' } }),
      mkQuote({ id: 'b', no: '0000002', toName: 'サンプル 太郎', toSuffix: '様', updatedAt: 300, issuer: { ...ISSUER, tel: '000-3333-4444' } }),
    ];
    const q = newQuote(ctx(prev));
    expect([q.no, q.toName, q.toSuffix, q.issuer.tel]).toEqual(['0000042', 'サンプル 太郎', '様', '000-3333-4444']);
    q.issuer.tel = '書き換え';
    expect(prev[1].issuer.tel).toBe('000-3333-4444');
  });
  it('明細は、上限（50 行）まで。入りきらなかった行の数は、作る前の行の数（sourceLineCount）から分かる（画面で知らせる）', () => {
    const long = mkProject({ id: 'pL', startDate: '2026-12-01', endDate: '2026-12-30' });   // 見出し 1 ＋ 材料費 2 ＋ 30 日 ＝ 33 行
    const src = [{ project: long, venueName: '会場 1' }, { project: long, venueName: '会場 2' }];
    const q = newQuote(ctx(), src);
    expect(q.lines).toHaveLength(QUOTE_LIMITS.lines);
    expect(sourceLineCount(src)).toBe(66);
    expect([sourceLineCount([]), sourceLineCount([src[0]])]).toEqual([0, 33]);
    expect(sourceLineCount([src[0]])).toBe(newQuote(ctx(), [src[0]]).lines.length);
  });
  it('空の行は、数量 1・単価 0・税率 10%。空の見出しは、見出しの行', () => {
    expect(bare([newLine()])).toEqual([{ name: '', qty: 1, unit: '', unitPrice: 0, taxPct: 10 }]);
    expect(bare([newHeading()])).toEqual([{ kind: 'heading', name: '', qty: 0, unit: '', unitPrice: 0, taxPct: 10 }]);
    expect(newLine().id).not.toBe(newLine().id);
  });
});

describe('見積書に、案件（会場・会期）の明細を足す', () => {
  const pB = mkProject({ id: 'pB', startDate: '2026-12-05', endDate: '2026-12-06' });
  it('いまの明細の後ろに、足す。元にした案件を覚える（同じ案件は、1 回だけ）。元の見積書は、変わらない', () => {
    const q = mkQuote({ lines: [L(1, 10000, '運営費')], projectIds: ['pA'] });
    const r = addSection(q, { project: pB, venueName: 'サンプル広場' });
    expect([r.added, r.dropped]).toEqual([5, 0]);
    expect(rows(r.quote.lines)).toEqual([
      ['運営費', 1, '式', 10000],
      ['（2026/12/05-2026/12/06）：サンプル広場'], ['材料費（予算分）', 1, '式', 0], ['材料費（予備費）', 1, '式', 0],
      ['人件費（2026/12/05）', 1, '名', 30000], ['人件費（2026/12/06）', 1, '名', 30000],
    ]);
    expect(r.quote.projectIds).toEqual(['pA', 'pB']);
    expect(addSection(r.quote, { project: pB, venueName: 'サンプル広場' }).quote.projectIds).toEqual(['pA', 'pB']);
    expect([q.lines.length, q.projectIds]).toEqual([1, ['pA']]);
  });
  it('上限（50 行）を超える分は、足さない（足せなかった行の数を返す）', () => {
    const many = mkQuote({ lines: Array.from({ length: QUOTE_LIMITS.lines - 2 }, (_, i) => L(1, 100 + i, `品 ${i}`)) });
    const r = addSection(many, { project: pB, venueName: 'サンプル広場' });
    expect([r.added, r.dropped, r.quote.lines.length]).toEqual([2, 3, QUOTE_LIMITS.lines]);
    const full = addSection(r.quote, { project: pB, venueName: 'サンプル広場' });
    expect([full.added, full.dropped, full.quote.lines.length]).toEqual([0, 5, QUOTE_LIMITS.lines]);
  });
});

describe('見積書の複製', () => {
  it('番号・見積日・有効期限・ID を新しくし、出力の記録は引き継がない。元の見積書は、変わらない', () => {
    const src = mkQuote({ no: '0000041', date: '2026-03-05', validUntil: '2026-04-30', issuedAt: 2000, note: '備考', projectIds: ['pA'], lines: [H('見出し'), L(2, 30000, '人件費', '名'), L(3, 100, '飲料', '本', 8)] });
    const before = JSON.stringify(src);
    const copy = duplicateQuote(src, ctx([src, mkQuote({ id: 'x', no: '0000049' })], '2027-01-10', 7000));
    expect(copy).toMatchObject({ no: '0000050', date: '2027-01-10', validUntil: '2027-02-28', updatedAt: 7000, toName: src.toName, delivery: src.delivery, payment: src.payment, note: '備考', projectIds: ['pA'] });
    expect('issuedAt' in copy).toBe(false);
    expect(copy.id).not.toBe(src.id);
    expect(bare(copy.lines)).toEqual(bare(src.lines));
    expect(copy.lines.some((l, i) => l.id === src.lines[i].id)).toBe(false);
    copy.issuer.name = '書き換え';
    copy.projectIds!.push('pZ');
    expect(JSON.stringify(src)).toBe(before);
  });
  it('出力したあとで直したかどうか', () => {
    expect(editedAfterIssue({ updatedAt: 1000 })).toBe(false);
    expect(editedAfterIssue({ updatedAt: 1000, issuedAt: 1000 })).toBe(false);
    expect(editedAfterIssue({ updatedAt: 1001, issuedAt: 1000 })).toBe(true);
  });
});

describe('読み込みの整え（hydrateQuotes）', () => {
  it('正しい形の見積書は、そのまま読める（保存 → 読み込みで、変わらない）', () => {
    const q = mkQuote({ lines: [H('（2026/12/05）：架空モール'), L(1.5, 1200, 'A', '日'), L(1, -500, '値引き'), L(2, 149, '飲料', '本', 8)], issuedAt: 3000, note: '1 行目\n2 行目', projectIds: ['pA', 'pB'] });
    expect(hydrateQuotes(JSON.parse(JSON.stringify([q])))).toEqual([q]);
  });
  it('配列でなければ、項目ごと外す（undefined）', () => {
    for (const v of [null, 'x', 3, {}, true]) expect(hydrateQuotes(v)).toBeUndefined();
    expect(hydrateQuotes([])).toEqual([]);
  });
  it('形の違うもの・ID の無いもの・ID が重なるものは、外す', () => {
    const got = hydrateQuotes([null, 'x', 5, {}, { id: '' }, { id: 7 }, { id: 'a' }, { id: 'a', toName: '2 つ目' }, { id: 'b' }]);
    expect(got?.map((q) => q.id)).toEqual(['a', 'b']);
  });
  it('欠けた項目・読めない値は、空にする（画面が落ちない）。以前の形の項目は、落とす', () => {
    const [q] = hydrateQuotes([{ id: 'a', lines: 'x', issuer: null, updatedAt: 'x', issuedAt: 'y', toName: 12, note: null, projectIds: 'pA', title: '以前の件名', taxMode: 'inclusive', rounding: 'ceil' }])!;
    expect(q).toEqual({
      id: 'a', no: '', date: '', toName: '', toSuffix: '', delivery: '', payment: '', validUntil: '', lines: [], note: '',
      issuer: { name: '', postal: '', address: '', tel: '', email: '' }, updatedAt: 0,
    });
    expect(quoteTotals(q).total).toBe(0);
  });
  it('明細: 数字だけの文字は、数として読む。読めない数は 0。ID の無い行・ID が重なる行には、ID を付け直す（行は落とさない）', () => {
    const [q] = hydrateQuotes([{ id: 'a', lines: [
      { id: 'x', name: 'A', qty: '2', unitPrice: Number.NaN }, { name: 'B', qty: 1, unitPrice: '100' }, { id: 'x', name: 'C', qty: 3, unitPrice: 5 }, null, 4,
      { id: 'y', name: 'D', qty: ' ', unitPrice: 'abc' },
    ] }])!;
    expect(bare(q.lines)).toEqual([
      { name: 'A', qty: 2, unit: '', unitPrice: 0, taxPct: 10 }, { name: 'B', qty: 1, unit: '', unitPrice: 100, taxPct: 10 },
      { name: 'C', qty: 3, unit: '', unitPrice: 5, taxPct: 10 }, { name: 'D', qty: 0, unit: '', unitPrice: 0, taxPct: 10 },
    ]);
    expect(new Set(q.lines.map((l) => l.id)).size).toBe(4);
    expect(q.lines[0].id).toBe('x');
  });
  it('税率は、8 か 10 だけ（ほかの値・以前の形で税率の無い行は、10）。見出しの印は、見出しだけ', () => {
    const [q] = hydrateQuotes([{ id: 'a', lines: [
      { id: '1', taxPct: 8 }, { id: '2', taxPct: '8' }, { id: '3', taxPct: 5 }, { id: '4' }, { id: '5', taxPct: 0 },
      { id: '6', kind: 'heading', name: '見出し' }, { id: '7', kind: 'other', name: 'ふつうの行' },
    ] }])!;
    expect(q.lines.map((l) => l.taxPct)).toEqual([8, 8, 10, 10, 10, 10, 10]);
    expect(q.lines.map((l) => l.kind)).toEqual([undefined, undefined, undefined, undefined, undefined, 'heading', undefined]);
  });
  it('元にした案件: 文字だけを残す（重なり・空は外す）。1 つも無ければ、項目ごと外す', () => {
    const got = hydrateQuotes([{ id: 'a', projectIds: ['pA', 'pA', '', 5, null, 'pB'] }, { id: 'b', projectIds: [null, ''] }, { id: 'c', projectIds: [] }])!;
    expect(got[0].projectIds).toEqual(['pA', 'pB']);
    expect('projectIds' in got[1] || 'projectIds' in got[2]).toBe(false);
  });
  it('数・長さは、上限に収める（持てる見積書の数は、置き場所ごと）', () => {
    const many = Array.from({ length: QUOTE_LIMITS.boxQuotes + 5 }, (_, i) => ({ id: `q${i}` }));
    expect(hydrateQuotes(many)).toHaveLength(QUOTE_LIMITS.quotes);
    expect(hydrateQuotes(many, quoteCap(newQuoteBoxId()))).toHaveLength(QUOTE_LIMITS.boxQuotes);
    const long = 'あ'.repeat(3000);
    const [q] = hydrateQuotes([{
      id: 'a', no: long, date: long, toName: long, toSuffix: long, delivery: long, payment: long, validUntil: long, note: long,
      issuer: { name: long, postal: long, address: long, tel: long, email: long },
      lines: Array.from({ length: QUOTE_LIMITS.lines + 5 }, (_, i) => ({ id: `l${i}`, name: long, unit: long, qty: 1, unitPrice: 1 })),
      projectIds: Array.from({ length: QUOTE_LIMITS.sources + 5 }, (_, i) => `p${i}`),
    }])!;
    const M = QUOTE_LIMITS;
    expect([q.no, q.date, q.toName, q.toSuffix, q.delivery, q.payment, q.validUntil, q.note].map((t) => t.length)).toEqual([M.no, 10, M.toName, 10, 10, M.info, 10, M.note]);
    expect(Object.values(q.issuer).map((t) => t.length)).toEqual([M.issuer, M.issuer, M.address, M.issuer, M.issuer]);
    expect(q.lines).toHaveLength(M.lines);
    expect([q.lines[0].name.length, q.lines[0].unit.length, q.projectIds?.length]).toEqual([M.name, M.unit, M.sources]);
  });
  it('絵文字などの途中で切れたときは、半分だけ残った 1 文字を落とす', () => {
    const [q] = hydrateQuotes([{ id: 'a', toSuffix: `${'あ'.repeat(9)}😀`, lines: [{ id: 'l', unit: `${'あ'.repeat(QUOTE_LIMITS.unit - 1)}😀` }] }])!;
    expect([q.toSuffix, q.lines[0].unit]).toEqual(['あ'.repeat(9), 'あ'.repeat(QUOTE_LIMITS.unit - 1)]);
  });
  it('どの項目も上限いっぱい（全角）でも、共有データの 1 件の上限（1MiB）に収まる（案件 ＝ 半分まで。見積書の入れ物 ＝ 9 割まで）', () => {
    // 案件 1 件は、共有データでは 1 つのドキュメント。見積書だけで上限に届くと、レイアウトなどの、ほかの変更まで保存できなくなる
    const long = '漢'.repeat(5000);
    const raw = Array.from({ length: QUOTE_LIMITS.boxQuotes + 3 }, (_, i) => ({
      id: `quote-${String(i).padStart(6, '0')}`, no: long, date: '2026-12-04', toName: long, toSuffix: '御中', delivery: '2026-12-20', payment: long, validUntil: '2027-01-31', note: long,
      updatedAt: 1796300000000, issuedAt: 1796300000000,
      issuer: { name: long, postal: long, address: long, tel: long, email: long },
      lines: Array.from({ length: QUOTE_LIMITS.lines + 3 }, (_, k) => ({ id: `line-${String(k).padStart(6, '0')}`, name: long, unit: long, qty: 123456.789, unitPrice: 98765432.1, taxPct: 8 })),
      projectIds: Array.from({ length: QUOTE_LIMITS.sources }, (_, k) => `project-${String(k).padStart(8, '0')}`),
    }));
    const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;
    const inProject = hydrateQuotes(raw)!;
    expect([inProject.length, inProject[0].lines.length]).toEqual([QUOTE_LIMITS.quotes, QUOTE_LIMITS.lines]);
    expect(bytes(inProject)).toBeGreaterThan(100 * 1024);            // 確かめる対象が、空でないこと
    expect(bytes(inProject)).toBeLessThan((1024 * 1024) / 2);
    const inBox = hydrateQuotes(raw, quoteCap(newQuoteBoxId()))!;
    expect(inBox).toHaveLength(QUOTE_LIMITS.boxQuotes);
    expect(bytes({ ...quoteBoxProject(), quotes: inBox })).toBeLessThan(1024 * 1024 * 0.9);
  });
});

// ── 6. 見積書の置き場所 ──────────────────────────────────────
describe('見積書の入れ物（案件を使わずに作った見積書）', () => {
  it('ID が、決まった頭で始まる、特別な案件。持てる見積書の数は、ふつうの案件より多い', () => {
    const box = quoteBoxProject();
    expect(box.name).toBe(QUOTE_BOX_NAME);
    expect(box.id.startsWith(`${QUOTE_BOX_ID}-`)).toBe(true);
    expect([isQuoteBox(box), isQuoteBox(mkProject())]).toEqual([true, false]);
    expect([quoteCap(box.id), quoteCap('p1')]).toEqual([QUOTE_LIMITS.boxQuotes, QUOTE_LIMITS.quotes]);
    expect(QUOTE_LIMITS.boxQuotes).toBeGreaterThan(QUOTE_LIMITS.quotes);
  });
  it('入れ物の ID は、作るたびに別（同じ ID で作ると、共有データで、ほかの端末の入れ物を、丸ごと置き換えてしまう）', () => {
    const ids = Array.from({ length: 50 }, () => quoteBoxProject().id);
    expect(new Set(ids).size).toBe(50);
    expect(ids.every(isQuoteBoxId)).toBe(true);
    expect(newQuoteBoxId()).not.toBe(newQuoteBoxId());
    // 頭だけの ID も、入れ物。頭が同じでも、区切りの無い別の ID・ふつうの案件の ID は、入れ物ではない
    expect([QUOTE_BOX_ID, `${QUOTE_BOX_ID}-abc`, `${QUOTE_BOX_ID}x`, `x-${QUOTE_BOX_ID}-abc`, 'p1', ''].map(isQuoteBoxId)).toEqual([true, true, false, false, false, false]);
  });
  it('入れ物が、いくつあっても、案件の画面に渡すデータからは、すべて外し、見積書の一覧には、すべての中身を並べる', () => {
    const p1 = mkProject({ id: 'p1' });
    const boxA = { ...quoteBoxProject(), quotes: [mkQuote({ id: 'a', updatedAt: 100 })] };
    const boxB = { ...quoteBoxProject(), quotes: [mkQuote({ id: 'b', updatedAt: 200 })] };
    const data = mkData({ projects: [boxA, p1, boxB] });
    expect(withoutQuoteBox(data).projects).toEqual([p1]);
    expect(allQuotes(data.projects).map((r) => [r.quote.id, r.holderId])).toEqual([['b', boxB.id], ['a', boxA.id]]);
  });
  it('案件の画面に渡すデータからは、外す（ほかの案件・マスタは、そのまま）。入れ物が無ければ、同じものを返す', () => {
    const p1 = mkProject({ id: 'p1' });
    const p2 = mkProject({ id: 'p2' });
    const withBox = mkData({ projects: [p1, { ...quoteBoxProject(), quotes: [mkQuote()] }, p2] });
    const shown = withoutQuoteBox(withBox);
    expect(shown.projects).toEqual([p1, p2]);
    expect([shown.staff, shown.venues, shown.contents]).toEqual([withBox.staff, withBox.venues, withBox.contents]);
    expect(withBox.projects).toHaveLength(3);
    const noBox = mkData({ projects: [p1, p2] });
    expect(withoutQuoteBox(noBox)).toBe(noBox);
  });
});

describe('見積書の一覧', () => {
  const qA = mkQuote({ id: 'a', no: '0000001', date: '2026-10-20', updatedAt: 100 });
  const qB = mkQuote({ id: 'b', no: '0000003', date: '2026-12-01', updatedAt: 200, projectIds: ['p1', 'p2'] });
  const qC = mkQuote({ id: 'c', no: '0000002', date: '2026-12-01', updatedAt: 300 });
  const qD = mkQuote({ id: 'd', no: '0000002', date: '2026-12-01', updatedAt: 400 });
  const projects = [
    { id: 'p1', quotes: [qA, qB] },
    { id: 'p2' },
    { id: QUOTE_BOX_ID, quotes: [qC, qD] },
  ];
  it('すべての置き場所の見積書を、新しい順に（見積日 → 見積番号 → 最後に直した日時）', () => {
    expect(allQuotes(projects).map((r) => [r.quote.id, r.holderId])).toEqual([['b', 'p1'], ['d', QUOTE_BOX_ID], ['c', QUOTE_BOX_ID], ['a', 'p1']]);
    expect(allQuotes([])).toEqual([]);
  });
  it('案件の見積書 ＝ その案件に置いてあるもの ＋ その案件を元にしたもの（ほかの案件に置いてあっても）', () => {
    const refs = allQuotes(projects);
    expect(quotesOfProject(refs, 'p1').map((r) => r.quote.id)).toEqual(['b', 'a']);
    expect(quotesOfProject(refs, 'p2').map((r) => r.quote.id)).toEqual(['b']);
    expect(quotesOfProject(refs, 'p3')).toEqual([]);
  });
});

// ── 7. 収支との分離・表記 ─────────────────────────────────────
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
  it('金額・数量', () => {
    expect(money(1234567)).toBe('¥1,234,567');
    expect(money(-5000)).toBe('¥-5,000');
    expect(money(0)).toBe('¥0');
    expect(money(Number.NaN)).toBe('¥0');
    expect(qtyText(1200)).toBe('1,200');
    expect(qtyText(1.5)).toBe('1.5');
  });
  it('単価: 円未満のある単価は、入れたとおり（丸めない）。ほかは、金額と同じ表記', () => {
    expect([priceText(30000), priceText(-5000), priceText(0), priceText(Number.NaN)]).toEqual(['¥30,000', '¥-5,000', '¥0', '¥0']);
    expect([priceText(12.5), priceText(1234.75), priceText(-0.5)]).toEqual(['¥12.5', '¥1,234.75', '¥-0.5']);
  });
  it('初めの値（オーナーの指示）: 発行者・外税 10%・人件費 30,000 円・支払条件・7 桁の番号', () => {
    expect(QUOTE_DEFAULTS).toMatchObject({ issuerName: 'きたきた', taxPct: 10, laborUnitPrice: 30000, payment: '月末締め翌月末払い', noDigits: 7, toSuffix: '御中' });
  });
  it('出す前に見ておくこと（入れ忘れ）', () => {
    const full = mkQuote();
    expect(quoteChecks(full)).toEqual([]);
    expect(quoteChecks(mkQuote({ toName: ' ', date: '', no: '', lines: [] }))).toEqual([
      '取引先（宛先）が、入っていません。', '見積日が、入っていません。', '見積番号が、入っていません。', '明細が、ありません。',
    ]);
    // 見出しだけでは、明細が無い
    expect(quoteChecks({ ...full, lines: [H('見出し')] })).toEqual(['明細が、ありません。']);
    expect(quoteChecks({ ...full, lines: [L(1, 500, ' ')] })).toEqual(['内容の入っていない行があります。']);
    expect(quoteChecks({ ...full, lines: [H(' '), L(1, 500)] })).toEqual(['内容の入っていない行があります。']);
    // 単価が 0 円の行（案件から作ったときの「材料費（予備費）」など）は、消し忘れに気づけるようにする
    const zero = quoteChecks({ ...full, lines: [L(1, 500), L(1, 0, '材料費（予備費）')] });
    expect(zero).toHaveLength(1);
    expect(zero[0]).toContain('単価が 0 円の明細があります');
  });
  it('出す前に見ておくこと: 発行者（名前が無い／住所・連絡先が、どれも無い）', () => {
    expect(quoteChecks(mkQuote({ issuer: { ...ISSUER, name: '' } }))).toEqual(['発行者の名前が、入っていません。']);
    const noContact = quoteChecks(mkQuote({ issuer: emptyIssuer() }));
    expect(noContact).toHaveLength(1);
    expect(noContact[0]).toContain('発行者の住所・連絡先が、入っていません');
    expect(quoteChecks(mkQuote({ issuer: { ...emptyIssuer(), email: 'info@example.com' } }))).toEqual([]);
  });
  it('PDF のファイル名（使えない文字は「_」。空の部分は入れない）', () => {
    expect(quoteFileName({ toName: 'サンプル商事 株式会社', no: '0000012' })).toBe('見積書_サンプル商事_株式会社_0000012.pdf');
    expect(quoteFileName({ toName: '', no: '' })).toBe('見積書.pdf');
    expect(quoteFileName({ toName: 'A/B:C', no: '1?2' })).toBe('見積書_A_B_C_1_2.pdf');
  });
});
