export const genId = (): string =>
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `id-${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** 数値化。空・不正は 0（入力を禁止しないため、計算側で安全に扱う） */
export function num(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * 円未満の四捨五入（ちょうど 0.5 は切り上げ）。
 * 2進小数の誤差（例: 1.15 × 50 が 57.49999999999999 になる）で 1 円ずれないよう、
 * 小数第6位で丸めてから四捨五入する。
 */
export function roundYen(v: number): number {
  return Math.round(Number(num(v).toFixed(6)));
}

export function yen(n: number): string {
  return `¥${Math.round(n).toLocaleString('ja-JP')}`;
}

const pad = (n: number) => String(n).padStart(2, '0');

function parseDate(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? '');
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** listDates が返す日数の上限（暴走防止）。超えた分は試算・配置表に入らない */
export const MAX_DAYS = 366;

/** 開始日〜終了日の日数（両端含む・上限なし）。不正・逆転は 0。上限超えの警告用 */
export function daySpan(start: string, end: string): number {
  const s = parseDate(start);
  const e = parseDate(end);
  if (!s || !e || e < s) return 0;
  return Math.round((Date.UTC(e.getFullYear(), e.getMonth(), e.getDate()) - Date.UTC(s.getFullYear(), s.getMonth(), s.getDate())) / 86400000) + 1;
}

/** 期間内の日付一覧（両端含む）。不正・逆転は空配列。暴走防止で最大 MAX_DAYS 日 */
export function listDates(start: string, end: string): string[] {
  const s = parseDate(start);
  const e = parseDate(end);
  if (!s || !e || e < s) return [];
  const out: string[] = [];
  const d = new Date(s);
  while (d <= e && out.length < MAX_DAYS) {
    out.push(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
    d.setDate(d.getDate() + 1);
  }
  return out;
}

/** "YYYY-MM-DD" を、日の通し番号（1970-01-01 からの日数）にする。日付として読めなければ NaN。日付どうしの差・前後の日を求めるために使う */
export function dayNumber(s: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? '');
  if (!m) return NaN;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const d = new Date(t);
  // 2/30 のような、存在しない日付は受け付けない
  if (d.getUTCFullYear() !== Number(m[1]) || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) return NaN;
  return Math.round(t / 86400000);
}
/** 日の通し番号を "YYYY-MM-DD" にする（dayNumber の逆） */
export function dateOfDay(n: number): string {
  const d = new Date(n * 86400000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/**
 * 端末のタイムゾーンでの日付 "YYYY-MM-DD"。
 * toISOString() は UTC の日付になるため、日本では午前 9 時まで前日の日付になってしまう。
 */
export function localDate(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const DOW = ['日', '月', '火', '水', '木', '金', '土'];
/** "2026-11-14" → "11/14(土)" */
export function shortDate(s: string): string {
  const d = parseDate(s);
  return d ? `${d.getMonth() + 1}/${d.getDate()}(${DOW[d.getDay()]})` : s;
}

/**
 * 会期の表示（配置図用）。例: "2026/11/13(金)〜11/17(火)"。1 日だけなら "2026/11/13(金)"。
 * 年をまたぐ場合は終了日にも年を付ける。未入力・不正・終了日が開始日より前のときは ''（＝図に出さない）。
 */
export function periodText(start: string, end: string): string {
  const s = parseDate(start);
  const e = parseDate(end);
  if (!s || !e || e < s) return '';
  const f = (d: Date, withYear: boolean) => `${withYear ? `${d.getFullYear()}/` : ''}${d.getMonth() + 1}/${d.getDate()}(${DOW[d.getDay()]})`;
  if (s.getTime() === e.getTime()) return f(s, true);
  return `${f(s, true)}〜${f(e, e.getFullYear() !== s.getFullYear())}`;
}

/** "2026-11-13" → "20261113"（ファイル名用）。不正は '' */
export function compactDate(s: string): string {
  const d = parseDate(s);
  return d ? `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` : '';
}

/** "HH:MM" → 分。不正は null */
export function toMinutes(t: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t ?? '');
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

const CIRCLED = '①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳';
export function circled(n: number): string {
  return n >= 1 && n <= 20 ? CIRCLED[n - 1] : `(${n})`;
}

/**
 * 中身が同じか（入れ物が別でも、中身が同じなら true）。項目の順番は、見ない。値の無い項目（undefined）は、項目が無いのと同じに扱う。
 * 共有データでは、保存のたびに、同じ内容の、別の入れ物に作り直される。入れ物が同じか（===）だけでは、「変わっていない」を見分けられない
 */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => sameValue(v, b[i]));
  }
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (!sameValue(x[k], y[k])) return false;
  return true;
}
