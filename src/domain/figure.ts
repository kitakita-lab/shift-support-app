// 配置図に「描かれる内容」の一覧（図のモデル）と、その指紋。
//
// 何のためか（作業ログ D-21）:
//   「同じ版番号の図は 1 種類だけ」を、エディタの外で起きる変更（案件名・会場名・会期・パーツマスタの寸法や表示名）にも広げる。
//   PDF を出力するとき、図のモデルから計算した短い値（指紋）を、版・日付と一緒に記録しておく。
//   いまの図の指紋が、その版を出力したときの指紋と違っていれば、図は「次の版（未出力）」として扱う。
//
// 取りこぼしを防ぐ決まり:
//   図（LayoutSvg）は、このモデルだけを見て描く。モデルに無いものは図に出ない＝指紋に入っていないものが図を変えることはない。
//   例外は 3 つだけで、いずれも指紋に入れない: 版番号（指紋から決まるもの）・作成日（毎日変わるもの）・編集用の表示（選択枠・補助グリッド。出力されない）。
//
// 会場図（背景の画像。Version 6.5）: 出力に入れる会場図は、モデルに入れる（画像の要約値と、置き方）。画像そのものは、モデルにも指紋にも入れない
// （描くときに、要約値の合う画像を、別に受け取る）。出力に入れない会場図（画面にだけ出す）は、編集用の表示なので、モデルに入れない。
import { DimensionStatus, Dir, EnvElement, EnvKind, Finish, FinishPart, Layout, LayoutBg, PartCategory, PartIcon, PartImage, PartShape, PartType, SeatRole, Tone, VenueMap } from '../types';
import { GroupLabel, buildLabels, drawOrder, envAngle, isFreeKind, itemSize, layoutTitle, matchBg, nextVersion, normAngle, noteLines, shows, textSizeOf } from './layout';
import { partLook } from './special';
import { compactDate, periodText } from './util';

export interface FigureEnv {
  id: string;
  kind: EnvKind;
  x: number; y: number; w: number; h: number;
  label: string;
  /** 以下は、その種別で実際に描画に使う場合だけ入る（使わない種別では入れない＝指紋に影響させない） */
  sublabel?: string;
  tone?: Tone;
  dir?: Dir;
  /** 傾き（度。0 より大きく 180 未満。フリーパーツは 360 未満）。傾けたものだけに入る（傾きの無いものの形・指紋を、これまでと同じに保つ） */
  angle?: number;
  // ── 以下は、フリーパーツ（Version 6.6）だけに入る ──
  /** 文字の向き（度。図の上での向き。0 は入れない）・文字の大きさ（決めてあるものだけ）。文字のあるものだけに入る */
  textAngle?: number;
  textSize?: number;
  /** 枠線だけ・備品の下に描く・画像の番号・画像の反転 */
  hollow?: true;
  back?: true;
  img?: string;
  flipX?: true;
  flipY?: true;
}
export interface FigureItem {
  id: string;
  /** 左上（cm）と、向きを反映した寸法（cm） */
  x: number; y: number; w: number; h: number;
  category: PartCategory;
  /** 椅子の役割（椅子以外は null）。色が変わる */
  role: SeatRole | null;
  /** パーツマスタに種別があるか（無ければ、削除済みを示す破線で描く） */
  known: boolean;
  /** 図に出す表示名（自動の番号、または手入力。空なら出さない） */
  label: string;
  /** 傾き（度。0 より大きく 180 未満）。傾けたものだけに入る */
  angle?: number;
  /**
   * 文字の向き（度。図の上での向き。Version 6.6）。文字のあるパーツのうち、向きを決めてあるもの・傾けてあるものに入る
   * （傾けたパーツの文字は、それまで、パーツと一緒に傾いていた。いまは、決めていなければ 0＝横書き。図が変わるので、指紋も変える）
   */
  textAngle?: number;
  /** 文字の大きさ（決めてあるものだけ） */
  textSize?: number;
  // ── 以下は Version 7.4（パーツマスタで決めたものだけに入る。決めていないパーツの形・指紋は、これまでと同じ） ──
  /** 形（円・楕円）・色・絵 */
  shape?: PartShape;
  tone?: Tone;
  icon?: PartIcon;
}

