// 販促物の控え（Version 7.1）。
// POP・バナーなどのパーツに、「何を掲げるか」を、控えとして持つ（名称・版・印刷サイズ・原本の場所・設置メモ・小さいプレビュー画像）。
//   - 控えは、案件の図（パーツ）の中の写し。販促物の一覧のような、別の正本は持たない（二重に管理しない）。
//     あとで販促物を作り直しても、過去の案件の記録は、変わらない。
//   - 原本（印刷用のデータ・高解像度の画像）は、アプリに入れない。場所（url）だけを持つ。
//   - プレビュー画像は、小さくして、案件の promoImages に持つ（図に置く画像 images とは、別の項目。types.ts の説明）。
//   - 個数・備品費・席数・収支には、関係しない。図（PDF・画像）にも、出さない（図の指紋・版も、変えない）。
//   - レイアウトのファイル（domain/layoutFile.ts）にも、入れない（ファイルは、図に出るものだけを入れる。原本の場所は、内部の情報）。
import { Layout, PartCategory, PartImage, PartType, PlacedItem, Project, Promo } from '../types';
import { hydrateImages } from './figure';
import { buildLabels } from './layout';

/** 文字数の上限 */
export const PROMO_LIMITS = { name: 60, ver: 20, size: 40, url: 500, memo: 200 } as const;
const PROMO_TEXTS = ['name', 'ver', 'size', 'url', 'memo'] as const;
export type PromoText = (typeof PROMO_TEXTS)[number];
export const PROMO_TEXT_LABEL: Record<PromoText, string> = {
  name: '名称', ver: '版', size: '印刷サイズ', url: '原本の場所（URL）', memo: '設置メモ',
};
/** 画像の番号の形（domain/figure.ts の digest と同じ。16 進 14 桁） */
const IMG_ID = /^[0-9a-f]{14}$/;

// ── プレビュー画像の大きさ ──
// 原本ではなく、「どの販促物か」を見分けるための、小さい画像だけを持つ（長辺 400px ほどの JPEG）。
/** 取り込むときに収める大きさ（data URL の文字数。1 枚）。export/image.ts が、この大きさまで縮める */
export const PROMO_IMG_MAX_CHARS = 30_000;
/** 受け取る大きさの上限（1 枚。これより大きいものは、読み込まない。バックアップ・ほかの端末から入ってくるもの） */
export const PROMO_IMG_HARD_MAX = 40_000;
/**
 * 1 つの案件に持てるプレビュー画像の、合計の大きさ（文字数）。
 * これとは別に、図に置く画像（images）と合わせて、IMG_TOTAL_MAX（domain/figure.ts）までに収める（案件 1 件の大きさの上限を、これまでと同じに保つ）
 */
export const PROMO_IMG_TOTAL_MAX = 240_000;

/**
 * 保存されていたプレビュー画像の一覧を、形の正しいものだけにする（画像でないもの・大きすぎるもの・番号と画像が合わないものは、外す）。
 * 1 枚も残らなければ undefined
 */
export function hydratePromoImages(raw: unknown): Record<string, PartImage> | undefined {
  const all = hydrateImages(raw);
  if (!all) return undefined;
  const out = Object.fromEntries(Object.entries(all).filter(([, im]) => im.src.length <= PROMO_IMG_HARD_MAX));
  return Object.keys(out).length > 0 ? out : undefined;
}

/** 文字数の上限で切る。絵文字などの、2 つ組の文字の途中では、切らない（半分だけ残った文字は、共有データに保存できない） */
function cut(v: string, n: number): string {
  if (v.length <= n) return v;
  const t = v.slice(0, n), c = t.charCodeAt(t.length - 1);
  return c >= 0xd800 && c <= 0xdbff ? t.slice(0, -1) : t;
}

/**
 * 保存されていた販促物の控えを、形の正しいものだけにする（文字でないもの・長すぎるもの・画像の番号でないものは、外す）。
 * 空白だけの項目は、無いものとして扱う。中身が無ければ undefined
 */
