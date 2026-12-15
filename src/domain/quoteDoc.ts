// 見積書の書面（A4 縦）の割り付け。Version 7。
//
// 書式は、オーナーが使っている見積書（Excel）に合わせている（オーナーの指示 2026-12-03）。上から:
//   表題「見積書」／見積日・見積番号／取引先（御中）／発行者（名前・〒・住所・電話・メール）／
//   「下記の通り、お見積り申し上げます。」／お見積り金額（税込）／納期・支払条件・有効期限／
//   明細の表（内容・軽減税率・数量・単位・単価（税抜）・税率・金額（税抜））／
//   税率区分ごとの消費税と金額（税抜）／小計・消費税・合計／備考
// 見積書（Quote）から、ページごとの「塗り・線・文字」の一覧を作る（純関数。画面にも、ブラウザにも、頼らない）。
// 画面の下見と、PDF の出力は、同じ一覧を、同じ部品（components/QuoteSvg.tsx）で描く（見たままが、出る）。
//   - 単位は 0.1mm（A4 縦 ＝ 2100 × 2970）。文字の y は、文字の下の線（ベースライン）
//   - 文字の幅は、ここでは測れないので、広めに見積もる（textWidth）。折り返しは、見積もった幅で決める
//   - 明細は、15 行までは、添付の書式と同じ 1 ページ（空の行で 15 行にそろえる）。それより多ければ、行を足し、入らなければ、次のページへ続ける
// ここで読むのは、見積書に入っている項目だけ（案件・マスタ・内部の収支は、渡されない）。
import { Quote } from '../types';
import { dateSlash, lineAmount, money, priceText, qtyText, quoteTotals, taxPctOf } from './quote';
import { num } from './util';

export const PAGE_W = 2100;
export const PAGE_H = 2970;
/** 書面の文字（画面の図と同じ並び。PDF にするときは、端末に入っているフォントで描く） */
export const DOC_FONT = "'Hiragino Sans','Noto Sans JP','Yu Gothic','Meiryo','IPAPGothic',sans-serif";

export interface DocText {
  x: number;
  y: number;
  text: string;
  size: number;
  bold?: boolean;
  anchor?: 'start' | 'middle' | 'end';
  fill?: string;
  /** この幅に、文字を詰めて収める（見積もった幅が、枠を超えるときだけ付く。桁の多い金額など） */
  fit?: number;
  /** 字間 */
  spacing?: number;
}
export interface DocLine { x1: number; y1: number; x2: number; y2: number; w: number; stroke: string }
export interface DocRect { x: number; y: number; w: number; h: number; fill: string }
/** 1 ページ。描く順は、塗り → 線 → 文字（線は、並びの順。あとのものが、上に乗る） */
export interface DocPage { rects: DocRect[]; lines: DocLine[]; texts: DocText[] }
export interface QuoteDoc { pages: DocPage[] }

// ── 色・寸法（添付の書式: 見出しのマスは青地に白い字、罫線は細い線） ─────────
const INK = '#111111';
const SUB = '#444444';
const RULE = '#222222';
const WHITE = '#ffffff';
const NEG = '#c00000';
/** 見出しのマスの色（表題・表の見出し・「納期」など） */
export const DOC_BLUE = '#2864f0';
/** 明細の、見出しの行（会期：会場）の地の色 */
const TINT = '#dce6fa';

