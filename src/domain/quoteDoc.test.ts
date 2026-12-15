// 見積書の書面の割り付け（quoteDoc.ts）のテスト。Version 7。
//   1. 文字の折り返し（幅に収まる・改行・行頭の句読点・英数字の並び・行数の上限）
//   2. 書面に出る内容（添付の書式と同じ項目・並び。空の項目は出さない。見出しの行・軽減税率・マイナス）
//   3. 枠からはみ出さない（どの文字・線・塗りも、紙の中・余白の内側。上限いっぱいの長さを入れても）
//   4. ページ送り（15 行までは 1 ページの書式。多ければ、明細・合計・備考が、次のページへ続く）
//   5. 読めない値を入れても、落ちない
// 金額・名前は、すべて架空の値。
import { describe, expect, it } from 'vitest';
import { Quote, QuoteLine } from '../types';
import { QUOTE_LIMITS, money, quoteTotals } from './quote';
import { DOC_BLUE, DOC_BOX, DocPage, DocText, FORM_ROWS, NOTE_MAX_LINES, PAGE_H, PAGE_W, buildQuoteDoc, docTexts, textWidth, wrapText } from './quoteDoc';
import { rng } from './testkit';

// ── テスト用の部品 ───────────────────────────────────────────
const L = (name: string, qty: number, unitPrice: number, unit = '式', taxPct = 10): QuoteLine => ({ id: `l-${name}`, name, qty, unit, unitPrice, taxPct });
const H = (name: string): QuoteLine => ({ id: `h-${name}`, kind: 'heading', name, qty: 0, unit: '', unitPrice: 0, taxPct: 10 });
const NO_ISSUER = { name: '', postal: '', address: '', tel: '', email: '' };
function mkQuote(patch: Partial<Quote> = {}): Quote {
  return {
    id: 'q1', no: '0000012', date: '2026-12-04', toName: 'サンプル商事株式会社', toSuffix: '御中',
    delivery: '2026-12-20', payment: '月末締め翌月末払い', validUntil: '2027-01-31',
    lines: [H('（2026/12/05-2026/12/06）：架空モール'), L('材料費（予算分）', 1, 24000), L('人件費（2026/12/05）', 2, 30000, '名'), L('人件費（2026/12/06）', 1, 30000, '名')],
    note: '', updatedAt: 1000,
    issuer: { name: 'きたきた', postal: '000-0000', address: '架空県架空市見本町 1-2-3', tel: '000-0000-0000', email: 'info@example.com' },
    ...patch,
  };
}
const all = (q: Quote): string[] => docTexts(buildQuoteDoc(q)).flat();
const names = (n: number) => Array.from({ length: n }, (_, i) => `明細の内容 その${String(i + 1).padStart(3, '0')}`);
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
/** 1 ページ目の、その文字の y（無ければ NaN） */
const yOf = (page: DocPage, text: string): number => page.texts.find((t) => t.text === text)?.y ?? Number.NaN;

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
  it('金額の途中の「,」・金額の直後の句読点や閉じ括弧で、幅を超えるとき: 金額の頭から、次の行へ送る（金額が、分かれない）', () => {
    expect(wrapText('あいうえおかきく123,456円', 300, 30)).toEqual(['あいうえおかきく', '123,456円']);
    expect(wrapText('あいうえおか50,000）', 300, 30)).toEqual(['あいうえおか', '50,000）']);
    expect(wrapText('あいうえおかき1,234、', 300, 30)).toEqual(['あいうえおかき', '1,234、']);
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
      for (const l of lines) expect(textWidth(l, size), `「${l}」（幅 ${width}・大きさ ${size}）`).toBeLessThanOrEqual(width + 0.001);
      // 空白（行の頭・終わりで落とす）を除いて、文字は、順番どおり・すべて残る
      expect(lines.join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''));
    }
  });
  it('文字の幅の見積もり: 全角は 1 文字ぶん。半角の数字・英字は、それより狭い。制御文字は 0', () => {
    expect(textWidth('見積書', 30)).toBe(90);
    expect(textWidth('123', 30)).toBeLessThan(textWidth('見積書', 30));
    expect(textWidth('123', 30)).toBeGreaterThan(45);
    expect(textWidth('\u0000\u0007', 30)).toBe(0);
  });
});

