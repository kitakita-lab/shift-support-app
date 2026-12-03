// 見積書の書面の割り付け（quoteDoc.ts）のテスト。Version 7。
//   1. 文字の折り返し（幅に収まる・改行・行頭の句読点・英数字の並び・行数の上限）
//   2. 書面に出る内容（宛先・件名など・発行者・明細・合計・備考。空の項目は出さない）
//   3. 枠からはみ出さない（どの文字・線・塗りも、紙の中・余白の内側。上限いっぱいの長さを入れても）
//   4. ページ送り（明細・合計・備考が、次のページへ続く。明細は、欠けない・重ならない）
//   5. 読めない値を入れても、落ちない
// 金額・名前は、すべて架空の値。
import { describe, expect, it } from 'vitest';
import { Quote, QuoteLine } from '../types';
import { QUOTE_LIMITS, emptyIssuer, money, quoteTotals } from './quote';
import { DOC_BOX, DocPage, DocText, NOTE_MAX_LINES, PAGE_H, PAGE_W, buildQuoteDoc, docTexts, textWidth, wrapText } from './quoteDoc';
import { rng } from './testkit';

// ── テスト用の部品 ───────────────────────────────────────────
const L = (name: string, qty: number, unitPrice: number, unit = '式'): QuoteLine => ({ id: `l-${name}`, name, qty, unit, unitPrice });
function mkQuote(patch: Partial<Quote> = {}): Quote {
  return {
    id: 'q1', no: '20261204-01', date: '2026-12-04', toName: 'サンプル商事株式会社', toSuffix: '御中', title: '冬のワークショップ運営',
    period: '2026年12月5日（土）〜12月6日（日）', place: '架空モール 1 階 広場', validUntil: '発行日より1か月', payment: '月末締め翌月末払い',
    lines: [L('人件費', 2, 30000, '日'), L('材料費', 2, 12000, '日')],
    taxMode: 'exclusive', taxRatePct: 10, rounding: 'floor', note: '', updatedAt: 1000,
    issuer: { name: 'サンプル工房', postal: '000-0000', address: '架空県架空市 1-2-3\nサンプルビル 4F', tel: '000-0000-0000', email: 'info@example.com', regNo: 'T0000000000000', person: '見本 太郎' },
    ...patch,
  };
}
const all = (q: Quote): string[] => docTexts(buildQuoteDoc(q)).flat();
/** 文字の、左右の端（見積もった幅。詰めて収める文字は、その幅） */
function span(t: DocText): [number, number] {
  const w = t.fit ?? textWidth(t.text, t.size) + (t.spacing ?? 0) * t.text.length;
  if (t.anchor === 'end') return [t.x - w, t.x];
  if (t.anchor === 'middle') return [t.x - w / 2, t.x + w / 2];
  return [t.x, t.x + w];
}
/** どの文字・線・塗りも、紙の中にあり、内容は、余白の内側にある */
function expectInside(pages: DocPage[], label: string): void {
  pages.forEach((p, i) => {
    for (const t of p.texts) {
      const [x0, x1] = span(t);
      const where = `${label} ${i + 1} ページ目「${t.text}」`;
      expect(x0, where).toBeGreaterThanOrEqual(DOC_BOX.left - 1);
      expect(x1, where).toBeLessThanOrEqual(DOC_BOX.right + 1);
      expect(t.y - t.size, where).toBeGreaterThanOrEqual(0);
      // ページ番号（下の余白）のほかは、内容の下端より上
      if (!/^\d+ \/ \d+$/.test(t.text)) expect(t.y, where).toBeLessThanOrEqual(DOC_BOX.bottom);
      else expect(t.y, where).toBeLessThanOrEqual(PAGE_H - 40);
    }
    for (const l of p.lines) {
      expect(Math.min(l.x1, l.x2), `${label} 線`).toBeGreaterThanOrEqual(DOC_BOX.left);
      expect(Math.max(l.x1, l.x2), `${label} 線`).toBeLessThanOrEqual(DOC_BOX.right);
      expect(Math.min(l.y1, l.y2), `${label} 線`).toBeGreaterThanOrEqual(0);
      expect(Math.max(l.y1, l.y2), `${label} 線`).toBeLessThanOrEqual(DOC_BOX.bottom);
    }
    for (const r of p.rects) {
      expect(r.x, `${label} 塗り`).toBeGreaterThanOrEqual(DOC_BOX.left);
      expect(r.x + r.w, `${label} 塗り`).toBeLessThanOrEqual(DOC_BOX.right);
      expect(r.y + r.h, `${label} 塗り`).toBeLessThanOrEqual(DOC_BOX.bottom);
      expect(r.w > 0 && r.h > 0, `${label} 塗り`).toBe(true);
    }
  });
}

