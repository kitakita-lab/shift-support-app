// レイアウトファイル（会場の雛形・案件のレイアウトを、ファイルで受け渡す）。Version 6。
//
// 何のためか:
//   - 会場の雛形を、会場 1 件の単位で取り込む（既存の会場マスタの行に入れる。レイアウト用の別マスタは作らない）
//   - 作ったレイアウトを、別の端末・別のデータ（この端末だけ／共有）・別の案件で使い回す
//
// 入れないもの（内部情報）: 会場費・会場のメモ・日報での別名・パーツマスタの名称と単価と保有数・案件名・会期・内部の ID。
//   ファイルは人に渡すことがあるので、図に出るもの（配置・表示名・注記・未確認事項・体裁）と、会場情報（根拠の記録）だけにする。
//   パーツマスタの名称は、利用者が自由に付ける（仕入先・単価を書くことがある）ので、入れない。パーツは、図に出る性質
//   （表示名・区分・寸法・番号の有無・椅子の役割）だけで表し、取り込み先では、同じ性質のパーツに対応づける。
//
// 読み込みは「形が正しいものだけ」を受け取る。1 か所でもおかしければ、ファイル全体を取り込まない
// （一部だけ取り込むと、欠けた図に気づかずに出力してしまうため）。
//
// 版 2（Version 6.5）: 傾き（パーツ・周辺環境）と、会場図（背景の画像と、その置き方）を足した。
//   これらを使っていないファイルは、版 1 のまま書く（前の版のアプリでも、読み込める）。使っているファイルは、版 2 として書く
//   （前の版のアプリは、「新しい版のアプリで作られたファイル」として断る＝傾き・会場図が、黙って落ちた図にならない）。
//
// 版 3（Version 6.6）: フリーパーツ（図形・線・矢印・テキスト・画像）と、その画像、パーツ 1 台だけの寸法、文字の向き・大きさ、
//   図に出す項目（体裁の show）、PDF の用紙の向きを足した。考え方は、版 2 と同じ（使っていないファイルは、前の版のまま書く）。
//   画像は、案件のレイアウトのファイルにだけ入れる（会場の雛形には、入らない。画像は、案件に持つため）。
// 版 4（Version 7.4）: パーツの形（円・楕円）・色・絵・設置区分（parts の shape・tone・icon・mount）と、パーツの重なり順（items の z）を足した。
//   考え方は、これまでと同じ（使っていないファイルは、前の版のまま書く）。手配元・電源・高さ・メモ（控え）は、名称・単価と同じく、入れない。
import {
  Dir, EnvElement, EnvKind, FactBasis, Finish, Layout, LayoutBg, LayoutGroup, PaperDir, PartCategory, PartIcon, PartImage, PartMount, PartShape, PartType, PlacedItem, Rot,
  SeatRole, Tone, Venue, VenueFact, VenueMap,
} from '../types';
import { IMG_TOTAL_MAX, cleanFileName, digest, imageId, isImageSrc, isMapSrc, makeMap } from './figure';
import {
  DEFAULT_CAPTION, defaultFinish, envTurn, finishAfterSwap, hydrateBg, hydrateFinish, isEventEl, isFreeKind, normAngle, textSizeOf, venueEnv,
} from './layout';
import { looseVenueKey } from './report';
import { partLook } from './special';
import { genId } from './util';

export const LAYOUT_FILE_FORMAT = 'kkl-layout-file';
/** 読み込める、いちばん新しい版 */
export const LAYOUT_FILE_VERSION = 4;
export type LayoutFileKind = 'venue-template' | 'layout';

export interface LayoutFileEnv {
  kind: EnvKind; x: number; y: number; w: number; h: number; label: string;
  sublabel?: string; tone?: Tone; dir?: Dir;
  /** 傾き（度。0 より大きく、180 未満。傾きの無いものは、項目を持たない）。版 2。フリーパーツ（版 3）は、360 未満 */
  angle?: number;
  // ── 以下は、版 3（フリーパーツだけ） ──
  textAngle?: number; textSize?: number; hollow?: true; back?: true;
  /** 会場のもの（会場の雛形に入れる） */
  venue?: true;
  /** 画像（ファイルの images の見出し）。image だけ */
  img?: string;
  flipX?: true; flipY?: true;
}
export interface LayoutFilePart {
  /** ファイルの中だけで使う番号（items の part から参照する） */
  key: string;
  /** 図に出る性質だけ。パーツマスタの名称（内部の名前）は入れない */
  shortName: string; category: PartCategory; widthCm: number; depthCm: number; numbered: boolean;
  seatRole?: SeatRole;
  /** 形（円・楕円）・色・絵・設置区分（卓上・吊り下げ）。パーツマスタで決めたものだけ。版 4 */
  shape?: PartShape; tone?: Tone; icon?: PartIcon; mount?: PartMount;
  /**
   * 同じデータの中で、元と同じパーツに戻すための照合用の値（パーツの内部 ID の要約値。元の ID には戻せない）。
   * 図に出る性質が同じパーツが 2 つあるとき（例: 自社のテーブルと、同じ寸法のレンタルのテーブル）に、取り違えないために使う。
   * 別のデータ（別の端末など）では一致しないので、図に出る性質だけで対応づける。
   */
  ref?: string;
}
export interface LayoutFileItem {
  part: string; x: number; y: number; rot: Rot; group?: string; label?: string;
  /** 傾き（周辺環境と同じ）。版 2 */
  angle?: number;
  /** この 1 台だけの寸法（90° 回す前の、幅・奥行）・文字の向き・文字の大きさ。版 3 */
  w?: number; h?: number; textAngle?: number; textSize?: number;
  /** 重なり順（「最前面へ・最背面へ」で決めたものだけ）。版 4 */
  z?: number;
}
/** レイアウトに置く画像（フリーパーツ）。版 3 */
export interface LayoutFileImage { src: string; w: number; h: number }
/** 会場図（背景の画像）。画素数は、縦横比を出すのに使う */
export interface LayoutFileMap { src: string; w: number; h: number }
export interface LayoutFileGroup { key: string; name: string }
export type LayoutFileFact = Omit<VenueFact, 'id'>;

