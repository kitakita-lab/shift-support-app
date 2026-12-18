// レイアウト操作（純関数）。UI からはここだけを呼び、試算側は countParts（calc.ts）で個数を読む。
import { Composite, DimensionStatus, EnvElement, EnvKind, Finish, FinishPart, Layout, LayoutBg, PartType, PlacedItem } from '../types';
import { circled, genId, sameValue } from './util';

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

/** 初期の体裁。寸法は「未確認」から始める（確認できるまで、縮尺のある図として出さない）。凡例は、出さない（Version 6.6） */
export function defaultFinish(): Finish {
  return { legend: false, credit: DEFAULT_CREDIT, dimension: 'unconfirmed', dimensionNote: '' };
}

// ── 図に出す・出さない（Version 6.6） ─────────────────────────────
// タイトル・会期・制作表記・作成日・版番号は、出すのが初期設定。凡例・未確認事項は、出さないのが初期設定（内部の確認用。内容は、消さずに持つ）。
// それまでに作ったレイアウト（凡例を「入れる」で保存してあるもの）も、同じ初期設定で読む（出したいものだけを、選んで出す）。

export const FINISH_PARTS: FinishPart[] = ['title', 'period', 'credit', 'date', 'version', 'legend', 'notes'];
export const FINISH_PART_LABEL: Record<FinishPart, string> = {
  title: 'タイトル', period: '会期', credit: '制作表記', date: '作成日', version: '版番号', legend: '凡例', notes: '未確認事項',
};
const SHOW_DEFAULT: Record<FinishPart, boolean> = { title: true, period: true, credit: true, date: true, version: true, legend: false, notes: false };

/** 図に出すか（体裁の無いレイアウトでは、初期設定） */
export function shows(f: Pick<Finish, 'show'> | undefined, part: FinishPart): boolean {
  const v = f?.show?.[part];
  return typeof v === 'boolean' ? v : SHOW_DEFAULT[part];
}

/** 出す・出さないを切り替える。初期設定と同じ値は、項目を持たない。凡例は、古い版のアプリのために、legend にも同じ値を書く */
export function setShow(f: Finish, part: FinishPart, on: boolean): Finish {
  const show: Partial<Record<FinishPart, boolean>> = {};
  for (const p of FINISH_PARTS) {
    const v = p === part ? on : f.show?.[p];
    if (typeof v === 'boolean' && v !== SHOW_DEFAULT[p]) show[p] = v;
  }
  const { show: _old, ...rest } = f;
  return { ...rest, ...(part === 'legend' ? { legend: on } : {}), ...(Object.keys(show).length > 0 ? { show } : {}) };
}

function hydrateShow(raw: unknown): Finish['show'] | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const show: Partial<Record<FinishPart, boolean>> = {};
  for (const p of FINISH_PARTS) if (typeof r[p] === 'boolean' && r[p] !== SHOW_DEFAULT[p]) show[p] = r[p] as boolean;
  return Object.keys(show).length > 0 ? show : undefined;
}

/** 保存されていた体裁を、形の正しいものだけにして返す（読めないときは undefined＝体裁なし） */
export function hydrateFinish(raw: unknown): Finish | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
  const show = hydrateShow(r.show);
  return {
    legend: r.legend !== false,
    credit: typeof r.credit === 'string' ? r.credit.slice(0, 80) : DEFAULT_CREDIT,
    // 読めない値は「未確認」にする（確認していないのに、確認済みの図として出さないため）
    dimension: DIMENSION_STATUSES.includes(r.dimension as DimensionStatus) ? (r.dimension as DimensionStatus) : 'unconfirmed',
    dimensionNote: text(r.dimensionNote, 80),
    ...(show ? { show } : {}),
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
  const bg = hydrateBg(raw?.bg);
  const paper = raw?.paper === 'portrait' || raw?.paper === 'landscape' ? raw.paper : undefined;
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
    ...(bg ? { bg } : {}),
    ...(paper ? { paper } : {}),
  };
}

export interface Size { w: number; h: number }
export interface Box { x: number; y: number; w: number; h: number }

// ── 傾き（Version 6.5） ─────────────────────────────────────
// パーツ・周辺環境は、枠（x・y・幅・奥行）の中心を軸に、傾けて描ける。枠そのもの（x・y・幅・奥行）は、傾ける前のまま持つ
// （数値での位置・大きさ、吸着、複製、ファイルの形を、これまでどおりに使える）。個数・備品費・席数には、関係しない。

const round1 = (v: number) => Math.round(v * 10) / 10;
const round2 = (v: number) => Math.round(v * 100) / 100;

/**
 * 傾きを、0 以上 turn 未満（0.1° 単位）にそろえる。数として読めないものは 0。
 * パーツ・周辺環境は、半回転（180）の範囲で持つ: 四角い枠は、180° 回しても同じ形なので、文字が逆さまにならない向きだけを使う
 * （入口・動線の向きは、矢印の向き dir で決める）。会場図（画像）は、1 回転（360）の範囲で持つ。
 */
export function normAngle(a: unknown, turn = 180): number {
  if (typeof a !== 'number' || !Number.isFinite(a)) return 0;
  const r = round1(((a % turn) + turn) % turn);
  return r >= turn ? 0 : r;
}

/** 図に描くときの回転角（−90 より大きく、90 以下）。文字が、逆さまにならない */
export function drawAngle(a: number | undefined): number {
  const n = normAngle(a);
  return n > 90 ? round1(n - 180) : n;
}

/** 傾きを書き込む（0 のときは、項目そのものを持たない＝傾きの無いものの形を、これまでと同じに保つ） */
export function withAngle<T extends { angle?: number }>(o: T, angle: number, turn = 180): T {
  const { angle: _a, ...rest } = o;
  const n = normAngle(angle, turn);
  return (n === 0 ? rest : { ...rest, angle: n }) as T;
}

/** 度 → 回転の成分（時計回り。画面は y が下向き） */
function turnOf(deg: number): { c: number; s: number } {
  const t = (deg * Math.PI) / 180;
  return { c: Math.cos(t), s: Math.sin(t) };
}

/**
 * 中心を軸に傾けた枠を、囲む枠（図面の縦横に平行）。傾きが無ければ、枠そのまま（値も、そのまま）。
 * 傾けたものの値は、0.01cm にそろえる（三角関数の結果の、末尾の桁は、ブラウザによって違うことがある。
 * この値から決まるもの＝グループ名の位置は、図の指紋に入るので、端末によって食い違わないようにする）。
 */
export function boundsOf(b: Box, angle?: number, turn = 180): Box {
  const a = normAngle(angle, turn);
  if (a === 0) return { x: b.x, y: b.y, w: b.w, h: b.h };
  const t = turnOf(a), c = Math.abs(t.c), s = Math.abs(t.s);
  const w = round2(b.w * c + b.h * s), h = round2(b.w * s + b.h * c);
  return { x: round2(b.x + (b.w - w) / 2), y: round2(b.y + (b.h - h) / 2), w, h };
}

/** 点 p が、中心を軸に傾けた枠の中にあるか（図の上で、押した所にあるものを探すのに使う） */
export function pointInBox(p: { x: number; y: number }, b: Box, angle?: number, turn = 180): boolean {
  const a = normAngle(angle, turn);
  let { x, y } = p;
  if (a !== 0) {
    // 点を、枠の中心を軸に、逆向きに回してから、傾ける前の枠と比べる
    const { c, s } = turnOf(-a);
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    const dx = p.x - cx, dy = p.y - cy;
    x = cx + dx * c - dy * s;
    y = cy + dx * s + dy * c;
  }
  return x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
}

/** この 1 台だけの寸法として、使える値か（正の数） */
const ownSize = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);

/**
 * パーツの、図の上での幅・奥行（rot を反映したもの）。この 1 台だけの寸法（Version 6.6。item.w・item.h）があれば、それを使う。
 * 無ければ、パーツマスタの寸法（マスタを直せば、一緒に変わる。これまでと同じ）
 */
export function itemSize(item: PlacedItem, pt: PartType | undefined): Size {
  const w = ownSize(item.w) ?? pt?.widthCm ?? 60;
  const h = ownSize(item.h) ?? pt?.depthCm ?? 60;
  return item.rot === 90 ? { w: h, h: w } : { w, h };
}

/** パーツの、図の上での範囲（傾けてあれば、傾けた形を囲む枠）。図面の中に収める・重なりを見る・全体の範囲を出す、に使う */
export function itemBounds(item: PlacedItem, pt: PartType | undefined): Box {
  return boundsOf({ x: item.x, y: item.y, ...itemSize(item, pt) }, item.angle);
}

// ── パーツの重なり順（Version 7.4） ─────────────────────────────────────
// パーツは、並び順（後ろのものが、手前）で描く。卓上・吊り下げのもの（パーツマスタの設置区分）は、床置きのものより手前に描く。
// 「最前面へ・最背面へ」で決めたもの（item.z）は、その値で描く。番号（T1・T2…）は、並び順のまま（重なり順を変えても、番号は変わらない）。