/** 内容の左端・右端・下端。2 ページ目からの上端 */
export const DOC_BOX = { left: 150, right: 1950, top: 200, bottom: 2820 } as const;
const L = DOC_BOX.left;
const R = DOC_BOX.right;
const W = R - L;
/** 列の区切り（添付の書式の列 B〜P の幅の比を、内容の幅に当てはめたもの） */
const X = { B: 150, C: 300, D: 390, F: 626, H: 870, I: 992, J: 1122, K: 1238, L: 1360, M: 1462, N: 1590, O: 1706, END: 1950 } as const;
/** 明細の表の列（左端・幅） */
const COL = {
  name: { x: X.B, w: X.I - X.B },
  reduced: { x: X.I, w: X.J - X.I },
  qty: { x: X.J, w: X.K - X.J },
  unit: { x: X.K, w: X.L - X.K },
  price: { x: X.L, w: X.N - X.L },
  rate: { x: X.N, w: X.O - X.N },
  amount: { x: X.O, w: X.END - X.O },
} as const;
const ROW_H = 58;
const ROW_LH = 42;
const CELL_PAD = 16;
const BODY = 30;
const LINE_W = 2;
/** 1 ページのときに、空の行で、そろえる行の数（添付の書式の、明細の行の数） */
export const FORM_ROWS = 15;
const NOTE_SIZE = 27;
const NOTE_LH = 40;
const NOTE_PAD = 20;
/** 備考の枠の、高さの下限（添付の書式の 3 行分） */
const NOTE_MIN_H = ROW_H * 3;
/** 備考の行数の上限（これを超える分は、書面に出さない。最後の行を「…」で終える） */
export const NOTE_MAX_LINES = 60;

// ── 文字の幅・折り返し ───────────────────────────────────────

/**
 * 1 文字の幅（文字の大きさを 1 としたとき）。端末のフォントによって少し違うので、英数字は、広めに見積もる
 * （見積もりより、実際の方が広いと、枠からはみ出す。狭い分には、少し余白が増えるだけ）
 */
function charEm(ch: string): number {
  const c = ch.codePointAt(0) ?? 0;
  if (c < 0x20 || c === 0x7f) return 0;
  if (c === 0x20) return 0.35;
  if (c < 0x7f) {
    if (c >= 0x30 && c <= 0x39) return 0.64;
    if ('W@'.includes(ch)) return 1.02;
    if ('M%mw'.includes(ch)) return 0.95;
    if (c >= 0x41 && c <= 0x5a) return 0.8;
    if (c >= 0x61 && c <= 0x7a) return 0.62;
    if (",.:;'!|il".includes(ch)) return 0.35;
    if ('+#<>=~^&$?'.includes(ch)) return 0.85;
    return 0.62;
  }
  if (c <= 0xff) return 1;                                      // ¥ × ÷ ± など（フォントによって、幅が広い）
  if (c >= 0xff61 && c <= 0xff9f) return 0.55;                  // 半角カナ
  if ((c >= 0x200b && c <= 0x200f) || (c >= 0xfe00 && c <= 0xfe0f) || c === 0x3099 || c === 0x309a) return 0;   // 幅の無い文字
  return 1;
}
/** 文字列の幅の見積もり（0.1mm） */
export function textWidth(text: string, size: number): number {
  let em = 0;
  for (const ch of text) em += charEm(ch);
  return em * size;
}