export function cleanPromo(raw: unknown): Promo | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: Promo = {};
  for (const k of PROMO_TEXTS) {
    const v = r[k];
    if (typeof v === 'string' && v.trim() !== '') out[k] = cut(v, PROMO_LIMITS[k]);
  }
  if (typeof r.img === 'string' && IMG_ID.test(r.img)) out.img = r.img;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** パーツの販促物の控え（無ければ null）。読むときは、いつも、これを通す（保存されていた値を、そのまま信じない） */
export function promoOf(item: Pick<PlacedItem, 'promo'>): Promo | null {
  return cleanPromo(item.promo) ?? null;
}

const PROMO_KEYS = [...PROMO_TEXTS, 'img'] as const;
const samePromo = (a: Promo | null | undefined, b: Promo | null | undefined): boolean =>
  PROMO_KEYS.every((k) => (a?.[k] ?? '') === (b?.[k] ?? ''));

/**
 * 販促物の控えを、書き換える（patch にある項目だけ。'' ・null は、その項目を消す）。中身が無くなれば、控えそのものを外す。
 * 変わらないときは、同じレイアウトを返す（「元に戻す」の履歴・保存を、増やさない）
 */
export function setPromo(layout: Layout, itemId: string, patch: { [K in keyof Promo]?: Promo[K] | null }): Layout {
  const item = layout.items.find((i) => i.id === itemId);
  if (!item) return layout;
  const cur = promoOf(item);
  const merged: Record<string, unknown> = { ...(cur ?? {}) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v === undefined || v === '') delete merged[k]; else merged[k] = v;
  }
  const next = cleanPromo(merged) ?? null;
  if (samePromo(cur, next) && (item.promo === undefined) === (next === null)) return layout;
  const { promo: _old, ...rest } = item;
  return { ...layout, items: layout.items.map((i) => (i.id === itemId ? (next ? { ...rest, promo: next } : rest) : i)) };
}

/**
 * 中身が同じか（入れ物が別でも、中身が同じなら true）。項目の順番は、見ない。値の無い項目（undefined）は、項目が無いのと同じに扱う。
 * 共有データでは、保存のたびに、同じ内容の、別の入れ物に作り直される。入れ物が同じか（===）だけでは、「変わっていない」を見分けられない
 */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => sameValue(v, b[i]));
  }
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (!sameValue(x[k], y[k])) return false;
  return true;
}

/**
 * 販促物の控えだけが変わったか（図に出るものは、何も変わっていない）。
 * 控えは、図に出ないので、出力済みの版を、次の版に進めない（components/LayoutEditor.tsx の commit・undo）。
 * 中身で見比べる（共有データでは、保存のあとに、同じ内容の、別の入れ物になる。入れ物で見比べると、控えを「元に戻す」だけで、版が進んでしまう）
 */
export function onlyPromoChanged(a: Layout, b: Layout): boolean {
  const { items: ia, ...ra } = a;
  const { items: ib, ...rb } = b;
  if (!sameValue(ra, rb)) return false;
  if (ia === ib) return true;
  if (ia.length !== ib.length) return false;
  return ia.every((p, i) => {
    const q = ib[i];
    if (p === q) return true;
    const { promo: _p, ...pr } = p;
    const { promo: _q, ...qr } = q;
    return sameValue(pr, qr);
  });
}

