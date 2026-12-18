import { useEffect, useMemo, useRef, useState } from 'react';
import AuthButton from './components/AuthButton';
import Grid, { Col } from './components/Grid';
import LayoutThumb from './components/LayoutThumb';
import { ContentMaster, PartMaster, StaffMaster, VenueMaster } from './components/Masters';
import ProjectView, { Sheet } from './components/ProjectView';
import QuoteView from './components/QuoteView';
import ReportImport, { forgetReportImports } from './components/ReportImport';
import { MembersPanel, NoticeList, ReportTable, SharedPhasePanel, SpaceBar } from './components/Shared';
import { PHONE, useMediaQuery } from './components/useMedia';
import { useAuth } from './contexts/AuthContext';
import { baseLabel, baseOf, fitBase, hasSources, hasSurroundings, pastLayouts, projectFromBase, projectFromLayout } from './domain/base';
import { estimate } from './domain/calc';
import { withMap } from './domain/figure';
import { projectMoney } from './domain/jcos';
import { emptyLayout, templateOf, venueEnv, withFinish } from './domain/layout';
import { shownStatus, venueKey, withVenueAlias } from './domain/report';
import { matchVenue } from './domain/reportImport';
import { duplicateProject, newProject, newVenue, sampleData } from './domain/seed';
import { listDates, localDate, shortDate, yen } from './domain/util';
import { withoutQuoteBox } from './domain/quote';
import { projectWarnings } from './domain/warnings';
import { isFirebaseConfigured } from './firebase';
import { TEAM_GUARD } from './store/paths';
import { isEmptyData } from './store/localData';
import { MigrationReport } from './store/sharedLogic';
import { downloadJson, hydrateData, useAppData } from './store/useAppData';
import { Project, Venue } from './types';
import './styles/app.css';

type Tab = 'projects' | 'quotes' | 'staff' | 'venues' | 'contents' | 'parts' | 'data' | 'members';
const TABS: { id: Tab; label: string }[] = [
  { id: 'projects', label: '案件' },
  { id: 'quotes', label: '見積書' },
  { id: 'staff', label: 'スタッフ' },
  { id: 'venues', label: '会場' },
  { id: 'contents', label: 'コンテンツ' },
  { id: 'parts', label: 'パーツ' },
  { id: 'data', label: 'データ' },
];

/** 最初の画面の「最近のレイアウト」に並べる数 */
const RECENT_LAYOUTS = 4;
/** 「過去のレイアウトから選ぶ」に並べる数（新しいものから。小さい図を、たくさん描かない） */
const PAST_LAYOUTS = 12;

/** JCOS 案件で、アルバイトを配置していないときの注意（一覧の「利益」のセル・カードに出す） */
const NO_STAFF_NOTE = 'アルバイト代を 0 円で計算しています（配置した日・人数が、まだ入っていません）。確定した実績ではありません。';