export interface LayoutFile {
  format: typeof LAYOUT_FILE_FORMAT;
  version: number;
  kind: LayoutFileKind;
  /** 会場名（参考として表示するだけ。取り込み先の会場名は変えない） */
  name: string;
  layout: {
    width: number; height: number;
    env: LayoutFileEnv[];
    items: LayoutFileItem[];
    groups: LayoutFileGroup[];
    caption: string;
    notes: string;
    finish?: Finish;
    /** 会場図の置き方（位置・大きさ・傾き・濃さ・表示・出力に入れるか）。版 2 */
    bg?: LayoutBg;
    /** PDF の用紙の向き（無ければ、図の形に合わせる）。版 3 */
    paper?: PaperDir;
  };
  parts: LayoutFilePart[];
  facts: LayoutFileFact[];
  /** 会場図（背景の画像）。会場に取り込んである画像を、そのまま入れる。版 2 */
  map?: LayoutFileMap;
  /** レイアウトに置いた画像（フリーパーツ）。見出しは、ファイルの中だけで使う番号（env の img から参照する）。版 3 */
  images?: Record<string, LayoutFileImage>;
}

const ENV_KINDS: EnvKind[] = [
  'booth', 'passage', 'shop', 'wall', 'entrance', 'stairs', 'text', 'zone', 'flow', 'pillar', 'power', 'nogo',
  'rect', 'round', 'ellipse', 'triangle', 'line', 'arrow', 'label', 'image',
];
/** 版 2 までの色（これ以外の色を使うファイルは、版 3 として書く） */
const OLD_TONES: Tone[] = ['gray', 'purple', 'green', 'orange', 'blue', 'pink', 'yellow'];
const TONES: Tone[] = [...OLD_TONES, 'white', 'black', 'red'];
const DIRS: Dir[] = ['up', 'down', 'left', 'right'];
const CATEGORIES: PartCategory[] = ['table', 'chair', 'banner', 'pop', 'display', 'partition', 'other'];
export const FACT_BASES: FactBasis[] = ['official', 'photo', 'measured', 'estimated', 'unconfirmed'];
export const FACT_BASIS_LABEL: Record<FactBasis, string> = {
  official: '公式情報', photo: '自社撮影の写真', measured: '実測', estimated: '推定', unconfirmed: '未確認',
};

const LIMIT = { env: 500, items: 2000, groups: 500, parts: 200, facts: 200, coord: 100000, part: 5000, text: 200, notes: 4000, images: 50 };
/** 「補足」を図に描く種別（domain/figure.ts の envOf と同じ）。ほかの種別の補足は、図に出ないので、ファイルにも入れない */
export const SUBLABEL_KINDS: EnvKind[] = ['shop', 'zone'];
/** パーツの照合用の値（内部 ID の要約値） */
export const partRef = (id: string): string => digest(`part:${id}`);
/** 体裁を、ファイルに書く形にする。未確認の間は、確認の根拠は図に出ないので、書かない */
const finishOut = (f: Finish): Finish => ({ ...f, dimensionNote: f.dimension === 'unconfirmed' ? '' : f.dimensionNote });

// ── 書き出し ────────────────────────────────────────────────

const angleOut = (a: number | undefined, turn = 180): { angle?: number } => (normAngle(a, turn) !== 0 ? { angle: normAngle(a, turn) } : {});
/** 文字の向き・大きさ（決めてあるものだけ） */
const textOut = (o: { textAngle?: number; textSize?: number }): { textAngle?: number; textSize?: number } => {
  const ta = normAngle(o.textAngle, 360), ts = textSizeOf(o.textSize);
  return { ...(ta !== 0 ? { textAngle: ta } : {}), ...(ts !== undefined ? { textSize: ts } : {}) };
};
/** imgKey は、画像の番号（案件の images の見出し）→ ファイルの中の番号。無い画像（案件に画像が残っていないもの）は、画像なしの枠として書く */
const envOut = (e: EnvElement, imgKey?: Map<string, string>): LayoutFileEnv => ({
  kind: e.kind, x: e.x, y: e.y, w: e.w, h: e.h, label: e.label ?? '',
  ...(e.sublabel && SUBLABEL_KINDS.includes(e.kind) ? { sublabel: e.sublabel } : {}),
  ...(e.tone ? { tone: e.tone } : {}),
  ...(e.dir ? { dir: e.dir } : {}),
  ...angleOut(e.angle, envTurn(e.kind)),
  // フリーパーツ（版 3）だけが持つ項目
  ...(isFreeKind(e.kind) ? {
    ...(e.kind === 'image' ? {} : textOut(e)),
    ...(e.hollow === true ? { hollow: true as const } : {}),
    ...(e.back === true ? { back: true as const } : {}),
    ...(e.venue === true && e.kind !== 'image' ? { venue: true as const } : {}),
    ...(e.kind === 'image' && e.img && imgKey?.has(e.img) ? { img: imgKey.get(e.img)! } : {}),
    ...(e.kind === 'image' && e.flipX === true ? { flipX: true as const } : {}),
    ...(e.kind === 'image' && e.flipY === true ? { flipY: true as const } : {}),
  } : {}),
});
/**
 * 会場図（画像と、置き方）を、ファイルに書く形にする。画像は、置き方があるとき・雛形のときに入れる（呼ぶ側が決める）。
 * 画像の id（要約値）は、書かない（読み込む側が、画像から作り直す）。置き方の、縮尺を合わせた印（scaled）は、合わせた画像の要約値のまま書く:
 * 読み込んだ側で、同じ画像が会場に入れば、印は生きる。別の画像に対しては、無いものとして扱われる（layout.ts の matchBg）
 */
