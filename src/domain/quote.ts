// 見積書（外部提出用）の計算。Version 7。
//
// 書式・項目・計算は、オーナーが使っている見積書（Excel）に合わせている（オーナーの指示 2026-12-03）:
//   - 明細は、税抜。行ごとに税率（10%・軽減税率の 8%）を持つ
//   - 消費税は、税率ごとに、税抜の合計に掛けて、1 円未満を四捨五入する（書面 1 枚につき、税率ごとに 1 回）
//   - 合計（税込）＝ 小計（税抜）＋ 消費税
// 内部の収支（calc.ts の試算・jcos.ts の収支）とは、別のもの。ここで読むのは、相手に出す条件だけ:
//   会場名・会期・請求の条件（請求する日・人件費と材料費の日額・追加の請求）。
// 原価・粗利（アルバイト代・実際に配置した人数・材料原価・時給・交通費・会場費・備品費・その他費用・メモ）は、読まない（見積書に、混ざらないように）。
// 見積書は、収支の計算には、使わない（見積書を作っても・直しても、試算・収支の数字は、変わらない）。
import { AppData, Project, Quote, QuoteIssuer, QuoteLine } from '../types';
import { cleanFileName } from './figure';
import { isJcos, jcosDay } from './jcos';
import { dayNumber, genId, listDates, num } from './util';

/**
 * 持てる数・長さ（文字数）の上限。画面でも、読み込みでも、同じ値を使う（画面で入れられたものが、読み込みで落ちないように）。
 * 案件 1 件は、共有データでは 1 つのドキュメント（上限 1MiB）なので、見積書が、際限なく大きくならないようにする
 */
export const QUOTE_LIMITS = {
  /** 案件 1 件に持てる見積書 */
  quotes: 20,
  /** 見積書の入れ物（案件を使わずに作った見積書）に持てる見積書 */
  boxQuotes: 40,
  /** 見積書 1 件の明細の行（見出しの行を含む） */
  lines: 50,
  /** 内容 */
  name: 80,
  /** 単位 */
  unit: 8,
  /** 見積番号 */
  no: 20,
  /** 取引先（宛先） */
  toName: 60,
  /** 支払条件 */
  info: 60,
  /** 備考 */
  note: 1000,
  /** 発行者の情報（住所のほか） */
  issuer: 60,
  /** 発行者の住所 */
  address: 100,
  /** 見積書 1 件の、元にした案件 */
  sources: 20,
} as const;

/** 税率（%）。10 ＝ 標準、8 ＝ 軽減税率 */
export const TAX_RATES = [10, 8] as const;
export type TaxPct = (typeof TAX_RATES)[number];
/** 敬称の選択肢（空は、付けない） */
export const TO_SUFFIXES = ['御中', '様', ''] as const;
/** 初めの値（オーナーの指示 2026-12-03。どれも、見積書ごとに直せる） */
export const QUOTE_DEFAULTS = {
  /** 発行者 */
  issuerName: 'きたきた',
  toSuffix: '御中',
  /** 支払条件 */
  payment: '月末締め翌月末払い',
  /** 人件費の単価（税抜・1 名 1 日） */
  laborUnitPrice: 30000,
  laborUnit: '名',
  taxPct: 10 as TaxPct,
  /** 見積番号の桁数（0 で埋める） */
  noDigits: 7,
} as const;

// ── 金額 ─────────────────────────────────────────────────────

/** 1 円未満の四捨五入。マイナスは、絶対値で丸めて、符号を戻す。2 進小数の誤差で 1 円ずれないよう、小数第 6 位でそろえてから丸める */
function roundHalfUp(v: number): number {
  if (!Number.isFinite(v)) return 0;
  const y = Math.round(Number(Math.abs(v).toFixed(6)));
  return v < 0 && y !== 0 ? -y : y;
}