/** 行の頭に置かない文字（句読点・閉じ括弧）。前の 1 文字と一緒に、次の行へ送る */
const NO_START = new Set(Array.from('、。，．,.）)］]｝}」』】〉》'));
const isWord = (ch: string | undefined): boolean => ch !== undefined && /^[0-9A-Za-z¥,.\-_/@:%+#&']$/.test(ch);

/** 1 行の文字（改行・制御文字は、空白にする。前後の空白は、取る） */
const oneLine = (t: unknown): string => (typeof t === 'string' ? t : '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
/** 複数行の文字（改行は残す。ほかの制御文字は、空白にする。終わりの空の行は、取る） */
const multiLine = (t: unknown): string =>
  (typeof t === 'string' ? t : '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').replace(/\s+$/, '');

/**
 * 幅に収まるように、行に分ける。改行は、そのまま行の区切りにする（空の行も、残す）。
 *   - 英数字の並び（単語・金額）の途中では、できるだけ折り返さない（並びの頭から、次の行へ送る。1 行より長い並びは、途中で折り返す）
 *   - 行の頭に、句読点・閉じ括弧を置かない
 *   - maxLines を超える分は、出さない（最後の行を「…」で終える）
 */
export function wrapText(text: string, width: number, size: number, maxLines = Number.POSITIVE_INFINITY): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line: string[] = [];
    let w = 0;
    const flush = () => { out.push(line.join('').replace(/\s+$/, '')); line = []; w = 0; };
    for (const ch of para) {
      const cw = charEm(ch) * size;
      if (line.length > 0 && w + cw > width) {
        let carry: string[] = [];
        const prevWord = isWord(line[line.length - 1]);
        if ((NO_START.has(ch) && line.length > 1) || (isWord(ch) && prevWord)) {
          // 英数字の並び（金額など）の途中・直後では、並びの頭から、次の行へ送る（「1,234,567円」が「1,23」「4,567円」に分かれないように）
          let k = prevWord ? line.length : line.length - 1;
          while (k > 0 && isWord(line[k - 1])) k--;
          if (k > 0) carry = line.splice(k);
          else if (NO_START.has(ch) && line.length > 1) carry = [line.pop()!];
        }
        // 送る分と、この 1 文字が、1 行に入らないとき（1 行より長い並び）は、送らずに、ここで折り返す
        if (carry.length > 0 && textWidth(carry.join(''), size) + cw > width) { line.push(...carry); carry = []; }
        flush();
        line = carry;
        w = textWidth(carry.join(''), size);
        if (line.length === 0 && /\s/.test(ch)) continue;      // 行の頭の空白は、入れない
      }
      line.push(ch);
      w += cw;
    }
    flush();
  }
  if (out.length > maxLines) {
    out.length = Math.max(1, Math.floor(maxLines));
    const last = Array.from(out[out.length - 1]);
    while (last.length > 0 && textWidth(`${last.join('')}…`, size) > width) last.pop();
    out[out.length - 1] = `${last.join('')}…`;
  }
  return out;
}

/**
 * 1 行を、少し超えるだけの文字（この倍率まで）は、折り返さずに、字を詰めて 1 行に収める
 * （メールアドレス・電話番号が、あと数文字のために、2 行に分かれないように）
 */
const SQUEEZE = 1.3;
/**
 * 途中で切らずに、幅に収める行（取引先・発行者の情報。連絡先や敬称が、欠けた書面を出さない）。
 * 1 行を少し超えるだけなら、1 行のまま（描くときに、字を詰める）。それより長ければ、折り返す
 */
export function fitLines(text: string, width: number, size: number): string[] {
  if (text === '') return [];
  return textWidth(text, size) <= width * SQUEEZE ? [text] : wrapText(text, width, size);
}

// ── 割り付け ─────────────────────────────────────────────────

/** 文字が 1 行のとき、枠（上端 top・高さ h）の、上下の中央に置くための y */
const midY = (top: number, h: number, size: number): number => top + h / 2 + size * 0.36;