const mapOut = (map: VenueMap | undefined, bg: LayoutBg | undefined): { bg?: LayoutBg; map?: LayoutFileMap } => {
  const place = map ? hydrateBg(bg) : undefined;                // 画像の無い置き方は、書かない（読み込んだ側で、敷くものが無い）
  return { ...(place ? { bg: place } : {}), ...(map ? { map: { src: map.src, w: map.w, h: map.h } } : {}) };
};
/**
 * ファイルの版。そのファイルを、欠けずに読める、いちばん古い版にする（前の版のアプリでも、読み込めるものは、読み込めるように）:
 * パーツの形・色・絵・設置区分・重なり順を使っていれば、版 4。
 * フリーパーツ・新しい色・1 台だけの寸法・文字の向きと大きさ・図に出す項目・用紙の向き・画像を使っていれば、版 3。
 * 傾き・会場図を使っていれば、版 2。どれも使っていなければ、版 1
 */
const versionOf = (layout: LayoutFile['layout'], map: LayoutFileMap | undefined, images?: Record<string, LayoutFileImage>, parts: LayoutFilePart[] = []): number => {
  if (parts.some((p) => p.shape || p.tone || p.icon || p.mount) || layout.items.some((i) => i.z !== undefined)) return 4;
  const v3 = !!images || !!layout.paper || !!layout.finish?.show
    || layout.env.some((e) => isFreeKind(e.kind) || (e.tone !== undefined && !OLD_TONES.includes(e.tone)))
    || layout.items.some((i) => i.w !== undefined || i.h !== undefined || i.textAngle !== undefined || i.textSize !== undefined);
  if (v3) return 3;
  return map || layout.bg || layout.env.some((e) => e.angle) || layout.items.some((i) => i.angle) ? 2 : 1;
};
/** 重なり順として、書ける値か（整数。読めないものは、書かない＝設置区分に従う） */
const zOf = (v: unknown): number | undefined =>
  (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= LIMIT.items ? Math.round(v) : undefined);
const factOut = (f: VenueFact): LayoutFileFact => ({ label: f.label, value: f.value, basis: f.basis, source: f.source, checkedAt: f.checkedAt });
/** パーツ 1 台だけの寸法として、書ける値か（0.1cm 単位。読めないものは、書かない＝パーツの寸法に従う） */
const sizeOf = (v: unknown): number | undefined =>
  (typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= LIMIT.part ? Math.round(v * 10) / 10 : undefined);

/**
 * 会場の雛形のファイル。会場のもの（区画・動線を除く周辺環境）・未確認事項・寸法の確認状況・会場情報と、
 * 会場図（背景の画像。あれば。雛形での置き方も）だけを入れる
 */
export function buildTemplateFile(venue: Pick<Venue, 'name' | 'template' | 'facts' | 'map'>): LayoutFile {
  const t = venue.template;
  const m = mapOut(venue.map, t.bg);
  const layout: LayoutFile['layout'] = {
    width: t.width, height: t.height, env: venueEnv(t.env).map((e) => envOut(e)), items: [], groups: [], caption: '', notes: t.notes ?? '',
    ...(t.finish ? { finish: finishOut({ ...defaultFinish(), dimension: t.finish.dimension, dimensionNote: t.finish.dimensionNote }) } : {}),
    ...(m.bg ? { bg: m.bg } : {}),
  };
  return {
    format: LAYOUT_FILE_FORMAT, version: versionOf(layout, m.map), kind: 'venue-template', name: venue.name,
    layout,
    parts: [],
    facts: (venue.facts ?? []).map(factOut),
    ...(m.map ? { map: m.map } : {}),
  };
}

/**
 * 案件のレイアウトのファイル。使っているパーツは、寸法と区分だけを入れる（単価・保有数は入れない）。
 * map は、会場図（背景の画像）。このレイアウトに敷いてある（置き方がある）ときだけ、画像と置き方を入れる。
 * images は、案件に持っている画像（フリーパーツ）。レイアウトで使っているものだけを入れる
 */
export function buildLayoutFile(venueName: string, layout: Layout, partTypes: PartType[], map?: VenueMap, images?: Record<string, PartImage>): LayoutFile {
  const used = [...new Set(layout.items.map((i) => i.partTypeId))];
  const keyOf = new Map<string, string>();
  const parts: LayoutFilePart[] = [];
  for (const id of used) {
    const pt = partTypes.find((t) => t.id === id);
    if (!pt) continue;                                    // 種別が削除済みのパーツは、書き出さない（寸法が分からない）
    const key = `p${parts.length + 1}`;
    keyOf.set(id, key);
    parts.push({
      key, shortName: pt.shortName, category: pt.category, widthCm: pt.widthCm, depthCm: pt.depthCm, numbered: pt.numbered,
      ...(pt.category === 'chair' ? { seatRole: pt.seatRole ?? 'work' } : {}),
      ...partLook(pt),
      ref: partRef(pt.id),
    });
  }
  const groupKey = new Map(layout.groups.map((g, i) => [g.id, `g${i + 1}`]));
  const items: LayoutFileItem[] = layout.items.filter((i) => keyOf.has(i.partTypeId)).map((i) => ({
    part: keyOf.get(i.partTypeId)!, x: i.x, y: i.y, rot: i.rot,
    ...(i.groupId && groupKey.has(i.groupId) ? { group: groupKey.get(i.groupId)! } : {}),
    ...(i.label ? { label: i.label } : {}),
    ...angleOut(i.angle),
    ...(sizeOf(i.w) !== undefined ? { w: sizeOf(i.w) } : {}),
    ...(sizeOf(i.h) !== undefined ? { h: sizeOf(i.h) } : {}),
    ...textOut(i),
    ...(zOf(i.z) !== undefined ? { z: zOf(i.z) } : {}),
  }));
  const usedGroups = new Set(items.map((i) => i.group).filter(Boolean));
  const m = mapOut(layout.bg ? map : undefined, layout.bg);
  // 画像（フリーパーツ）: レイアウトで使っていて、案件に画像が残っているものだけを、ファイルの中の番号で入れる
  const imgKey = new Map<string, string>();
  const fileImages: Record<string, LayoutFileImage> = {};
  for (const e of layout.env) {
    const im = e.kind === 'image' && e.img ? images?.[e.img] : undefined;
    if (!im || !e.img || imgKey.has(e.img)) continue;
    const key = `m${imgKey.size + 1}`;
    imgKey.set(e.img, key);
    fileImages[key] = { src: im.src, w: im.w, h: im.h };
  }
  const out: LayoutFile['layout'] = {
    width: layout.width, height: layout.height, env: layout.env.map((e) => envOut(e, imgKey)), items,
    groups: layout.groups.map((g) => ({ key: groupKey.get(g.id)!, name: g.name })).filter((g) => usedGroups.has(g.key)),
    caption: layout.caption, notes: layout.notes,
    ...(layout.finish ? { finish: finishOut(layout.finish) } : {}),
    ...(m.bg ? { bg: m.bg } : {}),
    ...(layout.paper === 'portrait' || layout.paper === 'landscape' ? { paper: layout.paper } : {}),
  };
  const withImages = imgKey.size > 0 ? fileImages : undefined;
  return {
    format: LAYOUT_FILE_FORMAT, version: versionOf(out, m.map, withImages, parts), kind: 'layout', name: venueName,
    layout: out,
    parts,
    facts: [],
    ...(m.map ? { map: m.map } : {}),
    ...(withImages ? { images: withImages } : {}),
  };
}

