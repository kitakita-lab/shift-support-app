// 見積書（外部提出用）の計算。Version 7。
//
// 内部の収支（calc.ts の試算・jcos.ts の収支）とは、別のもの。ここで読むのは、相手に出す金額だけ:
//   - JCOS 案件: 請求の条件（人件費・材料費の日額 × 請求する日数、追加の請求）
//   - 汎用の案件: 実施コンテンツの「予定個数 × 参加費」と、固定売上
// 原価・粗利（アルバイト代・材料原価・時給・交通費・会場費・備品費・その他費用・メモ）は、読まない（見積書に、混ざらないように）。
// 見積書は、収支の計算には、使わない（見積書を作っても・直しても、試算・収支の数字は、変わらない）。
import { Content, Project, Quote, QuoteIssuer, QuoteLine, QuoteRounding, QuoteTaxMode } from '../types';
import { cleanFileName } from './figure';
import { defaultJcos, isJcos, jcosDay } from './jcos';
import { compactDate, dayNumber, genId, listDates, num, roundYen } from './util';

/**
 * 持てる数・長さ（文字数）の上限。画面でも、読み込みでも、同じ値を使う（画面で入れられたものが、読み込みで落ちないように）。
 *   - 案件 1 件は、共有データでは 1 つのドキュメント（上限 1MiB）なので、見積書が、際限なく大きくならないようにする
 *   - 書面（A4）の 1 ページ目に、宛先・件名などが、必ず収まるようにする（domain/quoteDoc.ts）
 */
export const QUOTE_LIMITS = {
  /** 案件 1 件に持てる見積書 */
  quotes: 20,
  /** 見積書 1 件の明細の行 */
  lines: 50,
  /** 品名 */
  name: 80,
  /** 単位 */
  unit: 8,
  /** 見積番号 */
  no: 30,
  /** 宛先 */
  toName: 60,
  /** 件名・実施期間・実施場所・有効期限・お支払条件 */
  info: 80,
  /** 備考 */
  note: 1000,
  /** 発行者の情報（住所のほか） */
  issuer: 60,
  /** 発行者の住所 */
  address: 160,
} as const;

export const TAX_MODES: { id: QuoteTaxMode; label: string }[] = [
  { id: 'exclusive', label: '外税（明細は税抜）' },
  { id: 'inclusive', label: '内税（明細は税込）' },
  { id: 'none', label: '消費税を表示しない' },
];
export const ROUNDINGS: { id: QuoteRounding; label: string }[] = [
  { id: 'floor', label: '切り捨て' },
  { id: 'round', label: '四捨五入' },
  { id: 'ceil', label: '切り上げ' },
];
/** 敬称の選択肢（空は、付けない） */
export const TO_SUFFIXES = ['御中', '様', ''] as const;
/** 初めの値 */
export const QUOTE_DEFAULTS = { taxMode: 'exclusive' as QuoteTaxMode, taxRatePct: 10, rounding: 'floor' as QuoteRounding, toSuffix: '御中', validUntil: '発行日より1か月' };

// ── 金額 ─────────────────────────────────────────────────────

/** 明細 1 行の金額 ＝ 数量 × 単価（円未満は四捨五入） */
export function lineAmount(l: Pick<QuoteLine, 'qty' | 'unitPrice'>): number {
  return roundYen(num(l.qty) * num(l.unitPrice));
}

/** 消費税率（%）。0〜100 に収める（読めない値は 0） */
export function taxRate(v: unknown): number {
  return Math.min(100, Math.max(0, num(v)));
}

/**
 * 消費税の、1 円未満の端数の処理。マイナス（値引きが、ほかの行より大きい）のときは、絶対値で丸めて、符号を戻す。
 * 2 進小数の誤差（例: 1000 × 7 ÷ 100 が 70.00000000000001）で 1 円ずれないよう、小数第 6 位でそろえてから丸める
 */
export function roundTax(v: number, rounding: QuoteRounding): number {
  const x = Number(Math.abs(num(v)).toFixed(6));
  const y = rounding === 'ceil' ? Math.ceil(x) : rounding === 'round' ? Math.round(x) : Math.floor(x);
  return v < 0 && y !== 0 ? -y : y;
}

export interface QuoteTotals {
  mode: QuoteTaxMode;
  ratePct: number;
  /** 明細の金額の合計 */
  sum: number;
  /** 税抜の金額（外税: 明細の合計／内税: 明細の合計 − 消費税／表示しない: 明細の合計） */
  subtotal: number;
  /** 消費税（書面ごとに、1 回だけ端数を処理する。表示しないときは 0） */
  tax: number;
  /** 相手に出す合計（外税: 明細の合計 ＋ 消費税／内税・表示しない: 明細の合計） */
  total: number;
}

