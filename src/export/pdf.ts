// 配置図の PDF 出力。
// 画面と同じ SVG をブラウザで高解像度の JPEG に描画し、それを 1 ページの PDF に包む。
// 日本語フォントを PDF に埋め込む必要がなく、追加ライブラリなしでダウンロードできる。
// （文字は画像になるため PDF 上でテキスト選択はできない。docs/作業ログ.md 判断 D-06 参照）

import { downloadBlob } from './download';

const enc = new TextEncoder();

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
  const scale = Math.min((pageW - margin * 2) / imgW, (pageH - margin * 2) / imgH);
  const w = imgW * scale;
  const h = imgH * scale;
  const x = (pageW - w) / 2;
  const y = (pageH - h) / 2;
  const f = (n: number) => n.toFixed(2);
  const content = `q ${f(w)} 0 0 ${f(h)} ${f(x)} ${f(y)} cm /Im0 Do Q`;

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

  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(pageW)} ${f(pageH)}] ` +
         '/Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>');
  obj(4, `<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} /ColorSpace /DeviceRGB ` +
         `/BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`, jpeg);
  obj(5, `<< /Length ${content.length} >>`, enc.encode(content));

  const xref = pos;
  let table = 'xref\n0 6\n0000000000 65535 f \n';
  for (let i = 1; i <= 5; i++) table += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  push(table);
  push(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(pos);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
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

interface DrawOptions {
  type: 'image/jpeg' | 'image/png';
  pixelWidth: number;
  /** 図のまわりに足す余白（図の幅に対する割合）。PDF はページの余白があるので 0、画像は少し足す */
  padRatio: number;
  /** 余白と、透明な部分の色 */
  background: string;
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
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('viewBox', `${box.x} ${box.y} ${box.w} ${box.h}`);
  clone.setAttribute('width', String(w));
  clone.setAttribute('height', String(h));
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise<void>((res, rej) => {
      img.onload = () => res();
      img.onerror = () => rej(new Error('配置図の画像化に失敗しました'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = total.w;
    canvas.height = total.h;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = o.background;
    ctx.fillRect(0, 0, total.w, total.h);
    ctx.drawImage(img, pad, pad, w, h);
    const blob = await new Promise<Blob>((res, rej) =>
      canvas.toBlob((b) => (b ? res(b) : rej(new Error('画像への変換に失敗しました'))), o.type, o.type === 'image/jpeg' ? 0.93 : undefined));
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

/** 図の地の色（LayoutSvg の背景と同じ）。画像の余白を、図と同じ色にする */
const FIGURE_BG = '#faf9f6';

/** SVG 要素を PNG にする（ブラウザ専用）。図のまわりに、図の幅の 2% の余白を足す（資料に貼ったときに、端が詰まって見えないように） */
export async function svgToPng(svg: SVGSVGElement, pixelWidth = 3000): Promise<{ blob: Blob; w: number; h: number }> {
  return drawSvg(svg, { type: 'image/png', pixelWidth, padRatio: 0.02, background: FIGURE_BG });
}

/** PDF を作って保存する。作ったファイルを返す（共有に使う） */
export async function downloadSvgAsPdf(svg: SVGSVGElement, fileName: string): Promise<Blob> {
  const { bytes, w, h } = await svgToJpeg(svg);
  // 図が横長なら A4 横、縦長なら A4 縦
  const [pw, ph] = w >= h ? [841.89, 595.28] : [595.28, 841.89];
  const pdf = buildImagePdf(bytes, w, h, pw, ph);
  const blob = new Blob([pdf as BlobPart], { type: 'application/pdf' });
  downloadBlob(blob, fileName);
  return blob;
}

/** 画像（PNG）を作って保存する。作ったファイルを返す（共有に使う） */
export async function downloadSvgAsPng(svg: SVGSVGElement, fileName: string): Promise<Blob> {
  const { blob } = await svgToPng(svg);
  downloadBlob(blob, fileName);
  return blob;
}
