// ブースレイアウトエディタ。
// - 左の表の ［−］［＋］ で定型パーツを増減（個数はそのまま試算に連動）
// - 置いたパーツ／周辺環境はドラッグで位置調整。矢印キーで微調整、Delete で削除、Ctrl+Z で元に戻す
//   （Delete は選択枠のとおりに消す＝グループを選んでいればグループごと。1 台だけ消すのは左の「削除」ボタン。作業ログ D-17）
// - mode='template' は会場マスタの雛形編集用（周辺環境のみ）
// - 版の表示と PDF 出力は、図の内容の指紋（domain/figure.ts）で決める。出力後に、エディタの外（案件名・会場名・会期・
//   パーツマスタ）で図が変わった場合は、次の版（未出力）として表示し、次に出力した時点でその版として記録する（作業ログ D-21）
import { ChangeEvent, KeyboardEvent, PointerEvent, useEffect, useMemo, useRef, useState } from 'react';
import { countParts } from '../domain/calc';
import { FigureContext, Fingerprint, SECTION_LABEL, figureModel, figureState, fingerprint, issue, pdfFileName, pngFileName } from '../domain/figure';
import {
  DEFAULT_CAPTION, DIMENSION_LABEL, DIMENSION_STATUSES,
  addComposite, addEnv, addPart, applyTemplate, bumpIfIssued, defaultFinish, dragSet, emptyLayout, isEventEnv, itemSize,
  moveEnv, moveItems, nextVersion, removeEnv, removeItems, removeLastPart, rotateItem, undoTo, ungroup, updateItem, venueEnv,
} from '../domain/layout';
import {
  applyLayoutImport, buildLayoutFile, buildTemplateFile, differentVenueName, factsFromFile, fileSummary, layoutFileName, mergeFacts, parseLayoutFile,
  planLayoutImport, templateFromFile,
} from '../domain/layoutFile';
import { localDate } from '../domain/util';
import { canShareFile, downloadBlob, readTextFile, shareFile } from '../export/download';
import { downloadSvgAsPdf, downloadSvgAsPng } from '../export/pdf';
import { Composite, DimensionStatus, EnvElement, EnvKind, Finish, Layout, PartType, VenueFact, Warning } from '../types';
import Grid, { Col, n0 } from './Grid';
import LayoutSvg from './LayoutSvg';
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
}

type Sel = { type: 'item'; ids: string[]; primary: string } | { type: 'env'; id: string } | null;