// ── 2. 書面に出る内容 ────────────────────────────────────────
describe('書面に出る内容（添付の書式と同じ項目）', () => {
  it('表題・見積日と番号・取引先（敬称）・発行者・金額・納期など・明細・税率ごとの表・合計・備考。1 ページに収まり、ページ番号は出さない', () => {
    const doc = buildQuoteDoc(mkQuote());
    const texts = docTexts(doc)[0];
    expect(doc.pages).toHaveLength(1);
    // 24,000 ＋ 60,000 ＋ 30,000 ＝ 114,000 → 消費税 11,400 → 合計 125,400
    for (const want of [
      '見積書', '見積日', '2026/12/04', '見積番号', '0000012', 'サンプル商事株式会社 御中',
      'きたきた', '〒000-0000', '住所：', '架空県架空市見本町 1-2-3', '電話：', '000-0000-0000', 'メール：', 'info@example.com',
      '下記の通り、お見積り申し上げます。', 'お見積り金額（税込）', '納期', '2026/12/20', '支払条件', '月末締め翌月末払い', '有効期限', '2027/01/31',
      '内容', '軽減税率', '数量', '単位', '単価（税抜）', '税率', '金額（税抜）',
      '（2026/12/05-2026/12/06）：架空モール', '材料費（予算分）', '人件費（2026/12/05）', '人件費（2026/12/06）', '式', '名', '10%', '¥24,000', '¥30,000', '¥60,000',
      '※は軽減税率対象です。', '税率区分', '消費税', '10%対象', '8%対象', '小計', '合計', '¥114,000', '¥11,400', '¥125,400', '備考',
    ]) expect(texts, want).toContain(want);
    expect(texts.some((t) => /^\d+ \/ \d+$/.test(t))).toBe(false);
    // お見積り金額（大きい文字）は、合計と同じ
    expect(doc.pages[0].texts.filter((t) => t.size === 56).map((t) => t.text)).toEqual(['¥125,400']);
    // 税率ごとの表: 10% 対象は、消費税 11,400・金額 114,000。8% 対象は、どちらも 0
    expect(texts.filter((t) => t === '¥0')).toHaveLength(2);
    expect(texts.filter((t) => t === '¥114,000')).toHaveLength(2);   // 10% 対象の金額（税抜）・小計
    expect(texts.filter((t) => t === '¥11,400')).toHaveLength(2);    // 10% 対象の消費税・消費税
  });
  it('並びは、上から、添付の書式のとおり', () => {
    const page = buildQuoteDoc(mkQuote()).pages[0];
    const left = ['見積書', 'サンプル商事株式会社 御中', '下記の通り、お見積り申し上げます。', 'お見積り金額（税込）', '納期', '支払条件', '有効期限', '内容',
      '（2026/12/05-2026/12/06）：架空モール', '材料費（予算分）', '人件費（2026/12/05）', '人件費（2026/12/06）', '※は軽減税率対象です。', '税率区分', '10%対象', '8%対象', '備考'];
    const right = ['見積日', '見積番号', 'きたきた', '〒000-0000', '住所：', '電話：', 'メール：', '単価（税抜）', '小計', '合計', '備考'];
    for (const chain of [left, right]) {
      const ys = chain.map((t) => yOf(page, t));
      expect(ys.every((y) => Number.isFinite(y)), chain.join('／')).toBe(true);
      for (let i = 1; i < ys.length; i++) expect(ys[i], `${chain[i - 1]} → ${chain[i]}`).toBeGreaterThan(ys[i - 1]);
    }
    // 発行者・見積日は、右側。取引先・金額・納期などは、左側
    const xOf = (text: string) => page.texts.find((t) => t.text === text)!.x;
    for (const t of ['きたきた', '〒000-0000', '住所：']) expect(xOf(t), t).toBeGreaterThan(PAGE_W / 2);
    for (const t of ['サンプル商事株式会社 御中', '下記の通り、お見積り申し上げます。']) expect(xOf(t), t).toBeLessThan(PAGE_W / 2);
  });
  it('見出しのマス（表題・お見積り金額・納期など・表の見出し・税率区分・小計など・備考）は、青地に白い字', () => {
    const page = buildQuoteDoc(mkQuote()).pages[0];
    const white = page.texts.filter((t) => t.fill === '#ffffff').map((t) => t.text);
    for (const want of ['見積書', 'お見積り金額（税込）', '納期', '支払条件', '有効期限', '内容', '軽減税率', '数量', '単位', '単価（税抜）', '税率', '金額（税抜）', '税率区分', '消費税', '小計', '合計', '備考']) expect(white, want).toContain(want);
    // 白い字は、どれも、青い塗りの上にある
    const blue = page.rects.filter((r) => r.fill === DOC_BLUE);
    for (const t of page.texts.filter((x) => x.fill === '#ffffff')) {
      expect(blue.some((r) => t.x >= r.x && t.x <= r.x + r.w && t.y >= r.y && t.y <= r.y + r.h), t.text).toBe(true);
    }
  });
  it('空の項目は、出さない（取引先・発行者の住所と連絡先・納期などの値・番号）。書式の見出しは、残る', () => {
    const texts = all(mkQuote({ no: '', date: '', toName: '', toSuffix: '御中', delivery: '', payment: '', validUntil: '', issuer: NO_ISSUER, note: ' \n ', lines: [L('運営費', 1, 50000)] }));
    expect(texts.some((t) => /御中|〒|住所|電話|メール|\d{4}\/\d{2}\/\d{2}/.test(t))).toBe(false);
    for (const want of ['見積書', '見積日', '見積番号', 'お見積り金額（税込）', '納期', '支払条件', '有効期限', '備考']) expect(texts, want).toContain(want);
  });
  it('発行者は、入っている項目だけを、上に詰めて出す。郵便番号に「〒」が付いていれば、重ねて付けない', () => {
    const page = buildQuoteDoc(mkQuote({ issuer: { ...NO_ISSUER, name: 'テスト工房', postal: '〒000-0000', email: 'info@example.com' } })).pages[0];
    const texts = page.texts.map((t) => t.text);
    expect(texts).toContain('〒000-0000');
    expect(texts.some((t) => t === '住所：' || t === '電話：')).toBe(false);
    // メールは、住所・電話が無いぶん、上に詰まる（住所があるときの、住所の行の位置に来る）
    const full = buildQuoteDoc(mkQuote()).pages[0];
    expect(yOf(page, 'メール：')).toBeLessThan(yOf(full, '電話：'));
    expect(Math.abs(yOf(page, 'メール：') - yOf(full, '住所：'))).toBeLessThan(10);
  });
  it('取引先だけ（敬称なし）でも出る。取引先が空なら、敬称だけは出さない', () => {
    expect(all(mkQuote({ toSuffix: '' }))).toContain('サンプル商事株式会社');
    for (const toSuffix of ['御中', '様'] as const) expect(all(mkQuote({ toName: ' ', toSuffix })).some((t) => t.includes(toSuffix))).toBe(false);
    expect(all(mkQuote({ toName: '見本 花子', toSuffix: '様' }))).toContain('見本 花子 様');
  });
  it('日付は、YYYY/MM/DD。日付として読めない文字は、入っていたまま出す', () => {
    const texts = all(mkQuote({ date: '2026-01-05', delivery: '未定', validUntil: '2026-02-28' }));
    for (const want of ['2026/01/05', '未定', '2026/02/28']) expect(texts, want).toContain(want);
  });
  it('見出しの行（会期：会場）: 内容だけを、色の付いた行に出す（数量・単位・単価・税率・金額は、出さない）', () => {
    const q = mkQuote({ lines: [H('（2026/12/05）：架空モール'), L('人件費', 2, 30000, '名'), H('（2026/12/12）：サンプル広場'), L('人件費', 1, 30000, '名')] });
    const page = buildQuoteDoc(q).pages[0];
    const tint = page.rects.filter((r) => r.fill !== DOC_BLUE);
    expect(tint).toHaveLength(2);
    for (const name of ['（2026/12/05）：架空モール', '（2026/12/12）：サンプル広場']) {
      const y = yOf(page, name);
      expect(tint.some((r) => y > r.y && y < r.y + r.h && r.x === DOC_BOX.left && r.w === DOC_BOX.right - DOC_BOX.left), name).toBe(true);
      // 同じ行には、ほかの文字が無い
      expect(page.texts.filter((t) => t.y === y).map((t) => t.text)).toEqual([name]);
    }
    expect(page.texts.filter((t) => t.text === '10%')).toHaveLength(2);
  });
  it('軽減税率の行: 「※」と「8%」。税率ごとの表に、8% 対象の消費税と金額（税抜）', () => {
    // 10%: 60,000 → 6,000／8%: 7 × 149 ＝ 1,043 → 83.44 → 83
    const page = buildQuoteDoc(mkQuote({ lines: [L('人件費', 2, 30000, '名'), L('飲料', 7, 149, '本', 8)] })).pages[0];
    const texts = page.texts.map((t) => t.text);
    for (const want of ['※', '8%', '10%', '¥149', '¥1,043', '¥83', '¥6,000', '¥6,083', '¥61,043', '¥67,126']) expect(texts, want).toContain(want);
    expect(texts.filter((t) => t === '※')).toHaveLength(1);
    // 「※」は、軽減税率の行と同じ高さ
    expect(yOf(page, '※')).toBe(yOf(page, '飲料'));
    // 8% 対象の行: 消費税 83・金額 1,043
    const y8 = yOf(page, '8%対象');
    expect(page.texts.filter((t) => t.y === y8).map((t) => t.text)).toEqual(['8%対象', '¥83', '¥1,043']);
  });
  it('明細: 数量・単位・単価・金額。値引き（マイナス）は、赤い字で「¥-3,000」。小数の数量', () => {
    const page = buildQuoteDoc(mkQuote({ lines: [L('講師料', 1.5, 20000, '時間'), L('値引き', 1, -3000)] })).pages[0];
    const texts = page.texts.map((t) => t.text);
    for (const want of ['1.5', '時間', '¥20,000', '¥30,000', '¥-3,000', '¥27,000', '¥2,700', '¥29,700']) expect(texts, want).toContain(want);
    const colors = new Set(page.texts.filter((t) => t.text === '¥-3,000').map((t) => t.fill));
    expect([...colors]).toEqual(['#c00000']);
    expect(page.texts.filter((t) => t.text === '¥27,000').every((t) => t.fill !== '#c00000')).toBe(true);
  });
  it('書面の金額は、計算（quoteTotals）と同じ（乱数で 100 件）', () => {
    const rand = rng(5);
    for (let i = 0; i < 100; i++) {
      const q = mkQuote({
        lines: Array.from({ length: 1 + Math.floor(rand() * 6) }, (_, k) => L(`品${k}`, 1 + Math.floor(rand() * 9), Math.floor(rand() * 90000) - 5000, '式', rand() < 0.3 ? 8 : 10)),
      });
      const t = quoteTotals(q);
      const page = buildQuoteDoc(q).pages[0];
      const texts = page.texts.map((x) => x.text);
      expect(page.texts.filter((x) => x.size === 56).map((x) => x.text)).toEqual([money(t.total)]);
      for (const v of [t.subtotal, t.tax, t.total, ...t.buckets.flatMap((b) => [b.base, b.tax])]) expect(texts, `${i} 件目 ${v}`).toContain(money(v));
    }
  });
  it('明細が無くても、表の見出しと、空の行・合計（0 円）を出す', () => {
    const texts = all(mkQuote({ lines: [] }));
    expect(texts).toContain('内容');
    expect(texts.filter((t) => t === '¥0')).toHaveLength(8);   // お見積り金額・税率ごとの表（2 × 2）・小計・消費税・合計
  });
  it('備考: 改行・折り返しのとおりに出る', () => {
    const texts = all(mkQuote({ note: '上記には、設営・撤去の費用を含みます。\n\n会期が変わるときは、あらためてお見積りいたします。' }));
    expect(texts).toContain('上記には、設営・撤去の費用を含みます。');
    expect(texts).toContain('会期が変わるときは、あらためてお見積りいたします。');
  });
  it('桁の多い金額は、枠の幅に詰めて収める（はみ出さない）', () => {
    const doc = buildQuoteDoc(mkQuote({ lines: [L('大きな金額', 99999, 9999999)] }));
    // 表・合計のマスの金額（999,989,900,001 円・税込 1,099,988,890,001 円）は、マスの幅に詰める。お見積り金額（大きい文字）は、枠が広いので、そのまま入る
    const cells = doc.pages[0].texts.filter((t) => t.size === 30 && (t.text.includes('999,989,900,001') || t.text.includes('1,099,988,890,001')));
    expect(cells).toHaveLength(4);   // 明細の金額・10% 対象の金額（税抜）・小計・合計
    for (const t of cells) expect(t.fit, t.text).toBeGreaterThan(0);
    expectInside(doc.pages, '桁の多い金額');
  });
  it('円未満のある単価は、入れたとおりに出す（丸めた単価を出すと、数量 × 単価が、金額と合わない）', () => {
    const texts = all(mkQuote({ lines: [L('見本のシール', 100, 12.5, '枚')] }));
    for (const want of ['¥12.5', '¥1,250', '¥125', '¥1,375']) expect(texts, want).toContain(want);
    expect(texts).not.toContain('¥13');
  });
  it('長い取引先は、途中で切らない（敬称まで出す）: 2 行までは、大きい字。それより長ければ、字を小さくして、行を増やす', () => {
    const squash = (s: string) => s.replace(/\s/g, '');
    const two = 'サンプル商事株式会社 架空事業本部 見本営業部';
    const p2 = buildQuoteDoc(mkQuote({ toName: two })).pages[0];
    const big = p2.texts.filter((t) => t.size === 46);
    expect(big).toHaveLength(2);
    expect(squash(big.map((t) => t.text).join(''))).toBe(squash(`${two}御中`));
    const long = '漢'.repeat(QUOTE_LIMITS.toName);
    const p3 = buildQuoteDoc(mkQuote({ toName: long, toSuffix: '御中' })).pages[0];
    expect(p3.texts.filter((t) => t.size === 46)).toHaveLength(0);
    const small = p3.texts.filter((t) => t.size === 36);
    expect(small.length).toBeGreaterThan(2);
    expect(squash(small.map((t) => t.text).join(''))).toBe(`${long}御中`);
    // 取引先は、「下記の通り…」の行より上に収まる
    expect(Math.max(...small.map((t) => t.y))).toBeLessThan(yOf(p3, '下記の通り、お見積り申し上げます。') - 30);
    for (const p of [p2, p3]) expect(p.texts.some((t) => t.text.includes('…'))).toBe(false);
    expectInside([p2, p3], '長い取引先');
  });
  it('発行者の住所・電話・メールは、途中で切らない: 1 行を少し超えるだけなら、字を詰めて 1 行に。長ければ、折り返す', () => {
    const squash = (s: string) => s.replace(/\s/g, '');
    const email = 'workshop-reception.desk@example.co.jp';      // 値の欄（幅 590）を、少し超える長さ
    expect(textWidth(email, 30)).toBeGreaterThan(590);
    expect(textWidth(email, 30)).toBeLessThanOrEqual(590 * 1.3);
    const address = '架空県架空市見本町大字サンプル 1234 番地 5 架空ビルディング 6 階 607 号室';
    const page = buildQuoteDoc(mkQuote({ issuer: { name: 'きたきた', postal: '000-0000', address, tel: '000-0000-0000', email } })).pages[0];
    const mail = page.texts.filter((t) => t.text === email);
    expect(mail.map((t) => t.fit)).toEqual([590]);
    const addr = page.texts.filter((t) => t.x === mail[0].x && t.y >= yOf(page, '住所：') && t.y < yOf(page, '電話：')).map((t) => t.text);
    expect(addr.length).toBeGreaterThan(1);
    expect(squash(addr.join(''))).toBe(squash(address));
    expect(page.texts.some((t) => t.text.includes('…'))).toBe(false);
    // ふつうの長さなら、明細の表の位置は、添付の書式のまま（発行者の情報が、空でも、入っていても、同じ）
    expect(yOf(page, '内容')).toBe(yOf(buildQuoteDoc(mkQuote({ issuer: NO_ISSUER })).pages[0], '内容'));
    expectInside([page], '長い連絡先');
  });
  it('上限いっぱいの長さの、発行者の情報: どの文字も欠けない。発行者の欄が伸びた分だけ、明細の表が下がる', () => {
    const M = QUOTE_LIMITS;
    // 書式の見出し・ほかの項目に、出てこない文字で埋める
    const issuer = { name: '甲'.repeat(M.issuer), postal: 'p'.repeat(M.issuer), address: '乙'.repeat(M.address), tel: 't'.repeat(M.issuer), email: 'm'.repeat(M.issuer) };
    const page = buildQuoteDoc(mkQuote({ issuer })).pages[0];
    const count = (ch: string) => page.texts.reduce((n, t) => n + (t.text.split(ch).length - 1), 0);
    expect([count('甲'), count('p'), count('乙'), count('t'), count('m')]).toEqual([M.issuer, M.issuer, M.address, M.issuer, M.issuer]);
    expect(page.texts.some((t) => t.text.includes('…'))).toBe(false);
    const issuerBottom = Math.max(...page.texts.filter((t) => t.text.includes('m')).map((t) => t.y));
    expect(yOf(page, '内容')).toBeGreaterThan(issuerBottom + 30);
    expect(yOf(page, '内容')).toBeGreaterThan(yOf(buildQuoteDoc(mkQuote()).pages[0], '内容'));
    expectInside([page], '上限いっぱいの発行者');
  });
});

