// 配置図の描画。エディタ画面と PDF 出力で同じ SVG を使う（見たままが出力される）。
// 座標の単位は cm。タイトル帯（上）と未確認事項欄（下）は図面領域の外に足す。
//
// 図は「図のモデル」（domain/figure.ts）だけを見て描く。レイアウトやマスタを直接は見ない。
// モデルに無いものは図に出ないので、モデルから取った指紋が同じなら、図も同じになる（版の判定の前提）。
// モデルの外から受け取るのは、版番号・作成日・編集用の表示（選択枠・補助グリッド）だけ。
//
// 提出用の体裁（Version 6）: モデルに finish があるときだけ、凡例・制作表記・寸法の確認状況を足し、文字を図面の大きさに合わせる。
// finish の無いモデル（それまでに作った案件）は、従来とまったく同じ図を描く（描画結果の文字列まで同じ。LayoutSvg.test.ts で固定）。
//
// 傾き（Version 6.5）: 傾けたパーツ・周辺環境は、枠の中心を軸に、まとめて回して描く（文字も一緒に回る。逆さまにはならない向き）。
// 傾きの無いものは、これまでとまったく同じに描く（回転の指定そのものを、付けない）。
// 会場図（背景の画像。Version 6.5）: 図面の地の上・ほかのすべての下に敷く。図面の外（タイトル・凡例の下）には、はみ出さない。
// 会場図を敷いている間は、会場区画・通路の塗りを、透かす（下の会場図が、見えるように）。
//
// Version 6.6:
//   - 文字の向きは、パーツの傾き・90° の回転とは別（図の上での向き。決めていなければ、横書き）。大きさも、1 つずつ決められる
//   - フリーパーツ（図形・線・矢印・テキスト・画像）。備品の下に置いたものは、備品のすぐ下・それ以外は、いちばん上に描く
//   - 体裁のある図は、出さないと決めたもの（タイトル・会期・作成日 など）のぶんの余白を、取らない。寸法の注意書きは、図の下の 1 行だけ
import { forwardRef, PointerEvent } from 'react';
import { FigureBg, FigureEnv, FigureFinish, FigureItem, FigureModel, LEGEND_LABEL, LegendKey, figureTitle } from '../domain/figure';
import { drawAngle, envDrawAngle, isAreaEl, isFreeKind, isLineKind, isOverEl } from '../domain/layout';
import { Dir, PartType, Tone } from '../types';
import { PartIconArt } from './partIcons';

/** タイトル帯の高さ。会期の行があるときは、その分だけ広げる */
export const headHeight = (hasPeriod: boolean) => (hasPeriod ? 128 : 100);
const FONT = "'Hiragino Sans','Noto Sans JP','Yu Gothic','Meiryo','IPAPGothic',sans-serif";

export const TONES: Record<Tone, { fill: string; stroke: string; text: string }> = {
  gray:   { fill: '#e9ecf2', stroke: '#a9b4c4', text: '#22403a' },
  purple: { fill: '#ebe3f3', stroke: '#a48fc4', text: '#5d4a7a' },
  green:  { fill: '#dfeccf', stroke: '#8fb277', text: '#2f4a25' },
  orange: { fill: '#f6dcc8', stroke: '#c9966b', text: '#5a4630' },
  blue:   { fill: '#dbe9f8', stroke: '#6b8fb3', text: '#2c4a68' },
  pink:   { fill: '#fde2ea', stroke: '#cf7a96', text: '#8a3552' },
  yellow: { fill: '#fdf1c7', stroke: '#c9a227', text: '#6b5200' },
  // フリーパーツ用（Version 6.6）
  white:  { fill: '#ffffff', stroke: '#9a9485', text: '#333333' },
  black:  { fill: '#3a4248', stroke: '#1d2226', text: '#ffffff' },
  red:    { fill: '#f8d7d4', stroke: '#c2453c', text: '#8a1f17' },
};
/** 動線の色（細い線でも見えるよう、区画の色より濃くする）。フリーパーツの線・矢印・テキスト・枠線の色にも使う */
const FLOW: Record<Tone, string> = {
  gray: '#555f6b', purple: '#6b4fa0', green: '#1f8a5f', orange: '#e07b00', blue: '#2f6fb5', pink: '#c2416b', yellow: '#b8860b',
  white: '#ffffff', black: '#22292e', red: '#c62828',
};
const INK = '#22403a';
const GREEN = '#1f8a5f';
const BROWN = '#9a7b4f';
const PILLAR = { fill: '#5d6f6a', stroke: '#3f4d49' };
const POWER = { fill: '#ffd54f', stroke: '#8a6d00', bolt: '#5a4600' };
const NOGO = '#b3261e';
const WARN = { fill: '#fff4dc', stroke: '#d99a2b', text: '#8a4b00' };
const HATCH = 'kkl-hatch';
/** 大きさを変えるつまみが、会場図のものであることを示す ID（周辺環境の ID とは、重ならない） */
export const BG_HANDLE = '@bg';
/** 会場図を敷いている間の、会場区画・通路の塗りの濃さ */
const SEE_THROUGH = 0.5;
/** 中心を軸にした回転の指定（傾きが無ければ、付けない＝これまでと同じ図になる） */
const turn = (angle: number, cx: number, cy: number): string | undefined => (angle ? `rotate(${angle} ${cx} ${cy})` : undefined);

/** 文字幅の目安（全角 1・半角 0.58）。枠に収まる文字サイズを決めるのに使う */
const units = (t: string) => [...t].reduce((s, ch) => s + (ch.charCodeAt(0) < 0x2000 ? 0.58 : 1), 0);

// ── 文字の向き（Version 6.6） ─────────────────────────────────────
/** 角度を、−180 より大きく 180 以下にそろえる */
const rel = (a: number) => { const r = ((a % 360) + 360) % 360; return r > 180 ? r - 360 : r; };
/** 出力する数値（小数 2 桁まで） */
const n2 = (v: number) => Math.round(v * 100) / 100;
/**
 * 枠（w × h）の中に、枠に対して phi 度だけ回して置く文字が、使える長さ（行の向き）と、厚み（行を重ねる向き）。
 * 枠の中心を通る、その向きの長さ（回していなければ、枠の幅・奥行そのまま）
 */
function textRoom(w: number, h: number, phi: number): { along: number; across: number } {
  if (phi === 0) return { along: w, across: h };
  const t = (phi * Math.PI) / 180, c = Math.abs(Math.cos(t)), s = Math.abs(Math.sin(t));
  const over = (len: number, by: number) => (by > 1e-9 ? len / by : Infinity);
  return { along: Math.min(over(w, c), over(h, s)), across: Math.min(over(w, s), over(h, c)) };
}
/** パーツの文字の、枠に対する向き（図の上での文字の向き − 枠を描く回転角）。文字の向きを決めていなければ、図の上で横書き */
const itemTextTurn = (it: FigureItem) => rel((it.textAngle ?? 0) - drawAngle(it.angle));
/**
 * パーツの文字の大きさ（決めていないときに、自動で決まる大きさ。図の倍率 k を掛けたもの）。
 * 編集画面が「自動」の大きさを示すのにも使う
 */
export function itemAutoText(it: FigureItem, k: number): number {
  // 枠の外に描く表示名（POP は枠の上・絵のあるパーツは枠の下）は、決まった大きさ
  if (it.category === 'pop' || it.icon) return 13 * k;
  const lines = it.label ? it.label.split('\n') : [];
  // 円・楕円（Version 7.4）は、角のぶん、使える所が狭い（フリーパーツの楕円と同じ）
  const part = it.shape === 'ellipse' ? 0.7 : 1;
  const { along, across } = textRoom(it.w * part, it.h * part, itemTextTurn(it));
  // 枠に収まる文字サイズ（最長行の文字数から概算）
  const longest = Math.max(1, ...lines.map((l) => l.length));
  const fit = Math.min(along / (longest * 0.95), (across * 0.8) / Math.max(1, lines.length) / 1.3);
  return Math.max(9, Math.min((it.category === 'table' ? 15 : 17) * k, fit));
}
/** フリーパーツの文字の、枠に対する向き。テキストは、枠と同じ向き（傾けると、文字も傾く） */
const freeTextTurn = (e: FigureEnv) => (e.kind === 'label' ? 0 : rel((e.textAngle ?? 0) - envDrawAngle(e)));
/** フリーパーツの文字の大きさ（決めていないときに、自動で決まる大きさ。図の倍率 k を掛けたもの） */
export function freeAutoText(e: FigureEnv, k: number): number {
  if (isLineKind(e.kind)) return 14 * k;
  const lines = e.label ? e.label.split('\n') : [];
  const longest = Math.max(1, ...lines.map(units)), n = Math.max(1, lines.length);
  // テキストは、枠いっぱいの大きさ（枠を広げると、文字も大きくなる）
  if (e.kind === 'label') return Math.max(4, Math.min(e.w / longest, (e.h * 0.92) / n / 1.3));
  // 図形は、形の中に収まる大きさ（楕円・三角形は、角のぶん、使える所が狭い）
  const part = e.kind === 'ellipse' ? 0.7 : e.kind === 'triangle' ? 0.5 : 0.92;
  const { along, across } = textRoom(e.w * part, e.h * part, freeTextTurn(e));
  return Math.max(8, Math.min(26 * k, along / longest, (across * 0.9) / n / 1.3));
}