/** 原本の場所として、開いてよい URL にする（http・https だけ。ほかの種類〔javascript: など〕・読めないものは、null＝開かない） */
export function promoLink(url: string | undefined): string | null {
  const t = (url ?? '').trim();
  if (!/^https?:\/\//i.test(t)) return null;
  try {
    const u = new URL(t);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

/** 図で使っている、販促物のプレビュー画像の番号（案件の promoImages から、使っていない画像を外すのに使う） */
export function usedPromoImages(layout: Pick<Layout, 'items'>): string[] {
  const out: string[] = [];
  for (const i of layout.items) {
    const id = promoOf(i)?.img;
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

/** 販促物を掲げる種類のパーツか（バナー・POP）。この種類は、控えが無くても、販促物の一覧に「未設定」として出す */
export const isPromoCategory = (c: PartCategory | undefined): boolean => c === 'pop' || c === 'banner';

/** 販促物の一覧の 1 行 */
export interface PromoRow {
  itemId: string;
  /** 番号（1 から。編集画面で、図の上に出す印と同じ番号）。控えのあるパーツだけに付く（未設定の行は 0） */
  no: number;
  /** 図の上の表示名（POP1 など。図に名前の出ないパーツは、パーツの種類の名前） */
  label: string;
  promo: Promo | null;
}

/**
 * 販促物の一覧。控えのあるパーツと、控えの無いバナー・POP（未設定）を、置いた順に並べる。
 * 番号は、控えのあるパーツに、置いた順に付ける（パーツを動かしても、番号は変わらない）
 */
export function promoRows(layout: Layout, partTypes: PartType[]): PromoRow[] {
  const labels = buildLabels(layout, partTypes);
  const rows: PromoRow[] = [];
  let no = 0;
  for (const it of layout.items) {
    const pt = partTypes.find((t) => t.id === it.partTypeId);
    const promo = promoOf(it);
    if (!promo && !isPromoCategory(pt?.category)) continue;
    const label = (labels.items.get(it.id) ?? '').replace(/\n/g, ' ').trim() || pt?.shortName || pt?.name || 'パーツ';
    rows.push({ itemId: it.id, no: promo ? ++no : 0, label, promo });
  }
  return rows;
}

/** 一覧に出す、1 行の文（名称 ＋ 版）。名称が無ければ「（名称なし）」 */
export function promoTitle(p: Promo): string {
  const name = (p.name ?? '').trim() || '（名称なし）';
  const ver = (p.ver ?? '').trim();
  return ver ? `${name}（${ver}）` : name;
}

// ── これまでに使った販促物（案件の図の控えから、その場で集める。保存はしない） ──
/** 「これまでに使った販促物」に並べる数（新しいものから） */
export const PROMO_BOOK_MAX = 60;
/** これまでに使った販促物の 1 件 */
export interface PromoBookEntry {
  key: string;
  /** 写す内容（設置メモは、その場所のものなので、含めない） */
  promo: Promo;
  /** プレビュー画像（その案件に、残っていれば） */
  image?: PartImage;
  /** いちばん新しく使った案件（表示用。「案件名（2026-12）」） */
  where: string;
}

/**
 * これまでに使った販促物を、案件の図から集める（新しい案件のものから。同じ内容は、1 件にまとめる）。
 * 販促物の正本は、作らない: 一覧は、開くたびに、案件の控えから作る。選んだものは、その案件の控えに「写す」（あとで元の案件を直しても、写した先は変わらない）
 */
export function promoBook(projects: Pick<Project, 'name' | 'startDate' | 'layout' | 'promoImages'>[]): PromoBookEntry[] {
  const sorted = [...projects].sort((a, b) => (a.startDate < b.startDate ? 1 : a.startDate > b.startDate ? -1 : 0));
  const seen = new Map<string, PromoBookEntry>();
  for (const p of sorted) {
    for (const it of p.layout?.items ?? []) {
      const full = promoOf(it);
      if (!full) continue;
      const { memo: _memo, ...promo } = full;
      if (Object.keys(promo).length === 0) continue;
      const key = PROMO_KEYS.map((k) => (k === 'memo' ? '' : promo[k as keyof typeof promo] ?? '')).join('\u0001');
      const image = promo.img ? p.promoImages?.[promo.img] : undefined;
      const had = seen.get(key);
      if (had) {
        // 同じ内容: 新しい案件のものを残す。新しい案件に画像が残っていなければ、古い案件の画像を使う
        if (!had.image && image) had.image = image;
        continue;
      }
      const month = /^\d{4}-\d{2}/.test(p.startDate) ? `（${p.startDate.slice(0, 7)}）` : '';
      seen.set(key, { key, promo, ...(image ? { image } : {}), where: `${p.name || '名称未設定'}${month}` });
    }
  }
  return [...seen.values()].slice(0, PROMO_BOOK_MAX);
}