export function layoutFileName(kind: LayoutFileKind, name: string): string {
  return `${cleanFileName(`${kind === 'venue-template' ? '会場雛形' : 'レイアウト'}_${name || '名称未設定'}`)}.json`;
}

// ── 読み込み（検証） ──────────────────────────────────────────

export type ParseResult = { ok: true; file: LayoutFile } | { ok: false; message: string };

class Bad extends Error {}
const bad = (what: string): never => { throw new Bad(what); };
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown, what: string, min: number, max: number): number =>
  (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : bad(`${what}（数値が読めないか、範囲の外です）`));
/** 改行・タブ以外の制御文字が入っているか（図を画像にするときに読めなくなり、出力が失敗する文字） */
const hasControl = (s: string): boolean => {
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if ((c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d) || c === 0x7f) return true;
  }
  return false;
};
const str = (v: unknown, what: string, max = LIMIT.text): string => {
  if (typeof v !== 'string' || v.length > max) return bad(`${what}（文字が読めないか、長すぎます）`);
  if (hasControl(v)) return bad(`${what}（使えない文字が入っています）`);
  return v;
};
const optStr = (v: unknown, what: string, max = LIMIT.text): string => (v === undefined || v === null ? '' : str(v, what, max));
const oneOf = <T extends string>(v: unknown, list: readonly T[], what: string): T =>
  (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : bad(`${what}（知らない種類です）`));
const arr = (v: unknown, what: string, max: number): unknown[] =>
  (v === undefined ? [] : Array.isArray(v) && v.length <= max ? v : bad(`${what}（一覧が読めないか、多すぎます）`));
/** 傾き（無ければ、傾きなし）。0 以上 180 未満（フリーパーツは、360 未満）にそろえ、0 のときは、項目を持たない */
const angleIn = (v: unknown, what: string, turn = 180): { angle?: number } => {
  if (v === undefined || v === null) return {};
  const a = normAngle(num(v, what, -3600, 3600), turn);
  return a !== 0 ? { angle: a } : {};
};
/** 文字の向き・大きさ（無ければ、横書き・自動）。版 3 */
const textIn = (o: Record<string, unknown>, what: string): { textAngle?: number; textSize?: number } => {
  const ta = o.textAngle === undefined || o.textAngle === null ? 0 : normAngle(num(o.textAngle, `${what}の文字の向き`, -3600, 3600), 360);
  const ts = o.textSize === undefined || o.textSize === null ? undefined : textSizeOf(num(o.textSize, `${what}の文字の大きさ`, 0.1, 100000));
  return { ...(ta !== 0 ? { textAngle: ta } : {}), ...(ts !== undefined ? { textSize: ts } : {}) };
};

