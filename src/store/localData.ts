// 「この端末だけのデータ」の読み書き（ブラウザの localStorage）と、保存された生データをアプリの形に整える処理。
// ここにあるデータは同期しない。共有データ（Firestore）とは別の入れ物で、自動では混ざらない。
import { hydrateBase } from '../domain/base';
import { hydrateImages, hydrateMap } from '../domain/figure';
import { hydrateJcos } from '../domain/jcos';
import { hydrateLayout } from '../domain/layout';
import { hydratePromoImages } from '../domain/promo';
import { FACT_BASES } from '../domain/layoutFile';
import { QUOTE_LIMITS, hydrateQuotes } from '../domain/quote';
import { hydrateReportSync } from '../domain/report';
import { emptyData, fixSeedComposite, fixSeedPartType } from '../domain/seed';
import { genId } from '../domain/util';
import { AppData, Composite, Content, FactBasis, PartType, Project, Staff, Venue, VenueFact } from '../types';

/** V1 から変えていない（以前の版で保存したデータを、そのまま「この端末だけのデータ」として読める） */
export const LS_KEY = 'kkl_workshop_v1';

export function hydrateProject(p: Project): Project {
  const out: Project = {
    ...p,
    contents: p.contents ?? [],
    assignments: p.assignments ?? [],
    otherCosts: p.otherCosts ?? [],
    layout: hydrateLayout(p.layout),
    updatedAt: p.updatedAt ?? 0,
  };
  // Version 6.6 の項目: レイアウトに置いた画像（読めないもの・画像でないもの・大きすぎるものは、外す。1 枚も残らなければ、項目を持たない）
  if (p.images !== undefined) {
    const images = hydrateImages(p.images);
    if (images) out.images = images; else delete out.images;
  }
  // Version 7.1 の項目: 販促物のプレビュー画像（同じ決まり。小さい画像だけを受け取る）
  if (p.promoImages !== undefined) {
    const thumbs = hydratePromoImages(p.promoImages);
    if (thumbs) out.promoImages = thumbs; else delete out.promoImages;
  }
  // Version 4 の項目（どれも任意）。あるものだけ形をそろえ、扱えない形のものは外す。無い案件には足さない
  const raw = p as unknown as Record<string, unknown>;
  const put = <K extends 'jcos' | 'reportSync' | 'actualsManual' | 'reportClaims' | 'reportSource' | 'reportPeriod' | 'quotes'>(key: K, value: Project[K] | undefined) => {
    if (value === undefined) delete out[key]; else out[key] = value;
  };
  if (raw.jcos !== undefined) put('jcos', hydrateJcos(raw.jcos));
  if (raw.reportSync !== undefined) put('reportSync', hydrateReportSync(raw.reportSync));
  if (raw.actualsManual !== undefined) {
    const m = raw.actualsManual;
    put('actualsManual', m && typeof m === 'object' && !Array.isArray(m)
      ? Object.fromEntries(Object.entries(m as Record<string, unknown>).filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1]) && e[1] >= 0))
      : undefined);
  }
  if (raw.reportClaims !== undefined) {
    put('reportClaims', Array.isArray(raw.reportClaims) ? raw.reportClaims.filter((d): d is string => typeof d === 'string') : undefined);
  }
  if (raw.reportSource !== undefined) {
    const s = raw.reportSource as { spreadsheetId?: unknown; gid?: unknown } | null;
    put('reportSource', s && typeof s === 'object' && typeof s.spreadsheetId === 'string' && s.spreadsheetId
      ? { spreadsheetId: s.spreadsheetId, gid: typeof s.gid === 'number' && Number.isFinite(s.gid) ? s.gid : null }
      : undefined);
  }
  // Version 5 の項目: 日報から自動で決めた会期の控え（2 つの日付の文字列がそろっているときだけ残す）
  if (raw.reportPeriod !== undefined) {
    const r = raw.reportPeriod as { startDate?: unknown; endDate?: unknown } | null;
    put('reportPeriod', r && typeof r === 'object' && typeof r.startDate === 'string' && typeof r.endDate === 'string' ? { startDate: r.startDate, endDate: r.endDate } : undefined);
  }
  // Version 7 の項目: 見積書（形の正しいものだけを残す。配列でなければ、項目ごと外す。domain/quote.ts の hydrateQuotes）。
  // 読み込みでは、どの案件も、見積書の入れ物と同じ数まで残す（共有に反映できなかった入れ物の「控え」は、ふつうの案件として残る。そこで、切り捨てない）。
  // 案件 1 件に持てる数（quoteCap）は、見積書を足すときに、画面で守る（components/QuoteView.tsx）
  if (raw.quotes !== undefined) put('quotes', hydrateQuotes(raw.quotes, QUOTE_LIMITS.boxQuotes));
  return out;
}