/** 会場図（背景）の、図に出る形。画像は、要約値（image）で指す */
export interface FigureBg {
  image: string;
  x: number; y: number; w: number; h: number;
  /** 傾き（度。0 以上 360 未満） */
  angle: number;
  /** 濃さ（0.1〜1） */
  opacity: number;
  /** 縮尺を合わせてあるか。合わせていない会場図を出力する図には、「縮尺は未確認」と入れる */
  scaled: boolean;
}
/**
 * 凡例の項目。図で実際に使っているものだけを、決まった言葉で出す。
 * パーツマスタの名称（利用者が付けた名前）は使わない: 名称に内部の事情（単価・仕入先など）を書いていても、図に出ないようにするため。
 */
export type LegendKey =
  | 'table' | 'seat' | 'chair' | 'sign' | 'display' | 'partition' | 'other'
  | 'passage' | 'entrance' | 'flow' | 'pillar' | 'power' | 'nogo';
export const LEGEND_ORDER: LegendKey[] = [
  'table', 'seat', 'chair', 'display', 'sign', 'partition', 'other', 'passage', 'entrance', 'flow', 'pillar', 'power', 'nogo',
];
export const LEGEND_LABEL: Record<LegendKey, string> = {
  table: 'テーブル', seat: '参加者席', chair: '椅子（商談・待合など）', display: '展示台・花材バー', sign: 'バナー・POP',
  partition: 'パーテーション', other: '装飾・その他', passage: '通路', entrance: '入口', flow: '参加者の動線',
  pillar: '柱', power: '電源', nogo: '設置不可',
};

/** 提出用の体裁（図に出る形）。体裁を有効にしていないレイアウトでは、モデルにこの項目が無い */
export interface FigureFinish {
  /** 凡例に出す項目（凡例を入れない・雛形の編集では空） */
  legend: LegendKey[];
  /** 制作表記（出さないときは ''） */
  credit: string;
  dimension: DimensionStatus;
  /** 確認の根拠（未確認のときは ''。図に出さないので、指紋にも入れない） */
  dimensionNote: string;
  /**
   * 体裁の描き方の世代（Version 6.6 から 2）。タイトル帯・図の下の描き方を変えたので、それまでに出力した版と、同じ図として扱わない
   * （指紋が変わり、次に出力するときに、次の版になる）
   */
  style: 2;
  /** 出さないもの（Version 6.6。案件の図で、出さないと決めたものだけ）: タイトル・作成日・版番号 */
  noTitle?: true;
  noDate?: true;
  noVersion?: true;
}

export interface FigureModel {
  /** タイトルの材料。版番号は含めない */
  title: { kind: 'project'; project: string; venue: string } | { kind: 'template'; venue: string };
  /** 会期（未入力なら ''） */
  period: string;
  caption: string;
  /** 未確認事項（空行を除いた行） */
  notes: string[];
  width: number;
  height: number;
  env: FigureEnv[];
  items: FigureItem[];
  groups: GroupLabel[];
  /** 提出用の体裁（有効にしているレイアウトだけ） */
  finish?: FigureFinish;
  /** 会場図（背景。出力に入れるものだけ。無い・非表示・出力に入れないレイアウトでは、モデルにこの項目が無い） */
  bg?: FigureBg;
}
export interface FigureContext {
  mode: 'project' | 'template';
  projectName: string;
  venueName: string;
  startDate: string;
  endDate: string;
  /** 会場図の画像（会場に、会場図があるときだけ。要約値と、画素数。画像そのものは、渡さない）。無ければ、置き方があっても、会場図は図に出ない */
  map?: { id: string; w: number; h: number };
}

