// 案件詳細。下部のシートタブ（基本情報／スタッフ配置／レイアウト／試算）で切り替える。
import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { assignmentHours, estimate, laborLine, unitMaterialCost } from '../domain/calc';
import { issueAs } from '../domain/figure';
import { defaultJcos, isJcos, jcosEstimate } from '../domain/jcos';
import { baseLabel, mapFits } from '../domain/base';
import { applyTemplate } from '../domain/layout';
import { promoBook } from '../domain/promo';
import { shownStatus } from '../domain/report';
import { genId, listDates, localDate, num, shortDate, toMinutes, yen } from '../domain/util';
import { checkNewAssignment, projectWarnings } from '../domain/warnings';
import { AppData, Assignment, JcosTerms, LayoutBg, OtherCost, PartType, Project, ProjectContent, ProjectStatus, Venue, VenueMap, Warning } from '../types';
import Grid, { Col, n0, nNull } from './Grid';
import JcosView from './JcosView';
import LayoutEditor from './LayoutEditor';
import NumInput from './NumInput';
import ReportBar from './ReportBar';
import { PHONE, useMediaQuery } from './useMedia';

// estimate＝内部の試算・収支。quote＝取引先に出す見積書（Version 7。内部の収支とは、別のもの）
export type Sheet = 'basic' | 'staff' | 'layout' | 'estimate' | 'quote';
const SHEETS: { id: Sheet; label: string }[] = [
  { id: 'basic', label: '基本情報' },
  { id: 'staff', label: 'スタッフ配置' },
  { id: 'layout', label: 'レイアウト' },
  { id: 'estimate', label: '試算' },
  { id: 'quote', label: '見積書' },
];
const STATUSES: ProjectStatus[] = ['計画中', '確定', '実施済', '中止'];

interface Props {
  project: Project;
  data: AppData;
  /** 案件の置き場所（共有データか、この端末だけのデータか） */
  space: 'shared' | 'local';
  /** この案件の、いまの内容（画面の描画を待たずに読む。あとから届く処理の結果を書く前に、変わっていないかを確かめるため） */
  current: () => Project | undefined;
  onChange: (fn: (p: Project) => Project) => void;
  onSaveVenueTemplate: (venueId: string, project: Project) => void;
  /** いまの配置を、会場の基本レイアウトとして登録する（Version 7.3。登録済みのときの確認は、受け取った側が行う） */
  onSaveVenueBase: (venueId: string, project: Project) => void;
  /** 会場図（背景の画像）を、会場の行に入れる・置き換える・消す（null）。Version 6.5 */
  onSetVenueMap: (venueId: string, map: VenueMap | null) => void;
  /** 会場図の置き方を、会場の雛形に保存する（次にこの会場で作る図に、同じ置き方で敷かれる） */
  onSaveVenueBg: (venueId: string, bg: LayoutBg) => void;
  /** パーツマスタに、パーツを足す（レイアウトのファイルを読み込んだとき） */
  onAddPartTypes: (parts: PartType[]) => void;
  /** 会場に「日報での会場名（別名）」を足す */
  onAddVenueAlias: (venueId: string, name: string) => void;
  /** 会場を、名前で足す（同じ名前が登録済みなら、その会場）。使う会場を返す（やめたら null） */
  onAddVenue: (name: string) => Venue | null;
  /** この案件のレイアウトに、ほかの端末の変更が届いた回数（共有データのときだけ。LayoutEditor の foreign） */
  layoutForeign?: number;
  /**
   * 見せているシートと、切り替え。持つのは、App の側（Version 7.2。それまでは、この部品の中）。
   * スマホの幅のレイアウトのシートでは、アプリの見出し・帯・上のタブを畳む。畳むかどうかを、シートを描くのと同じ回の描画で決めるため
   * （あとから合図を送ると、図を画面の上端に合わせる処理が、畳む前の位置で動いて、図が、上へ送られすぎる）。
   * 最初の画面から、レイアウトを直に開くとき（Version 6.4）は、App が、初めから「レイアウト」にして渡す
   */
  sheet: Sheet;
  onSheet: (sheet: Sheet) => void;
  /** 「見積書」のシートの中身（Version 7。見積書は、ほかの案件・見積書の入れ物のものも見るので、App.tsx が組み立てて渡す） */
  quoteSheet: ReactNode;
  /**
   * 保存の状態（「保存済み」「この端末に保存」など。アプリの見出しに出しているものと、同じ内容。Version 7.2）。
   * スマホの幅のレイアウトの画面では、アプリの見出しを出さないので、案件の見出しに出す（short＝狭い場所に収まる、短い文。label＝全文）
   */
  sync?: { label: string; short: string; tone: 'shared' | 'local' | 'error' };
  onBack: () => void;
}

/** 会場の選択肢のうち、「新しい会場を追加」を表す値（会場の ID と重ならない） */
const ADD_VENUE = '__add-venue__';

function Field({ label, warn, children }: { label: string; warn?: string; children: ReactNode }) {
  return (
    <tr>
      <th className="kv__label">{label}</th>
      <td className={warn ? 'is-warn' : ''} title={warn}>{children}{warn && <span className="grid__warnmark">⚠</span>}</td>
    </tr>
  );
}

