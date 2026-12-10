// PDF の組み立て（純関数部分）の確認。実際のブラウザでのダウンロードは e2e/verify.mjs で確認する。
import { describe, expect, it } from 'vitest';
import { A4_PORTRAIT, MAX_PIXELS, buildImagePdf, buildPagesPdf, parseBgPlacement, rasterSize } from './pdf';

const A4L: [number, number] = [841.89, 595.28];
const A4P: [number, number] = [595.28, 841.89];
const latin1 = (b: Uint8Array) => new TextDecoder('latin1').decode(b);
/** ダミーの JPEG（中身は任意のバイト列。PDF 側は解釈せずそのまま包む） */
const fakeJpeg = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) % 256);

function parse(pdf: Uint8Array) {
  const text = latin1(pdf);
  const xref = Number(/startxref\n(\d+)\n%%EOF/.exec(text)![1]);
  const offsets = [...text.slice(xref).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));
  const cm = /q ([\d.]+) 0 0 ([\d.]+) ([\d.]+) ([\d.]+) cm \/Im0 Do Q/.exec(text)!.slice(1).map(Number);
  const box = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(text)!.slice(1).map(Number);
  return { text, xref, offsets, draw: { w: cm[0], h: cm[1], x: cm[2], y: cm[3] }, page: { w: box[0], h: box[1] } };
}

describe('PDF（JPEG 1 枚を貼った 1 ページ）', () => {
  it('ヘッダー・相互参照表・トレーラーが正しく、どのオブジェクトの位置も表と一致する', () => {
    const pdf = buildImagePdf(fakeJpeg(5000), 3000, 2858, ...A4L);
    const { text, xref, offsets } = parse(pdf);
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text.endsWith('%%EOF\n')).toBe(true);
    expect(text.slice(xref, xref + 9)).toBe('xref\n0 6\n');
    expect(offsets).toHaveLength(5);
    offsets.forEach((o, i) => expect(text.slice(o, o + 7)).toBe(`${i + 1} 0 obj`));
    expect(text).toContain('trailer\n<< /Size 6 /Root 1 0 R >>');
  });
  it('1 ページだけで、ページサイズは指定どおり（A4 横）', () => {
    const { text, page } = parse(buildImagePdf(fakeJpeg(100), 3000, 2858, ...A4L));
    expect(text).toContain('/Type /Pages /Kids [3 0 R] /Count 1');
    expect((text.match(/\/Type \/Page /g) ?? []).length).toBe(1);
    expect(page).toEqual({ w: 841.89, h: 595.28 });
  });
  it('画像は JPEG のまま（1 バイトも変えずに）入り、長さ・ピクセル寸法の宣言が一致する', () => {
    const jpeg = fakeJpeg(12345);
    const pdf = buildImagePdf(jpeg, 3000, 2858, ...A4L);
    const { text, offsets } = parse(pdf);
    const head = text.slice(offsets[3], offsets[3] + 200);
    expect(head).toContain('/Subtype /Image /Width 3000 /Height 2858 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length 12345');
    const start = offsets[3] + head.indexOf('stream\n') + 'stream\n'.length;
    expect(pdf.slice(start, start + jpeg.length)).toEqual(jpeg);
    expect(latin1(pdf.slice(start + jpeg.length, start + jpeg.length + 17))).toBe('\nendstream\nendobj');
  });
  it('描画命令の長さの宣言が実際の長さと一致する', () => {
    const { text, offsets } = parse(buildImagePdf(fakeJpeg(10), 3000, 2858, ...A4L));
    const obj5 = text.slice(offsets[4], text.indexOf('endobj', offsets[4]));
    const len = Number(/\/Length (\d+)/.exec(obj5)![1]);
    const body = obj5.slice(obj5.indexOf('stream\n') + 7, obj5.indexOf('\nendstream'));
    expect(body.length).toBe(len);
  });
  it.each([
    ['横長の図 → A4 横', 3000, 2858, A4L],
    ['とても横長の図', 3000, 900, A4L],
    ['縦長の図 → A4 縦', 3000, 5200, A4P],
    ['正方形の図', 3000, 3000, A4L],
  ] as const)('%s：縦横比を保ち、余白（18pt）の内側で中央に収まる', (_name, w, h, [pw, ph]) => {
    const { draw } = parse(buildImagePdf(fakeJpeg(10), w, h, pw, ph));
    expect(draw.w / draw.h).toBeCloseTo(w / h, 2);                 // 縦横比
    expect(draw.x).toBeGreaterThanOrEqual(18 - 0.01);              // 余白
    expect(draw.y).toBeGreaterThanOrEqual(18 - 0.01);
    expect(draw.x + draw.w).toBeLessThanOrEqual(pw - 18 + 0.01);
    expect(draw.y + draw.h).toBeLessThanOrEqual(ph - 18 + 0.01);
    expect(draw.x * 2 + draw.w).toBeCloseTo(pw, 1);                // 左右中央
    expect(draw.y * 2 + draw.h).toBeCloseTo(ph, 1);                // 上下中央
    // どちらかの辺は余白いっぱいまで使う（小さく出力されない）
    expect(Math.max(draw.w / (pw - 36), draw.h / (ph - 36))).toBeCloseTo(1, 2);
  });
  it('余白 0 を指定すればページいっぱいに貼る', () => {
    const { draw } = parse(buildImagePdf(fakeJpeg(10), 841.89, 595.28, ...A4L, 0));
    expect([draw.x, draw.y, draw.w, draw.h]).toEqual([0, 0, 841.89, 595.28]);
  });
});

