// 見積書の書面（A4 縦）の割り付け。Version 7。
//
// 見積書（Quote）から、ページごとの「塗り・線・文字」の一覧を作る（純関数。画面にも、ブラウザにも、頼らない）。
// 画面の下見と、PDF の出力は、同じ一覧を、同じ部品（components/QuoteSvg.tsx）で描く（見たままが、出る）。
//   - 単位は 0.1mm（A4 縦 ＝ 2100 × 2970）。文字の y は、文字の下の線（ベースライン）
//   - 文字の幅は、ここでは測れないので、広めに見積もる（textWidth）。折り返しは、見積もった幅で決める
//   - 明細・合計・備考が 1 ページに収まらなければ、次のページへ続ける（表の見出しは、ページごとに出す）
// ここで読むのは、見積書に入っている項目だけ（案件・マスタ・内部の収支は、渡されない）。
import { Quote } from '../types';
import { dateJa, lineAmount, money, qtyText, quoteTotals, rateText } from './quote';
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

// ── 色・寸法 ─────────────────────────────────────────────────
const INK = '#111111';
const SUB = '#444444';
const RULE = '#333333';
const HAIR = '#aaaaaa';
const SHADE = '#eef0f2';

/** 内容の左端・右端・下端。2 ページ目からの上端 */
export const DOC_BOX = { left: 180, right: 1920, top: 200, bottom: 2790 } as const;
const L = DOC_BOX.left;
const R = DOC_BOX.right;
const W = R - L;
/** 1 ページ目の、左の欄（宛先・件名など）の右端と、右の欄（発行者）の左端 */
const LEFT_END = 1050;
const RIGHT_START = 1140;

/** 明細の表の列（幅の合計 ＝ 内容の幅） */
const COL = { no: 90, name: 830, qty: 180, unit: 130, price: 240, amount: 270 } as const;
const X = {
  no: L,
  name: L + COL.no,
  qty: L + COL.no + COL.name,
  unit: L + COL.no + COL.name + COL.qty,
  price: L + COL.no + COL.name + COL.qty + COL.unit,
  amount: L + COL.no + COL.name + COL.qty + COL.unit + COL.price,
} as const;
const HEAD_H = 62;
const ROW_H = 58;
const ROW_LH = 42;
const CELL_PAD = 18;
const BODY = 30;
const NOTE_SIZE = 27;
const NOTE_LH = 40;
const NOTE_PAD = 22;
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
    if (c >= 0x30 && c <= 0x39) return 0.62;
    if ('MW@%mw'.includes(ch)) return 0.95;
    if (c >= 0x41 && c <= 0x5a) return 0.74;
    if (c >= 0x61 && c <= 0x7a) return 0.6;
    if (",.:;'!|il".includes(ch)) return 0.35;
    return 0.62;
  }
  if (c <= 0xff) return 0.62;                                   // ¥ など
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
        if (NO_START.has(ch) && line.length > 1) {
          carry = [line.pop()!];
        } else if (isWord(ch) && isWord(line[line.length - 1])) {
          let k = line.length;
          while (k > 0 && isWord(line[k - 1])) k--;
          if (k > 0) carry = line.splice(k);
        }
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