/** 周辺環境 1 つを、その種別が実際に描画に使う項目だけにする */
function envOf(e: EnvElement): FigureEnv {
  const angle = envAngle(e);
  const base: FigureEnv = { id: e.id, kind: e.kind, x: e.x, y: e.y, w: e.w, h: e.h, label: e.label ?? '', ...(angle !== 0 ? { angle } : {}) };
  if (isFreeKind(e.kind)) {
    // フリーパーツ: 色・重なり（備品の下か）と、種別ごとに使うものだけ。「会場のもの」の印は、図に出ないので、入れない
    const back = e.back === true ? { back: true as const } : {};
    const tone = e.tone ?? 'gray';
    if (e.kind === 'image') {
      // 画像の名称は、図に描かない（一覧で見分けるための名前）
      return { ...base, label: '', img: typeof e.img === 'string' ? e.img : '', ...(e.flipX === true ? { flipX: true as const } : {}), ...(e.flipY === true ? { flipY: true as const } : {}), ...back };
    }
    const size = textSizeOf(e.textSize), ta = normAngle(e.textAngle, 360);
    const hasText = base.label !== '';
    return {
      ...base, tone,
      // テキストは、パーツの傾きが、そのまま文字の向き（文字の向きを、別には持たない）
      ...(hasText && e.kind !== 'label' && ta !== 0 ? { textAngle: ta } : {}),
      ...(hasText && size !== undefined ? { textSize: size } : {}),
      ...((e.kind === 'rect' || e.kind === 'round' || e.kind === 'ellipse' || e.kind === 'triangle') && e.hollow === true ? { hollow: true as const } : {}),
      ...back,
    };
  }
  switch (e.kind) {
    case 'shop': return { ...base, sublabel: e.sublabel ?? '', tone: e.tone ?? 'gray' };
    case 'wall': return { ...base, tone: e.tone === 'orange' ? 'orange' : 'gray' };       // 橙かそれ以外かだけが色を変える
    case 'entrance': return { ...base, dir: e.dir ?? 'left' };
    case 'text': return { ...base, tone: e.tone ?? 'gray' };
    case 'zone': return { ...base, sublabel: e.sublabel ?? '', tone: e.tone ?? 'purple' };
    case 'flow': return { ...base, dir: e.dir ?? 'right', tone: e.tone ?? 'orange' };
    default: return base;                                                                  // 会場区画・通路・階段・柱・電源・設置不可は色・補足・矢印を使わない
  }
}

/** 凡例に出す項目＝図で実際に使っているもの */
export function legendOf(env: FigureEnv[], items: FigureItem[]): LegendKey[] {
  const used = new Set<LegendKey>();
  for (const it of items) {
    if (!it.known) continue;
    if (it.category === 'chair') used.add(it.role === 'other' ? 'chair' : 'seat');
    else if (it.category === 'banner' || it.category === 'pop') used.add('sign');
    else used.add(it.category);
  }
  for (const e of env) {
    if (e.kind === 'passage' || e.kind === 'entrance' || e.kind === 'flow' || e.kind === 'pillar' || e.kind === 'power' || e.kind === 'nogo') used.add(e.kind);
  }
  return LEGEND_ORDER.filter((k) => used.has(k));
}

/**
 * 体裁を、図に出る形にする。雛形の編集では、寸法の確認状況だけを出す（凡例・制作表記は案件の図のもの）。
 * 出す・出さない（Version 6.6）は、案件の図だけに効く（雛形の編集では、タイトルを、いつも出す）
 */
function finishOf(f: Finish, env: FigureEnv[], items: FigureItem[], mode: FigureContext['mode']): FigureFinish {
  const project = mode === 'project';
  const off = (part: FinishPart) => project && !shows(f, part);
  return {
    legend: project && shows(f, 'legend') ? legendOf(env, items) : [],
    credit: project && shows(f, 'credit') ? f.credit.trim() : '',
    dimension: f.dimension,
    dimensionNote: f.dimension === 'unconfirmed' ? '' : f.dimensionNote.trim(),
    style: 2,
    ...(off('title') ? { noTitle: true as const } : {}),
    ...(off('date') ? { noDate: true as const } : {}),
    ...(off('version') ? { noVersion: true as const } : {}),
  };
}