describe('PDF（複数ページ。見積書）', () => {
  const jpegs = [fakeJpeg(700), fakeJpeg(1300), fakeJpeg(90)];
  const pdf = buildPagesPdf(jpegs.map((jpeg, i) => ({ jpeg, w: 2100, h: 2970 + i })), ...A4_PORTRAIT, 0);
  const text = latin1(pdf);
  const xref = Number(/startxref\n(\d+)\n%%EOF/.exec(text)![1]);
  const offsets = [...text.slice(xref).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));

  it('ページの数・順番は、渡したとおり。相互参照表の位置が、すべてのオブジェクトと一致する', () => {
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text.endsWith('%%EOF\n')).toBe(true);
    // 目次 1 ＋ ページの一覧 1 ＋ ページごとに 3 つ（ページ・画像・描画命令）
    expect(text.slice(xref, xref + 10)).toBe('xref\n0 12\n');
    expect(offsets).toHaveLength(11);
    offsets.forEach((o, i) => expect(text.slice(o, o + `${i + 1} 0 obj\n`.length)).toBe(`${i + 1} 0 obj\n`));
    expect(text).toContain('/Type /Pages /Kids [3 0 R 6 0 R 9 0 R] /Count 3');
    expect(text).toContain('trailer\n<< /Size 12 /Root 1 0 R >>');
    expect((text.match(/\/Type \/Page /g) ?? []).length).toBe(3);
  });
  it('どのページも、自分の画像と描画命令を指し、画像は 1 バイトも変えずに入る。A4 縦・余白なし', () => {
    jpegs.forEach((jpeg, i) => {
      const n = 3 + i * 3;
      const page = text.slice(offsets[n - 1], offsets[n]);
      expect(page).toContain('/MediaBox [0 0 595.28 841.89]');
      expect(page).toContain(`/XObject << /Im0 ${n + 1} 0 R >>`);
      expect(page).toContain(`/Contents ${n + 2} 0 R`);
      const head = text.slice(offsets[n], offsets[n] + 200);
      expect(head).toContain(`/Width 2100 /Height ${2970 + i} `);
      expect(head).toContain(`/Length ${jpeg.length} >>`);
      const start = offsets[n] + head.indexOf('stream\n') + 'stream\n'.length;
      expect(pdf.slice(start, start + jpeg.length)).toEqual(jpeg);
      // 描画命令: 紙いっぱい（A4 の比率の画像なので、余白は 0.01pt 未満）
      const draw = text.slice(offsets[n + 1], text.indexOf('endobj', offsets[n + 1]));
      const cm = /q ([\d.]+) 0 0 ([\d.]+) ([\d.]+) ([\d.]+) cm \/Im0 Do Q/.exec(draw)!.slice(1).map(Number);
      expect(cm[0]).toBeCloseTo(595.28, 0);
      expect(cm[1]).toBeCloseTo(841.89, 0);
      expect(cm[2]).toBeLessThan(0.5);
      expect(cm[3]).toBeLessThan(0.5);
      expect(Number(/\/Length (\d+)/.exec(draw)![1])).toBe(draw.slice(draw.indexOf('stream\n') + 7, draw.indexOf('\nendstream')).length);
    });
  });
  it('配置図の PDF（1 ページ）は、見積書の対応（複数ページの関数にまとめた）の前と、1 バイトも変わらない', () => {
    // 見積書の対応の前の版（Version 6.5）が出していた PDF を、そのまま写したもの（画像の中身は「ABCD」の 4 バイト）。
    // buildImagePdf は、いまは buildPagesPdf を呼ぶ形なので、2 つを比べるだけでは、変わっていないことの確認にならない
    const golden = new TextEncoder().encode([
      '%PDF-1.4', '%\u00e2\u00e3\u00cf\u00d3',
      '1 0 obj', '<< /Type /Catalog /Pages 2 0 R >>', 'endobj',
      '2 0 obj', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', 'endobj',
      '3 0 obj', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 841.89 595.28] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>', 'endobj',
      '4 0 obj', '<< /Type /XObject /Subtype /Image /Width 3000 /Height 2858 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length 4 >>', 'stream', 'ABCD', 'endstream', 'endobj',
      '5 0 obj', '<< /Length 45 >>', 'stream', 'q 587.07 0 0 559.28 127.41 18.00 cm /Im0 Do Q', 'endstream', 'endobj',
      'xref', '0 6', '0000000000 65535 f ', '0000000019 00000 n ', '0000000068 00000 n ', '0000000125 00000 n ', '0000000261 00000 n ', '0000000432 00000 n ',
      'trailer', '<< /Size 6 /Root 1 0 R >>', 'startxref', '527', '%%EOF', '',
    ].join('\n'));
    const jpeg = Uint8Array.from([0x41, 0x42, 0x43, 0x44]);
    expect(buildImagePdf(jpeg, 3000, 2858, ...A4L)).toEqual(golden);
    expect(buildPagesPdf([{ jpeg, w: 3000, h: 2858 }], ...A4L)).toEqual(golden);
  });
  it('ページが無ければ、エラーにする（空の PDF を作らない）', () => {
    expect(() => buildPagesPdf([], ...A4_PORTRAIT, 0)).toThrow();
  });
});