// ── 1. 折り返し ─────────────────────────────────────────────
describe('文字の折り返し', () => {
  it('幅に収まるように分ける（全角 10 文字ぶんの幅なら、10 文字ずつ）', () => {
    expect(wrapText('あ'.repeat(25), 300, 30)).toEqual(['あ'.repeat(10), 'あ'.repeat(10), 'あ'.repeat(5)]);
    expect(wrapText('短い文', 300, 30)).toEqual(['短い文']);
    expect(wrapText('', 300, 30)).toEqual(['']);
  });
  it('改行は、行の区切りにする（空の行も、残す）', () => {
    expect(wrapText('1 行目\n\n3 行目', 600, 30)).toEqual(['1 行目', '', '3 行目']);
  });
  it('行の頭に、句読点・閉じ括弧を置かない（前の 1 文字と一緒に、次の行へ送る）', () => {
    expect(wrapText('あいうえおかきくけこ。さしす', 300, 30)).toEqual(['あいうえおかきくけ', 'こ。さしす']);
    expect(wrapText('（あいうえおかきくけ）さ', 300, 30)).toEqual(['（あいうえおかきく', 'け）さ']);
    // ちょうど収まるときは、送らない
    expect(wrapText('（あいうえおかきく）さ', 300, 30)).toEqual(['（あいうえおかきく）', 'さ']);
  });
  it('英数字の並び（単語・金額）は、できるだけ途中で折り返さない。1 行より長い並びは、途中で折り返す', () => {
    expect(wrapText('あいうえおか 1,234,567円', 300, 30)).toEqual(['あいうえおか', '1,234,567円']);
    const long = wrapText('A'.repeat(40), 300, 30);
    expect(long.length).toBeGreaterThan(1);
    expect(long.join('')).toBe('A'.repeat(40));
  });
  it('行数の上限を超える分は、出さない（最後の行を「…」で終える。その行も、幅に収まる）', () => {
    const lines = wrapText('あ'.repeat(100), 300, 30, 3);
    expect(lines).toHaveLength(3);
    expect(lines[2].endsWith('…')).toBe(true);
    expect(textWidth(lines[2], 30)).toBeLessThanOrEqual(300);
    expect(wrapText('あ'.repeat(30), 300, 30, 3)).toEqual(['あ'.repeat(10), 'あ'.repeat(10), 'あ'.repeat(10)]);   // ちょうど収まるときは、そのまま
  });
  it('どんな文字の並びでも、どの行も幅に収まり、文字は欠けない（乱数で 300 件）', () => {
    const rand = rng(31);
    const pool = Array.from('あいう漢字カナｶﾅ、。）」ABCxyz019 ,.-¥%@（「\n');
    for (let i = 0; i < 300; i++) {
      const text = Array.from({ length: Math.floor(rand() * 120) }, () => pool[Math.floor(rand() * pool.length)]).join('');
      const size = 24 + Math.floor(rand() * 30);
      const width = 300 + Math.floor(rand() * 600);
      const lines = wrapText(text, width, size);
      // 句読点を行の頭に置かないために送った 1 文字のぶんだけ、幅を超えることは無い（送るのは、前の行から次の行へ）
      for (const l of lines) expect(textWidth(l, size), `「${l}」（幅 ${width}・大きさ ${size}）`).toBeLessThanOrEqual(width + 0.001);
      // 空白（行の頭・終わりで落とす）を除いて、文字は、順番どおり・すべて残る
      expect(lines.join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''));
    }
  });
});