/** ファイルの文字列を読む。形が正しければ ok、そうでなければ理由を返す（取り込まない） */
export function parseLayoutFile(text: string): ParseResult {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, message: 'ファイルを読み込めませんでした（JSON 形式ではありません）。' }; }
  if (!isObj(raw) || raw.format !== LAYOUT_FILE_FORMAT) {
    return { ok: false, message: 'このアプリのレイアウトファイルではありません（バックアップのファイルは、「データ」の画面から読み込みます）。' };
  }
  if (typeof raw.version !== 'number' || raw.version < 1) return { ok: false, message: 'ファイルの版が読めません。' };
  if (raw.version > LAYOUT_FILE_VERSION) return { ok: false, message: '新しい版のアプリで作られたファイルです。アプリを最新にしてから読み込んでください。' };
  try {
    const kind = oneOf<LayoutFileKind>(raw.kind, ['venue-template', 'layout'], 'ファイルの種類');
    const l = isObj(raw.layout) ? raw.layout : bad('レイアウト');
    const parts: LayoutFilePart[] = arr(raw.parts, 'パーツ', LIMIT.parts).map((p, i) => {
      const o = isObj(p) ? p : bad(`パーツ ${i + 1} 件目`);
      const what = `パーツ ${i + 1} 件目`;
      const category = oneOf<PartCategory>(o.category, CATEGORIES, `${what}の区分`);
      return {
        key: str(o.key, `${what}の番号`, 40), shortName: optStr(o.shortName, `${what}の表示名`), category,
        widthCm: num(o.widthCm, `${what}の幅`, 1, LIMIT.part), depthCm: num(o.depthCm, `${what}の奥行`, 1, LIMIT.part),
        numbered: o.numbered === true,
        ...(category === 'chair' ? { seatRole: o.seatRole === 'other' ? 'other' as const : 'work' as const } : {}),
        // 形・色・絵・設置区分（版 4）。このアプリの知らない値（新しい版で足したもの）は、無いものとして読む（図は、区分の形・色で出る）
        ...partLook(o as Pick<PartType, 'shape' | 'tone' | 'icon' | 'mount'>),
        ...(o.ref ? { ref: str(o.ref, `${what}の照合用の値`, 40) } : {}),
      };
    });
    const partKeys = new Set(parts.map((p) => p.key));
    if (partKeys.size !== parts.length) bad('パーツの番号（重複しています）');
    const groups: LayoutFileGroup[] = arr(l.groups, 'グループ', LIMIT.groups).map((g, i) => {
      const o = isObj(g) ? g : bad(`グループ ${i + 1} 件目`);
      return { key: str(o.key, `グループ ${i + 1} 件目の番号`, 40), name: str(o.name, `グループ ${i + 1} 件目の名称`) };
    });
    const groupKeys = new Set(groups.map((g) => g.key));
    if (groupKeys.size !== groups.length) bad('グループの番号（重複しています）');
    // レイアウトに置いた画像（版 3）: このアプリが取り込むときに作る形（JPEG・PNG の data URL）だけを受け取る
    let images: Record<string, LayoutFileImage> | undefined;
    if (raw.images !== undefined && raw.images !== null) {
      const m = isObj(raw.images) ? raw.images : bad('画像');
      const keys = Object.keys(m);
      if (keys.length > LIMIT.images) bad('画像（多すぎます）');
      const out: Record<string, LayoutFileImage> = {};
      let total = 0;
      keys.forEach((key, i) => {
        const what = `画像 ${i + 1} 枚目`;
        if (key.length > 40) bad(`${what}の番号`);
        const o = m[key];
        const im = isObj(o) ? o : bad(what);
        if (!isImageSrc(im.src)) bad(`${what}（画像として読めないか、大きすぎます）`);
        total += (im.src as string).length;
        out[key] = { src: im.src as string, w: Math.round(num(im.w, `${what}の幅`, 1, LIMIT.coord)), h: Math.round(num(im.h, `${what}の高さ`, 1, LIMIT.coord)) };
      });
      if (total > IMG_TOTAL_MAX) bad('画像（合計が、大きすぎます）');
      if (keys.length > 0) images = out;
    }
    const env: LayoutFileEnv[] = arr(l.env, '周辺環境', LIMIT.env).map((e, i) => {
      const o = isObj(e) ? e : bad(`周辺環境 ${i + 1} 件目`);
      const what = `周辺環境 ${i + 1} 件目`;
      const envKind = oneOf<EnvKind>(o.kind, ENV_KINDS, `${what}の種別`);
      const sublabel = o.sublabel ? str(o.sublabel, `${what}の補足`) : '';
      const free = isFreeKind(envKind);
      const img = envKind === 'image' && o.img !== undefined && o.img !== null ? str(o.img, `${what}の画像`, 40) : undefined;
      if (img !== undefined && !images?.[img]) bad(`${what}の画像（一覧にありません）`);
      return {
        kind: envKind,
        x: num(o.x, `${what}の位置`, -LIMIT.coord, LIMIT.coord), y: num(o.y, `${what}の位置`, -LIMIT.coord, LIMIT.coord),
        w: num(o.w, `${what}の幅`, 1, LIMIT.coord), h: num(o.h, `${what}の奥行`, 1, LIMIT.coord),
        label: optStr(o.label, `${what}の表示名`),
        // 補足は、図に描く種別（周辺店舗・区画）のものだけを受け取る（図に出ない欄の文字を、持ち込まない）
        ...(sublabel && SUBLABEL_KINDS.includes(envKind) ? { sublabel } : {}),
        ...(o.tone !== undefined && o.tone !== null ? { tone: oneOf<Tone>(o.tone, TONES, `${what}の色`) } : {}),
        ...(o.dir !== undefined && o.dir !== null ? { dir: oneOf<Dir>(o.dir, DIRS, `${what}の矢印`) } : {}),
        ...angleIn(o.angle, `${what}の傾き`, envTurn(envKind)),
        // フリーパーツ（版 3）だけが持つ項目（ほかの種別に付いていても、受け取らない＝図に出ないものを、持ち込まない）
        ...(free ? {
          ...(envKind === 'image' ? {} : textIn(o, what)),
          ...(o.hollow === true ? { hollow: true as const } : {}),
          ...(o.back === true ? { back: true as const } : {}),
          ...(o.venue === true && envKind !== 'image' ? { venue: true as const } : {}),
          ...(img !== undefined ? { img } : {}),
          ...(envKind === 'image' && o.flipX === true ? { flipX: true as const } : {}),
          ...(envKind === 'image' && o.flipY === true ? { flipY: true as const } : {}),
        } : {}),
      };
    });
    // 使っていない画像は、受け取らない
    if (images) {
      const used = new Set(env.map((e) => e.img).filter(Boolean));
      for (const k of Object.keys(images)) if (!used.has(k)) delete images[k];
      if (Object.keys(images).length === 0) images = undefined;
    }
    const items: LayoutFileItem[] = arr(l.items, 'パーツの配置', LIMIT.items).map((it, i) => {
      const o = isObj(it) ? it : bad(`配置 ${i + 1} 件目`);
      const what = `配置 ${i + 1} 件目`;
      const part = str(o.part, `${what}のパーツ`, 40);
      if (!partKeys.has(part)) bad(`${what}のパーツ（一覧にありません）`);
      const group = o.group === undefined || o.group === null ? undefined : str(o.group, `${what}のグループ`, 40);
      if (group !== undefined && !groupKeys.has(group)) bad(`${what}のグループ（一覧にありません）`);
      const label = optStr(o.label, `${what}の表示名`);
      return {
        part, x: num(o.x, `${what}の位置`, -LIMIT.coord, LIMIT.coord), y: num(o.y, `${what}の位置`, -LIMIT.coord, LIMIT.coord),
        rot: o.rot === 90 ? 90 : o.rot === 0 || o.rot === undefined ? 0 : bad(`${what}の向き`),
        ...(group !== undefined ? { group } : {}),
        ...(label ? { label } : {}),
        ...angleIn(o.angle, `${what}の傾き`),
        ...(o.w !== undefined && o.w !== null ? { w: Math.round(num(o.w, `${what}の幅`, 1, LIMIT.part) * 10) / 10 } : {}),
        ...(o.h !== undefined && o.h !== null ? { h: Math.round(num(o.h, `${what}の奥行`, 1, LIMIT.part) * 10) / 10 } : {}),
        ...textIn(o, what),
        ...(o.z !== undefined && o.z !== null ? { z: Math.round(num(o.z, `${what}の重なり順`, -LIMIT.items, LIMIT.items)) } : {}),
      };
    });
    const facts: LayoutFileFact[] = arr(raw.facts, '会場情報', LIMIT.facts).map((f, i) => {
      const o = isObj(f) ? f : bad(`会場情報 ${i + 1} 件目`);
      const what = `会場情報 ${i + 1} 件目`;
      return {
        label: optStr(o.label, `${what}の項目`), value: optStr(o.value, `${what}の内容`, 400),
        // 根拠が読めないものは「未確認」として受け取る（確認済みの情報として扱わない）
        basis: FACT_BASES.includes(o.basis as FactBasis) ? (o.basis as FactBasis) : 'unconfirmed',
        source: optStr(o.source, `${what}の出典`, 400), checkedAt: optStr(o.checkedAt, `${what}の確認日`, 20),
      };
    });
    const finish = l.finish === undefined || l.finish === null ? undefined : (hydrateFinish(l.finish) ?? bad('体裁'));
    if (finish && (hasControl(finish.credit) || hasControl(finish.dimensionNote))) bad('体裁（使えない文字が入っています）');
    // 会場図（版 2）: 画像は、このアプリが取り込むときに作る形（JPEG・PNG の data URL）だけを受け取る。置き方は、画像があるときだけ受け取る
    let map: LayoutFileMap | undefined;
    if (raw.map !== undefined && raw.map !== null) {
      const m = isObj(raw.map) ? raw.map : bad('会場図の画像');
      if (!isMapSrc(m.src)) bad('会場図の画像（画像として読めないか、大きすぎます）');
      map = { src: m.src as string, w: Math.round(num(m.w, '会場図の画像の幅', 1, LIMIT.coord)), h: Math.round(num(m.h, '会場図の画像の高さ', 1, LIMIT.coord)) };
    }
    let bg: LayoutBg | undefined;
    if (map && l.bg !== undefined && l.bg !== null) {
      bg = hydrateBg(l.bg) ?? bad('会場図の置き方');
      if (Math.abs(bg.x) > LIMIT.coord || Math.abs(bg.y) > LIMIT.coord || bg.w > LIMIT.coord || bg.h > LIMIT.coord) bad('会場図の置き方（範囲の外です）');
    }
    const file: LayoutFile = {
      format: LAYOUT_FILE_FORMAT, version: raw.version, kind, name: optStr(raw.name, '会場名'),
      layout: {
        width: num(l.width, '図面の幅', 100, LIMIT.coord), height: num(l.height, '図面の高さ', 100, LIMIT.coord),
        env, items, groups, caption: optStr(l.caption, 'タイトル下の注記'), notes: optStr(l.notes, '未確認事項', LIMIT.notes),
        ...(finish ? { finish } : {}),
        ...(bg ? { bg } : {}),
        ...(l.paper === 'portrait' || l.paper === 'landscape' ? { paper: l.paper } : {}),
      },
      parts, facts,
      ...(map ? { map } : {}),
      ...(images ? { images } : {}),
    };
    return { ok: true, file };
  } catch (e) {
    if (e instanceof Bad) return { ok: false, message: `ファイルの内容が正しくないため、読み込みませんでした：${e.message}` };
    throw e;
  }
}