/** 提出用の体裁で、文字を図面の大きさに合わせる倍率。体裁なしは 1（従来どおり） */
export const figureScale = (m: Pick<FigureModel, 'finish' | 'width'>) => (m.finish ? Math.max(1, m.width / 1440) : 1);

/** 制作席以外の椅子（商談席・待合など）。制作席（青）と見分けられるよう、灰色にする */
const CHAIR_OTHER = { fill: '#e6e6e6', stroke: '#9a9a9a', rx: 9, text: '#555555' };
const PART_STYLE: Record<PartType['category'], { fill: string; stroke: string; rx: number; text: string }> = {
  table:     { fill: '#e8c49c', stroke: '#a67c52', rx: 3, text: '#5a4630' },
  chair:     { fill: '#b9d3ec', stroke: '#6b8fb3', rx: 9, text: '#33506e' },
  banner:    { fill: '#ffffff', stroke: '#9a9485', rx: 2, text: '#333333' },
  pop:       { fill: '#ffffff', stroke: '#9a9485', rx: 2, text: '#333333' },
  display:   { fill: '#f6dcc8', stroke: '#c9966b', rx: 7, text: '#22403a' },
  partition: { fill: '#f0e8f6', stroke: '#a48fc4', rx: 4, text: '#22403a' },
  other:     { fill: '#dfeccf', stroke: '#8fb277', rx: 7, text: '#22403a' },
};

/** 区分ごとの色（登録の欄の見本に使う。図の上の描き方は、Item） */
export const PART_FILL: Record<PartType['category'], { fill: string; stroke: string }> = PART_STYLE;
/** 制作席でない椅子（商談席・待合など）の色。登録の欄の見本でも使う */
export const CHAIR_OTHER_FILL: { fill: string; stroke: string } = CHAIR_OTHER;

function Lines({ x, y, lines, size, weight, fill, sub }: {
  x: number; y: number; lines: string[]; size: number; weight?: number; fill: string; sub?: number;
}) {
  // 複数行を (x, y) を中心に縦に並べる。2行目以降は sub サイズ（未指定なら同じ）
  const sizes = lines.map((_, i) => (i === 0 ? size : sub ?? size));
  const total = sizes.reduce((s, v) => s + v * 1.3, 0);
  let cy = y - total / 2;
  return (
    <text textAnchor="middle" fill={fill} fontFamily={FONT} style={{ pointerEvents: 'none' }}>
      {lines.map((l, i) => {
        const s = sizes[i];
        cy += s * 1.3;
        return <tspan key={i} x={x} y={cy - s * 0.35} fontSize={s} fontWeight={i === 0 ? weight : 400}>{l}</tspan>;
      })}
    </text>
  );
}

function Arrow({ x, y, dir, len = 40, k = 1 }: { x: number; y: number; dir: Dir; len?: number; k?: number }) {
  // (x, y) を矢印の中心とし、dir の向きに先端を向ける。k は、体裁ありの図での倍率（体裁なしは 1）
  const rot = { right: 0, down: 90, left: 180, up: 270 }[dir];
  const h = len / 2;
  return (
    <g transform={`translate(${x} ${y}) rotate(${rot})`} stroke={GREEN} strokeWidth={4 * k} fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={`M${-h} 0 H${h} M${h - 12 * k} ${-11 * k} L${h} 0 L${h - 12 * k} ${11 * k}`} />
    </g>
  );
}

/** 白い縁取りつきの文字（パーツや区画の上に重なっても読めるようにする） */
function Halo({ x, y, text, size, fill, anchor = 'middle', weight = 700 }: {
  x: number; y: number; text: string; size: number; fill: string; anchor?: 'start' | 'middle' | 'end'; weight?: number;
}) {
  return (
    <text x={x} y={y} textAnchor={anchor} fontSize={size} fontWeight={weight} fill={fill} fontFamily={FONT}
      stroke="#ffffff" strokeWidth={size * 0.3} strokeLinejoin="round" paintOrder="stroke" style={{ pointerEvents: 'none' }}>{text}</text>
  );
}

/** 稲妻（電源の記号）。(cx, cy) を中心に、半径 r の円に収まる大きさ */
function Bolt({ cx, cy, r }: { cx: number; cy: number; r: number }) {
  const pts = [[0.1, -0.62], [-0.38, 0.08], [-0.04, 0.08], [-0.14, 0.62], [0.38, -0.12], [0.04, -0.12]]
    .map(([x, y]) => `${(cx + x * r).toFixed(2)},${(cy + y * r).toFixed(2)}`).join(' ');
  return <polygon points={pts} fill={POWER.bolt} />;
}

/** 動線の矢印の先（(0,0) が先端で、右向き） */
const arrowHead = (h: number) => `M${-h} ${-h * 0.7} L0 0 L${-h} ${h * 0.7}`;
const ROT: Record<Dir, number> = { right: 0, down: 90, left: 180, up: 270 };

/** 区画の名前。パーツより上に描く（区画の中にパーツを置いても、名前が隠れないように） */
function ZoneLabel({ e, k }: { e: FigureEnv; k: number }) {
  const t = TONES[e.tone ?? 'purple'];
  const lines = e.label ? e.label.split('\n') : [];
  if (lines.length === 0 && !e.sublabel) return null;
  const longest = Math.max(1, ...lines.map(units));
  const size = Math.max(11, Math.min(22 * k, (e.w - 24) / longest, e.h / 4));
  const sub = Math.max(10, size * 0.7);
  const x = e.x + Math.min(12, e.w * 0.08);
  let y = e.y + Math.min(10, e.h * 0.06);
  return (
    <g transform={turn(envDrawAngle(e), e.x + e.w / 2, e.y + e.h / 2)} style={{ pointerEvents: 'none' }}>
      {lines.map((l, i) => { y += size * 1.2; return <Halo key={i} x={x} y={y - size * 0.15} text={l} size={size} fill={t.text} anchor="start" />; })}
      {e.sublabel && <Halo x={x} y={y + sub * 1.15} text={e.sublabel} size={sub} fill={t.text} anchor="start" weight={400} />}
    </g>
  );
}