export function buildQuoteDoc(q: Quote): QuoteDoc {
  const t = quoteTotals(q);
  const no = oneLine(q.no);
  const pages: DocPage[] = [];
  let page: DocPage = { rects: [], lines: [], texts: [] };
  let y = 0;
  const addPage = () => { page = { rects: [], lines: [], texts: [] }; pages.push(page); y = DOC_BOX.top; };
  const put = (x: number, yy: number, text: string, size: number, o: Partial<DocText> = {}, avail?: number) => {
    if (text === '') return;
    page.texts.push({ x, y: yy, text, size, ...o, ...(avail !== undefined && textWidth(text, size) + (o.spacing ?? 0) * text.length > avail ? { fit: avail } : {}) });
  };
  const hline = (x1: number, x2: number, yy: number) => page.lines.push({ x1, y1: yy, x2, y2: yy, w: LINE_W, stroke: RULE });
  const vline = (x: number, y1: number, y2: number) => page.lines.push({ x1: x, y1, x2: x, y2, w: LINE_W, stroke: RULE });
  const fill = (x: number, yy: number, w: number, h: number, color: string) => page.rects.push({ x, y: yy, w, h, fill: color });
  const frame = (x: number, top: number, w: number, bottom: number) => {
    hline(x, x + w, top);
    hline(x, x + w, bottom);
    vline(x, top, bottom);
    vline(x + w, top, bottom);
  };
  /** 青地に白い字の、見出しのマス（文字は、中央） */
  const label = (x: number, top: number, w: number, h: number, text: string, size = BODY) => {
    fill(x, top, w, h, DOC_BLUE);
    put(x + w / 2, midY(top, h, size), text, size, { anchor: 'middle', fill: WHITE }, w - 12);
  };
  /** 金額（マイナスは、赤い字） */
  const yen = (x: number, yy: number, v: number, size: number, avail: number) =>
    put(x, yy, money(v), size, { anchor: 'end', fill: v < 0 ? NEG : INK }, avail);

  // ── 1 ページ目の頭 ──
  addPage();
  // 表題
  fill(L, 150, W, 93, DOC_BLUE);
  put(PAGE_W / 2 + 6, midY(150, 93, 64), '見積書', 64, { anchor: 'middle', fill: WHITE, spacing: 12 });
  // 見積日・見積番号（右上）
  const metaX = (X.L + X.N) / 2;
  put(metaX, midY(273, 55, BODY), '見積日', BODY, { anchor: 'middle', fill: INK });
  put(X.N + 10, midY(273, 55, BODY), dateSlash(oneLine(q.date)), BODY, { fill: INK }, X.END - X.N - 10);
  put(metaX, midY(328, 55, BODY), '見積番号', BODY, { anchor: 'middle', fill: INK });
  put(X.N + 10, midY(328, 55, BODY), no, BODY, { fill: INK }, X.END - X.N - 10);

  // 取引先（敬称）。宛先が空のあいだは、敬称も出さない（「御中」だけが残った書面にしない）
  const leftW = X.I - L;
  const toName = oneLine(q.toName);
  const suffix = oneLine(q.toSuffix);
  const to = toName === '' ? '' : [toName, suffix].filter((s) => s !== '').join(' ');
  // 取引先は、途中で切らない（敬称が、欠けないように）。大きい字で 2 行に入らなければ、字を小さくして、行を増やす
  // （上限いっぱいの長さでも、「下記の通り…」の行までに収まる。4 行を超える分だけは、出さない）
  const toBig = fitLines(to, leftW - 12, 46);
  const [toLines, toSize, toPitch] = toBig.length <= 2 ? [toBig, 46, 58] : [wrapText(to, leftW - 12, 36, 4), 36, 46];
  toLines.forEach((s, i) => put(L + 6, midY(383, 55, toSize) + i * toPitch, s, toSize, { fill: INK }, leftW - 12));

  // 発行者（右。入っている項目だけ）。どの項目も、途中で切らない（長ければ、折り返して、下へ伸ばす。
  // 右の欄は、明細の表まで空いている。それでも足りないほど長いときは、明細の表を、下げる）
  const issuer = q.issuer ?? { name: '', postal: '', address: '', tel: '', email: '' };
  const rightW = X.END - X.K;
  let ry = 477;
  const issuerName = fitLines(oneLine(issuer.name), rightW, 39);
  issuerName.forEach((s, i) => put(X.K, midY(ry, 60, 39) + i * 52, s, 39, { fill: INK }, rightW));
  ry += 60 + Math.max(0, issuerName.length - 1) * 52;
  const postal = oneLine(issuer.postal);
  const postalLines = fitLines(postal === '' ? '' : postal.startsWith('〒') ? postal : `〒${postal}`, rightW, BODY);
  postalLines.forEach((s, i) => put(X.K, midY(ry, 53, BODY) + i * 44, s, BODY, { fill: INK }, rightW));
  ry += 53 + Math.max(0, postalLines.length - 1) * 44;
  const valueW = X.END - X.L;
  const contact = (name: string, value: string, first: number) => {
    const lines = fitLines(value, valueW, BODY);
    if (lines.length === 0) return;
    const h = Math.max(first, lines.length * 44 + 14);
    const base = lines.length === 1 ? midY(ry, h, BODY) : ry + 38;
    put(X.K, base, name, BODY, { fill: INK });
    lines.forEach((s, i) => put(X.L, base + i * 44, s, BODY, { fill: INK }, valueW));
    ry += h;
  };
  contact('住所：', oneLine(issuer.address), 67);
  contact('電話：', oneLine(issuer.tel), 53);
  contact('メール：', oneLine(issuer.email), 53);

  // 「下記の通り…」と、お見積り金額（税込）
  put(L + 6, midY(590, 67, BODY), '下記の通り、お見積り申し上げます。', BODY, { fill: INK });
  label(L, 657, leftW, 53, 'お見積り金額（税込）');
  yen(X.I - 24, midY(710, 109, 56), t.total, 56, leftW - 48);
  frame(L, 657, leftW, 819);
  hline(L, X.I, 710);

  // 納期・支払条件・有効期限
  const infos: [string, string][] = [['納期', dateSlash(oneLine(q.delivery))], ['支払条件', oneLine(q.payment)], ['有効期限', dateSlash(oneLine(q.validUntil))]];
  const INFO_H = 64;
  const infoTop = 875;
  infos.forEach(([name, value], i) => {
    const top = infoTop + i * INFO_H;
    label(L, top, X.C - L, INFO_H, name);
    put(X.C + 14, midY(top, INFO_H, BODY), value, BODY, { fill: INK }, X.I - X.C - 28);
    if (i > 0) hline(L, X.I, top);
  });
  frame(L, infoTop, leftW, infoTop + infos.length * INFO_H);
  vline(X.C, infoTop, infoTop + infos.length * INFO_H);
  // 明細の表は、納期などの下から（添付の書式の位置）。発行者の情報が、そこまで伸びているときは、その下から
  y = Math.max(infoTop + infos.length * INFO_H + 106, ry + 40);

  // ── 明細の表 ──
  interface Row { heading: boolean; nameLines: string[]; reduced: string; qty: string; unit: string; price: number | null; rate: string; amount: number | null; h: number }
  const blank = (): Row => ({ heading: false, nameLines: [], reduced: '', qty: '', unit: '', price: null, rate: '', amount: null, h: ROW_H });
  const rows: Row[] = (q.lines ?? []).map((l) => {
    const heading = l.kind === 'heading';
    const nameLines = wrapText(oneLine(l.name), COL.name.w - CELL_PAD * 2, BODY, 12);
    const h = Math.max(ROW_H, nameLines.length * ROW_LH + 16);
    if (heading) return { ...blank(), heading, nameLines, h };
    const pct = taxPctOf(l);
    return { heading, nameLines, reduced: pct === 8 ? '※' : '', qty: qtyText(l.qty), unit: oneLine(l.unit), price: num(l.unitPrice), rate: `${pct}%`, amount: lineAmount(l), h };
  });

  // 表のあとに続くもの（税率ごとの表と合計・備考）の高さ。1 ページに収まるあいだは、空の行で、添付の書式の行数にそろえる
  const TOTALS_H = ROW_H * 4;
  const NOTE_GAP = 92;
  const note = multiLine(q.note);
  const noteLines = note === '' ? [] : wrapText(note, W - NOTE_PAD * 2, NOTE_SIZE, NOTE_MAX_LINES);
  const noteBodyH = Math.max(NOTE_MIN_H, noteLines.length * NOTE_LH + NOTE_PAD * 2);
  const footH = TOTALS_H + NOTE_GAP + ROW_H + noteBodyH;
  let used = y + ROW_H + rows.reduce((s, r) => s + r.h, 0);
  while (rows.length < FORM_ROWS && used + ROW_H + footH <= DOC_BOX.bottom) { rows.push(blank()); used += ROW_H; }
  if (rows.length === 0) rows.push(blank());

  let tableTop = y;
  const startTable = () => {
    tableTop = y;
    fill(L, y, W, ROW_H, DOC_BLUE);
    put(COL.name.x + CELL_PAD, midY(y, ROW_H, BODY), '内容', BODY, { fill: WHITE });
    const heads: [string, { x: number; w: number }][] = [['軽減税率', COL.reduced], ['数量', COL.qty], ['単位', COL.unit], ['単価（税抜）', COL.price], ['税率', COL.rate], ['金額（税抜）', COL.amount]];
    for (const [name, c] of heads) put(c.x + c.w / 2, midY(y, ROW_H, 27), name, 27, { anchor: 'middle', fill: WHITE }, c.w - 10);
    y += ROW_H;
  };
  const closeTable = () => {
    for (const c of [COL.reduced, COL.qty, COL.unit, COL.price, COL.rate, COL.amount]) vline(c.x, tableTop, y);
    frame(L, tableTop, W, y);
  };
  // 表の見出しと、初めの行が入らなければ、次のページから始める
  if (y + ROW_H + rows[0].h > DOC_BOX.bottom) addPage();
  startTable();
  for (const r of rows) {
    if (y + r.h > DOC_BOX.bottom) {
      closeTable();
      addPage();
      startTable();
    }
    hline(L, R, y);
    if (r.heading) fill(L, y, W, r.h, TINT);
    const base = y + 40;
    r.nameLines.forEach((s, k) => put(COL.name.x + CELL_PAD, base + k * ROW_LH, s, BODY, { fill: INK }, COL.name.w - CELL_PAD * 2));
    put(COL.reduced.x + COL.reduced.w / 2, base, r.reduced, BODY, { anchor: 'middle', fill: INK });
    put(COL.qty.x + COL.qty.w - CELL_PAD, base, r.qty, BODY, { anchor: 'end', fill: INK }, COL.qty.w - CELL_PAD * 2);
    put(COL.unit.x + COL.unit.w / 2, base, r.unit, 27, { anchor: 'middle', fill: INK }, COL.unit.w - 12);
    if (r.price !== null) put(COL.price.x + COL.price.w - CELL_PAD, base, priceText(r.price), BODY, { anchor: 'end', fill: r.price < 0 ? NEG : INK }, COL.price.w - CELL_PAD * 2);
    put(COL.rate.x + COL.rate.w / 2, base, r.rate, BODY, { anchor: 'middle', fill: INK });
    if (r.amount !== null) yen(COL.amount.x + COL.amount.w - CELL_PAD, base, r.amount, BODY, COL.amount.w - CELL_PAD * 2);
    y += r.h;
  }
  closeTable();

  // ── 税率ごとの消費税・金額（左）と、小計・消費税・合計（右）。入らなければ、次のページへ ──
  if (y + TOTALS_H > DOC_BOX.bottom) addPage();
  const fy = y;
  put(L + 6, midY(fy, ROW_H, 27), '※は軽減税率対象です。', 27, { fill: INK });
  // 左: 税率区分｜消費税｜金額（税抜）
  const tcol = [{ x: X.B, w: X.D - X.B }, { x: X.D, w: X.F - X.D }, { x: X.F, w: X.H - X.F }];
  ['税率区分', '消費税', '金額（税抜）'].forEach((name, i) => label(tcol[i].x, fy + ROW_H, tcol[i].w, ROW_H, name, 27));
  t.buckets.forEach((b, i) => {
    const top = fy + ROW_H * (2 + i);
    put(tcol[0].x + tcol[0].w / 2, midY(top, ROW_H, BODY), `${b.pct}%対象`, BODY, { anchor: 'middle', fill: INK });
    yen(tcol[1].x + tcol[1].w - CELL_PAD, midY(top, ROW_H, BODY), b.tax, BODY, tcol[1].w - CELL_PAD * 2);
    yen(tcol[2].x + tcol[2].w - CELL_PAD, midY(top, ROW_H, BODY), b.base, BODY, tcol[2].w - CELL_PAD * 2);
    hline(X.B, X.H, top);
  });
  frame(X.B, fy + ROW_H, X.H - X.B, fy + ROW_H * 4);
  vline(X.D, fy + ROW_H, fy + ROW_H * 4);
  vline(X.F, fy + ROW_H, fy + ROW_H * 4);
  // 右: 小計・消費税・合計
  const sums: [string, number][] = [['小計', t.subtotal], ['消費税', t.tax], ['合計', t.total]];
  sums.forEach(([name, v], i) => {
    const top = fy + ROW_H * i;
    label(X.M, top, X.O - X.M, ROW_H, name);
    yen(X.END - CELL_PAD, midY(top, ROW_H, BODY), v, BODY, X.END - X.O - CELL_PAD * 2);
    if (i > 0) hline(X.M, X.END, top);
  });
  frame(X.M, fy, X.END - X.M, fy + ROW_H * 3);
  vline(X.O, fy, fy + ROW_H * 3);
  y = fy + TOTALS_H;

  // ── 備考（見出しのマスと、枠。長ければ、ページをまたぐ） ──
  y += NOTE_GAP;
  // 見出しと、初めの枠（3 行分・または、初めの 2 行）が入らなければ、次のページから始める
  if (y + ROW_H + Math.min(noteBodyH, NOTE_PAD * 2 + 2 * NOTE_LH) > DOC_BOX.bottom) addPage();
  label(L, y, W, ROW_H, '備考');
  frame(L, y, W, y + ROW_H);
  y += ROW_H;
  let i = 0;
  for (;;) {
    const room = Math.floor((DOC_BOX.bottom - y - NOTE_PAD * 2) / NOTE_LH);
    if (room < 1) { addPage(); continue; }
    const take = Math.min(room, noteLines.length - i);
    const last = i + take >= noteLines.length;
    // 終わりの枠は、3 行分より小さくしない（ページに入る範囲で）
    const bottom = Math.min(DOC_BOX.bottom, Math.max(y + NOTE_PAD * 2 + take * NOTE_LH, last ? y + NOTE_MIN_H : 0));
    for (let k = 0; k < take; k++) put(L + NOTE_PAD, y + NOTE_PAD + 29 + k * NOTE_LH, noteLines[i + k], NOTE_SIZE, { fill: INK }, W - NOTE_PAD * 2);
    frame(L, y, W, bottom);
    y = bottom;
    i += take;
    if (last) break;
    addPage();
  }

  // ── 2 ページ以上のとき: ページ番号と、2 ページ目からの頭（どの見積書の続きかが、分かるように） ──
  if (pages.length > 1) {
    pages.forEach((p, n) => {
      page = p;
      put(PAGE_W / 2, 2890, `${n + 1} / ${pages.length}`, 24, { anchor: 'middle', fill: SUB });
      if (n === 0) return;
      put(L, 140, '見積書（続き）', 24, { fill: SUB });
      if (no !== '') put(R, 140, `見積番号：${no}`, 24, { anchor: 'end', fill: SUB }, 900);
      hline(L, R, 160);
    });
  }
  return { pages };
}

/** 書面に出ている文字を、ページごとに、上から順に並べたもの（検査・読み上げ用） */
export function docTexts(doc: QuoteDoc): string[][] {
  return doc.pages.map((p) => [...p.texts].sort((a, b) => a.y - b.y || a.x - b.x).map((t) => t.text));
}
