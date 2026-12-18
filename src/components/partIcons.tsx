// パーツに描く絵（Version 7.4）。アプリに入っている、軽い絵（線と面だけの、簡単な図案）。画像は、使わない（データにも、通信にも、足さない）。
// どの絵も、24×24 の枠に描く。図の上では、パーツの枠に収まる大きさに、拡大・縮小して置く（LayoutSvg の Item）。
// 絵の一覧（選ぶ欄に出す名前）は、domain/special.ts の PART_ICONS。
import { PartIcon } from '../types';

const INK = '#4a5560';

/** 絵の中身（24×24 の枠の中の座標）。知らない絵は、何も描かない */
export function PartIconArt({ icon }: { icon: PartIcon }): JSX.Element | null {
  const line = { stroke: INK, strokeWidth: 1.1, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };
  switch (icon) {
    case 'snowman': return (
      <>
        <circle cx={12} cy={16.6} r={6} fill="#ffffff" {...line} />
        <circle cx={12} cy={7.6} r={4.2} fill="#ffffff" {...line} />
        <rect x={9} y={1.2} width={6} height={3} rx={0.6} fill={INK} />
        <path d="M7.6 4.2H16.4" {...line} strokeWidth={1.4} />
        <circle cx={10.5} cy={7} r={0.65} fill="#333" /><circle cx={13.5} cy={7} r={0.65} fill="#333" />
        <path d="M12 8.2L15.2 9L12 9.6Z" fill="#e8862e" />
        <circle cx={12} cy={14.4} r={0.7} fill="#333" /><circle cx={12} cy={17.2} r={0.7} fill="#333" />
      </>
    );
    case 'tree': return (
      <>
        <rect x={10.6} y={19.6} width={2.8} height={3.2} fill="#8a5a2b" />
        <path d="M12 3L16.6 9.4H14.6L18.6 15H16L20.4 20.4H3.6L8 15H5.4L9.4 9.4H7.4Z" fill="#4aa564" stroke="#2c6e40" strokeWidth={1} strokeLinejoin="round" />
        <path d="M12 0.8L12.8 2.6L14.7 2.8L13.3 4.1L13.7 6L12 5L10.3 6L10.7 4.1L9.3 2.8L11.2 2.6Z" fill="#f2c230" />
        <circle cx={10} cy={12.6} r={0.9} fill="#e0457b" /><circle cx={14.4} cy={17} r={0.9} fill="#f2c230" /><circle cx={8.6} cy={17.6} r={0.9} fill="#5b8def" />
      </>
    );
    case 'arch': {
      // 半円に並べた風船（左右の足もとから、上へ）
      const cols = ['#e0457b', '#f2c230', '#5b8def', '#ffffff', '#e0457b', '#f2c230', '#5b8def', '#ffffff', '#e0457b'];
      return (
        <>
          {cols.map((c, i) => {
            const t = Math.PI - (i * Math.PI) / (cols.length - 1);
            const cx = 12 + 8.6 * Math.cos(t), cy = 20.4 - 15.6 * Math.sin(t);
            return <circle key={i} cx={Math.round(cx * 100) / 100} cy={Math.round(cy * 100) / 100} r={2.7} fill={c} stroke={INK} strokeWidth={0.7} />;
          })}
        </>
      );
    }
    case 'heart': return <path d="M12 20.6C4.4 14.6 2.6 10.4 4.9 6.9C7.2 3.6 11 4.8 12 8C13 4.8 16.8 3.6 19.1 6.9C21.4 10.4 19.6 14.6 12 20.6Z" fill="none" stroke="#e0457b" strokeWidth={2.6} strokeLinejoin="round" />;
    case 'balloon': return (
      <>
        <path d="M12 16.6C11.2 18.6 13 19.6 12 22.6" fill="none" {...line} strokeWidth={0.9} />
        <ellipse cx={12} cy={8.8} rx={6} ry={7.2} fill="#f06a8f" stroke="#b83a62" strokeWidth={1} />
        <path d="M11 16L13 16L12 17.4Z" fill="#b83a62" />
        <path d="M8.6 6.2C9.2 4.6 10.4 3.8 11.6 3.6" fill="none" stroke="#ffffff" strokeWidth={1.1} strokeLinecap="round" />
      </>
    );
    case 'star': return <path d="M12 1.8L15 8.6L22.4 9.3L16.8 14.2L18.5 21.4L12 17.6L5.5 21.4L7.2 14.2L1.6 9.3L9 8.6Z" fill="#f2c230" stroke="#b98a12" strokeWidth={1} strokeLinejoin="round" />;
    case 'flower': return (
      <>
        {[0, 72, 144, 216, 288].map((a) => <ellipse key={a} cx={12} cy={6.2} rx={3.4} ry={4.6} fill="#f6a6c0" stroke="#c9547e" strokeWidth={0.8} transform={`rotate(${a} 12 12)`} />)}
        <circle cx={12} cy={12} r={3} fill="#f2c230" stroke="#b98a12" strokeWidth={0.8} />
      </>
    );
    case 'gift': return (
      <>
        <rect x={4} y={10} width={16} height={11.4} rx={0.8} fill="#f06a8f" stroke="#b83a62" strokeWidth={1} />
        <rect x={3} y={6.6} width={18} height={4} rx={0.8} fill="#f6a6c0" stroke="#b83a62" strokeWidth={1} />
        <rect x={10.6} y={6.6} width={2.8} height={14.8} fill="#f2c230" />
        <path d="M12 6.4C9 2.2 5.6 4 8 6.4ZM12 6.4C15 2.2 18.4 4 16 6.4Z" fill="#f2c230" stroke="#b98a12" strokeWidth={0.8} strokeLinejoin="round" />
      </>
    );
    case 'sign': return (
      <>
        <path d="M7.6 2.6H16.4L19.4 21.6H17L16.4 18H7.6L7 21.6H4.6Z" fill="#ffffff" {...line} />
        <path d="M9.2 6.6H14.8M8.8 10H15.2M8.4 13.4H15.6" fill="none" stroke="#9aa3ab" strokeWidth={1.2} strokeLinecap="round" />
      </>
    );
    case 'curtain': return (
      <>
        <path d="M4 5C4 12 3.6 17 3 21.4H9.4C8.4 16 9.6 10 11.4 5Z" fill="#c9a6d9" stroke="#8a66a8" strokeWidth={0.9} strokeLinejoin="round" />
        <path d="M20 5C20 12 20.4 17 21 21.4H14.6C15.6 16 14.4 10 12.6 5Z" fill="#c9a6d9" stroke="#8a66a8" strokeWidth={0.9} strokeLinejoin="round" />
        <path d="M2 4.2H22" {...line} strokeWidth={1.8} />
        <path d="M6.4 6.4V20M17.6 6.4V20" fill="none" stroke="#8a66a8" strokeWidth={0.7} />
      </>
    );
    case 'box': return (
      <>
        <rect x={4} y={9} width={16} height={11.6} rx={1} fill="#dcbf94" stroke="#8a6a3b" strokeWidth={1} />
        <rect x={2.8} y={5.6} width={18.4} height={4.2} rx={1} fill="#ead4ae" stroke="#8a6a3b" strokeWidth={1} />
        <rect x={9.8} y={12.6} width={4.4} height={2.2} rx={0.6} fill="#8a6a3b" />
      </>
    );
    case 'light': return (
      <>
        <path d="M3.4 19.6L10 12.6M7.4 22.4L12.2 14.4M12.4 22.6L14.2 15.4" fill="none" stroke="#f2c230" strokeWidth={1.6} strokeLinecap="round" />
        <path d="M11 6.2L18.4 3L21.2 9.6L13.8 12.8Z" fill="#59636e" stroke="#333b44" strokeWidth={1} strokeLinejoin="round" />
        <path d="M9.4 8.4L12.6 15L15.2 13.8L12 7.2Z" fill="#fff3b8" stroke="#b98a12" strokeWidth={0.8} strokeLinejoin="round" />
      </>
    );
    default: return null;
  }
}
