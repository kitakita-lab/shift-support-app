// 図の拡大表示（どこを・どの倍率で見ているか）の計算。純関数。Version 6.1。
//
// 図の全体の枠（LayoutSvg の figureBox）に対して、「見えている範囲」を、倍率 z と中心 (cx, cy) で持つ。
// 見えている範囲は、いつも全体の枠と同じ縦横比（画面上の図の大きさは、拡大しても変わらない）。
// 全体表示（z = 1）は null で表す＝拡大していないときは、何も足さない（それまでの図と同じ）。
export interface Box { x: number; y: number; w: number; h: number }
export interface View { z: number; cx: number; cy: number }
export interface Point { x: number; y: number }

export const MAX_ZOOM = 8;
/** これより小さい倍率は、全体表示として扱う（ピンチで戻したときに、わずかな拡大が残らないように） */
const MIN_ZOOM = 1.02;

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
/** 全体表示（1 倍・中心は全体の枠の中心） */
const whole = (full: Box): View => ({ z: 1, cx: full.x + full.w / 2, cy: full.y + full.h / 2 });

/** 見えている範囲が、全体の枠からはみ出さないように、中心を寄せる。倍率も、範囲に収める */
export function clampView(full: Box, v: View): View {
  const z = clamp(Number.isFinite(v.z) ? v.z : 1, 1, MAX_ZOOM);
  const w = full.w / z, h = full.h / z;
  return {
    z,
    cx: clamp(Number.isFinite(v.cx) ? v.cx : full.x + full.w / 2, full.x + w / 2, full.x + full.w - w / 2),
    cy: clamp(Number.isFinite(v.cy) ? v.cy : full.y + full.h / 2, full.y + h / 2, full.y + full.h - h / 2),
  };
}

/** 見えている範囲（SVG の viewBox）。全体表示なら、全体の枠そのもの */
export function viewBoxOf(full: Box, view: View | null): Box {
  if (!view) return full;
  const v = clampView(full, view);
  const w = full.w / v.z, h = full.h / v.z;
  return { x: v.cx - w / 2, y: v.cy - h / 2, w, h };
}

/** 全体表示に近いものは null にする（null＝拡大していない） */
export function normalize(full: Box, v: View): View | null {
  const c = clampView(full, v);
  return c.z < MIN_ZOOM ? null : c;
}

/**
 * 倍率を factor 倍する。at（図面上の点）が、画面の同じ場所に留まるようにする（指やカーソルの下を中心に拡大する）。
 * at を省くと、見えている範囲の中心で拡大する。
 */
export function zoomBy(full: Box, view: View | null, factor: number, at?: Point): View | null {
  const cur = view ? clampView(full, view) : whole(full);
  const z = clamp(cur.z * factor, 1, MAX_ZOOM);
  const p = at ?? { x: cur.cx, y: cur.cy };
  // at が画面上で動かない条件: (at − 中心) × 倍率 が、前後で同じ
  const k = cur.z / z;
  return normalize(full, { z, cx: p.x - (p.x - cur.cx) * k, cy: p.y - (p.y - cur.cy) * k });
}

/** 見えている範囲を、図面上の (dx, dy) だけ動かす。全体の枠の端で止まる。実際に動いた量も返す（端で止まった分を、ページのスクロールに回すため） */
export function panBy(full: Box, view: View, dx: number, dy: number): { view: View; moved: Point } {
  const cur = clampView(full, view);
  const next = clampView(full, { z: cur.z, cx: cur.cx + dx, cy: cur.cy + dy });
  return { view: next, moved: { x: next.cx - cur.cx, y: next.cy - cur.cy } };
}

/**
 * 2 本の指での拡大・縮小と移動。指を置いたときの状態（start）から、いまの状態を決める。
 *   - 倍率: 指の間の距離の比
 *   - 位置: 指を置いたときに、2 本の指の中点の下にあった図面上の点が、いまの中点の下に来るようにする
 * mid は、図の左上を (0, 0)・右下を (1, 1) とした、画面上の割合。
 */
export function pinch(
  full: Box, start: { view: View | null; dist: number; mid: Point }, now: { dist: number; mid: Point },
): View | null {
  const v0 = start.view ? clampView(full, start.view) : whole(full);
  const box0 = viewBoxOf(full, v0);
  const anchor = { x: box0.x + start.mid.x * box0.w, y: box0.y + start.mid.y * box0.h };
  const z = clamp(v0.z * (start.dist > 0 ? now.dist / start.dist : 1), 1, MAX_ZOOM);
  const w = full.w / z, h = full.h / z;
  return normalize(full, { z, cx: anchor.x - now.mid.x * w + w / 2, cy: anchor.y - now.mid.y * h + h / 2 });
}

/** 「選択を拡大」で拡大する上限。小さなパーツを選んだときに、まわりが見えなくなるほど寄らないようにする */
export const FIT_MAX_ZOOM = 4;
/** 指定した範囲（選んだ区画など）が、余白つきで収まるように拡大する（寄りすぎない） */
export function fitTo(full: Box, target: Box, margin = 0.15): View | null {
  const w = Math.max(1, target.w * (1 + margin * 2)), h = Math.max(1, target.h * (1 + margin * 2));
  const z = Math.min(full.w / w, full.h / h, FIT_MAX_ZOOM);
  return normalize(full, { z, cx: target.x + target.w / 2, cy: target.y + target.h / 2 });
}

/** 倍率の表示（%） */
export const zoomPercent = (view: View | null) => Math.round((view?.z ?? 1) * 100);

// ── 全画面編集（Version 7.5） ─────────────────────────────────
// 全画面編集では、図の欄が、画面いっぱいになる（図の縦横比とは、違う形）。図の「全体の枠」を、図の欄と同じ縦横比に広げて、上の計算を、そのまま使う
// （見えている範囲は、いつも「全体の枠」と同じ縦横比。図の欄の形が変われば＝画面を回せば、「全体の枠」も変わる）。

/**
 * 枠 inner を、縦横比 aspect（幅 ÷ 高さ）の枠の中央に置く（足りない向きにだけ、余白を足す）。
 * aspect が読めないとき・inner に大きさが無いときは、inner のまま。
 */
export function padTo(inner: Box, aspect: number): Box {
  if (!Number.isFinite(aspect) || aspect <= 0 || inner.w <= 0 || inner.h <= 0) return inner;
  if (inner.w / inner.h < aspect) {
    const w = inner.h * aspect;
    return { x: inner.x - (w - inner.w) / 2, y: inner.y, w, h: inner.h };
  }
  const h = inner.w / aspect;
  return { x: inner.x, y: inner.y - (h - inner.h) / 2, w: inner.w, h };
}

/**
 * 「全体の枠」と、画面上の図の幅（px）が変わったとき（全画面の切り替え・画面の回転）に、表示を引き継ぐ:
 * 見ている場所（中心）と、画面上の縮尺（1cm が何 px か）を保つ。回して戻せば、元の表示に戻る（倍率を掛け直していくと、回すたびに、ずれていく）。
 * 全体表示（null）は、全体表示のまま。新しい枠で、全体表示より引いた形になるときも、全体表示。
 */
export function carryView(from: { full: Box; view: View | null; px: number }, to: { full: Box; px: number }): View | null {
  if (!from.view || !(from.px > 0) || !(to.px > 0) || from.full.w <= 0 || to.full.w <= 0) return null;
  const v = clampView(from.full, from.view);
  const pxPerCm = from.px / (from.full.w / v.z);
  return normalize(to.full, { z: (to.full.w * pxPerCm) / to.px, cx: v.cx, cy: v.cy });
}