export function quoteTotals(q: Pick<Quote, 'lines' | 'taxMode' | 'taxRatePct' | 'rounding'>): QuoteTotals {
  const sum = q.lines.reduce((s, l) => s + lineAmount(l), 0);
  const ratePct = taxRate(q.taxRatePct);
  if (q.taxMode === 'none') return { mode: 'none', ratePct, sum, subtotal: sum, tax: 0, total: sum };
  if (q.taxMode === 'inclusive') {
    const tax = roundTax((sum * ratePct) / (100 + ratePct), q.rounding);
    return { mode: 'inclusive', ratePct, sum, subtotal: sum - tax, tax, total: sum };
  }
  const tax = roundTax((sum * ratePct) / 100, q.rounding);
  return { mode: 'exclusive', ratePct, sum, subtotal: sum, tax, total: sum + tax };
}

/** 金額の表記（書面・画面で同じ）。例: ¥123,456／-¥5,000 */
export function money(n: number): string {
  const v = Math.round(num(n));
  return `${v < 0 ? '-' : ''}¥${Math.abs(v).toLocaleString('ja-JP')}`;
}
/** 数量の表記（桁区切り。小数は、入れたとおり） */
export function qtyText(n: number): string {
  const v = num(n);
  return v.toLocaleString('ja-JP', { maximumFractionDigits: 6 });
}
/** 税率の表記（10 → 10%） */
export function rateText(ratePct: number): string {
  return `${Number(taxRate(ratePct).toFixed(4))}%`;
}

// ── 発行者・番号 ─────────────────────────────────────────────

export const emptyIssuer = (): QuoteIssuer => ({ name: '', postal: '', address: '', tel: '', email: '', regNo: '', person: '' });
export const issuerFilled = (i: QuoteIssuer): boolean => Object.values(i).some((v) => typeof v === 'string' && v.trim() !== '');

type HasQuotes = Pick<Project, 'quotes'>;

/**
 * 新しい見積書に引き継ぐ、発行者の情報。すべての案件の見積書のうち、発行者の情報が入っていて、最後に直したもの。無ければ、空。
 * （アプリ全体の設定の入れ物は、持たない。一度入れれば、次からは、入った状態で始まる）
 */
export function latestIssuer(projects: HasQuotes[]): QuoteIssuer {
  let best: Quote | null = null;
  for (const p of projects) {
    for (const q of p.quotes ?? []) {
      if (issuerFilled(q.issuer) && (!best || q.updatedAt > best.updatedAt)) best = q;
    }
  }
  return best ? { ...best.issuer } : emptyIssuer();
}

/**
 * 見積番号の初めの値。「見積日（8 桁）-連番（2 桁〜）」。連番は、すべての案件の見積書のうち、同じ日付のものの、最大 ＋ 1。
 * 番号は、あとから直せる（同じ番号になっても、止めない。2 台で同時に作ると、同じ番号になることがある）
 */
export function nextQuoteNo(projects: HasQuotes[], date: string): string {
  const prefix = compactDate(date);
  if (!prefix) return '';
  let max = 0;
  for (const p of projects) {
    for (const q of p.quotes ?? []) {
      const m = /^(\d{8})-(\d+)$/.exec((q.no ?? '').trim());
      if (m && m[1] === prefix) max = Math.max(max, Number(m[2]));
    }
  }
  return `${prefix}-${String(max + 1).padStart(2, '0')}`;
}

// ── 案件からの下書き ─────────────────────────────────────────

const line = (name: string, qty: number, unit: string, unitPrice: number): QuoteLine => ({ id: genId(), name: name.slice(0, QUOTE_LIMITS.name), qty, unit, unitPrice });

/**
 * 案件の内容から、明細の下書きを作る。相手に出す金額だけを使う（このファイルの冒頭）。金額が 0 になる行は、作らない。
 *   - JCOS 案件: 人件費・材料費（日額 × 請求する日数）、追加の請求（名前と金額の行）
 *   - 汎用の案件: 実施コンテンツ（予定個数 × 参加費）、固定売上（「運営費」1 式）
 * 下書きの合計は、内部の収支の「請求 計」（JCOS）・「売上 計」（汎用）と、同じになる（quote.test.ts で照合している）
 */