/** 行の税率（8 のときだけ、軽減税率。ほかは、10） */
export const taxPctOf = (l: Pick<QuoteLine, 'taxPct'>): TaxPct => (l.taxPct === 8 ? 8 : 10);

/** 明細 1 行の金額（税抜）＝ 数量 × 単価（円未満は四捨五入）。見出しの行は 0 */
export function lineAmount(l: Pick<QuoteLine, 'qty' | 'unitPrice' | 'kind'>): number {
  return l.kind === 'heading' ? 0 : roundHalfUp(num(l.qty) * num(l.unitPrice));
}

/** 消費税の、1 円未満の四捨五入（添付の見積書の注意事項「消費税は、算出時に小数点第一位を四捨五入」） */
export const roundTax = (v: number): number => roundHalfUp(num(v));

/** 税率ごとの、金額（税抜）と消費税 */
export interface TaxBucket { pct: TaxPct; base: number; tax: number }
export interface QuoteTotals {
  /** 小計（税抜）＝ 税率ごとの金額（税抜）の合計 */
  subtotal: number;
  /** 税率ごと（10%・8% の順。対象の行が無い税率も、0 円で入る） */
  buckets: TaxBucket[];
  /** 消費税 ＝ 税率ごとの消費税の合計 */
  tax: number;
  /** 合計（税込）＝ 小計 ＋ 消費税 */
  total: number;
}

export function quoteTotals(q: Pick<Quote, 'lines'>): QuoteTotals {
  const base: Record<TaxPct, number> = { 10: 0, 8: 0 };
  for (const l of q.lines ?? []) {
    if (l.kind !== 'heading') base[taxPctOf(l)] += lineAmount(l);
  }
  const buckets = TAX_RATES.map((pct) => ({ pct, base: base[pct], tax: roundTax((base[pct] * pct) / 100) }));
  const subtotal = buckets.reduce((s, b) => s + b.base, 0);
  const tax = buckets.reduce((s, b) => s + b.tax, 0);
  return { subtotal, buckets, tax, total: subtotal + tax };
}

/** 金額の表記（書面・画面で同じ。添付の書式と同じ並び）。例: ¥123,456／¥-5,000 */
export function money(n: number): string {
  const v = Math.round(num(n));
  return `¥${v < 0 ? '-' : ''}${Math.abs(v).toLocaleString('ja-JP')}`;
}
/**
 * 単価の表記。円未満のある単価は、入れたとおりに出す（丸めて出すと、書面の「数量 × 単価」が、金額と合わなくなる）。例: ¥12.5
 */
export function priceText(n: number): string {
  const v = num(n);
  if (Number.isInteger(v)) return money(v);
  return `¥${v < 0 ? '-' : ''}${Math.abs(v).toLocaleString('ja-JP', { maximumFractionDigits: 6 })}`;
}
/** 数量の表記（桁区切り。小数は、入れたとおり） */
export function qtyText(n: number): string {
  return num(n).toLocaleString('ja-JP', { maximumFractionDigits: 6 });
}

// ── 見積書の置き場所 ─────────────────────────────────────────
// 見積書は、案件の中に持つ（Project.quotes）。案件を使わずに作った見積書は、「見積書の入れ物」に持つ。
// 入れ物は、ID が決まった頭で始まる、特別な案件（保存・同期の仕組みからは、ふつうの案件。画面の案件一覧・試算・日報には、出さない）。
// 新しい保存先（Firestore のコレクション）を足さずに、案件に付かない見積書を持つための形。

/**
 * 見積書の入れ物の ID の頭。入れ物ごとに、後ろに、乱数を付ける（newQuoteBoxId）。
 * 決まった 1 つの ID にしない理由: 共有データでは、案件を「作る」書き込みは、同じ ID のものを、丸ごと置き換える。
 * 入れ物がまだ届いていない端末（圏外・つないだ直後）が、同じ ID で入れ物を作ると、ほかの端末で作った見積書が、すべて消える。
 * 入れ物は、いくつあってもよい（どれも、案件の画面には出さない。見積書の一覧には、すべての中身を並べる）
 */
