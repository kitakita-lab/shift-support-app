// 会場図（背景に敷く画像）の取り込み（ブラウザ専用）。
// 端末の写真・ファイルから選んだ画像を、保存できる大きさの JPEG（data URL）に直す。
//
// 画像は、会場マスタの行と一緒に保存する（新しい保存先は、作らない）。共有データは 1 件 1MB まで・「この端末だけのデータ」は、
// ブラウザの保存領域（数 MB）を全データで分け合うので、長辺と画質を下げて、決めた大きさ（domain/figure.ts の MAP_MAX_CHARS）に収める。
// PDF は、取り込まない（PDF を画像にする仕組みを、持っていない。スクリーンショットを取り込んでもらう）。
import { IMG_MAX_CHARS, MAP_MAX_CHARS, imageId, makeMap } from '../domain/figure';
import { PROMO_IMG_MAX_CHARS } from '../domain/promo';
import { PartImage, VenueMap } from '../types';

/** 取り込める元のファイルの大きさ（これより大きいものは、読む前に断る。iPhone の写真は、数 MB〜十数 MB） */
export const MAP_MAX_FILE_BYTES = 40 * 1024 * 1024;

/**
 * 縮める手順。長辺（px）と画質の組を、上から順に試し、初めに収まったものを使う。
 * 会場図は、細い線と小さい文字が多いので、画質より先に、長辺（細かさ）を残す
 */
export const MAP_STEPS: readonly { side: number; quality: number }[] = [
  { side: 1600, quality: 0.72 }, { side: 1600, quality: 0.55 }, { side: 1400, quality: 0.5 }, { side: 1200, quality: 0.5 },
  { side: 1000, quality: 0.45 }, { side: 800, quality: 0.45 }, { side: 640, quality: 0.4 },
];

/** 長辺を side に収めたときの画素数（縦横比は保つ。拡大はしない） */
export function fitSide(w: number, h: number, side: number): { w: number; h: number } {
  const k = Math.min(1, side / Math.max(w, h, 1));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** PDF か（種類・拡張子で見分ける） */
export function isPdfFile(file: { type: string; name: string }): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

/** 画像ファイルを読む。写真の向き（縦・横）は、ブラウザが直す */
function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); res(img); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('画像を読み込めませんでした。写真・画像（JPEG・PNG など）を選んでください。')); };
    img.src = url;
  });
}

/**
 * 選んだファイルを、会場図（保存できる大きさの JPEG）にする。取り込めないときは、理由を付けて失敗する（その文を、そのまま画面に出す）。
 * 透明な所は、白にする（JPEG は、透明を持てない）。
 */
export async function fileToMap(file: File): Promise<VenueMap> {
  if (isPdfFile(file)) {
    throw new Error('PDF は、そのままでは取り込めません。PDF を画面に表示して、スクリーンショット（画像）を撮り、その画像を取り込んでください。');
  }
  if (file.size > MAP_MAX_FILE_BYTES) throw new Error('ファイルが大きすぎます（40MB まで）。');
  const img = await loadImage(file);
  const iw = img.naturalWidth, ih = img.naturalHeight;
  if (!(iw > 0 && ih > 0)) throw new Error('画像を読み込めませんでした。写真・画像（JPEG・PNG など）を選んでください。');
  for (const step of MAP_STEPS) {
    const s = fitSide(iw, ih, step.side);
    const canvas = document.createElement('canvas');
    canvas.width = s.w;
    canvas.height = s.h;
    const ctx = canvas.getContext('2d');
    if (!ctx) break;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, s.w, s.h);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, s.w, s.h);
    const src = canvas.toDataURL('image/jpeg', step.quality);
    // 変換できなかったとき（画素数が多すぎる、など）は、JPEG にならない。次の（小さい）手順を試す
    if (src.startsWith('data:image/jpeg;base64,') && src.length <= MAP_MAX_CHARS) return makeMap(src, s.w, s.h);
  }
  throw new Error('画像を、保存できる大きさに変換できませんでした。会場の部分だけを切り抜いた画像・スクリーンショットで、もう一度お試しください。');
}

// ── レイアウトに置く画像（フリーパーツの「画像」。Version 6.6） ─────────────
// 案件のデータに持つので、会場図より、ずっと小さくする（1 枚 IMG_MAX_CHARS まで。ロゴ・写真・イラストを、何枚か置ける大きさ）。

/** 縮める手順（JPEG）。長辺（px）と画質の組を、上から順に試す */
export const IMG_STEPS: readonly { side: number; quality: number }[] = [
  { side: 900, quality: 0.6 }, { side: 720, quality: 0.55 }, { side: 600, quality: 0.5 }, { side: 480, quality: 0.5 },
  { side: 360, quality: 0.45 }, { side: 240, quality: 0.4 },
];
/** 透明な所のある画像（PNG のロゴなど）は、透明なまま持てる大きさがあれば、PNG のまま持つ。長辺（px）を、上から順に試す */
export const IMG_PNG_SIDES: readonly number[] = [720, 560, 420, 320, 240, 160];

