// レイアウト操作（純関数）。UI からはここだけを呼び、試算側は countParts（calc.ts）で個数を読む。
import { Composite, DimensionStatus, EnvElement, EnvKind, Finish, Layout, PartType, PlacedItem } from '../types';
import { circled, genId } from './util';

export const DEFAULT_CAPTION = '配置確認用・縮尺なし／実寸・通路幅・防災条件は未確認';

/**
 * 体裁（finish）の無いレイアウト。保存済みのデータを読むとき・テストの土台に使う。
 * 新しく作る案件のレイアウトは withFinish を通す（seed.ts の newProject）。
 */
export function emptyLayout(width = 1440, height = 1130): Layout {
  return { width, height, env: [], items: [], groups: [], version: 1, issued: [], caption: DEFAULT_CAPTION, notes: '' };
}

// ── 提出用の体裁（Version 6） ─────────────────────────────────
// 凡例・制作表記・寸法の確認状況。図に出るので、内部情報は入れない。
// finish の無いレイアウト（それまでに作った案件）は、従来の図のまま描く＝既存の図と版を変えない。

export const DEFAULT_CREDIT = '企画・運営設計：KitaKita Lab';
export const DIMENSION_STATUSES: DimensionStatus[] = ['unconfirmed', 'partial', 'confirmed'];
export const DIMENSION_LABEL: Record<DimensionStatus, string> = {
  unconfirmed: '未確認（配置イメージ）', partial: '一部確認', confirmed: '確認済み',
};

/** 初期の体裁。寸法は「未確認」から始める（確認できるまで、縮尺のある図として出さない） */
export function defaultFinish(): Finish {
  return { legend: true, credit: DEFAULT_CREDIT, dimension: 'unconfirmed', dimensionNote: '' };
}

/** 保存されていた体裁を、形の正しいものだけにして返す（読めないときは undefined＝体裁なし） */
export function hydrateFinish(raw: unknown): Finish | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
  return {
    legend: r.legend !== false,
    credit: typeof r.credit === 'string' ? r.credit.slice(0, 80) : DEFAULT_CREDIT,
    // 読めない値は「未確認」にする（確認していないのに、確認済みの図として出さないため）
    dimension: DIMENSION_STATUSES.includes(r.dimension as DimensionStatus) ? (r.dimension as DimensionStatus) : 'unconfirmed',
    dimensionNote: text(r.dimensionNote, 80),
  };
}

/**
 * 新しく作るレイアウトに、体裁を付ける。寸法の確認状況は会場の雛形のもの（無ければ未確認）を引き継ぐ。
 * 体裁を付けたレイアウトは、タイトル下の注記を空から始める（「縮尺なし」などは、寸法の確認状況として図に出るため）。
 */
export function withFinish(layout: Layout, from?: Finish): Layout {
  const base = defaultFinish();
  return {
    ...layout,
    caption: layout.caption === DEFAULT_CAPTION ? '' : layout.caption,
    finish: from ? { ...base, dimension: from.dimension, dimensionNote: from.dimensionNote } : base,
  };
}

/**
 * 周辺環境・図面サイズを、ほかのもの（会場の雛形・ファイル）で置き換えたあとの体裁。
 *   - 置き換える前に体裁が無ければ、付けない（体裁を有効にしていないレイアウトは、そのまま）
 *   - 寸法の確認状況は、入ってくる側のもの。入ってくる側に無ければ「未確認」に戻す
 *     （寸法の出どころが入れ替わったのに、前の「確認済み」とスケールバーが残らないようにする）
 *   - 凡例・制作表記は、置き換える前のものを残す
 */
export function finishAfterSwap(mine: Finish | undefined, incoming: Finish | undefined): Finish | undefined {
  if (!mine) return undefined;
  return incoming
    ? { ...mine, dimension: incoming.dimension, dimensionNote: incoming.dimensionNote }
    : { ...mine, dimension: 'unconfirmed', dimensionNote: '' };
}

/** 会場の未確認事項のうち、まだ無い行を、後ろに足す（すでにある行は、消さない・並べ替えない） */
export function mergeNotes(mine: string, venue: string): string {
  const have = new Set(noteLines(mine));
  const add = noteLines(venue).filter((l) => !have.has(l));
  if (add.length === 0) return mine;
  return [...(mine.trim() === '' ? [] : [mine.replace(/\n+$/, '')]), ...add].join('\n');
}

/** 旧データ・欠損フィールドを補完する */
export function hydrateLayout(raw: Partial<Layout> | undefined): Layout {
  const base = emptyLayout();
  const finish = hydrateFinish(raw?.finish);
  return {
    width: raw?.width ?? base.width,
    height: raw?.height ?? base.height,
    env: raw?.env ?? [],
    items: raw?.items ?? [],
    groups: raw?.groups ?? [],
    version: raw?.version ?? 1,
    issued: raw?.issued ?? [],
    caption: raw?.caption ?? base.caption,
    notes: raw?.notes ?? '',
    ...(finish ? { finish } : {}),
  };
}

export interface Size { w: number; h: number }

export function itemSize(item: PlacedItem, pt: PartType | undefined): Size {
  const w = pt?.widthCm ?? 60;
  const h = pt?.depthCm ?? 60;
  return item.rot === 90 ? { w: h, h: w } : { w, h };
}

function booth(layout: Layout): EnvElement | undefined {
  return layout.env.find((e) => e.kind === 'booth');
}

const snapTo = (v: number, grid: number) => (grid > 0 ? Math.round(v / grid) * grid : v);

function clamp(layout: Layout, x: number, y: number, s: Size) {
  return {
    x: Math.min(Math.max(0, x), Math.max(0, layout.width - s.w)),
    y: Math.min(Math.max(0, y), Math.max(0, layout.height - s.h)),
  };
}

