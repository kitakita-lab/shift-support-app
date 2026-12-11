// Version 6.6 で足した、PDF・PNG の出力の部品（純関数部分）: 用紙の向き（A4 縦・横）・画像パーツの置き方の読み取り。
// 図を画像にする所（層に分けて、画像パーツを重ねる）は、実際のブラウザで確かめる（e2e/v4.mjs の U6）
import { describe, expect, it } from 'vitest';
import { buildImagePdf, parseImgPlacement, pdfPage } from './pdf';

const A4L: [number, number] = [841.89, 595.28];
const A4P: [number, number] = [595.28, 841.89];
const latin1 = (b: Uint8Array) => new TextDecoder('latin1').decode(b);

describe('PDF の用紙の向き（pdfPage）', () => {
  it('決めていなければ、図の形に合わせる（横長の図は A4 横・縦長の図は A4 縦。Version 6.5 までと同じ）', () => {
    expect(pdfPage(3000, 2000)).toEqual(A4L);
    expect(pdfPage(2000, 3000)).toEqual(A4P);
    expect(pdfPage(2000, 2000)).toEqual(A4L);
  });
  it('決めてあれば、図の形によらず、その向き', () => {
    expect(pdfPage(3000, 2000, 'portrait')).toEqual(A4P);
    expect(pdfPage(2000, 3000, 'landscape')).toEqual(A4L);
    expect(pdfPage(3000, 2000, 'landscape')).toEqual(A4L);
    expect(pdfPage(2000, 3000, 'portrait')).toEqual(A4P);
  });
  it('図は、どちらの向きの用紙でも、縦横比を保ったまま、余白の内側に、いちばん大きく入る', () => {
    for (const [w, h] of [[3000, 2000], [2000, 3000], [3000, 600]] as const) {
      for (const paper of ['portrait', 'landscape'] as const) {
        const [pw, ph] = pdfPage(w, h, paper);
        const text = latin1(buildImagePdf(Uint8Array.from({ length: 800 }, (_, i) => i % 251), w, h, pw, ph));
        const box = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(text)!.slice(1).map(Number);
        const cm = /q ([\d.]+) 0 0 ([\d.]+) ([\d.]+) ([\d.]+) cm \/Im0 Do Q/.exec(text)!.slice(1).map(Number);
        expect(box).toEqual([pw, ph]);
        const [dw, dh, dx, dy] = cm;
        expect(Math.abs(dw / dh - w / h)).toBeLessThan(0.01);
        expect(dx).toBeGreaterThanOrEqual(0);
        expect(dy).toBeGreaterThanOrEqual(0);
        expect(dx + dw).toBeLessThanOrEqual(pw + 0.01);
        expect(dy + dh).toBeLessThanOrEqual(ph + 0.01);
        // 余白は、左右か上下の、どちらかが、同じ大きさ（どちらかの辺が、余白いっぱい）
        const margin = Math.min(dx, dy);
        expect(Math.min(Math.abs(dx - margin), Math.abs(dy - margin))).toBeLessThan(0.01);
        expect(Math.max(dw / (pw - 2 * margin), dh / (ph - 2 * margin))).toBeGreaterThan(0.999);
      }
    }
  });
});

describe('画像パーツの置き方の読み取り（parseImgPlacement）', () => {
  it('図（SVG）に書いた置き方を、読む（位置・大きさ・傾き・反転）', () => {
    expect(parseImgPlacement('{"x":10,"y":20,"w":300,"h":200,"angle":15,"flipX":true}')).toEqual({ x: 10, y: 20, w: 300, h: 200, angle: 15, flipX: true, flipY: false });
    expect(parseImgPlacement('{"x":0,"y":0,"w":1,"h":1,"angle":0}')).toEqual({ x: 0, y: 0, w: 1, h: 1, angle: 0, flipX: false, flipY: false });
  });
  it('読めないもの・大きさの無いものは、null（その画像を、描かない）', () => {
    for (const raw of [null, '', 'x', '[]', '{}', '{"x":1,"y":1,"w":0,"h":10,"angle":0}', '{"x":1,"y":1,"w":10,"h":-1,"angle":0}', '{"x":"1","y":1,"w":10,"h":10,"angle":0}', '{"x":1,"y":1,"w":10,"h":10}']) {
      expect(parseImgPlacement(raw)).toBeNull();
    }
  });
});