// ── 2. 書面に出る内容 ────────────────────────────────────────
describe('書面に出る内容', () => {
  it('表題・番号と日付・宛先（敬称）・件名など・発行者・明細・合計が出る。1 ページに収まり、ページ番号は出さない', () => {
    const doc = buildQuoteDoc(mkQuote());
    const texts = docTexts(doc)[0];
    expect(doc.pages).toHaveLength(1);
    for (const want of [
      '御見積書', '見積番号：20261204-01', '見積日：2026年12月4日', 'サンプル商事株式会社　御中', '下記のとおり、御見積り申し上げます。',
      '件名', '冬のワークショップ運営', '実施期間', '2026年12月5日（土）〜12月6日（日）', '実施場所', '架空モール 1 階 広場', '有効期限', '発行日より1か月', 'お支払条件', '月末締め翌月末払い',
      '御見積金額', '（税込）', 'サンプル工房', '〒000-0000', '架空県架空市 1-2-3', 'サンプルビル 4F', 'TEL：000-0000-0000', 'info@example.com', '登録番号：T0000000000000', '担当：見本 太郎',
      'No.', '品名', '数量', '単位', '単価', '金額', '人件費', '材料費', '日', '30,000', '60,000', '12,000', '24,000',
      '小計', '消費税（10%）', '合計', '¥84,000', '¥8,400', '¥92,400',
    ]) expect(texts, want).toContain(want);
    expect(texts.some((t) => /^\d+ \/ \d+$/.test(t))).toBe(false);
    expect(texts).not.toContain('備考');
    // 御見積金額（大きい文字）は、合計と同じ
    expect(doc.pages[0].texts.filter((t) => t.text === '¥92,400').map((t) => t.size).sort()).toEqual([30, 66]);
  });
  it('空の項目は、見出しごと出さない', () => {
    const texts = all(mkQuote({ no: '', date: '', toName: '', toSuffix: '', title: '', period: '', place: '', validUntil: '', payment: '', issuer: emptyIssuer(), note: ' \n ' }));
    for (const no of ['件名', '実施期間', '実施場所', '有効期限', 'お支払条件', '備考']) expect(texts, no).not.toContain(no);
    expect(texts.some((t) => /見積番号|見積日|TEL|登録番号|担当|〒|御中/.test(t))).toBe(false);
    expect(texts).toContain('御見積書');
    expect(texts).toContain('御見積金額');
  });
  it('宛先だけ（敬称なし）でも出る。宛先が空なら、敬称だけは出さない。郵便番号に「〒」が付いていれば、重ねて付けない', () => {
    expect(all(mkQuote({ toSuffix: '' }))).toContain('サンプル商事株式会社');
    for (const toSuffix of ['御中', '様'] as const) expect(all(mkQuote({ toName: ' ', toSuffix })).some((t) => t.includes(toSuffix))).toBe(false);
    expect(all(mkQuote({ toName: '見本 花子', toSuffix: '様' }))).toContain('見本 花子　様');
    expect(all(mkQuote({ issuer: { ...emptyIssuer(), postal: '〒000-0000' } }))).toContain('〒000-0000');
  });
  it('消費税の扱いごとの、合計の欄', () => {
    const lines = [L('運営費', 1, 110000)];
    const inc = all(mkQuote({ lines, taxMode: 'inclusive' }));
    for (const want of ['合計（税込）', 'うち消費税（10%）', '¥110,000', '¥10,000', '（税込）']) expect(inc, want).toContain(want);
    expect(inc).not.toContain('小計');
    const none = all(mkQuote({ lines, taxMode: 'none' }));
    expect(none).toContain('合計');
    expect(none.some((t) => /消費税|税込|小計/.test(t))).toBe(false);
    const ex8 = all(mkQuote({ lines, taxRatePct: 8 }));
    for (const want of ['消費税（8%）', '¥8,800', '¥118,800']) expect(ex8, want).toContain(want);
  });
  it('書面の合計は、計算（quoteTotals）と同じ（乱数で 100 件）', () => {
    const rand = rng(5);
    for (let i = 0; i < 100; i++) {
      const q = mkQuote({
        lines: Array.from({ length: 1 + Math.floor(rand() * 6) }, (_, k) => L(`品${k}`, 1 + Math.floor(rand() * 9), Math.floor(rand() * 90000) - 5000)),
        taxMode: (['exclusive', 'inclusive', 'none'] as const)[i % 3], rounding: (['floor', 'round', 'ceil'] as const)[Math.floor(rand() * 3)], taxRatePct: [10, 8][i % 2],
      });
      const t = quoteTotals(q);
      const page = buildQuoteDoc(q).pages[0];
      expect(page.texts.filter((x) => x.size === 66).map((x) => x.text)).toEqual([money(t.total)]);
      if (t.mode !== 'none') expect(page.texts.map((x) => x.text)).toContain(money(t.tax));
    }
  });
  it('明細: 番号・数量・単位・単価・金額。値引き（マイナス）・小数の数量。表の中には、円の記号を付けない', () => {
    const texts = all(mkQuote({ lines: [L('講師料', 1.5, 20000, '時間'), L('値引き', 1, -3000)] }));
    for (const want of ['1.5', '時間', '20,000', '30,000', '-3,000', '¥27,000', '¥2,700', '¥29,700']) expect(texts, want).toContain(want);
    expect(texts).not.toContain('¥30,000');
  });
  it('数量も単価も 0 の行は、品名だけを出す（見出し・注記）。番号は、金額のある行だけに振る', () => {
    const doc = buildQuoteDoc(mkQuote({ lines: [L('【1 日目】', 0, 0, '式'), L('人件費', 1, 30000, '日'), L('無料のサービス', 1, 0), L('【2 日目】', 0, 0), L('材料費', 1, 12000, '日')] }));
    const texts = docTexts(doc)[0];
    for (const want of ['【1 日目】', '【2 日目】', '無料のサービス']) expect(texts, want).toContain(want);
    // 番号（小さい文字・表の左端）は 1〜3。見出しの行には、単位も数字も出ない
    expect(doc.pages[0].texts.filter((t) => t.size === 26 && t.anchor === 'middle').map((t) => t.text)).toEqual(['1', '2', '3']);
    expect(texts.filter((t) => t === '式')).toHaveLength(1);
    expect(texts.filter((t) => t === '0')).toHaveLength(2);   // 無料のサービスの、単価と金額
  });
  it('明細が無くても、表の見出しと、空の 1 行・合計（0 円）を出す', () => {
    const texts = all(mkQuote({ lines: [] }));
    expect(texts).toContain('品名');
    expect(texts.filter((t) => t === '¥0')).toHaveLength(4);   // 御見積金額・小計・消費税・合計
  });
  it('備考: 改行・折り返しのとおりに出る', () => {
    const texts = all(mkQuote({ note: '上記には、設営・撤去の費用を含みます。\n\n会期が変わるときは、あらためて御見積りいたします。' }));
    expect(texts).toContain('備考');
    expect(texts).toContain('上記には、設営・撤去の費用を含みます。');
    expect(texts).toContain('会期が変わるときは、あらためて御見積りいたします。');
  });
  it('桁の多い金額・長い宛先は、枠の幅に詰めて収める（はみ出さない）', () => {
    const doc = buildQuoteDoc(mkQuote({ lines: [L('大きな金額', 99999, 9999999)] }));
    const big = doc.pages[0].texts.filter((t) => t.text.includes('999,989,900,001') || t.text.includes('1,099,988,890,001'));
    expect(big.length).toBeGreaterThan(0);
    for (const t of big) expect(t.fit, t.text).toBeGreaterThan(0);
    expectInside(doc.pages, '桁の多い金額');
  });
});