/** 設置区分ごとの、もとの重なり順（床置き 0・卓上 1・吊り下げ 2） */
export const mountLayer = (pt: Pick<PartType, 'mount'> | undefined): number => (pt?.mount === 'hang' ? 2 : pt?.mount === 'table' ? 1 : 0);
/** パーツ 1 個の重なり順（大きいものが、手前） */
export function itemZ(item: Pick<PlacedItem, 'z'>, pt: Pick<PartType, 'mount'> | undefined): number {
  return typeof item.z === 'number' && Number.isFinite(item.z) ? item.z : mountLayer(pt);
}
/**
 * 描く順（奥から手前）に並べたパーツ。重なり順が同じものは、並び順のまま。
 * 重なり順を決めたもの・卓上や吊り下げのものが無い図では、並び順そのまま（同じ配列を返す＝これまでと同じ図）
 */
export function drawOrder(items: PlacedItem[], partTypes: PartType[]): PlacedItem[] {
  const z = items.map((i) => itemZ(i, partTypes.find((t) => t.id === i.partTypeId)));
  if (z.every((v, i) => i === 0 || z[i - 1] <= v)) return items;
  return items.map((it, i) => ({ it, z: z[i], i })).sort((a, b) => a.z - b.z || a.i - b.i).map((x) => x.it);
}
/**
 * パーツの重なり順を変える: いちばん手前（front）・いちばん奥（back）。すでに、そうなっていれば、何も変えない（同じレイアウトを返す）。
 * グループを選んでいるときは、ids に、選んでいるものの全部を渡す（その中での順は、保つ）
 */
export function orderItems(layout: Layout, ids: string[], to: 'front' | 'back', partTypes: PartType[]): Layout {
  const set = new Set(ids);
  const ptOf = (i: PlacedItem) => partTypes.find((t) => t.id === i.partTypeId);
  const mine = layout.items.filter((i) => set.has(i.id));
  const rest = layout.items.filter((i) => !set.has(i.id));
  if (mine.length === 0 || rest.length === 0) return layout;
  // すでに、いちばん手前（奥）に、まとまって描かれていれば、何もしない
  const order = drawOrder(layout.items, partTypes);
  const edge = to === 'front' ? order.slice(-mine.length) : order.slice(0, mine.length);
  if (edge.every((i) => set.has(i.id))) return layout;
  const zs = rest.map((i) => itemZ(i, ptOf(i)));
  // 選んでいるものの中での順は、保つ（グループの中の、卓上のものが、テーブルの下に回らないように）: いまの重なり順の低いものから、段を付ける
  const levels = [...new Set(mine.map((i) => itemZ(i, ptOf(i))))].sort((a, b) => a - b);
  const from = to === 'front' ? Math.max(...zs) + 1 : Math.min(...zs) - levels.length;
  return { ...layout, items: layout.items.map((i) => (set.has(i.id) ? { ...i, z: from + levels.indexOf(itemZ(i, ptOf(i))) } : i)) };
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

/** 傾けた枠を、図面の中に収める（傾けた形を囲む枠で、収める）。傾きが無ければ、clamp と同じ */
function clampTurned(layout: Layout, x: number, y: number, s: Size, angle?: number) {
  if (normAngle(angle) === 0) return clamp(layout, x, y, s);
  const b = boundsOf({ x, y, ...s }, angle);
  const c = clamp(layout, b.x, b.y, { w: b.w, h: b.h });
  return { x: round2(x + (c.x - b.x)), y: round2(y + (c.y - b.y)) };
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
  // ロックしたもの（Version 7.5）は、消さない（グループは、1 台でもロックしてあれば、まとまりごと）
  const locked = lockedIds(layout);
  const ofType = layout.items.filter((i) => i.partTypeId === partTypeId && !locked.has(i.id));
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
      // 傾けてあるパーツは、傾けた形を囲む枠で、図面の中に収める（傾きが無ければ、これまでどおり、枠そのもの）
      const c = clampTurned(layout, i.x + (s.w - ns.w) / 2, i.y + (s.h - ns.h) / 2, ns, next.angle);
      return { ...next, ...c };
    }),
  };
}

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
  const snap = edgeSnap(turned);
  const byId = new Map(turned.map((i) => [i.id, { ...i, x: snap(i.x + dx), y: snap(i.y + dy) }]));
  return { ...layout, items: layout.items.map((i) => byId.get(i.id) ?? i) };
}

/**
 * 図面の中に寄せたあとの位置の、そろえ方。傾けたパーツがあるときは、0.01cm（囲む枠の値と、同じ細かさ）。
 * 0.1cm にそろえると、端に寄せたものが、最大 0.05cm、図面の外に残り、「図面の外にパーツがあります」の警告が出る
 * （警告は、傾けたパーツを、囲む枠の細かさ＝0.02cm までしか許さない）。傾きの無いものだけなら、これまでどおり 0.1cm
 */
function edgeSnap(items: PlacedItem[]): (v: number) => number {
  return items.some((i) => normAngle(i.angle) !== 0) ? round2 : round1;
}

/**
 * 選んだパーツを、delta 度だけ傾ける（時計回り。斜めの配置。Version 6.5）。
 *   - 1 個: その中心を軸に回す（位置＝枠の左上は、変えない）
 *   - いくつか（グループ）: 並びを保ったまま、全体を回す。軸は、各パーツの中心の平均（回しても動かない点。続けて回しても、全体がずれていかない）。
 *     位置は、0.1cm 単位
 * 回したあとで図面の外に出る場合は、まとめて中に寄せる（図面に入らない大きさなら、寄せない）。個数・種類は、変わらない。
 * 回さないとき（0° の倍数）は、同じレイアウトを返す（「元に戻す」の履歴と、版を、進めない）。
 */
export function turnItems(layout: Layout, ids: string[], delta: number, partTypes: PartType[]): Layout {
  const set = new Set(ids);
  const src = layout.items.filter((i) => set.has(i.id));
  if (src.length === 0 || !Number.isFinite(delta) || normAngle(delta, 360) === 0) return layout;
  const ptOf = (id: string) => partTypes.find((t) => t.id === id);
  const centers = src.map((i) => { const s = itemSize(i, ptOf(i.partTypeId)); return { x: i.x + s.w / 2, y: i.y + s.h / 2, s }; });
  const cx = centers.reduce((n, p) => n + p.x, 0) / centers.length, cy = centers.reduce((n, p) => n + p.y, 0) / centers.length;
  const { c, s } = turnOf(delta);
  const turned = src.map((i, k) => {
    const next = withAngle(i, (i.angle ?? 0) + delta);
    if (src.length === 1) return next;
    const m = centers[k], dx = m.x - cx, dy = m.y - cy;
    return { ...next, x: round1(cx + dx * c - dy * s - m.s.w / 2), y: round1(cy + dx * s + dy * c - m.s.h / 2) };
  });
  const nb = bbox(turned, partTypes);
  const fit = clamp(layout, nb.x, nb.y, { w: nb.w, h: nb.h });
  const dx = nb.w <= layout.width ? fit.x - nb.x : 0, dy = nb.h <= layout.height ? fit.y - nb.y : 0;
  const snap = edgeSnap(turned);
  const byId = new Map(turned.map((i) => [i.id, dx === 0 && dy === 0 ? i : { ...i, x: snap(i.x + dx), y: snap(i.y + dy) }]));
  return { ...layout, items: layout.items.map((i) => byId.get(i.id) ?? i) };
}

/**
 * 選んだパーツの傾きを、angle 度にする（数値で決める）。いくつか選んでいるとき（グループ）は、primaryId のパーツが angle 度になるように、全体を回す。
 * 傾きは、0 以上 180 未満にそろえる（200 と打てば 20）。変わらないときは、同じレイアウトを返す。
 */
export function setItemsAngle(layout: Layout, ids: string[], primaryId: string, angle: number, partTypes: PartType[]): Layout {
  const p = layout.items.find((i) => i.id === primaryId);
  if (!p || !Number.isFinite(angle)) return layout;
  return turnItems(layout, ids, normAngle(angle) - normAngle(p.angle), partTypes);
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
    // 複製は、ロックなしで始める（Version 7.5。置いたあと、すぐ動かせるように）
    const { groupId: _g, lock: _l, ...rest } = i;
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
    // 傾けたパーツは、傾けた形を囲む枠で数える（傾きの無いものは、これまでどおり、枠そのまま）
    const b = itemBounds(i, partTypes.find((t) => t.id === i.partTypeId));
    x1 = Math.min(x1, b.x); y1 = Math.min(y1, b.y);
    x2 = Math.max(x2, b.x + b.w); y2 = Math.max(y2, b.y + b.h);
  }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

// ── 1 台ごとの寸法・反転・文字（Version 6.6） ─────────────────────────
// パーツマスタの寸法は、置いたときの寸法。置いたあとで、1 台ごとに、幅・奥行を変えられる（その 1 台だけ。マスタ・ほかの案件には、影響しない）。
// 変えていない辺は、これまでどおり、マスタの寸法に従う。複製は、変えた寸法ごと写す（duplicateItems は、項目をそのまま写す）。