export const QUOTE_BOX_ID = 'kkl-quote-box';
export const QUOTE_BOX_NAME = '見積書（案件なし）';
export const isQuoteBoxId = (id: string): boolean => id === QUOTE_BOX_ID || id.startsWith(`${QUOTE_BOX_ID}-`);
export const isQuoteBox = (p: Pick<Project, 'id'>): boolean => isQuoteBoxId(p.id);
export const newQuoteBoxId = (): string => `${QUOTE_BOX_ID}-${genId()}`;
/** 案件の画面（一覧・試算・日報・マスタ）に渡すデータ: 見積書の入れ物を、外したもの */
export function withoutQuoteBox(d: AppData): AppData {
  return d.projects.some(isQuoteBox) ? { ...d, projects: d.projects.filter((p) => !isQuoteBox(p)) } : d;
}
/** 置き場所ごとの、持てる見積書の数 */
export const quoteCap = (holderId: string): number => (isQuoteBoxId(holderId) ? QUOTE_LIMITS.boxQuotes : QUOTE_LIMITS.quotes);

type HasQuotes = Pick<Project, 'id' | 'quotes'>;
/** 見積書と、その置き場所（案件の ID。案件を使わずに作ったものは、入れ物の ID） */
export interface QuoteRef { quote: Quote; holderId: string }

/** すべての見積書（新しい順: 見積日 → 見積番号 → 最後に直した日時） */
export function allQuotes(projects: HasQuotes[]): QuoteRef[] {
  const out: QuoteRef[] = [];
  for (const p of projects) for (const quote of p.quotes ?? []) out.push({ quote, holderId: p.id });
  return out.sort((a, b) =>
    (b.quote.date ?? '').localeCompare(a.quote.date ?? '') || (b.quote.no ?? '').localeCompare(a.quote.no ?? '') || (b.quote.updatedAt || 0) - (a.quote.updatedAt || 0));
}

/** その案件の見積書（その案件に置いてあるもの・その案件を元にしたもの） */
export function quotesOfProject(refs: QuoteRef[], projectId: string): QuoteRef[] {
  return refs.filter((r) => r.holderId === projectId || (r.quote.projectIds ?? []).includes(projectId));
}

// ── 発行者・取引先・番号 ─────────────────────────────────────

const filled = (v: unknown): boolean => typeof v === 'string' && v.trim() !== '';
export const emptyIssuer = (): QuoteIssuer => ({ name: QUOTE_DEFAULTS.issuerName, postal: '', address: '', tel: '', email: '' });
/** 発行者の、住所・連絡先が、どれか入っているか */
export const issuerContactFilled = (i: QuoteIssuer): boolean => [i.postal, i.address, i.tel, i.email].some(filled);

const byNewest = (quotes: Quote[]): Quote[] => [...quotes].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

/**
 * 新しい見積書に引き継ぐ、発行者の情報。住所・連絡先の入っている見積書のうち、最後に直したもの。
 * 無ければ、名前の入っている見積書のうち、最後に直したもの。それも無ければ、初めの値（名前だけ）。
 * （アプリ全体の設定の入れ物は、持たない。一度入れれば、次からは、入った状態で始まる。
 *   住所・連絡先を入れる前に作った、古い見積書を、あとから直しても、登録した住所・連絡先は、引き継がれる）
 */
export function latestIssuer(quotes: Quote[]): QuoteIssuer {
  const sorted = byNewest(quotes).filter((q) => !!q.issuer);
  const hit = sorted.find((q) => issuerContactFilled(q.issuer)) ?? sorted.find((q) => filled(q.issuer.name));
  return hit ? { ...hit.issuer } : emptyIssuer();
}