/** 新規パーツの初期位置。ブース左上から少しずつずらして重なりを避ける */
function spawnPoint(layout: Layout): { x: number; y: number } {
  const b = booth(layout);
  const ox = (b?.x ?? 0) + 30;
  const oy = (b?.y ?? 0) + 30;
  const n = layout.items.length % 12;
  return { x: ox + n * 20, y: oy + n * 20 };
}

/**
 * 置く場所の指定（図面上の点）。拡大表示している間は、見えている範囲の中心に置くために使う。
 * spread は、続けて足すときに、中心からずらしてよい幅（cm）。見えている範囲が狭い（大きく拡大している）ときに、ずらした先が、画面の外に出ないようにする。
 */
export interface At { x: number; y: number; spread?: number }

/**
 * at を中心にして置くときの左上（図面の中に収めたもの）。その位置に、すでに何かが置いてあるとき（続けて足したとき）は、
 * ぴったり重ならないよう、空いている所まで、少しずつずらす（右下へ 5 つ、ふさがっていれば、左上へ 5 つ。11 か所まで）。
 * 左上へも探すのは、図面の右下の角では、右下へずらしても、同じ所に収め直されるため。
 * ずらす幅は、ふつうは 20cm ずつ。spread が小さいときは、いちばん遠くても spread までになるように、狭める。
 */
function spawnAt(layout: Layout, at: At, s: Size, taken: (p: { x: number; y: number }) => boolean): { x: number; y: number } {
  const step = Math.min(20, Math.max(0, at.spread ?? 100) / 5);
  // ずらす起点は、図面の中に収めたあとの位置（at が図面の外にあっても、角から内側へ、ずらせるように）
  const base = clamp(layout, at.x - s.w / 2, at.y - s.h / 2, s);
  const cand = (n: number) => clamp(layout, Math.round(base.x + n * step), Math.round(base.y + n * step), s);
  for (const n of [0, 1, 2, 3, 4, 5, -1, -2, -3, -4, -5]) {
    const p = cand(n);
    if (!taken(p)) return p;
  }
  return cand(0);
}

export function addPart(layout: Layout, pt: PartType, at?: At): Layout {
  const p = at ? spawnAt(layout, at, { w: pt.widthCm, h: pt.depthCm }, (q) => layout.items.some((i) => i.x === q.x && i.y === q.y)) : spawnPoint(layout);
  const item: PlacedItem = { id: genId(), partTypeId: pt.id, rot: 0, ...p };
  const c = clamp(layout, item.x, item.y, itemSize(item, pt));
  return { ...layout, items: [...layout.items, { ...item, ...c }] };
}

/** 「−」ボタン用。その種別で最後に追加した1個を取り除く（グループ外を優先） */
export function removeLastPart(layout: Layout, partTypeId: string): Layout {
  const ofType = layout.items.filter((i) => i.partTypeId === partTypeId);
  if (ofType.length === 0) return layout;
  const loose = ofType.filter((i) => !i.groupId);
  const target = (loose.length > 0 ? loose : ofType).slice(-1)[0];
  return removeItems(layout, [target.id]);
}

export function removeItems(layout: Layout, ids: string[]): Layout {
  const set = new Set(ids);
  const items = layout.items.filter((i) => !set.has(i.id));
  const alive = new Set(items.map((i) => i.groupId).filter(Boolean));
  return { ...layout, items, groups: layout.groups.filter((g) => alive.has(g.id)) };
}

export function addComposite(layout: Layout, comp: Composite, partTypes: PartType[], at?: At): Layout {
  const groupId = genId();
  const members = comp.members.filter((m) => partTypes.some((t) => t.id === m.partTypeId));
  const draft: PlacedItem[] = members.map((m) => ({ id: genId(), partTypeId: m.partTypeId, x: m.dx, y: m.dy, rot: m.rot, groupId }));
  if (draft.length === 0) return layout;
  let p = spawnPoint(layout);
  if (at) {
    // 組み合わせ全体の外接矩形の中心を at に合わせ、図面の中に収める。続けて置いても、ぴったり重ならないよう、少しずつずらす
    const bb = bbox(draft, partTypes);
    const first = { x: draft[0].x - bb.x, y: draft[0].y - bb.y };          // 外接矩形の左上から見た、1 台目の位置
    const c = spawnAt(layout, at, { w: bb.w, h: bb.h }, (q) => layout.items.some((i) => i.x === q.x + first.x && i.y === q.y + first.y));
    p = { x: c.x - bb.x, y: c.y - bb.y };
  }
  const items = draft.map((i) => ({ ...i, x: p.x + i.x, y: p.y + i.y }));
  return {
    ...layout,
    items: [...layout.items, ...items],
    groups: [...layout.groups, { id: groupId, name: comp.name }],
  };
}

/** グループ解除。パーツは残り、個別に動かせるようになる */
export function ungroup(layout: Layout, groupId: string): Layout {
  return {
    ...layout,
    items: layout.items.map((i) => (i.groupId === groupId ? { ...i, groupId: undefined } : i)),
    groups: layout.groups.filter((g) => g.id !== groupId),
  };
}

/** ドラッグ対象の id 一覧（グループ所属なら全員） */
export function dragSet(layout: Layout, itemId: string): string[] {
  const it = layout.items.find((i) => i.id === itemId);
  if (!it) return [];
  if (!it.groupId) return [it.id];
  return layout.items.filter((i) => i.groupId === it.groupId).map((i) => i.id);
}

/**
 * ids を (dx, dy) 移動する。先頭要素を grid にスナップし、残りは同じ量だけ動かす（相対位置を保つ）。
 * 図面の外には出さない（全体の外接矩形でクランプ）。
 */