/**
 * 大きさを変えたあとの、枠の左上（x・y）。傾けたものは、枠の中心を軸に回して描くので、幅・奥行だけを変えると、図の上では、全体がずれて見える。
 * 図の上で、左上の角が動かないように、x・y を合わせる（0.1cm 単位）。a は、図に描くときの回転角。傾きが無ければ、そのまま
 */
function keepCornerBox(b: Box, a: number, w: number, h: number): { x: number; y: number } {
  if (a === 0 || (w === b.w && h === b.h)) return { x: b.x, y: b.y };
  const { c, s } = turnOf(a);
  // 左上の角の、図の上での位置 ＝ 中心 ＋ 回した（−w/2, −h/2）。新しい中心 ＝ その角 ＋ 回した（新しい w/2, h/2）
  const hx = (w - b.w) / 2, hy = (h - b.h) / 2;
  const ncx = b.x + b.w / 2 + hx * c - hy * s, ncy = b.y + b.h / 2 + hx * s + hy * c;
  return { x: round1(ncx - w / 2), y: round1(ncy - h / 2) };
}

/**
 * パーツ 1 台の幅・奥行を、数値で決める（図の上での幅・奥行＝90° 回したものは、回したあとの向き）。左上の位置は変えない。
 * 図面の外には出さない。0.1cm 単位。指定しなかった辺・読めない値の辺は、そのまま。変わらないときは、同じレイアウトを返す。
 * パーツマスタの寸法と同じになった辺は、1 台だけの寸法を持たない（マスタに従う、に戻る）
 */
export function sizeItem(layout: Layout, id: string, size: { w?: number; h?: number }, partTypes: PartType[]): Layout {
  const it = layout.items.find((i) => i.id === id);
  if (!it) return layout;
  const pt = partTypes.find((t) => t.id === it.partTypeId);
  const cur = itemSize(it, pt);
  const a = drawAngle(it.angle);
  const far = layout.width + layout.height;
  const fit = (c: number, v: number | undefined, room: number) => {
    if (v === undefined || !Number.isFinite(v)) return c;
    const want = Math.max(MIN_TYPED_ENV_SIZE, round1(v));
    return room >= MIN_TYPED_ENV_SIZE ? Math.min(want, room) : want;
  };
  const w = fit(cur.w, size.w, a !== 0 ? far : layout.width - it.x), h = fit(cur.h, size.h, a !== 0 ? far : layout.height - it.y);
  if (w === cur.w && h === cur.h) return layout;
  const pos = keepCornerBox({ x: it.x, y: it.y, ...cur }, a, w, h);
  // 寸法は、90° 回す前の向きで持つ
  const [nw, nh] = it.rot === 90 ? [h, w] : [w, h];
  const { w: _w, h: _h, ...rest } = it;
  const own = { ...(pt && nw === pt.widthCm ? {} : { w: nw }), ...(pt && nh === pt.depthCm ? {} : { h: nh }) };
  return { ...layout, items: layout.items.map((i) => (i.id === id ? { ...rest, ...pos, ...own } : i)) };
}

/**
 * パーツ 1 台の右下の角を、つまみで動かして、大きさを変える（周辺環境の dragSizeEnv と同じ決まり）。
 * dx・dy は、動かし始めてからの、角の移動量（cm）。左上の位置は変えない。小さくなりすぎず（5cm まで）、図面の外にも出ない
 */
export function dragSizeItem(layout: Layout, id: string, dx: number, dy: number, partTypes: PartType[], grid = 0): Layout {
  const it = layout.items.find((i) => i.id === id);
  if (!it) return layout;
  const cur = itemSize(it, partTypes.find((t) => t.id === it.partTypeId));
  const a = drawAngle(it.angle);
  if (a !== 0) {
    const { c, s } = turnOf(-a);
    const lx = dx * c - dy * s, ly = dx * s + dy * c;
    const grow = (size: number, d: number) => (Math.abs(d) < 0.05 ? size : Math.max(MIN_ENV_SIZE, round1(snapTo(size + d, grid))));
    const tw = grow(cur.w, lx), th = grow(cur.h, ly);
    return sizeItem(layout, id, { ...(tw !== cur.w ? { w: tw } : {}), ...(th !== cur.h ? { h: th } : {}) }, partTypes);
  }
  const side = (pos: number, size: number, d: number) => (d === 0 ? size : Math.max(MIN_ENV_SIZE, snapTo(pos + size + d, grid) - pos));
  const w = side(it.x, cur.w, dx), h = side(it.y, cur.h, dy);
  return sizeItem(layout, id, { ...(w !== cur.w ? { w } : {}), ...(h !== cur.h ? { h } : {}) }, partTypes);
}

/** 1 台だけの寸法を持っているか（パーツマスタの寸法と、違う大きさにしてある） */
export function hasOwnSize(item: PlacedItem): boolean {
  return ownSize(item.w) !== undefined || ownSize(item.h) !== undefined;
}

/** 選んだパーツの寸法を、パーツマスタの寸法に戻す（1 台だけの寸法を外す）。左上の位置は変えない（図面の外に出るときは、中に寄せる） */
export function resetItemSize(layout: Layout, ids: string[], partTypes: PartType[]): Layout {
  const set = new Set(ids);
  if (!layout.items.some((i) => set.has(i.id) && (i.w !== undefined || i.h !== undefined))) return layout;
  return {
    ...layout,
    items: layout.items.map((i) => {
      if (!set.has(i.id) || (i.w === undefined && i.h === undefined)) return i;
      const { w: _w, h: _h, ...rest } = i;
      return { ...rest, ...clampTurned(layout, rest.x, rest.y, itemSize(rest, partTypes.find((t) => t.id === rest.partTypeId)), rest.angle) };
    }),
  };
}

/**
 * 選んだパーツ（1 台・グループ）を、左右（axis が x）・上下（y）に反転する。軸は、選んだもの全体を囲む枠の中心。
 * 並びが鏡に映した形になり、傾けてあるものは、傾きも映す。1 台だけで、傾きも無いものは、反転しても同じ形（同じレイアウトを返す）。
 * 文字は、裏返さない（読める向きのまま。文字の向きを決めてあるものは、向きだけを映す）。個数・種類は、変わらない
 */
export function flipItems(layout: Layout, ids: string[], axis: 'x' | 'y', partTypes: PartType[]): Layout {
  const set = new Set(ids);
  const src = layout.items.filter((i) => set.has(i.id));
  if (src.length === 0) return layout;
  const bb = bbox(src, partTypes);
  const cx = bb.x + bb.w / 2, cy = bb.y + bb.h / 2;
  const snap = edgeSnap(src);
  // 1 台だけのときは、その場で映す（位置は、変えない。傾けたものを囲む枠は 0.01cm に丸めてあるので、そこから軸を出すと、位置が 0.01cm ずれる）
  const move = src.length > 1;
  let changed = false;
  const byId = new Map(src.map((i) => {
    const sz = itemSize(i, partTypes.find((t) => t.id === i.partTypeId));
    const x = move && axis === 'x' ? snap(2 * cx - i.x - sz.w) : i.x, y = move && axis === 'y' ? snap(2 * cy - i.y - sz.h) : i.y;
    let next = withAngle({ ...i, x, y }, 180 - normAngle(i.angle));
    if (normAngle(i.textAngle, 360) !== 0) next = withTextAngle(next, -normAngle(i.textAngle, 360));
    if (x !== i.x || y !== i.y || next.angle !== i.angle || next.textAngle !== i.textAngle) changed = true;
    return [i.id, next] as const;
  }));
  return changed ? { ...layout, items: layout.items.map((i) => byId.get(i.id) ?? i) } : layout;
}

// ── 文字の向き・大きさ（Version 6.6） ─────────────────────────────
// 文字は、パーツの傾き・90° の回転とは別に、図の上での向きを決める（決めていなければ、横書き＝0°。パーツをどう回しても、同じ決まり）。
// 大きさも、1 つずつ決められる（決めていなければ、枠に合わせて自動）。

/** 文字の大きさの範囲（図の文字の基準での大きさ） */
export const MIN_TEXT_SIZE = 4;
export const MAX_TEXT_SIZE = 400;
/** 文字の大きさとして、使える値にする（読めないものは undefined＝自動） */
export function textSizeOf(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.min(MAX_TEXT_SIZE, Math.max(MIN_TEXT_SIZE, round1(v))) : undefined;
}
/** 文字の向きを書き込む（0 以上 360 未満。0 のときは、項目そのものを持たない） */
export function withTextAngle<T extends { textAngle?: number }>(o: T, angle: number): T {
  const { textAngle: _t, ...rest } = o;
  const n = normAngle(angle, 360);
  return (n === 0 ? rest : { ...rest, textAngle: n }) as T;
}
/** 文字の向き（angle）・大きさ（size。null は、自動に戻す）の変更 */
export interface TextPatch { angle?: number; size?: number | null }
function withText<T extends { textAngle?: number; textSize?: number }>(o: T, t: TextPatch): T {
  let out = o;
  if (t.angle !== undefined && Number.isFinite(t.angle)) out = withTextAngle(out, t.angle);
  if (t.size !== undefined) {
    const { textSize: _s, ...rest } = out;
    const n = t.size === null ? undefined : textSizeOf(t.size);
    out = (n === undefined ? rest : { ...rest, textSize: n }) as T;
  }
  return out;
}
const sameText = (a: { textAngle?: number; textSize?: number }, b: { textAngle?: number; textSize?: number }) => a.textAngle === b.textAngle && a.textSize === b.textSize;