// ── レイアウトに置く画像（フリーパーツの「画像」。案件の images に持つ。types.ts の PartImage） ──
/** 取り込むときに収める大きさ（data URL の文字数。1 枚）。案件の 1 件のドキュメント（共有データは 1MB まで）に、何枚か入る大きさにする */
export const IMG_MAX_CHARS = 80_000;
/** 受け取る大きさの上限（1 枚。これより大きい画像は、読み込まない。ファイル・バックアップから入ってくるもの） */
export const IMG_HARD_MAX = 200_000;
/** 1 つの案件に持てる画像の、合計の大きさ（文字数）。これを超えるときは、足さない */
export const IMG_TOTAL_MAX = 400_000;
/** レイアウトに置く画像として、受け取れる文字列か（JPEG・PNG の data URL。base64）。ほかの場所を指す URL は、受け取らない */
export function isImageSrc(src: unknown): src is string {
  return typeof src === 'string' && src.length <= IMG_HARD_MAX && /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(src);
}
/** 画像の番号（画像の要約値。同じ画像なら、同じ値。図の指紋に入る） */
export const imageId = (src: string): string => digest(src);
/**
 * 保存されていた画像の一覧を、形の正しいものだけにする。見出し（番号）が、画像の要約値と合わないものは、外す
 * （番号と画像が食い違って、違う図が、同じ版に見えないように）。1 枚も残らなければ undefined
 */
export function hydrateImages(raw: unknown): Record<string, PartImage> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, PartImage> = {};
  const size = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.round(v) : null);
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
    const r = v as Record<string, unknown>;
    const w = size(r.w), h = size(r.h);
    if (!isImageSrc(r.src) || w === null || h === null || imageId(r.src) !== id) continue;
    out[id] = { src: r.src, w, h };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
/** 画像の一覧の、合計の大きさ（文字数） */
export function imagesSize(images: Record<string, PartImage> | undefined): number {
  return Object.values(images ?? {}).reduce((n, i) => n + i.src.length, 0);
}

// ── 会場図の画像（会場マスタの行に持つ。types.ts の VenueMap） ──
/**
 * 取り込むときに収める大きさ（data URL の文字数）。画像は、会場マスタの行と一緒に保存する:
 * 共有データは 1 件 1MB まで・「この端末だけのデータ」は、ブラウザの保存領域（数 MB）を全データで分け合うので、小さく収める（export/image.ts が、この大きさまで縮める）
 */
export const MAP_MAX_CHARS = 300_000;
/** 受け取る大きさの上限（これより大きい画像は、読み込まない。ファイル・バックアップから入ってくるもの。共有データの 1 件 1MB に、余裕を持って収まる大きさ） */
export const MAP_HARD_MAX = 700_000;
/** 会場図として受け取れる画像の文字列か（JPEG・PNG の data URL。base64）。ほかの場所を指す URL は、受け取らない */
export function isMapSrc(src: unknown): src is string {
  return typeof src === 'string' && src.length <= MAP_HARD_MAX && /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(src);
}
/** 画像から、会場図を作る。id は、画像の要約値（同じ画像なら、同じ値。図の指紋に入る） */
export function makeMap(src: string, w: number, h: number): VenueMap {
  return { id: digest(src), src, w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)) };
}
/** 会場の行に、会場図を入れる・外す（null）。外すときは、項目そのものを持たない（会場図の無い会場の形を、これまでと同じに保つ） */
export function withMap<V extends { map?: VenueMap }>(venue: V, map: VenueMap | null): V {
  const { map: _old, ...rest } = venue;
  return (map ? { ...rest, map } : rest) as V;
}
/**
 * 保存されていた会場図を、形の正しいものだけにする。読めないもの・画像でないもの・大きすぎるものは、undefined（会場図なし）。
 * id は、画像から作り直す（保存されていた値は、使わない。画像と id が食い違って、違う図が、同じ版に見えないように）
 */