export default function ProjectView({
  project: p, data, space, current, onChange, onSaveVenueTemplate, onSaveVenueBase, onSetVenueMap, onSaveVenueBg, onAddPartTypes, onAddVenueAlias, onAddVenue, layoutForeign, sheet, onSheet, quoteSheet, sync, onBack,
}: Props) {
  const [showWarn, setShowWarn] = useState(false);
  // ── レイアウトのシートの見出し（Version 7.2） ──
  // レイアウトを作ることに絞って、見出しを組み替える: 案件名を押すと、その場で、案件名・会期を直せる（基本情報と同じ項目を書き換える。二重には持たない）。
  // 利益・警告の件数・日報の帯は、出さない（図に関わる警告は、図のそばに出る。案件名・会期の未入力は、見出しの色で分かる）
  const onLayout = sheet === 'layout';
  /**
   * 見出しから、下へ開いている欄。'meta'＝案件名・会期の欄。'tools'＝スマホの幅の「出力・設定」（版・用紙・PDF・画像・吸着・編集する層＝レイアウトのツールバー。
   * 広い画面では、いつも出ている）。開くのは、どちらか 1 つ（両方を開くと、案件名の欄が、「出力・設定」の中身を隠す）。
   * どちらも、図の上に重ねて出す（図を、押し下げない。開け閉めで、図の位置・ページの位置が、変わらない）
   */
  const [drop, setDrop] = useState<'meta' | 'tools' | null>(null);
  const metaOpen = drop === 'meta', toolsOpen = drop === 'tools';
  const headRef = useRef<HTMLDivElement>(null);
  const goSheet = (s: Sheet) => { onSheet(s); setDrop(null); };
  // 開いた欄は、欄の外を押す・Esc で閉じる（図の上に重ねて出すので、図に戻るときに、閉じる手間を掛けない）。
  // 「出力・設定」の中身は、見出しの外（レイアウトの編集画面の中の .toolwrap）にあるので、そこも、欄の中として扱う
  useEffect(() => {
    if (!drop) return undefined;
    const outside = (e: Event) => {
      const t = e.target as Element | null;
      if (t && (headRef.current?.contains(t) || t.closest?.('.toolwrap'))) return;
      setDrop(null);
    };
    // 日本語の変換を取り消す Esc では、閉じない（変換中の文字が、案件名に残ったまま、欄が閉じてしまう）
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229) setDrop(null); };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', esc); };
  }, [drop]);
  const warnings = useMemo(() => projectWarnings(p, data), [p, data]);
  const est = useMemo(() => estimate(p, data), [p, data]);
  // JCOS 案件（請求と実費を分ける収支）。それ以外は、従来の汎用の試算
  const jcosOn = isJcos(p);
  const phone = useMediaQuery(PHONE);
  // いまの案件と会場の一覧も渡す（同じ会場で会期が重なる案件があるとき、同じ日報の回答を 2 つの案件で数えないため）
  const j = useMemo(() => (jcosOn ? jcosEstimate(p, data) : null), [jcosOn, p, data]);
  const profit = j ? j.current.gross : est.profit;
  // JCOS 案件で、開催する日があるのに、アルバイトを 1 日も配置していない（＝アルバイト代を 0 円で計算している）
  const noStaff = !!j && j.noStaff;
  // 一覧に出す状態（会期中は「開催中」。保存してある状態は、変えない）
  const shown = shownStatus(p, localDate());
  const venue = data.venues.find((v) => v.id === p.venueId);
  const dates = useMemo(() => listDates(p.startDate, p.endDate), [p.startDate, p.endDate]);
  // これまでに使った販促物（Version 7.1）。案件の図の控えから、その場で集める（一覧を、別には保存しない）。レイアウトの画面でだけ使う
  const book = useMemo(() => (sheet === 'layout' ? promoBook(data.projects) : []), [sheet, data.projects]);
  const wOf = (target: string) => warnings.find((w) => w.target === target)?.message;
  const set = (patch: Partial<Project>) => onChange((x) => ({ ...x, ...patch }));
  const nWarn = warnings.filter((w) => w.severity === 'warn').length;
  const nInfo = warnings.length - nWarn;
  // 見出しに出す会期。レイアウトのシートでは、未入力・誤り（終了日が開始日より前）も、ここで分かるようにする
  const period = dates.length ? `${shortDate(dates[0])}〜${shortDate(dates[dates.length - 1])}（${dates.length}日間）` : '';
  // スマホの幅のレイアウトの見出しでは、短く出す（曜日・日数を省く）。見出しは 1 行で、会場名が長くても、会期（と、未入力の印）が切れないようにするため。
  // 曜日・日数は、案件名を押して開く欄で、確かめられる
  const monthDay = (d: string) => { const [, m, day] = d.split('-'); return `${Number(m)}/${Number(day)}`; };
  const periodShort = !dates.length ? '' : dates.length === 1 ? monthDay(dates[0]) : `${monthDay(dates[0])}〜${monthDay(dates[dates.length - 1])}`;
  const nameWarn = wOf('project:name');
  const periodWarn = wOf('project:endDate');
  const venueWarn = wOf('project:venueId');

  // ── 会場を、その場で足す（会場タブへ行かなくてよいように） ──
  const addVenue = () => {
    const name = window.prompt('新しい会場の名前を入力してください（日報を同期する案件は、日報の「会場」と同じ書き方にしてください）');
    if (name == null) return;
    const v = onAddVenue(name);
    // 足したばかりの会場は、まだ画面のデータ（data.venues）に入っていないので、返ってきた会場そのものを使う
    if (v && v.id !== p.venueId) applyVenue(v);
  };

  // ── 会場変更: 置き換えるかどうかは利用者が選ぶ ──
  const changeVenue = (venueId: string) => {
    const v = data.venues.find((x) => x.id === venueId);
    if (!v) { set({ venueId }); return; }
    applyVenue(v);
  };
  const applyVenue = (v: Venue) => {
    const venueId = v.id;
    const hasEnv = p.layout.env.length > 0;
    const replace = !hasEnv || window.confirm(
      `会場を「${v.name}」に変更します。\nレイアウトの周辺環境と会場費を、この会場の雛形・既定値に置き換えますか？\n\n` +
      '［OK］置き換える（配置済みパーツは残ります）\n［キャンセル］会場名だけ変更する',
    );
    onChange((x) => (replace
      ? {
          ...x, venueId,
          venueFeeFixed: v.feeFixed, venueFeePerDay: v.feePerDay, venueFeeRatePct: v.feeRatePct,
          // 図が変わるので、出力済みの版なら次の版になる（applyTemplate 内で繰り上げ）
          layout: applyTemplate(x.layout, v.template),
        }
      : { ...x, venueId }));
  };

  // ── スタッフ配置 ──
  const defaultBreak = () => {
    const s = toMinutes(p.openTime), e = toMinutes(p.closeTime);
    return s != null && e != null && e - s > 360 ? 60 : 0;
  };
  const makeAssignment = (staffId: string, date: string): Assignment => ({
    id: genId(), staffId, date, startTime: p.openTime, endTime: p.closeTime, breakMinutes: defaultBreak(),
    rateOverride: null, transportOverride: null, memo: '',
  });
  const toggleCell = (staffId: string, date: string) => {
    const existing = p.assignments.filter((a) => a.staffId === staffId && a.date === date);
    if (existing.length > 0) {
      const ids = new Set(existing.map((a) => a.id));
      onChange((x) => ({ ...x, assignments: x.assignments.filter((a) => !ids.has(a.id)) }));
      return;
    }
    const a = makeAssignment(staffId, date);
    const ws = checkNewAssignment(a, p, data);
    // 禁止はしない。警告を見せて、配置するかどうかを選んでもらう
    if (ws.length > 0 && !window.confirm(`⚠ 警告\n${ws.map((m) => `・${m}`).join('\n')}\n\nこのまま配置しますか？`)) return;
    onChange((x) => ({ ...x, assignments: [...x.assignments, a] }));
  };

  const staffOptions = data.staff.map((s) => ({ value: s.id, label: s.name }));
  const dateOptions = dates.map((d) => ({ value: d, label: shortDate(d) }));
  const aw = (a: Assignment, f: string) => wOf(`assign:${a.id}:${f}`);
  const assignCols: Col<Assignment>[] = [
    { key: 'date', title: '日付', width: 110, type: dates.length ? 'select' : 'date', options: dateOptions, get: (a) => a.date, set: (a, v) => ({ ...a, date: v }), warn: (a) => aw(a, 'date') },
    { key: 'staffId', title: 'スタッフ', width: 170, type: 'select', options: staffOptions, get: (a) => a.staffId, set: (a, v) => ({ ...a, staffId: v }), warn: (a) => aw(a, 'staffId') },
    { key: 'startTime', title: '開始', width: 86, type: 'time', get: (a) => a.startTime, set: (a, v) => ({ ...a, startTime: v }) },
    { key: 'endTime', title: '終了', width: 86, type: 'time', get: (a) => a.endTime, set: (a, v) => ({ ...a, endTime: v }), warn: (a) => aw(a, 'endTime') },
    { key: 'breakMinutes', title: '休憩(分)', width: 72, type: 'number', get: (a) => a.breakMinutes, set: (a, v) => ({ ...a, breakMinutes: n0(v) }), warn: (a) => aw(a, 'breakMinutes') },
    {
      key: 'rate', title: '時給', width: 80, type: 'number', get: (a) => a.rateOverride, set: (a, v) => ({ ...a, rateOverride: nNull(v) }),
      placeholder: (a) => String(data.staff.find((s) => s.id === a.staffId)?.hourlyRate ?? ''), warn: (a) => aw(a, 'rate'),
    },
    {
      key: 'transport', title: '交通費', width: 80, type: 'number', get: (a) => a.transportOverride, set: (a, v) => ({ ...a, transportOverride: nNull(v) }),
      placeholder: (a) => String(data.staff.find((s) => s.id === a.staffId)?.transportPerDay ?? ''),
    },
    { key: 'hours', title: '実働(h)', width: 70, type: 'readonly', align: 'right', get: (a) => assignmentHours(a).toFixed(2) },
    { key: 'cost', title: '人件費', width: 90, type: 'readonly', align: 'right', get: (a) => yen(laborLine(a, data.staff.find((s) => s.id === a.staffId)).total) },
    { key: 'memo', title: 'メモ', width: 180, get: (a) => a.memo, set: (a, v) => ({ ...a, memo: v }) },
  ];

  // ── コンテンツ・その他費用 ──
  const contentOptions = data.contents.map((c) => ({ value: c.id, label: c.name }));
  const lineOf = (pc: ProjectContent) => est.contentLines.find((l) => l.id === pc.id);
  const pcCols: Col<ProjectContent>[] = [
    { key: 'contentId', title: 'コンテンツ', width: 200, type: 'select', options: contentOptions, get: (c) => c.contentId, set: (c, v) => ({ ...c, contentId: v }), warn: (c) => wOf(`pc:${c.id}:contentId`) },
    { key: 'plannedCount', title: '予定個数（期間計）', width: 130, type: 'number', get: (c) => c.plannedCount, set: (c, v) => ({ ...c, plannedCount: n0(v) }), warn: (c) => wOf(`pc:${c.id}:plannedCount`) },
    {
      key: 'price', title: '参加費/個', width: 90, type: 'number', get: (c) => c.priceOverride, set: (c, v) => ({ ...c, priceOverride: nNull(v) }),
      placeholder: (c) => String(data.contents.find((x) => x.id === c.contentId)?.price ?? ''),
    },
    { key: 'sparePct', title: '予備率(%)', width: 80, type: 'number', get: (c) => c.sparePct, set: (c, v) => ({ ...c, sparePct: n0(v) }) },
    {
      // 任意。入力すると、制作席が足りない計算のときに警告する（空欄なら警告しない）
      key: 'maxTurns', title: '上限回転数(回/席・日)', width: 150, type: 'number', get: (c) => c.maxTurns ?? null, set: (c, v) => ({ ...c, maxTurns: nNull(v) }),
      placeholder: () => '任意', warn: (c) => wOf(`pc:${c.id}:maxTurns`) ?? (num(c.maxTurns) > 0 ? wOf('layout:seats') : undefined),
    },
    { key: 'unit', title: '材料原価/個', width: 100, type: 'readonly', align: 'right', get: (c) => yen(unitMaterialCost(data.contents.find((x) => x.id === c.contentId))) },
    { key: 'mat', title: '材料費', width: 100, type: 'readonly', align: 'right', get: (c) => yen(lineOf(c)?.materialCost ?? 0) },
    { key: 'rev', title: '参加費売上', width: 100, type: 'readonly', align: 'right', get: (c) => yen(lineOf(c)?.revenue ?? 0) },
  ];
  const ocCols: Col<OtherCost>[] = [
    // スマホ幅では、金額と削除ボタンまで横スクロールなしで見えるように、費目の欄を狭くする
    { key: 'name', title: '費目', width: phone ? 170 : 240, get: (o) => o.name, set: (o, v) => ({ ...o, name: v }) },
    { key: 'amount', title: '金額', width: 110, type: 'number', get: (o) => o.amount, set: (o, v) => ({ ...o, amount: n0(v) }) },
  ];

  const numInput = (key: 'fixedRevenue' | 'venueFeeFixed' | 'venueFeePerDay' | 'venueFeeRatePct') => (
    <NumInput value={String(p[key] ?? '')} blankIsZero onValue={(v) => set({ [key]: n0(v) })} style={{ textAlign: 'right' }} />
  );

  // ── JCOS 案件の条件 ──
  // 切り替えても、どちらの入力値も消さない（汎用に戻せば元の試算に戻り、JCOS に戻せば前の条件に戻る）
  const setMode = (on: boolean) => onChange((x) => {
    if (on) return { ...x, jcos: { ...defaultJcos(), ...(x.jcos ?? {}), enabled: true } };
    return x.jcos ? { ...x, jcos: { ...x.jcos, enabled: false } } : x;
  });
  const setJcos = (patch: Partial<JcosTerms>) => onChange((x) => (x.jcos ? { ...x, jcos: { ...x.jcos, ...patch } } : x));
  const jcosNum = (key: 'billLaborPerDay' | 'billMaterialPerDay' | 'partTimerPerDay' | 'unitCost') => (
    <NumInput value={String(p.jcos?.[key] ?? '')} blankIsZero onValue={(v) => setJcos({ [key]: n0(v) })} style={{ textAlign: 'right' }} data-testid={`jcos-${key}`} />
  );
  // JCOS 案件の実施コンテンツは、予定個数（と、席数の確認に使う上限回転数）だけを使う。参加費・予備率・材料マスタは、汎用の試算の項目
  const pcColsShown = jcosOn ? pcCols.filter((c) => ['contentId', 'plannedCount', 'maxTurns'].includes(c.key)) : pcCols;

  return (
    <div className={`pv${onLayout ? ' pv--layout' : ''}`}>
      <div className={`pv__head${onLayout ? ` pv__head--layout pv__head--${space}` : ''}`} ref={headRef}>
        {/* 読み上げ・自動テストでの名前は、どの画面でも「← 案件一覧」。スマホの幅のレイアウトの画面では、「←」だけを見せる（見出しを 1 行に収める） */}
        <button className="pv__back" onClick={onBack} aria-label="← 案件一覧">←<span className="pv__backtext"> 案件一覧</span></button>
        {onLayout ? (
          <h2>
            {/* 案件名を押すと、その場で、案件名・会期を直せる（Version 7.2。それまでは、図の下の「✎ 案件名・会期を直す」。見つけにくかった） */}
            <button className="pv__title" onClick={() => setDrop((d) => (d === 'meta' ? null : 'meta'))} aria-expanded={metaOpen} title="押すと、案件名・会期を直せます" data-testid="meta-toggle">
              <span className="pv__titletext" data-testid="meta-now">
                <span className={`pv__name${nameWarn ? ' is-missing' : ''}`}>{p.name.trim() ? p.name : '（名称未設定）'}</span>
                <small className="pv__sub">
                  <span className={`pv__venue${venue ? '' : ' is-missing'}`}>{venue?.name ?? '会場未選択'}</span>
                  <span className="pv__dot">・</span>
                  <span className={`pv__period${periodWarn ? ' is-missing' : ''}`} data-testid="meta-period">{(phone ? periodShort : period) || (!p.startDate || !p.endDate ? '会期未設定' : '会期を確認')}</span>
                </small>
              </span>
              <span className="pv__pencil" aria-hidden="true">✎</span>
            </button>
          </h2>
        ) : (
          <h2>{p.name || '（名称未設定）'}<small>{venue?.name ?? '会場未選択'}{period ? `・${period}` : ''}</small></h2>
        )}
        {/* レイアウトのシートでは、利益を見せない（図を作ることに絞る）。要素は残す（図の操作で収支が変わらないことを、自動テストが、この値で確かめている） */}
        <span className="pv__profit" hidden={onLayout} data-testid="pv-profit" data-jcos={jcosOn ? '1' : '0'}>{jcosOn ? '粗利（管理上）' : '利益'} <b className={profit < 0 ? 'neg' : ''}>{yen(profit)}</b>{noStaff && <small className="pv__note" data-testid="pv-nostaff" title="配置した日・人数が、まだ入っていません。確定した実績ではありません">（アルバイト代 0 円で計算）</small>}</span>
        {onLayout ? (
          <>
            {/* スマホの幅だけ（広い画面では、アプリの見出しに出ている・ツールバーは、いつも出ている） */}
            {sync && <span className={`pv__sync pv__sync--${sync.tone}`} title={sync.label} data-testid="pv-sync">{sync.short}</span>}
            <button
              className="pv__tools" onClick={() => setDrop((d) => (d === 'tools' ? null : 'tools'))} aria-expanded={toolsOpen} data-testid="tools-toggle"
              aria-label={`出力・設定（PDF・画像・用紙・吸着・編集する層）を${toolsOpen ? '閉じる' : '開く'}`}
            ><span className="pv__toolstext">出力<br />設定</span><span aria-hidden="true">{toolsOpen ? '▴' : '▾'}</span></button>
          </>
        ) : (
          <button className={`warnbtn${nWarn ? ' warnbtn--on' : ''}`} onClick={() => setShowWarn((v) => !v)}>
            ⚠ 警告 {nWarn}件{nInfo > 0 ? `・参考 ${nInfo}件` : ''} {showWarn ? '▲' : '▼'}
          </button>
        )}
        {onLayout && metaOpen && (
          <div className="pv__meta" data-testid="meta-form">
            <label className="pv__metaname">案件名<input value={p.name} className={nameWarn ? 'is-warn' : undefined} onChange={(e) => set({ name: e.target.value })} data-testid="meta-name" /></label>
            <label>開始日<input type="date" value={p.startDate} className={periodWarn ? 'is-warn' : undefined} onChange={(e) => set({ startDate: e.target.value })} data-testid="meta-start" /></label>
            <label>終了日<input type="date" value={p.endDate} className={periodWarn ? 'is-warn' : undefined} onChange={(e) => set({ endDate: e.target.value })} data-testid="meta-end" /></label>
            {/* 入れた会期の確かめ（曜日・日数）。スマホの幅の見出しには、月日だけを出しているので */}
            {period && !periodWarn && <p className="pv__metadays" data-testid="meta-days">{period}</p>}
            {(nameWarn || periodWarn || venueWarn) && (
              <ul className="pv__metawarn" data-testid="meta-warn">
                {nameWarn && <li>⚠ {nameWarn}</li>}
                {periodWarn && <li>⚠ {periodWarn}</li>}
                {/* 会場は、ここでは変えない（会場を変えると、図の雛形が入れ替わる）。見出しで黄色にしているので、直す場所を示す */}
                {venueWarn && <li data-testid="meta-venue-hint">⚠ {venueWarn} 会場は、下の「基本情報」で選べます。</li>}
              </ul>
            )}
            <div className="pv__metafoot">
              <span className="panel__hint">「基本情報」と同じ内容です（ここで直すと、基本情報・図のタイトル・会期も、一緒に変わります）。</span>
              <button onClick={() => setDrop(null)} data-testid="meta-close">閉じる</button>
            </div>
          </div>
        )}
      </div>
      {showWarn && !onLayout && (
        <ul className="warnlist">
          {warnings.length === 0 && <li>警告はありません。</li>}
          {warnings.map((w: Warning, i) => <li key={i} className={`warnlist__${w.severity}`}>{w.severity === 'warn' ? '⚠' : 'ℹ'} {w.message}</li>)}
        </ul>
      )}
      {/* 日報の帯は、レイアウトのシートでは見せない（開け閉め・入力の途中の状態を残すため、外さずに、隠す） */}
      {jcosOn && <div hidden={onLayout}><ReportBar project={p} data={data} scope={space} current={current} onChange={onChange} onAddVenueAlias={onAddVenueAlias} conflicts={j?.conflicts} /></div>}

      <div className="pv__body">
        {sheet === 'basic' && (
          <>
            <table className="grid kv">
              <tbody>
                <Field label="案件名（図面タイトルの先頭）" warn={wOf('project:name')}><input value={p.name} onChange={(e) => set({ name: e.target.value })} /></Field>
                <Field label="会場" warn={wOf('project:venueId')}>
                  <select value={p.venueId} onChange={(e) => (e.target.value === ADD_VENUE ? addVenue() : changeVenue(e.target.value))} data-testid="venue-select">
                    {/* 選ぶ前の表示に、登録済みの件数を出す（「（選択）」だけだと、登録済みの会場があることが分からない） */}
                    <option value="">{data.venues.length > 0 ? `（選択してください：登録済み ${data.venues.length} 件）` : '（会場が未登録です。下の「＋ 新しい会場を追加」から登録できます）'}</option>
                    {/* 会場マスタから消えた会場も、消さずに見せる */}
                    {p.venueId && !venue && <option value={p.venueId}>（削除済みの会場）</option>}
                    {data.venues.map((v: Venue) => <option key={v.id} value={v.id}>{v.name.trim() || '（名称未設定の会場）'}</option>)}
                    <option value={ADD_VENUE}>＋ 新しい会場を追加…</option>
                  </select>
                </Field>
                <Field label="開始日"><input type="date" value={p.startDate} onChange={(e) => set({ startDate: e.target.value })} /></Field>
                <Field label="終了日" warn={wOf('project:endDate')}><input type="date" value={p.endDate} onChange={(e) => set({ endDate: e.target.value })} /></Field>
                <Field label="スタッフ既定時間（開始）"><input type="time" value={p.openTime} onChange={(e) => set({ openTime: e.target.value })} /></Field>
                <Field label="スタッフ既定時間（終了）"><input type="time" value={p.closeTime} onChange={(e) => set({ closeTime: e.target.value })} /></Field>
                <Field label="状態">
                  <select value={p.status} onChange={(e) => set({ status: e.target.value as ProjectStatus })}>
                    {STATUSES.map((s) => <option key={s}>{s}</option>)}
                  </select>
                  {shown.note && <div className="hint" data-testid="status-shown">{shown.note}</div>}
                </Field>
                <Field label="収支の計算方法">
                  <div className="seg seg--fill" data-testid="calc-mode" data-mode={jcosOn ? 'jcos' : 'generic'}>
                    <button className={jcosOn ? '' : 'is-on'} onClick={() => setMode(false)}>汎用</button>
                    <button className={jcosOn ? 'is-on' : ''} onClick={() => setMode(true)}>JCOS案件</button>
                  </div>
                </Field>
                {jcosOn ? (
                  <>
                    <Field label="請求：人件費（1日あたり）">{jcosNum('billLaborPerDay')}</Field>
                    <Field label="請求：材料費（1日あたり）">{jcosNum('billMaterialPerDay')}</Field>
                    <Field label="支払い：アルバイト代（1人・1日）">{jcosNum('partTimerPerDay')}</Field>
                    <Field label="支払い：材料原価（1個あたり・標準）">{jcosNum('unitCost')}</Field>
                  </>
                ) : (
                  <>
                    <Field label="固定売上（受託料など）">{numInput('fixedRevenue')}</Field>
                    <Field label="会場費：固定額">{numInput('venueFeeFixed')}</Field>
                    <Field label="会場費：1日あたり">{numInput('venueFeePerDay')}</Field>
                    <Field label="会場費：参加費売上の歩合(%)">{numInput('venueFeeRatePct')}</Field>
                  </>
                )}
                <Field label="メモ"><input value={p.memo} onChange={(e) => set({ memo: e.target.value })} /></Field>
              </tbody>
            </table>
            {jcosOn && (
              <p className="hint" data-testid="jcos-note">
                JCOS 案件：JCOS への<b>請求</b>（人件費・材料費）と、こちらの<b>支払い</b>（アルバイト代・材料原価・その他実費）を分けて、粗利を計算します。
                金額はこの案件だけの設定で、いつでも変えられます。請求する日・アルバイトを配置した日と人数・実績個数は「試算」の日別の表で入力します。
                アルバイト代は、配置した日・人数だけ計上します（人数を入れていない日は 0 人）。
                材料原価の標準（初期値 220 円＝フラワーボトル）は、内容ごとに「試算」の材料費で変えられます。
                固定売上・会場費・スタッフの時給・材料マスタ・レイアウトの備品費は、この計算には入りません（入力値は残っています）。
              </p>
            )}

            <h3>実施コンテンツ{jcosOn && <small>予定個数を、会期の見込みに使います（内容ごとの材料原価は、「試算」の材料費で変えられます）</small>}</h3>
            <Grid
              rows={p.contents} cols={pcColsShown} rowKey={(c) => c.id} deletable
              onChange={(rows) => set({ contents: rows })}
              onAdd={() => set({ contents: [...p.contents, { id: genId(), contentId: data.contents[0]?.id ?? '', plannedCount: 0, priceOverride: null, sparePct: 0 }] })}
              addLabel="＋ コンテンツを追加"
              emptyText="実施するコンテンツを追加してください（コンテンツ自体は「コンテンツ」マスタで登録）"
            />

            {jcosOn && (
              <>
                <h3>追加の請求<small>予備費など、案件によって付く請求（JCOS へ）</small></h3>
                <Grid
                  rows={p.jcos?.extraBillings ?? []} cols={ocCols} rowKey={(o) => o.id} deletable
                  onChange={(rows) => setJcos({ extraBillings: rows })}
                  onAdd={() => setJcos({ extraBillings: [...(p.jcos?.extraBillings ?? []), { id: genId(), name: '', amount: 0 }] })}
                  addLabel="＋ 請求を追加" emptyText="予備費など（無ければ空のまま）"
                />
              </>
            )}

            <h3>{jcosOn ? 'その他実費' : 'その他費用'}{jcosOn && <small>実際に支払うものだけ（追加のレンタル費・購入費など）。入力したものだけが実費に入ります</small>}</h3>
            <Grid
              rows={p.otherCosts} cols={ocCols} rowKey={(o) => o.id} deletable
              onChange={(rows) => set({ otherCosts: rows })}
              onAdd={() => set({ otherCosts: [...p.otherCosts, { id: genId(), name: '', amount: 0 }] })}
              addLabel="＋ 費目を追加" emptyText={jcosOn ? '追加のレンタル費・購入費・送料など（無ければ空のまま）' : '印刷費・送料・駐車場代など'}
            />
          </>
        )}

        {sheet === 'staff' && (
          <>
            <h3>配置表<small>セルをクリックして配置／解除（時間は既定 {p.openTime}〜{p.closeTime}。細かい調整は下の明細で）</small></h3>
            {dates.length === 0 || data.staff.length === 0 ? (
              <p className="hint">{dates.length === 0 ? '基本情報で期間（開始日・終了日）を入力すると配置表が表示されます。' : '「スタッフ」マスタにスタッフを登録してください。'}</p>
            ) : (
              <div className="grid-wrap">
                <table className="grid matrix">
                  <thead>
                    <tr><th className="grid__corner" /><th style={{ minWidth: 170 }}>スタッフ</th>
                      {dates.map((d) => <th key={d} className={wOf(`day:${d}`) ? 'is-info' : ''} title={wOf(`day:${d}`)}>{shortDate(d)}</th>)}
                      <th>勤務日数</th></tr>
                  </thead>
                  <tbody>
                    {data.staff.map((s, i) => (
                      <tr key={s.id}>
                        <th className="grid__rownum">{i + 1}</th>
                        <td className="is-ro"><div className="grid__ro">{s.name}</div></td>
                        {dates.map((d) => {
                          const as = p.assignments.filter((a) => a.staffId === s.id && a.date === d);
                          const warn = as.some((a) => warnings.some((w) => w.severity === 'warn' && w.target.startsWith(`assign:${a.id}:`)));
                          return (
                            <td key={d} className={`matrix__cell${as.length ? ' is-on' : ''}${warn ? ' is-warn' : ''}`}>
                              <button onClick={() => toggleCell(s.id, d)} aria-label={`${s.name} ${shortDate(d)}`}>
                                {as.length ? as.map((a) => `${a.startTime}-${a.endTime}`).join(' / ') : '　'}
                              </button>
                            </td>
                          );
                        })}
                        <td className="is-ro"><div className="grid__ro" style={{ textAlign: 'right' }}>{new Set(p.assignments.filter((a) => a.staffId === s.id).map((a) => a.date)).size}</div></td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr><th className="grid__rownum">計</th><td>配置人数</td>
                      {dates.map((d) => <td key={d} style={{ textAlign: 'center' }}>{new Set(p.assignments.filter((a) => a.date === d).map((a) => a.staffId)).size}人</td>)}
                      <td /></tr>
                  </tfoot>
                </table>
              </div>
            )}

            <h3>配置明細<small>時給・交通費は空欄ならスタッフマスタの値（薄い文字）を使います</small></h3>
            <Grid
              rows={p.assignments} cols={assignCols} rowKey={(a) => a.id} deletable
              onChange={(rows) => set({ assignments: rows })}
              onAdd={() => set({ assignments: [...p.assignments, makeAssignment('', dates[0] ?? '')] })}
              addLabel="＋ 配置を追加"
              footer={[null, null, null, null, null, null, null, est.totalHours.toFixed(2), yen(est.laborCost), null]}
              emptyText="まだ誰も配置されていません"
            />
          </>
        )}

        {sheet === 'layout' && (
          <LayoutEditor
            mode="project" layout={p.layout} partTypes={data.partTypes} composites={data.composites}
            projectName={p.name} venueName={venue?.name ?? ''} venueAliases={venue?.reportNames} startDate={p.startDate} endDate={p.endDate} warnings={warnings}
            // レイアウトに置いた画像（フリーパーツ。Version 6.6）は、図と同じ 1 回の更新で、案件に入れる・外す（図で使っているものだけを残す）
            // 販促物のプレビュー画像（Version 7.1）も、同じ（別の項目 promoImages に持つ）
            onChange={(layout, extra) => onChange((x) => {
              let next: Project = { ...x, layout };
              if (extra?.images !== undefined) {
                const { images: _old, ...rest } = next;
                next = Object.keys(extra.images).length > 0 ? { ...rest, images: extra.images } : rest;
              }
              if (extra?.promoImages !== undefined) {
                const { promoImages: _old, ...rest } = next;
                next = Object.keys(extra.promoImages).length > 0 ? { ...rest, promoImages: extra.promoImages } : rest;
              }
              return next;
            })}
            images={p.images}
            promoImages={p.promoImages}
            // 全画面編集（Version 7.5）の間も、保存の状態（共有データ・この端末だけ）を、上の帯に出す（案件の見出しは、隠れる）
            sync={sync}
            promoBook={book}
            // スマホの幅では、ツールバー（版・用紙・PDF・画像・吸着・編集する層）を、見出しの「出力・設定」で開け閉めする（Version 7.2）。
            // 広い画面では、渡さない（いつも出ている）
            toolsOpen={phone ? toolsOpen : undefined}
            foreign={layoutForeign}
            // 出力の記録は、その時点の最新のレイアウトに足す（出力の処理中に、ほかの端末から届いた変更を消さない）
            onIssue={(version, fp, issuedAt) => onChange((x) => ({ ...x, layout: issueAs(x.layout, version, fp, issuedAt) }))}
            onAddPartTypes={onAddPartTypes}
            onReloadTemplate={venue ? () => {
              if (!window.confirm(`周辺環境を会場「${venue.name}」の雛形で置き換えます（配置済みパーツと、この案件の区画・動線は残ります）。\n寸法の確認状況は、雛形のものになります（雛形に記録が無ければ「未確認」に戻ります）。雛形にある未確認事項のうち、この案件に無い行を足します。\n\nよろしいですか？`)) return;
              onChange((x) => ({ ...x, layout: applyTemplate(x.layout, venue.template) }));
            } : undefined}
            onSaveAsTemplate={venue ? () => {
              if (window.confirm(`この周辺環境を会場「${venue.name}」の雛形として保存します。今後この会場で作る案件の初期状態になります（区画・動線・パーツは、雛形には入りません。会場図の置き方は、入ります）。よろしいですか？`)) onSaveVenueTemplate(venue.id, p);
            } : undefined}
            // 会場の基本レイアウト（Version 7.3）: いまの配置を、会場の行に、写しとして登録する。会場の無い案件では、登録できない
            onSaveAsBase={venue ? () => onSaveVenueBase(venue.id, p) : undefined}
            baseNote={venue?.base ? baseLabel(venue.base) : undefined}
            // 会場図（背景の画像）は、会場の行にある（1 会場に 1 枚）。会場の無い案件では、取り込めない（会場を登録してもらう）
            map={venue?.map}
            onSetMap={venue ? (m) => onSetVenueMap(venue.id, m) : undefined}
            mapFits={venue ? (m) => mapFits(venue, m) : undefined}
            venueTemplate={venue?.template}
            onSaveBgToTemplate={venue ? (bg) => onSaveVenueBg(venue.id, bg) : undefined}
            onNeedVenue={venue ? undefined : addVenue}
          />
        )}

        {sheet === 'estimate' && j && <JcosView project={p} j={j} generic={est} onChange={onChange} />}
        {sheet === 'estimate' && !j && (
          <div className="est">
            <table className="grid est__summary">
              <thead><tr><th className="grid__corner" /><th>項目</th><th style={{ width: 130 }}>金額</th><th>計算式</th></tr></thead>
              <tbody>
                {([
                  ['参加費売上', est.participationRevenue, 'Σ 予定個数 × 参加費', ''],
                  ['固定売上', est.fixedRevenue, '受託料など（基本情報）', ''],
                  ['売上 計', est.revenue, '', 'sum'],
                  ['人件費', est.laborCost, 'Σ（実働時間 × 時給 ＋ 交通費）', ''],
                  ['材料費', est.materialCost, 'Σ 予定個数 ×（1＋予備率）× 1個あたり材料原価', ''],
                  ['会場費', est.venueFee, `固定額 ＋ 日額 × ${est.days}日 ＋ 参加費売上 × 歩合`, ''],
                  ['備品費（レイアウト連動）', est.partsCost, 'Σ 配置個数 × 単価（日額のものは × 日数）', ''],
                  ['その他費用', est.otherCost, '基本情報の「その他費用」の合計', ''],
                  ['費用 計', est.totalCost, '', 'sum'],
                  ['利益', est.profit, '売上 計 − 費用 計', 'total'],
                ] as [string, number, string, string][]).map(([label, v, formula, cls], i) => (
                  <tr key={label} className={cls ? `est__${cls}` : ''}>
                    <th className="grid__rownum">{i + 1}</th>
                    <td className="is-ro"><div className="grid__ro est__label" data-formula={formula}>{label}</div></td>
                    <td className="is-ro"><div className={`grid__ro num${v < 0 ? ' neg' : ''}`}>{yen(v)}</div></td>
                    <td className="is-ro est__fcol"><div className="grid__ro formula">{formula}</div></td>
                  </tr>
                ))}
                <tr><th className="grid__rownum">11</th><td className="is-ro"><div className="grid__ro est__label" data-formula="利益 ÷ 売上 計">利益率</div></td>
                  <td className="is-ro"><div className="grid__ro num">{est.marginPct == null ? '—' : `${est.marginPct.toFixed(1)}%`}</div></td>
                  <td className="is-ro est__fcol"><div className="grid__ro formula">利益 ÷ 売上 計</div></td></tr>
                <tr><th className="grid__rownum">12</th><td className="is-ro"><div className="grid__ro est__label">参考: 総労働時間／制作席／その他の椅子</div></td>
                  <td className="is-ro"><div className="grid__ro num" data-testid="est-seats">{est.totalHours.toFixed(1)}h／制作席 {est.seats}席／その他 {est.otherSeats}脚</div></td>
                  <td className="is-ro est__fcol"><div className="grid__ro formula">制作席＝レイアウトの椅子のうち、役割が「制作席」のもの（役割はパーツ画面で設定）</div></td></tr>
                <tr><th className="grid__rownum">13</th><td className="is-ro"><div className="grid__ro est__label">参考: 必要な回転数（制作席 1 席・1 日あたり）</div></td>
                  <td className={wOf('layout:seats') ? 'is-warn' : 'is-ro'} title={wOf('layout:seats')}><div className="grid__ro num" data-testid="est-turns">{est.requiredTurns == null ? '—' : `${est.requiredTurns.toFixed(1)}回`}</div></td>
                  <td className="is-ro est__fcol"><div className="grid__ro formula">Σ 予定個数 ÷（制作席 × {est.days}日）。実施コンテンツに「上限回転数」を入力すると、席が足りない計算のときに警告します</div></td></tr>
              </tbody>
            </table>

            <h3>人件費の内訳</h3>
            <Grid
              rows={est.laborLines} rowKey={(l) => l.assignmentId}
              cols={[
                { key: 'date', title: '日付', width: 100, get: (l) => shortDate(l.date) },
                { key: 'name', title: 'スタッフ', width: 170, get: (l) => l.staffName },
                { key: 'hours', title: '実働(h)', width: 80, align: 'right', get: (l) => l.hours.toFixed(2) },
                { key: 'rate', title: '時給', width: 80, align: 'right', get: (l) => yen(l.rate) },
                { key: 'wage', title: '賃金', width: 90, align: 'right', get: (l) => yen(l.wage) },
                { key: 'tr', title: '交通費', width: 80, align: 'right', get: (l) => yen(l.transport) },
                { key: 'total', title: '小計', width: 100, align: 'right', get: (l) => yen(l.total) },
              ]}
              footer={[null, null, est.totalHours.toFixed(2), null, null, null, yen(est.laborCost)]}
              emptyText="スタッフ配置がありません"
            />

            <h3>材料費の内訳</h3>
            <Grid
              rows={est.contentLines} rowKey={(l) => l.id}
              cols={[
                { key: 'name', title: 'コンテンツ', width: 200, get: (l) => l.name },
                { key: 'count', title: '予定個数', width: 90, align: 'right', get: (l) => l.count },
                { key: 'spare', title: '予備率', width: 70, align: 'right', get: (l) => `${l.sparePct}%` },
                { key: 'unit', title: '材料原価/個', width: 100, align: 'right', get: (l) => yen(l.unitMaterialCost) },
                { key: 'mat', title: '材料費', width: 100, align: 'right', get: (l) => yen(l.materialCost) },
                { key: 'rev', title: '参加費売上', width: 100, align: 'right', get: (l) => yen(l.revenue) },
              ]}
              footer={[null, est.contentLines.reduce((s, l) => s + l.count, 0), null, null, yen(est.materialCost), yen(est.participationRevenue)]}
              emptyText="実施コンテンツがありません"
            />

            <h3>備品（レイアウトの配置個数と連動）</h3>
            <Grid
              rows={est.partLines} rowKey={(l) => l.partTypeId}
              cols={[
                { key: 'name', title: 'パーツ', width: 240, get: (l) => l.name },
                { key: 'count', title: '配置個数', width: 90, align: 'right', get: (l) => l.count, warn: (l) => wOf(`part:${l.partTypeId}`) },
                { key: 'stock', title: '保有数', width: 80, align: 'right', get: (l) => (l.stockQty > 0 ? l.stockQty : '—') },
                { key: 'unit', title: '単価', width: 90, align: 'right', get: (l) => `${yen(l.unitCost)}${l.costUnit === 'day' ? '/日' : ''}` },
                { key: 'cost', title: '費用', width: 100, align: 'right', get: (l) => yen(l.cost) },
              ]}
              footer={[null, est.partLines.reduce((s, l) => s + num(l.count), 0), null, null, yen(est.partsCost)]}
              emptyText="レイアウトにパーツが配置されていません"
            />
          </div>
        )}

        {sheet === 'quote' && quoteSheet}
      </div>

      <nav className="sheettabs">
        {SHEETS.map((s) => (
          <button key={s.id} className={sheet === s.id ? 'is-on' : ''} onClick={() => goSheet(s.id)} data-sheet={s.id}>{s.label}</button>
        ))}
      </nav>
    </div>
  );
}