describe('画像にするときの画素数（PDF・PNG 共通）', () => {
  it('ふつうの図（横長〜正方形に近い図）は、幅 3000 画素のまま（従来と同じ）', () => {
    expect(rasterSize(1440, 1424)).toEqual({ w: 3000, h: 2967 });       // サンプルの図
    expect(rasterSize(1440, 1260)).toEqual({ w: 3000, h: 2625 });
    expect(rasterSize(1200, 400)).toEqual({ w: 3000, h: 1000 });
    expect(rasterSize(1000, 1300)).toEqual({ w: 3000, h: 3900 });       // 1,170 万画素＝上限の内側
  });
  it('縦に長い図は、縦横比を保ったまま、総画素数を上限（1,200 万）に収める（iPhone で真っ白な画像にならないように）', () => {
    for (const [bw, bh] of [[1000, 1400], [1000, 2000], [600, 3000], [1440, 6000]]) {
      const { w, h } = rasterSize(bw, bh);
      expect(w * h).toBeLessThanOrEqual(MAX_PIXELS);
      expect(w * h).toBeGreaterThan(MAX_PIXELS * 0.98);                  // 小さくしすぎない
      expect(Math.abs(w / h - bw / bh)).toBeLessThan(0.002);             // 縦横比は同じ
      expect(w).toBeLessThan(3000);
    }
  });
  it('上限は 1,200 万画素（iPhone の Safari の上限 約 1,677 万画素より小さい）', () => {
    expect(MAX_PIXELS).toBe(12_000_000);
    expect(MAX_PIXELS).toBeLessThan(4096 * 4096);
  });
  it('幅・上限を指定できる。0 画素にはならない', () => {
    expect(rasterSize(100, 50, 1000)).toEqual({ w: 1000, h: 500 });
    expect(rasterSize(100, 100, 1000, 10000)).toEqual({ w: 100, h: 100 });
    expect(rasterSize(1000, 1, 10)).toEqual({ w: 10, h: 1 });
  });
});

describe('出力に入れる会場図（背景の画像）の置き方を読む（図の data-bg）', () => {
  const good = { x: 0, y: 95, w: 1440, h: 960, angle: 90, opacity: 0.6, clip: [0, 0, 1440, 1150] };
  it('図が書いた形（位置・大きさ・傾き・濃さ・切り抜く範囲）は、そのまま読める', () => {
    expect(parseBgPlacement(JSON.stringify(good))).toEqual(good);
    expect(parseBgPlacement(JSON.stringify({ ...good, x: -300.5, extra: 'x' }))).toEqual({ ...good, x: -300.5 });
  });
  it('読めないもの（無い・JSON でない・数が欠けている・大きさが 0 以下・切り抜く範囲の形が違う）は、会場図なしとして扱う（落ちない）', () => {
    for (const raw of [null, '', 'x', 'null', '3', '[]', '{}', '"data:image/png;base64,AAAA"']) expect(parseBgPlacement(raw)).toBeNull();
    for (const patch of [{ x: '0' }, { y: null }, { w: 0 }, { h: -1 }, { angle: undefined }, { opacity: 'x' }, { clip: [0, 0, 1440] }, { clip: [0, 0, 1440, '1150'] }, { clip: 'x' }, { clip: undefined }]) {
      expect(parseBgPlacement(JSON.stringify({ ...good, ...patch }))).toBeNull();
    }
  });
});