// ── 取り込み ────────────────────────────────────────────────

/** imgId は、ファイルの中の画像の番号 → 画像の番号（画像の要約値）。画像の無いもの（雛形に入れるとき）は、画像なしで入れる */
const envIn = (e: LayoutFileEnv, imgId?: Map<string, string>): EnvElement => {
  const { img, ...rest } = e;
  return { id: genId(), ...rest, ...(img !== undefined && imgId?.has(img) ? { img: imgId.get(img)! } : {}) };
};

/** ファイルの会場図（背景の画像）。無ければ null。受け取った側が、会場マスタの行に入れる */
export function mapFromFile(file: LayoutFile): VenueMap | null {
  return file.map ? makeMap(file.map.src, file.map.w, file.map.h) : null;
}

/**
 * ファイルを、会場の雛形として取り込む。会場のもの（区画・動線を除く周辺環境）・図面サイズ・未確認事項・寸法の確認状況だけを写す。
 * パーツ・区画・動線は、ファイルにあっても入れない（雛形は会場のものだけを持つ）。
 * withBg は、ファイルの会場図（画像）も取り込むとき: 置き方を、ファイルのものにする。取り込まないとき・ファイルに置き方が無いときは、いまの置き方を残す
 */
export function templateFromFile(file: LayoutFile, prev: Layout, withBg = false): Layout {
  const f = file.layout.finish;
  // ファイルに寸法の確認状況があれば、それを写す。無ければ、雛形の確認状況は「未確認」に戻す（雛形に体裁が無ければ、無いまま）
  const finish = f ? { ...defaultFinish(), dimension: f.dimension, dimensionNote: f.dimensionNote } : finishAfterSwap(prev.finish, undefined);
  const { finish: _old, ...rest } = prev;
  return {
    ...rest,
    width: file.layout.width, height: file.layout.height,
    env: file.layout.env.filter((e) => !isEventEl(e)).map((e) => envIn(e)),
    items: [], groups: [],
    notes: file.layout.notes,
    // 体裁の付いた雛形には、体裁なしの頃の決まり文句の注記（「縮尺なし…」）を残さない
    ...(finish ? { caption: rest.caption === DEFAULT_CAPTION ? '' : rest.caption, finish } : {}),
    ...(withBg && file.map && file.layout.bg ? { bg: { ...file.layout.bg } } : {}),
  };
}