/** 表の中の数（桁区切り。小数は、入れたとおり）。円の記号は、付けない（合計の欄だけに付ける） */
const cellNumber = (n: number): string => num(n).toLocaleString('ja-JP', { maximumFractionDigits: 6 });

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
  const hline = (x1: number, x2: number, yy: number, w: number, stroke: string) => page.lines.push({ x1, y1: yy, x2, y2: yy, w, stroke });
  const vline = (x: number, y1: number, y2: number, w: number, stroke: string) => page.lines.push({ x1: x, y1, x2: x, y2, w, stroke });
  const shade = (x: number, yy: number, w: number, h: number) => page.rects.push({ x, y: yy, w, h, fill: SHADE });
  const frame = (x: number, top: number, w: number, bottom: number, sw: number, stroke: string) => {
    hline(x, x + w, top, sw, stroke);
    hline(x, x + w, bottom, sw, stroke);
    vline(x, top, bottom, sw, stroke);
    vline(x + w, top, bottom, sw, stroke);
  };

  // ── 1 ページ目の頭: 表題・番号と日付・宛先・件名など・合計・発行者 ──
  addPage();
  put(PAGE_W / 2 + 10, 262, '御見積書', 76, { bold: true, anchor: 'middle', spacing: 20, fill: INK });
  hline(L, R, 300, 4, RULE);

  let metaY = 372;
  const date = oneLine(q.date);
  for (const m of [no ? `見積番号：${no}` : '', date ? `見積日：${dateJa(date)}` : '']) {
    if (m === '') continue;
    put(R, metaY, m, 27, { anchor: 'end', fill: INK }, R - RIGHT_START);
    metaY += 42;
  }

  // 左の欄: 宛先（敬称）
  const leftW = LEFT_END - L;
  const toName = oneLine(q.toName);
  const suffix = oneLine(q.toSuffix);
  // 宛先が空のあいだは、敬称も出さない（「御中」だけが残った書面にしない）
  const to = toName === '' ? '' : [toName, suffix].filter((s) => s !== '').join('　');
  let ly = 404;
  if (to !== '') {
    const lines = wrapText(to, leftW - 12, 46, 4);
    lines.forEach((s, i) => put(L + 6, ly + i * 62, s, 46, { bold: true, fill: INK }, leftW - 12));
    ly += (lines.length - 1) * 62 + 22;
    hline(L, LEFT_END, ly, 3, RULE);
  } else {
    ly += 22;
  }
  ly += 60;
  put(L + 6, ly, '下記のとおり、御見積り申し上げます。', 27, { fill: SUB });

  // 左の欄: 件名・実施期間・実施場所・有効期限・お支払条件（入っているものだけ）
  const infos: [string, string][] = ([
    ['件名', q.title], ['実施期間', q.period], ['実施場所', q.place], ['有効期限', q.validUntil], ['お支払条件', q.payment],
  ] as [string, string][]).map(([k, v]) => [k, oneLine(v)] as [string, string]).filter(([, v]) => v !== '');
  let top = ly + 34;
  if (infos.length > 0) hline(L, LEFT_END, top, 2, RULE);
  for (const [label, value] of infos) {
    const lines = wrapText(value, LEFT_END - (L + 196) - 8, 29, 4);
    const h = lines.length * ROW_LH + 20;
    put(L + 6, top + 39, label, 25, { fill: SUB });
    lines.forEach((s, i) => put(L + 196, top + 39 + i * ROW_LH, s, 29, { fill: INK }, LEFT_END - (L + 196) - 8));
    top += h;
    hline(L, LEFT_END, top, 2, HAIR);
  }

  // 左の欄: 御見積金額（相手に出す合計）
  top += 34;
  const BOX_H = 124;
  const LABEL_W = 300;
  shade(L, top, LABEL_W, BOX_H);
  if (t.mode === 'none') {
    put(L + LABEL_W / 2, midY(top, BOX_H, 30), '御見積金額', 30, { bold: true, anchor: 'middle', fill: INK });
  } else {
    put(L + LABEL_W / 2, top + 58, '御見積金額', 30, { bold: true, anchor: 'middle', fill: INK });
    put(L + LABEL_W / 2, top + 96, '（税込）', 24, { anchor: 'middle', fill: SUB });
  }
  put(LEFT_END - 30, top + 86, money(t.total), 66, { bold: true, anchor: 'end', fill: INK }, leftW - LABEL_W - 60);
  frame(L, top, leftW, top + BOX_H, 4, RULE);
  vline(L + LABEL_W, top, top + BOX_H, 2, RULE);
  const leftBottom = top + BOX_H;

  // 右の欄: 発行者（入っている項目だけ）
  const rightW = R - RIGHT_START;
  let ry = Math.max(500, metaY + 44);
  const issuer = q.issuer ?? { name: '', postal: '', address: '', tel: '', email: '', regNo: '', person: '' };
  const issuerName = oneLine(issuer.name);
  if (issuerName !== '') {
    const lines = wrapText(issuerName, rightW, 36, 3);
    lines.forEach((s, i) => put(RIGHT_START, ry + i * 50, s, 36, { bold: true, fill: INK }, rightW));
    ry += lines.length * 50 + 6;
  }
  const postal = oneLine(issuer.postal);
  const small: [string, number][] = [
    [postal === '' ? '' : postal.startsWith('〒') ? postal : `〒${postal}`, 1],
    [multiLine(issuer.address), 6],
    [oneLine(issuer.tel) === '' ? '' : `TEL：${oneLine(issuer.tel)}`, 2],
    [oneLine(issuer.email), 2],
    [oneLine(issuer.regNo) === '' ? '' : `登録番号：${oneLine(issuer.regNo)}`, 2],
    [oneLine(issuer.person) === '' ? '' : `担当：${oneLine(issuer.person)}`, 2],
  ];
  for (const [value, max] of small) {
    if (value === '') continue;
    for (const s of wrapText(value, rightW, 27, max)) {
      put(RIGHT_START, ry, s, 27, { fill: INK }, rightW);
      ry += 41;
    }
  }
  const rightBottom = ry - 41 + 12;

  y = Math.max(leftBottom, rightBottom) + 64;

  // ── 明細の表 ──
  // 数量も単価も 0 の行は、品名だけを出す（見出し・注記の行として使える）。番号は、金額のある行だけに振る
  let seq = 0;
  const rows = (q.lines ?? []).map((l) => {
    const note = num(l.qty) === 0 && num(l.unitPrice) === 0;
    const nameLines = wrapText(oneLine(l.name), COL.name - CELL_PAD * 2, BODY, 12);
    return {
      no: note ? '' : String(++seq),
      nameLines,
      qty: note ? '' : qtyText(l.qty),
      unit: note ? '' : oneLine(l.unit),
      price: note ? '' : cellNumber(l.unitPrice),
      amount: note ? '' : cellNumber(lineAmount(l)),
      h: Math.max(ROW_H, nameLines.length * ROW_LH + 16),
    };
  });
  if (rows.length === 0) rows.push({ no: '', nameLines: [''], qty: '', unit: '', price: '', amount: '', h: ROW_H });

  let tableTop = y;
  const startTable = () => {
    tableTop = y;
    shade(L, y, W, HEAD_H);
    const head: [string, number, number][] = [['No.', X.no, COL.no], ['品名', X.name, COL.name], ['数量', X.qty, COL.qty], ['単位', X.unit, COL.unit], ['単価', X.price, COL.price], ['金額', X.amount, COL.amount]];
    for (const [label, x, w] of head) put(x + w / 2, midY(y, HEAD_H, 27), label, 27, { bold: true, anchor: 'middle', fill: INK });
    y += HEAD_H;
    hline(L, R, y, 2, RULE);
  };
  const closeTable = () => {
    for (const x of [X.name, X.qty, X.unit, X.price, X.amount]) vline(x, tableTop, y, 2, HAIR);
    frame(L, tableTop, W, y, 4, RULE);
  };
  // 表の見出しと、初めの行が入らなければ、次のページから始める
  if (y + HEAD_H + rows[0].h > DOC_BOX.bottom) addPage();
  startTable();
  rows.forEach((r, i) => {
    if (y + r.h > DOC_BOX.bottom) {
      closeTable();
      addPage();
      startTable();
    } else if (i > 0) {
      hline(L, R, y, 2, HAIR);
    }
    const base = y + 40;
    put(X.no + COL.no / 2, base, r.no, 26, { anchor: 'middle', fill: SUB }, COL.no - 16);
    r.nameLines.forEach((s, k) => put(X.name + CELL_PAD, base + k * ROW_LH, s, BODY, { fill: INK }, COL.name - CELL_PAD * 2));
    put(X.qty + COL.qty - CELL_PAD, base, r.qty, BODY, { anchor: 'end', fill: INK }, COL.qty - CELL_PAD * 2);
    put(X.unit + COL.unit / 2, base, r.unit, 27, { anchor: 'middle', fill: INK }, COL.unit - 16);
    put(X.price + COL.price - CELL_PAD, base, r.price, BODY, { anchor: 'end', fill: INK }, COL.price - CELL_PAD * 2);
    put(X.amount + COL.amount - CELL_PAD, base, r.amount, BODY, { anchor: 'end', fill: INK }, COL.amount - CELL_PAD * 2);
    y += r.h;
  });
  closeTable();

  // ── 合計（表の右下に続ける。入らなければ、次のページへ） ──
  const rate = rateText(t.ratePct);
  const totals: { label: string; value: string; bold?: boolean }[] =
    t.mode === 'exclusive' ? [{ label: '小計', value: money(t.subtotal) }, { label: `消費税（${rate}）`, value: money(t.tax) }, { label: '合計', value: money(t.total), bold: true }]
    : t.mode === 'inclusive' ? [{ label: '合計（税込）', value: money(t.total), bold: true }, { label: `うち消費税（${rate}）`, value: money(t.tax) }]
    : [{ label: '合計', value: money(t.total), bold: true }];
  if (y + totals.length * ROW_H > DOC_BOX.bottom) addPage();
  const totalsTop = y;
  const TX = X.unit;                // 合計の欄の左端（単位の列から）
  const labelW = X.amount - TX;
  shade(TX, y, labelW, totals.length * ROW_H);
  totals.forEach((row, i) => {
    if (i > 0) hline(TX, R, y, 2, HAIR);
    put(TX + labelW / 2, midY(y, ROW_H, 27), row.label, 27, { anchor: 'middle', fill: INK, bold: row.bold }, labelW - 16);
    put(R - CELL_PAD, midY(y, ROW_H, BODY), row.value, BODY, { anchor: 'end', fill: INK, bold: row.bold }, COL.amount - CELL_PAD * 2);
    y += ROW_H;
  });
  vline(X.amount, totalsTop, y, 2, HAIR);
  frame(TX, totalsTop, R - TX, y, 4, RULE);

  // ── 備考（長ければ、ページをまたぐ） ──
  const note = multiLine(q.note);
  if (note !== '') {
    const lines = wrapText(note, W - NOTE_PAD * 2, NOTE_SIZE, NOTE_MAX_LINES);
    y += 56;
    // 見出しと、初めの 2 行が入らなければ、次のページから始める
    if (y + 42 + NOTE_PAD * 2 + Math.min(2, lines.length) * NOTE_LH > DOC_BOX.bottom) addPage();
    put(L, y + 27, '備考', 27, { bold: true, fill: INK });
    y += 42;
    let i = 0;
    while (i < lines.length) {
      const room = Math.floor((DOC_BOX.bottom - y - NOTE_PAD * 2) / NOTE_LH);
      if (room < 1) { addPage(); continue; }
      const take = Math.min(room, lines.length - i);
      const bottom = y + NOTE_PAD * 2 + take * NOTE_LH;
      for (let k = 0; k < take; k++) put(L + NOTE_PAD, y + NOTE_PAD + 29 + k * NOTE_LH, lines[i + k], NOTE_SIZE, { fill: INK }, W - NOTE_PAD * 2);
      frame(L, y, W, bottom, 2, HAIR);
      y = bottom;
      i += take;
      if (i < lines.length) addPage();
    }
  }

  // ── 2 ページ以上のとき: ページ番号と、2 ページ目からの頭（どの見積書の続きかが、分かるように） ──
  if (pages.length > 1) {
    pages.forEach((p, i) => {
      page = p;
      put(PAGE_W / 2, 2880, `${i + 1} / ${pages.length}`, 24, { anchor: 'middle', fill: SUB });
      if (i === 0) return;
      put(L, 140, '御見積書（続き）', 24, { fill: SUB });
      if (no !== '') put(R, 140, `見積番号：${no}`, 24, { anchor: 'end', fill: SUB }, 900);
      hline(L, R, 160, 2, HAIR);
    });
  }
  return { pages };
}

/** 書面に出ている文字を、ページごとに、上から順に並べたもの（検査・読み上げ用） */
export function docTexts(doc: QuoteDoc): string[][] {
  return doc.pages.map((p) => [...p.texts].sort((a, b) => a.y - b.y || a.x - b.x).map((t) => t.text));
}