/** 選んだパーツ（グループなら、その全部）の、文字の向き・大きさを決める。変わらないときは、同じレイアウトを返す */
export function setItemsText(layout: Layout, ids: string[], t: TextPatch): Layout {
  const set = new Set(ids);
  let changed = false;
  const items = layout.items.map((i) => {
    if (!set.has(i.id)) return i;
    const next = withText(i, t);
    if (sameText(i, next)) return i;
    changed = true;
    return next;
  });
  return changed ? { ...layout, items } : layout;
}

/** 周辺環境（フリーパーツ）の、文字の向き・大きさを決める。変わらないときは、同じレイアウトを返す */
export function setEnvText(layout: Layout, id: string, t: TextPatch): Layout {
  const e = layout.env.find((x) => x.id === id);
  if (!e) return layout;
  const next = withText(e, t);
  return sameText(e, next) ? layout : { ...layout, env: layout.env.map((x) => (x.id === id ? next : x)) };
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
  // フリーパーツ（Version 6.6）
  rect:     { w: 160, h: 100, label: '', tone: 'blue' },
  round:    { w: 160, h: 100, label: '', tone: 'green' },
  ellipse:  { w: 100, h: 100, label: '', tone: 'yellow' },
  triangle: { w: 110, h: 100, label: '', tone: 'orange' },
  line:     { w: 200, h: 6, label: '', tone: 'black' },
  arrow:    { w: 200, h: 30, label: '', tone: 'black' },
  label:    { w: 200, h: 44, label: 'テキスト', tone: 'black' },
  image:    { w: 200, h: 150, label: '' },
};

// ── フリーパーツ（Version 6.6） ─────────────────────────────────
// 自由に置く図形（四角形・角丸四角形・円/楕円・三角形）・線・矢印・テキスト・画像。周辺環境と同じ入れ物（layout.env）に持つ:
// 選ぶ・動かす・大きさを変える・傾ける・複製する・元に戻す・ファイル・共有データは、周辺環境の仕組みが、そのまま働く。
// パーツ（layout.items）ではないので、個数・備品費・席数・収支には、入らない。
// 案件ごとのもの（区画・動線と同じ。雛形には保存せず、雛形を読み込み直しても残す）。「会場のもの」にしたもの（venue）だけ、雛形に保存する。
// 傾きは、1 回転（0 以上 360 未満）で持つ（三角形・矢印・画像は、180° 回すと、別の形になる）。
// 重なりは、備品の上（back の無いもの）か、備品の下（back）。同じ重なりの中では、並び順（後ろのものが、手前）。

export const FREE_KINDS: EnvKind[] = ['rect', 'round', 'ellipse', 'triangle', 'line', 'arrow', 'label', 'image'];
const FREE: ReadonlySet<EnvKind> = new Set<EnvKind>(FREE_KINDS);
export function isFreeKind(kind: EnvKind): boolean {
  return FREE.has(kind);
}
/** 線として描くフリーパーツ（線・矢印）。幅＝長さ・奥行＝太さ。つまみは、終わりの端にあり、長さと向きを変える */
export function isLineKind(kind: EnvKind): boolean {
  return kind === 'line' || kind === 'arrow';
}
/** その種別の、傾きの範囲（フリーパーツは 1 回転、それ以外は半回転） */
export function envTurn(kind: EnvKind): number {
  return FREE.has(kind) ? 360 : 180;
}
/** 周辺環境の傾き（その種別の範囲にそろえたもの） */
export function envAngle(e: Pick<EnvElement, 'kind' | 'angle'>): number {
  return normAngle(e.angle, envTurn(e.kind));
}
/** 周辺環境を、図に描くときの回転角。フリーパーツは、傾きそのまま（0 以上 360 未満）。それ以外は、文字が逆さまにならない向き */
export function envDrawAngle(e: Pick<EnvElement, 'kind' | 'angle'>): number {
  return FREE.has(e.kind) ? normAngle(e.angle, 360) : drawAngle(e.angle);
}
/**
 * 案件ごとの要素か（要素ごとに見る）: 区画・動線と、「会場のもの」にしていないフリーパーツ。画像は、いつも案件ごと（画像そのものを、案件に持つため）。
 * 会場の雛形には保存せず、雛形を読み込み直しても残す
 */
export function isEventEl(e: Pick<EnvElement, 'kind' | 'venue'>): boolean {
  return isEventEnv(e.kind) || (FREE.has(e.kind) && (e.kind === 'image' || e.venue !== true));
}
/** 備品（パーツ）より上に描くか（要素ごとに見る）: 柱・電源・動線・設置不可と、備品の下に置いていないフリーパーツ */
export function isOverEl(e: Pick<EnvElement, 'kind' | 'back'>): boolean {
  return FREE.has(e.kind) ? e.back !== true : isOverEnv(e.kind);
}
/** 広い範囲を覆い、その上に備品を置くものか（要素ごとに見る）: 会場区画・通路・区画と、備品の下に置いたフリーパーツ */
export function isAreaEl(e: Pick<EnvElement, 'kind' | 'back'>): boolean {
  return FREE.has(e.kind) ? e.back === true : isAreaEnv(e.kind);
}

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
  if (b && (isEventEnv(kind) || FREE.has(kind) || kind === 'pillar' || kind === 'power' || kind === 'nogo')) return { x: b.x + 30 + n * 20, y: b.y + 50 + n * 20 };
  return { x: 40 + n * 20, y: 40 + n * 20 };
}

/** init は、初期値に重ねるもの（楕円の幅・画像の番号と大きさ・「会場のもの」の印 など） */
export function addEnv(layout: Layout, kind: EnvElement['kind'], at?: At, init?: Partial<EnvElement>): Layout {
  const d = ENV_DEFAULTS[kind];
  const el: EnvElement = { id: genId(), kind, ...envSpawn(layout, kind), w: 100, h: 100, label: '', ...d, ...init };
  // 拡大表示している間は、見えている範囲の中心に置く（続けて足しても、ぴったり重ならないよう、少しずつずらす）
  const p = at ? spawnAt(layout, at, { w: el.w, h: el.h }, (q) => layout.env.some((e) => e.x === q.x && e.y === q.y)) : { x: el.x, y: el.y };
  const c = clamp(layout, p.x, p.y, { w: el.w, h: el.h });
  return { ...layout, env: insertEnv(layout.env, { ...el, ...c }) };
}

/** 周辺環境の要素を複製する（Version 6.1）。区画は、元の区画と同じ決まりの位置に入る。返すのは、複製後のレイアウトと、複製の ID */
export function duplicateEnv(layout: Layout, id: string): { layout: Layout; id: string | null } {
  const src = layout.env.find((e) => e.id === id);
  if (!src) return { layout, id: null };
  const { dx, dy } = copyOffset(layout, boundsOf(src, src.angle));
  // 複製は、ロックなしで始める（Version 7.5）
  const { lock: _l, ...rest } = src;
  const copy: EnvElement = { ...rest, id: genId(), x: src.x + dx, y: src.y + dy };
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
  // 画像は、縦横比を保つ（幅で決める。奥行だけを指定されたら、幅に直す）
  if (e.kind === 'image') return dw === 0 && dh === 0 ? layout : sizeEnv(layout, id, { w: Math.max(MIN_ENV_SIZE, e.w + (dw !== 0 ? dw : dh * (e.w / e.h))) });
  // 変えるのは、増減を指定した辺だけ（もう一方の辺は、下限より細くても、そのまま。壁の太さ 3cm などを、勝手に太らせない）
  // 下限（5cm）より細い辺を、さらに「−」で細くしようとしても、太らせない（そのまま）
  const fit = (size: number, d: number, room: number) => {
    if (d === 0) return size;
    const lo = d < 0 ? Math.min(size, MIN_ENV_SIZE) : MIN_ENV_SIZE;
    return Math.min(Math.max(lo, size + d), Math.max(lo, room));
  };
  // 傾けたものは、図面の端で切らない（傾けた形は、枠の幅・奥行のとおりには、図面の端に当たらない）。上限は、図面の縦横の合計まで
  const turned = envDrawAngle(e) !== 0, far = layout.width + layout.height;
  const w = fit(e.w, dw, turned ? far : layout.width - e.x), h = fit(e.h, dh, turned ? far : layout.height - e.y);
  // 変わらないとき（下限・図面の端）は、同じレイアウトを返す（「元に戻す」の履歴と、版を、進めない）
  if (w === e.w && h === e.h) return layout;
  return { ...layout, env: layout.env.map((x) => (x.id === id ? { ...x, ...keepCorner(e, w, h), w, h } : x)) };
}

/**
 * 傾けた周辺環境の大きさを変えたあとの、枠の左上（x・y）。傾けたものは、枠の中心を軸に回して描くので、幅・奥行だけを変えると、
 * 図の上では、全体がずれて見える。図の上で、左上の角が動かないように、x・y を合わせる（0.1cm 単位）。傾きが無ければ、そのまま。
 * 向きは、図に描くときの回転角（drawAngle）で読む: 90° を超える傾きは、180° 引いた向きで描くので、傾きの値そのままで読むと、
 * 図の上での「左上」と「右下（つまみのある角）」が、入れ替わる
 */