export function draftLines(p: Project, contents: Pick<Content, 'id' | 'name' | 'price'>[]): QuoteLine[] {
  const out: QuoteLine[] = [];
  if (isJcos(p)) {
    const terms = { ...defaultJcos(), ...(p.jcos ?? {}) };
    const billDays = listDates(p.startDate, p.endDate).filter((d) => jcosDay(p.jcos, d).billed).length;
    if (billDays > 0 && num(terms.billLaborPerDay) !== 0) out.push(line('人件費', billDays, '日', num(terms.billLaborPerDay)));
    if (billDays > 0 && num(terms.billMaterialPerDay) !== 0) out.push(line('材料費', billDays, '日', num(terms.billMaterialPerDay)));
    for (const o of p.jcos?.extraBillings ?? []) {
      if (num(o.amount) !== 0) out.push(line((o.name ?? '').trim() || '追加の請求', 1, '式', num(o.amount)));
    }
    return out.slice(0, QUOTE_LIMITS.lines);
  }
  for (const pc of p.contents ?? []) {
    const c = contents.find((x) => x.id === pc.contentId);
    const count = num(pc.plannedCount);
    const price = num(pc.priceOverride ?? c?.price);
    if (count > 0 && price !== 0) out.push(line((c?.name ?? '').trim() || '実施コンテンツ', count, '個', price));
  }
  if (num(p.fixedRevenue) !== 0) out.push(line('運営費', 1, '式', num(p.fixedRevenue)));
  return out.slice(0, QUOTE_LIMITS.lines);
}

// ── 作る・複製する ───────────────────────────────────────────

export interface QuoteContext {
  /** 今日（YYYY-MM-DD。端末の日付） */
  today: string;
  /** いまの時刻（ミリ秒） */
  now: number;
  /** すべての案件（見積番号の連番・発行者の情報の引き継ぎに使う） */
  projects: HasQuotes[];
}

/** 新しい見積書。件名・実施期間・実施場所・明細は、案件の内容から入れる（どれも、あとから直せる） */
export function newQuote(
  p: Project, ctx: QuoteContext & { contents: Pick<Content, 'id' | 'name' | 'price'>[]; venueName: string },
): Quote {
  return {
    id: genId(),
    no: nextQuoteNo(ctx.projects, ctx.today),
    date: ctx.today,
    toName: '',
    toSuffix: QUOTE_DEFAULTS.toSuffix,
    title: (p.name ?? '').trim().slice(0, QUOTE_LIMITS.info),
    period: periodJa(p.startDate, p.endDate),
    place: (ctx.venueName ?? '').trim().slice(0, QUOTE_LIMITS.info),
    validUntil: QUOTE_DEFAULTS.validUntil,
    payment: '',
    lines: draftLines(p, ctx.contents),
    taxMode: QUOTE_DEFAULTS.taxMode,
    taxRatePct: QUOTE_DEFAULTS.taxRatePct,
    rounding: QUOTE_DEFAULTS.rounding,
    note: '',
    issuer: latestIssuer(ctx.projects),
    updatedAt: ctx.now,
  };
}

/** 空の明細 1 行 */
export const newLine = (): QuoteLine => line('', 1, '', 0);

/**
 * 見積書を複製する（改訂・似た見積書を作るとき）。番号と見積日は、新しくする。出力の記録は、引き継がない。
 * 明細の行には、新しい ID を付ける
 */
export function duplicateQuote(q: Quote, ctx: QuoteContext): Quote {
  const { issuedAt: _issuedAt, ...rest } = q;
  return {
    ...rest,
    id: genId(),
    no: nextQuoteNo(ctx.projects, ctx.today),
    date: ctx.today,
    lines: q.lines.map((l) => ({ ...l, id: genId() })),
    issuer: { ...q.issuer },
    updatedAt: ctx.now,
  };
}

/** 出力したあとで、内容を直したか（出力した PDF と、いまの内容が違う） */
export const editedAfterIssue = (q: Pick<Quote, 'updatedAt' | 'issuedAt'>): boolean => q.issuedAt != null && q.updatedAt > q.issuedAt;

/**
 * 出す前に、見ておくこと（出力は、止めない。入れ忘れに気づけるように、画面に出す）。
 * 金額の正しさは、ここでは見ない（相手に出す金額は、利用者が決める）
 */
export function quoteChecks(q: Quote): string[] {
  const out: string[] = [];
  if ((q.toName ?? '').trim() === '') out.push('宛先が、入っていません。');
  if (!issuerFilled(q.issuer)) out.push('発行者（自社）の情報が、入っていません（下の「発行者の情報」で入れられます）。');
  if (compactDate(q.date) === '') out.push('見積日が、入っていません。');
  if (q.lines.length === 0) out.push('明細が、ありません。');
  else if (q.lines.some((l) => (l.name ?? '').trim() === '' && lineAmount(l) !== 0)) out.push('品名の入っていない明細があります。');
  return out;
}

// ── 表記 ─────────────────────────────────────────────────────

/** "2026-12-04" → "2026年12月4日"。日付として読めなければ、入っていた文字のまま */
export function dateJa(s: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? '');
  return m ? `${Number(m[1])}年${Number(m[2])}月${Number(m[3])}日` : (s ?? '');
}

