// 会場の基本レイアウト（Version 7.3）と、レイアウトを写して新しい案件を作る処理（純関数）。
//
// 何のためか: 開催のたびに、周辺環境を調べ直し、什器を 1 つずつ置き直す作業を無くす。
//   - 会場ごとに「いつもの配置」を 1 件、会場の行に持つ（Venue.base）。案件のレイアウトから「登録」したときの写し
//   - 新しいレイアウトは、基本レイアウト・前回のレイアウト・過去のレイアウト・会場の周辺環境だけ・白紙、のどれかから作る
//
// 守ること:
//   - 写しは、いつも別のもの。案件を変えても、基本レイアウトは変わらない。基本レイアウトを登録し直しても、作ってある案件は変わらない
//   - 新しい案件に写すのは、図に出るもの（周辺環境・区画・動線・パーツ・注記・体裁・会場図の置き方・用紙の向き）と、図に置いた画像だけ。
//     案件名・会期・コンテンツ・費用・スタッフ配置・メモ・見積書・日報の実績・販促物の控えは、写さない（開催ごとに決めるもの）
//   - 会場の行の、ほかの項目（雛形・会場情報・会場図・会場費・メモ・別名）には、触れない
import { Layout, PartImage, Project, Venue, VenueBase, VenueMap } from '../types';
import { hydrateImages } from './figure';
import { emptyLayout, hydrateLayout, isEventEl, mergeNotes, usedImages, venueEnv, withFinish } from './layout';
import { LayoutImportPlan, applyLayoutImport } from './layoutFile';
import { newProject } from './seed';
import { localDate } from './util';

/**
 * レイアウトの写し（新しい案件・基本レイアウトに入れる形）。図に出るものは、そのまま写す。
 * 版は、V1・出力の記録なしから始める。販促物の控え（パーツの promo）は、写さない
 */
export function copyLayout(layout: Layout): Layout {
  const copy = structuredClone(layout);
  return {
    ...copy,
    items: copy.items.map(({ promo: _promo, ...rest }) => rest),
    version: 1,
    issued: [],
  };
}