export function moveItems(
  layout: Layout, ids: string[], dx: number, dy: number, partTypes: PartType[], grid = 0,
): Layout {
  const set = new Set(ids);
  const moving = layout.items.filter((i) => set.has(i.id));
  if (moving.length === 0) return layout;
  const lead = moving[0];
  let ddx = snapTo(lead.x + dx, grid) - lead.x;
  let ddy = snapTo(lead.y + dy, grid) - lead.y;
  const bb = bbox(moving, partTypes);
  ddx = Math.min(Math.max(ddx, -bb.x), layout.width - (bb.x + bb.w));
  ddy = Math.min(Math.max(ddy, -bb.y), layout.height - (bb.y + bb.h));
  if (ddx === 0 && ddy === 0) return layout;
  return { ...layout, items: layout.items.map((i) => (set.has(i.id) ? { ...i, x: i.x + ddx, y: i.y + ddy } : i)) };
}

/** 中心を保ったまま 90° 回転（単体） */
export function rotateItem(layout: Layout, itemId: string, partTypes: PartType[]): Layout {
  return {
    ...layout,
    items: layout.items.map((i) => {
      if (i.id !== itemId) return i;
      const pt = partTypes.find((t) => t.id === i.partTypeId);
      const s = itemSize(i, pt);
      const next: PlacedItem = { ...i, rot: i.rot === 0 ? 90 : 0 };
      const ns = itemSize(next, pt);
      const c = clamp(layout, i.x + (s.w - ns.w) / 2, i.y + (s.h - ns.h) / 2, ns);
      return { ...next, ...c };
    }),
  };
}

const round1 = (v: number) => Math.round(v * 10) / 10;

/**
 * 選んだパーツ全体を、まとめて 90° 回す（全体の外接矩形の中心を軸に、時計回り）。Version 6.1。
 * L 字などの組み合わせの「向き」を変えるのに使う。4 回で、元の配置に戻る（位置は 0.1cm 単位）。1 個だけなら rotateItem と同じ。
 * 回したあとで図面の外に出る場合は、まとめて中に寄せる。回した形が、図面に入らない（図面より長い）ときは、回さない（同じレイアウトを返す）。
 */
export function rotateItems(layout: Layout, ids: string[], partTypes: PartType[]): Layout {
  const set = new Set(ids);
  const src = layout.items.filter((i) => set.has(i.id));
  if (src.length === 0) return layout;
  if (src.length === 1) return rotateItem(layout, src[0].id, partTypes);
  const ptOf = (id: string) => partTypes.find((t) => t.id === id);
  const bb = bbox(src, partTypes);
  const cx = bb.x + bb.w / 2, cy = bb.y + bb.h / 2;
  const turned = src.map((i) => {
    const s = itemSize(i, ptOf(i.partTypeId));
    const mx = i.x + s.w / 2, my = i.y + s.h / 2;
    // 画面は y が下向きなので、時計回りの 90° は (dx, dy) → (−dy, dx)
    const nx = cx - (my - cy), ny = cy + (mx - cx);
    const next: PlacedItem = { ...i, rot: i.rot === 0 ? 90 : 0 };
    const ns = itemSize(next, ptOf(i.partTypeId));
    return { ...next, x: round1(nx - ns.w / 2), y: round1(ny - ns.h / 2) };
  });
  const nb = bbox(turned, partTypes);
  if (nb.w > layout.width || nb.h > layout.height) return layout;
  const c = clamp(layout, nb.x, nb.y, { w: nb.w, h: nb.h });
  const dx = c.x - nb.x, dy = c.y - nb.y;
  const byId = new Map(turned.map((i) => [i.id, { ...i, x: round1(i.x + dx), y: round1(i.y + dy) }]));
  return { ...layout, items: layout.items.map((i) => byId.get(i.id) ?? i) };
}

/**
 * 複製を置く位置のずらし量。右隣 → 入らなければ下 → 左 → 上の順に、元のものと重ならずに入る所を探す。
 * どこにも入らない（図面いっぱいの大きさ）ときは、少し斜めにずらす。図面の中に収める。
 */
function copyOffset(layout: Layout, b: { x: number; y: number; w: number; h: number }): { dx: number; dy: number } {
  const gap = 10;
  const tries = [
    { dx: b.w + gap, dy: 0 }, { dx: 0, dy: b.h + gap }, { dx: -(b.w + gap), dy: 0 }, { dx: 0, dy: -(b.h + gap) },
  ];
  const fits = (t: { dx: number; dy: number }) => b.x + t.dx >= 0 && b.y + t.dy >= 0 && b.x + t.dx + b.w <= layout.width && b.y + t.dy + b.h <= layout.height;
  const t = tries.find(fits);
  if (t) return t;
  // 入る範囲で、少し斜めにずらす（右・下が図面の端なら、左・上へ。元のものの真上に、ぴったり重ねない）
  const shift = (pos: number, size: number, max: number) => {
    if (pos + size + 20 <= max) return 20;
    if (pos >= 20) return -20;
    if (pos + size < max) return max - (pos + size);
    return pos > 0 ? -pos : 0;
  };
  return { dx: shift(b.x, b.w, layout.width), dy: shift(b.y, b.h, layout.height) };
}

/**
 * 選んだパーツを複製する（Version 6.1）。グループをまるごと選んでいれば、新しいグループとして複製する（L字③ のように、番号は自動で続く）。
 * グループの一部だけを選んでいる場合は、グループに入れずに複製する。表示名を手入力していれば、それも写す。
 * 返すのは、複製後のレイアウトと、複製したパーツの ID（選択を移すため。元のパーツの、レイアウトでの並び順と同じ順）。
 */
export function duplicateItems(layout: Layout, ids: string[], partTypes: PartType[]): { layout: Layout; ids: string[] } {
  const set = new Set(ids);
  const src = layout.items.filter((i) => set.has(i.id));
  if (src.length === 0) return { layout, ids: [] };
  const { dx, dy } = copyOffset(layout, bbox(src, partTypes));
  // まるごと選ばれているグループだけ、新しいグループにする
  const whole = new Map<string, string>();
  for (const g of layout.groups) {
    const members = layout.items.filter((i) => i.groupId === g.id);
    if (members.length > 0 && members.every((m) => set.has(m.id))) whole.set(g.id, genId());
  }
  const copies: PlacedItem[] = src.map((i) => {
    const { groupId: _g, ...rest } = i;
    const groupId = i.groupId ? whole.get(i.groupId) : undefined;
    return { ...rest, id: genId(), x: i.x + dx, y: i.y + dy, ...(groupId ? { groupId } : {}) };
  });
  const groups = [...layout.groups, ...layout.groups.filter((g) => whole.has(g.id)).map((g) => ({ id: whole.get(g.id)!, name: g.name }))];
  return { layout: { ...layout, items: [...layout.items, ...copies], groups }, ids: copies.map((c) => c.id) };
}