export function hydrateMap(raw: unknown): VenueMap | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const size = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.round(v) : null);
  const w = size(r.w), h = size(r.h);
  if (!isMapSrc(r.src) || w === null || h === null) return undefined;
  return makeMap(r.src, w, h);
}

/**
 * 会場図を、図に出る形にする。会場図の画像が無い（map が無い）・置き方が無い・非表示のときは、undefined。
 * 置き方は、いまの画像のものに直してから出す（layout.ts の matchBg。画像を置き換えたあとの、ほかのレイアウト）:
 * 枠が、画像の縦横比と違えば、枠の中に収めた形で出す（引き伸ばさない）。縮尺を合わせた印は、いまの画像で付けたものだけを、数える。
 * 出力に入れるもの（モデルに入れる）と、画面にだけ出すもの（編集用の表示）は、呼ぶ側が、置き方の noPrint で分ける
 */
export function figureBg(bg: LayoutBg | undefined, map: { id: string; w: number; h: number } | undefined): FigureBg | undefined {
  if (!bg || !map || bg.hidden) return undefined;
  const b = matchBg(bg, map);
  return { image: map.id, x: b.x, y: b.y, w: b.w, h: b.h, angle: normAngle(b.angle, 360), opacity: b.opacity, scaled: !!b.scaled };
}

export function figureModel(layout: Layout, partTypes: PartType[], ctx: FigureContext): FigureModel {
  const labels = buildLabels(layout, partTypes);
  const env = layout.env.map(envOf);
  // 描く順（奥から手前。Version 7.4）: 卓上・吊り下げのもの・重なり順を決めたものが無ければ、並び順そのまま（これまでと同じ）
  const items: FigureItem[] = drawOrder(layout.items, partTypes).map((it) => {
    const pt = partTypes.find((t) => t.id === it.partTypeId);
    const s = itemSize(it, pt);
    const category = pt?.category ?? 'other';
    const label = labels.items.get(it.id) ?? '';
    const { shape, tone, icon } = partLook(pt);
    const angle = normAngle(it.angle);
    const ta = normAngle(it.textAngle, 360), ts = textSizeOf(it.textSize);
    return {
      id: it.id, x: it.x, y: it.y, w: s.w, h: s.h, category,
      role: pt && category === 'chair' ? (pt.seatRole ?? 'work') : null,
      known: !!pt,
      // POP は表示名を枠の上に、絵のあるパーツは枠の下に、1 行で描く（改行は空白でつなぐ）。描かれる形にそろえておく（改行の有無だけで版が上がらないように）
      label: category === 'pop' || icon ? label.replace(/\n/g, ' ') : label,
      ...(angle !== 0 ? { angle } : {}),
      // 文字の向き・大きさ（Version 6.6）。文字のあるパーツだけ。傾けたパーツは、向きを決めていなくても入れる（0＝横書き。FigureItem の説明）
      ...(label !== '' && (ta !== 0 || angle !== 0) ? { textAngle: ta } : {}),
      ...(label !== '' && ts !== undefined ? { textSize: ts } : {}),
      ...(shape ? { shape } : {}),
      ...(tone ? { tone } : {}),
      ...(icon ? { icon } : {}),
    };
  });
  const bg = layout.bg?.noPrint ? undefined : figureBg(layout.bg, ctx.map);
  // 出す・出さない（Version 6.6）は、体裁のある案件の図だけに効く（体裁の無い図・雛形の編集は、これまでどおり）
  const on = (part: FinishPart) => !layout.finish || ctx.mode !== 'project' || shows(layout.finish, part);
  return {
    title: ctx.mode === 'project' ? { kind: 'project', project: ctx.projectName, venue: ctx.venueName } : { kind: 'template', venue: ctx.venueName },
    period: ctx.mode === 'project' && on('period') ? periodText(ctx.startDate, ctx.endDate) : '',
    caption: layout.caption,
    // 未確認事項は、出さないと決めていても、レイアウトには残る（内部の記録）。図に出すものだけを、モデルに入れる
    notes: on('notes') ? noteLines(layout.notes) : [],
    width: layout.width,
    height: layout.height,
    env,
    items,
    groups: labels.groups,
    // 体裁を有効にしていないレイアウトでは、項目そのものを作らない（従来の図・従来の指紋のまま）
    ...(layout.finish ? { finish: finishOf(layout.finish, env, items, ctx.mode) } : {}),
    // 会場図も、出力に入れるものがあるレイアウトだけ（無いレイアウトの図・指紋は、これまでと同じ）
    ...(bg ? { bg } : {}),
  };
}