// ── 3. 枠からはみ出さない ─────────────────────────────────────
describe('枠からはみ出さない', () => {
  it('ふつうの見積書', () => {
    expectInside(buildQuoteDoc(mkQuote({ note: '備考の文。' })).pages, 'ふつう');
  });
  it('どの項目も、上限いっぱいの長さ（全角）: 1 ページ目に、宛先・件名など・発行者・合計が収まり、明細は次のページへ続く', () => {
    const M = QUOTE_LIMITS;
    const f = (n: number, ch = '漢') => ch.repeat(n);
    const q = mkQuote({
      no: f(M.no, '9'), toName: f(M.toName), toSuffix: '御中', title: f(M.info), period: f(M.info), place: f(M.info), validUntil: f(M.info), payment: f(M.info),
      note: f(M.note),
      issuer: { name: f(M.issuer), postal: f(M.issuer, '0'), address: f(M.address), tel: f(M.issuer, '0'), email: f(M.issuer, 'a'), regNo: f(M.issuer, 'T'), person: f(M.issuer) },
      lines: Array.from({ length: M.lines }, (_, i) => ({ id: `l${i}`, name: f(M.name), qty: 123456.789, unit: f(M.unit), unitPrice: 98765432 })),
    });
    const doc = buildQuoteDoc(q);
    expectInside(doc.pages, '上限いっぱい');
    expect(doc.pages.length).toBeGreaterThanOrEqual(3);
    // 1 ページ目に、御見積金額がある（頭の部分が、1 ページに収まっている）
    expect(doc.pages[0].texts.some((t) => t.text === '御見積金額')).toBe(true);
    expect(doc.pages.slice(1).some((p) => p.texts.some((t) => t.text === '御見積金額'))).toBe(false);
  });
  it('乱数で作った見積書 120 件（長さ・行数・消費税の扱いを、ばらばらに）', () => {
    const rand = rng(77);
    const pool = Array.from('あいう漢字カナ、。（）ABCxyz0123456789 ,.-');
    const str = (max: number) => Array.from({ length: Math.floor(rand() * (max + 1)) }, () => pool[Math.floor(rand() * pool.length)]).join('');
    for (let i = 0; i < 120; i++) {
      const M = QUOTE_LIMITS;
      const q = mkQuote({
        no: str(M.no), toName: str(M.toName), toSuffix: ['御中', '様', ''][i % 3], title: str(M.info), period: str(M.info), place: str(M.info), validUntil: str(M.info), payment: str(M.info),
        note: rand() < 0.5 ? '' : Array.from({ length: Math.floor(rand() * 30) }, () => str(90)).join('\n'),
        issuer: { name: str(M.issuer), postal: str(12), address: `${str(60)}\n${str(60)}`, tel: str(20), email: str(M.issuer), regNo: str(20), person: str(30) },
        lines: Array.from({ length: Math.floor(rand() * 70) }, (_, k) => ({ id: `l${k}`, name: str(M.name), qty: Math.floor(rand() * 2000) / 10, unit: str(M.unit), unitPrice: Math.floor(rand() * 3000000) - 100000 })),
        taxMode: (['exclusive', 'inclusive', 'none'] as const)[Math.floor(rand() * 3)],
      });
      expectInside(buildQuoteDoc(q).pages, `乱数 ${i}`);
    }
  });
});

