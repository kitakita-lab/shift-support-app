// 配置図・見積書の PDF 出力。
// 画面と同じ SVG をブラウザで高解像度の JPEG に描画し、それを PDF のページに包む（配置図は 1 ページ。見積書は 1 ページ以上）。
// 日本語フォントを PDF に埋め込む必要がなく、追加ライブラリなしでダウンロードできる。
// （文字は画像になるため PDF 上でテキスト選択はできない。docs/作業ログ.md 判断 D-06 参照）

import { PaperDir } from '../types';
import { downloadBlob } from './download';

const enc = new TextEncoder();

/** PDF の 1 ページ分の画像（JPEG のバイト列と、ピクセル寸法） */
export interface PdfImagePage { jpeg: Uint8Array; w: number; h: number }

/**
 * JPEG 1 枚を全面に貼ったページを、渡した順に並べた PDF を組み立てる（純関数）。ページの大きさは、どのページも同じ。
 * 配置図（1 ページ）と、見積書（1 ページ以上）で使う。
 * @param pages    ページごとの JPEG（RGB）と、ピクセル寸法
 * @param pageW/H  ページ寸法（pt。A4 横 = 841.89 × 595.28）
 * @param margin   余白（pt）。画像は縦横比を保って中央に収める
 */
export function buildPagesPdf(pages: PdfImagePage[], pageW: number, pageH: number, margin = 18): Uint8Array {
  if (pages.length === 0) throw new Error('PDF にするページがありません');
  const f = (n: number) => n.toFixed(2);

  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let pos = 0;
  const push = (d: string | Uint8Array) => {
    const b = typeof d === 'string' ? enc.encode(d) : d;
    chunks.push(b);
    pos += b.length;
  };
  const obj = (n: number, body: string, stream?: Uint8Array) => {
    offsets[n] = pos;
    push(`${n} 0 obj\n${body}\n`);
    if (stream) { push('stream\n'); push(stream); push('\nendstream\n'); }
    push('endobj\n');
  };

  // オブジェクトの番号: 1 = 目次、2 = ページの一覧、以降はページごとに 3 つ（ページ・画像・描画命令）
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  pages.forEach((pg, i) => {
    const n = 3 + i * 3;
    const scale = Math.min((pageW - margin * 2) / pg.w, (pageH - margin * 2) / pg.h);
    const w = pg.w * scale;
    const h = pg.h * scale;
    const x = (pageW - w) / 2;
    const y = (pageH - h) / 2;
    const content = `q ${f(w)} 0 0 ${f(h)} ${f(x)} ${f(y)} cm /Im0 Do Q`;
    obj(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(pageW)} ${f(pageH)}] ` +
           `/Resources << /XObject << /Im0 ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`);
    obj(n + 1, `<< /Type /XObject /Subtype /Image /Width ${pg.w} /Height ${pg.h} /ColorSpace /DeviceRGB ` +
               `/BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.jpeg.length} >>`, pg.jpeg);
    obj(n + 2, `<< /Length ${content.length} >>`, enc.encode(content));
  });

  const last = 2 + pages.length * 3;
  const xref = pos;
  let table = `xref\n0 ${last + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= last; i++) table += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  push(table);
  push(`trailer\n<< /Size ${last + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(pos);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

/**
 * JPEG 1枚を全面に貼った 1 ページの PDF を組み立てる（純関数）。
 * @param jpeg     JPEG バイト列（RGB）
 * @param imgW/H   JPEG のピクセル寸法
 * @param pageW/H  ページ寸法（pt。A4 横 = 841.89 × 595.28）
 * @param margin   余白（pt）。画像は縦横比を保って中央に収める
 */
export function buildImagePdf(
  jpeg: Uint8Array, imgW: number, imgH: number, pageW: number, pageH: number, margin = 18,
): Uint8Array {
  return buildPagesPdf([{ jpeg, w: imgW, h: imgH }], pageW, pageH, margin);
}

/**
 * 画像にするときの画素数。幅 pixelWidth を基準に、縦横比を保って決める。
 * 総画素数が上限を超える場合は、同じ縦横比のまま小さくする。
 * （iPhone の Safari は、約 1,677 万画素を超えるキャンバスを作れず、真っ白な画像になる。余裕をみて 1,200 万画素に収める。
 *   横長の図は 3000×2900 程度＝約 870 万画素で、この上限にかからない。かかるのは、縦に長い図だけ）
 */
export const MAX_PIXELS = 12_000_000;
export function rasterSize(boxW: number, boxH: number, pixelWidth = 3000, maxPixels = MAX_PIXELS): { w: number; h: number } {
  let w = Math.round(pixelWidth);
  let h = Math.round((pixelWidth * boxH) / boxW);
  if (w * h > maxPixels) {
    const s = Math.sqrt(maxPixels / (w * h));
    w = Math.floor(w * s);
    h = Math.floor(h * s);
  }
  return { w: Math.max(1, w), h: Math.max(1, h) };
}

/**
 * 出力する図の枠。画面で図を拡大表示している間は、SVG の viewBox が「見えている範囲」になっているので、
 * 図の全体の枠（data-fullbox に持たせてある）を使う。無ければ viewBox そのもの。
 */
export function exportBox(svg: SVGSVGElement): { x: number; y: number; w: number; h: number } {
  const full = (svg.getAttribute('data-fullbox') ?? '').trim().split(/\s+/).map(Number);
  if (full.length === 4 && full.every(Number.isFinite) && full[2] > 0 && full[3] > 0) return { x: full[0], y: full[1], w: full[2], h: full[3] };
  const vb = svg.viewBox.baseVal;
  return { x: vb.x, y: vb.y, w: vb.width, h: vb.height };
}

/** 図の地の色（LayoutSvg の背景と同じ）。画像の余白を、図と同じ色にする */
const FIGURE_BG = '#faf9f6';

interface DrawOptions {
  type: 'image/jpeg' | 'image/png';
  pixelWidth: number;
  /** 図のまわりに足す余白（図の幅に対する割合）。PDF はページの余白があるので 0、画像は少し足す */
  padRatio: number;
  /** 余白と、透明な部分の色 */
  background: string;
}

/** 出力に入れる会場図（背景の画像）の置き方。図（SVG）の画像の要素が、data-bg に持っている（components/LayoutSvg.tsx） */
interface BgPlacement { x: number; y: number; w: number; h: number; angle: number; opacity: number; clip: [number, number, number, number] }
export function parseBgPlacement(raw: string | null): BgPlacement | null {
  try {
    const v = JSON.parse(raw ?? '') as Record<string, unknown>;
    const n = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
    const c = v.clip;
    if (!n(v.x) || !n(v.y) || !n(v.w) || !n(v.h) || !n(v.angle) || !n(v.opacity) || v.w <= 0 || v.h <= 0) return null;
    if (!Array.isArray(c) || c.length !== 4 || !c.every(n)) return null;
    return { x: v.x, y: v.y, w: v.w, h: v.h, angle: v.angle, opacity: v.opacity, clip: [c[0], c[1], c[2], c[3]] };
  } catch {
    return null;
  }
}

/** レイアウトに置いた画像（フリーパーツの「画像」）の置き方。図（SVG）の、画像のパーツの要素が、data-img に持っている（components/LayoutSvg.tsx） */
interface ImgPlacement { x: number; y: number; w: number; h: number; angle: number; flipX: boolean; flipY: boolean }
export function parseImgPlacement(raw: string | null): ImgPlacement | null {
  try {
    const v = JSON.parse(raw ?? '') as Record<string, unknown>;
    const n = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
    if (!n(v.x) || !n(v.y) || !n(v.w) || !n(v.h) || !n(v.angle) || v.w <= 0 || v.h <= 0) return null;
    return { x: v.x, y: v.y, w: v.w, h: v.h, angle: v.angle, flipX: v.flipX === true, flipY: v.flipY === true };
  } catch {
    return null;
  }
}

/** 図から外した層: 図の一部（SVG）か、画像のパーツ */
type UpperLayer = { svg: SVGSVGElement } | { image: Element };

/**
 * 図（SVG）から、画像のパーツと、それより上に重なるものを外して、下から順の層にして返す（重なりの順は、そのまま）。
 * 画像のパーツは、図の直下の要素（LayoutSvg）。渡した図には、最初の画像のパーツより下のものだけが残る（定義〔defs。斜線の模様など〕は、残したうえで、どの層にも写す）。
 * 画像のパーツが無ければ、図には手を付けず、空を返す（これまでと同じ出力）
 */
export function liftImages(svg: SVGSVGElement): UpperLayer[] {
  const kids = Array.from(svg.children);
  const first = kids.findIndex((el) => el.hasAttribute('data-img'));
  if (first < 0) return [];
  const defs = kids.filter((el) => el.tagName.toLowerCase() === 'defs');
  const out: UpperLayer[] = [];
  let part: Element[] = [];
  const flush = () => {
    if (part.length === 0) return;
    const layer = svg.cloneNode(false) as SVGSVGElement;
    for (const d of defs) layer.appendChild(d.cloneNode(true));
    for (const el of part) layer.appendChild(el);          // 図から外して、層へ移す
    out.push({ svg: layer });
    part = [];
  };
  for (const el of kids.slice(first)) {
    if (defs.includes(el)) continue;
    if (el.hasAttribute('data-img')) { flush(); el.remove(); out.push({ image: el }); }
    else part.push(el);
  }
  flush();
  return out;
}

const loadImage = (src: string, message: string): Promise<HTMLImageElement> => new Promise((res, rej) => {
  const img = new Image();
  img.onload = () => res(img);
  img.onerror = () => rej(new Error(message));
  img.src = src;
});

/** 図から外した層（liftImages）を、下から順に、キャンバスへ重ねる。at は、キャンバスの上の、図の位置（余白・大きさ）と、図の枠（図面の座標） */
async function drawUpper(
  ctx: CanvasRenderingContext2D, layers: UpperLayer[], at: { pad: number; w: number; h: number; box: { x: number; y: number; w: number; h: number } },
): Promise<void> {
  const { pad, w, h, box } = at;
  for (const layer of layers) {
    if ('svg' in layer) {
      const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(layer.svg)], { type: 'image/svg+xml' }));
      try {
        ctx.drawImage(await loadImage(url, '配置図の画像化に失敗しました'), pad, pad, w, h);
      } finally {
        URL.revokeObjectURL(url);
      }
      continue;
    }
    const p = parseImgPlacement(layer.image.getAttribute('data-img'));
    const src = layer.image.querySelector('image')?.getAttribute('href') ?? '';
    if (!p || !src.startsWith('data:image/')) continue;
    const pic = await loadImage(src, '図に置いた画像を読み込めませんでした。その画像を、置き直すか、削除してから、もう一度お試しください。');
    // 図面の座標のまま描けるように、キャンバスを、図の枠に合わせる。傾き・反転は、枠の中心を軸に
    ctx.save();
    ctx.translate(pad, pad);
    ctx.scale(w / box.w, h / box.h);
    ctx.translate(-box.x, -box.y);
    ctx.translate(p.x + p.w / 2, p.y + p.h / 2);
    ctx.rotate((p.angle * Math.PI) / 180);
    ctx.scale(p.flipX ? -1 : 1, p.flipY ? -1 : 1);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(pic, -p.w / 2, -p.h / 2, p.w, p.h);
    ctx.restore();
  }
}

/** SVG 要素を画像にする（ブラウザ専用）。画面と同じ SVG から、編集用の表示を除いて描く */
async function drawSvg(svg: SVGSVGElement, o: DrawOptions): Promise<{ blob: Blob; w: number; h: number }> {
  const box = exportBox(svg);
  // 余白を含めた全体が、画素数の上限に収まるようにする
  const padBox = box.w * o.padRatio;
  const total = rasterSize(box.w + padBox * 2, box.h + padBox * 2, o.pixelWidth);
  const scale = total.w / (box.w + padBox * 2);
  const pad = Math.round(padBox * scale);
  const w = total.w - pad * 2;
  const h = total.h - pad * 2;
  const clone = svg.cloneNode(true) as SVGSVGElement;
  // 選択枠・補助グリッドなど編集用の表示は出力しない
  clone.querySelectorAll('[data-noexport]').forEach((n) => n.remove());
  // 画面にだけ出す会場図（出力に入れない設定）のために、透かしていた塗りを、元に戻す
  clone.querySelectorAll('[data-solid]').forEach((n) => n.removeAttribute('fill-opacity'));
  // 出力に入れる会場図（背景の画像）は、図（SVG）とは別に、先にキャンバスへ描く。
  // 画像を埋め込んだ SVG を、そのまま画像にすると、ブラウザによっては、埋め込んだ画像が描かれる前に、図だけが出てしまう（iPhone の Safari）。
  // そのため、SVG からは、会場図と、図の地の色を外し、キャンバスに「地の色 → 会場図 → 図」の順に重ねる
  const bgEl = clone.querySelector('image[data-bg]');
  const place = bgEl ? parseBgPlacement(bgEl.getAttribute('data-bg')) : null;
  const bgSrc = bgEl?.getAttribute('href') ?? '';
  const bitmap = bgEl && place && bgSrc.startsWith('data:image/') ? await loadImage(bgSrc, '会場図（背景の画像）を読み込めませんでした。「会場図」の欄で、画像を置き換えるか、「PDF・画像の出力に入れる」を外してから、もう一度お試しください。') : null;
  if (bitmap) {
    bgEl!.remove();
    clone.querySelectorAll('[data-paper]').forEach((n) => n.remove());
  }
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('viewBox', `${box.x} ${box.y} ${box.w} ${box.h}`);
  clone.setAttribute('width', String(w));
  clone.setAttribute('height', String(h));
  // レイアウトに置いた画像（フリーパーツ）も、会場図と同じ理由で、図（SVG）とは別に、キャンバスへ描く。
  // 重なりの順を保つために、最初の画像より上にあるものを、図から外して、層に分ける（図には、いちばん下の層だけが残る）。
  // 図を描いたあとで、外した層を、下から順に「画像 → 図の一部 → 画像 …」と重ねる（画像が無ければ、図そのもの 1 つ。これまでと同じ出力）
  const upper = liftImages(clone);
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' }));
  try {
    const img = await loadImage(url, '配置図の画像化に失敗しました');
    const canvas = document.createElement('canvas');
    canvas.width = total.w;
    canvas.height = total.h;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = o.background;
    ctx.fillRect(0, 0, total.w, total.h);
    if (bitmap && place) {
      // 図の地の色（SVG から外した分）
      ctx.fillStyle = FIGURE_BG;
      ctx.fillRect(pad, pad, w, h);
      // 会場図: 図面の座標のまま描けるように、キャンバスを、図の枠に合わせる。図面の中だけに描き（clip）、濃さ・傾きを反映する
      ctx.save();
      ctx.translate(pad, pad);
      ctx.scale(w / box.w, h / box.h);
      ctx.translate(-box.x, -box.y);
      ctx.beginPath();
      ctx.rect(place.clip[0], place.clip[1], place.clip[2], place.clip[3]);
      ctx.clip();
      ctx.globalAlpha = Math.min(1, Math.max(0, place.opacity));
      ctx.translate(place.x + place.w / 2, place.y + place.h / 2);
      ctx.rotate((place.angle * Math.PI) / 180);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, -place.w / 2, -place.h / 2, place.w, place.h);
      ctx.restore();
    }
    ctx.drawImage(img, pad, pad, w, h);
    await drawUpper(ctx, upper, { pad, w, h, box });
    const blob = await new Promise<Blob>((res, rej) =>
      canvas.toBlob((b) => (b ? res(b) : rej(new Error('画像への変換に失敗しました'))), o.type, o.type === 'image/jpeg' ? 0.93 : undefined));
    // 描き終えたキャンバスの画素を、すぐに手放す（iPhone の Safari は、キャンバスの合計の大きさに上限がある。
    // 見積書のように、何ページも続けて描くときに、前のページの分が残っていると、上限に届く）
    canvas.width = 0;
    canvas.height = 0;
    return { blob, w: total.w, h: total.h };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** SVG 要素を JPEG に描画する（ブラウザ専用） */
export async function svgToJpeg(svg: SVGSVGElement, pixelWidth = 3000): Promise<{ bytes: Uint8Array; w: number; h: number }> {
  const { blob, w, h } = await drawSvg(svg, { type: 'image/jpeg', pixelWidth, padRatio: 0, background: '#ffffff' });
  return { bytes: new Uint8Array(await blob.arrayBuffer()), w, h };
}

/** SVG 要素を PNG にする（ブラウザ専用）。図のまわりに、図の幅の 2% の余白を足す（資料に貼ったときに、端が詰まって見えないように） */
export async function svgToPng(svg: SVGSVGElement, pixelWidth = 3000): Promise<{ blob: Blob; w: number; h: number }> {
  return drawSvg(svg, { type: 'image/png', pixelWidth, padRatio: 0.02, background: FIGURE_BG });
}

/**
 * PDF のページの大きさ（pt）。用紙の向き（A4 縦・横）を決めてあれば、その向き。決めていなければ、図が横長なら A4 横、縦長なら A4 縦
 */
export function pdfPage(w: number, h: number, paper?: PaperDir): [number, number] {
  const landscape = paper ? paper === 'landscape' : w >= h;
  return landscape ? [841.89, 595.28] : [595.28, 841.89];
}

/** PDF を作って保存する。作ったファイルを返す（共有に使う）。paper は、用紙の向き（決めていなければ、図の形に合わせる） */
export async function downloadSvgAsPdf(svg: SVGSVGElement, fileName: string, paper?: PaperDir): Promise<Blob> {
  const { bytes, w, h } = await svgToJpeg(svg);
  const [pw, ph] = pdfPage(w, h, paper);
  const pdf = buildImagePdf(bytes, w, h, pw, ph);
  const blob = new Blob([pdf as BlobPart], { type: 'application/pdf' });
  downloadBlob(blob, fileName);
  return blob;
}

/** A4 縦（pt） */
export const A4_PORTRAIT: [number, number] = [595.28, 841.89];

/**
 * 1 ページずつの SVG（A4 縦の比率で描いたもの）を、A4 縦の PDF にする（見積書）。保存はしない（呼ぶ側で、保存・共有する）。
 * 1 ページずつ順に画像にする（同時に作ると、iPhone では、キャンバスのメモリが足りなくなることがある）。
 * 幅 2100 画素 ＝ 書面の 0.1mm が 1 画素（約 254dpi）。罫線が、画素の境目に乗る
 */
export async function svgPagesToPdf(svgs: SVGSVGElement[], pixelWidth = 2100): Promise<Blob> {
  // 先に、すべてのページを写し取る（画像にしている間に、画面の内容が変わっても、ページごとに、内容が混ざらないように）
  const snaps = svgs.map((svg) => svg.cloneNode(true) as SVGSVGElement);
  const pages: PdfImagePage[] = [];
  for (const svg of snaps) {
    const { bytes, w, h } = await svgToJpeg(svg, pixelWidth);
    pages.push({ jpeg: bytes, w, h });
  }
  return new Blob([buildPagesPdf(pages, ...A4_PORTRAIT, 0) as BlobPart], { type: 'application/pdf' });
}

/** 画像（PNG）を作って保存する。作ったファイルを返す（共有に使う） */
export async function downloadSvgAsPng(svg: SVGSVGElement, fileName: string): Promise<Blob> {
  const { blob } = await svgToPng(svg);
  downloadBlob(blob, fileName);
  return blob;
}