export default function App() {
  const store = useAppData();
  const { setMaster, space, shared, usable } = store;
  // 見積書の入れ物（案件を使わずに作った見積書を持つ、特別な案件。Version 7）は、案件としては見せない。
  // 案件一覧・試算・日報・マスタの画面には、入れ物を外したデータ（data）を渡す。入れ物を含むデータ（store.data）を使うのは、見積書の画面と、バックアップの保存だけ
  const data = useMemo(() => withoutQuoteBox(store.data), [store.data]);
  const quoteCount = useMemo(() => store.data.projects.reduce((n, p) => n + (p.quotes?.length ?? 0), 0), [store.data.projects]);
  // 最初の画面の「＋ 見積書を作る」から「見積書」を開いたときは、作る欄を開いておく
  const [quoteStart, setQuoteStart] = useState(false);
  const { user, signOut } = useAuth();
  const [tab, setTab] = useState<Tab>('projects');
  const [openId, setOpenId] = useState<string | null>(null);
  // 開いている案件で、見せているシート。案件を開くたびに、決め直す（最初の画面から、レイアウトを直に開く。Version 6.4・Issue #109。ふつうは、基本情報から）。
  // シートの切り替えも、ここで持つ（Version 7.2）: レイアウトのシートを見せているかを、同じ回の描画で、画面の全体（下の layoutOpen）に効かせるため
  const [openSheet, setOpenSheet] = useState<Sheet>('basic');
  const openProject = (id: string, sheet: 'basic' | 'layout' = 'basic') => { setOpenSheet(sheet); setOpenId(id); };
  // 「新しいレイアウトを作る」の、会場を選ぶ欄を開いているか
  const [picking, setPicking] = useState(false);
  // 会場を選んだあとの「何から作るか」の欄（Version 7.3）。選んだ会場の ID と、「過去のレイアウトから選ぶ」の一覧を開いているか
  const [pickVenueId, setPickVenueId] = useState<string | null>(null);
  const [pickPast, setPickPast] = useState(false);
  const pickHowRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const open = data.projects.find((p) => p.id === openId);
  const signedIn = store.canShare;
  const onShared = space === 'shared';
  // 名簿を扱えるのは、管理者と、メンバー制がまだ適用されていない間（準備のため）のログイン中の人
  const canManageMembers = signedIn && !['off', 'checking', 'unregistered', 'error'].includes(shared.phase)
    && (shared.role === 'owner' || shared.role === 'open' || (!shared.enforced && shared.role !== 'none'));
  const tabs = canManageMembers ? [...TABS, { id: 'members' as Tab, label: 'メンバー' }] : TABS;

  // 置き場所を切り替えたら、開いている案件を閉じる（別の入れ物の案件なので）
  const changeSpace = (s: typeof space) => { setOpenId(null); store.setSpace(s); };
  // 開いていた案件が無くなった（ほかの端末で削除された）ときは、一覧に戻して知らせる
  const lastOpen = useRef<{ id: string; name: string } | null>(null);
  // 置き場所が変わった（ログイン・ログアウトによる自動の切り替えを含む）ら、開いていた案件を黙って閉じる
  // （別の入れ物の案件なので。同じ ID の案件がもう一方にあっても、気付かないまま別の入れ物を編集しないようにする）
  const shownSpace = useRef(space);
  useEffect(() => {
    if (shownSpace.current === space) return;
    shownSpace.current = space;
    lastOpen.current = null;
    setOpenId(null);
  }, [space]);
  useEffect(() => {
    if (open) { lastOpen.current = { id: open.id, name: open.name }; return; }
    if (!openId) { lastOpen.current = null; return; }
    if (!usable) return;                          // 共有データの確認中。戻ったときにまだあれば、そのまま開く
    if (lastOpen.current?.id === openId && onShared) {
      store.notify('info', `開いていた案件「${lastOpen.current.name || '名称未設定'}」は、共有データから無くなりました（ほかの端末で削除された可能性があります）。`);
    }
    lastOpen.current = null;
    setOpenId(null);
  }, [open, openId, usable, onShared, store]);
  useEffect(() => { if (tab === 'members' && !canManageMembers) setTab('projects'); }, [tab, canManageMembers]);
  // ログアウト・アカウントの切り替えのときに、「日報から案件を作成・更新」で読んだ日報を捨てる（前のアカウントの権限で読んだ内容を、残さない）。
  // 案件一覧が画面に出ていないとき（ほかのタブ・案件の画面）のログアウトでも、捨てる
  const uid = user?.uid ?? '';
  useEffect(() => forgetReportImports, [uid]);

  // 一覧の金額: JCOS 案件は 請求・実費・粗利、それ以外は従来の 売上・費用・利益
  const rows = useMemo(
    () => data.projects.map((p) => {
      const est = estimate(p, data);
      return { p, est, money: projectMoney(p, data, est), warn: projectWarnings(p, data).filter((w) => w.severity === 'warn').length };
    }),
    [data],
  );
  // スマホ幅では、表の代わりにカードで並べる（カード全体を押して開く。表は右端の「開く」まで横スクロールが要るため）
  const phone = useMediaQuery(PHONE);
  type Row = (typeof rows)[number];
  const venueName = (id: string) => data.venues.find((v) => v.id === id)?.name ?? '';
  // 今日の日付（端末の日付）。一覧の「状態」を、会期中は「開催中」と出すために使う
  const today = localDate();
  const period = (p: Project) => {
    const d = listDates(p.startDate, p.endDate);
    return d.length ? `${shortDate(d[0])}〜${shortDate(d[d.length - 1])}（${d.length}日）` : '';
  };
  const cols: Col<Row>[] = [
    { key: 'name', title: '案件名', width: 200, get: (r) => r.p.name || '（名称未設定）', onOpen: (r) => openProject(r.p.id) },
    { key: 'venue', title: '会場', width: 140, get: (r) => venueName(r.p.venueId) },
    { key: 'period', title: '期間', width: 200, get: (r) => period(r.p) },
    { key: 'contents', title: 'コンテンツ', width: 150, get: (r) => r.est.contentLines.map((l) => l.name).join('、') },
    // 状態: 会期中は「開催中」と出す（保存してある状態は変えない。決め方は domain/report.ts の shownStatus）
    { key: 'status', title: '状態', width: 70, get: (r) => shownStatus(r.p, today).label },
    { key: 'rev', title: '売上', width: 100, align: 'right', get: (r) => yen(r.money.revenue) },
    { key: 'cost', title: '費用', width: 100, align: 'right', get: (r) => yen(r.money.cost) },
    {
      key: 'profit', title: '利益', width: 110, align: 'right', get: (r) => `${yen(r.money.profit)}${r.money.jcos ? '（粗利）' : ''}`,
      // JCOS 案件で、アルバイトを配置していない間は、粗利が確定した実績に見えないよう、印を付ける
      warn: (r) => [r.money.profit < 0 ? '赤字の試算です' : '', r.money.noStaff ? NO_STAFF_NOTE : ''].filter(Boolean).join(' ／ ') || undefined,
    },
    { key: 'warn', title: '警告', width: 60, align: 'right', get: (r) => (r.warn ? `⚠ ${r.warn}` : '') },
  ];

  const create = () => {
    const p = newProject(data.venues.length === 1 ? data.venues[0] : undefined);
    store.addProject(p);
    openProject(p.id);
  };
  /**
   * 案件の画面から、会場を足す（会場タブへ行かずに、その場で登録する）。使う会場を返す（やめたら null）。
   * 同じ会場名（全角/半角・空白・英字の大小だけの違いを含む）が登録済みなら、新しく作らずに、その会場を返す（重複して登録しない）。
   * 記号・括弧だけが違う会場があるときは、同じ会場かどうかを確かめる。
   */
  const addVenueByName = (raw: string): Venue | null => {
    const name = raw.trim();
    if (!venueKey(name)) return null;
    const m = matchVenue(venueKey(name), data.venues);
    if (m.state === 'known') return m.venue;
    if (m.state === 'similar') {
      const same = m.candidates[0];
      if (window.confirm(`会場マスタに、記号・空白だけが違う会場「${same.name || '（名称未設定）'}」があります。\n\n［OK］同じ会場なので、「${same.name || '（名称未設定）'}」を使う\n［キャンセル］別の会場として「${name}」を新しく登録する`)) return same;
    }
    const v = { ...newVenue(), name };
    setMaster('venues', [...data.venues, v]);
    return v;
  };
  // ── レイアウトへの導線（Version 6.4・Issue #109） ──
  // 最初の画面から、レイアウトを直に作る・開く（案件を作って基本情報を通る、会場タブへ行く、の遠回りを無くす）。
  // データの形は変えない: レイアウトは、案件の 1 枚のシートのまま。「新しいレイアウト」は、案件を 1 件作って、レイアウトのシートから開く
  const closePick = () => { setPicking(false); setPickVenueId(null); setPickPast(false); };
  /** 作った案件を足して、レイアウトのシートから開く */
  const startLayout = (p: Project) => {
    store.addProject(p);
    closePick();
    openProject(p.id, 'layout');
  };
  const createLayout = (venue?: Venue) => startLayout(newProject(venue));
  const createLayoutAtNewVenue = () => {
    const name = window.prompt('新しい会場の名前を入力してください（日報を同期する案件は、日報の「会場」と同じ書き方にしてください）');
    if (name == null) return;
    const v = addVenueByName(name);
    // 同じ名前の会場が、もう登録されていれば、その会場になる（基本レイアウト・これまでのレイアウトがあれば、何から作るかを選べる）
    if (v) chooseVenue(v);
  };
  // ── 何から作るか（Version 7.3） ──
  // 会場を選んだら、その会場で使えるものを並べる: 基本レイアウト（会場に登録した、いつもの配置）・前回のレイアウト・過去のレイアウト・会場の周辺環境だけ・白紙。
  // どれも、新しい案件を 1 件作って、図だけを写す（元の案件・基本レイアウトは、変えない。domain/base.ts）
  const pickVenue = pickVenueId ? data.venues.find((v) => v.id === pickVenueId) : undefined;
  const pickSources = useMemo(() => (pickVenueId ? pastLayouts(data.projects, pickVenueId) : []), [data.projects, pickVenueId]);
  // 選んでいた会場が無くなった（ほかの端末で削除された）ら、会場を選ぶところへ戻す
  useEffect(() => { if (pickVenueId && !pickVenue) { setPickVenueId(null); setPickPast(false); } }, [pickVenueId, pickVenue]);
  /**
   * 会場を選ぶ（「何から作るか」の欄を開く）。会場の画面から来たときは、欄が見える位置へ送る。
   * 選べるものが無い会場（基本レイアウト・これまでのレイアウト・雛形の、どれも無い）は、聞かずに、そのまま作る（これまでと同じ、1 回の操作）
   */
  const chooseVenue = (v: Venue) => {
    if (!hasSources(v, data.projects)) { createLayout(v); return; }
    setPicking(true); setPickVenueId(v.id); setPickPast(false);
  };
  useEffect(() => {
    if (!pickVenueId) return;
    const el = pickHowRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.top > window.innerHeight * 0.6) window.scrollTo(window.scrollX, Math.max(0, r.top + window.scrollY - 70));
  }, [pickVenueId, tab]);
  /** 白紙から（会場は、選んだ会場。会場費は、会場の既定値。図は、何も置いていないところから） */
  // （雛形に周辺環境が無い会場〔図面サイズ・未確認事項だけを決めてある会場〕では、雛形の図面サイズ・未確認事項を引き継ぐ。
  //   「会場の周辺環境だけで作成」が出ない会場でも、会場の未確認事項が、新しい図から落ちないように）
  const createBlankAt = (v: Venue) => startLayout(hasSurroundings(v) ? { ...newProject(v), layout: withFinish(emptyLayout()) } : newProject(v));
  /** 共有データの最新の内容を、受け取れていない（オフライン・最後に受信した内容を表示している）。この間は、ほかの端末の登録を、確かめずに置き換えかねない操作を、止める */
  const sharedStale = onShared && (!shared.online || shared.fromCache);
  /**
   * いまの配置を、会場の基本レイアウトとして登録する（案件のレイアウトの編集画面から）。登録済みなら、置き換える前に確かめる。
   * 会場の行の、ほかの項目（雛形・会場情報・会場図・会場費・メモ・別名）には、触れない。案件は、変えない
   */
  const saveVenueBase = (venueId: string, p: Project) => {
    const v = data.venues.find((x) => x.id === venueId);
    if (!v) return;
    // 共有データの最新の内容を受け取れていない間は、登録しない（ほかの端末が登録した基本レイアウトを、確かめずに置き換えてしまうため。「共有へコピー」と同じ扱い）
    if (sharedStale) { alert('共有データの最新の内容を確認できていないため、いまは、基本レイアウトを登録できません。\n接続を確認して、少し待ってから、もう一度お試しください。'); return; }
    const name = v.name.trim() || '（名称未設定の会場）';
    if (v.base && !window.confirm(`会場「${name}」には、基本レイアウトが登録済みです（${baseLabel(v.base)}）。\nいまの配置（パーツ ${p.layout.items.length} 個）で、置き換えますか？\n\nこれまでに作った案件と、この案件は、変わりません。`)) return;
    const fit = fitBase(v, baseOf(p));
    if (!fit.base) {
      alert('配置か、会場図（背景の画像）が大きすぎるため、基本レイアウトに登録できませんでした。会場図を小さい画像に入れ替えるか、図に置いた画像を減らしてから、もう一度お試しください。');
      return;
    }
    const base = fit.base;
    setMaster('venues', data.venues.map((x) => (x.id === venueId ? { ...x, base } : x)));
    store.notify(fit.dropped ? 'warn' : 'info', fit.dropped
      ? `会場「${name}」の基本レイアウトに登録しました。図に置いた画像は、大きすぎるため、入れていません（基本レイアウトから作った図では、画像なしの枠になります）。`
      : `会場「${name}」の基本レイアウトに登録しました。次にこの会場でレイアウトを作るときに、「基本レイアウトから作成」を選べます。`);
  };
  // 最近のレイアウト: 案件の更新が新しい順（レイアウト以外の更新でも、新しくなる。更新時刻は、案件ごとに 1 つ）
  const recent = useMemo(
    () => [...data.projects].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, RECENT_LAYOUTS),
    [data.projects],
  );
  // 複製は新しい案件として V1 から始める。コンテンツ・費用・レイアウトを複製し、スタッフ配置は引き継がない（作業ログ D-19）
  const duplicate = (p: Project) => {
    store.addProject(duplicateProject(p));
    if (p.assignments.length > 0) store.notify('info', `案件「${p.name || '名称未設定'}（コピー）」を作りました。コンテンツ・費用・レイアウトを複製しています（スタッフ配置 ${p.assignments.length} 件は引き継いでいません）。`);
  };
  const remove = (p: Project) => {
    // 見積書は、案件の中に持つので、案件を消すと、一緒に消える（いくつかの会場をまとめた見積書も、1 件目の案件に置いている）
    const quotes = p.quotes?.length ?? 0;
    const withQuotes = quotes > 0 ? `\nこの案件に置いている見積書 ${quotes} 件も、一緒に消えます（出力済みの PDF は、消えません）。\n\n` : '';
    if (window.confirm(`案件「${p.name || '名称未設定'}」を削除します。元に戻せません。${withQuotes}よろしいですか？`)) store.removeProject(p.id);
  };

  // 表示中の置き場所のデータを、そのままファイルに保存する
  // 見積書の入れ物（案件を使わずに作った見積書）も、一緒に保存する
  const exportJson = () => downloadJson(`workshop-planner-backup-${onShared ? '共有データ' : 'この端末'}-${localDate()}.json`, store.data);
  // サンプルの読み込み・バックアップからの復元は、必ず「この端末だけのデータ」に入れる。共有データには触れない
  // （共有データへ入れたいものは、案件一覧の「共有へコピー」で 1 件ずつ移す）
  const intoLocal = (what: string) =>
    isEmptyData(store.local)
    || window.confirm(`「この端末だけのデータ」を、${what}ですべて置き換えます。${signedIn ? '\n共有データは変わりません。' : ''}\n\nよろしいですか？`);
  const importJson = async (file: File) => {
    try {
      const d = hydrateData(JSON.parse(await file.text()));
      if (intoLocal(`バックアップ（案件 ${withoutQuoteBox(d).projects.length} 件）`)) {
        setOpenId(null);
        store.replaceLocal(d);
        setTab('projects');
        if (signedIn) store.notify('info', 'バックアップは「この端末だけのデータ」として読み込みました。共有データは変わっていません。');
      }
    } catch {
      alert('ファイルを読み込めませんでした（JSON 形式ではありません）。');
    }
  };
  const loadSample = () => {
    if (!intoLocal('サンプルデータ')) return;
    setOpenId(null);
    store.replaceLocal(sampleData());
    setTab('projects');
    if (signedIn) store.notify('info', 'サンプルは「この端末だけのデータ」に読み込みました。共有データは変わっていません。共有で使う案件は、案件一覧の「共有へコピー」で移せます。');
  };
  const copyTo = (p: Project) => {
    const to = onShared ? 'local' : 'shared';
    const dest = to === 'shared' ? '共有データ' : 'この端末だけのデータ';
    if (to === 'shared' && shared.phase !== 'ready') { alert('共有データを使える状態になっていません。画面上部の帯で「共有データ」を選び、状態を確認してください。'); return; }
    // 共有側の最新の内容を受け取れていない間は、コピーしない（「共有側に無い」と判断したものを、上書きしてしまうため）
    if (to === 'shared' && (!shared.online || shared.fromCache)) { alert('共有データの最新の内容を確認できていないため、いまはコピーできません。\n接続を確認して、少し待ってから、もう一度お試しください。'); return; }
    if (!window.confirm(`案件「${p.name || '名称未設定'}」を、${dest}へコピーします。\n案件が使っている会場・コンテンツ・スタッフ・パーツのうち、コピー先に無いものも一緒に追加します（既にあるものは上書きしません）。\n\nよろしいですか？`)) return;
    void store.copyProject(p.id, to);   // 結果は、画面上部のお知らせに出る
  };
  const logout = async () => {
    const unsent = await store.beforeSignOut();
    if (unsent > 0) {
      if (!window.confirm(`まだ共有データに送れていない変更が ${unsent} 件あります。\nログアウトすると、この変更は破棄されます（接続できる状態で少し待つと送信されます）。\n\nログアウトしますか？`)) return;
      store.discardUnsent();
    }
    await signOut();
  };

  const sharedLabel = (): string => {
    switch (shared.phase) {
      case 'ready':
        if (shared.unsent > 0) return !shared.online ? `オフライン（未送信 ${shared.unsent} 件）` : shared.stalled ? `送信待ち（未送信 ${shared.unsent} 件）` : '同期中…';
        return !shared.online ? 'オフライン（最後に受信した内容を表示）' : shared.fromCache ? '同期中…' : '保存済み';
      case 'checking': return '共有データを確認中…';
      case 'migrating': return '移行中…';
      case 'unregistered': return '未登録のアカウント';
      case 'error': return '共有データを確認できません';
      default: return '共有データは準備中';
    }
  };
  const syncLabel = !isFirebaseConfigured
    ? TEAM_GUARD.ok ? 'この端末に保存（Firebase 未設定）' : 'この端末に保存（共有データは停止中）'
    : !user ? 'この端末に保存（未ログイン）'
    : onShared ? sharedLabel()
    : `この端末に保存${shared.unsent > 0 ? `／共有: 未送信 ${shared.unsent} 件` : ''}`;
  const syncTone = onShared && (shared.phase === 'error' || shared.phase === 'unregistered') ? 'error' : onShared ? 'shared' : 'local';
  // スマホの幅のレイアウトの画面の見出し（Version 7.2）に出す、短い文。場所が狭い（全角 7 文字 × 2 行まで）ので、長い文は、要点だけにする
  // （そのままだと、「オフライン（最後に受信した内容を表示）」は途中で切れ、「この端末に保存／共有: 未送信 N 件」は、件数が切れる）
  const syncShort = onShared && shared.phase === 'ready' && !shared.online && shared.unsent === 0 ? 'オフライン'
    : !onShared && isFirebaseConfigured && user && shared.unsent > 0 ? `端末に保存／未送信 ${shared.unsent} 件`
    : syncLabel;
  const metaReport = (shared.report ?? (shared.meta?.report as MigrationReport | undefined)) || null;
  // 案件のレイアウトのシートを見せているか（Version 7.2）。スマホの幅では、その間、アプリの見出し・置き場所の帯・上のタブを畳んで、図の場所を広く取る
  // （畳むのは、スタイルの側。app.css の .app--layout。戻るのは、案件の見出しの「←」と、下のシートタブ）
  const layoutOpen = usable && tab === 'projects' && !!open && openSheet === 'layout';

  return (
    <div className={`app${layoutOpen ? ' app--layout' : ''}`}>
      <header className="app__head">
        <h1>KitaKita Lab ワークショップ運営プランナー</h1>
        <span className={`sync sync--${syncTone}`}>{syncLabel}</span>
        <AuthButton onSignOut={logout} />
      </header>
      <SpaceBar store={{ ...store, setSpace: changeSpace }} signedIn={signedIn} configured={isFirebaseConfigured} />
      <nav className="app__tabs">
        {tabs.map((t) => (
          <button key={t.id} className={tab === t.id ? 'is-on' : ''} onClick={() => { setTab(t.id); setOpenId(null); setQuoteStart(false); }} data-tab={t.id}>{t.label}</button>
        ))}
      </nav>

      <main className="app__main">
        <NoticeList notices={store.notices} onDismiss={store.dismissNotice} />
        {tab === 'members' && canManageMembers && <MembersPanel shared={shared} session={store.session} />}
        {tab !== 'members' && tab !== 'data' && !usable && (
          <SharedPhasePanel shared={shared} session={store.session} onUseLocal={() => changeSpace('local')} />
        )}
        {usable && <>
        {tab === 'projects' && open && (
          <ProjectView
            key={open.id} sheet={openSheet} onSheet={setOpenSheet}
            project={open} data={data} onBack={() => setOpenId(null)}
            space={space} current={() => store.getProject(open.id)}
            sync={{ label: syncLabel, short: syncShort, tone: syncTone }}
            onChange={(fn) => store.updateProject(open.id, fn)}
            layoutForeign={space === 'shared' ? shared.foreign[`projects/${open.id}`] ?? 0 : 0}
            // 会場のもの（区画・動線を除く周辺環境）だけを、雛形に写す（domain/layout.ts の templateOf）
            onSaveVenueTemplate={(venueId, p) => setMaster('venues', data.venues.map((v) => (v.id === venueId
              ? { ...v, template: templateOf(p.layout, v.template) }
              : v)))}
            onSaveVenueBase={saveVenueBase}
            // 会場図（背景の画像。Version 6.5）は、会場の行に持つ（1 会場に 1 枚）。置き方を、雛形にも保存すると、次にこの会場で作る図に、同じ置き方で敷かれる
            onSetVenueMap={(venueId, map) => setMaster('venues', data.venues.map((v) => (v.id === venueId ? withMap(v, map) : v)))}
            onSaveVenueBg={(venueId, bg) => setMaster('venues', data.venues.map((v) => (v.id === venueId ? { ...v, template: { ...v.template, bg: { ...bg } } } : v)))}
            // レイアウトのファイルを読み込んだときに、パーツマスタに無いパーツを足す（単価 0 円・保有数 0。domain/layoutFile.ts）
            onAddPartTypes={(parts) => setMaster('partTypes', [...data.partTypes, ...parts])}
            onAddVenueAlias={(venueId, name) => {
              // 書き込む直前にも確かめる（domain/report.ts の checkAlias。ほかの会場として登録済みの名前・根拠の無い名前は、別名に足さない）
              const r = withVenueAlias(data.venues, venueId, name);
              if (r.ok) { setMaster('venues', r.venues); return; }
              if (r.check.reason === 'other-venue') store.notify('warn', `「${name.trim()}」は、別の会場「${r.check.other?.name ?? ''}」として登録されているため、別名には登録していません。`);
              else if (r.check.reason !== 'already') store.notify('warn', `「${name.trim()}」は、この会場の別の書き方だと確かめられないため、別名には登録していません（登録するときは、「会場」タブで入力してください）。`);
            }}
            onAddVenue={addVenueByName}
            quoteSheet={<QuoteView data={store.data} projectId={open.id} addProject={store.addProject} updateProject={store.updateProject} />}
          />
        )}
        {tab === 'projects' && !open && (
          <section className="home" data-testid="home-layouts">
            <h2>レイアウト<small>図面を新しく作る・続きを編集する</small></h2>
            <div className="home__new">
              <button className="primary" onClick={() => (picking ? closePick() : setPicking(true))} data-testid="new-layout" aria-expanded={picking}>＋ 新しいレイアウトを作る</button>
            </div>
            {picking && !pickVenue && (
              <div className="panel home__pick" data-testid="new-layout-pick">
                <div className="panel__title">どの会場のレイアウトを作りますか？</div>
                <div className="home__venues">
                  {data.venues.map((v) => (
                    <button key={v.id} onClick={() => chooseVenue(v)} data-testid="new-layout-venue">{v.name.trim() || '（名称未設定の会場）'}</button>
                  ))}
                  <button className="home__alt" onClick={createLayoutAtNewVenue} data-testid="new-layout-newvenue">＋ 新しい会場を登録して作る</button>
                  <button className="home__alt" onClick={() => createLayout()} data-testid="new-layout-blank">会場を決めずに作る（白紙）</button>
                </div>
                <div className="panel__hint">
                  会場を選ぶと、その会場の基本レイアウト・前回のレイアウト・周辺環境の雛形から、作り方を選べます。
                </div>
              </div>
            )}
            {picking && pickVenue && (
              <div className="panel home__pick home__pick--how" data-testid="new-layout-how" ref={pickHowRef}>
                <div className="panel__title">「{pickVenue.name.trim() || '（名称未設定の会場）'}」のレイアウトを、何から作りますか？</div>
                <div className="lsrc">
                  {/* 1. 基本レイアウト（会場に登録した、いつもの配置）。登録が無ければ、押せない（登録のしかたを、添える） */}
                  <button
                    className={`lcard lsrc__card${pickVenue.base ? ' lsrc__card--main' : ''}`} disabled={!pickVenue.base} data-testid="new-layout-from-base"
                    onClick={() => { const p = projectFromBase(pickVenue); if (p) startLayout(p); }}
                  >
                    {pickVenue.base && (
                      <span className="lcard__thumb" aria-hidden="true">
                        <LayoutThumb layout={pickVenue.base.layout} images={pickVenue.base.images} partTypes={data.partTypes} venue={pickVenue} hatchId="kkl-hatch-src-base" />
                      </span>
                    )}
                    <span className="lsrc__name">基本レイアウトから作成{pickVenue.base && <span className="lsrc__badge">おすすめ</span>}</span>
                    <span className="lsrc__sub">
                      {pickVenue.base
                        ? `いつもの配置から始めます（登録 ${baseLabel(pickVenue.base)}）`
                        : 'まだ登録されていません。レイアウトの編集画面の「この配置を会場の基本レイアウトに登録」で、登録できます'}
                    </span>
                  </button>
                  {/* 2. 前回のレイアウト（この会場で、いちばん新しい案件の図） */}
                  {pickSources[0] && (
                    <button className="lcard lsrc__card" onClick={() => startLayout(projectFromLayout(pickVenue, pickSources[0]))} data-testid="new-layout-from-last">
                      <span className="lcard__thumb" aria-hidden="true">
                        <LayoutThumb layout={pickSources[0].layout} images={pickSources[0].images} partTypes={data.partTypes} venue={pickVenue} name={pickSources[0].name} startDate={pickSources[0].startDate} endDate={pickSources[0].endDate} hatchId="kkl-hatch-src-last" />
                      </span>
                      <span className="lsrc__name">前回のレイアウトから作成</span>
                      <span className="lsrc__sub">{pickSources[0].name || '（名称未設定）'}{period(pickSources[0]) ? `・${period(pickSources[0])}` : ''}・パーツ {pickSources[0].layout.items.length} 個</span>
                    </button>
                  )}
                  {/* 4. 会場の周辺環境だけ（会場の雛形。これまでの作り方） */}
                  {hasSurroundings(pickVenue) && (
                    <button className="lcard lsrc__card" onClick={() => createLayout(pickVenue)} data-testid="new-layout-from-template">
                      <span className="lcard__thumb" aria-hidden="true">
                        <LayoutThumb layout={pickVenue.template} partTypes={data.partTypes} venue={pickVenue} hatchId="kkl-hatch-src-tpl" />
                      </span>
                      <span className="lsrc__name">会場の周辺環境だけで作成</span>
                      <span className="lsrc__sub">
                        {venueEnv(pickVenue.template.env).length > 0
                          ? `通路・店舗などの雛形（${venueEnv(pickVenue.template.env).length} 個）だけが入った図から始めます`
                          : '会場図（背景）だけを敷いた図から始めます'}
                      </span>
                    </button>
                  )}
                </div>
                <div className="home__venues">
                  {/* 3. 過去のレイアウトから選ぶ（2 件以上あるとき。1 件だけなら、「前回」と同じ） */}
                  {pickSources.length > 1 && (
                    <button onClick={() => setPickPast((v) => !v)} aria-expanded={pickPast} data-testid="new-layout-from-past">過去のレイアウトから選ぶ（{pickSources.length} 件）</button>
                  )}
                  {/* 5. 白紙 */}
                  <button className="home__alt" onClick={() => createBlankAt(pickVenue)} data-testid="new-layout-empty">白紙から作成</button>
                  <button className="home__alt" onClick={() => { setPickVenueId(null); setPickPast(false); }} data-testid="new-layout-back">← 会場を選び直す</button>
                </div>
                {pickPast && pickSources.length > 1 && (
                  <div className="lrecent lsrc__past" data-testid="new-layout-past-list">
                    {pickSources.slice(0, PAST_LAYOUTS).map((p, i) => (
                      <button key={p.id} className="lcard" onClick={() => startLayout(projectFromLayout(pickVenue, p))} aria-label={`「${p.name || '名称未設定'}」のレイアウトを写して、新しく作る`} data-testid="new-layout-past">
                        <span className="lcard__thumb" aria-hidden="true">
                          <LayoutThumb layout={p.layout} images={p.images} partTypes={data.partTypes} venue={pickVenue} name={p.name} startDate={p.startDate} endDate={p.endDate} hatchId={`kkl-hatch-src-past-${i}`} />
                        </span>
                        <span className="lcard__name">{p.name || '（名称未設定）'}</span>
                        <span className="lcard__sub">{period(p) || '会期未入力'}・パーツ {p.layout.items.length} 個</span>
                      </button>
                    ))}
                  </div>
                )}
                {pickPast && pickSources.length > PAST_LAYOUTS && <div className="panel__hint">新しいものから {PAST_LAYOUTS} 件を出しています。</div>}
                <div className="panel__hint" data-testid="new-layout-how-hint">
                  どれを選んでも、案件が 1 件、新しく作られ、図だけを写します（元の案件・基本レイアウトは、変わりません）。案件名・会期・見積書・収支・スタッフ配置・販促物の控えは、引き継ぎません。
                </div>
              </div>
            )}
            {recent.length > 0 && (
              <>
                <h3>最近のレイアウト<small>案件の更新が新しい順。押すと、レイアウトの編集を開きます</small></h3>
                <div className="lrecent" data-testid="recent-layouts">
                  {recent.map((p, i) => (
                    <button key={p.id} className="lcard" onClick={() => openProject(p.id, 'layout')} aria-label={`「${p.name || '名称未設定'}」のレイアウトを編集`} data-testid="recent-layout">
                      <span className="lcard__thumb" aria-hidden="true">
                        <LayoutThumb layout={p.layout} images={p.images} partTypes={data.partTypes} venue={data.venues.find((v) => v.id === p.venueId)} name={p.name} startDate={p.startDate} endDate={p.endDate} hatchId={`kkl-hatch-${i}`} />
                      </span>
                      <span className="lcard__name">{p.name || '（名称未設定）'}</span>
                      <span className="lcard__sub">{venueName(p.venueId) || '会場未選択'}・備品 {p.layout.items.length} 点</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </section>
        )}
        {tab === 'projects' && !open && (
          <section className="home" data-testid="home-quotes">
            <h2>見積書<small>取引先に出す見積書を作る・続きを編集する</small></h2>
            <div className="home__new home__new--row">
              <button className="primary" onClick={() => { setQuoteStart(true); setTab('quotes'); }} data-testid="home-quote-new">＋ 見積書を作る</button>
              <button onClick={() => { setQuoteStart(false); setTab('quotes'); }} data-testid="home-quote-list">見積書の一覧（{quoteCount} 件）</button>
            </div>
          </section>
        )}
        {tab === 'quotes' && (
          <section data-testid="quotes-screen">
            <h2>見積書<small>案件（会場・会期）から作る・案件を使わずに作る。A4 縦の PDF で出力します</small></h2>
            <QuoteView key={`${space}/${quoteStart ? 'new' : 'list'}`} data={store.data} addProject={store.addProject} updateProject={store.updateProject} startNew={quoteStart} />
          </section>
        )}
        {tab === 'projects' && !open && (
          <section>
            <h2>案件一覧<small>開催済みの案件は「日報から案件を作成・更新」、開催予定の案件は「＋ 新しい案件」で作ります</small></h2>
            <ReportImport
              data={data} scope={space} live={space !== 'shared' || (shared.online && !shared.fromCache)}
              getProject={store.getProject} updateProject={store.updateProject} addProject={store.addProject}
              setVenues={(venues) => setMaster('venues', venues)} notify={store.notify} onOpen={(id) => openProject(id)}
            />
            {phone ? (
              <div className="plist" data-testid="project-cards">
                {rows.length === 0 && <p className="hint">案件がありません。開催済みの案件は上の「日報から案件を作成・更新」、開催予定の案件は「＋ 新しい案件」で作れます（データタブの「サンプルデータを読み込む」からも始められます）</p>}
                {rows.map((r) => (
                  <div key={r.p.id} className="pcard" data-testid="project-card">
                    {/* カード全体が「開く」ボタン。複製・コピー・削除は、下の小さいボタン（押し間違えにくいように分ける） */}
                    <button className="pcard__open" onClick={() => openProject(r.p.id)} aria-label={`案件「${r.p.name || '名称未設定'}」を開く`}>
                      {/* 並びは内側の要素で組む（ボタンそのものを格子の入れ物にすると、効かないブラウザがある） */}
                      <span className="pcard__body">
                        <span className="pcard__name">{r.p.name || '（名称未設定）'}<span className="pcard__status" data-testid="pcard-status">{shownStatus(r.p, today).label}</span>{r.warn > 0 && <span className="pcard__warn">⚠ {r.warn}</span>}</span>
                        <span className="pcard__sub">{venueName(r.p.venueId) || '会場未選択'}{period(r.p) ? `・${period(r.p)}` : ''}</span>
                        <span className="pcard__money">
                          <span>{r.money.jcos ? '請求' : '売上'} {yen(r.money.revenue)}</span>
                          <span>{r.money.jcos ? '実費' : '費用'} {yen(r.money.cost)}</span>
                          <b className={r.money.profit < 0 ? 'neg' : ''}>{r.money.jcos ? '粗利' : '利益'} {yen(r.money.profit)}</b>
                          {r.money.noStaff && <span className="pcard__note" data-testid="pcard-nostaff">⚠ アルバイト代 0 円で計算</span>}
                        </span>
                        <span className="pcard__go" aria-hidden="true">›</span>
                      </span>
                    </button>
                    <div className="pcard__actions">
                      <button onClick={() => openProject(r.p.id, 'layout')} data-testid="pcard-layout" aria-label={`「${r.p.name || '名称未設定'}」のレイアウトを編集`}>レイアウト</button>
                      <button onClick={() => duplicate(r.p)}>複製</button>
                      {signedIn && <button data-testid="copy-project" onClick={() => copyTo(r.p)}>{onShared ? '端末へコピー' : '共有へコピー'}</button>}
                      <button onClick={() => remove(r.p)} aria-label={`案件「${r.p.name || '名称未設定'}」を削除`}>削除</button>
                    </div>
                  </div>
                ))}
                <button className="grid__add" onClick={create}>＋ 新しい案件</button>
              </div>
            ) : (
            <Grid
              rows={rows} cols={cols} rowKey={(r) => r.p.id} onAdd={create} addLabel="＋ 新しい案件"
              rowActions={(r) => (
                <>
                  <button className="cellbtn cellbtn--wide primary" onClick={() => openProject(r.p.id)}>開く</button>
                  <button className="cellbtn cellbtn--wide" title="この案件のレイアウト（図面）の編集を、直に開きます" onClick={() => openProject(r.p.id, 'layout')} data-testid="row-layout">図面</button>
                  <button className="cellbtn cellbtn--wide" title="コンテンツ・費用・レイアウトを複製します（スタッフ配置・見積書は引き継ぎません）" onClick={() => duplicate(r.p)}>複製</button>
                  {signedIn && (
                    <button className="cellbtn cellbtn--wide" data-testid="copy-project" title={onShared ? 'この案件の写しを「この端末だけのデータ」に作ります' : 'この案件の写しを共有データに作ります'} onClick={() => copyTo(r.p)}>
                      {onShared ? '端末へコピー' : '共有へコピー'}
                    </button>
                  )}
                  <button className="cellbtn" title="削除" onClick={() => remove(r.p)}>×</button>
                </>
              )}
              emptyText="案件がありません。開催済みの案件は上の「日報から案件を作成・更新」、開催予定の案件は「＋ 新しい案件」で作れます（データタブの「サンプルデータを読み込む」からも始められます）"
            />
            )}
          </section>
        )}
        {tab === 'staff' && <StaffMaster data={data} setMaster={setMaster} />}
        {tab === 'venues' && (
          <VenueMaster
            data={data} setMaster={setMaster} foreign={space === 'shared' ? shared.foreign : undefined} baseHold={sharedStale}
            sync={{ label: syncLabel, short: syncShort, tone: syncTone }}
            // 会場の一覧から、その会場のレイアウトを直に作る（案件を 1 件作り、レイアウトのシートから開く）
            // （Version 7.3: 何から作るか〔基本レイアウト・前回・周辺環境だけ・白紙〕を選ぶ欄を、その会場で開く）
            onCreateLayout={(v) => { setTab('projects'); setOpenId(null); chooseVenue(v); }}
          />
        )}
        {tab === 'contents' && <ContentMaster data={data} setMaster={setMaster} />}
        {tab === 'parts' && <PartMaster data={data} setMaster={setMaster} />}
        </>}
        {tab === 'data' && (
          <section>
            <h2>データ</h2>
            <div className="panel panel--wide">
              <div className="panel__title">サンプルデータ</div>
              <p className="hint">
                参考の配置図（ラソラ札幌）をなぞった会場雛形・レイアウト・試算のサンプルです。案件は 2 件入ります：
                デモ（12/5〜6）と、ラソラ札幌 11/13〜17・フラワーボトルの土台。<b>金額・個数・人員・時間・寸法はすべて仮置きの値</b>で、人名は架空です。
              </p>
              <p className="hint">
                サンプルは、必ず<b>「この端末だけのデータ」</b>に読み込みます{signedIn ? '（ログイン中でも、共有データは変わりません）' : ''}。
                共有データで使いたい案件は、案件一覧の「共有へコピー」で 1 件ずつ移せます。
              </p>
              <div className="panel__btns"><button onClick={loadSample}>サンプルデータを読み込む</button></div>
            </div>
            <div className="panel panel--wide">
              <div className="panel__title">バックアップ</div>
              <p className="hint">
                保存：いま表示しているデータ（<b>{onShared ? '共有データ' : 'この端末だけのデータ'}</b>）を JSON ファイルにします。
                復元：ファイルの内容を「この端末だけのデータ」として読み込みます（共有データを丸ごと置き換える操作はありません）。
              </p>
              <div className="panel__btns">
                <button onClick={exportJson} disabled={!usable}>バックアップを保存（JSON）</button>
                <button onClick={() => fileRef.current?.click()}>バックアップから復元…</button>
                <input ref={fileRef} type="file" accept="application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) importJson(f); e.target.value = ''; }} />
              </div>
            </div>
            {signedIn && (
              <div className="panel panel--wide" data-testid="shared-info">
                <div className="panel__title">共有データの状態</div>
                <p className="hint">
                  アカウント：{shared.email || '—'}（{{ owner: '管理者', member: 'メンバー', open: '名簿に未登録（メンバー制が未適用のため利用可）', none: '未登録' }[shared.role]}）
                  ／メンバー制：{shared.enforced ? '適用中' : '未適用'}
                  {shared.meta?.source ? `／データの始まり：${shared.meta.source === 'legacy' ? '以前の版から移行' : '新規'}` : ''}
                </p>
                {metaReport && Array.isArray(metaReport.rows) && (
                  <>
                    <p className="hint">以前の版の形式からの移行の記録（以前の形式のデータと移行前バックアップは、共有側に残してあります）：</p>
                    <ReportTable report={{ ok: !!metaReport.ok, rows: metaReport.rows, notes: metaReport.notes ?? [], mismatches: metaReport.mismatches ?? [] }} />
                  </>
                )}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