export function updateItem(layout: Layout, itemId: string, patch: Partial<PlacedItem>): Layout {
  return { ...layout, items: layout.items.map((i) => (i.id === itemId ? { ...i, ...patch } : i)) };
}

export function bbox(items: PlacedItem[], partTypes: PartType[]) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const i of items) {
    const s = itemSize(i, partTypes.find((t) => t.id === i.partTypeId));
    x1 = Math.min(x1, i.x); y1 = Math.min(y1, i.y);
    x2 = Math.max(x2, i.x + s.w); y2 = Math.max(y2, i.y + s.h);
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

// ── 周辺環境 ────────────────────────────────────────────────

const ENV_DEFAULTS: Record<EnvElement['kind'], Partial<EnvElement>> = {
  booth:    { w: 800, h: 700, label: '' },
  passage:  { w: 600, h: 120, label: '通路' },
  shop:     { w: 240, h: 300, label: '店舗名', tone: 'gray' },
  wall:     { w: 600, h: 8, label: '壁' },
  entrance: { w: 12, h: 180, label: '入口', dir: 'left' },
  stairs:   { w: 150, h: 110, label: '階段' },
  text:     { w: 160, h: 30, label: 'テキスト' },
  zone:     { w: 360, h: 300, label: '区画名', tone: 'purple' },
  flow:     { w: 240, h: 40, label: '', dir: 'right', tone: 'orange' },
  pillar:   { w: 60, h: 60, label: '' },
  power:    { w: 30, h: 30, label: '電源' },
  nogo:     { w: 200, h: 100, label: '設置不可' },
};

/**
 * 案件ごとの要素（区画・動線）か。会場の雛形には保存せず、雛形を読み込み直しても残す。
 * それ以外（通路・入口・柱・電源・設置不可範囲・周辺店舗など）は、会場のもの。
 */
export function isEventEnv(kind: EnvKind): boolean {
  return kind === 'zone' || kind === 'flow';
}

/** 区画を差し込む位置＝最後の「会場区画・通路」の直後（区画の上に、文字・入口などが描かれるようにする） */
function zoneIndex(env: EnvElement[]): number {
  let at = -1;
  env.forEach((e, i) => { if (e.kind === 'booth' || e.kind === 'passage' || e.kind === 'zone') at = i; });
  return at + 1;
}
function insertEnv(env: EnvElement[], el: EnvElement): EnvElement[] {
  if (el.kind !== 'zone') return [...env, el];
  const at = zoneIndex(env);
  return [...env.slice(0, at), el, ...env.slice(at)];
}

/** 新しい周辺環境の初期位置。会場区画があれば、その中に置く */
function envSpawn(layout: Layout, kind: EnvKind): { x: number; y: number } {
  const n = layout.env.length % 10;
  const b = booth(layout);
  if (b && (isEventEnv(kind) || kind === 'pillar' || kind === 'power' || kind === 'nogo')) return { x: b.x + 30 + n * 20, y: b.y + 50 + n * 20 };
  return { x: 40 + n * 20, y: 40 + n * 20 };
}

export function addEnv(layout: Layout, kind: EnvElement['kind'], at?: At): Layout {
  const d = ENV_DEFAULTS[kind];
  const el: EnvElement = { id: genId(), kind, ...envSpawn(layout, kind), w: 100, h: 100, label: '', ...d };
  // 拡大表示している間は、見えている範囲の中心に置く（続けて足しても、ぴったり重ならないよう、少しずつずらす）
  const p = at ? spawnAt(layout, at, { w: el.w, h: el.h }, (q) => layout.env.some((e) => e.x === q.x && e.y === q.y)) : { x: el.x, y: el.y };
  const c = clamp(layout, p.x, p.y, { w: el.w, h: el.h });
  return { ...layout, env: insertEnv(layout.env, { ...el, ...c }) };
}

/** 周辺環境の要素を複製する（Version 6.1）。区画は、元の区画と同じ決まりの位置に入る。返すのは、複製後のレイアウトと、複製の ID */
export function duplicateEnv(layout: Layout, id: string): { layout: Layout; id: string | null } {
  const src = layout.env.find((e) => e.id === id);
  if (!src) return { layout, id: null };
  const { dx, dy } = copyOffset(layout, src);
  const copy: EnvElement = { ...src, id: genId(), x: src.x + dx, y: src.y + dy };
  return { layout: { ...layout, env: insertEnv(layout.env, copy) }, id: copy.id };
}

/** いちばん小さい大きさ（cm）。これより小さくすると、図の上で押せなくなる */
export const MIN_ENV_SIZE = 5;

/**
 * 周辺環境の要素の幅・奥行を、指定した分だけ増減する（Version 6.1。スマホで、数値を打たずに大きさを変えるため）。
 * 左上の位置は変えない。小さくなりすぎず、図面の外にも出ないようにする。
 */
export function resizeEnv(layout: Layout, id: string, dw: number, dh: number): Layout {
  const e = layout.env.find((x) => x.id === id);
  if (!e) return layout;
  // 変えるのは、増減を指定した辺だけ（もう一方の辺は、下限より細くても、そのまま。壁の太さ 3cm などを、勝手に太らせない）
  // 下限（5cm）より細い辺を、さらに「−」で細くしようとしても、太らせない（そのまま）
  const fit = (size: number, d: number, room: number) => {
    if (d === 0) return size;
    const lo = d < 0 ? Math.min(size, MIN_ENV_SIZE) : MIN_ENV_SIZE;
    return Math.min(Math.max(lo, size + d), Math.max(lo, room));
  };
  const w = fit(e.w, dw, layout.width - e.x), h = fit(e.h, dh, layout.height - e.y);
  // 変わらないとき（下限・図面の端）は、同じレイアウトを返す（「元に戻す」の履歴と、版を、進めない）
  if (w === e.w && h === e.h) return layout;
  return { ...layout, env: layout.env.map((x) => (x.id === id ? { ...x, w, h } : x)) };
}

/** 数値で決めるときの、いちばん小さい大きさ（cm）。打った値は、そのまま使う（壁の太さ 3cm など）。0 以下には、しない */
export const MIN_TYPED_ENV_SIZE = 1;

/**
 * 周辺環境の要素の幅・奥行を、数値で決める（Version 6.3・Issue #107。「＋」を連打せずに、大きさを決めるため）。
 * 左上の位置は変えない。図面の外には出さない（図面の端までに収める）。0.1cm 単位にそろえる。
 * 指定しなかった辺・数として読めない値の辺は、そのまま。変わらないときは、同じレイアウトを返す（「元に戻す」の履歴と、版を、進めない）。
 */
export function sizeEnv(layout: Layout, id: string, size: { w?: number; h?: number }): Layout {
  const e = layout.env.find((x) => x.id === id);
  if (!e) return layout;
  const fit = (cur: number, v: number | undefined, room: number) => {
    if (v === undefined || !Number.isFinite(v)) return cur;
    const want = Math.max(MIN_TYPED_ENV_SIZE, round1(v));
    // 左上が、図面の端・外にあるもの（下の表で、位置を直に打ったもの）は、図面の端で切らない（切ると、打った値に関係なく、1cm になってしまう）
    return room >= MIN_TYPED_ENV_SIZE ? Math.min(want, room) : want;
  };
  const w = fit(e.w, size.w, layout.width - e.x), h = fit(e.h, size.h, layout.height - e.y);
  if (w === e.w && h === e.h) return layout;
  return { ...layout, env: layout.env.map((x) => (x.id === id ? { ...x, w, h } : x)) };
}

/**
 * 広い範囲を覆い、その上に備品を置くもの（会場区画・通路・区画）か（Version 6.4・Issue #107）。備品を置いている間（「パーツ配置」）は、図の上で選ばない
 * （何もない所と同じに扱う。小さい椅子を押しそこねたとき・選択を外そうとして空いた所を押したときに、下の区画・会場区画が選ばれて、
 *   次のなぞりで、区画が、中の備品ごと動いてしまうのを防ぐ）。
 */
export function isAreaEnv(kind: EnvKind): boolean {
  return kind === 'booth' || kind === 'passage' || kind === 'zone';
}

/**
 * 備品（パーツ）より上に描く周辺環境か（置いてはいけない場所・柱・電源・動線。パーツが重なっても、見えるようにする）。
 * それ以外の周辺環境は、備品の下に描く。図の上で重なった所を押したときに、どちらが上にあるかの判定にも使う
 */
export function isOverEnv(kind: EnvKind): boolean {
  return kind === 'nogo' || kind === 'pillar' || kind === 'power' || kind === 'flow';
}

/** 線として描くもの（壁・入口・動線）。細長い形（長い辺が、短い辺の 4 倍以上）のときは、つまみで、長さだけを変える */
const LINE_KINDS: ReadonlySet<EnvKind> = new Set<EnvKind>(['wall', 'entrance', 'flow']);
const THIN_RATIO = 4;

/**
 * 周辺環境の右下の角を、つまみで動かして、大きさを変える（Version 6.4・Issue #107。ドラッグでの大きさ変更）。
 * dx・dy は、動かし始めてからの、角の移動量（cm）。左上の位置は変えない。角は、吸着の間隔にそろえる（移動と同じ）。
 * 壁・入口・動線の、細長いものは、長い辺だけを変える（指のぶれで、壁の太さ・動線の幅が変わらないように。太さは、数値で決める）。
 * 通路・区画・店舗などは、細長くても、幅・奥行の両方を変えられる（通路の幅は、よく直す寸法）。
 * 小さくなりすぎず（5cm まで）、図面の外にも出ない。変わらないときは、同じレイアウトを返す（sizeEnv と同じ）。
 */
export function dragSizeEnv(layout: Layout, id: string, dx: number, dy: number, grid = 0): Layout {
  const e = layout.env.find((x) => x.id === id);
  if (!e) return layout;
  const thin = LINE_KINDS.has(e.kind) && Math.max(e.w, e.h) >= Math.min(e.w, e.h) * THIN_RATIO;
  // 動かしていない辺は、そのまま（吸着で、動かしていない辺の端数が、丸められないように）
  const side = (pos: number, size: number, d: number) => (d === 0 ? size : Math.max(MIN_ENV_SIZE, snapTo(pos + size + d, grid) - pos));
  const w = thin && e.h > e.w ? e.w : side(e.x, e.w, dx);
  const h = thin && e.w >= e.h ? e.h : side(e.y, e.h, dy);
  // 変えた辺だけを渡す（変えていない辺を、0.1cm にそろえ直す・図面の端で切る、ということをしない。図面の外へはみ出した壁の、長さだけを変えても、太さは変わらない）
  return sizeEnv(layout, id, { ...(w !== e.w ? { w } : {}), ...(h !== e.h ? { h } : {}) });
}

/**
 * 足したもの（before に無くて、after にあるもの）。足した直後に、それを選ぶために使う（Version 6.3）。
 * パーツは、足した順（組み合わせ配置なら、その全部）。周辺環境は、1 つ。
 */
export function addedIn(before: Layout, after: Layout): { itemIds: string[]; envId: string | null } {
  const items = new Set(before.items.map((i) => i.id)), env = new Set(before.env.map((e) => e.id));
  return {
    itemIds: after.items.filter((i) => !items.has(i.id)).map((i) => i.id),
    envId: after.env.find((e) => !env.has(e.id))?.id ?? null,
  };
}

export function updateEnv(layout: Layout, id: string, patch: Partial<EnvElement>): Layout {
  return { ...layout, env: layout.env.map((e) => (e.id === id ? { ...e, ...patch } : e)) };
}

export function removeEnv(layout: Layout, id: string): Layout {
  return { ...layout, env: layout.env.filter((e) => e.id !== id) };
}

export function moveEnv(layout: Layout, id: string, dx: number, dy: number, grid = 0): Layout {
  const e = layout.env.find((x) => x.id === id);
  if (!e) return layout;
  const c = clamp(layout, snapTo(e.x + dx, grid), snapTo(e.y + dy, grid), { w: e.w, h: e.h });
  // 動かないとき（図面の端）は、同じレイアウトを返す（「元に戻す」の履歴と、版を、進めない）
  if (c.x === e.x && c.y === e.y) return layout;
  return { ...layout, env: layout.env.map((x) => (x.id === id ? { ...x, ...c } : x)) };
}

/** 区画の中にあるもの（パーツと、周辺環境のうち動線・小さい区画） */
export interface ZoneContents { itemIds: string[]; envIds: string[] }

/**
 * 区画の中にあるもの（Version 6.1）。区画を、中身ごと動かすときに使う。
 *   - パーツ: 中心が、区画の中にあるもの。グループは、まとまりを崩さないよう、グループ全体の外接矩形の中心で決める
 *   - 動線: 枠の中心が、区画の中にあるもの
 *   - 区画の中の、小さい区画（中心が中にあり、面積が小さいもの）と、その中身。同じ大きさ・大きい区画は、重なっていても、含めない（互いに引っぱり合わない）
 * 会場のもの（入口・柱など）は、区画の中にあっても、含めない（会場のものは、会場の位置にあるため）。
 */
export function zoneContents(layout: Layout, zoneId: string, partTypes: PartType[]): ZoneContents {
  const top = layout.env.find((e) => e.id === zoneId && e.kind === 'zone');
  if (!top) return { itemIds: [], envIds: [] };
  // グループの中心は、区画ごとに計算し直さない
  const groupCenter = new Map<string, { x: number; y: number }>();
  const centerOf = (i: PlacedItem) => {
    if (!i.groupId) {
      const s = itemSize(i, partTypes.find((t) => t.id === i.partTypeId));
      return { x: i.x + s.w / 2, y: i.y + s.h / 2 };
    }
    let c = groupCenter.get(i.groupId);
    if (!c) {
      const b = bbox(layout.items.filter((x) => x.groupId === i.groupId), partTypes);
      c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
      groupCenter.set(i.groupId, c);
    }
    return c;
  };
  const zones = new Set<string>([top.id]);
  const items = new Set<string>(), envs = new Set<string>();
  const collect = (z: EnvElement) => {
    const inside = (p: { x: number; y: number }) => p.x >= z.x && p.x <= z.x + z.w && p.y >= z.y && p.y <= z.y + z.h;
    for (const i of layout.items) if (inside(centerOf(i))) items.add(i.id);
    for (const e of layout.env) {
      if (zones.has(e.id) || !inside({ x: e.x + e.w / 2, y: e.y + e.h / 2 })) continue;
      if (e.kind === 'flow') envs.add(e.id);
      else if (e.kind === 'zone' && e.w * e.h < z.w * z.h) { zones.add(e.id); envs.add(e.id); collect(e); }
    }
  };
  collect(top);
  // 返す順番は、レイアウトでの並び順（決まった順になるように）
  return { itemIds: layout.items.filter((i) => items.has(i.id)).map((i) => i.id), envIds: layout.env.filter((e) => envs.has(e.id)).map((e) => e.id) };
}

/**
 * d を [lo, hi] に収める。lo は 0 以下・hi は 0 以上として扱う（＝すでに、その向きにはみ出しているときは、それ以上はみ出させないだけで、引き戻さない。
 * 引き戻すと、縦に動かしただけなのに、横にも動く）。
 */
const within = (d: number, lo: number, hi: number) => Math.min(Math.max(d, Math.min(lo, 0)), Math.max(hi, 0));

/**
 * 区画を、中のパーツ・動線ごと動かす（Version 6.1）。寸法が分かって区画の位置を直すときに、中身を 1 つずつ動かさなくて済むようにする。
 * 吸着は、区画の左上に合わせる。区画と中身は、同じ量だけ動かす（相対位置を保つ）。
 * 図面の外には出さない: 区画と中身の全体の外接矩形が、図面の端に当たった所で止める（中身は、中心で決めるので、区画からはみ出していることがある。
 * 区画だけで止めると、はみ出した中身が、図面の外に出る）。すでに図面の外にあるもの（図面を小さくした・表で数値を入れた）は、それ以上、外へ出さない。
 * keep を渡すと、中身を決め直さずに、それを動かす（同じ区画を続けて動かす間は、初めに中にあったものだけを動かす。通り道にあるものを、巻き込まない）。
 * 区画でないものは、moveEnv と同じ。動かないときは、同じレイアウトを返す。
 */
export function moveZoneWithContents(
  layout: Layout, zoneId: string, dx: number, dy: number, partTypes: PartType[], grid = 0, keep?: ZoneContents,
): Layout {
  const z = layout.env.find((e) => e.id === zoneId);
  if (!z || z.kind !== 'zone') return moveEnv(layout, zoneId, dx, dy, grid);
  const { itemIds, envIds } = keep ?? zoneContents(layout, zoneId, partTypes);
  const items = new Set(itemIds), envs = new Set(envIds);
  envs.delete(zoneId);
  const movingItems = layout.items.filter((i) => items.has(i.id));
  const rects: { x: number; y: number; w: number; h: number }[] = [z, ...layout.env.filter((e) => envs.has(e.id))];
  if (movingItems.length > 0) rects.push(bbox(movingItems, partTypes));
  const x0 = Math.min(...rects.map((r) => r.x)), y0 = Math.min(...rects.map((r) => r.y));
  const x1 = Math.max(...rects.map((r) => r.x + r.w)), y1 = Math.max(...rects.map((r) => r.y + r.h));
  const ddx = within(snapTo(z.x + dx, grid) - z.x, -x0, layout.width - x1);
  const ddy = within(snapTo(z.y + dy, grid) - z.y, -y0, layout.height - y1);
  if (ddx === 0 && ddy === 0) return layout;
  return {
    ...layout,
    env: layout.env.map((e) => (e.id === zoneId || envs.has(e.id) ? { ...e, x: e.x + ddx, y: e.y + ddy } : e)),
    items: layout.items.map((i) => (items.has(i.id) ? { ...i, x: i.x + ddx, y: i.y + ddy } : i)),
  };
}

// ── 番号・ラベル ────────────────────────────────────────────

export interface GroupLabel { groupId: string; title: string; subtitle: string; x: number; y: number }

export interface Labels {
  /** itemId → 図面に表示するラベル（空文字は非表示） */
  items: Map<string, string>;
  groups: GroupLabel[];
}

/**
 * 表示ラベルを導出する（保存しない＝増減しても常に連番が保たれる）。
 * - グループ: 作成順に ①②… を振り、番号つきパーツは「①-1」形式
 * - グループ外の番号つきパーツ: 種別ごとに「表示名＋連番」（例: 商談席1）
 * - 番号なしパーツ: 表示名のみ（表示名が空なら非表示。椅子など）
 * - item.label が入力されていればそれを優先。その分の連番は使わず、残りを詰めて振る（①-1・受付・①-2）
 */
export function buildLabels(layout: Layout, partTypes: PartType[]): Labels {
  const ptOf = (id: string) => partTypes.find((t) => t.id === id);
  const items = new Map<string, string>();
  const groups: GroupLabel[] = [];
  const perType = new Map<string, number>();
  const obstacles: Rect[] = layout.items.map((i) => ({ x: i.x, y: i.y, ...itemSize(i, ptOf(i.partTypeId)) }));

  layout.groups.forEach((g, gi) => {
    const mark = circled(gi + 1);
    const members = layout.items.filter((i) => i.groupId === g.id);
    let k = 0;
    const tally = new Map<string, number>();
    for (const m of members) {
      const pt = ptOf(m.partTypeId);
      if (pt?.numbered) {
        // 表示名を手入力したものは連番を使わない（①-1・受付・①-2。作業ログ D-18）。台数（横◯台＋縦◯台）には数える
        if (!m.label) {
          k += 1;
          items.set(m.id, `${mark}-${k}`);
        }
        const key = m.rot === 90 ? '縦' : '横';
        tally.set(key, (tally.get(key) ?? 0) + 1);
      }
    }
    if (members.length === 0) return;
    const pos = groupLabelPoint(members, obstacles, partTypes);
    // 次のグループ名が同じ場所に重ならないよう、置いた名前も障害物に加える
    obstacles.push({ x: pos.x - 70, y: pos.y - 30, w: 140, h: 65 });
    const parts = ['横', '縦'].filter((d) => tally.has(d)).map((d) => `${d}${tally.get(d)}台`);
    groups.push({ groupId: g.id, title: `${g.name}${mark}`, subtitle: parts.join('＋'), ...pos });
  });

  for (const it of layout.items) {
    const pt = ptOf(it.partTypeId);
    if (it.label) { items.set(it.id, it.label); continue; }                   // 手入力が優先。連番は使わない
    if (items.has(it.id)) continue;
    if (pt?.numbered && !it.groupId) {
      const n = (perType.get(it.partTypeId) ?? 0) + 1;
      perType.set(it.partTypeId, n);
      items.set(it.id, `${pt.shortName}${n}`);
    } else {
      items.set(it.id, pt?.shortName ?? '');
    }
  }
  return { items, groups };
}

type Rect = { x: number; y: number; w: number; h: number };

/**
 * グループ名を置く位置。外接矩形の内側を格子状に探し、図面上のどのパーツ・既出のグループ名からも
 * 最も離れた点を選ぶ（L字の内側の空きに入る）。
 */
function groupLabelPoint(members: PlacedItem[], obstacles: Rect[], partTypes: PartType[]): { x: number; y: number } {
  const bb = bbox(members, partTypes);
  const fr = [0.15, 0.3, 0.5, 0.7, 0.85];
  let best = { x: bb.x + bb.w / 2, y: bb.y + bb.h / 2 };
  let bestD = -1;
  for (const fy of fr) {
    for (const fx of fr) {
      const c = { x: bb.x + bb.w * fx, y: bb.y + bb.h * fy };
      const d = Math.min(Infinity, ...obstacles.map((r) => {
        const dx = Math.max(r.x - c.x, 0, c.x - (r.x + r.w));
        const dy = Math.max(r.y - c.y, 0, c.y - (r.y + r.h));
        // 名前は横長なので、横方向の空きを厳しめ（1/2.2）に評価する。
        // 距離の 2 乗どうしで比べる（大小関係は同じ）。Math.hypot は丸め方がブラウザ任せで、僅差のときに選ぶ位置が
        // 端末によって変わると、図の指紋（版の判定）が端末ごとに食い違うため、四則演算だけで計算する
        const sx = dx / 2.2;
        return sx * sx + dy * dy;
      }));
      if (d > bestD) { bestD = d; best = c; }
    }
  }
  return best;
}

// ── 版管理 ──────────────────────────────────────────────────
// 守ること：「同じ版番号の図は 1 種類だけ」。出力（発行）した版の内容を変えたら、必ず新しい版番号にする。

export function isIssued(layout: Layout): boolean {
  return layout.issued.some((v) => v.version === layout.version);
}

/** これまでに使ったどの版（作業中の版・出力済みの版）よりも新しい版番号 */
export function nextVersion(layout: Layout): number {
  return Math.max(layout.version, ...layout.issued.map((v) => v.version)) + 1;
}

/** 発行済みの版に手を入れたら、次の版に自動で繰り上げる */
export function bumpIfIssued(layout: Layout): Layout {
  return isIssued(layout) ? { ...layout, version: nextVersion(layout) } : layout;
}

/**
 * 現在の版を「発行済み」として記録する（版番号だけで見た、いちばん単純な形）。
 * 画面からの PDF 出力は、図の内容の指紋も一緒に記録する figure.ts の issue を使う
 * （エディタの外で図が変わった場合に、版を繰り上げるため）。
 */
export function markIssued(layout: Layout, issuedAt: string): Layout {
  if (isIssued(layout)) return layout;
  return { ...layout, issued: [...layout.issued, { version: layout.version, issuedAt }] };
}

/**
 * 「元に戻す」。図面の内容は prev（履歴に積んであった状態）に戻すが、出力の記録は事実なので消さない。
 * - prev が「出力した時点の状態そのもの」なら、その版に戻る（内容が出力済みの図と一致するので版番号も同じでよい）
 * - それ以外で、いまの版が出力済みなら次の版にする（出力済みの版と違う内容を、同じ版番号で出さない）
 * - それ以外は、いまの作業中の版番号のまま
 */
export function undoTo(current: Layout, prev: Layout): Layout {
  const restored: Layout = { ...prev, issued: current.issued };
  // 出力済みの版は編集した時点で次の版に上がるので、「出力記録つきで履歴に残っている状態」＝出力した内容そのもの
  if (prev.issued.some((v) => v.version === prev.version)) return restored;
  return { ...restored, version: isIssued(current) ? nextVersion(current) : current.version };
}

/**
 * 周辺環境を会場雛形のもので置き換える（配置済みパーツ・注記・版の記録は残す）。
 * 雛形はコピーして使う（id を振り直す）。出力済みの版なら、図が変わるので次の版にする。
 */
export function applyTemplate(layout: Layout, template: Layout): Layout {
  // 会場のものは雛形で置き換え、案件ごとのもの（区画・動線）は残す
  let env = venueEnv(template.env).map((e) => ({ ...e, id: genId() }));
  for (const e of layout.env.filter((x) => isEventEnv(x.kind))) env = insertEnv(env, e);
  // 寸法の確認状況は会場のものなので、雛形に合わせる。雛形に無ければ「未確認」に戻す（体裁を有効にしていない案件は、体裁なしのまま）
  const finish = finishAfterSwap(layout.finish, template.finish);
  return bumpIfIssued({
    ...layout,
    width: template.width,
    height: template.height,
    env,
    // 会場の未確認事項（雛形に書いたもの）のうち、案件に無い行を足す。案件の行は消さない
    notes: mergeNotes(layout.notes, template.notes ?? ''),
    ...(finish ? { finish } : {}),
  });
}

/** 会場のもの（案件ごとの区画・動線を除いた周辺環境） */
export function venueEnv(env: EnvElement[]): EnvElement[] {
  return env.filter((e) => !isEventEnv(e.kind));
}

/**
 * 案件のレイアウトから、会場の雛形を作る（「この周辺環境を会場雛形として保存」）。
 * 会場のものだけを写す。区画・動線・パーツ・注記・版は入れない。寸法の確認状況は引き継ぐ。
 */
export function templateOf(layout: Layout, prev?: Layout): Layout {
  // 案件に体裁があれば、その寸法の確認状況を雛形に写す。無ければ、雛形の確認状況は「未確認」に戻す
  // （雛形の中身が、確認状況の分からない寸法に入れ替わるため。雛形に体裁が無ければ、無いまま）
  const finish = layout.finish
    ? { ...defaultFinish(), dimension: layout.finish.dimension, dimensionNote: layout.finish.dimensionNote }
    : finishAfterSwap(prev?.finish, undefined);
  const { finish: _old, ...base } = prev ?? emptyLayout();
  return {
    ...base,
    width: layout.width,
    height: layout.height,
    env: venueEnv(layout.env).map((e) => ({ ...e, id: genId() })),
    // 体裁の付いた雛形には、体裁なしの頃の決まり文句の注記（「縮尺なし…」）を残さない（寸法の確認状況と食い違うため）
    ...(finish ? { caption: base.caption === DEFAULT_CAPTION ? '' : base.caption, finish } : {}),
  };
}

export function layoutTitle(projectName: string, venueName: string, version: number): string {
  const head = [projectName, venueName].filter(Boolean).join('｜');
  return `${head} イベント配置図 V${version}`;
}

/** 未確認事項を行ごとの配列にする（空行は除く） */
export function noteLines(notes: string): string[] {
  return notes.split('\n').map((s) => s.trim()).filter(Boolean);
}

/** 重なっているパーツの組（警告用）。同一グループ内（L字の継ぎ目など）は対象外。5cm 以下の重なりは許容 */
export function findOverlaps(layout: Layout, partTypes: PartType[]): [PlacedItem, PlacedItem][] {
  const out: [PlacedItem, PlacedItem][] = [];
  const rs = layout.items.map((i) => ({ i, pt: partTypes.find((t) => t.id === i.partTypeId) }))
    .map(({ i, pt }) => ({ i, pt, ...itemSize(i, pt) }));
  for (let a = 0; a < rs.length; a++) {
    for (let b = a + 1; b < rs.length; b++) {
      const A = rs[a], B = rs[b];
      if (A.i.groupId && A.i.groupId === B.i.groupId) continue;
      const ox = Math.min(A.i.x + A.w, B.i.x + B.w) - Math.max(A.i.x, B.i.x);
      const oy = Math.min(A.i.y + A.h, B.i.y + B.h) - Math.max(A.i.y, B.i.y);
      // 接しているだけ・わずかな重なり(5cm以下)は許容
      if (ox > 5 && oy > 5) out.push([A.i, B.i]);
    }
  }
  return out;
}