const DOW = ['日', '月', '火', '水', '木', '金', '土'];
function ymd(s: string): { y: number; m: number; d: number; dow: string; n: number } | null {
  const hit = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? '');
  const n = dayNumber(s);
  if (!hit || Number.isNaN(n)) return null;
  const [y, m, d] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
  return { y, m, d, dow: DOW[new Date(Date.UTC(y, m - 1, d)).getUTCDay()], n };
}
/**
 * 実施期間の表記（書面用）。例: 2026年11月13日（金）〜11月17日（火）。1 日だけなら、2026年11月13日（金）。
 * 年をまたぐときは、終わりにも年を付ける。日付として読めない・終わりが始まりより前のときは ''（＝書面に出さない）
 */
export function periodJa(start: string, end: string): string {
  const s = ymd(start);
  const e = ymd(end);
  if (!s || !e || e.n < s.n) return '';
  const f = (x: { y: number; m: number; d: number; dow: string }, withYear: boolean) => `${withYear ? `${x.y}年` : ''}${x.m}月${x.d}日（${x.dow}）`;
  return s.n === e.n ? f(s, true) : `${f(s, true)}〜${f(e, e.y !== s.y)}`;
}

/** PDF のファイル名。例: 御見積書_サンプル商事_20261204-01.pdf（宛先・番号が空なら、その部分は入れない） */
export function quoteFileName(q: Pick<Quote, 'toName' | 'no'>): string {
  const parts = ['御見積書', q.toName, q.no].map((t) => cleanFileName((t ?? '').slice(0, 60))).filter((t) => t !== '');
  return `${parts.join('_')}.pdf`;
}

// ── 読み込み（保存されたデータを、アプリの形に整える） ───────────────

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
const finite = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

function hydrateIssuer(raw: unknown): QuoteIssuer {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const T = QUOTE_LIMITS.issuer;
  return {
    name: text(r.name, T), postal: text(r.postal, T), address: text(r.address, QUOTE_LIMITS.address),
    tel: text(r.tel, T), email: text(r.email, T), regNo: text(r.regNo, T), person: text(r.person, T),
  };
}

/**
 * 保存された見積書を、形の正しいものだけにする（バックアップ・共有データ・以前の版から来たものを、そのまま信じない）。
 * 配列でなければ undefined（＝項目ごと外す）。ID の無いもの・形の違うものは、外す。数・長さは、上限（QUOTE_LIMITS）に収める
 */
export function hydrateQuotes(raw: unknown): Quote[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: Quote[] = [];
  const seen = new Set<string>();
  for (const v of raw) {
    if (out.length >= QUOTE_LIMITS.quotes) break;
    if (!v || typeof v !== 'object') continue;
    const r = v as Record<string, unknown>;
    if (typeof r.id !== 'string' || r.id === '' || seen.has(r.id)) continue;
    seen.add(r.id);
    const T = QUOTE_LIMITS.info;
    const lines: QuoteLine[] = [];
    const lineIds = new Set<string>();
    for (const lv of Array.isArray(r.lines) ? r.lines : []) {
      if (lines.length >= QUOTE_LIMITS.lines) break;
      if (!lv || typeof lv !== 'object') continue;
      const l = lv as Record<string, unknown>;
      // 行の ID が無い・重なっているときは、付け直す（行そのものは、落とさない）
      const id = typeof l.id === 'string' && l.id !== '' && !lineIds.has(l.id) ? l.id : genId();
      lineIds.add(id);
      lines.push({ id, name: text(l.name, QUOTE_LIMITS.name), qty: finite(l.qty, 0), unit: text(l.unit, QUOTE_LIMITS.unit), unitPrice: finite(l.unitPrice, 0) });
    }
    const q: Quote = {
      id: r.id,
      no: text(r.no, QUOTE_LIMITS.no),
      date: text(r.date, 10),
      toName: text(r.toName, QUOTE_LIMITS.toName),
      toSuffix: text(r.toSuffix, 10),
      title: text(r.title, T),
      period: text(r.period, T),
      place: text(r.place, T),
      validUntil: text(r.validUntil, T),
      payment: text(r.payment, T),
      lines,
      taxMode: r.taxMode === 'inclusive' || r.taxMode === 'none' ? r.taxMode : 'exclusive',
      taxRatePct: taxRate(finite(r.taxRatePct, QUOTE_DEFAULTS.taxRatePct)),
      rounding: r.rounding === 'round' || r.rounding === 'ceil' ? r.rounding : 'floor',
      note: text(r.note, QUOTE_LIMITS.note),
      issuer: hydrateIssuer(r.issuer),
      updatedAt: finite(r.updatedAt, 0),
    };
    if (typeof r.issuedAt === 'number' && Number.isFinite(r.issuedAt)) q.issuedAt = r.issuedAt;
    out.push(q);
  }
  return out;
}