export default function LayoutEditor({
  mode, layout, onChange, partTypes, composites, projectName = '', venueName = '', venueAliases, startDate = '', endDate = '', warnings = [],
  onReloadTemplate, onSaveAsTemplate, onIssue, onAddPartTypes, facts,
}: Props) {
  const [layer, setLayer] = useState<'parts' | 'env'>(mode === 'template' ? 'env' : 'parts');
  const [grid, setGrid] = useState(5);
  const [sel, setSel] = useState<Sel>(null);
  const [draft, setDraft] = useState<Layout | null>(null);
  const [busy, setBusy] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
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
    /** 押した位置（画面上） */
    cx: number; cy: number;
    /** 押した位置を図面座標に直したもの・動かす元のレイアウト。どちらも最初に動いた時点で確定する */
    origin: { x: number; y: number } | null; base: Layout | null;
    moved: boolean;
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
  const commit = (next: Layout, extra?: LayoutChangeExtra, base: Layout = layout) => {
    // PDF 出力の処理中は編集を受け付けない（出力した図と「出力済み」の記録がずれないようにする）
    if (busy || next === base) return;
    history.current = [...history.current.slice(-49), base];
    live.current.onChange(mode === 'project' ? bumpIfIssued(next) : next, extra);
  };
  const undo = () => {
    if (busy) return;
    const prev = history.current.pop();
    if (!prev) return;
    // 図面の内容だけを戻す。出力の記録は消さず、版番号は undoTo が決める（同じ版番号で違う図を出さないため）
    onChange(mode === 'project' ? undoTo(layout, prev) : prev);
    setSel(null);
  };

  // 選択中のものが消えたら選択を外す
  useEffect(() => {
    if (sel?.type === 'item' && !layout.items.some((i) => i.id === sel.primary)) setSel(null);
    if (sel?.type === 'env' && !layout.env.some((e) => e.id === sel.id)) setSel(null);
  }, [layout, sel]);

  // ── ドラッグ ──
  /** 画面上の点を、いまの図の位置・縮尺で図面座標（cm）に直す */
  const toSvg = (clientX: number, clientY: number) => {
    const m = svgRef.current?.getScreenCTM();
    if (!m) return { x: 0, y: 0 };
    const p = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  };
  const startDrag = (ev: PointerEvent, s: Sel) => {
    ev.stopPropagation();
    (ev.currentTarget as Element).setPointerCapture?.(ev.pointerId);
    // ここでは押した位置だけを覚える。図面上の起点と、動かす元のレイアウトは、最初に動いた時点で決める（onMove）。
    // 押した瞬間に決めてしまうと、押したことで起きる変化を取りこぼす:
    //   - 狭い画面では、パーツを選ぶと図の上の「選択中のパーツ」欄が伸びて図が下へ押され、その分だけパーツが飛ぶ
    //   - 図面サイズを打ちかけのまま図を押すと、その入力が確定する前のレイアウトを動かしてしまい、サイズの変更が消える
    drag.current = { cx: ev.clientX, cy: ev.clientY, origin: null, base: null, moved: false };
    setSel(s);
  };
  const onItemDown = (ev: PointerEvent, id: string) => {
    if (layer !== 'parts') return;
    startDrag(ev, { type: 'item', ids: dragSet(layout, id), primary: id });
  };
  const onEnvDown = (ev: PointerEvent, id: string) => {
    if (layer !== 'env') return;
    startDrag(ev, { type: 'env', id });
  };
  const onMove = (ev: PointerEvent) => {
    const d = drag.current;
    if (!d || !sel) return;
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
      : moveEnv(base, sel.id, dx, dy, grid));
  };
  const onUp = () => {
    if (drag.current?.moved && draft) commit(draft);
    drag.current = null;
    setDraft(null);
  };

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
      commit(sel.type === 'item' ? moveItems(layout, sel.ids, dx, dy, partTypes, 0) : moveEnv(layout, sel.id, dx, dy, 0));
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
                            <button onClick={() => commit(addPart(layout, pt))} aria-label={`${pt.name}を増やす`}>＋</button>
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
                      <td><button className="cellbtn cellbtn--wide" onClick={() => commit(addComposite(layout, cp, partTypes))}>＋ 配置</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="panel panel--sel">
                <div className="panel__title">選択中のパーツ</div>
                {selItem ? (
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
                    <div className="panel__btns">
                      <button onClick={() => commit(rotateItem(layout, selItem.id, partTypes))}>⟳ 90°回転</button>
                      {selGroup && <button onClick={() => { commit(ungroup(layout, selGroup.id)); setSel(null); }}>グループ解除</button>}
                      <button onClick={() => commit(removeItems(layout, [selItem.id]))}>{selGroup ? 'この 1 台を削除' : '削除'}</button>
                      {selGroup && <button onClick={() => commit(removeItems(layout, layout.items.filter((i) => i.groupId === selGroup.id).map((i) => i.id)))}>グループごと削除</button>}
                    </div>
                    {selGroup && <div className="panel__hint">Delete キーは、選択枠のとおりグループごと削除します（Ctrl+Z で戻せます）。</div>}
                  </>
                ) : <div className="panel__hint">図面上のパーツをクリックすると選択、ドラッグで移動できます。表示名の改行は「｜」。</div>}
              </div>
            </>
          ) : (
            <div className="panel">
              <div className="panel__title">周辺環境を追加</div>
              <div className="panel__btns">
                {VENUE_KINDS.map((k) => <button key={k.kind} onClick={() => commit(addEnv(layout, k.kind))}>＋ {k.label}</button>)}
              </div>
              {mode === 'project' && (
                <>
                  <div className="panel__title" style={{ marginTop: 8 }}>この案件の区画・動線を追加</div>
                  <div className="panel__btns">
                    {EVENT_KINDS.map((k) => <button key={k.kind} onClick={() => commit(addEnv(layout, k.kind))} data-testid={`add-${k.kind}`}>＋ {k.label}</button>)}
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

        <div className="editor__canvas" onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          {layoutWarnings.length > 0 && (
            <ul className="warnlist">{layoutWarnings.map((w, i) => <li key={i} className={`warnlist__${w.severity}`}>⚠ {w.message}</li>)}</ul>
          )}
          <LayoutSvg
            ref={svgRef} model={model} version={state.version}
            stamp={mode === 'project' ? `作成日 ${stampDate}` : undefined}
            selectedItemIds={sel?.type === 'item' ? sel.ids : []}
            selectedEnvId={sel?.type === 'env' ? sel.id : null}
            onItemDown={layer === 'parts' ? onItemDown : undefined} onEnvDown={layer === 'env' ? onEnvDown : undefined} onBackgroundDown={() => setSel(null)}
            gridCm={grid >= 50 ? grid : 0}
          />
        </div>
      </div>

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