// ── 4. ページ送り ────────────────────────────────────────────
describe('ページ送り', () => {
  const names = (n: number) => Array.from({ length: n }, (_, i) => `明細の品名 その${String(i + 1).padStart(3, '0')}`);
  it('明細が多いとき: 次のページへ続く。表の見出しは、ページごと。明細は、欠けず・重ならず、順番どおり', () => {
    const q = mkQuote({ lines: names(100).map((n, i) => L(n, 1, 1000 + i)) });
    const doc = buildQuoteDoc(q);
    const pages = docTexts(doc);
    expect(doc.pages.length).toBeGreaterThanOrEqual(3);
    expect(pages.flat().filter((t) => t.startsWith('明細の品名'))).toEqual(names(100));
    for (const p of pages) if (p.some((t) => t.startsWith('明細の品名'))) expect(p).toContain('品名');
    // 合計は、1 回だけ
    expect(pages.flat().filter((t) => t === '小計')).toHaveLength(1);
    // 同じページの明細は、上から順に、行の高さ以上ずつ離れている
    for (const p of doc.pages) {
      const ys = p.texts.filter((t) => t.text.startsWith('明細の品名')).map((t) => t.y);
      for (let i = 1; i < ys.length; i++) expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(58);
    }
    expectInside(doc.pages, '明細 100 行');
  });
  it('2 ページ以上のとき: すべてのページに、ページ番号。2 ページ目からは、「続き」と見積番号', () => {
    const doc = buildQuoteDoc(mkQuote({ lines: names(60).map((n) => L(n, 1, 1000)) }));
    const pages = docTexts(doc);
    const n = pages.length;
    expect(n).toBeGreaterThan(1);
    pages.forEach((p, i) => {
      expect(p).toContain(`${i + 1} / ${n}`);
      expect(p.includes('御見積書（続き）')).toBe(i > 0);
      expect(p.filter((t) => t === '見積番号：20261204-01')).toHaveLength(1);
    });
    expect(pages[0]).toContain('御見積書');
    expect(pages.slice(1).flat()).not.toContain('御見積書');
  });
  it('合計が、表の下に入らないとき: 合計だけが、次のページへ（分かれない）', () => {
    // 1 ページ目の表の下に、合計（3 行）が入らなくなる行数を探す
    let found = 0;
    for (let n = 20; n < 60 && !found; n++) {
      const doc = buildQuoteDoc(mkQuote({ lines: names(n).map((x) => L(x, 1, 1000)) }));
      const lastRowPage = doc.pages.findIndex((p) => p.texts.some((t) => t.text === names(n)[n - 1]));
      const totalsPage = doc.pages.findIndex((p) => p.texts.some((t) => t.text === '小計'));
      if (totalsPage > lastRowPage) {
        found = n;
        const texts = docTexts(doc)[totalsPage];
        for (const want of ['小計', '消費税（10%）', '合計']) expect(texts).toContain(want);
        expectInside(doc.pages, `合計が次のページ（${n} 行）`);
      }
    }
    expect(found).toBeGreaterThan(0);
  });
  it('備考が長いとき: ページをまたいで続く（行は、欠けない）。上限を超える分は、出さない', () => {
    const lines = Array.from({ length: 50 }, (_, i) => `備考の ${i + 1} 行目`);
    const doc = buildQuoteDoc(mkQuote({ lines: names(30).map((x) => L(x, 1, 1000)), note: lines.join('\n') }));
    expect(docTexts(doc).flat().filter((t) => t.startsWith('備考の '))).toEqual(lines);
    expect(doc.pages.length).toBeGreaterThan(1);
    expectInside(doc.pages, '長い備考');

    const many = Array.from({ length: NOTE_MAX_LINES + 20 }, (_, i) => `備考の ${i + 1} 行目`);
    const got = docTexts(buildQuoteDoc(mkQuote({ note: many.join('\n') }))).flat().filter((t) => t.startsWith('備考の '));
    expect(got).toHaveLength(NOTE_MAX_LINES);
    expect(got[got.length - 1].endsWith('…')).toBe(true);
  });
});