function Env({ e, selected, onDown, k = 1, hatch = HATCH, see }: {
  e: FigureEnv; selected: boolean; onDown?: (ev: PointerEvent, id: string) => void; k?: number; hatch?: string;
  /**
   * 会場図を敷いている間の、会場区画・通路の塗りの濃さ（敷いていなければ、指定しない＝これまでどおり）。
   * screenOnly は、画面にだけ出す会場図のとき（出力には、会場図が入らないので、出力では、塗りを元に戻す。export/pdf.ts が data-solid を見る）
   */
  see?: { opacity: number; screenOnly: boolean };
}) {
  const cx = e.x + e.w / 2, cy = e.y + e.h / 2;
  const lines = e.label ? e.label.split('\n') : [];
  const veil = see ? { fillOpacity: see.opacity, ...(see.screenOnly ? { 'data-solid': '1' } : {}) } : {};
  let body: JSX.Element;
  switch (e.kind) {
    case 'zone': {
      const t = TONES[e.tone ?? 'purple'];
      body = <rect x={e.x} y={e.y} width={e.w} height={e.h} rx={Math.min(12, e.w / 2, e.h / 2)} fill={t.fill} fillOpacity={0.62} stroke={t.stroke} strokeWidth={2.5} />;
      break;
    }
    case 'flow': {
      const dir = e.dir ?? 'right';
      const c = FLOW[e.tone ?? 'orange'];
      const sw = 5 * k, head = 16 * k;
      // 枠の長い方向の中心線を、dir の向きに進む
      const [x1, y1, x2, y2] = dir === 'right' ? [e.x, cy, e.x + e.w, cy] : dir === 'left' ? [e.x + e.w, cy, e.x, cy]
        : dir === 'down' ? [cx, e.y, cx, e.y + e.h] : [cx, e.y + e.h, cx, e.y];
      const label = lines.join(' ');
      const size = 14 * k;
      body = <><rect x={e.x} y={e.y} width={e.w} height={e.h} fill="transparent" />
        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={c} strokeWidth={sw} strokeDasharray={`${14 * k} ${9 * k}`} strokeLinecap="round" />
        <g transform={`translate(${x2} ${y2}) rotate(${ROT[dir]})`}><path d={arrowHead(head)} stroke={c} strokeWidth={sw} fill="none" strokeLinecap="round" strokeLinejoin="round" /></g>
        {label && (dir === 'left' || dir === 'right'
          ? <Halo x={cx} y={cy - sw - size * 0.35} text={label} size={size} fill={c} />
          : <Halo x={cx + sw + size * 0.4} y={cy + size * 0.35} text={label} size={size} fill={c} anchor="start" />)}</>;
      break;
    }
    case 'pillar': {
      const size = 13 * k;
      body = <><ellipse cx={cx} cy={cy} rx={e.w / 2} ry={e.h / 2} fill={PILLAR.fill} stroke={PILLAR.stroke} strokeWidth={2} />
        {lines.length > 0 && <Halo x={cx} y={e.y + e.h + size * 1.1} text={lines.join(' ')} size={size} fill="#333" weight={400} />}</>;
      break;
    }
    case 'power': {
      const r = Math.min(e.w, e.h) / 2;
      const size = 13 * k;
      body = <><rect x={e.x} y={e.y} width={e.w} height={e.h} fill="transparent" />
        <circle cx={cx} cy={cy} r={r} fill={POWER.fill} stroke={POWER.stroke} strokeWidth={Math.max(1.2, r * 0.12)} />
        <Bolt cx={cx} cy={cy} r={r} />
        {lines.length > 0 && <Halo x={cx + r + size * 0.4} y={cy + size * 0.35} text={lines.join(' ')} size={size} fill={POWER.bolt} anchor="start" />}</>;
      break;
    }
    case 'nogo': {
      const label = lines.join(' ');
      const size = Math.max(10, Math.min(16 * k, (e.w - 8) / Math.max(1, units(label)), e.h * 0.6));
      body = <><rect x={e.x} y={e.y} width={e.w} height={e.h} fill={`url(#${hatch})`} stroke={NOGO} strokeWidth={1.6} />
        {label && <Halo x={cx} y={cy + size * 0.35} text={label} size={size} fill={NOGO} />}</>;
      break;
    }
    case 'passage':
      body = <><rect x={e.x} y={e.y} width={e.w} height={e.h} fill="#f4efe4" {...veil} />
        {lines.length > 0 && <Lines x={cx} y={cy} lines={lines} size={20 * k} weight={700} fill={BROWN} />}</>;
      break;
    case 'booth':
      body = <><rect x={e.x} y={e.y} width={e.w} height={e.h} rx={4} fill="#eef5ee" stroke="#7d9a8c" strokeWidth={2.5} {...veil} />
        {lines.length > 0 && <Lines x={cx} y={e.y + 24 * k} lines={lines} size={16 * k} fill={INK} />}</>;
      break;
    case 'wall': {
      const fill = e.tone === 'orange' ? '#cc8a45' : '#5d6f6a';
      const horizontal = e.w >= e.h;
      body = <><rect x={e.x} y={e.y} width={e.w} height={e.h} fill={fill} />
        {lines.length > 0 && (horizontal
          ? <Lines x={cx} y={e.y - 13 * k} lines={lines} size={16 * k} fill="#333" />
          : <Lines x={e.x - 14 * k} y={cy} lines={lines} size={16 * k} fill="#333" />)}</>;
      break;
    }
    case 'shop': {
      const t = TONES[e.tone ?? 'gray'];
      const longest = Math.max(1, ...lines.map((l) => l.length));
      const big = Math.min(26 * k, Math.max(12, Math.min((e.w - 12) / (longest * 1.05), e.h / 3)));
      const all = [...lines, ...(e.sublabel ? e.sublabel.split('／') : [])];
      body = <><rect x={e.x} y={e.y} width={e.w} height={e.h} rx={9} fill={t.fill} stroke={t.stroke} strokeWidth={2} />
        <text textAnchor="middle" fontFamily={FONT} fill={t.text} style={{ pointerEvents: 'none' }}>
          {all.map((l, i) => {
            const isMain = i < lines.length;
            const off = (i - (all.length - 1) / 2) * big * 1.25;
            return <tspan key={i} x={cx} y={cy + off + big * 0.35} fontSize={isMain ? big : Math.max(11, big * 0.62)} fontWeight={isMain ? 700 : 400}>{l}</tspan>;
          })}
        </text></>;
      break;
    }
    case 'entrance': {
      const dir = e.dir ?? 'left';
      const gap = 45 * k;
      const a = { left: [e.x - gap, cy], right: [e.x + e.w + gap, cy], up: [cx, e.y - gap], down: [cx, e.y + e.h + gap] }[dir];
      // ラベルは矢印の反対側
      const l = { left: [e.x + e.w + 12 * k, cy, 'start'], right: [e.x - 12 * k, cy, 'end'], up: [cx, e.y + e.h + 30 * k, 'middle'], down: [cx, e.y - 14 * k, 'middle'] }[dir] as [number, number, 'start' | 'end' | 'middle'];
      body = <><rect x={e.x} y={e.y} width={e.w} height={e.h} fill="#cc8a45" />
        <Arrow x={a[0]} y={a[1]} dir={dir} len={40 * k} k={k} />
        {e.label && <text x={l[0]} y={l[1] + 6 * k} textAnchor={l[2]} fontSize={18 * k} fontWeight={700} fill={GREEN} fontFamily={FONT} style={{ pointerEvents: 'none' }}>{e.label}</text>}</>;
      break;
    }
    case 'stairs': {
      const n = Math.max(3, Math.floor(e.w / 22));
      body = <><rect x={e.x} y={e.y} width={e.w} height={e.h} rx={6} fill="#e3e8f0" stroke="#a9b4c4" strokeWidth={2} />
        {Array.from({ length: n }, (_, i) => {
          const x = e.x + ((i + 1) * e.w) / (n + 1);
          return <line key={i} x1={x} y1={e.y + 12} x2={x} y2={e.y + e.h * 0.55} stroke="#a9b4c4" strokeWidth={1.5} />;
        })}
        {lines.length > 0 && <Lines x={cx} y={e.y + e.h * 0.8} lines={lines} size={16 * k} fill="#333" />}</>;
      break;
    }
    default: {
      const size = Math.min(26 * k, Math.max(12, e.h * 0.72));
      const fill = e.tone === 'orange' ? BROWN : e.tone === 'green' ? GREEN : e.tone === 'purple' ? '#5d4a7a'
        : e.tone === 'blue' || e.tone === 'pink' || e.tone === 'yellow' ? TONES[e.tone].text : '#333';
      body = <><rect x={e.x} y={e.y} width={e.w} height={e.h} fill="transparent" />
        <Lines x={cx} y={cy} lines={lines.length ? lines : ['']} size={size} weight={size >= 20 ? 700 : 400} fill={fill} /></>;
    }
  }
  return (
    <g transform={turn(envDrawAngle(e), cx, cy)} onPointerDown={onDown ? (ev) => onDown(ev, e.id) : undefined} style={onDown ? { cursor: 'move' } : { pointerEvents: 'none' }}>
      {body}
      {selected && <rect x={e.x - 4} y={e.y - 4} width={e.w + 8} height={e.h + 8} data-noexport="1" fill="none" stroke="#1a73e8" strokeWidth={2.5} strokeDasharray="8 5" />}
    </g>
  );
}

/**
 * フリーパーツ（Version 6.6）: 四角形・角丸四角形・円/楕円・三角形・線・矢印・テキスト・画像。枠の中心を軸に、傾きのぶん回して描く。
 * 色: 図形は、淡い塗りと枠線（「枠線だけ」は、濃い色の線だけ）。線・矢印・テキストは、濃い色。
 * 文字は、図の上での向きで描く（決めていなければ、横書き。テキストだけは、枠と一緒に傾く）
 */