// ── 3. 枠からはみ出さない ─────────────────────────────────────
describe('枠からはみ出さない', () => {
  it('ふつうの見積書', () => {
    expectInside(buildQuoteDoc(mkQuote({ note: '備考の文。' })).pages, 'ふつう');
  });
  it('どの項目も、上限いっぱいの長さ（全角）: 1 ページ目に、取引先・発行者・金額・納期などが収まり、明細は次のページへ続く', () => {
    const M = QUOTE_LIMITS;
    const f = (n: number, ch = '漢') => ch.repeat(n);
    const q = mkQuote({
      no: f(M.no, '9'), toName: f(M.toName), toSuffix: '御中', delivery: f(10), payment: f(M.info), validUntil: f(10),
      note: f(M.note),
      issuer: { name: f(M.issuer), postal: f(M.issuer, '0'), address: f(M.address), tel: f(M.issuer, '0'), email: f(M.issuer, 'a') },
      lines: Array.from({ length: M.lines }, (_, i) => ({ id: `l${i}`, ...(i % 7 === 0 ? { kind: 'heading' as const } : {}), name: f(M.name), qty: 123456.789, unit: f(M.unit), unitPrice: 98765432, taxPct: i % 3 === 0 ? 8 : 10 })),
    });
    const doc = buildQuoteDoc(q);
    expectInside(doc.pages, '上限いっぱい');
    expect(doc.pages.length).toBeGreaterThanOrEqual(3);
    // 1 ページ目に、お見積り金額・納期などがある（頭の部分が、1 ページに収まっている）
    for (const head of ['お見積り金額（税込）', '有効期限']) {
      expect(doc.pages[0].texts.some((t) => t.text === head), head).toBe(true);
      expect(doc.pages.slice(1).some((p) => p.texts.some((t) => t.text === head)), head).toBe(false);
    }
  });
  it('乱数で作った見積書 120 件（長さ・行数・見出しの行・税率を、ばらばらに）', () => {
    const rand = rng(77);
    const pool = Array.from('あいう漢字カナ、。（）ABCxyz0123456789 ,.-');
    const str = (max: number) => Array.from({ length: Math.floor(rand() * (max + 1)) }, () => pool[Math.floor(rand() * pool.length)]).join('');
    for (let i = 0; i < 120; i++) {
      const M = QUOTE_LIMITS;
      const q = mkQuote({
        no: str(M.no), toName: str(M.toName), toSuffix: ['御中', '様', ''][i % 3], delivery: rand() < 0.5 ? '2026-12-20' : str(10), payment: str(M.info), validUntil: rand() < 0.5 ? '' : str(10),
        note: rand() < 0.5 ? '' : Array.from({ length: Math.floor(rand() * 30) }, () => str(90)).join('\n'),
        issuer: { name: str(M.issuer), postal: str(12), address: str(M.address), tel: str(20), email: str(M.issuer) },
        lines: Array.from({ length: Math.floor(rand() * 70) }, (_, k) => ({
          id: `l${k}`, ...(rand() < 0.15 ? { kind: 'heading' as const } : {}), name: str(M.name), qty: Math.floor(rand() * 2000) / 10, unit: str(M.unit),
          unitPrice: Math.floor(rand() * 3000000) - 100000, taxPct: rand() < 0.3 ? 8 : 10,
        })),
      });
      expectInside(buildQuoteDoc(q).pages, `乱数 ${i}`);
    }
  });
});