/** レイアウトで使っている画像（フリーパーツの「画像」）だけを、写す。1 枚も無ければ undefined（項目を持たない） */
function copyImages(layout: Pick<Layout, 'env'>, images: Record<string, PartImage> | undefined): Record<string, PartImage> | undefined {
  const out: Record<string, PartImage> = {};
  for (const id of usedImages(layout)) {
    const im = images?.[id];
    if (im) out[id] = { ...im };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** 登録した日時の書き方（端末の時刻。「2026-12-17 14:05」） */
export function stampNow(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${localDate(d)} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 案件のレイアウトから、会場の基本レイアウトを作る（「この配置を会場の基本レイアウトに登録」） */
export function baseOf(p: Pick<Project, 'layout' | 'images'>, savedAt: string = stampNow()): VenueBase {
  const layout = copyLayout(p.layout);
  const images = copyImages(layout, p.images);
  return { layout, ...(images ? { images } : {}), savedAt };
}

/** 基本レイアウトの登録の状態（表示用）。「2026-12-17 14:05・パーツ 24 個」 */
export function baseLabel(base: VenueBase): string {
  return [base.savedAt, `パーツ ${base.layout.items.length} 個`].filter(Boolean).join('・');
}

/**
 * 保存されていた基本レイアウトを、形の正しいものだけにする。読めなければ undefined（未登録として扱う）。
 * 正しい形のものは、中身を変えない（読むたびに形が変わると、会場のほかの項目を直しただけで、基本レイアウトまで送り直すことになる）
 */
export function hydrateBase(raw: unknown): VenueBase | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (!r.layout || typeof r.layout !== 'object' || Array.isArray(r.layout)) return undefined;
  const images = hydrateImages(r.images);
  return {
    layout: hydrateLayout(r.layout as Partial<Layout>),
    ...(images ? { images } : {}),
    savedAt: typeof r.savedAt === 'string' ? r.savedAt.slice(0, 20) : '',
  };
}

/**
 * 会場 1 件の大きさの上限（バイト数）。共有データでは、会場 1 件が、1 つのドキュメント（1MB まで）。
 * 会場図（背景の画像）と、基本レイアウト（と、その画像）が、同じドキュメントに入るので、合わせて、この大きさまでに収める
 */
export const VENUE_DOC_MAX = 900_000;
const bytes = (v: unknown): number => new TextEncoder().encode(JSON.stringify(v)).length;

export interface FitResult {
  /** 会場の行に入れる基本レイアウト（入らないときは null） */
  base: VenueBase | null;
  /** 大きすぎるので、画像を外した（図では、画像なしの枠になる） */
  dropped: boolean;
}
/**
 * 基本レイアウトを、会場の行に収まる形にする。画像を入れると上限を超えるときは、画像を外す。
 * 画像を外しても超えるとき（会場図が、とても大きい・配置が、とても多い）は、登録しない（base が null）
 */
export function fitBase(venue: Venue, base: VenueBase): FitResult {
  const { base: _old, ...rest } = venue;
  const room = VENUE_DOC_MAX - bytes(rest);
  if (bytes(base) <= room) return { base, dropped: false };
  const { images, ...plain } = base;
  if (images && bytes(plain) <= room) return { base: plain, dropped: true };
  return { base: null, dropped: false };
}

/**
 * 会場図（背景の画像）を入れても、会場 1 件の大きさに収まるか。基本レイアウトと、同じドキュメントに入るので、合わせて確かめる。
 * 基本レイアウトの無い会場は、確かめない（これまでどおり。会場図だけなら、取り込める大きさの上限のままで、収まる）。
 * 収まらないのは、このアプリで取り込んだ画像（小さくしてある）ではなく、ファイルから入る、大きな会場図のとき
 */
export function mapFits(venue: Venue, map: VenueMap): boolean {
  if (!venue.base) return true;
  const { map: _old, ...rest } = venue;
  return bytes({ ...rest, map }) <= VENUE_DOC_MAX;
}

/** レイアウトの写しから、新しい案件を作る。会場費は、会場の既定値。ほかの項目は、新しい案件と同じ（空から） */
function projectWith(venue: Venue | undefined, layout: Layout, images: Record<string, PartImage> | undefined): Project {
  const copied = copyLayout(layout);
  // 会場の未確認事項は、確認できるまで、どの図にも出す（domain/seed.ts の newProject と同じ考え）。登録・作成のあとで、雛形に足した行も、入れる（行は、消さない）。
  // 周辺環境・図面サイズ・寸法の確認状況は、写しのまま（登録した配置と、ずれないように。直すときは、編集画面の「会場雛形を読み込み直す」）
  const copy = venue ? { ...copied, notes: mergeNotes(copied.notes, venue.template.notes) } : copied;
  const used = copyImages(copy, images);
  return { ...newProject(venue), layout: copy, ...(used ? { images: used } : {}) };
}

/** 会場の基本レイアウトから、新しい案件を作る（登録が無ければ null） */
export function projectFromBase(venue: Venue): Project | null {
  return venue.base ? projectWith(venue, venue.base.layout, venue.base.images) : null;
}

/** ほかの案件のレイアウトを写して、新しい案件を作る（前回のレイアウト・過去のレイアウトから）。元の案件は、変えない */
export function projectFromLayout(venue: Venue | undefined, source: Pick<Project, 'layout' | 'images'>): Project {
  return projectWith(venue, source.layout, source.images);
}

/**
 * 写して使える配置があるか（パーツか、案件ごとのもの〔区画・動線・図形・テキスト・画像〕が、1 つでもある）。
 * 周辺環境だけの図は、会場の雛形から作れるので、数えない
 */
export function hasArrangement(layout: Pick<Layout, 'env' | 'items'>): boolean {
  return layout.items.length > 0 || layout.env.some(isEventEl);
}

/** いつの案件か（並べる順に使う）。会期の初日。会期が無ければ、最後に更新した日 */
const whenOf = (p: Pick<Project, 'startDate' | 'updatedAt'>): string =>
  (/^\d{4}-\d{2}-\d{2}$/.test(p.startDate) ? p.startDate : p.updatedAt ? localDate(new Date(p.updatedAt)) : '');

/**
 * この会場で、これまでに作ったレイアウト（新しい順。1 件目が「前回」）。配置の無い案件は、入れない。
 * 新しさは、会期の初日（無ければ、最後に更新した日）。同じ日なら、あとから更新したほうが先
 */
export function pastLayouts<P extends Pick<Project, 'venueId' | 'layout' | 'startDate' | 'updatedAt'>>(projects: P[], venueId: string): P[] {
  if (!venueId) return [];
  return projects
    .filter((p) => p.venueId === venueId && hasArrangement(p.layout))
    .sort((a, b) => {
      const x = whenOf(a), y = whenOf(b);
      return x < y ? 1 : x > y ? -1 : (b.updatedAt || 0) - (a.updatedAt || 0);
    });
}

/**
 * 会場の雛形に、写せるものがあるか（周辺環境〔会場のもの〕か、会場図の置き方）。「会場の周辺環境だけで作成」を出すかを決める。
 * 会場図だけを敷いた雛形も、数える（数えないと、会場図を敷いた図から始める道が、無くなる）
 */
export function hasSurroundings(venue: Pick<Venue, 'template'>): boolean {
  return venueEnv(venue.template.env).length > 0 || !!venue.template.bg;
}

/**
 * 会場を選んだあとに、「何から作るか」を聞くか。基本レイアウト・これまでのレイアウト・雛形の、どれも無い会場（登録したばかりの会場）は、
 * 聞くことが無いので、そのまま作る（これまでと同じ、1 回の操作）
 */
export function hasSources(venue: Venue, projects: Pick<Project, 'venueId' | 'layout' | 'startDate' | 'updatedAt'>[]): boolean {
  return !!venue.base || hasSurroundings(venue) || pastLayouts(projects, venue.id).length > 0;
}

/**
 * レイアウトのファイルの配置（取り込みの計画。domain/layoutFile.ts）から、会場の基本レイアウトを作る。
 * 会場の「ファイルを読み込む」で、配置（パーツ・区画・動線）のあるファイルを読んだときに使う＝会場の一式（雛形・会場情報・基本レイアウト）を、ファイル 1 つで入れる
 */
export function baseFromPlan(plan: LayoutImportPlan, savedAt: string = stampNow()): VenueBase {
  const laid = applyLayoutImport(emptyLayout(), plan);
  // 体裁の無いファイル（古い形式）でも、基本レイアウトには体裁を付ける（そこから作る図が、新しく作る図と同じ体裁になるように。寸法の確認状況は「未確認」から）
  return baseOf({ layout: laid.finish ? laid : withFinish(laid), images: plan.images }, savedAt);
}