function Free({ e, selected, onDown, k = 1, src, touch = 0 }: {
  e: FigureEnv; selected: boolean; onDown?: (ev: PointerEvent, id: string) => void; k?: number;
  /** 画像の本体（data URL。画像のパーツだけ）。無ければ、枠だけを描く */
  src?: string;
  /** 指で押せる幅（cm。編集中だけ）。細い線・枠線だけの図形は、見た目より広い範囲で、押せるようにする */
  touch?: number;
}) {
  const cx = e.x + e.w / 2, cy = e.y + e.h / 2;
  const a = envDrawAngle(e);
  const tone = e.tone ?? 'gray';
  const t = TONES[tone], ink = FLOW[tone];
  const lines = e.label ? e.label.split('\n') : [];
  const phi = freeTextTurn(e);
  const size = e.textSize !== undefined ? e.textSize * k : freeAutoText(e, k);
  const wide = onDown && touch > 0 ? touch : 0;
  let body: JSX.Element;
  let text: JSX.Element | null = null;
  /** 文字を、(x, y) を中心に、枠に対して phi 度だけ回す */
  const turned = (el: JSX.Element, x: number, y: number) => (phi === 0 ? el : <g transform={`rotate(${n2(phi)} ${n2(x)} ${n2(y)})`}>{el}</g>);
  switch (e.kind) {
    case 'image': {
      const flip = e.flipX || e.flipY ? `translate(${cx} ${cy}) scale(${e.flipX ? -1 : 1} ${e.flipY ? -1 : 1}) translate(${-cx} ${-cy})` : undefined;
      body = src
        ? <image href={src} x={e.x} y={e.y} width={e.w} height={e.h} preserveAspectRatio="none" transform={flip} data-testid="figure-image" />
        : <><rect x={e.x} y={e.y} width={e.w} height={e.h} fill="#f1efe9" stroke="#b5ae9c" strokeWidth={1.5} strokeDasharray="8 5" />
          <Lines x={cx} y={cy} lines={['画像なし']} size={Math.max(6, Math.min(16 * k, e.w / 5, e.h / 2))} fill="#8a8473" /></>;
      break;
    }
    case 'line':
    case 'arrow': {
      if (e.kind === 'line') body = <rect x={e.x} y={e.y} width={e.w} height={e.h} fill={ink} />;
      else {
        // 右向きの矢印: 軸（太さは、奥行の 4 割）と、三角の先（奥行いっぱい）
        const sh = e.h * 0.4, nx = e.x + e.w - Math.min(e.w * 0.6, e.h * 1.6);
        body = <polygon fill={ink} points={`${e.x},${n2(cy - sh / 2)} ${n2(nx)},${n2(cy - sh / 2)} ${n2(nx)},${e.y} ${e.x + e.w},${cy} ${n2(nx)},${e.y + e.h} ${n2(nx)},${n2(cy + sh / 2)} ${e.x},${n2(cy + sh / 2)}`} />;
      }
      if (wide > e.h) body = <><rect x={e.x} y={cy - wide / 2} width={e.w} height={wide} fill="transparent" data-noexport="1" />{body}</>;
      if (lines.length > 0) text = turned(<Halo x={cx} y={cy + size * 0.35} text={lines.join(' ')} size={size} fill={tone === 'white' ? t.text : ink} />, cx, cy);
      break;
    }
    case 'label':
      body = <rect x={e.x} y={e.y} width={e.w} height={e.h} fill="transparent" />;
      if (lines.length > 0) text = <Lines x={cx} y={cy} lines={lines} size={size} weight={size >= 20 * k ? 700 : 400} fill={ink} />;
      break;
    default: {
      // 図形。「枠線だけ」は、中を塗らない（中にある備品を、そのまま押せる。押せるのは、線の上だけ）
      const paint = e.hollow
        ? { fill: 'none', stroke: ink, strokeWidth: 3 * k, style: { pointerEvents: 'stroke' as const } }
        : { fill: t.fill, stroke: t.stroke, strokeWidth: 2 };
      const shape = (extra: Record<string, unknown>) =>
        e.kind === 'ellipse' ? <ellipse cx={cx} cy={cy} rx={e.w / 2} ry={e.h / 2} {...extra} />
          : e.kind === 'triangle' ? <polygon points={`${cx},${e.y} ${e.x + e.w},${e.y + e.h} ${e.x},${e.y + e.h}`} strokeLinejoin="round" {...extra} />
            : <rect x={e.x} y={e.y} width={e.w} height={e.h} rx={e.kind === 'round' ? n2(Math.min(e.w, e.h) * 0.2) : undefined} {...extra} />;
      body = <>{shape(paint)}{e.hollow && wide > 0 && shape({ fill: 'none', stroke: 'transparent', strokeWidth: wide, style: { pointerEvents: 'stroke' }, 'data-noexport': '1' })}</>;
      // 三角形の文字は、重心（下から 1/3）に置く
      const ty = e.kind === 'triangle' ? cy + e.h / 6 : cy;
      if (lines.length > 0) text = turned(<Lines x={cx} y={ty} lines={lines} size={size} weight={700} fill={e.hollow ? (tone === 'white' ? t.text : ink) : t.text} />, cx, ty);
    }
  }
  return (
    <g
      transform={turn(a, cx, cy)} data-free={e.kind}
      // 画像は、出力のときに、図とは別に描く（export/pdf.ts。置き方を、ここに持たせる）
      {...(e.kind === 'image' && src ? { 'data-img': JSON.stringify({ x: e.x, y: e.y, w: e.w, h: e.h, angle: a, flipX: !!e.flipX, flipY: !!e.flipY }) } : {})}
      onPointerDown={onDown ? (ev) => onDown(ev, e.id) : undefined} style={onDown ? { cursor: 'move' } : { pointerEvents: 'none' }}
    >
      {body}
      {text}
      {selected && <rect x={e.x - 4} y={e.y - 4} width={e.w + 8} height={e.h + 8} data-noexport="1" fill="none" stroke="#1a73e8" strokeWidth={2.5} strokeDasharray="8 5" style={{ pointerEvents: 'none' }} />}
    </g>
  );
}

/**
 * パーツの絵（Version 7.4）。枠の中央に、枠に収まる大きさで描く。パーツを傾けても、絵は、図の上で、まっすぐのまま
 * （傾けた枠の中で、逆向きに回して戻す）。押す・なぞる操作は、枠が受ける（絵は、受けない）
 */
function ItemIcon({ it }: { it: FigureItem }) {
  if (!it.icon) return null;
  const size = Math.min(it.w, it.h) * 0.84;
  const cx = it.x + it.w / 2, cy = it.y + it.h / 2;
  const back = drawAngle(it.angle);
  return (
    <g data-icon={it.icon} transform={`${back ? `rotate(${-back} ${n2(cx)} ${n2(cy)}) ` : ''}translate(${n2(cx - size / 2)} ${n2(cy - size / 2)}) scale(${n2(size / 24)})`} style={{ pointerEvents: 'none' }}>
      <PartIconArt icon={it.icon} />
    </g>
  );
}

function Item({ it, selected, onDown, k = 1 }: {
  it: FigureItem; selected: boolean;
  onDown?: (ev: PointerEvent, id: string) => void;
  /** 体裁ありの図での、文字の倍率（体裁なしは 1） */
  k?: number;
}) {
  const s = { w: it.w, h: it.h };
  const cat = it.category;
  const st0 = cat === 'chair' && it.role === 'other' ? CHAIR_OTHER : PART_STYLE[cat];
  // 色を決めたパーツ（Version 7.4）は、その色で描く（決めていなければ、区分の色）
  const tone = it.tone ? TONES[it.tone] : null;
  const st = tone ? { ...st0, fill: tone.fill, stroke: tone.stroke, text: tone.text } : st0;
  const round = it.shape === 'ellipse';
  const cx = it.x + s.w / 2, cy = it.y + s.h / 2;
  const lines = it.label ? it.label.split('\n') : [];
  // バナー・POP の内枠は、四角形のときだけ（絵のあるもの・円のものには、描かない）
  const framed = (cat === 'banner' || cat === 'pop') && !round && !it.icon;
  // 文字の向きは、パーツの傾きとは別（図の上での向き。決めていなければ、横書き）。phi は、枠に対する向き
  const phi = itemTextTurn(it);
  // 文字の大きさ: 決めてあれば、その大きさ。決めていなければ、枠に収まる大きさ
  const own = it.textSize !== undefined;
  const size = own ? it.textSize! * k : itemAutoText(it, k);
  // 枠の外に描く表示名: POP は、枠の上。絵のあるパーツ（Version 7.4）は、枠の下（絵と重ならないように）
  const outside: 'above' | 'below' | null = cat === 'pop' ? 'above' : it.icon ? 'below' : null;
  let text: JSX.Element | null = null;
  if (lines.length > 0 && outside) {
    // 枠の外（文字の向きから見て、上か下）に、1 行で描く
    const side = outside === 'above' ? 1 : -1;
    if (phi === 0) text = <Lines x={cx} y={outside === 'above' ? it.y - 11 * k : it.y + s.h + 12 * k} lines={[lines.join(' ')]} size={size} fill="#333" />;
    else {
      const t = (phi * Math.PI) / 180, sn = Math.sin(t), cs = Math.cos(t);
      const d = ((s.w * Math.abs(sn) + s.h * Math.abs(cs)) / 2 + (outside === 'above' ? 11 : 12) * k) * side;
      const lx = n2(cx + sn * d), ly = n2(cy - cs * d);
      text = <g transform={`rotate(${n2(phi)} ${lx} ${ly})`}><Lines x={lx} y={ly} lines={[lines.join(' ')]} size={size} fill="#333" /></g>;
    }
  } else if (lines.length > 0) {
    const el = <Lines x={cx} y={cy} lines={lines} size={size} sub={own ? size * 0.8 : Math.max(9, size * 0.8)} weight={cat === 'table' || framed ? 400 : 700} fill={st.text} />;
    text = phi === 0 ? el : <g transform={`rotate(${n2(phi)} ${n2(cx)} ${n2(cy)})`}>{el}</g>;
  }
  return (
    <g transform={turn(drawAngle(it.angle), cx, cy)} onPointerDown={onDown ? (ev) => onDown(ev, it.id) : undefined} style={onDown ? { cursor: 'move' } : { pointerEvents: 'none' }}>
      {round
        ? <ellipse cx={n2(cx)} cy={n2(cy)} rx={s.w / 2} ry={s.h / 2} fill={st.fill} stroke={st.stroke} strokeWidth={1.8} />
        : <rect x={it.x} y={it.y} width={s.w} height={s.h} rx={Math.min(st.rx, s.w / 2, s.h / 2)} fill={it.known ? st.fill : '#eee'} stroke={it.known ? st.stroke : '#c00'} strokeWidth={1.8} strokeDasharray={it.known ? undefined : '6 4'} />}
      {framed && <rect x={it.x + 5} y={it.y + 5} width={Math.max(0, s.w - 10)} height={Math.max(0, s.h - 10)} fill="#f3f0ea" stroke="#d8d2c4" strokeWidth={1} />}
      {it.icon && <ItemIcon it={it} />}
      {text}
      {selected && <rect x={it.x - 4} y={it.y - 4} width={s.w + 8} height={s.h + 8} data-noexport="1" fill="none" stroke="#1a73e8" strokeWidth={2.5} strokeDasharray="8 5" />}
    </g>
  );
}

// ── 提出用の体裁（finish のあるモデルだけ） ─────────────────────────

/**
 * 図の下に出す、寸法の確認状況の文（確認の根拠を除いた部分）。
 * 確認していない間は、短い注意書きだけにする（Version 6.6。それまでは、タイトルの下の枠と、図の下の長い文の、2 か所に出していた）
 */
function dimensionMain(f: Pick<FigureFinish, 'dimension'>): string {
  if (f.dimension === 'confirmed') return '寸法：確認済み';
  if (f.dimension === 'partial') return '※ 一部の寸法は未確認';
  return '※ 配置イメージ（寸法未確認）';
}
/** 確認の根拠（未確認の間は、出さない） */
const dimensionNoteOf = (f: Pick<FigureFinish, 'dimension' | 'dimensionNote'>): string =>
  (f.dimension !== 'unconfirmed' && f.dimensionNote ? `（${f.dimensionNote}）` : '');