// ── 4. ページ送り ────────────────────────────────────────────
describe('ページ送り', () => {
  const quoteOf = (n: number, patch: Partial<Quote> = {}) => mkQuote({ lines: names(n).map((x, i) => L(x, 1, 1000 + i)), ...patch });
  it(`明細が ${FORM_ROWS} 行までは、添付の書式と同じ 1 ページ（空の行でそろえるので、合計・備考の位置は、変わらない）。それより多ければ、1 行ずつ下がる`, () => {
    const subtotalY = (n: number) => {
      const doc = buildQuoteDoc(quoteOf(n));
      expect(doc.pages, `${n} 行`).toHaveLength(1);
      return yOf(doc.pages[0], '小計');
    };
    expect(new Set([0, 1, 2, 8, FORM_ROWS].map(subtotalY)).size).toBe(1);
    expect(subtotalY(FORM_ROWS + 1) - subtotalY(FORM_ROWS)).toBe(58);
    // 表の行（内容の列の区切りの線）は、15 行ぶん
    const page = buildQuoteDoc(quoteOf(3)).pages[0];
    const top = yOf(page, '内容');
    const bottom = yOf(page, '※は軽減税率対象です。');
    const rowLines = page.lines.filter((l) => l.y1 === l.y2 && l.x1 === DOC_BOX.left && l.x2 === DOC_BOX.right && l.y1 > top && l.y1 < bottom);
    expect(rowLines).toHaveLength(FORM_ROWS + 1);   // 行の上の線 15 本 ＋ 表の下の線
  });
  it('明細が多いとき: 次のページへ続く。表の見出しは、ページごと。明細は、欠けず・重ならず、順番どおり', () => {
    const doc = buildQuoteDoc(mkQuote({ lines: names(100).map((n, i) => L(n, 1, 1000 + i)) }));
    const pages = docTexts(doc);
    expect(doc.pages.length).toBeGreaterThanOrEqual(3);
    expect(pages.flat().filter((t) => t.startsWith('明細の内容'))).toEqual(names(100));
    for (const p of pages) if (p.some((t) => t.startsWith('明細の内容'))) expect(p).toContain('内容');
    // 合計は、1 回だけ
    expect(pages.flat().filter((t) => t === '小計')).toHaveLength(1);
    // 同じページの明細は、上から順に、行の高さ以上ずつ離れている
    for (const p of doc.pages) {
      const ys = p.texts.filter((t) => t.text.startsWith('明細の内容')).map((t) => t.y);
      for (let i = 1; i < ys.length; i++) expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(58);
    }
    expectInside(doc.pages, '明細 100 行');
  });
  it('2 ページ以上のとき: すべてのページに、ページ番号。2 ページ目からは、「続き」と見積番号', () => {
    const doc = buildQuoteDoc(quoteOf(50));
    const pages = docTexts(doc);
    const n = pages.length;
    expect(n).toBeGreaterThan(1);
    pages.forEach((p, i) => {
      expect(p).toContain(`${i + 1} / ${n}`);
      expect(p.includes('見積書（続き）')).toBe(i > 0);
      expect(p.includes('見積番号：0000012')).toBe(i > 0);
    });
    expect(pages[0]).toContain('見積書');
    expect(pages.slice(1).flat()).not.toContain('見積書');
  });
  it('合計が、表の下に入らないとき: 税率ごとの表と合計が、まとめて次のページへ（分かれない）', () => {
    // 1 ページ目の表の下に、合計（4 行ぶん）が入らなくなる行数を探す
    let found = 0;
    for (let n = FORM_ROWS; n < 60 && !found; n++) {
      const doc = buildQuoteDoc(quoteOf(n));
      const lastRowPage = doc.pages.findIndex((p) => p.texts.some((t) => t.text === names(n)[n - 1]));
      const totalsPage = doc.pages.findIndex((p) => p.texts.some((t) => t.text === '小計'));
      if (totalsPage > lastRowPage) {
        found = n;
        const texts = docTexts(doc)[totalsPage];
        for (const want of ['※は軽減税率対象です。', '税率区分', '10%対象', '8%対象', '小計', '消費税', '合計']) expect(texts, want).toContain(want);
        expectInside(doc.pages, `合計が次のページ（${n} 行）`);
      }
    }
    expect(found).toBeGreaterThan(0);
  });
  it('備考が長いとき: ページをまたいで続く（行は、欠けない）。上限を超える分は、出さない', () => {
    const lines = Array.from({ length: 50 }, (_, i) => `備考の ${i + 1} 行目`);
    const doc = buildQuoteDoc(quoteOf(20, { note: lines.join('\n') }));
    expect(docTexts(doc).flat().filter((t) => t.startsWith('備考の '))).toEqual(lines);
    expect(doc.pages.length).toBeGreaterThan(1);
    expectInside(doc.pages, '長い備考');

    const many = Array.from({ length: NOTE_MAX_LINES + 20 }, (_, i) => `備考の ${i + 1} 行目`);
    const got = docTexts(buildQuoteDoc(mkQuote({ note: many.join('\n') }))).flat().filter((t) => t.startsWith('備考の '));
    expect(got).toHaveLength(NOTE_MAX_LINES);
    expect(got[got.length - 1].endsWith('…')).toBe(true);
  });
  it('備考の枠は、空でも、3 行ぶんの高さ（添付の書式）', () => {
    const page = buildQuoteDoc(mkQuote()).pages[0];
    const head = page.rects.find((r) => r.fill === DOC_BLUE && page.texts.some((t) => t.text === '備考' && t.y > r.y && t.y < r.y + r.h))!;
    const below = page.lines.filter((l) => l.y1 === l.y2 && l.y1 > head.y + head.h).map((l) => l.y1);
    expect(Math.max(...below) - (head.y + head.h)).toBe(58 * 3);
  });
});