/** ファイルの会場情報を、新しい ID を振って取り出す */
export function factsFromFile(file: LayoutFile): VenueFact[] {
  return file.facts.map((f) => ({ id: genId(), ...f }));
}

/**
 * 会場情報を足す。いまの行は、消さない・書き換えない（根拠の記録を、取り込みで失わないため）。
 * 項目・内容・根拠・出典・確認日がすべて同じ行は、足さない（同じファイルを 2 回読み込んでも、増えない）。
 */
export function mergeFacts(current: VenueFact[], incoming: VenueFact[]): VenueFact[] {
  const keyOf = (f: VenueFact) => JSON.stringify([f.label, f.value, f.basis, f.source, f.checkedAt]);
  const have = new Set(current.map(keyOf));
  const out = [...current];
  for (const f of incoming) {
    const k = keyOf(f);
    if (have.has(k)) continue;
    have.add(k);
    out.push(f);
  }
  return out;
}

/**
 * ファイルのパーツと、図に出る性質（表示名・区分・寸法・番号の有無・椅子の役割）が同じパーツが、パーツマスタにあるか。
 * 1 個のパーツの描き方は、この性質だけで決まる。番号（T1・T2…）は、パーツの種別ごとに振るので、ファイルの別々のパーツを、
 * 別々のパーツに対応づければ（planLayoutImport）、取り込んだ図は、書き出した図と同じになる。
 */
function samePart(pt: PartType, p: LayoutFilePart): boolean {
  const a = partLook(pt), b = partLook(p);
  return pt.shortName === p.shortName && pt.category === p.category && pt.widthCm === p.widthCm && pt.depthCm === p.depthCm
    && pt.numbered === p.numbered && (p.category !== 'chair' || (pt.seatRole ?? 'work') === (p.seatRole ?? 'work'))
    // 形・色・絵・設置区分（Version 7.4）も、図に出る性質（決めていないものどうしは、これまでと同じ）
    && a.shape === b.shape && a.tone === b.tone && a.icon === b.icon && a.mount === b.mount;
}

const CATEGORY_NAME: Record<PartCategory, string> = {
  table: 'テーブル', chair: '椅子', banner: 'バナー', pop: 'POP', display: '展示台', partition: 'パーテーション', other: 'その他',
};
/**
 * 足すパーツの名称。ファイルには名称が無いので、区分・表示名・寸法から作る（あとで、パーツマスタで直せる）。
 * 例: テーブル「T」 150×60／椅子（制作席） 40×40／バナー 145×45（表示名が区分名に含まれるときは、重ねて書かない）
 */
export function importedPartName(p: Pick<LayoutFilePart, 'shortName' | 'category' | 'widthCm' | 'depthCm' | 'seatRole'>): string {
  const base = p.category === 'chair' ? `椅子（${p.seatRole === 'other' ? 'その他' : '制作席'}）` : CATEGORY_NAME[p.category];
  const short = p.shortName.replace(/\s+/g, ' ').trim();
  return `${base}${short && !base.includes(short) ? `「${short}」` : ''} ${p.widthCm}×${p.depthCm}`;
}

export interface LayoutImportPlan {
  /** 取り込むレイアウトの中身（版・出力の記録は含めない） */
  content: Pick<Layout, 'width' | 'height' | 'env' | 'items' | 'groups' | 'caption' | 'notes'> & { finish?: Finish; bg?: LayoutBg; paper?: PaperDir };
  /** レイアウトに置く画像（フリーパーツ）。見出しは、画像の番号（画像の要約値）。受け取った側が、案件に入れる */
  images?: Record<string, PartImage>;
  /** パーツマスタに足すパーツ（マスタに同じものが無かったもの）。単価 0・保有数 0 で足す＝試算の金額を変えない */
  newParts: PartType[];
  /** マスタにあるものを使ったパーツの種類数 */
  reusedParts: number;
}

/**
 * ファイルを、案件のレイアウトとして取り込む計画を立てる（まだ何も変えない）。
 * パーツは、マスタに同じものがあればそれを使い、無ければ単価 0 円・保有数 0 で足す。
 * withBg は、ファイルの会場図（画像）も取り込むとき（templateFromFile と同じ）
 */