function keepCorner(e: EnvElement, w: number, h: number): { x: number; y: number } {
  return keepCornerBox(e, envDrawAngle(e), w, h);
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
  // 傾けたものは、図面の端で切らない（resizeEnv と同じ）。図の上で、左上の角が動かないように、枠の位置を合わせる
  const turned = envDrawAngle(e) !== 0, far = layout.width + layout.height;
  let w = fit(e.w, size.w, turned ? far : layout.width - e.x), h = fit(e.h, size.h, turned ? far : layout.height - e.y);
  // 画像は、縦横比を保つ: 片方だけを決めたときは、もう片方を、いまの縦横比で決める（図面の端で切られたら、切られたほうに合わせる）
  if (e.kind === 'image' && e.w > 0 && e.h > 0 && (size.w === undefined) !== (size.h === undefined)) {
    if (size.w !== undefined) { h = Math.max(MIN_TYPED_ENV_SIZE, round1(w * (e.h / e.w))); if (!turned && h > layout.height - e.y && layout.height - e.y >= MIN_TYPED_ENV_SIZE) { h = round1(layout.height - e.y); w = Math.max(MIN_TYPED_ENV_SIZE, round1(h * (e.w / e.h))); } }
    else { w = Math.max(MIN_TYPED_ENV_SIZE, round1(h * (e.w / e.h))); if (!turned && w > layout.width - e.x && layout.width - e.x >= MIN_TYPED_ENV_SIZE) { w = round1(layout.width - e.x); h = Math.max(MIN_TYPED_ENV_SIZE, round1(w * (e.h / e.w))); } }
  }
  if (w === e.w && h === e.h) return layout;
  return { ...layout, env: layout.env.map((x) => (x.id === id ? { ...x, ...keepCorner(e, w, h), w, h } : x)) };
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
  // 傾けたもの: 角の移動量を、その要素の向き（傾ける前の、幅・奥行の向き）に直してから、幅・奥行を変える。吸着は、大きさそのものにかける。
  // 向きは、図に描くときの回転角で読む（つまみは、その向きの右下の角にある。keepCorner と同じ）
  const a = envDrawAngle(e);
  if (e.kind === 'image') {
    // 画像は、縦横比を保つ: 角の動きを、対角線の向きに直して、倍率にする（会場図の dragSizeBg と同じ）
    const { c, s } = turnOf(-a);
    const lx = dx * c - dy * s, ly = dx * s + dy * c;
    const k = Math.max(MIN_ENV_SIZE / Math.min(e.w, e.h), 1 + (lx * e.w + ly * e.h) / (e.w * e.w + e.h * e.h));
    return sizeEnv(layout, id, { w: Math.max(MIN_ENV_SIZE, round1(snapTo(e.w * k, grid))) });
  }
  if (a !== 0) {
    const { c, s } = turnOf(-a);
    const lx = dx * c - dy * s, ly = dx * s + dy * c;
    const grow = (size: number, d: number) => (Math.abs(d) < 0.05 ? size : Math.max(MIN_ENV_SIZE, round1(snapTo(size + d, grid))));
    const tw = thin && e.h > e.w ? e.w : grow(e.w, lx), th = thin && e.w >= e.h ? e.h : grow(e.h, ly);
    return sizeEnv(layout, id, { ...(tw !== e.w ? { w: tw } : {}), ...(th !== e.h ? { h: th } : {}) });
  }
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
  // 傾けたものは、傾けた形を囲む枠で、図面の中に収める
  const c = clampTurned(layout, snapTo(e.x + dx, grid), snapTo(e.y + dy, grid), { w: e.w, h: e.h }, e.angle);
  // 動かないとき（図面の端）は、同じレイアウトを返す（「元に戻す」の履歴と、版を、進めない）
  if (c.x === e.x && c.y === e.y) return layout;
  return { ...layout, env: layout.env.map((x) => (x.id === id ? { ...x, ...c } : x)) };
}

/**
 * 周辺環境の傾きを、angle 度にする（枠の中心が軸。枠の位置・大きさは、変えない。斜めの通路・区画など。Version 6.5）。
 * 0 以上 180 未満にそろえる（入口・動線の向きは、矢印の向きで決める）。変わらないときは、同じレイアウトを返す
 */
export function setEnvAngle(layout: Layout, id: string, angle: number): Layout {
  const e = layout.env.find((x) => x.id === id);
  if (!e || !Number.isFinite(angle)) return layout;
  // フリーパーツは、1 回転の範囲で持つ（三角形・矢印・画像は、180° 回すと、別の形になる）
  const turn = envTurn(e.kind);
  const a = normAngle(angle, turn);
  if (a === normAngle(e.angle, turn)) return layout;
  return { ...layout, env: layout.env.map((x) => (x.id === id ? withAngle(x, a, turn) : x)) };
}

/** 周辺環境を、delta 度だけ傾ける（時計回り） */
export function turnEnv(layout: Layout, id: string, delta: number): Layout {
  const e = layout.env.find((x) => x.id === id);
  return e && Number.isFinite(delta) ? setEnvAngle(layout, id, (e.angle ?? 0) + delta) : layout;
}

// ── フリーパーツの操作（Version 6.6） ─────────────────────────────

/**
 * フリーパーツを、左右（axis が x）・上下（y）に反転する（その場で。位置・大きさは変えない）。
 * 図形ごとの対称性で、反転を、傾きに直す: 三角形は、左右が対称・矢印は、上下が対称なので、反転は、傾きだけで表せる。
 * 四角形・角丸・楕円・線・テキストは、反転しても、傾きの向きが変わるだけ（文字は、裏返さない）。
 * 画像は、対称でないので、反転の印（flipX・flipY）を持つ。変わらないときは、同じレイアウトを返す
 */
export function flipEnv(layout: Layout, id: string, axis: 'x' | 'y'): Layout {
  const e = layout.env.find((x) => x.id === id);
  if (!e || !FREE.has(e.kind)) return layout;
  const a = normAngle(e.angle, 360);
  const half = (e.kind === 'triangle' && axis === 'y') || (e.kind === 'arrow' && axis === 'x');
  let next = withAngle(e, half ? 180 - a : -a, 360);
  if (e.kind === 'image') {
    const key = axis === 'x' ? 'flipX' : 'flipY';
    const { [key]: was, ...rest } = next;
    next = (was === true ? rest : { ...rest, [key]: true }) as EnvElement;
  }
  if (normAngle(e.textAngle, 360) !== 0) next = withTextAngle(next, -normAngle(e.textAngle, 360));
  if (next.angle === e.angle && next.textAngle === e.textAngle && next.flipX === e.flipX && next.flipY === e.flipY) return layout;
  return { ...layout, env: layout.env.map((x) => (x.id === id ? next : x)) };
}

/**
 * フリーパーツの重なり順を変える: いちばん手前（front）・いちばん奥（back）。フリーパーツどうしの中での順（備品の上か下かは、back の印で決める）。
 * 変わらないときは、同じレイアウトを返す
 */
export function orderEnv(layout: Layout, id: string, to: 'front' | 'back'): Layout {
  const i = layout.env.findIndex((e) => e.id === id);
  if (i < 0 || !FREE.has(layout.env[i].kind)) return layout;
  const rest = layout.env.filter((e) => e.id !== id);
  const firstFree = rest.findIndex((e) => FREE.has(e.kind));
  const at = to === 'front' ? rest.length : firstFree < 0 ? i : Math.min(i, firstFree);
  if (at === i) return layout;
  return { ...layout, env: [...rest.slice(0, at), layout.env[i], ...rest.slice(at)] };
}

/** 周辺環境の、あり・なしの印（枠線だけ・備品の下に置く・会場のもの）を、付ける・外す。外すときは、項目そのものを持たない */
export function setEnvFlag(layout: Layout, id: string, key: 'hollow' | 'back' | 'venue', on: boolean): Layout {
  const e = layout.env.find((x) => x.id === id);
  if (!e || (e[key] === true) === on) return layout;
  const { [key]: _old, ...rest } = e;
  const next = (on ? { ...rest, [key]: true } : rest) as EnvElement;
  return { ...layout, env: layout.env.map((x) => (x.id === id ? next : x)) };
}

/** 線・矢印の傾きを、45° の倍数に、そろえる幅（度） */
const LINE_SNAP_DEG = 4;

/**
 * 線・矢印の、終わりの端を、つまみで動かす（始まりの端は、動かさない）。長さと、傾きが変わる。太さは、変わらない。
 * dx・dy は、動かし始めてからの、端の移動量（cm）。45° の倍数に近い傾きは、そろえる。長さは、吸着の間隔にそろえる。端は、図面の外に出さない。
 * 変わらないときは、同じレイアウトを返す
 */