// ── 5. 読めない値 ────────────────────────────────────────────
describe('読めない値を入れても、落ちない', () => {
  it('制御文字・改行は、書面に出さない（空白にする）。数でない数量・単価は 0 として扱う', () => {
    const q = mkQuote({
      toName: 'サンプル\u0000商事\n株式会社', payment: '月末締め\tの\u0007途中',
      lines: [{ id: 'a', name: '内容\r\nの途中', qty: Number.NaN, unit: '式', unitPrice: Number.POSITIVE_INFINITY, taxPct: Number.NaN }, L('運営費', 1, 50000)],
      note: '1 行目\r\n2 行目\u0001',
    });
    const doc = buildQuoteDoc(q);
    const texts = docTexts(doc).flat();
    // eslint-disable-next-line no-control-regex
    for (const t of texts) expect(/[\u0000-\u001f\u007f]/.test(t), JSON.stringify(t)).toBe(false);
    expect(texts).toContain('サンプル 商事 株式会社 御中');
    expect(texts).toContain('月末締め の 途中');
    expect(texts).toContain('内容 の途中');
    expect(texts).toContain('2 行目');
    expect(texts).toContain('¥55,000');
    expectInside(doc.pages, '制御文字');
  });
  it('項目が欠けていても（古いデータ・壊れたデータ）、1 ページ以上を返す', () => {
    const broken = { id: 'x', lines: undefined, issuer: undefined } as unknown as Quote;
    expect(() => quoteTotals(broken)).not.toThrow();
    const doc = buildQuoteDoc(broken);
    expect(doc.pages.length).toBeGreaterThanOrEqual(1);
    expect(docTexts(doc)[0]).toContain('見積書');
    expect(PAGE_W / PAGE_H).toBeCloseTo(210 / 297, 5);
  });
});