/**
 * 会場情報（Version 6 の任意の項目）を、形の正しい行だけにする。根拠が読めない行は「未確認」として読む
 * （確かめていない情報を、確認済みとして扱わないため）。
 */
export function hydrateFacts(raw: unknown): VenueFact[] {
  if (!Array.isArray(raw)) return [];
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  return raw.filter((f): f is Record<string, unknown> => !!f && typeof f === 'object' && !Array.isArray(f)).map((f) => ({
    id: typeof f.id === 'string' && f.id ? f.id : genId(),
    label: text(f.label), value: text(f.value),
    basis: FACT_BASES.includes(f.basis as FactBasis) ? (f.basis as FactBasis) : 'unconfirmed',
    source: text(f.source), checkedAt: text(f.checkedAt),
  }));
}

/** マスタ 1 件を整える（共有データは 1 件ずつ届くので、1 件単位でも使う） */
export const hydrateItem = {
  staff: (s: Staff): Staff => s,
  // 会場情報・会場図は、ある会場だけ整える（無い会場には足さない＝保存済みのデータの形を変えない）。
  // 会場図（Version 6.5 の任意の項目）は、読めないもの・画像でないものを外す（domain/figure.ts の hydrateMap）
  // 基本レイアウト（Version 7.3 の任意の項目）も、ある会場だけ整える。読めないものは、外す（未登録として扱う。domain/base.ts の hydrateBase）
  venues: (v: Venue): Venue => {
    const { map: _map, base: _base, ...rest } = v as Omit<Venue, 'map' | 'base'> & { map?: unknown; base?: unknown };
    const map = hydrateMap(_map);
    const base = hydrateBase(_base);
    return {
      ...rest, template: hydrateLayout(v.template),
      ...((v as { facts?: unknown }).facts !== undefined ? { facts: hydrateFacts((v as { facts?: unknown }).facts) } : {}),
      ...(map ? { map } : {}),
      ...(base ? { base } : {}),
    };
  },
  contents: (c: Content): Content => ({ ...c, materials: c.materials ?? [] }),
  // Version 6.5 までの初期値のままの行だけ、Version 6.6 の初期値に直す（POPパネル（小）の表示名・「L字（逆）」の並び。domain/seed.ts）
  partTypes: (p: PartType): PartType => fixSeedPartType(p),
  composites: (c: Composite): Composite => fixSeedComposite(c),
};

export function hydrateData(raw: Partial<AppData> | null): AppData {
  const base = emptyData();
  if (!raw) return base;
  return {
    staff: raw.staff ?? [],
    venues: (raw.venues ?? []).map(hydrateItem.venues),
    contents: (raw.contents ?? []).map(hydrateItem.contents),
    partTypes: raw.partTypes ? raw.partTypes.map(hydrateItem.partTypes) : base.partTypes,
    composites: raw.composites ? raw.composites.map(hydrateItem.composites) : base.composites,
    projects: (raw.projects ?? []).map(hydrateProject),
  };
}

export function loadLocal(): AppData {
  try {
    const raw = localStorage.getItem(LS_KEY);
    return hydrateData(raw ? (JSON.parse(raw) as Partial<AppData>) : null);
  } catch {
    return emptyData();
  }
}

export function saveLocal(data: AppData): boolean {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;                                 // 容量超過など
  }
}

/** 何も入っていない（初期状態と同じ）か。サンプル読込・復元の前に確認を出すかどうかの判定に使う */
export function isEmptyData(d: AppData): boolean {
  return d.projects.length === 0 && d.staff.length === 0 && d.venues.length === 0 && d.contents.length === 0;
}