export function dragLineEnd(layout: Layout, id: string, dx: number, dy: number, grid = 0): Layout {
  const e = layout.env.find((x) => x.id === id);
  if (!e || !isLineKind(e.kind)) return layout;
  const t0 = turnOf(normAngle(e.angle, 360));
  const cx = e.x + e.w / 2, cy = e.y + e.h / 2;
  const sx = cx - (e.w / 2) * t0.c, sy = cy - (e.w / 2) * t0.s;
  const ex = Math.min(Math.max(cx + (e.w / 2) * t0.c + dx, 0), layout.width), ey = Math.min(Math.max(cy + (e.w / 2) * t0.s + dy, 0), layout.height);
  const vx = ex - sx, vy = ey - sy;
  if (!(vx * vx + vy * vy >= 1)) return layout;
  let deg = (Math.atan2(vy, vx) * 180) / Math.PI;
  const near = Math.round(deg / 45) * 45;
  if (Math.abs(deg - near) <= LINE_SNAP_DEG) deg = near;
  const angle = normAngle(deg, 360);
  const w = Math.max(MIN_ENV_SIZE, round1(snapTo(Math.sqrt(vx * vx + vy * vy), grid)));
  const t = turnOf(angle);
  const x = round1(sx + (w / 2) * t.c - w / 2), y = round1(sy + (w / 2) * t.s - e.h / 2);
  if (x === e.x && y === e.y && w === e.w && angle === normAngle(e.angle, 360)) return layout;
  return { ...layout, env: layout.env.map((el) => (el.id === id ? withAngle({ ...el, x, y, w }, angle, 360) : el)) };
}

/**
 * レイアウトで使っている画像の番号（フリーパーツの「画像」が指すもの）。案件の images から、使っていない画像を外すのに使う
 */
export function usedImages(layout: Pick<Layout, 'env'>): string[] {
  const out: string[] = [];
  for (const e of layout.env) if (e.kind === 'image' && typeof e.img === 'string' && e.img !== '' && !out.includes(e.img)) out.push(e.img);
  return out;
}

/** 区画の中にあるもの（パーツと、周辺環境のうち動線・小さい区画） */
export interface ZoneContents { itemIds: string[]; envIds: string[] }

/**
 * 区画の中にあるもの（Version 6.1）。区画を、中身ごと動かすときに使う。
 *   - パーツ: 中心が、区画の中にあるもの。グループは、まとまりを崩さないよう、グループ全体の外接矩形の中心で決める
 *   - 動線: 枠の中心が、区画の中にあるもの
 *   - 区画の中の、小さい区画（中心が中にあり、面積が小さいもの）と、その中身。同じ大きさ・大きい区画は、重なっていても、含めない（互いに引っぱり合わない）
 * 会場のもの（入口・柱など）は、区画の中にあっても、含めない（会場のものは、会場の位置にあるため）。
 * ロックしたもの（Version 7.5）も、含めない（区画ごと動かしても、その場に残る。解除するまで、動かさない）。
 */