/**
 * 透明な所のある画像か（小さく描いて、画素を調べる）。調べられないときは、「ある」として扱う（これまでどおり、PNG のまま持てる大きさを先に試す）
 */
function hasTransparency(img: HTMLImageElement, iw: number, ih: number): boolean {
  const s = fitSide(iw, ih, 200);
  const canvas = document.createElement('canvas');
  canvas.width = s.w;
  canvas.height = s.h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return true;
  try {
    ctx.drawImage(img, 0, 0, s.w, s.h);
    const d = ctx.getImageData(0, 0, s.w, s.h).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return true;
    return false;
  } catch {
    return true;
  }
}

/**
 * 販促物のプレビュー画像（Version 7.1）を縮める手順（JPEG）。「どの販促物か」を見分けるための、小さい画像（原本の代わりには、しない）。
 * 長辺（px）と画質の組を、上から順に試す
 */
export const THUMB_STEPS: readonly { side: number; quality: number }[] = [
  { side: 400, quality: 0.6 }, { side: 400, quality: 0.5 }, { side: 360, quality: 0.5 }, { side: 320, quality: 0.5 }, { side: 280, quality: 0.45 },
  { side: 240, quality: 0.45 }, { side: 200, quality: 0.4 }, { side: 160, quality: 0.35 }, { side: 120, quality: 0.3 },
];

/** 縮め方: 1 枚の大きさの上限（data URL の文字数）・JPEG の手順・透明なまま持つときの長辺（PNG。試さないなら、空） */
interface Shrink { max: number; steps: readonly { side: number; quality: number }[]; pngSides: readonly number[] }

/**
 * 選んだファイルを、レイアウトに置ける画像にする。返すのは、画像の番号（要約値）と、画像（data URL・画素数）。
 * 取り込めないときは、理由を付けて失敗する（その文を、そのまま画面に出す）
 */
export function fileToImage(file: File): Promise<{ id: string; image: PartImage }> {
  return shrinkImage(file, { max: IMG_MAX_CHARS, steps: IMG_STEPS, pngSides: IMG_PNG_SIDES });
}
/**
 * 選んだファイルを、販促物のプレビュー画像（小さい JPEG）にする。透明な所は、白にする。返すもの・失敗のしかたは、fileToImage と同じ
 */
export function fileToThumb(file: File): Promise<{ id: string; image: PartImage }> {
  return shrinkImage(file, { max: PROMO_IMG_MAX_CHARS, steps: THUMB_STEPS, pngSides: [] });
}

async function shrinkImage(file: File, o: Shrink): Promise<{ id: string; image: PartImage }> {
  if (isPdfFile(file)) {
    throw new Error('PDF は、そのままでは取り込めません。スクリーンショット（画像）を撮り、その画像を取り込んでください。');
  }
  if (file.size > MAP_MAX_FILE_BYTES) throw new Error('ファイルが大きすぎます（40MB まで）。');
  const img = await loadImage(file);
  const iw = img.naturalWidth, ih = img.naturalHeight;
  if (!(iw > 0 && ih > 0)) throw new Error('画像を読み込めませんでした。写真・画像（JPEG・PNG など）を選んでください。');
  const draw = (side: number, type: 'image/png' | 'image/jpeg', quality?: number): { src: string; w: number; h: number } | null => {
    const s = fitSide(iw, ih, side);
    const canvas = document.createElement('canvas');
    canvas.width = s.w;
    canvas.height = s.h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    if (type === 'image/jpeg') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, s.w, s.h); }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, s.w, s.h);
    const src = canvas.toDataURL(type, quality);
    return src.startsWith(`data:${type};base64,`) && src.length <= o.max ? { src, ...s } : null;
  };
  // PNG のまま持つのは、透明な所のある画像だけ（スクリーンショットのように、透明な所の無い PNG は、JPEG のほうが、大きく・きれいに持てる）
  const png = o.pngSides.length > 0 && (file.type === 'image/png' || /\.png$/i.test(file.name)) && hasTransparency(img, iw, ih);
  const tries: (() => ReturnType<typeof draw>)[] = [
    ...(png ? o.pngSides.map((side) => () => draw(side, 'image/png')) : []),
    ...o.steps.map((st) => () => draw(st.side, 'image/jpeg', st.quality)),
  ];
  for (const t of tries) {
    const r = t();
    if (r) return { id: imageId(r.src), image: { src: r.src, w: r.w, h: r.h } };
  }
  throw new Error('画像を、保存できる大きさに変換できませんでした。小さい画像・切り抜いた画像で、もう一度お試しください。');
}
