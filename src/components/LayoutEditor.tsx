// ブースレイアウトエディタ。
// - 左の表の ［−］［＋］ で定型パーツを増減（個数はそのまま試算に連動）
// - 置いたパーツ／周辺環境はドラッグで位置調整。矢印キーで微調整、Delete で削除、Ctrl+Z で元に戻す
//   （Delete は選択枠のとおりに消す＝グループを選んでいればグループごと。1 台だけ消すのは左の「削除」ボタン。作業ログ D-17）
// - mode='template' は会場マスタの雛形編集用（周辺環境のみ）
// - 図の拡大表示（Version 6.1）: 図の上の「＋」「−」、2 本の指、Ctrl＋ホイール。拡大している間は、図の何もない所をドラッグすると表示が動く。
//   図の上で起きた操作は、すべて図のもの（パーツの移動・表示の移動・拡大）として扱い、ページのスクロールとは取り合わない。
//   指で、図の何もない所（動かせるもの以外の、図のどこでも）をなぞったときだけ、表示が端まで動いた残り（拡大していなければ全部）を、ページのスクロールに回す。
//   指では、周辺環境は、選んであるものだけを動かす（通路・会場区画は、図のほとんどを覆う。なぞるたびに動くと、ページを送れず、雛形もずれる）
// - 版の表示と PDF 出力は、図の内容の指紋（domain/figure.ts）で決める。出力後に、エディタの外（案件名・会場名・会期・
//   パーツマスタ）で図が変わった場合は、次の版（未出力）として表示し、次に出力した時点でその版として記録する（作業ログ D-21）
import { ChangeEvent, KeyboardEvent, PointerEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { countParts } from '../domain/calc';
import { FigureContext, Fingerprint, SECTION_LABEL, figureModel, figureState, fingerprint, issue, pdfFileName, pngFileName } from '../domain/figure';
import {
  DEFAULT_CAPTION, DIMENSION_LABEL, DIMENSION_STATUSES,
  addComposite, addEnv, addPart, applyTemplate, bbox, bumpIfIssued, defaultFinish, dragSet, duplicateEnv, duplicateItems, emptyLayout, isEventEnv, itemSize,
  moveEnv, moveItems, moveZoneWithContents, nextVersion, removeEnv, removeItems, removeLastPart, resizeEnv, rotateItem, rotateItems, undoTo, ungroup, updateEnv,
  updateItem, venueEnv, zoneContents,
} from '../domain/layout';
import type { ZoneContents } from '../domain/layout';
import {
  applyLayoutImport, buildLayoutFile, buildTemplateFile, differentVenueName, factsFromFile, fileSummary, layoutFileName, mergeFacts, parseLayoutFile,
  planLayoutImport, templateFromFile,
} from '../domain/layoutFile';
import { localDate } from '../domain/util';
import { MAX_ZOOM, View, fitTo, panBy, pinch, viewBoxOf, zoomBy, zoomPercent } from '../domain/view';
import { canShareFile, downloadBlob, readTextFile, shareFile } from '../export/download';
import { downloadSvgAsPdf, downloadSvgAsPng } from '../export/pdf';
import { Composite, DimensionStatus, EnvElement, EnvKind, Finish, Layout, PartType, VenueFact, Warning } from '../types';
import Grid, { Col, n0 } from './Grid';
import LayoutSvg, { figureBox } from './LayoutSvg';
import NumInput from './NumInput';

/** 会場のもの（雛形に保存される） */
const VENUE_KINDS: { kind: EnvKind; label: string }[] = [
  { kind: 'booth', label: '会場区画' },
  { kind: 'passage', label: '通路' },
  { kind: 'shop', label: '周辺店舗' },
  { kind: 'entrance', label: '入口' },
  { kind: 'wall', label: '壁・扉' },
  { kind: 'stairs', label: '階段' },
  { kind: 'text', label: '文字' },
  { kind: 'pillar', label: '柱' },
  { kind: 'power', label: '電源' },
  { kind: 'nogo', label: '設置不可' },
];
/** この案件のもの（雛形には保存されない。雛形を読み込み直しても残る） */
const EVENT_KINDS: { kind: EnvKind; label: string }[] = [
  { kind: 'zone', label: '区画' },
  { kind: 'flow', label: '動線' },
];
const KIND_LABEL = Object.fromEntries([...VENUE_KINDS, { kind: 'zone', label: '区画（コンテンツ）' }, { kind: 'flow', label: '動線' }].map((k) => [k.kind, k.label]));
/** 読み込めるレイアウトファイルの大きさ（これより大きいものは、読む前に断る。ふつうのファイルは数十 KB） */
const MAX_FILE_BYTES = 2 * 1024 * 1024;

/** レイアウトの変更と一緒に、同じ 1 回の更新で入れるもの */
export interface LayoutChangeExtra {
  /** 雛形のファイルにあった会場情報（template モード）。受け取った側が、いまの会場情報に足す */
  addFacts?: VenueFact[];
}
const TONE_OPTIONS = [{ value: 'gray', label: 'グレー' }, { value: 'purple', label: '紫' }, { value: 'green', label: '緑' }, { value: 'orange', label: '橙/茶' },
  { value: 'blue', label: '青' }, { value: 'pink', label: 'ピンク' }, { value: 'yellow', label: '黄' }];
const DIR_OPTIONS = [{ value: 'left', label: '←' }, { value: 'right', label: '→' }, { value: 'up', label: '↑' }, { value: 'down', label: '↓' }];
/** 色を選べる種別・補足を書ける種別・矢印の向きを持つ種別 */
const HAS_TONE = new Set<EnvKind>(['shop', 'text', 'zone', 'flow', 'wall']);
const HAS_SUB = new Set<EnvKind>(['shop', 'zone']);
const HAS_DIR = new Set<EnvKind>(['entrance', 'flow']);
/** ボタン 1 回で変える倍率 */
const ZOOM_STEP = 1.5;
/**
 * 指・ペンで触れたときに、「動かした」とみなすまでの遊び（画面の px）。これより小さい動きは、触れただけ（選ぶ・選択を外す）として扱う。
 * （指は、触れただけでも数 px 動く。拡大していない図では、1px が数 cm に当たるので、遊びが無いと、選ぶたびにパーツがずれる）
 */
const TOUCH_SLOP = 8;
/** マウスで、表示の移動を始めるまでの遊び（px） */
const MOUSE_SLOP = 4;
/** マウスの左ボタン・指・ペン（右クリックなどでは、図の操作を始めない。離した合図が届かずに、操作が残るのを避ける） */
const primaryButton = (ev: PointerEvent) => ev.pointerType !== 'mouse' || ev.button === 0;

interface Props {
  mode: 'project' | 'template';
  layout: Layout;
  /**
   * レイアウトの変更。extra があれば、同じ 1 回の更新で一緒に入れる
   * （別々に更新すると、「この端末だけのデータ」では、後の更新が前の更新を消してしまう）。
   */
  onChange: (l: Layout, extra?: LayoutChangeExtra) => void;
  partTypes: PartType[];
  composites: Composite[];
  /** タイトルの材料（project モード） */
  projectName?: string;
  venueName?: string;
  /** 会場の、日報での別名。ファイルを読み込むときに、ファイルの会場名と見比べるためだけに使う（図・ファイルには出さない） */
  venueAliases?: string[];
  /** 会期（project モード）。図のタイトルの下と、PDF のファイル名に入る */
  startDate?: string;
  endDate?: string;
  warnings?: Warning[];
  /** 会場雛形の周辺環境を読み込み直す（project モード） */
  onReloadTemplate?: () => void;
  /** いまの周辺環境を会場雛形として保存する（project モード） */
  onSaveAsTemplate?: () => void;
  /**
   * PDF を出力したことの記録（project モード）。「版 version として、指紋 fp の図を、issuedAt に出力した」。
   * 受け取った側は、**その時点の最新のレイアウト**に記録を足す（出力の処理中に届いた変更を消さないため）。
   * 未指定なら、押した時点のレイアウトに記録して onChange で返す。
   */
  onIssue?: (version: number, fp: Fingerprint, issuedAt: string) => void;
  /** レイアウトのファイルを読み込んだときに、パーツマスタに無いパーツを足す（project モード） */
  onAddPartTypes?: (parts: PartType[]) => void;
  /**
   * 会場情報（template モード）。雛形のファイルに入れる。渡されていれば、雛形のファイルを読み込むときに、
   * ファイルの会場情報を onChange の extra.addFacts で返す（いまの会場情報に足すのは、受け取った側）。
   */
  facts?: VenueFact[];
  /**
   * この図が、この画面の操作によらずに入れ替わった回数（共有データのときだけ。store/sharedSession.ts の foreign）。
   * 数えるのは、ほかの端末（ほかの画面）の変更が届いたときと、前回の残り（送る前に閉じられた画面の変更）を引き取った・反映せずに外したとき。
   * 増えたら、入れ替わる前の図をもとにした操作をやめる:「元に戻す」の履歴を捨て、動かしかけの移動を取り消す。
   * 図は、全体で 1 つの項目として保存されるので、前の図に戻す・前の図をもとにした移動を確定すると、届いた変更が丸ごと消える。
   */
  foreign?: number;
}

type Sel = { type: 'item'; ids: string[]; primary: string } | { type: 'env'; id: string } | null;

export default function LayoutEditor({
  mode, layout, onChange, partTypes, composites, projectName = '', venueName = '', venueAliases, startDate = '', endDate = '', warnings = [],
  onReloadTemplate, onSaveAsTemplate, onIssue, onAddPartTypes, facts, foreign = 0,
}: Props) {
  const [layer, setLayer] = useState<'parts' | 'env'>(mode === 'template' ? 'env' : 'parts');
  const [grid, setGrid] = useState(5);
  const [sel, setSel] = useState<Sel>(null);
  const [draft, setDraft] = useState<Layout | null>(null);
  const [busy, setBusy] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  // 図の拡大表示（null＝全体）。画面の表示だけのもので、保存しない
  const [view, setView] = useState<View | null>(null);
  // 上部のツールバーが画面に見えているか。見えていない間は、図の近く（画面の右下）に「元に戻す」を固定で出す
  // （図は縦に長く、スマホでは、図を操作するたびにツールバーまで戻らないと元に戻せなかったため。Issue #87）
  const barRef = useRef<HTMLDivElement>(null);
  const [barVisible, setBarVisible] = useState(true);
  useEffect(() => {
    const el = barRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    // 上から 90px（画面上部に固定している見出しと帯の高さ）の下に隠れている間も「見えていない」とみなす
    const io = new IntersectionObserver(([e]) => setBarVisible(e.isIntersecting), { rootMargin: '-90px 0px 0px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const drag = useRef<{
    /** 押している指（ポインタ）。ほかの指・ボタンの動きでは、動かさない */
    id: number;
    /** 押した位置（画面上） */
    cx: number; cy: number;
    /** 押した位置を図面座標に直したもの・動かす元のレイアウト。どちらも最初に動いた時点で確定する */
    origin: { x: number; y: number } | null; base: Layout | null;
    moved: boolean;
    /** 指・ペンで押した（少し動くまでは、動かさない） */
    coarse: boolean;
    /** 押す前の選択。2 本目の指が来て、拡大・縮小に切り替えたときに、戻す */
    prevSel: Sel;
  } | null>(null);
  const history = useRef<Layout[]>([]);

  const shown = draft ?? layout;
  const counts = useMemo(() => countParts(shown), [shown]);

  // ── 図に描く内容と、版の状態 ──
  // 版の状態は、確定している内容（ドラッグ中の仮の位置ではなく）の指紋で決める
  const ctx: FigureContext = useMemo(
    () => ({ mode, projectName, venueName, startDate, endDate }), [mode, projectName, venueName, startDate, endDate],
  );
  const committed = useMemo(() => figureModel(layout, partTypes, ctx), [layout, partTypes, ctx]);
  const model = useMemo(() => (draft ? figureModel(draft, partTypes, ctx) : committed), [draft, committed, partTypes, ctx]);
  const fp = useMemo(() => fingerprint(committed), [committed]);
  const state = useMemo(() => figureState(layout, fp), [layout, fp]);
  // 図の全体の枠と、いま見えている範囲。拡大していなければ、見えている範囲＝全体
  const full = useMemo(() => figureBox(model), [model]);
  const vb = useMemo(() => viewBoxOf(full, view), [full, view]);
  const fullRef = useRef(full); fullRef.current = full;
  const viewRef = useRef(view); viewRef.current = view;
  /** 表示を変える。続けて届く合図（ホイール・指の動き）が、描き直しを待たずに、直前の結果から続けられるよう、控えもその場で書き換える */
  const applyView = (v: View | null) => { viewRef.current = v; setView(v); };
  /** 新しく置くものの位置。拡大している間は、見えている範囲の中心（置いたものが、画面の外に出ないように） */
  const spawnAt = view ? { x: vb.x + vb.w / 2, y: vb.y + vb.h / 2, spread: Math.min(vb.w, vb.h) / 4 } : undefined;
  // 図に入れる作成日。開いたまま日付が変わっても追従する（図に描いた日付と、出力の記録の日付を、必ず同じ値にする）
  const [today, setToday] = useState(() => localDate());
  useEffect(() => {
    const t = setInterval(() => setToday(localDate()), 30000);
    return () => clearInterval(t);
  }, []);
  /** 図の右上に入れる日付。出力済みで図が変わっていない版は、最初に出力した日（同じ版の PDF は日付まで同じになる） */
  const stampDate = state.status === 'issued' && state.issuedAt ? state.issuedAt : today;

  // 待ったあと（ファイルを読む間など）で使う値・関数は、いちばん新しい描画のものを使う。
  // 古い描画の関数は、その時点の一覧（会場・パーツマスタ）から次の一覧を作るので、待つ間に届いた変更（共有データ）を、古い一覧で上書きしてしまう
  const live = useRef({ layout, partTypes, facts, busy, onChange, onAddPartTypes });
  live.current = { layout, partTypes, facts, busy, onChange, onAddPartTypes };

  /**
   * 確定した変更。発行済みの版なら次の版へ繰り上げ、Undo 履歴に積む。
   * base は、変更する前のレイアウト（ふつうは、いま表示しているもの。ファイルの読み込みのように、待ったあとで確定するときは、
   * 待ち終えた時点の最新のものを渡す）。
   */
  // 区画を、中身ごと続けて動かす間は、初めに中にあったものだけを動かす（下の moveEnvSel）。その中身の控え。
  // 区画の移動を確定する間は、持ち続ける。ほかの変更の確定・「元に戻す」・ほかの端末から届いた変更・選択の変更があったら、捨てる（次に動かすときに、決め直す）。
  // （控えが、いまのレイアウトに当てはまるかを、レイアウトそのものを見比べて見分ける方法は、共有データでは使えない。
  //   保存のたびに、同じ内容の、別の入れ物に作り直されるので、続けて動かしていても、毎回、決め直してしまう）
  const zoneKeep = useRef<{ id: string; contents: ZoneContents } | null>(null);
  if (zoneKeep.current && !(sel?.type === 'env' && sel.id === zoneKeep.current.id)) zoneKeep.current = null;
  /**
   * keepZone は、区画の移動のとき（区画の中身の控えを、残す）。
   */
  const commit = (next: Layout, extra?: LayoutChangeExtra, base: Layout = layout, keepZone = false) => {
    // PDF 出力の処理中は編集を受け付けない（出力した図と「出力済み」の記録がずれないようにする）
    if (busy || next === base) return;
    const out = mode === 'project' ? bumpIfIssued(next) : next;
    if (!keepZone) zoneKeep.current = null;
    history.current = [...history.current.slice(-49), base];
    live.current.onChange(out, extra);
  };
  const undo = () => {
    if (busy) return;
    const prev = history.current.pop();
    if (!prev) return;
    zoneKeep.current = null;
    // 図面の内容だけを戻す。出力の記録は消さず、版番号は undoTo が決める（同じ版番号で違う図を出さないため）
    onChange(mode === 'project' ? undoTo(layout, prev) : prev);
    setSel(null);
  };

  // ── ほかの端末（ほかの画面）の変更で、この図が入れ替わった（共有データ） ──
  // 入れ替わる前の図をもとにした操作を、やめる。確定すると、届いた変更が消えるもの:
  //   - 「元に戻す」: 履歴にあるのは、変更の前の図の全体。届く前の図に戻すと、届いた変更も戻ってしまう → 履歴を捨てる（届いた変更より前には、戻せない）
  //   - 動かしている途中の移動: 動かし始めたときの図をもとに、離したときに確定する → 取り消す（パーツは、元の位置に戻る。もう一度動かせば、届いた図に重ねて確定する）
  // 何をやめたかを、図のそばに出す（やめたものが無ければ、何も出さない）
  const [foreignNote, setForeignNote] = useState<{ history: boolean; drag: boolean } | null>(null);
  const seenForeign = useRef(foreign);
  useLayoutEffect(() => {
    if (foreign === seenForeign.current) return;
    seenForeign.current = foreign;
    const hadHistory = history.current.length > 0;
    const moving = !!drag.current?.moved;
    history.current = [];
    zoneKeep.current = null;
    if (moving) { drag.current = null; setDraft(null); }
    if (hadHistory || moving) setForeignNote((n) => ({ history: hadHistory || !!n?.history, drag: moving || !!n?.drag }));
  }, [foreign]);

  // 選択中のものが消えたら選択を外す
  useEffect(() => {
    if (sel?.type === 'item' && !layout.items.some((i) => i.id === sel.primary)) setSel(null);
    if (sel?.type === 'env' && !layout.env.some((e) => e.id === sel.id)) setSel(null);
  }, [layout, sel]);
  // 複製したものに、選択を移す。複製がレイアウトに入ってから選ぶ（入る前に選ぶと、すぐ上の「消えたら外す」で外れてしまう）
  const wantSel = useRef<Sel>(null);
  useEffect(() => {
    const w = wantSel.current;
    if (!w) return;
    const there = w.type === 'item' ? layout.items.some((i) => i.id === w.primary) : layout.env.some((e) => e.id === w.id);
    if (there) { wantSel.current = null; setSel(w); }
  }, [layout]);

  // 区画を動かすときに、中のパーツ・動線も一緒に動かすか（寸法が分かって、区画の位置を直すときのため）。画面の表示だけの設定で、保存しない
  const [withContents, setWithContents] = useState(true);
  /**
   * 周辺環境を動かす。区画は、設定に応じて、中身ごと動かす（ドラッグ・矢印キー・微調整のボタンで、同じ決まり）。
   * 中身は、その区画を動かし始めたときに中にあったもの。続けて動かす間は、決め直さない（少しずつ動かしていく途中で、通り道にあるものを巻き込まない）。
   */
  const moveEnvSel = (base: Layout, id: string, dx: number, dy: number, g: number): Layout => {
    if (!withContents || base.env.find((e) => e.id === id)?.kind !== 'zone') return moveEnv(base, id, dx, dy, g);
    const k = zoneKeep.current;
    const keep = k && k.id === id ? k : { id, contents: zoneContents(base, id, partTypes) };
    zoneKeep.current = keep;
    return moveZoneWithContents(base, id, dx, dy, partTypes, g, keep.contents);
  };

  // ── ドラッグ ──
  /** 画面上の点を、いまの図の位置・縮尺で図面座標（cm）に直す */
  const toSvg = (clientX: number, clientY: number) => {
    const m = svgRef.current?.getScreenCTM();
    if (!m) return { x: 0, y: 0 };
    const p = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  };
  // 図に触れている指（ポインタ）。2 本になったら、拡大・縮小に切り替える。数えるのは 2 本まで
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ view: View | null; dist: number; mid: { x: number; y: number } } | null>(null);
  /**
   * 図の何もない所（動かせるもの以外）を押してからの、表示の移動。動かさずに離したとき（タップ）は、tap を選ぶ（null は、選択の解除）。
   * coarse は、指・ペン（残りを、ページのスクロールに回す）。scrolled は、このなぞりで、ページを送ったか。
   */
  const panRef = useRef<{ id: number; cx: number; cy: number; view: View | null; scrollY: number; moved: boolean; scrolled: boolean; coarse: boolean; tap: Sel } | null>(null);
  /** 画面上の点を、図の左上を (0, 0)・右下を (1, 1) とした割合にする */
  const fracOf = (clientX: number, clientY: number) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r || r.width <= 0 || r.height <= 0) return { x: 0.5, y: 0.5 };
    return { x: (clientX - r.left) / r.width, y: (clientY - r.top) / r.height };
  };
  const twoFingers = () => {
    const [a, b] = [...pointers.current.values()];
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: fracOf((a.x + b.x) / 2, (a.y + b.y) / 2) };
  };
  /** 動かしかけのもの（パーツの移動・表示の移動）を、確定せずにやめる */
  const endGesture = () => {
    drag.current = null;
    panRef.current = null;
    setDraft(null);
  };
  /** 図の上で押した瞬間（パーツ・周辺環境・背景の、どの処理よりも先に呼ばれる） */
  const onCanvasDown = (ev: PointerEvent) => {
    if (!(ev.target instanceof Element) || !svgRef.current?.contains(ev.target) || !primaryButton(ev)) return;
    // 1 本目の指（マウス）なら、前の操作の残りは無いはず。離した合図を取りこぼしていても、ここで仕切り直す
    if (ev.isPrimary) { pointers.current.clear(); pinchRef.current = null; endGesture(); }
    // 3 本目からは、数えない（拡大・縮小は、初めの 2 本だけで行う。途中で指が入れ替わって、表示が飛ばないように）
    if (pointers.current.size >= 2) return;
    pointers.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    // 図の外で指を離しても、離した合図が届くようにする
    ev.target.setPointerCapture?.(ev.pointerId);
    if (pointers.current.size === 2) {
      // 2 本目の指: パーツの移動・表示の移動をやめて、拡大・縮小に切り替える（動かしかけたパーツは、元の位置に戻る）。
      // 1 本目の指がパーツに乗って、選択が変わっていたら、それも戻す（拡大のために置いた指で、選択を変えない）
      if (drag.current) setSel(drag.current.prevSel);
      endGesture();
      pinchRef.current = { view: viewRef.current, ...twoFingers() };
    }
  };
  const startDrag = (ev: PointerEvent, s: Sel) => {
    ev.stopPropagation();
    // 2 本目の指がパーツの上に乗っただけ（拡大・縮小の途中）・右クリックなどでは、始めない
    if (!primaryButton(ev) || pointers.current.size >= 2 || pinchRef.current) return;
    (ev.currentTarget as Element).setPointerCapture?.(ev.pointerId);
    // ここでは押した位置だけを覚える。図面上の起点と、動かす元のレイアウトは、最初に動いた時点で決める（onMove）。
    // 押した瞬間に決めてしまうと、押したことで起きる変化を取りこぼす:
    //   - 狭い画面では、パーツを選ぶと図の上の「選択中のパーツ」欄が伸びて図が下へ押され、その分だけパーツが飛ぶ
    //   - 図面サイズを打ちかけのまま図を押すと、その入力が確定する前のレイアウトを動かしてしまい、サイズの変更が消える
    drag.current = { id: ev.pointerId, cx: ev.clientX, cy: ev.clientY, origin: null, base: null, moved: false, coarse: ev.pointerType !== 'mouse', prevSel: sel };
    setSel(s);
  };
  /**
   * 動かせるもの以外を押した: 動かせば、表示の移動（指では、残りをページのスクロールに回す）。動かさずに離せば、tap を選ぶ（null は、選択の解除）。
   * マウスで、拡大していないときは、動かす表示が無いので、押した時点で選ぶ・外す（これまでと同じ）。
   */
  const startPan = (ev: PointerEvent, tap: Sel) => {
    if (!primaryButton(ev) || pointers.current.size >= 2 || pinchRef.current) return;
    const coarse = ev.pointerType !== 'mouse';
    if (!coarse && !viewRef.current) { setSel(tap); return; }
    panRef.current = { id: ev.pointerId, cx: ev.clientX, cy: ev.clientY, view: viewRef.current, scrollY: window.scrollY, moved: false, scrolled: false, coarse, tap };
  };
  const onItemDown = (ev: PointerEvent, id: string) => {
    if (layer !== 'parts') return;
    startDrag(ev, { type: 'item', ids: dragSet(layout, id), primary: id });
  };
  const onEnvDown = (ev: PointerEvent, id: string) => {
    if (layer !== 'env') return;
    // 指・ペンでは、選んである要素だけを動かす。選んでいない要素の上は、何もない所と同じに扱い（表示の移動・ページのスクロール）、
    // 動かさずに離したときに、その要素を選ぶ。通路・会場区画は、図のほとんどを覆うので、なぞるたびに動くと、ページを送れず、雛形もずれる
    if (ev.pointerType !== 'mouse' && !(sel?.type === 'env' && sel.id === id)) {
      ev.stopPropagation();
      startPan(ev, { type: 'env', id });
      return;
    }
    startDrag(ev, { type: 'env', id });
  };
  /** 図の、動かせるもの以外の所を押した（背景・タイトル・凡例・未確認事項など。図の中で、ほかの処理が受け取らなかったもの） */
  const onBackgroundDown = (ev: PointerEvent) => startPan(ev, null);
  const onMove = (ev: PointerEvent) => {
    const known = pointers.current.has(ev.pointerId);
    if (known) pointers.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    // 2 本の指: 拡大・縮小と、表示の移動
    const pin = pinchRef.current;
    if (pin) {
      if (known && pointers.current.size >= 2) applyView(pinch(fullRef.current, pin, twoFingers()));
      return;
    }
    // ボタンを押していないマウス（ペン）の動き: 離した合図を取りこぼしている（図の外でメニューが開いた、など）。押していないのに動かさない。
    // 見るのは、その操作を始めたポインタだけ（指で動かしている途中の、別のマウスの動きでは、やめない）
    const going = drag.current ?? panRef.current;
    if (going && going.id === ev.pointerId && ev.pointerType !== 'touch' && ev.buttons === 0) { endGesture(); return; }
    const pan = panRef.current;
    if (pan) {
      if (ev.pointerId !== pan.id) return;
      const dxPx = ev.clientX - pan.cx, dyPx = ev.clientY - pan.cy;
      if (!pan.moved && Math.hypot(dxPx, dyPx) < (pan.coarse ? TOUCH_SLOP : MOUSE_SLOP)) return;
      pan.moved = true;
      let rest = dyPx;                                  // 表示を動かしきれなかった分（画面の px）。ページのスクロールに回す
      const r = svgRef.current?.getBoundingClientRect();
      if (pan.view && r && r.width > 0) {
        const scale = fullRef.current.w / pan.view.z / r.width;          // 画面の 1px が、図面の何 cm か
        const next = panBy(fullRef.current, pan.view, -dxPx * scale, -dyPx * scale);
        applyView(next.view);
        rest = dyPx + next.moved.y / scale;
      }
      // 指でなぞったときだけ、残りをページのスクロールに回す（図の上をなぞっても、ページを送れるように）。マウスでは、ページを動かさない。
      // いちどページを送ったあとは、残りが 0 に戻ったときも、なぞり始めの位置へ戻す（送った分が残ると、図が、指からずれる）
      if (pan.coarse && (pan.scrolled || Math.abs(rest) >= 1)) {
        pan.scrolled = true;
        window.scrollTo(window.scrollX, pan.scrollY - rest);
      }
      return;
    }
    const d = drag.current;
    if (!d || !sel || ev.pointerId !== d.id) return;
    // 指では、少し動くまでは、動かさない（選ぶために触れただけで、位置がずれないように）
    if (!d.moved && d.coarse && Math.hypot(ev.clientX - d.cx, ev.clientY - d.cy) < TOUCH_SLOP) return;
    // 起点＝「押した位置」を、表示が落ち着いたいまの図の位置で図面座標に直したもの。
    // 以後は図面座標どうしの差で移動量を出すので、ドラッグ中にページをスクロールしてもパーツはカーソルに付いてくる
    d.origin ??= toSvg(d.cx, d.cy);
    const p = toSvg(ev.clientX, ev.clientY);
    const dx = p.x - d.origin.x, dy = p.y - d.origin.y;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    if (!d.moved) { d.moved = true; d.base = layout; }
    const base = d.base ?? layout;
    setDraft(sel.type === 'item'
      ? moveItems(base, sel.ids, dx, dy, partTypes, grid)
      : moveEnvSel(base, sel.id, dx, dy, grid));
  };
  const onUp = (ev: PointerEvent) => {
    // 図に触れていない指・ボタン（拡大の帯のボタンを押した・3 本目の指 など）の合図では、何もしない（ほかの指で動かしている途中のものを、確定しない）
    if (!pointers.current.delete(ev.pointerId)) return;
    if (pinchRef.current) {
      // 拡大・縮小の途中で 1 本離した: 残った指では、何も動かさない（離すまで待つ）
      if (pointers.current.size === 0) pinchRef.current = null;
      endGesture();
      return;
    }
    const pan = panRef.current;
    if (pan) {
      panRef.current = null;
      // 動かさずに離した（タップ）: 選ぶ・選択を外す。途中で取り消された（pointercancel）ときは、何もしない
      if (!pan.moved && ev.type !== 'pointercancel') setSel(pan.tap);
      return;
    }
    if (drag.current?.moved && draft) commit(draft, undefined, layout, sel?.type === 'env');
    drag.current = null;
    setDraft(null);
  };

  // ── 拡大・縮小（ボタン・Ctrl＋ホイール） ──
  /**
   * ボタン・ホイールで、表示を変える。表示の移動（なぞっている途中）は、やめる
   * （移動の起点が、変える前の表示なので、続けると、変えた表示が、次の動きで打ち消される）。
   */
  const changeView = (v: View | null) => { panRef.current = null; applyView(v); };
  const changeViewRef = useRef(changeView); changeViewRef.current = changeView;
  const zoom = (factor: number) => changeView(zoomBy(full, viewRef.current, factor));
  // 全体表示の間に届いた、小さなホイールの動きをためる（1 回分が小さいと、全体表示に丸められて、いつまでも拡大が始まらない。
  // トラックパッドの 2 本指・細かいホイールは、1 回の量が小さい）
  const wheelZ = useRef(1);
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return undefined;
    const onWheel = (e: WheelEvent) => {
      // そのままのホイールは、ページのスクロール。Ctrl（Mac は ⌘）を押しながらのときだけ、カーソルの位置を中心に拡大・縮小する
      // （トラックパッドの 2 本指のピンチも、Ctrl＋ホイールとして届く）
      if (!(e.ctrlKey || e.metaKey) || !(e.target instanceof Element) || !svgRef.current?.contains(e.target)) return;
      e.preventDefault();
      const cur = viewRef.current;
      const b = viewBoxOf(fullRef.current, cur);
      const f = fracOf(e.clientX, e.clientY);
      let factor = Math.exp(-e.deltaY * 0.0015);
      if (!cur) { wheelZ.current = Math.max(1, wheelZ.current * factor); factor = wheelZ.current; }
      const next = zoomBy(fullRef.current, cur, factor, { x: b.x + f.x * b.w, y: b.y + f.y * b.h });
      if (next) wheelZ.current = 1;
      changeViewRef.current(next);
    };
    // iPhone の Safari: 図の上の 2 本指で、ページ全体が拡大されるのを止める（図の拡大だけにする）
    const stop = (e: Event) => { if (e.target instanceof Element && svgRef.current?.contains(e.target)) e.preventDefault(); };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', stop);
    return () => { el.removeEventListener('wheel', onWheel); el.removeEventListener('gesturestart', stop); };
  }, []);

  const onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input,textarea,select')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
    if (!sel) return;
    const step = e.shiftKey ? 50 : Math.max(grid, 1);
    const delta: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step],
    };
    if (delta[e.key]) {
      e.preventDefault();
      const [dx, dy] = delta[e.key];
      if (sel.type === 'item') commit(moveItems(layout, sel.ids, dx, dy, partTypes, 0));
      else commit(moveEnvSel(layout, sel.id, dx, dy, 0), undefined, layout, true);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      // 選択枠のとおりに消す（グループを選んでいれば、グループごと）
      commit(sel.type === 'item' ? removeItems(layout, sel.ids) : removeEnv(layout, sel.id));
    }
  };

  // ── PDF・画像の出力 ──
  /** 直前に出力したファイル（端末の「共有」に渡すために、少しの間だけ持つ）。図に手を入れたら消す */
  const [exported, setExported] = useState<{ name: string; blob: Blob; shareable: boolean } | null>(null);
  // 指紋は、出力の記録を足しただけでは変わらない（図が同じなら同じ値）。値で比べる（作り直されるたびに消さないため）
  const fpKey = useMemo(() => JSON.stringify(fp), [fp]);
  useEffect(() => { setExported(null); }, [fpKey]);
  const exportFigure = async (kind: 'pdf' | 'png') => {
    if (!svgRef.current) return;
    setBusy(true);
    setSel(null);
    // 押した時点で図に描かれている版・内容（指紋）・日付を覚えておき、出力が終わったら、そのとおりに記録する
    const printed = { version: state.version, fp, date: stampDate };
    try {
      // 選択枠・補助グリッドは、出力の処理が取り除く（export/pdf.ts。画面の描き直しを待たない）
      const name = kind === 'pdf' ? pdfFileName(ctx, printed.version) : pngFileName(ctx, printed.version);
      const blob = kind === 'pdf' ? await downloadSvgAsPdf(svgRef.current, name) : await downloadSvgAsPng(svgRef.current, name);
      // 図に表示していた版を、図の内容の指紋つきで「出力済み」にする。以後、図が変われば次の版になる（PDF でも画像でも同じ）
      if (mode === 'project') {
        if (onIssue) onIssue(printed.version, printed.fp, printed.date);
        else onChange(issue(layout, printed.fp, printed.date));
      }
      setExported({ name, blob, shareable: canShareFile(blob, name) });
    } catch (err) {
      alert(err instanceof Error ? err.message : `${kind === 'pdf' ? 'PDF' : '画像'}の出力に失敗しました`);
    } finally {
      setBusy(false);
    }
  };
  const exportPdf = () => exportFigure('pdf');
  const share = async () => {
    if (!exported) return;
    try { await shareFile(exported.blob, exported.name); } catch { alert('共有を開けませんでした。ダウンロードしたファイルを使ってください。'); }
  };

  // ── 提出用の体裁（凡例・制作表記・寸法の確認状況） ──
  const finish = layout.finish;
  const setFinish = (patch: Partial<Finish>) => { if (finish) commit({ ...layout, finish: { ...finish, ...patch } }); };
  /** 体裁を有効にする。体裁なしの頃の決まり文句の注記（「縮尺なし…」）は、寸法の確認状況と重なるので外す */
  const enableFinish = () => commit({ ...layout, caption: layout.caption === DEFAULT_CAPTION ? '' : layout.caption, finish: defaultFinish() });

  // ── ファイルでの受け渡し（雛形・レイアウト） ──
  const fileRef = useRef<HTMLInputElement>(null);
  const exportFile = () => {
    const file = mode === 'template'
      ? buildTemplateFile({ name: venueName, template: layout, facts })
      : buildLayoutFile(venueName, layout, partTypes);
    downloadBlob(new Blob([JSON.stringify(file, null, 1)], { type: 'application/json' }), layoutFileName(file.kind, mode === 'template' ? venueName : [projectName, venueName].filter(Boolean).join('_')));
  };
  const importFile = async (ev: ChangeEvent<HTMLInputElement>) => {
    const picked = ev.target.files?.[0];
    ev.target.value = '';                                   // 同じファイルを続けて選べるようにする
    if (!picked || busy) return;
    if (picked.size > MAX_FILE_BYTES) { alert('ファイルが大きすぎます（2MB まで）。このアプリで書き出したレイアウトファイルを選んでください。'); return; }
    let text: string;
    try { text = await readTextFile(picked); } catch { alert('ファイルを読み込めませんでした。'); return; }
    const res = parseLayoutFile(text);
    if (!res.ok) { alert(res.message); return; }
    // ここから下は、ファイルを読み終えた時点の最新の内容に対して行う（読む間に届いた変更を、消さない）
    const now = live.current;
    if (now.busy) return;
    const cur = now.layout;
    const n = fileSummary(res.file);
    // ファイルの会場名が、読み込み先の会場（の名前・別名）と違うときは、先頭で知らせる（別の会場のファイルを、取り違えて読み込まないように）
    const from = `${differentVenueName(res.file.name, { name: venueName, reportNames: venueAliases })
      ? `⚠ ファイルの会場名は「${res.file.name}」で、読み込み先の会場「${venueName}」と違います。別の会場のファイルではないか、確かめてください。\n\n` : ''}${res.file.name ? `「${res.file.name}」の` : ''}`;
    if (mode === 'template') {
      // 会場情報は、いまの行に足す（同じ内容の行は足さない。いまの行は、消さない）
      const incoming = now.facts ? factsFromFile(res.file) : [];
      const added = now.facts ? mergeFacts(now.facts, incoming).length - now.facts.length : 0;
      const extra = [n.zones + n.items > 0 ? `ファイルにある区画・動線・パーツ（${n.zones + n.items} 個）は、雛形には入れません。` : '',
        added > 0 ? `ファイルの会場情報 ${added} 件を、いまの会場情報に足します（いまの行は消しません）。足した会場情報は「元に戻す」では戻りません。不要なら、下の「会場情報」の表で消してください。` : '',
      ].filter(Boolean).join('\n');
      if (!window.confirm(`${from}ファイルを、会場「${venueName || '（名称未設定）'}」の雛形として読み込みます。\nいまの雛形（周辺環境・図面サイズ・未確認事項・寸法の確認状況）は、ファイルの内容に置き換わります。会場名・会場費・別名は変わりません。${extra ? `\n\n${extra}` : ''}\n\nよろしいですか？（雛形は「元に戻す」で戻せます）`)) return;
      // 雛形と会場情報を、1 回の更新で入れる
      commit(templateFromFile(res.file, cur), added > 0 ? { addFacts: incoming } : undefined, cur);
      setSel(null);
      return;
    }
    if (res.file.kind === 'venue-template') {
      // 会場の雛形のファイルを、案件に読み込む:「会場雛形を読み込み直す」と同じ扱いにする
      // （会場のものだけを置き換える。パーツ・区画・動線・未確認事項は残す。レイアウトとして読み込むと、パーツがすべて消えてしまう）
      const tpl = templateFromFile(res.file, emptyLayout());
      if (!window.confirm(`${from}会場の雛形のファイルを、この案件に読み込みます。\n周辺環境のうち会場のもの（いま ${venueEnv(cur.env).length} 個）・図面サイズ・寸法の確認状況が、ファイルの内容（周辺環境 ${n.venueEnv} 個）に置き換わります。\nパーツ（${cur.items.length} 個）と、この案件の区画・動線（${cur.env.filter((e) => isEventEnv(e.kind)).length} 個）は、そのまま残ります。未確認事項は、ファイルにあって、この案件に無い行だけを足します。\n\nよろしいですか？（「元に戻す」で戻せます）`)) return;
      commit(applyTemplate(cur, tpl), undefined, cur);
      setSel(null);
      return;
    }
    const plan = planLayoutImport(res.file, now.partTypes);
    const parts = plan.newParts.length > 0
      ? `\n\nパーツマスタに無いパーツ ${plan.newParts.length} 種類（${plan.newParts.slice(0, 4).map((x) => x.name).join('、')}${plan.newParts.length > 4 ? ' ほか' : ''}）を、単価 0 円で足します（名称は、表示名と寸法から付けます。パーツマスタで直せます）。`
      : '';
    if (!window.confirm(`${from}ファイルを、この案件のレイアウトとして読み込みます。\nいまの配置（周辺環境 ${cur.env.length} 個・パーツ ${cur.items.length} 個）は、ファイルの内容（周辺環境 ${n.venueEnv + n.zones} 個・パーツ ${n.items} 個）に置き換わります。\n図面サイズ・タイトル下の注記・未確認事項・提出用の体裁（寸法の確認状況を含む）も、ファイルの内容になります。${parts}\n\nよろしいですか？（配置は「元に戻す」で戻せます。足したパーツは、パーツマスタに残ります）`)) return;
    if (plan.newParts.length > 0) now.onAddPartTypes?.(plan.newParts);
    commit(applyLayoutImport(cur, plan), undefined, cur);
    setSel(null);
  };
  /** 版の状態の説明（ツールバー） */
  const versionNote = (): string => {
    if (state.status === 'issued') return `（出力済み・編集すると V${nextVersion(layout)} になります）`;
    if (state.status === 'draft') return '（未出力）';
    const s = state.since!;
    return s.changed
      ? `（未出力：V${s.version} の出力後に「${s.changed.map((x) => SECTION_LABEL[x]).join('」「')}」が変わりました）`
      : `（未出力：V${s.version} は以前の版のアプリで出力したため、次は V${state.version} として出力します）`;
  };

  /** 図面サイズの確定（最小 100cm）。空欄は取り消し扱い。値が変わらなければ何もしない（履歴や版を無駄に進めない） */
  const setSize = (key: 'width' | 'height', v: string) => {
    if (v.trim() === '') return;
    const n = Math.max(100, n0(v));
    if (Number.isFinite(n) && n !== layout[key]) commit({ ...layout, [key]: n });
  };

  const selItem = sel?.type === 'item' ? layout.items.find((i) => i.id === sel.primary) : undefined;
  const selGroup = selItem?.groupId ? layout.groups.find((g) => g.id === selItem.groupId) : undefined;
  const partWarn = (id: string) => warnings.find((w) => w.target === `part:${id}`)?.message;
  const layoutWarnings = warnings.filter((w) => /^(part|item|layout):/.test(w.target));

  // ── 選択中のもの（パーツ・周辺環境）への操作: 微調整・回転・複製・大きさ（スマホで、数値を打たずに済むように） ──
  const selEnv = sel?.type === 'env' ? layout.env.find((e) => e.id === sel.id) : undefined;
  /** 1 回で動かす量（cm）＝吸着の設定。吸着なしのときは 1cm */
  const step = Math.max(grid, 1);
  const nudge = (dx: number, dy: number) => {
    if (!sel) return;
    if (sel.type === 'item') commit(moveItems(layout, sel.ids, dx * step, dy * step, partTypes, 0));
    else commit(moveEnvSel(layout, sel.id, dx * step, dy * step, 0), undefined, layout, true);
  };
  /** 選んだ区画の中にあるもの（パーツ・動線など）。「一緒に動かす」の欄に、数を出す。続けて動かしている間は、初めに中にあったもの */
  const inZone = selEnv?.kind === 'zone'
    ? (zoneKeep.current?.id === selEnv.id ? zoneKeep.current.contents : zoneContents(layout, selEnv.id, partTypes)) : null;
  const duplicate = () => {
    if (!sel || busy) return;
    if (sel.type === 'item') {
      const r = duplicateItems(layout, sel.ids, partTypes);
      if (r.ids.length === 0) return;
      // 複製は、元のパーツと同じ並び順で返る。元の「選んでいた 1 台」に当たる複製を、選んでいる 1 台にする（表示名・1 台の回転・削除の対象が、ずれないように）
      const k = layout.items.filter((i) => sel.ids.includes(i.id)).findIndex((i) => i.id === sel.primary);
      wantSel.current = { type: 'item', ids: r.ids, primary: r.ids[k >= 0 ? k : 0] };
      commit(r.layout);
    } else {
      const r = duplicateEnv(layout, sel.id);
      if (!r.id) return;
      wantSel.current = { type: 'env', id: r.id };
      commit(r.layout);
    }
  };
  /** 選択中のものの範囲（「選択を拡大」に使う） */
  const selBox = sel?.type === 'item'
    ? (() => { const its = layout.items.filter((i) => sel.ids.includes(i.id)); return its.length > 0 ? bbox(its, partTypes) : null; })()
    : selEnv ? { x: selEnv.x, y: selEnv.y, w: selEnv.w, h: selEnv.h } : null;
  /** グループを回せるか（回した形が、図面に入らないときは、回さない＝同じレイアウトが返る） */
  const canRotateGroup = !!selGroup && sel?.type === 'item' && rotateItems(layout, sel.ids, partTypes) !== layout;
  const nudgePad = (
    <div className="nudge" data-testid="nudge">
      <span className="nudge__label">微調整（{step}cm ずつ。吸着の設定と同じ）</span>
      <button onClick={() => nudge(-1, 0)} aria-label="左へ動かす">←</button>
      <button onClick={() => nudge(0, -1)} aria-label="上へ動かす">↑</button>
      <button onClick={() => nudge(0, 1)} aria-label="下へ動かす">↓</button>
      <button onClick={() => nudge(1, 0)} aria-label="右へ動かす">→</button>
    </div>
  );
  const selPanel = (
    <div className="panel panel--sel">
      <div className="panel__title">{layer === 'parts' ? '選択中のパーツ' : '選択中の周辺環境'}</div>
      {selItem && sel?.type === 'item' ? (
        <>
          <div className="panel__row">{partTypes.find((t) => t.id === selItem.partTypeId)?.name ?? '（削除済みの種別）'}
            {selGroup && <span className="tag">グループ: {selGroup.name}</span>}</div>
          <label className="panel__row">表示名
            <input
              value={(selItem.label ?? '').replace(/\n/g, '｜')} placeholder="空欄＝自動（番号）"
              onChange={(e) => commit(updateItem(layout, selItem.id, { label: e.target.value.replace(/｜/g, '\n') || undefined }))}
            />
          </label>
          <div className="panel__row">
            位置 X {Math.round(selItem.x)} / Y {Math.round(selItem.y)}・
            {(() => { const s = itemSize(selItem, partTypes.find((t) => t.id === selItem.partTypeId)); return `${s.w}×${s.h}cm`; })()}
          </div>
          {nudgePad}
          <div className="panel__btns">
            <button onClick={() => commit(rotateItem(layout, selItem.id, partTypes))}>⟳ 90°回転</button>
            {selGroup && <button onClick={() => commit(rotateItems(layout, sel.ids, partTypes))} disabled={!canRotateGroup} data-testid="rotate-group">⟳ グループを回転</button>}
            <button onClick={duplicate} data-testid="duplicate">{selGroup ? 'グループを複製' : '複製'}</button>
            {selGroup && <button onClick={() => { commit(ungroup(layout, selGroup.id)); setSel(null); }}>グループ解除</button>}
            <button onClick={() => commit(removeItems(layout, [selItem.id]))}>{selGroup ? 'この 1 台を削除' : '削除'}</button>
            {selGroup && <button onClick={() => commit(removeItems(layout, layout.items.filter((i) => i.groupId === selGroup.id).map((i) => i.id)))}>グループごと削除</button>}
            <button onClick={() => setSel(null)} data-testid="deselect">選択を外す</button>
          </div>
          {selGroup && !canRotateGroup && <div className="panel__hint" data-testid="rotate-group-hint">グループを回した形が、図面に入らないため、回転できません。</div>}
          {selGroup && <div className="panel__hint">Delete キーは、選択枠のとおりグループごと削除します（Ctrl+Z で戻せます）。</div>}
        </>
      ) : selEnv ? (
        <>
          <div className="panel__row">{KIND_LABEL[selEnv.kind]}</div>
          <label className="panel__row">表示名
            <input
              value={selEnv.label.replace(/\n/g, '｜')} data-testid="env-label"
              onChange={(e) => commit(updateEnv(layout, selEnv.id, { label: e.target.value.replace(/｜/g, '\n') }))}
            />
          </label>
          {HAS_SUB.has(selEnv.kind) && (
            <label className="panel__row">補足
              <input value={selEnv.sublabel ?? ''} data-testid="env-sublabel" onChange={(e) => commit(updateEnv(layout, selEnv.id, { sublabel: e.target.value }))} />
            </label>
          )}
          {HAS_TONE.has(selEnv.kind) && (
            <label className="panel__row">色
              <select value={selEnv.tone ?? ''} data-testid="env-tone" onChange={(e) => commit(updateEnv(layout, selEnv.id, { tone: (e.target.value || undefined) as EnvElement['tone'] }))}>
                <option value="">（選択）</option>
                {TONE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
          )}
          {HAS_DIR.has(selEnv.kind) && (
            <label className="panel__row">矢印
              <select value={selEnv.dir ?? (selEnv.kind === 'flow' ? 'right' : 'left')} data-testid="env-dir" onChange={(e) => commit(updateEnv(layout, selEnv.id, { dir: e.target.value as EnvElement['dir'] }))}>
                {DIR_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
          )}
          <div className="panel__row" data-testid="env-size">位置 X {Math.round(selEnv.x)} / Y {Math.round(selEnv.y)}・{selEnv.w}×{selEnv.h}cm</div>
          {inZone && (
            <label className="panel__row panel__row--check">
              <input type="checkbox" checked={withContents} data-testid="zone-with-contents" onChange={(e) => { zoneKeep.current = null; setWithContents(e.target.checked); }} />
              中のパーツ・動線も一緒に動かす（いま {inZone.itemIds.length + inZone.envIds.length} 個）
            </label>
          )}
          {nudgePad}
          <div className="nudge" data-testid="sizer">
            <span className="nudge__label">大きさ（{step}cm ずつ）</span>
            <button onClick={() => commit(resizeEnv(layout, selEnv.id, -step, 0))} aria-label="幅を狭くする">幅 −</button>
            <button onClick={() => commit(resizeEnv(layout, selEnv.id, step, 0))} aria-label="幅を広くする">幅 ＋</button>
            <button onClick={() => commit(resizeEnv(layout, selEnv.id, 0, -step))} aria-label="奥行を短くする">奥行 −</button>
            <button onClick={() => commit(resizeEnv(layout, selEnv.id, 0, step))} aria-label="奥行を長くする">奥行 ＋</button>
          </div>
          <div className="panel__btns">
            <button onClick={duplicate} data-testid="duplicate">複製</button>
            <button onClick={() => commit(removeEnv(layout, selEnv.id))}>削除</button>
            <button onClick={() => setSel(null)} data-testid="deselect">選択を外す</button>
          </div>
        </>
      ) : (
        <div className="panel__hint">
          {layer === 'parts'
            ? '図面上のパーツをクリックすると選択、ドラッグで移動できます。表示名の改行は「｜」。'
            : '図面上の周辺環境をクリックすると選択、ドラッグで移動できます（指では、選んでから動かします）。名称・色・大きさを、ここで変えられます。'}
        </div>
      )}
    </div>
  );

  const envCols: Col<EnvElement>[] = [
    { key: 'kind', title: '種別', width: 80, get: (e) => KIND_LABEL[e.kind] },
    { key: 'label', title: '表示名', width: 150, get: (e) => e.label.replace(/\n/g, '｜'), set: (e, v) => ({ ...e, label: v.replace(/｜/g, '\n') }) },
    { key: 'sublabel', title: '補足', width: 150, get: (e) => e.sublabel ?? '', set: (e, v) => ({ ...e, sublabel: v }) },
    { key: 'x', title: 'X', width: 64, type: 'number', get: (e) => e.x, set: (e, v) => ({ ...e, x: n0(v) }) },
    { key: 'y', title: 'Y', width: 64, type: 'number', get: (e) => e.y, set: (e, v) => ({ ...e, y: n0(v) }) },
    { key: 'w', title: '幅', width: 64, type: 'number', get: (e) => e.w, set: (e, v) => ({ ...e, w: n0(v) }), warn: (e) => (e.w <= 0 ? '幅が 0 以下です' : undefined) },
    { key: 'h', title: '奥行', width: 64, type: 'number', get: (e) => e.h, set: (e, v) => ({ ...e, h: n0(v) }), warn: (e) => (e.h <= 0 ? '奥行が 0 以下です' : undefined) },
    {
      key: 'tone', title: '色', width: 76, type: 'select', get: (e) => e.tone ?? '',
      options: [{ value: 'gray', label: 'グレー' }, { value: 'purple', label: '紫' }, { value: 'green', label: '緑' }, { value: 'orange', label: '橙/茶' },
        { value: 'blue', label: '青' }, { value: 'pink', label: 'ピンク' }, { value: 'yellow', label: '黄' }],
      set: (e, v) => ({ ...e, tone: (v || undefined) as EnvElement['tone'] }),
    },
    {
      key: 'dir', title: '矢印', width: 64, type: 'select', get: (e) => (e.kind === 'entrance' ? e.dir ?? 'left' : e.kind === 'flow' ? e.dir ?? 'right' : ''),
      options: [{ value: 'left', label: '←' }, { value: 'right', label: '→' }, { value: 'up', label: '↑' }, { value: 'down', label: '↓' }],
      set: (e, v) => ({ ...e, dir: (v || undefined) as EnvElement['dir'] }),
    },
  ];

  return (
    <div className="editor" tabIndex={0} onKeyDown={onKey}>
      <div className="toolbar" ref={barRef}>
        {mode === 'project' && (
          <div className="seg">
            <button className={layer === 'parts' ? 'is-on' : ''} onClick={() => { setLayer('parts'); setSel(null); }}>パーツ配置</button>
            <button className={layer === 'env' ? 'is-on' : ''} onClick={() => { setLayer('env'); setSel(null); }}>周辺環境（雛形）</button>
          </div>
        )}
        <label className="toolbar__item">吸着
          <select value={grid} onChange={(e) => setGrid(Number(e.target.value))}>
            <option value={0}>なし</option><option value={5}>5cm</option><option value={10}>10cm</option><option value={50}>50cm</option>
          </select>
        </label>
        <button onClick={undo} disabled={history.current.length === 0} title="Ctrl+Z">↩ 元に戻す</button>
        <span className="toolbar__spacer" />
        {mode === 'project' && (
          <>
            <span className="toolbar__ver" data-testid="version-state" data-status={state.status}>
              現在の版 <b>V{state.version}</b>{versionNote()}
            </span>
            <button className="primary" onClick={exportPdf} disabled={busy}>{busy ? '出力中…' : `PDF ダウンロード（V${state.version}）`}</button>
            <button onClick={() => exportFigure('png')} disabled={busy} data-testid="export-png">画像（PNG）</button>
          </>
        )}
      </div>
      {exported && (
        <div className="exported" data-testid="exported">
          <span>保存しました：{exported.name}</span>
          {exported.shareable && <button onClick={share} data-testid="export-share">共有…（写真・ファイルに保存、送信）</button>}
        </div>
      )}

      <div className="editor__body">
        <aside className="editor__side">
          {layer === 'parts' ? (
            <>
              <table className="grid">
                <thead><tr><th className="grid__corner" /><th>定型パーツ</th><th style={{ width: 74 }}>サイズ(cm)</th><th style={{ width: 96 }}>個数</th></tr></thead>
                <tbody>
                  {partTypes.map((pt, i) => {
                    const c = counts.get(pt.id) ?? 0;
                    const warn = partWarn(pt.id);
                    return (
                      <tr key={pt.id}>
                        <th className="grid__rownum">{i + 1}</th>
                        <td className="is-ro"><div className="grid__ro">{pt.name}</div></td>
                        <td className="is-ro"><div className="grid__ro" style={{ textAlign: 'right' }}>{pt.widthCm}×{pt.depthCm}</div></td>
                        <td className={warn ? 'is-warn' : ''} title={warn}>
                          <div className="stepper">
                            <button onClick={() => commit(removeLastPart(layout, pt.id))} disabled={c === 0} aria-label={`${pt.name}を減らす`}>−</button>
                            <span data-testid={`count-${pt.id}`}>{c}</span>
                            <button onClick={() => commit(addPart(layout, pt, spawnAt))} aria-label={`${pt.name}を増やす`}>＋</button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <table className="grid" style={{ marginTop: 10 }}>
                <thead><tr><th className="grid__corner" /><th>組み合わせ配置</th><th style={{ width: 74 }}>構成</th><th style={{ width: 96 }} /></tr></thead>
                <tbody>
                  {composites.map((cp, i) => (
                    <tr key={cp.id}>
                      <th className="grid__rownum">{i + 1}</th>
                      <td className="is-ro"><div className="grid__ro">{cp.name}</div></td>
                      <td className="is-ro"><div className="grid__ro" style={{ textAlign: 'right' }}>{cp.members.length}台</div></td>
                      <td><button className="cellbtn cellbtn--wide" onClick={() => commit(addComposite(layout, cp, partTypes, spawnAt))}>＋ 配置</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {selPanel}
            </>
          ) : (
            <>
            <div className="panel">
              <div className="panel__title">周辺環境を追加</div>
              <div className="panel__btns">
                {VENUE_KINDS.map((k) => <button key={k.kind} onClick={() => commit(addEnv(layout, k.kind, spawnAt))}>＋ {k.label}</button>)}
              </div>
              {mode === 'project' && (
                <>
                  <div className="panel__title" style={{ marginTop: 8 }}>この案件の区画・動線を追加</div>
                  <div className="panel__btns">
                    {EVENT_KINDS.map((k) => <button key={k.kind} onClick={() => commit(addEnv(layout, k.kind, spawnAt))} data-testid={`add-${k.kind}`}>＋ {k.label}</button>)}
                  </div>
                  <div className="panel__hint">区画・動線は、この案件だけのものです（会場雛形には保存されず、雛形を読み込み直しても残ります）。</div>
                </>
              )}
              {/* 1 文字ごとに反映すると途中の値（1→12→120…）で図面が作り直されて打てないため、Enter か欄を離れた時に確定する */}
              <label className="panel__row">図面サイズ(cm) 幅
                <NumInput value={String(layout.width)} commitOnBlur onValue={(v) => setSize('width', v)} />
              </label>
              <label className="panel__row">図面サイズ(cm) 高さ
                <NumInput value={String(layout.height)} commitOnBlur onValue={(v) => setSize('height', v)} />
              </label>
              {mode === 'project' && (
                <div className="panel__btns">
                  {onReloadTemplate && <button onClick={onReloadTemplate}>会場雛形を読み込み直す</button>}
                  {onSaveAsTemplate && <button onClick={onSaveAsTemplate}>この周辺環境を会場雛形として保存</button>}
                </div>
              )}
              <div className="panel__hint">下の表で名称・位置・サイズを編集できます。図面上でドラッグしても動かせます。上にある行ほど奥に描かれます。</div>
            </div>
            {selPanel}
            </>
          )}

          <div className="panel panel--notes">
            {mode === 'project' && (
              <>
                <div className="panel__title">タイトル下の注記</div>
                <input className="full" value={layout.caption} onChange={(e) => commit({ ...layout, caption: e.target.value })} />
              </>
            )}
            <div className="panel__title" style={mode === 'project' ? { marginTop: 8 } : undefined}>
              {mode === 'project' ? '未確認事項（1行に1項目）' : 'この会場の未確認事項（1行に1項目。新しい案件に引き継がれます）'}
            </div>
            <textarea
              className="full" rows={4} value={layout.notes} placeholder="例: 通路幅の実寸"
              onChange={(e) => commit({ ...layout, notes: e.target.value })}
            />
            <div className="panel__hint">注記と未確認事項は、図（PDF・画像）にそのまま印字されます。社内だけのメモは書かないでください。</div>

            <div className="panel__title" style={{ marginTop: 10 }}>{mode === 'project' ? '提出用の体裁' : '寸法の確認状況'}</div>
            {finish ? (
              <div data-testid="finish-panel">
                <label className="panel__row">寸法の確認状況
                  <select value={finish.dimension} data-testid="finish-dimension" onChange={(e) => setFinish({ dimension: e.target.value as DimensionStatus })}>
                    {DIMENSION_STATUSES.map((d) => <option key={d} value={d}>{DIMENSION_LABEL[d]}</option>)}
                  </select>
                </label>
                {finish.dimension !== 'unconfirmed' && (
                  <label className="panel__row">確認の根拠
                    <input value={finish.dimensionNote} maxLength={80} placeholder="例: 12/2 区画図で確認" data-testid="finish-note" onChange={(e) => setFinish({ dimensionNote: e.target.value })} />
                  </label>
                )}
                <div className="panel__hint">
                  {finish.dimension === 'confirmed'
                    ? '確認済みの図には、縮尺（スケールバー）が入ります。区画・什器の寸法が、確認した値になっていることを確かめてください。'
                    : '確認済みにするまで、図に「配置イメージ・寸法未確認」と入り、縮尺は入りません。'}
                </div>
                {mode === 'project' && (
                  <>
                    <label className="panel__row panel__row--check">
                      <input type="checkbox" checked={finish.legend} data-testid="finish-legend" onChange={(e) => setFinish({ legend: e.target.checked })} />凡例を入れる
                    </label>
                    <label className="panel__row">制作表記
                      <input value={finish.credit} maxLength={80} placeholder="空欄＝入れない" data-testid="finish-credit" onChange={(e) => setFinish({ credit: e.target.value })} />
                    </label>
                  </>
                )}
              </div>
            ) : (
              <>
                <div className="panel__btns"><button onClick={enableFinish} data-testid="finish-enable">{mode === 'project' ? '提出用の体裁を有効にする' : '寸法の確認状況を記録する'}</button></div>
                <div className="panel__hint">
                  {mode === 'project'
                    ? '凡例・制作表記・寸法の確認状況を図に入れます。図が変わるので、出力済みの版は次の版になります。'
                    : '記録すると、この会場で新しく作る案件の図に、寸法の確認状況が引き継がれます。'}
                </div>
              </>
            )}

            <div className="panel__title" style={{ marginTop: 10 }}>ファイルでの受け渡し</div>
            <div className="panel__btns">
              <button onClick={exportFile} data-testid="file-export">{mode === 'project' ? 'レイアウトを書き出す' : '雛形を書き出す'}</button>
              <button onClick={() => fileRef.current?.click()} disabled={busy} data-testid="file-import">{mode === 'project' ? 'レイアウトを読み込む' : '雛形を読み込む'}</button>
              <input ref={fileRef} type="file" accept="application/json,.json" style={{ display: 'none' }} onChange={importFile} data-testid="file-input" />
            </div>
            <div className="panel__hint" data-testid="file-hint">
              {mode === 'project'
                ? 'ファイルには、図に出るもの（配置・表示名・注記・未確認事項・体裁）と、パーツの寸法・区分だけが入ります。パーツマスタの名称・単価・保有数、案件名・会期、会場費・会場のメモ・別名は入りません。'
                : 'ファイルには、雛形（周辺環境・図面サイズ・未確認事項・寸法の確認状況）と、下の「会場情報」（項目・内容・根拠・出典・確認日）が入ります。会場費・会場のメモ・別名は入りません。会場情報の「出典・メモ」も入るので、人に渡すときは、内容を確かめてください。'}
            </div>
            {mode === 'project' && layout.issued.length > 0 && (
              <div className="panel__hint">出力履歴: {layout.issued.map((v) => `V${v.version}（${v.issuedAt}）`).join('、')}</div>
            )}
          </div>
        </aside>

        <div className="editor__canvas" ref={canvasRef} onPointerDownCapture={onCanvasDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          {layoutWarnings.length > 0 && (
            <ul className="warnlist">{layoutWarnings.map((w, i) => <li key={i} className={`warnlist__${w.severity}`}>⚠ {w.message}</li>)}</ul>
          )}
          <div className="zoombar" data-testid="zoombar">
            <button onClick={() => zoom(1 / ZOOM_STEP)} disabled={!view} aria-label="図を縮小">−</button>
            <span className="zoombar__pct" data-testid="zoom-pct">{zoomPercent(view)}%</span>
            <button onClick={() => zoom(ZOOM_STEP)} disabled={(view?.z ?? 1) >= MAX_ZOOM} aria-label="図を拡大">＋</button>
            <button onClick={() => changeView(null)} disabled={!view} data-testid="zoom-reset">全体</button>
            <button onClick={() => selBox && changeView(fitTo(full, selBox))} disabled={!selBox} data-testid="zoom-fit">選択を拡大</button>
            <span className="zoombar__hint">{view ? '何もない所をなぞると、表示が動きます（2 本の指でも動かせます）' : '2 本の指でも拡大できます'}</span>
          </div>
          <LayoutSvg
            ref={svgRef} model={model} version={state.version}
            stamp={mode === 'project' ? `作成日 ${stampDate}` : undefined}
            selectedItemIds={sel?.type === 'item' ? sel.ids : []}
            selectedEnvId={sel?.type === 'env' ? sel.id : null}
            onItemDown={layer === 'parts' ? onItemDown : undefined} onEnvDown={layer === 'env' ? onEnvDown : undefined} onBackgroundDown={onBackgroundDown}
            gridCm={grid >= 50 ? grid : 0}
            view={view ? vb : undefined}
          />
        </div>
      </div>

      {foreignNote && (
        <div className="foreignnote" role="status" data-testid="foreign-note">
          <span>
            ほかの端末（ほかの画面）の変更が届きました。
            {foreignNote.drag && '動かしている途中だった操作を取り消しました（もう一度、動かしてください）。'}
            {foreignNote.history && '届いた変更を消さないよう、「元に戻す」の履歴を消しました（これより前には、戻せません）。'}
          </span>
          <button onClick={() => setForeignNote(null)} data-testid="foreign-note-close">閉じる</button>
        </div>
      )}

      {!barVisible && (
        <div className="undofab" data-testid="undo-fab">
          <button onClick={undo} disabled={busy || history.current.length === 0} aria-label="元に戻す（直前の配置の変更を取り消す）">↩ 元に戻す</button>
        </div>
      )}

      {layer === 'env' && (
        <div className="editor__envgrid">
          <Grid
            rows={layout.env} cols={envCols} rowKey={(e) => e.id} deletable
            onChange={(rows) => commit({ ...layout, env: rows })}
            selectedKey={sel?.type === 'env' ? sel.id : undefined}
            onSelect={(e) => setSel({ type: 'env', id: e.id })}
            emptyText="周辺環境がありません。上の「＋」ボタンで追加してください"
          />
        </div>
      )}
    </div>
  );
}