export function zoneContents(layout: Layout, zoneId: string, partTypes: PartType[]): ZoneContents {
  const top = layout.env.find((e) => e.id === zoneId && e.kind === 'zone');
  if (!top) return { itemIds: [], envIds: [] };
  const locked = lockedIds(layout);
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
    const inside = (p: { x: number; y: number }) => pointInBox(p, z, z.angle);
    for (const i of layout.items) if (!locked.has(i.id) && inside(centerOf(i))) items.add(i.id);
    for (const e of layout.env) {
      if (zones.has(e.id) || locked.has(e.id) || !inside({ x: e.x + e.w / 2, y: e.y + e.h / 2 })) continue;
      // 動線と、案件ごとのフリーパーツ（区画に添えた図形・文字・矢印）
      if (e.kind === 'flow' || (FREE.has(e.kind) && isEventEl(e))) envs.add(e.id);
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
  const rects: Box[] = [z, ...layout.env.filter((e) => envs.has(e.id))].map((e) => boundsOf(e, e.angle));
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

// ── 位置のロック・複数選択・整列（Version 7.5） ───────────────────
// ロック: 図の上でなぞっても動かないようにする印（PlacedItem.lock・EnvElement.lock）。図（PDF・画像）・版・番号・個数・収支には、関係しない。
// ロックを守るのは、編集画面（LayoutEditor）: ロックしたものを含む選択は、移動・大きさ・傾き・反転・削除を受けない。
// ここでは、印の付け外しと、まとめて動かす・消す処理（区画の中身・個数の「−」）が、ロックしたものを巻き込まないことだけを決める。
// 複数選択: 選べるのは、パーツ（備品）だけ。グループ（組み合わせ配置）は、まとまりごとに選ぶ。

/** ロックしてあるものの ID。パーツは、グループの 1 台でもロックしてあれば、まとまりの全部。周辺環境は、その要素 */
export function lockedIds(layout: Pick<Layout, 'items' | 'env'>): Set<string> {
  const groups = new Set<string>();
  for (const i of layout.items) if (i.lock && i.groupId) groups.add(i.groupId);
  const out = new Set<string>();
  for (const i of layout.items) if (i.lock || (i.groupId && groups.has(i.groupId))) out.add(i.id);
  for (const e of layout.env) if (e.lock) out.add(e.id);
  return out;
}

const withLock = <T extends { lock?: true }>(o: T, on: boolean): T => {
  if (!!o.lock === on) return o;
  const { lock: _l, ...rest } = o;
  return (on ? { ...rest, lock: true } : rest) as T;
};

/** パーツのロックを、付ける・外す（何も変わらなければ、同じレイアウト） */
export function setItemsLock(layout: Layout, ids: string[], on: boolean): Layout {
  const set = new Set(ids);
  if (!layout.items.some((i) => set.has(i.id) && !!i.lock !== on)) return layout;
  return { ...layout, items: layout.items.map((i) => (set.has(i.id) ? withLock(i, on) : i)) };
}

/** 周辺環境のロックを、付ける・外す（何も変わらなければ、同じレイアウト） */
export function setEnvLock(layout: Layout, id: string, on: boolean): Layout {
  if (!layout.env.some((e) => e.id === id && !!e.lock !== on)) return layout;
  return { ...layout, env: layout.env.map((e) => (e.id === id ? withLock(e, on) : e)) };
}

/**
 * ロックの印だけが変わったか（図に出るものは、何も変わっていない）。そのときは、出力済みの版を、次の版に進めない
 * （販促物の控えと同じ扱い。promo.ts の onlyPromoChanged）。中身で見比べる（共有データでは、保存のあとに、同じ内容の、別の入れ物になる）
 */
export function onlyLockChanged(a: Layout, b: Layout): boolean {
  if (a.items.length !== b.items.length || a.env.length !== b.env.length) return false;
  const bare = (l: Layout) => ({ ...l, items: l.items.map(({ lock: _l, ...r }) => r), env: l.env.map(({ lock: _l, ...r }) => r) });
  return sameValue(bare(a), bare(b));
}

/** 選んだパーツの「まとまり」（グループは、選んだ分で 1 つ。グループ外は、1 台ずつ）。並びは、レイアウトでの並び順 */
export function selUnits(layout: Layout, ids: string[]): PlacedItem[][] {
  const set = new Set(ids);
  const units: PlacedItem[][] = [];
  const byGroup = new Map<string, PlacedItem[]>();
  for (const i of layout.items) {
    if (!set.has(i.id)) continue;
    if (!i.groupId) { units.push([i]); continue; }
    const g = byGroup.get(i.groupId);
    if (g) g.push(i);
    else { const u = [i]; byGroup.set(i.groupId, u); units.push(u); }
  }
  return units;
}

/**
 * 複数選択: itemId のパーツ（グループなら、まとまりごと）を、選んでいる ids に足す。まとまりの全部が、もう選ばれていれば、外す。
 * 並びは、選んだ順（足したものが、後ろ）。図に無いパーツなら、そのまま
 */
export function toggleSelected(layout: Layout, ids: string[], itemId: string): string[] {
  const unit = dragSet(layout, itemId);
  if (unit.length === 0) return ids;
  const u = new Set(unit);
  const has = unit.every((id) => ids.includes(id));
  const rest = ids.filter((id) => !u.has(id));
  return has ? rest : [...rest, ...unit];
}

export type AlignTo = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';

/** まとまりごとの移動量から、次のレイアウトを作る（0.1cm 単位。何も動かなければ、同じレイアウト） */
function shiftUnits(layout: Layout, moves: Map<string, { dx: number; dy: number }>): Layout {
  if (moves.size === 0) return layout;
  return { ...layout, items: layout.items.map((i) => { const m = moves.get(i.id); return m ? { ...i, x: round1(i.x + m.dx), y: round1(i.y + m.dy) } : i; }) };
}

/**
 * 選んだパーツを、そろえる（左・左右の中央・右・上・上下の中央・下）。基準は、選んだもの全体を囲む枠（どれも、図面の外には出ない）。
 * グループは、形を保って、まとまりごと動かす。傾けたものは、傾けた形を囲む枠でそろえる。まとまりが 2 つ未満なら、何もしない
 */
export function alignItems(layout: Layout, ids: string[], to: AlignTo, partTypes: PartType[]): Layout {
  const units = selUnits(layout, ids);
  if (units.length < 2) return layout;
  const all = bbox(units.flat(), partTypes);
  const moves = new Map<string, { dx: number; dy: number }>();
  for (const u of units) {
    const b = bbox(u, partTypes);
    const dx = round1(to === 'left' ? all.x - b.x : to === 'center' ? all.x + all.w / 2 - (b.x + b.w / 2) : to === 'right' ? all.x + all.w - (b.x + b.w) : 0);
    const dy = round1(to === 'top' ? all.y - b.y : to === 'middle' ? all.y + all.h / 2 - (b.y + b.h / 2) : to === 'bottom' ? all.y + all.h - (b.y + b.h) : 0);
    if (dx !== 0 || dy !== 0) for (const i of u) moves.set(i.id, { dx, dy });
  }
  return shiftUnits(layout, moves);
}

/**
 * 選んだパーツを、等間隔に並べる（axis: x＝横・y＝縦）。両端のまとまりは動かさず、その間のまとまりを、すき間が同じになるように置く。
 * 並び順は、いまの位置の順（中心で比べる）。まとまりが 3 つ未満なら、何もしない
 */
export function distributeItems(layout: Layout, ids: string[], axis: 'x' | 'y', partTypes: PartType[]): Layout {
  const pos = (b: Box) => (axis === 'x' ? b.x : b.y), len = (b: Box) => (axis === 'x' ? b.w : b.h);
  const units = selUnits(layout, ids).map((u) => ({ u, b: bbox(u, partTypes) }));
  if (units.length < 3) return layout;
  const sorted = [...units].sort((p, q) => pos(p.b) + len(p.b) / 2 - (pos(q.b) + len(q.b) / 2));
  const first = sorted[0].b, last = sorted[sorted.length - 1].b;
  const gap = (pos(last) + len(last) - pos(first) - sorted.reduce((sum, x) => sum + len(x.b), 0)) / (sorted.length - 1);
  const moves = new Map<string, { dx: number; dy: number }>();
  let at = pos(first) + len(first) + gap;
  for (const x of sorted.slice(1, -1)) {
    const d = round1(at - pos(x.b));
    if (d !== 0) for (const i of x.u) moves.set(i.id, axis === 'x' ? { dx: d, dy: 0 } : { dx: 0, dy: d });
    at += len(x.b) + gap;
  }
  return shiftUnits(layout, moves);
}

// ── 会場図（背景に敷く画像）の置き方（Version 6.5） ─────────────────
// 画像そのものは、会場マスタの行に持つ（types.ts の Venue.map）。ここは、レイアウトごとの置き方（位置・大きさ・傾き・濃さ・表示）だけを扱う。
// 会場図は、ふだんは固定（図の上で押しても、選ばれない・動かない）。動かせるのは、編集画面で「位置を直す」を選んでいる間だけ（画面の状態で、保存しない）。
// 置き方は、レイアウトの一部なので、保存・複製・「元に戻す」・ファイル・共有データは、これまでの仕組みのまま働く。

/** 会場図の濃さの下限（これより薄いと、見えない） */
export const BG_MIN_OPACITY = 0.1;
/** 取り込んだ直後の濃さ（上に置く備品・区画が、見分けられるように、少し薄くする） */
export const BG_DEFAULT_OPACITY = 0.6;
/** 会場図の、いちばん小さい辺・いちばん大きい辺（cm） */
const BG_MIN_SIZE = 10;
const BG_MAX_SIZE = 100000;

/** 保存されていた置き方を、形の正しいものだけにして返す（読めないときは undefined＝会場図を出さない） */
export function hydrateBg(raw: unknown): LayoutBg | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const x = n(r.x), y = n(r.y), w = n(r.w), h = n(r.h), op = n(r.opacity);
  if (x === null || y === null || w === null || h === null || w <= 0 || h <= 0) return undefined;
  const angle = normAngle(r.angle, 360);
  return {
    x, y, w, h,
    ...(angle !== 0 ? { angle } : {}),
    opacity: op === null ? 1 : Math.round(Math.min(1, Math.max(BG_MIN_OPACITY, op)) * 100) / 100,
    ...(r.hidden === true ? { hidden: true } : {}),
    ...(typeof r.scaled === 'string' && r.scaled !== '' && r.scaled.length <= 64 ? { scaled: r.scaled } : {}),
    ...(r.noPrint === true ? { noPrint: true } : {}),
  };
}

/**
 * 会場図を、図面の中に、縦横比を保って、いっぱいに置く（中央。取り込んだ直後・「図面に合わせる」）。
 * 濃さ・出力に入れるかは、前の置き方（keep）のものを残す。傾き・縮尺を合わせた印・非表示は、外す（置き直すので）
 */
export function fitBg(layout: Pick<Layout, 'width' | 'height'>, img: { w: number; h: number }, keep?: LayoutBg): LayoutBg {
  const iw = Math.max(1, img.w), ih = Math.max(1, img.h);
  const k = Math.min(layout.width / iw, layout.height / ih);
  const w = Math.max(1, round1(iw * k)), h = Math.max(1, round1(ih * k));
  return {
    x: round1((layout.width - w) / 2), y: round1((layout.height - h) / 2), w, h,
    opacity: keep?.opacity ?? BG_DEFAULT_OPACITY,
    ...(keep?.noPrint ? { noPrint: true } : {}),
  };
}

/** 枠の縦横比が、画像と合っているとみなす、ずれの幅（大きさを変えるたびに、0.1cm にそろえるので、少しずつ、ずれる。2% の伸び縮みは、見た目に分からない） */
const BG_ASPECT_SLACK = 0.02;

/**
 * 置き方を、いまの画像（img）のものに直す。画像は、会場の行に 1 枚・置き方は、レイアウトごとなので、画像を置き換えると、
 * 同じ会場の、ほかのレイアウト・雛形には、前の画像のための置き方が残る。直す所が無ければ、同じものを返す。
 * - 縮尺を合わせた印が、ほかの画像のもの: 印を外す（前の画像で合わせた縮尺を、いまの画像のものと、受け取らないように）
 * - 枠の縦横比が、画像と違う: そのまま描くと、画像が引き伸ばされるので、枠の中に、縦横比を保って、中央に収める（大きさが変わるので、縮尺を合わせた印は、外す）
 */
export function matchBg(bg: LayoutBg, img: { id: string; w: number; h: number }): LayoutBg {
  let b = bg;
  if (b.scaled && b.scaled !== img.id) { const { scaled: _other, ...rest } = b; b = rest; }
  if (!(img.w > 0 && img.h > 0 && b.w > 0 && b.h > 0)) return b;
  const want = img.w / img.h;
  // 合っている: 縦横比の違いが、わずか／どちらかの辺の違いが、0.1cm 以内（小さい枠を、0.1cm にそろえた端数）
  if (Math.abs(b.w / b.h / want - 1) <= BG_ASPECT_SLACK || Math.min(Math.abs(b.w / want - b.h), Math.abs(b.h * want - b.w)) <= 0.1001) return b;
  const w = Math.min(b.w, b.h * want), h = w / want;
  const { scaled: _scaled, ...rest } = b;
  return { ...rest, x: round1(b.x + (b.w - w) / 2), y: round1(b.y + (b.h - h) / 2), w: Math.max(0.1, round1(w)), h: Math.max(0.1, round1(h)) };
}

/** 会場図の置き方を、書き換える。置き方が無い・書き換えた結果が読めない・変わらないときは、同じレイアウトを返す */
export function updateBg(layout: Layout, patch: Partial<LayoutBg>): Layout {
  if (!layout.bg) return layout;
  const cur = hydrateBg(layout.bg), next = hydrateBg({ ...layout.bg, ...patch });
  if (!next || JSON.stringify(cur) === JSON.stringify(next)) return layout;
  return { ...layout, bg: next };
}

/**
 * 会場図を動かす。中心が、図面の外に出ない範囲で（全体が図面の外に出て、見失わないように）。位置は、0.1cm 単位
 */
export function moveBg(layout: Layout, dx: number, dy: number): Layout {
  const b = layout.bg;
  if (!b) return layout;
  const cx = Math.min(Math.max(b.x + dx + b.w / 2, 0), layout.width), cy = Math.min(Math.max(b.y + dy + b.h / 2, 0), layout.height);
  return updateBg(layout, { x: round1(cx - b.w / 2), y: round1(cy - b.h / 2) });
}

/**
 * 会場図の大きさを、縦横比を保って、scale 倍にする。動かさない点（anchor）は、中心か、左上の角（図の上での位置。傾けてあっても、その角は動かない）。
 * 大きさを変えたら、縮尺を合わせた印は外す（合わせた縮尺では、なくなるので）
 */
export function scaleBg(layout: Layout, scale: number, anchor: 'center' | 'corner' = 'center'): Layout {
  const b = layout.bg;
  if (!b || !Number.isFinite(scale) || scale <= 0) return layout;
  const k = Math.min(Math.max(scale, BG_MIN_SIZE / Math.min(b.w, b.h)), BG_MAX_SIZE / Math.max(b.w, b.h));
  const w = round1(b.w * k), h = round1(b.h * k);
  if (w === b.w && h === b.h) return layout;
  let cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  if (anchor === 'corner') {
    const { c, s } = turnOf(normAngle(b.angle, 360));
    const hx = (w - b.w) / 2, hy = (h - b.h) / 2;
    cx += hx * c - hy * s;
    cy += hx * s + hy * c;
  }
  return updateBg(layout, { x: round1(cx - w / 2), y: round1(cy - h / 2), w, h, scaled: undefined });
}

/**
 * 会場図の右下の角を、つまみで動かして、大きさを変える（縦横比は保つ。左上の角は、動かさない）。dx・dy は、動かし始めてからの、角の移動量（cm）。
 * 角の動きを、対角線の向きに直して、倍率にする
 */
export function dragSizeBg(layout: Layout, dx: number, dy: number): Layout {
  const b = layout.bg;
  if (!b) return layout;
  const { c, s } = turnOf(-normAngle(b.angle, 360));
  const lx = dx * c - dy * s, ly = dx * s + dy * c;
  return scaleBg(layout, 1 + (lx * b.w + ly * b.h) / (b.w * b.w + b.h * b.h), 'corner');
}

/** 会場図を、delta 度だけ回す（時計回り。中心が軸） */
export function turnBg(layout: Layout, delta: number): Layout {
  const b = layout.bg;
  return b && Number.isFinite(delta) ? updateBg(layout, { angle: normAngle((b.angle ?? 0) + delta, 360) }) : layout;
}

/**
 * 縮尺を合わせる: 図の上の 2 点（p1・p2。図面の座標）の間が、実際には real cm になるように、会場図を拡大・縮小する。
 * 1 点目（p1）は、動かさない。合わせた印（scaled）に、合わせた画像の要約値（mapId）を入れる。
 * 2 点が近すぎる・長さが読めない・極端な大きさになる・画像が分からないときは、同じレイアウトを返す
 */
export function calibrateBg(layout: Layout, p1: { x: number; y: number }, p2: { x: number; y: number }, real: number, mapId: string): Layout {
  const b = layout.bg;
  if (!b || !mapId || !Number.isFinite(real) || real <= 0) return layout;
  const dx = p2.x - p1.x, dy = p2.y - p1.y, d2 = dx * dx + dy * dy;
  if (!(d2 >= 1)) return layout;
  const k = real / Math.sqrt(d2);
  const w = round1(b.w * k), h = round1(b.h * k);
  if (Math.min(w, h) < BG_MIN_SIZE || Math.max(w, h) > BG_MAX_SIZE) return layout;
  // 中心を、1 点目から見て、同じ倍率で動かす（1 点目の下にある絵は、動かない）
  const cx = p1.x + (b.x + b.w / 2 - p1.x) * k, cy = p1.y + (b.y + b.h / 2 - p1.y) * k;
  return updateBg(layout, { x: round1(cx - w / 2), y: round1(cy - h / 2), w, h, scaled: mapId });
}

/** 出力する図に入る、会場図の置き方（出力に入れない・表示しないものは、図に入らない＝null） */
const printedBg = (bg: LayoutBg | undefined): LayoutBg | null => {
  const b = hydrateBg(bg);
  return b && !b.hidden && !b.noPrint ? b : null;
};

/**
 * a から b への変更が、出力する図に関係しないか: 変わったのが、画面にだけ出す会場図（出力に入れない・表示しない）の置き方だけ。
 * そのときは、出力済みの版を、次の版に繰り上げない（図が同じなのに、版だけが進まないように）。
 */
export function onlyScreenBgChanged(a: Layout, b: Layout): boolean {
  // 用紙の向き（paper。Version 6.6）も、図そのものには関係しない（PDF のページの向きだけ）
  const { bg: _a, paper: _pa, ...ra } = a;
  const { bg: _b, paper: _pb, ...rb } = b;
  const x = ra as Record<string, unknown>, y = rb as Record<string, unknown>;
  for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (x[k] !== y[k]) return false;
  return JSON.stringify(printedBg(a.bg)) === JSON.stringify(printedBg(b.bg));
}

/** 会場図の置き方が、同じか（項目の並び順によらない） */
export function sameBg(a: LayoutBg | undefined, b: LayoutBg | undefined): boolean {
  return JSON.stringify(hydrateBg(a) ?? null) === JSON.stringify(hydrateBg(b) ?? null);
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
  const obstacles: Rect[] = layout.items.map((i) => itemBounds(i, ptOf(i.partTypeId)));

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
  for (const e of layout.env.filter(isEventEl)) env = insertEnv(env, e);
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
    // 会場図の置き方は、雛形にあれば、雛形のもの。雛形に無ければ、案件のものを残す（案件で合わせた置き方を、読み込み直しで消さない）
    ...(template.bg ? { bg: { ...template.bg } } : {}),
  });
}