export function planLayoutImport(file: LayoutFile, partTypes: PartType[], withBg = false): LayoutImportPlan {
  const idOf = new Map<string, string>();
  const newParts: PartType[] = [];
  // 配置に使われているパーツだけを対象にする（使われていないパーツを、マスタに足さない）
  const usedKeys = new Set(file.layout.items.map((i) => i.part));
  const wanted = file.parts.filter((x) => usedKeys.has(x.key));
  // ファイルの別々のパーツは、別々のパーツに対応づける（1 つにまとめると、番号の振り方と、種別ごとの個数・備品費が変わってしまう）
  const taken = new Set<string>();
  const take = (p: LayoutFilePart, t: PartType) => { taken.add(t.id); idOf.set(p.key, t.id); };
  // 1. 同じデータの中の、元と同じパーツ（内部 ID の要約値が同じで、図に出る性質も変わっていないもの）
  for (const p of wanted) {
    const hit = p.ref ? partTypes.find((t) => !taken.has(t.id) && partRef(t.id) === p.ref && samePart(t, p)) : undefined;
    if (hit) take(p, hit);
  }
  // 2. 図に出る性質が同じで、まだ対応づけていないパーツ（マスタの上から順に） 3. 無ければ、単価 0 円で足す
  const names = new Set(partTypes.map((t) => t.name));
  for (const p of wanted.filter((x) => !idOf.has(x.key))) {
    const hit = partTypes.find((t) => !taken.has(t.id) && samePart(t, p));
    if (hit) { take(p, hit); continue; }
    // 名称は、マスタ・この取り込みで足すものと重ならないようにする（同じ性質のパーツを 2 つ足すときは「（2）」を付ける）
    const base = importedPartName(p);
    let name = base;
    for (let n = 2; names.has(name); n += 1) name = `${base}（${n}）`;
    names.add(name);
    const pt: PartType = {
      id: genId(), name, shortName: p.shortName, category: p.category, widthCm: p.widthCm, depthCm: p.depthCm,
      numbered: p.numbered, unitCost: 0, costUnit: 'event', stockQty: 0,
      ...(p.category === 'chair' ? { seatRole: p.seatRole ?? 'work' } : {}),
      ...partLook(p),
    };
    newParts.push(pt);
    take(p, pt);
  }
  const reused = wanted.length - newParts.length;
  const groupId = new Map(file.layout.groups.map((g) => [g.key, genId()]));
  const groups: LayoutGroup[] = file.layout.groups.map((g) => ({ id: groupId.get(g.key)!, name: g.name }));
  const partOf = new Map([...partTypes, ...newParts].map((t) => [t.id, t]));
  const items: PlacedItem[] = file.layout.items.map((i) => {
    const pt = partOf.get(idOf.get(i.part)!);
    return {
      id: genId(), partTypeId: idOf.get(i.part)!, x: i.x, y: i.y, rot: i.rot,
      ...(i.group !== undefined ? { groupId: groupId.get(i.group)! } : {}),
      ...(i.label ? { label: i.label } : {}),
      ...(i.angle ? { angle: i.angle } : {}),
      // 1 台だけの寸法（パーツの寸法と同じ辺は、持たない＝パーツの寸法に従う）
      ...(i.w !== undefined && i.w !== pt?.widthCm ? { w: i.w } : {}),
      ...(i.h !== undefined && i.h !== pt?.depthCm ? { h: i.h } : {}),
      ...(i.textAngle ? { textAngle: i.textAngle } : {}),
      ...(i.textSize !== undefined ? { textSize: i.textSize } : {}),
      ...(i.z !== undefined ? { z: i.z } : {}),
    };
  });
  const alive = new Set(items.map((i) => i.groupId).filter(Boolean));
  // 画像（フリーパーツ）: 画像の番号は、画像から作り直す（ファイルの番号は、ファイルの中だけのもの）
  const imgId = new Map<string, string>();
  const images: Record<string, PartImage> = {};
  for (const [key, im] of Object.entries(file.images ?? {})) {
    const id = imageId(im.src);
    imgId.set(key, id);
    images[id] = { src: im.src, w: im.w, h: im.h };
  }
  return {
    content: {
      width: file.layout.width, height: file.layout.height, env: file.layout.env.map((e) => envIn(e, imgId)), items,
      groups: groups.filter((g) => alive.has(g.id)),
      caption: file.layout.caption, notes: file.layout.notes,
      ...(file.layout.finish ? { finish: file.layout.finish } : {}),
      ...(withBg && file.map && file.layout.bg ? { bg: { ...file.layout.bg } } : {}),
      ...(file.layout.paper ? { paper: file.layout.paper } : {}),
    },
    newParts, reusedParts: reused,
    ...(imgId.size > 0 ? { images } : {}),
  };
}

/**
 * 計画したレイアウトを、いまのレイアウトに入れる。版と出力の記録は、いまのものを残す
 * （出力済みの版なら、図が変わるので次の版になる。それは呼び出し側の commit が行う）。
 * 雛形のファイル（kind が venue-template）を案件に読み込むときは、これを使わない
 * （パーツ・区画が消えてしまう。templateFromFile で雛形の形にして、layout.ts の applyTemplate を使う）。
 */
export function applyLayoutImport(current: Layout, plan: LayoutImportPlan): Layout {
  const { finish: _old, ...rest } = current;
  // ファイルに体裁があれば、ファイルのもの。無ければ、いまの凡例・制作表記を残し、寸法の確認状況は「未確認」に戻す
  // （配置と寸法がファイルのものに入れ替わるので、前の「確認済み」を残さない）
  const finish = plan.content.finish ?? finishAfterSwap(current.finish, undefined);
  return {
    ...rest,
    width: plan.content.width, height: plan.content.height,
    env: plan.content.env, items: plan.content.items, groups: plan.content.groups,
    // 体裁のあるレイアウトには、体裁なしの頃の決まり文句（「縮尺なし…」）を持ち込まない（寸法の確認状況と二重になるため）
    caption: finish && plan.content.caption === DEFAULT_CAPTION ? '' : plan.content.caption,
    notes: plan.content.notes,
    ...(finish ? { finish } : {}),
    // 会場図の置き方は、ファイルの会場図（画像）を取り込むときだけ、ファイルのものにする。そうでなければ、いまの置き方を残す（rest にある）
    ...(plan.content.bg ? { bg: plan.content.bg } : {}),
    // PDF の用紙の向きも、ファイルにあれば、ファイルのもの（無ければ、いまのものを残す）
    ...(plan.content.paper ? { paper: plan.content.paper } : {}),
  };
}

/**
 * ファイルの会場名と、読み込み先の会場の名前（と、日報での別名）が、別の会場のものに見えるか。
 * 確認の文で知らせるために使う（読み込みは止めない。決めるのは利用者）。別の会場の雛形を、取り違えて読み込まないようにする。
 * 記号・括弧・空白だけの違いは、同じ名前として扱う（会場マスタの重複の警告と同じ見分け方）。どちらかが空なら、分からないので false。
 */
export function differentVenueName(fileName: string, venue: Pick<Venue, 'name' | 'reportNames'>): boolean {
  const a = looseVenueKey(fileName);
  const names = [venue.name, ...(venue.reportNames ?? [])].map(looseVenueKey).filter(Boolean);
  return a !== '' && names.length > 0 && !names.includes(a);
}

/** 取り込む前に見せる、中身の数（確認の文に使う）。zones は、案件ごとのもの（区画・動線と、「会場のもの」にしていない図形・テキスト・画像） */
export function fileSummary(file: LayoutFile): { venueEnv: number; zones: number; items: number; facts: number; map: boolean } {
  return {
    map: !!file.map,
    venueEnv: file.layout.env.filter((e) => !isEventEl(e)).length,
    zones: file.layout.env.filter((e) => isEventEl(e)).length,
    items: file.layout.items.length,
    facts: file.facts.length,
  };
}
