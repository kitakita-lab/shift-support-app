// 見積書の書面を描く（1 ページ ＝ 1 つの SVG）。Version 7。
// 画面の下見と、PDF の出力で、同じものを使う（export/pdf.ts の svgPagesToPdf が、この SVG を、そのまま画像にする）。
// 何を・どこに描くかは、domain/quoteDoc.ts が決める。ここは、渡された「塗り・線・文字」を、順に描くだけ。
import { DOC_FONT, DocPage, PAGE_H, PAGE_W } from '../domain/quoteDoc';

export default function QuotePageSvg({ page, label }: { page: DocPage; label: string }) {
  return (
    <svg
      className="quote-page" viewBox={`0 0 ${PAGE_W} ${PAGE_H}`} data-fullbox={`0 0 ${PAGE_W} ${PAGE_H}`}
      role="img" aria-label={label} fontFamily={DOC_FONT}
    >
      <rect x={0} y={0} width={PAGE_W} height={PAGE_H} fill="#ffffff" />
      {page.rects.map((r, i) => <rect key={`r${i}`} x={r.x} y={r.y} width={r.w} height={r.h} fill={r.fill} />)}
      {page.lines.map((l, i) => <line key={`l${i}`} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke={l.stroke} strokeWidth={l.w} strokeLinecap="square" />)}
      {page.texts.map((t, i) => (
        <text
          key={`t${i}`} x={t.x} y={t.y} fontSize={t.size} fontWeight={t.bold ? 700 : 400} textAnchor={t.anchor ?? 'start'} fill={t.fill ?? '#111111'}
          letterSpacing={t.spacing} textLength={t.fit} lengthAdjust={t.fit ? 'spacingAndGlyphs' : undefined}
        >{t.text}</text>
      ))}
    </svg>
  );
}