/** 図面タイトル（版番号つき） */
export function figureTitle(m: FigureModel, version: number): string {
  if (m.title.kind === 'template') return `${m.title.venue || '会場'} 雛形`;
  return layoutTitle(m.title.project, m.title.venue, version, !m.finish?.noVersion);
}

/**
 * PDF のファイル名。例: ikyu_ラソラ札幌_20261113_イベント配置図_V1.pdf
 * 日付は会期の開始日。会期が図に出ない（未入力・不正）ときは、ファイル名にも入れない。
 */
export function pdfFileName(ctx: FigureContext, version: number): string {
  return `${figureFileBase(ctx, version)}.pdf`;
}
/** 画像（PNG）のファイル名。PDF と同じ名前で、拡張子だけが違う */
export function pngFileName(ctx: FigureContext, version: number): string {
  return `${figureFileBase(ctx, version)}.png`;
}
/** ファイル名に使えない文字をまとめて「_」にする */
export function cleanFileName(t: string): string {
  return t.replace(/[\\/:*?"<>|｜\s]+/g, '_').replace(/^_+|_+$/g, '');
}
function figureFileBase(ctx: FigureContext, version: number): string {
  const clean = cleanFileName;
  if (ctx.mode === 'template') return clean(`${ctx.venueName || '会場'}_雛形`);
  const date = periodText(ctx.startDate, ctx.endDate) ? compactDate(ctx.startDate) : '';
  return [ctx.projectName, ctx.venueName, date, 'イベント配置図', `V${version}`].map(clean).filter(Boolean).join('_');
}

// ── 指紋 ─────────────────────────────────────────────────────
/** 何が変わったかを示せるよう、区分ごとに指紋を取る */
export const SECTIONS = ['title', 'period', 'caption', 'notes', 'size', 'env', 'items', 'finish', 'bg'] as const;
export type Section = (typeof SECTIONS)[number];
export const SECTION_LABEL: Record<Section, string> = {
  title: '案件名・会場名', period: '会期', caption: 'タイトル下の注記', notes: '未確認事項',
  size: '図面サイズ', env: '周辺環境', items: 'パーツ（位置・寸法・種類・表示名）',
  finish: '体裁（図に出す項目・制作表記・寸法の確認状況）',
  bg: '会場図（背景）',
};
export type Fingerprint = Record<string, string>;

/** キーの順序によらない文字列（Firestore を経由するとキーの順序が変わるため） */
function stable(v: unknown): string {
  if (v === null || v === undefined || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`;
}
/** 文字列の短い要約値（53 ビット。改ざん対策ではなく、変化の検出用） */
export function digest(text: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}
/** 図のモデルを区分ごとに分ける。内部の ID（描画されない）は除く。並び順は重なり順なので残す */
function sections(m: FigureModel): Record<Section, unknown> {
  return {
    title: m.title,
    period: m.period,
    caption: m.caption,
    notes: m.notes,
    size: [m.width, m.height],
    env: m.env.map(({ id: _id, ...e }) => e),
    items: [m.items.map(({ id: _id, ...i }) => i), m.groups.map(({ groupId: _g, ...g }) => g)],
    finish: m.finish,
    bg: m.bg,
  };
}
/**
 * 体裁（finish）の区分は、体裁を有効にしているレイアウトだけに付ける。
 * 有効にしていないレイアウトの指紋は、Version 5 までと同じ 7 区分のまま（出力済みの版が「変わった」と判定されない）。
 * 体裁を有効にした・やめたときは、区分の有無が食い違うので「変わった」になる（図が変わるので、次の版になる）。
 * 会場図（bg）の区分も、同じ: 出力に入れる会場図があるレイアウトだけに付ける（無いレイアウトの指紋は、これまでと同じ）。
 */
export function fingerprint(m: FigureModel): Fingerprint {
  const d = sections(m);
  const out: Fingerprint = {};
  for (const s of SECTIONS) {
    if ((s === 'finish' || s === 'bg') && d[s] === undefined) continue;
    out[s] = digest(stable(d[s]));
  }
  return out;
}
/** 指紋が違う区分（無ければ空＝同じ図） */
export function changedSections(a: Fingerprint, b: Fingerprint): Section[] {
  return SECTIONS.filter((s) => a[s] !== b[s]);
}

// ── 版の状態（指紋で決める） ─────────────────────────────────────
export interface FigureState {
  /** 図に表示する版＝次に出力したときに記録される版 */
  version: number;
  /**
   * issued  … この版は出力済みで、図は出力したときと同じ（再出力しても同じ版・同じ図）
   * draft   … 未出力
   * changed … 作業中の版は出力済みだが、その後に図が変わった（エディタの外での変更）。次の版として未出力
   */
  status: 'issued' | 'draft' | 'changed';
  /** issued のとき: この版を最初に出力した日 */
  issuedAt?: string;
  /** changed のとき: 出力済みだった版と、変わった区分（指紋を記録する前の版で出力した記録なら null） */
  since?: { version: number; changed: Section[] | null };
}
export function figureState(layout: Layout, fp: Fingerprint): FigureState {
  const rec = layout.issued.find((v) => v.version === layout.version);
  if (!rec) return { version: layout.version, status: 'draft' };
  const changed = rec.fp ? changedSections(rec.fp, fp) : null;
  if (changed && changed.length === 0) return { version: layout.version, status: 'issued', issuedAt: rec.issuedAt };
  return { version: nextVersion(layout), status: 'changed', since: { version: layout.version, changed } };
}
/**
 * PDF を出力したことを記録する。図に表示していた版（figureState の version）を、いまの指紋つきで「出力済み」にする。
 * 出力済みで図が変わっていない版の再出力なら、何も変えない（同じ版・同じ日付のまま）。
 */
export function issue(layout: Layout, fp: Fingerprint, issuedAt: string): Layout {
  return issueAs(layout, figureState(layout, fp).version, fp, issuedAt);
}
/**
 * 「版 version として、指紋 fp の図を出力した」ことを、いまのレイアウトに記録する。
 * 出力の処理（画像化）には時間がかかるので、その間にレイアウトが変わっていることがある（共有データで、ほかの端末の変更が届いた場合など）。
 * 押した時点のレイアウトで丸ごと書き戻すと、その変更を消してしまう。記録だけを、いまのレイアウトに足す。
 *   - その版の記録が既にあれば、何も変えない（出力済みの版の出し直し）
 *   - 無ければ、記録を足す。作業中の版番号は、出力した版より小さくならないようにする
 * 記録した指紋と、いまの図が違っていれば、figureState が「次の版（未出力）」と判定する。
 */
export function issueAs(layout: Layout, version: number, fp: Fingerprint, issuedAt: string): Layout {
  if (layout.issued.some((v) => v.version === version)) return layout;
  return { ...layout, version: Math.max(layout.version, version), issued: [...layout.issued, { version, issuedAt, fp }] };
}