// ── 5. 読めない値 ────────────────────────────────────────────
describe('読めない値を入れても、落ちない', () => {
  it('制御文字・改行は、書面に出さない（空白にする）。数でない数量・単価は 0 として扱う', () => {
    const q = mkQuote({
      toName: 'サンプル\u0000商事\n株式会社', title: '件名\tの\u0007途中',
      lines: [{ id: 'a', name: '品名\r\nの途中', qty: Number.NaN, unit: '式', unitPrice: Number.POSITIVE_INFINITY }, L('運営費', 1, 50000)],
      note: '1 行目\r\n2 行目\u0001',
    });
    const doc = buildQuoteDoc(q);
    const texts = docTexts(doc).flat();
    // eslint-disable-next-line no-control-regex
    for (const t of texts) expect(/[\u0000-\u001f\u007f]/.test(t), JSON.stringify(t)).toBe(false);
    expect(texts).toContain('サンプル 商事 株式会社　御中');
    expect(texts).toContain('件名 の 途中');
    expect(texts).toContain('品名 の途中');
    expect(texts).toContain('2 行目');
    expect(texts).toContain('¥55,000');
    expectInside(doc.pages, '制御文字');
  });
  it('項目が欠けていても（古いデータ・壊れたデータ）、1 ページ以上を返す', () => {
    const broken = { id: 'x', lines: undefined, issuer: undefined, taxMode: 'exclusive', taxRatePct: 10, rounding: 'floor' } as unknown as Quote;
    expect(() => quoteTotals({ ...broken, lines: [] })).not.toThrow();
    const doc = buildQuoteDoc({ ...broken, lines: [] });
    expect(doc.pages.length).toBeGreaterThanOrEqual(1);
    expect(PAGE_W / PAGE_H).toBeCloseTo(210 / 297, 5);
  });
});