export interface QuoteClient { toName: string; toSuffix: string }
/** これまでの見積書の取引先（名前ごとに 1 つ。最後に直したものが先）。新しい見積書の初めの値・選ぶ欄に使う */
export function pastClients(quotes: Quote[], max = 8): QuoteClient[] {
  const out: QuoteClient[] = [];
  const seen = new Set<string>();
  for (const q of byNewest(quotes)) {
    const toName = (q.toName ?? '').trim();
    if (toName === '' || seen.has(toName)) continue;
    seen.add(toName);
    out.push({ toName, toSuffix: q.toSuffix ?? '' });
    if (out.length >= max) break;
  }
  return out;
}

/**
 * 見積番号の初めの値。7 桁の通し番号（0 で埋める）。これまでの見積書の、数字だけの番号の、最大 ＋ 1。
 * 番号は、あとから直せる（同じ番号になっても、止めない。2 台で同時に作ると、同じ番号になることがある）
 */
export function nextQuoteNo(quotes: Pick<Quote, 'no'>[]): string {
  let max = 0;
  for (const q of quotes) {
    const m = /^\d{1,12}$/.exec((q.no ?? '').trim());
    if (m) max = Math.max(max, Number(m[0]));
  }
  return String(max + 1).padStart(QUOTE_DEFAULTS.noDigits, '0');
}

// ── 日付 ─────────────────────────────────────────────────────

const isDate = (s: unknown): s is string => typeof s === 'string' && !Number.isNaN(dayNumber(s));
/** "2026-03-05" → "2026/03/05"。日付として読めなければ、入っていた文字のまま */
export const dateSlash = (s: string): string => (isDate(s) ? s.replace(/-/g, '/') : (s ?? ''));