/**
 * 図の下に出す、寸法の確認状況の文。注意を先に、確認の根拠を後に書く（根拠が長くても、注意が後ろへ押し出されない）。
 * 1 行に収まらないときは、根拠だけを次の行に分ける（finishFoot。注意の文字を、小さくしない）。
 */
export function dimensionText(f: Pick<FigureFinish, 'dimension' | 'dimensionNote'>): string {
  return dimensionMain(f) + dimensionNoteOf(f);
}

/** スケールバーの 1 目盛り（cm）。2 目盛りぶんが、図面の幅の 1/5 に収まる大きさ（幅の狭い図でも、はみ出さない） */
export function scaleUnit(width: number): number {
  let u = 10;
  for (const c of [20, 50, 100, 200, 500, 1000, 2000]) if (c * 2 <= width / 5) u = c;
  return u;
}
const meters = (cm: number) => `${cm / 100}m`;
/**
 * 文が、幅 room に収まる文字サイズ（最大 max）。収まらないときは、文字を小さくして収める
 * （図の外にはみ出した文字は、出力で切れる。「寸法未確認」の表示が切れた図を出さないため）。
 * 文字幅は概算なので、少し余裕を見る。
 */
export const fitSize = (text: string, room: number, max: number): number =>
  Math.min(max, (Math.max(0, room) * 0.94) / Math.max(1, units(text)));

/**
 * タイトル帯の中の、各行の位置（上端からの距離）と、帯の高さ。
 * 出さないもの（タイトル・会期・注記・作成日）のぶんの高さは、取らない（Version 6.6。図面を、そのぶん大きく出せる）
 */
function finishHead(m: FigureModel, k: number) {
  const date = !m.finish?.noDate;
  let y = 0;
  let title: number | null = null, period: number | null = null, caption: number | null = null;
  // 1 行目は、右上の作成日と重ならないよう、少し下げる（作成日を出さないときは、上に詰める）
  if (!m.finish?.noTitle) { y = (date ? 58 : 44) * k; title = y; }
  if (m.period) { y = y > 0 ? y + 32 * k : (date ? 52 : 34) * k; period = y; }
  if (m.caption) { y = y > 0 ? y + 30 * k : (date ? 50 : 30) * k; caption = y; }
  // 何も出さないときは、図面の上に、わずかな余白だけを残す（作成日だけのときは、その 1 行ぶん）
  return { title, period, caption, height: y > 0 ? y + 20 * k : date ? 32 * k : 8 * k };
}

interface LegendCell { key: LegendKey; x: number; row: number }
/** 凡例の 1 項目の幅（倍率 1 のとき）: 記号 34 ＋ 文字 ＋ 次の項目との間 22 */
const legendCellWidth = (key: LegendKey): number => 34 + units(LEGEND_LABEL[key]) * 14 + 22;
/**
 * 凡例の項目を、幅に収まるように行に並べる。
 * いちばん長い項目が、1 行に入らないほど幅の狭い図では、凡例の全体（記号・文字・行の高さ）を小さくして収める
 * （行の先頭の項目は、折り返せない。図の外にはみ出した文字は、出力で切れる）。返す k が、凡例を描く倍率。
 */
function packLegend(keys: LegendKey[], width: number, k: number): { cells: LegendCell[]; rows: number; k: number } {
  const HEAD = 62;                             // 「凡例」の見出しのぶん（倍率 1 のとき）
  const widest = Math.max(0, ...keys.map(legendCellWidth));
  const lk = Math.min(k, Math.max(0, width) / (HEAD + widest));
  const cells: LegendCell[] = [];
  const start = HEAD * lk;
  let x = start, row = 0;
  for (const key of keys) {
    const w = legendCellWidth(key) * lk;
    if (x > start && x + w > width) { row += 1; x = start; }
    cells.push({ key, x, row });
    x += w;
  }
  return { cells, rows: keys.length > 0 ? row + 1 : 0, k: lk };
}

/** 凡例の記号（(x, y) が左端・行の中心） */
function Swatch({ k, x, y, kind, hatch = HATCH }: { k: number; x: number; y: number; kind: LegendKey; hatch?: string }) {
  const box = (st: { fill: string; stroke: string }, rx: number, w = 26, h = 14) =>
    <rect x={x + ((28 - w) / 2) * k} y={y - (h / 2) * k} width={w * k} height={h * k} rx={rx * k} fill={st.fill} stroke={st.stroke} strokeWidth={1.4 * k} />;
  switch (kind) {
    case 'table': return box(PART_STYLE.table, 2);
    case 'seat': return box(PART_STYLE.chair, 5, 16, 16);
    case 'chair': return box(CHAIR_OTHER, 5, 16, 16);
    case 'display': return box(PART_STYLE.display, 5);
    case 'partition': return box(PART_STYLE.partition, 3);
    case 'other': return box(PART_STYLE.other, 5);
    case 'sign': return <>{box(PART_STYLE.banner, 1.5, 26, 12)}<rect x={x + 4 * k} y={y - 3 * k} width={20 * k} height={6 * k} fill="#f3f0ea" stroke="#d8d2c4" strokeWidth={0.8 * k} /></>;
    case 'passage': return box({ fill: '#f4efe4', stroke: '#e0d6bf' }, 1);
    case 'entrance': return <g transform={`translate(${x + 26 * k} ${y})`}><path d={`M${-24 * k} 0 H0 M${-9 * k} ${-7 * k} L0 0 L${-9 * k} ${7 * k}`} stroke={GREEN} strokeWidth={3 * k} fill="none" strokeLinecap="round" strokeLinejoin="round" /></g>;
    case 'flow': return <g transform={`translate(${x + 26 * k} ${y})`}>
      <line x1={-24 * k} y1={0} x2={0} y2={0} stroke={FLOW.orange} strokeWidth={3 * k} strokeDasharray={`${6 * k} ${4 * k}`} strokeLinecap="round" />
      <path d={arrowHead(8 * k)} stroke={FLOW.orange} strokeWidth={3 * k} fill="none" strokeLinecap="round" strokeLinejoin="round" /></g>;
    case 'pillar': return <circle cx={x + 14 * k} cy={y} r={8 * k} fill={PILLAR.fill} stroke={PILLAR.stroke} strokeWidth={1.4 * k} />;
    case 'power': return <><circle cx={x + 14 * k} cy={y} r={9 * k} fill={POWER.fill} stroke={POWER.stroke} strokeWidth={1.2 * k} /><Bolt cx={x + 14 * k} cy={y} r={9 * k} /></>;
    default: return <rect x={x + k} y={y - 7 * k} width={26 * k} height={14 * k} fill={`url(#${hatch})`} stroke={NOGO} strokeWidth={1.2 * k} />;
  }
}

/** 図面の下に足す部分（凡例・未確認事項・寸法の確認状況と制作表記）の配置 */
function finishFoot(m: FigureModel, k: number) {
  const f = m.finish!;
  const W = m.width, H = m.height;
  const mx = 20 * k;                            // 左右の余白
  let y = H + 14 * k;
  const legend = packLegend(f.legend, W - mx * 2 - 14 * k, k);
  const legendBox = legend.rows > 0 ? { y, h: (16 + legend.rows * 30) * legend.k } : null;
  if (legendBox) y += legendBox.h + 10 * k;
  const notesBox = m.notes.length > 0 ? { y, h: (48 + m.notes.length * 24) * k } : null;
  if (notesBox) y += notesBox.h + 10 * k;
  // いちばん下: 左に寸法の確認状況（確認済みならスケールバーも）、右に制作表記。幅が足りなければ、行を分ける
  //   - 寸法の文が、スケールバーの右に、ほぼ元の大きさで入らなければ、次の行の左端から書く
  //   - 確認の根拠が、寸法の文の後ろに入らなければ、根拠だけを次の行に分けて、幅に収める（注意の文字は、小さくしない）
  //   - 制作表記が、左の文と並ばなければ、次の行に送る
  const size = 15 * k, row = 26 * k;
  const unit = scaleUnit(W);
  const bar = f.dimension === 'confirmed' ? { x: mx, len: unit * 2, unit } : null;
  const afterBar = bar ? bar.x + bar.len + 20 * k + units(meters(unit * 2)) * 12 * k : mx;
  const main = dimensionMain(f), note = dimensionNoteOf(f);
  let ty = y + 24 * k;
  const barY = ty;
  let textX = afterBar;
  if (bar && fitSize(main, W - mx - afterBar, size) < size * 0.75) { textX = mx; ty += row; }
  const dimY = ty;
  const inline = note !== '' && textX + units(main + note) * size <= W - mx;
  const dimText = inline ? main + note : main;
  const dimSize = fitSize(dimText, W - mx - textX, size);
  let leftEnd = textX + units(dimText) * dimSize;
  let noteRow: { y: number; size: number; text: string } | null = null;
  if (note !== '' && !inline) {
    ty += row;
    noteRow = { y: ty, size: fitSize(note, W - mx * 2, size), text: note };
    leftEnd = mx + units(note) * noteRow.size;
  }
  const creditSize = fitSize(f.credit, W - mx * 2, size);
  if (f.credit !== '' && leftEnd + units(f.credit) * creditSize + 24 * k > W - mx) ty += row;
  const creditY = ty;
  y = ty + 14 * k;
  return { mx, legend, legendBox, notesBox, dimSize, creditSize, dimText, noteRow, bar, barY, textX, dimY, creditY, foot: y - H };
}