/** 会場のもの（案件ごとの区画・動線・フリーパーツを除いた周辺環境。「会場のもの」にしたフリーパーツは、含む） */
export function venueEnv(env: EnvElement[]): EnvElement[] {
  return env.filter((e) => !isEventEl(e));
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
    // 会場図の置き方は、案件にあれば、それを写す（次に、この会場で作る案件に、同じ置き方で出る）。案件に無ければ、雛形のものを残す
    ...(layout.bg ? { bg: { ...layout.bg } } : {}),
  };
}

/** withVersion が false なら、版番号を付けない（図に、版番号を出さないと決めたとき。Version 6.6） */
export function layoutTitle(projectName: string, venueName: string, version: number, withVersion = true): string {
  const head = [projectName, venueName].filter(Boolean).join('｜');
  return withVersion ? `${head} イベント配置図 V${version}` : `${head} イベント配置図`;
}

/** 未確認事項を行ごとの配列にする（空行は除く） */
export function noteLines(notes: string): string[] {
  return notes.split('\n').map((s) => s.trim()).filter(Boolean);
}

/** 重なっているパーツの組（警告用）。同一グループ内（L字の継ぎ目など）・卓上や吊り下げのものは対象外。5cm 以下の重なりは許容 */
export function findOverlaps(layout: Layout, partTypes: PartType[]): [PlacedItem, PlacedItem][] {
  const out: [PlacedItem, PlacedItem][] = [];
  const rs = layout.items.map((i) => ({ i, pt: partTypes.find((t) => t.id === i.partTypeId) }))
    .map(({ i, pt }) => ({ i, pt, ...itemSize(i, pt) }));
  for (let a = 0; a < rs.length; a++) {
    for (let b = a + 1; b < rs.length; b++) {
      const A = rs[a], B = rs[b];
      if (A.i.groupId && A.i.groupId === B.i.groupId) continue;
      // 卓上・吊り下げのもの（Version 7.4）は、床置きのものの上に置く（重なりに、数えない）
      if (mountLayer(A.pt) > 0 || mountLayer(B.pt) > 0) continue;
      // どちらかを傾けてあるときは、傾けた形どうしで見る（囲む枠で見ると、斜めに並べただけで、重なりと数えてしまう）
      if (normAngle(A.i.angle) !== 0 || normAngle(B.i.angle) !== 0) {
        if (turnedOverlap({ x: A.i.x, y: A.i.y, w: A.w, h: A.h }, A.i.angle, { x: B.i.x, y: B.i.y, w: B.w, h: B.h }, B.i.angle) > 5) out.push([A.i, B.i]);
        continue;
      }
      const ox = Math.min(A.i.x + A.w, B.i.x + B.w) - Math.max(A.i.x, B.i.x);
      const oy = Math.min(A.i.y + A.h, B.i.y + B.h) - Math.max(A.i.y, B.i.y);
      // 接しているだけ・わずかな重なり(5cm以下)は許容
      if (ox > 5 && oy > 5) out.push([A.i, B.i]);
    }
  }
  return out;
}

/**
 * 傾けた枠どうしの、重なりの深さ（cm。重なっていなければ、0 以下）。2 つの枠の、辺の向き（4 つ）それぞれで、重なりの幅を出し、いちばん小さいものを返す
 * （どれか 1 つの向きで離れていれば、重なっていない）。傾きの無い枠どうしなら、縦・横の重なりの、小さいほう。
 */
function turnedOverlap(a: Box, angleA: number | undefined, b: Box, angleB: number | undefined): number {
  const frame = (r: Box, angle: number | undefined) => {
    const { c, s } = turnOf(normAngle(angle));
    return { cx: r.x + r.w / 2, cy: r.y + r.h / 2, hw: r.w / 2, hh: r.h / 2, ux: c, uy: s, vx: -s, vy: c };
  };
  const A = frame(a, angleA), B = frame(b, angleB);
  const dx = B.cx - A.cx, dy = B.cy - A.cy;
  let depth = Infinity;
  for (const [nx, ny] of [[A.ux, A.uy], [A.vx, A.vy], [B.ux, B.uy], [B.vx, B.vy]]) {
    const ra = A.hw * Math.abs(nx * A.ux + ny * A.uy) + A.hh * Math.abs(nx * A.vx + ny * A.vy);
    const rb = B.hw * Math.abs(nx * B.ux + ny * B.uy) + B.hh * Math.abs(nx * B.vx + ny * B.vy);
    depth = Math.min(depth, ra + rb - Math.abs(nx * dx + ny * dy));
  }
  return depth;
}