/** その日の、翌月の末日（有効期限の初めの値）。日付として読めなければ '' */
export function endOfNextMonth(date: string): string {
  if (!isDate(date)) return '';
  const [y, m] = date.split('-').map(Number);
  const d = new Date(Date.UTC(y, m + 1, 0));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

// ── 案件（会場・会期）からの明細 ─────────────────────────────

const cut = (s: string, max: number): string => {
  const t = s.slice(0, max);
  // 絵文字などの途中で切れたときは、半分だけ残った 1 文字を落とす
  return /[\ud800-\udbff]$/.test(t) ? t.slice(0, -1) : t;
};
const line = (name: string, qty: number, unit: string, unitPrice: number): QuoteLine =>
  ({ id: genId(), name: cut(name, QUOTE_LIMITS.name), qty, unit, unitPrice, taxPct: QUOTE_DEFAULTS.taxPct });
const heading = (name: string): QuoteLine => ({ id: genId(), kind: 'heading', name: cut(name, QUOTE_LIMITS.name), qty: 0, unit: '', unitPrice: 0, taxPct: QUOTE_DEFAULTS.taxPct });

type SectionSource = Pick<Project, 'name' | 'startDate' | 'endDate' | 'jcos'>;

/** 見出しの行の文。例: （2026/03/06-2026/03/10）：会場名。1 日だけなら（2026/03/06）：会場名 */
export function sectionTitle(p: Pick<Project, 'name' | 'startDate' | 'endDate'>, venueName: string): string {
  const dates = listDates(p.startDate, p.endDate);
  const period = dates.length === 0 ? '' : dates.length === 1 ? `（${dateSlash(p.startDate)}）` : `（${dateSlash(p.startDate)}-${dateSlash(p.endDate)}）`;
  const place = (venueName ?? '').trim() || (p.name ?? '').trim();
  return period !== '' && place !== '' ? `${period}：${place}` : period || place || '（会場・会期が、入っていません）';
}

/**
 * 案件 1 件（1 つの会場・会期）の明細。添付の見積書と同じ並び:
 *   見出し（会期：会場名）／材料費（予算分）／材料費（予備費）／人件費（日付）× 請求する日／そのほかの追加の請求
 * 初めの値は、案件の請求の条件から取る（JCOS の収支を使っている案件）。どれも、見積書の上で直せる:
 *   - 材料費（予算分）＝ 材料費の日額 × 請求する日数
 *   - 材料費（予備費）＝ 追加の請求のうち、名前に「予備」が入っているものの合計（無ければ 0 円。使わなければ、行を削除する）
 *   - 人件費 ＝ 請求する日ごとに 1 行。人件費の日額 ÷ 30,000 円が、きりのよい人数なら「その人数 × 30,000 円」。
 *     ほか（45,000 円・0 円 など）は「1 名 × その日額」（どちらでも、作った直後の小計は、案件の請求の条件と、同じになる）
 * 請求する人数は、実際に配置したアルバイトの人数（JcosDay.partTimers）とは、別のもの（こちらは、読まない）。
 * JCOS の収支を使っていない案件は、会期のすべての日に 1 名、材料費は 0 円から始める。
 */
export function projectSection(p: SectionSource, venueName: string): QuoteLine[] {
  const terms = isJcos(p) ? p.jcos : undefined;
  const dates = listDates(p.startDate, p.endDate).filter((d) => !terms || jcosDay(terms, d).billed);
  const extras = (terms?.extraBillings ?? []).filter((o) => num(o.amount) !== 0);
  const isReserve = (o: { name: string }) => (o.name ?? '').includes('予備');
  const reserve = extras.filter(isReserve).reduce((s, o) => s + num(o.amount), 0);
  const daily = terms ? num(terms.billLaborPerDay) : QUOTE_DEFAULTS.laborUnitPrice;
  const perDay = daily / QUOTE_DEFAULTS.laborUnitPrice;
  const [heads, laborPrice] = Number.isInteger(perDay) && perDay >= 1 ? [perDay, QUOTE_DEFAULTS.laborUnitPrice] : [1, roundHalfUp(daily)];
  return [
    heading(sectionTitle(p, venueName)),
    line('材料費（予算分）', 1, '式', terms ? roundHalfUp(num(terms.billMaterialPerDay) * dates.length) : 0),
    line('材料費（予備費）', 1, '式', roundHalfUp(reserve)),
    ...dates.map((d) => line(`人件費（${dateSlash(d)}）`, heads, QUOTE_DEFAULTS.laborUnit, laborPrice)),
    ...extras.filter((o) => !isReserve(o)).map((o) => line((o.name ?? '').trim() || '追加の請求', 1, '式', roundHalfUp(num(o.amount)))),
  ];
}

// ── 作る・複製する ───────────────────────────────────────────

export interface QuoteContext {
  /** 今日（YYYY-MM-DD。端末の日付） */
  today: string;
  /** いまの時刻（ミリ秒） */
  now: number;
  /** すべての見積書（見積番号の続き・発行者と取引先の引き継ぎに使う） */
  quotes: Quote[];
}
/** 明細の元にする案件（会場名は、会場マスタの名前） */
export interface QuoteSource { project: SectionSource & Pick<Project, 'id'>; venueName: string }

/** 元にする案件から作る明細の、行の数（上限で切る前）。上限（QUOTE_LIMITS.lines）を超える分は、newQuote が落とすので、画面で知らせる */
export function sourceLineCount(sources: QuoteSource[]): number {
  return sources.slice(0, QUOTE_LIMITS.sources).reduce((n, s) => n + projectSection(s.project, s.venueName).length, 0);
}

/**
 * 新しい見積書。元にする案件があれば、案件ごとに、見出しと明細を並べる（いくつかの会場・会期を、1 枚にまとめられる）。無ければ、明細は空。
 * 取引先・発行者は、これまでの見積書から引き継ぐ。どれも、あとから直せる
 */
export function newQuote(ctx: QuoteContext, sources: QuoteSource[] = []): Quote {
  const src = sources.slice(0, QUOTE_LIMITS.sources);
  const client = pastClients(ctx.quotes, 1)[0];
  const starts = src.map((s) => s.project.startDate).filter(isDate).sort();
  return {
    id: genId(),
    no: nextQuoteNo(ctx.quotes),
    date: ctx.today,
    toName: client?.toName ?? '',
    toSuffix: client ? client.toSuffix : QUOTE_DEFAULTS.toSuffix,
    // 納期の初めの値は、会期の初日（いくつかの案件のときは、いちばん早い日）。案件が無ければ、空
    delivery: starts[0] ?? '',
    payment: QUOTE_DEFAULTS.payment,
    validUntil: endOfNextMonth(ctx.today),
    lines: src.flatMap((s) => projectSection(s.project, s.venueName)).slice(0, QUOTE_LIMITS.lines),
    note: '',
    issuer: latestIssuer(ctx.quotes),
    updatedAt: ctx.now,
    ...(src.length > 0 ? { projectIds: [...new Set(src.map((s) => s.project.id))] } : {}),
  };
}

/** 空の明細 1 行／空の見出しの行 */
export const newLine = (): QuoteLine => line('', 1, '', 0);
export const newHeading = (): QuoteLine => heading('');

/** 見積書に、案件 1 件（会場・会期）の明細を足す。上限（QUOTE_LIMITS.lines）を超える分は、足さない。added ＝ 足した行の数 */
export function addSection(q: Quote, source: QuoteSource): { quote: Quote; added: number; dropped: number } {
  const section = projectSection(source.project, source.venueName);
  const room = Math.max(0, QUOTE_LIMITS.lines - q.lines.length);
  const take = section.slice(0, room);
  const ids = [...new Set([...(q.projectIds ?? []), source.project.id])].slice(0, QUOTE_LIMITS.sources);
  return { quote: { ...q, lines: [...q.lines, ...take], projectIds: ids }, added: take.length, dropped: section.length - take.length };
}

/**
 * 見積書を複製する（改訂・似た見積書を作るとき）。番号と見積日は、新しくする（有効期限も、新しい見積日から）。出力の記録は、引き継がない。
 * 明細の行には、新しい ID を付ける
 */
export function duplicateQuote(q: Quote, ctx: QuoteContext): Quote {
  const { issuedAt: _issuedAt, ...rest } = q;
  return {
    ...rest,
    id: genId(),
    no: nextQuoteNo(ctx.quotes),
    date: ctx.today,
    validUntil: endOfNextMonth(ctx.today),
    lines: q.lines.map((l) => ({ ...l, id: genId() })),
    issuer: { ...q.issuer },
    updatedAt: ctx.now,
    ...(q.projectIds ? { projectIds: [...q.projectIds] } : {}),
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
  const items = q.lines.filter((l) => l.kind !== 'heading');
  if (!filled(q.toName)) out.push('取引先（宛先）が、入っていません。');
  if (!isDate(q.date)) out.push('見積日が、入っていません。');
  if (!filled(q.no)) out.push('見積番号が、入っていません。');
  if (items.length === 0) out.push('明細が、ありません。');
  if (q.lines.some((l) => !filled(l.name) && (l.kind === 'heading' || lineAmount(l) !== 0))) out.push('内容の入っていない行があります。');
  if (items.some((l) => num(l.unitPrice) === 0)) out.push('単価が 0 円の明細があります（「材料費（予備費）」など）。金額を入れるか、使わない行は、削除してください。');
  if (!filled(q.issuer.name)) out.push('発行者の名前が、入っていません。');
  else if (!issuerContactFilled(q.issuer)) out.push('発行者の住所・連絡先が、入っていません（下の「発行者の情報」で登録できます。次の見積書にも、引き継がれます）。');
  return out;
}

/** PDF のファイル名。例: 見積書_サンプル商事_0000012.pdf（宛先・番号が空なら、その部分は入れない） */
export function quoteFileName(q: Pick<Quote, 'toName' | 'no'>): string {
  const parts = ['見積書', q.toName, q.no].map((t) => cleanFileName((t ?? '').slice(0, 60))).filter((t) => t !== '');
  return `${parts.join('_')}.pdf`;
}

// ── 読み込み（保存されたデータを、アプリの形に整える） ───────────────

const text = (v: unknown, max: number): string => (typeof v === 'string' ? cut(v, max) : '');
/** 数として読む（数字だけの文字も、数として読む。読めなければ fallback） */
const finite = (v: unknown, fallback: number): number => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : fallback;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return fallback;
};

function hydrateIssuer(raw: unknown): QuoteIssuer {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const T = QUOTE_LIMITS.issuer;
  return { name: text(r.name, T), postal: text(r.postal, T), address: text(r.address, QUOTE_LIMITS.address), tel: text(r.tel, T), email: text(r.email, T) };
}

/**
 * 保存された見積書を、形の正しいものだけにする（バックアップ・共有データ・以前の版から来たものを、そのまま信じない）。
 * 配列でなければ undefined（＝項目ごと外す）。ID の無いもの・形の違うものは、外す。数・長さは、上限（QUOTE_LIMITS）に収める。
 * max ＝ 持てる見積書の数（置き場所によって違う。quoteCap）
 */
export function hydrateQuotes(raw: unknown, max: number = QUOTE_LIMITS.quotes): Quote[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: Quote[] = [];
  const seen = new Set<string>();
  for (const v of raw) {
    if (out.length >= max) break;
    if (!v || typeof v !== 'object') continue;
    const r = v as Record<string, unknown>;
    if (typeof r.id !== 'string' || r.id === '' || seen.has(r.id)) continue;
    seen.add(r.id);
    const lines: QuoteLine[] = [];
    const lineIds = new Set<string>();
    for (const lv of Array.isArray(r.lines) ? r.lines : []) {
      if (lines.length >= QUOTE_LIMITS.lines) break;
      if (!lv || typeof lv !== 'object') continue;
      const l = lv as Record<string, unknown>;
      // 行の ID が無い・重なっているときは、付け直す（行そのものは、落とさない）
      const id = typeof l.id === 'string' && l.id !== '' && !lineIds.has(l.id) ? l.id : genId();
      lineIds.add(id);
      lines.push({
        id, ...(l.kind === 'heading' ? { kind: 'heading' as const } : {}),
        name: text(l.name, QUOTE_LIMITS.name), qty: finite(l.qty, 0), unit: text(l.unit, QUOTE_LIMITS.unit), unitPrice: finite(l.unitPrice, 0),
        taxPct: finite(l.taxPct, QUOTE_DEFAULTS.taxPct) === 8 ? 8 : 10,
      });
    }
    const q: Quote = {
      id: r.id,
      no: text(r.no, QUOTE_LIMITS.no),
      date: text(r.date, 10),
      toName: text(r.toName, QUOTE_LIMITS.toName),
      toSuffix: text(r.toSuffix, 10),
      delivery: text(r.delivery, 10),
      payment: text(r.payment, QUOTE_LIMITS.info),
      validUntil: text(r.validUntil, 10),
      lines,
      note: text(r.note, QUOTE_LIMITS.note),
      issuer: hydrateIssuer(r.issuer),
      updatedAt: finite(r.updatedAt, 0),
    };
    if (typeof r.issuedAt === 'number' && Number.isFinite(r.issuedAt)) q.issuedAt = r.issuedAt;
    if (Array.isArray(r.projectIds)) {
      const ids = [...new Set(r.projectIds.filter((x): x is string => typeof x === 'string' && x !== ''))].slice(0, QUOTE_LIMITS.sources);
      if (ids.length > 0) q.projectIds = ids;
    }
    out.push(q);
  }
  return out;
}