/**
 * 図の全体の枠（viewBox）。画面の拡大表示・画像の出力は、この枠を基準にする。
 * 体裁なしは、従来と同じ計算。
 */
/** 体裁なしの図の、図面の下に足す高さ（従来と同じ計算） */
const legacyFoot = (m: FigureModel): number => (m.notes.length > 0 ? 50 + m.notes.length * 24 : 30);
export function figureBox(m: FigureModel): { x: number; y: number; w: number; h: number } {
  if (!m.finish) {
    const head = headHeight(!!m.period);
    return { x: 0, y: -head, w: m.width, h: m.height + head + legacyFoot(m) };
  }
  const k = figureScale(m);
  const head = finishHead(m, k).height;
  return { x: 0, y: -head, w: m.width, h: m.height + head + finishFoot(m, k).foot };
}

interface Props {
  /** 図に描く内容（domain/figure.ts の figureModel で作る） */
  model: FigureModel;
  /** タイトルに入れる版番号（雛形では使わない） */
  version?: number;
  /** 右上に小さく入れる情報（例: 作成日） */
  stamp?: string;
  selectedItemIds?: string[];
  selectedEnvId?: string | null;
  /** 大きさを変えるつまみを出すパーツ（Version 6.6。1 台だけを選んでいるとき。handle・onHandleDown と一緒に渡す） */
  resizeItemId?: string | null;
  /** レイアウトに置いた画像（フリーパーツの「画像」）の本体。番号 → 画像（案件の images）。渡さなければ、画像のパーツは、枠だけを描く */
  images?: Record<string, { src: string }>;
  onItemDown?: (ev: PointerEvent, id: string) => void;
  onEnvDown?: (ev: PointerEvent, id: string) => void;
  onBackgroundDown?: (ev: PointerEvent) => void;
  /**
   * 広い範囲を覆うもの（会場区画・通路・区画。domain/layout.ts の isAreaEnv）を、図の上で触れないようにする（Version 6.4。備品を置いている間）。
   * 触れた所は、何もない所と同じに扱われる。選んであるものは、触れる（足した直後に、そのまま動かせるように）
   */
  areaLocked?: boolean;
  /**
   * 選んだ周辺環境の右下の角に出す、大きさを変えるつまみ（Version 6.4。編集中だけ。出力には含めない）。
   * r は見た目の半径、hit は触れる範囲の半径、off は角からの離れ（右下へ。すべて cm。画面上の大きさが変わらないよう、呼ぶ側が、表示の倍率から決める）。
   * 角から離して置く（小さい要素でも、つまみの触れる範囲が、要素の本体を覆わないように。本体は、動かすために押す）
   */
  handle?: { r: number; hit: number; off: number };
  onHandleDown?: (ev: PointerEvent, id: string) => void;
  /**
   * 会場図（背景）の画像（data URL）。Version 6.5。モデルの bg（出力に入れる会場図）か、backdrop（画面にだけ出す会場図）を描くのに使う。
   * 渡さなければ、会場図は描かない。最初の画面の、小さい図（App.tsx の LayoutThumb）にも、渡す（編集画面と同じ図にする）
   */
  bgSrc?: string;
  /** 画面にだけ出す会場図（出力に入れない設定のとき）。編集用の表示なので、モデルの外から受け取り、出力には含めない */
  backdrop?: FigureBg;
  /** 会場図を、選んでいる（位置・大きさを直している）。枠と、大きさを変えるつまみを出し、図の上で押せるようにする（選んでいない間は、押しても、何もない所と同じ） */
  bgSelected?: boolean;
  onBgDown?: (ev: PointerEvent) => void;
  /** 縮尺を合わせるために、図の上で指した点（編集中だけ。出力には含めない） */
  marks?: { x: number; y: number }[];
  /** 編集中だけ表示する補助グリッドの間隔（cm）。0 で非表示。出力には含めない */
  gridCm?: number;
  /**
   * 斜線（設置不可）の定義の名前。1 つの画面に、図をいくつも並べるとき（最初の画面の「最近のレイアウト」）に、図ごとに変える
   * （同じ名前の定義がいくつもあると、どの図も、最初の図の定義＝最初の図の縮尺の斜線で塗られる）。指定しなければ、これまでと同じ名前（出力する図・編集中の図）
   */
  hatchId?: string;
  /**
   * 拡大表示（Version 6.1）: 画面に見せる範囲。指定しなければ、図の全体（それまでと同じ）。
   * 指定したときは、図の全体の枠を data-fullbox に持たせる（PDF・画像の出力は、見えている範囲ではなく、全体を使う）。
   */
  view?: { x: number; y: number; w: number; h: number };
  /**
   * パーツに付ける番号の印（Version 7.1。編集中だけ: 販促物の一覧を開いている間、控えのあるパーツに、一覧と同じ番号を出す）。出力には含めない。
   * badgeR は、印の半径（cm。画面上の大きさが変わらないよう、呼ぶ側が、表示の倍率から決める）
   */
  badges?: { id: string; text: string }[];
  badgeR?: number;
  /**
   * 位置をロックしているもの（Version 7.5。パーツ・周辺環境の ID）に付ける、鍵の印（編集中だけ。出力には含めない）。右上の角に置く。
   * lockR は、印の半径（cm。画面上の大きさが変わらないよう、呼ぶ側が、表示の倍率から決める）
   */
  locks?: string[];
  lockR?: number;
  /** 大きさを変えるつまみを、出さない（Version 7.5。選んでいるものが、位置をロックしてあるとき） */
  noGrip?: boolean;
  /**
   * 図面だけを描く（Version 7.5。全画面編集の間）。タイトル・会期・作成日・凡例・未確認事項・縮尺・制作表記は、描かない。地の色も、図面の範囲だけ。
   * 画面の表示だけに使う（出力する図には、指定しない）
   */
  bare?: boolean;
}

const LayoutSvg = forwardRef<SVGSVGElement, Props>(function LayoutSvg(
  {
    model, version = 1, stamp, selectedItemIds = [], selectedEnvId, onItemDown, onEnvDown, onBackgroundDown, areaLocked, handle, onHandleDown, gridCm = 0, hatchId = HATCH, view,
    bgSrc, backdrop, bgSelected, onBgDown, marks, resizeItemId, images, badges, badgeR, locks, lockR, noGrip, bare,
  },
  ref,
) {
  /** 触れないようにしている間は、会場区画・通路・区画・備品の下に置いたフリーパーツ（選んでいないもの）に、押した合図を渡さない（下にある背景が受ける） */
  const envDown = (e: FigureEnv) => (areaLocked && isAreaEl(e) && selectedEnvId !== e.id ? undefined : onEnvDown);
  const picked = handle && onHandleDown && selectedEnvId ? model.env.find((e) => e.id === selectedEnvId) : undefined;
  const pickedItem = handle && onHandleDown && resizeItemId && !picked ? model.items.find((i) => i.id === resizeItemId) : undefined;
  const notes = model.notes;
  const sel = new Set(selectedItemIds);
  const W = model.width, H = model.height;
  const fin = model.finish;
  const k = figureScale(model);
  const box = figureBox(model);
  const HEAD = -box.y;
  const title = figureTitle(model, version);
  // 周辺環境は、並び順のとおりに描く。置けない場所・柱・電源・動線だけは、パーツより上に描く（Version 6 で足した種別だけ）
  const under = model.env.filter((e) => !isFreeKind(e.kind) && !isOverEl(e));
  const over = model.env.filter((e) => !isFreeKind(e.kind) && isOverEl(e));
  // フリーパーツ（Version 6.6）: 備品の下に置いたものは、備品のすぐ下。それ以外は、いちばん上（どちらも、並び順のとおり。後ろのものが、手前）
  const back = model.env.filter((e) => isFreeKind(e.kind) && !isOverEl(e));
  const front = model.env.filter((e) => isFreeKind(e.kind) && isOverEl(e));
  const free = (e: FigureEnv) => (
    <Free key={e.id} e={e} selected={selectedEnvId === e.id} onDown={envDown(e)} k={k} touch={handle ? handle.hit * 2 : 0}
      src={e.kind === 'image' && e.img ? images?.[e.img]?.src : undefined} />
  );
  const zones = model.env.filter((e) => e.kind === 'zone');
  const hatch = over.some((e) => e.kind === 'nogo') || !!fin?.legend.includes('nogo');
  const head = fin ? finishHead(model, k) : null;
  const foot = fin ? finishFoot(model, k) : null;
  // 会場図: 出力に入れるもの（モデルの bg）か、画面にだけ出すもの（backdrop）。画像を受け取っているときだけ、描く
  const bg = bgSrc ? model.bg ?? backdrop ?? null : null;
  const bgPrinted = !!bg && bg === model.bg;
  const see = bg ? { opacity: SEE_THROUGH, screenOnly: !bgPrinted } : undefined;
  const clipId = `${hatchId}-bgclip`;
  // 大きさを変えるつまみを出す相手（選んだ周辺環境か、選んでいる会場図）。右下の角の位置は、傾きを反映する
  const grip = !handle || !onHandleDown || noGrip ? null
    : bg && bgSelected ? { id: BG_HANDLE, box: bg, angle: bg.angle, end: false }
      // 線・矢印のつまみは、終わりの端（長さと向きを変える）。それ以外は、右下の角
      : picked ? { id: picked.id, box: picked, angle: envDrawAngle(picked), end: isLineKind(picked.kind) }
        : pickedItem ? { id: pickedItem.id, box: pickedItem, angle: drawAngle(pickedItem.angle), end: false } : null;

  return (
    <svg
      ref={ref}
      viewBox={view ? `${view.x} ${view.y} ${view.w} ${view.h}` : `${box.x} ${box.y} ${box.w} ${box.h}`}
      {...(view ? { 'data-fullbox': `${box.x} ${box.y} ${box.w} ${box.h}` } : {})}
      className="layout-svg"
      fontFamily={FONT}
      style={{ touchAction: 'none', userSelect: 'none' }}
      // パーツ・周辺環境が受け取らなかった「押した」合図は、図のどこで起きても、ここで受ける（背景だけでなく、タイトル・凡例・未確認事項の上でも。
      // 図は、指の操作をすべて受け取るので、背景の四角だけで受けると、それ以外の所をなぞっても、ページを送れない）
      onPointerDown={onBackgroundDown}
    >
      {hatch && (
        <defs>
          <pattern id={hatchId} width={12 * k} height={12 * k} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1={0} y1={0} x2={0} y2={12 * k} stroke={NOGO} strokeWidth={2.4 * k} strokeOpacity={0.5} />
          </pattern>
        </defs>
      )}
      <rect x={bare ? 0 : box.x} y={bare ? 0 : box.y} width={bare ? W : box.w} height={bare ? H : box.h} fill="#faf9f6" {...(bgPrinted ? { 'data-paper': '1' } : {})} />
      {bg && (
        // 会場図。図面の中だけに描く（タイトル・凡例の下に、はみ出さない）。出力に入れないものは、編集用の表示として、出力のときに取り除く。
        // 出力に入れるものは、置き方を data-bg に持たせる（出力の処理が、画像を、図とは別に描く。export/pdf.ts）
        <g {...(bgPrinted ? {} : { 'data-noexport': '1' })}>
          <defs><clipPath id={clipId}><rect x={0} y={0} width={W} height={H} /></clipPath></defs>
          <g clipPath={`url(#${clipId})`}>
            <image
              href={bgSrc} x={bg.x} y={bg.y} width={bg.w} height={bg.h} preserveAspectRatio="none" opacity={bg.opacity}
              transform={turn(bg.angle, bg.x + bg.w / 2, bg.y + bg.h / 2)} data-testid="figure-bg"
              {...(bgPrinted ? { 'data-bg': JSON.stringify({ x: bg.x, y: bg.y, w: bg.w, h: bg.h, angle: bg.angle, opacity: bg.opacity, clip: [0, 0, W, H] }) } : {})}
              onPointerDown={bgSelected && onBgDown ? onBgDown : undefined}
              style={bgSelected && onBgDown ? { cursor: 'move' } : { pointerEvents: 'none' }}
            />
          </g>
        </g>
      )}
      {bare ? null : head && fin ? (
        <>
          {head.title !== null && <text x={W / 2} y={-HEAD + head.title} textAnchor="middle" fontSize={Math.min(36 * k, (W - 48 * k) / Math.max(1, units(title)))} fontWeight={700} fill={INK} data-testid="figure-title">{title}</text>}
          {model.period && head.period !== null && <text x={W / 2} y={-HEAD + head.period} textAnchor="middle" fontSize={Math.min(21 * k, (W - 48 * k) / Math.max(1, units(`会期 ${model.period}`)))} fontWeight={700} fill={INK} data-testid="figure-period">会期 {model.period}</text>}
          {model.caption && head.caption !== null && <text x={W / 2} y={-HEAD + head.caption} textAnchor="middle" fontSize={Math.min(18 * k, (W - 48 * k) / Math.max(1, units(model.caption)))} fill="#555">{model.caption}</text>}
        </>
      ) : (
        <>
          <text x={W / 2} y={-HEAD + 48} textAnchor="middle" fontSize={36} fontWeight={700} fill={INK}>{title}</text>
          {model.period && <text x={W / 2} y={-HEAD + 80} textAnchor="middle" fontSize={21} fontWeight={700} fill={INK} data-testid="figure-period">会期 {model.period}</text>}
          {model.caption && <text x={W / 2} y={-HEAD + (model.period ? 110 : 82)} textAnchor="middle" fontSize={18} fill="#555">{model.caption}</text>}
        </>
      )}

      {gridCm > 0 && (
        <g data-noexport="1" stroke="#000" strokeOpacity={0.06} strokeWidth={1} style={{ pointerEvents: 'none' }}>
          {Array.from({ length: Math.floor(W / gridCm) }, (_, i) => <line key={`v${i}`} x1={(i + 1) * gridCm} y1={0} x2={(i + 1) * gridCm} y2={H} />)}
          {Array.from({ length: Math.floor(H / gridCm) }, (_, i) => <line key={`h${i}`} x1={0} y1={(i + 1) * gridCm} x2={W} y2={(i + 1) * gridCm} />)}
        </g>
      )}

      {under.map((e) => <Env key={e.id} e={e} selected={selectedEnvId === e.id} onDown={envDown(e)} k={k} hatch={hatchId} see={see} />)}
      {back.map(free)}
      {model.items.map((it) => <Item key={it.id} it={it} selected={sel.has(it.id)} onDown={onItemDown} k={k} />)}
      {model.groups.map((g) => (
        <g key={g.groupId} style={{ pointerEvents: 'none' }}>
          <text x={g.x} y={g.y} textAnchor="middle" fontSize={22 * k} fontWeight={700} fill={INK}>{g.title}</text>
          {g.subtitle && <text x={g.x} y={g.y + 22 * k} textAnchor="middle" fontSize={14 * k} fill="#333">{g.subtitle}</text>}
        </g>
      ))}
      {zones.map((e) => <ZoneLabel key={e.id} e={e} k={k} />)}
      {over.map((e) => <Env key={e.id} e={e} selected={selectedEnvId === e.id} onDown={envDown(e)} k={k} hatch={hatchId} />)}
      {front.map(free)}
      {/* 縮尺を合わせていない会場図を、出力する図: 図面の左下に、参考であることを入れる（背景の図の縮尺を、正確なものと受け取られないように） */}
      {bg && bgPrinted && !bg.scaled && (
        <g data-testid="figure-bg-note"><Halo x={10 * k} y={H - 10 * k} text="背景の会場図は参考です（縮尺は未確認）" size={13 * k} fill={WARN.text} anchor="start" /></g>
      )}
      {/* 選んでいる会場図の枠（編集中だけ） */}
      {bg && bgSelected && (
        <rect
          x={bg.x} y={bg.y} width={bg.w} height={bg.h} transform={turn(bg.angle, bg.x + bg.w / 2, bg.y + bg.h / 2)} data-noexport="1" data-testid="bg-frame"
          fill="none" stroke="#1a73e8" strokeWidth={(handle?.r ?? 6) * 0.35} strokeDasharray={`${(handle?.r ?? 6) * 1.4} ${(handle?.r ?? 6) * 0.9}`} style={{ pointerEvents: 'none' }}
        />
      )}

      {bare ? null : foot && fin ? (
        <>
          {foot.legendBox && (
            <g data-testid="figure-legend">
              <rect x={foot.mx} y={foot.legendBox.y} width={W - foot.mx * 2} height={foot.legendBox.h} rx={6 * k} fill="#ffffff" stroke="#d8d2c4" strokeWidth={1.2 * k} />
              {/* 凡例の中は、凡例の倍率（ふつうは図の倍率と同じ。幅の狭い図では、収まるように小さくなる）で描く */}
              <text x={foot.mx + 14 * foot.legend.k} y={foot.legendBox.y + 28 * foot.legend.k} fontSize={15 * foot.legend.k} fontWeight={700} fill={INK}>凡例</text>
              {foot.legend.cells.map((c) => {
                const lk = foot.legend.k;
                const y = foot.legendBox!.y + (23 + c.row * 30) * lk;
                const x = foot.mx + c.x;
                return (
                  <g key={c.key}>
                    <Swatch k={lk} x={x} y={y} kind={c.key} hatch={hatchId} />
                    <text x={x + 34 * lk} y={y + 5 * lk} fontSize={14 * lk} fill="#333">{LEGEND_LABEL[c.key]}</text>
                  </g>
                );
              })}
            </g>
          )}
          {foot.notesBox && (
            <g>
              <rect x={foot.mx} y={foot.notesBox.y} width={W - foot.mx * 2} height={foot.notesBox.h} rx={6 * k} fill="#fffbe6" stroke="#e0c96a" strokeWidth={1.5 * k} />
              <text x={foot.mx + 16 * k} y={foot.notesBox.y + 27 * k} fontSize={17 * k} fontWeight={700} fill="#7a5d00">未確認事項（要確認）</text>
              {/* 長い行は、枠の幅に収まるように文字を小さくする（図の外にはみ出した文字は、出力で切れる） */}
              {notes.map((n, i) => <text key={i} x={foot.mx + 24 * k} y={foot.notesBox!.y + (52 + i * 24) * k} fontSize={fitSize(`・${n}`, W - foot.mx * 2 - 40 * k, 16 * k)} fill="#333">・{n}</text>)}
            </g>
          )}
          {foot.bar && (
            <g data-testid="figure-scale" fill={INK} fontSize={12 * k}>
              <rect x={foot.bar.x} y={foot.barY - 9 * k} width={foot.bar.unit} height={6 * k} fill={INK} />
              <rect x={foot.bar.x + foot.bar.unit} y={foot.barY - 9 * k} width={foot.bar.unit} height={6 * k} fill="#ffffff" stroke={INK} strokeWidth={1.2 * k} />
              <text x={foot.bar.x} y={foot.barY - 13 * k} textAnchor="middle">0</text>
              <text x={foot.bar.x + foot.bar.unit} y={foot.barY - 13 * k} textAnchor="middle">{meters(foot.bar.unit)}</text>
              <text x={foot.bar.x + foot.bar.len + 6 * k} y={foot.barY - 2 * k}>{meters(foot.bar.len)}</text>
            </g>
          )}
          <text x={foot.textX} y={foot.dimY} fontSize={foot.dimSize} fontWeight={700} fill={fin.dimension === 'confirmed' ? INK : WARN.text} data-testid="figure-dimension">{foot.dimText}</text>
          {foot.noteRow && <text x={foot.mx} y={foot.noteRow.y} fontSize={foot.noteRow.size} fontWeight={700} fill={fin.dimension === 'confirmed' ? INK : WARN.text} data-testid="figure-dimension-note">{foot.noteRow.text}</text>}
          {fin.credit && <text x={W - foot.mx} y={foot.creditY} textAnchor="end" fontSize={foot.creditSize} fill={INK} data-testid="figure-credit">{fin.credit}</text>}
        </>
      ) : notes.length > 0 && (
        <g>
          <rect x={20} y={H + 8} width={W - 40} height={legacyFoot(model) - 16} rx={6} fill="#fffbe6" stroke="#e0c96a" strokeWidth={1.5} />
          <text x={36} y={H + 34} fontSize={17} fontWeight={700} fill="#7a5d00">未確認事項（要確認）</text>
          {notes.map((n, i) => <text key={i} x={44} y={H + 58 + i * 24} fontSize={16} fill="#333">・{n}</text>)}
        </g>
      )}
      {stamp && !bare && !fin?.noDate && <text x={W - 16 * k} y={-HEAD + 22 * k} textAnchor="end" fontSize={13 * k} fill="#777" data-testid={fin ? 'figure-stamp' : undefined}>{stamp}</text>}
      {/* 大きさを変えるつまみ（選んだ周辺環境の右下の角）。いちばん上に描く。触れる範囲は、見た目より広い（指で押せるように） */}
      {grip && handle && onHandleDown && (() => {
        // 見えている範囲の外には出さない（図の右端・下端にある要素でも、つまみを押せるように）
        const b = view ?? box;
        // 右下の角と、つまみを離す向き。傾けたものは、枠の中心を軸に回した位置（傾きが無ければ、これまでと同じ位置）
        const g = grip.box, t = (grip.angle * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
        const mx = g.x + g.w / 2, my = g.y + g.h / 2;
        // 線・矢印は、終わりの端（線の向きに、離す）
        const ax = grip.end ? mx + (g.w / 2) * c : grip.angle ? mx + (g.w / 2) * c - (g.h / 2) * s : g.x + g.w;
        const ay = grip.end ? my + (g.w / 2) * s : grip.angle ? my + (g.w / 2) * s + (g.h / 2) * c : g.y + g.h;
        const ox = grip.end ? handle.off * 1.4 * c : grip.angle ? handle.off * (c - s) : handle.off;
        const oy = grip.end ? handle.off * 1.4 * s : grip.angle ? handle.off * (s + c) : handle.off;
        const edge = handle.r * 1.5;
        const hx = Math.max(Math.min(ax + ox, b.x + b.w - edge), b.x + edge), hy = Math.max(Math.min(ay + oy, b.y + b.h - edge), b.y + edge);
        return (
          <g data-noexport="1" data-testid="resize-handle" data-grip={grip.end ? 'end' : 'corner'} onPointerDown={(ev) => onHandleDown(ev, grip.id)} style={{ cursor: grip.end ? 'crosshair' : 'nwse-resize' }}>
            <circle cx={hx} cy={hy} r={handle.hit} fill="transparent" />
            <line x1={ax} y1={ay} x2={hx} y2={hy} stroke="#1a73e8" strokeWidth={handle.r * 0.3} />
            <circle cx={hx} cy={hy} r={handle.r} fill="#fff" stroke="#1a73e8" strokeWidth={handle.r * 0.4} />
          </g>
        );
      })()}
      {/* パーツの番号の印（編集中だけ。販促物の一覧と同じ番号）。パーツの左下の角に置く（POP の表示名は、枠の上に出るので、上の角には、置かない。
          傾けたものは、枠の中心を軸に回した位置）。見えている範囲の外には、出さない */}
      {badges && badges.length > 0 && (() => {
        const r = badgeR ?? (handle?.r ?? 6 * k) * 1.6;
        const b = view ?? box;
        return (
          <g data-noexport="1" data-testid="promo-badges" fontFamily={FONT} style={{ pointerEvents: 'none' }}>
            {badges.map((bd) => {
              const it = model.items.find((i) => i.id === bd.id);
              if (!it) return null;
              const t = (drawAngle(it.angle) * Math.PI) / 180, c = Math.cos(t), sn = Math.sin(t);
              const cx = it.x + it.w / 2, cy = it.y + it.h / 2;
              const x = Math.max(b.x + r, Math.min(b.x + b.w - r, cx - (it.w / 2) * c - (it.h / 2) * sn));
              const y = Math.max(b.y + r, Math.min(b.y + b.h - r, cy - (it.w / 2) * sn + (it.h / 2) * c));
              return (
                <g key={bd.id} data-badge={bd.id}>
                  <circle cx={n2(x)} cy={n2(y)} r={n2(r)} fill="#c2185b" stroke="#ffffff" strokeWidth={n2(r * 0.18)} />
                  <text x={n2(x)} y={n2(y + r * 0.37)} textAnchor="middle" fontSize={n2(r * (bd.text.length > 1 ? 0.95 : 1.15))} fontWeight={700} fill="#ffffff">{bd.text}</text>
                </g>
              );
            })}
          </g>
        );
      })()}
      {/* 位置をロックしているものの、鍵の印（Version 7.5。編集中だけ）。右上の角に置く（傾けたものは、枠の中心を軸に回した位置）。見えている範囲の外には、出さない。
          押した合図は、受けない（下にある本体が、受ける） */}
      {locks && locks.length > 0 && (() => {
        const r = lockR ?? (handle?.r ?? 6 * k) * 1.3;
        const b = view ?? box;
        const at = (g: { x: number; y: number; w: number; h: number }, deg: number) => {
          const t = (deg * Math.PI) / 180, c = Math.cos(t), sn = Math.sin(t);
          const cx = g.x + g.w / 2, cy = g.y + g.h / 2;
          return {
            x: Math.max(b.x + r, Math.min(b.x + b.w - r, cx + (g.w / 2) * c + (g.h / 2) * sn)),
            y: Math.max(b.y + r, Math.min(b.y + b.h - r, cy + (g.w / 2) * sn - (g.h / 2) * c)),
          };
        };
        const ids = new Set(locks);
        const spots = [
          ...model.env.filter((e) => ids.has(e.id)).map((e) => ({ id: e.id, ...at(e, envDrawAngle(e)) })),
          ...model.items.filter((i) => ids.has(i.id)).map((i) => ({ id: i.id, ...at(i, drawAngle(i.angle)) })),
        ];
        return (
          <g data-noexport="1" data-testid="lock-badges" style={{ pointerEvents: 'none' }}>
            {spots.map(({ id, x, y }) => (
              <g key={id} data-lock={id}>
                <circle cx={n2(x)} cy={n2(y)} r={n2(r)} fill="#ffffff" stroke="#5f6368" strokeWidth={n2(r * 0.16)} />
                <path d={`M${n2(x - r * 0.26)} ${n2(y - r * 0.02)} v${n2(-r * 0.2)} a${n2(r * 0.26)} ${n2(r * 0.26)} 0 0 1 ${n2(r * 0.52)} 0 v${n2(r * 0.2)}`} fill="none" stroke="#3c4043" strokeWidth={n2(r * 0.17)} />
                <rect x={n2(x - r * 0.42)} y={n2(y - r * 0.04)} width={n2(r * 0.84)} height={n2(r * 0.56)} rx={n2(r * 0.1)} fill="#3c4043" />
              </g>
            ))}
          </g>
        );
      })()}
      {/* 縮尺を合わせるために指した点（編集中だけ。いちばん上に描く） */}
      {marks && marks.length > 0 && (() => {
        const r = (handle?.r ?? 6) * 1.1;
        return (
          <g data-noexport="1" data-testid="bg-marks" style={{ pointerEvents: 'none' }}>
            {marks.length === 2 && <line x1={marks[0].x} y1={marks[0].y} x2={marks[1].x} y2={marks[1].y} stroke="#d93025" strokeWidth={r * 0.3} strokeDasharray={`${r} ${r * 0.6}`} />}
            {marks.map((m, i) => (
              <g key={i}>
                <circle cx={m.x} cy={m.y} r={r} fill="#fff" fillOpacity={0.7} stroke="#d93025" strokeWidth={r * 0.3} />
                <path d={`M${m.x - r * 1.6} ${m.y} H${m.x + r * 1.6} M${m.x} ${m.y - r * 1.6} V${m.y + r * 1.6}`} stroke="#d93025" strokeWidth={r * 0.18} />
              </g>
            ))}
          </g>
        );
      })()}
    </svg>
  );
});

export default LayoutSvg;
