// 共有データ（ログイン中）の同期。1 回のログイン＝1 セッション。画面（React）には依存しない。
//
// 原則（docs/02_新アプリ設計書.md の「共有データの同期」を参照）:
//   1. 共有データは Firestore を正とする。端末に「もう 1 つのコピー」は持たない
//      （画面の内容 ＝ Firestore から届いた内容 ＋ まだ届いた内容に反映されていない自分の変更）。
//   2. 既にあるものへの変更は「更新」として、自分が変えた項目だけを送る。
//      → 削除されたものは復活しない。別々の項目を同時に変えても、互いを上書きしない。
//   3. 入力中の内容は、届いた古い内容で巻き戻さない（自分が変えた項目だけ手元を優先する）。
//   4. 送れなかった変更は黙って捨てない（表示する。案件は「この端末だけのデータ」に控えを残す）。
//   5. メンバーでないアカウントには、共有データを読ませない（購読を始めない）。
//   6. 図（案件のレイアウト・会場の雛形）は、全体で 1 つの項目なので、2 の「変えた項目だけ」では守れない。
//      図を含む変更は、共有側の図が「編集を始めたときの図」のままかを確かめてから書く（確かめることと書くことを、1 つのトランザクションで行う）。
//      つながっていない間は、端末内の送信待ちに渡さずに持つ（つながったときに、確かめずに送られないように）。
import { defaultComposites, defaultPartTypes, emptyData } from '../domain/seed';
import { genId } from '../domain/util';
import { resetDb } from '../firebase';
import { AppData, Project, Venue } from '../types';
import { hydrateItem, hydrateProject } from './localData';
import {
  OutboxEntry, aliveTabs, allEntries, clearOutbox, countOutbox, exclusive, leftovers, otherTabsOpen, putOutbox, removeEntry,
  removeOutbox, retireOwn, safeRevs,
} from './outbox';
import { BACKUP_COLL, FORMAT_VERSION, MASTER_COLL, MASTER_KEYS, MasterKey, PROJECT_COLL, TEAM_ID } from './paths';
import {
  Access, Actor, DocChange, Member, Role, SnapInfo, beginMigration, checkAccess, createDoc, createMissing, deleteMember, endMigration,
  errorCode, initFresh, listMembers, patchDoc, putMember, readCollServer, readDocServer, readLegacy, readMetaCache, readMetaServer,
  recoverDoc, removeDoc, waitPending, watchCollection, watchMeta, withTimeout, writeAllGuarded, writeFigure,
} from './remote';
import {
  Body, FigureTrail, FigureVerdict, LegacyData, MASTER_LABEL, MigrationReport, Overlay, PlannedDoc, ProjectCopy, RecoveryVerdict, STAMP_KEYS, ServerDoc,
  applyOverlay, changedFields, composeDocs, diffById, emptyOverlay, isValidMemberEmail, judgeFigure, judgeRecovery, legacyHasData, nextOrder,
  normalizeEmail, planMigration, sameContent, settleOverlay, stripMeta, verifyMigration, withoutField,
} from './sharedLogic';

export type { Member, Role };

/** 入力が止まってから送るまでの待ち時間 */
const SAVE_DELAY_MS = 700;
/** つながっているはずなのに、これ以上送信が終わらなければ「送信待ち」と表示する */
const STALL_MS = 10000;
/**
 * これより長く送信待ちのままだった変更が送信されたときは、利用者に知らせる。
 * 送信待ちは、つながった時点でそのまま送られる（後から届いた変更が残る）。長く圏外だった端末の変更が届くと、
 * その間にほかの人が同じ項目に行った変更を、古い内容で上書きしてしまう。防ぐ仕組みは無いので、せめて気付けるようにする。
 */
const LATE_MS = 12 * 60 * 60 * 1000;
/** 開いている画面を見分けられない環境（Web Locks が無い）で、これより長く更新の無い控えを「前回の残り」とみなす */
const ORPHAN_AGE_MS = 60 * 1000;

export type Phase =
  | 'off'              // 未ログイン・Firebase 未設定
  | 'checking'         // 使えるかどうかを確認中
  | 'unregistered'     // このアカウントはチームに登録されていない
  | 'needs-init'       // 共有データがまだ用意されていない（管理者の初期設定待ち）
  | 'needs-migration'  // 以前の版の形式のデータがある（移行が必要）
  | 'migrating'        // この端末で移行を実行中
  | 'too-new'          // 共有データが、このアプリより新しい形式
  | 'ready'            // 使える
  | 'error';           // 確認できなかった（圏外など）

export interface SharedView {
  phase: Phase;
  role: Role;
  /** ルールが名簿で制限しているか（false＝ログインできる人は誰でも読み書きできる状態） */
  enforced: boolean;
  email: string;
  /** phase が ready のときだけ中身がある */
  data: AppData;
  online: boolean;
  /** まだ共有に届いたと確認できていない変更があるもの（案件・マスタ 1 件単位）の数 */
  unsent: number;
  stalled: boolean;
  /** サーバーの最新の内容をまだ受け取っていない（端末内の控えを表示中） */
  fromCache: boolean;
  /** 形式の情報（wsMeta/state） */
  meta: Body | null;
  /** 旧形式のデータの件数（移行の案内に表示） */
  legacyCounts: Record<string, number> | null;
  /** 実行中の処理の説明（無ければ空） */
  job: string;
  report: MigrationReport | null;
  error: string;
  /**
   * 図（案件のレイアウト・会場の雛形）が、この画面の操作によらずに入れ替わった回数。キーは「projects/{案件の ID}」「venues/{会場の ID}」。
   * 数えるのは、ほかの端末（ほかの画面）の変更が届いたときと、前回の残り（送る前に閉じられた画面の変更）を引き取った・反映せずに外したとき。
   * 図は、全体で 1 つの項目として保存している。入れ替わる前の図をもとにした操作（「元に戻す」・動かしかけの移動）を、そのあとで確定すると、
   * 届いた変更が丸ごと消えるので、図の編集画面は、これが増えたら、その操作をやめる（components/LayoutEditor.tsx）。
   */
  foreign: Record<string, number>;
}

const EMPTY = emptyData();
export const OFF_VIEW: SharedView = {
  phase: 'off', role: 'none', enforced: true, email: '', data: EMPTY, online: true, unsent: 0, stalled: false,
  fromCache: false, meta: null, legacyCounts: null, job: '', report: null, error: '', foreign: {},
};

export interface SessionUser { uid: string; email: string; displayName: string }
export interface SessionHooks {
  /** 共有に反映できなかった案件を「この端末だけのデータ」に控えとして残す。残した案件の名前を返す */
  stash: (p: Project, shared: AppData) => string;
  /** 共有に反映できなかった会場の雛形を、「この端末だけのデータ」の会場に、控えとして残す（新しい会場として足す）。残した会場の名前を返す */
  stashVenue: (v: Venue) => string;
  notify: (kind: 'warn' | 'info', text: string) => void;
  /** ファイルとして端末に保存する（移行前のバックアップ） */
  download: (filename: string, json: unknown) => void;
}

// ── 端末内キャッシュの持ち主 ─────────────────────────────────────
// Firestore の端末内キャッシュ（閲覧用の控えと送信待ち）は、アカウントをまたいで残してはいけない。
// 「いま誰のキャッシュか」を localStorage の印で覚えておき、違うアカウント・ログアウトのときは、使う前に消す。
// キャッシュは、同じブラウザで開いている画面（タブ）すべてが共有しているので、消すのは次のときだけ:
//   - 別のアカウントでログインした
//   - ログアウトした。ただし、この画面がそのキャッシュを使っていたとき、または、ほかに開いている画面が無いとき
//     （処理が遅れた別の画面が、入り直したあとの新しいキャッシュを消してしまわないようにする）
//   どちらの場合も、共有データを 1 度も受け取っていないキャッシュ（登録されていないアカウントのもの）は消さない。
//   消すものが無いうえ、消すたびにほかの画面が読み込み直されるため（2 つの画面が、交互に読み込み直しを続けてしまう）。
// 消すと、ほかの画面の接続は使えなくなるので、消し終えたら知らせる（firebase.ts。知らされた画面は読み込み直す）。
const CACHE_KEY = 'kkl_shared_cache_v2';
const ACCESS_KEY = 'kkl_shared_access_v1';
/** この画面が「このキャッシュを使っている」と認識している印（ログインのたびに変わる） */
let myToken: string | null = null;
let gate: Promise<void> = Promise.resolve();
/** uid＝誰のキャッシュか／token＝そのログインの印／used＝共有データを受け取り始めたか（＝消すべき中身があるか） */
interface Mark { uid: string; token: string; used: boolean }
function readMark(): Mark | null {
  try {
    const m = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null') as Partial<Mark> | null;
    return m && typeof m.uid === 'string' && typeof m.token === 'string' ? { uid: m.uid, token: m.token, used: m.used !== false } : null;
  } catch { return null; }
}
function writeMark(m: Mark | null): void {
  try {
    if (m) localStorage.setItem(CACHE_KEY, JSON.stringify(m));
    else localStorage.removeItem(CACHE_KEY);
  } catch { /* 何もしない */ }
}
/** 共有データを受け取り始める（＝端末内キャッシュに入り始める）ときに呼ぶ */
function markCacheUsed(uid: string): void {
  const cur = readMark();
  if (cur && cur.uid === uid && !cur.used) writeMark({ ...cur, used: true });
}
function forgetAccess(): void { try { localStorage.removeItem(ACCESS_KEY); } catch { /* 何もしない */ } }

/** 持ち主の印の確認と消去を、同じブラウザの画面の間で 1 つずつ行う（2 つの画面が同時にログアウトを処理して、二重に消さないため） */
function oneAtATime<T>(fn: () => Promise<T>): Promise<T> {
  let locks: LockManager | undefined;
  try { locks = typeof navigator !== 'undefined' ? navigator.locks : undefined; } catch { locks = undefined; }
  return locks?.request ? (locks.request('kkl-shared-cache', fn) as Promise<T>) : fn();
}
export function claimCache(uid: string | null): Promise<void> {
  gate = gate.then(() => oneAtATime(async () => {
    const cur = readMark();
    if (uid === null) {
      if (cur && (cur.token === myToken || !(await otherTabsOpen()))) {
        // 共有データを 1 度も受け取っていないキャッシュ（登録されていないアカウントなど）には、消すものが無い。
        // 消さなければ、ほかの画面を読み込み直させることもない。
        // 消せなかったときは、印を残す（次に開いたときに、もう一度消す）
        if (!cur.used || (await resetDb())) {
          writeMark(null);
          forgetAccess();
        }
      }
      myToken = null;
      return;
    }
    if (cur && cur.uid === uid) { myToken = cur.token; return; }           // 同じアカウントのキャッシュを使う
    if (cur) {                                                             // 別のアカウントの印が残っている
      forgetAccess();
      if (cur.used && !(await resetDb())) { myToken = null; return; }      // 消せなかった: 印は前のアカウントのまま（次に開いたときに、もう一度消す）
    }
    myToken = genId();
    writeMark({ uid, token: myToken, used: false });
  })).catch(() => { /* 消せなくても、未登録のアカウントには購読を始めない */ });
  return gate;
}
/** ログアウトで未送信の変更を破棄するとき */
export function discardUnsent(uid: string): void { clearOutbox(uid); }

function loadAccess(uid: string): Access | null {
  try {
    const a = JSON.parse(localStorage.getItem(ACCESS_KEY) ?? 'null') as (Access & { uid: string; team: string }) | null;
    return a && a.uid === uid && a.team === TEAM_ID ? { role: a.role, enforced: a.enforced } : null;
  } catch { return null; }
}
function saveAccess(uid: string, a: Access | null): void {
  try {
    if (a && a.role !== 'none') localStorage.setItem(ACCESS_KEY, JSON.stringify({ ...a, uid, team: TEAM_ID }));
    else localStorage.removeItem(ACCESS_KEY);
  } catch { /* 何もしない */ }
}

// ── セッション ───────────────────────────────────────────────
type CollKey = MasterKey | 'projects';
const COLLS: { coll: string; key: CollKey }[] = [
  ...MASTER_KEYS.map((key) => ({ coll: MASTER_COLL[key], key: key as CollKey })),
  { coll: PROJECT_COLL, key: 'projects' },
];
const KEY_OF: Record<string, CollKey> = Object.fromEntries(COLLS.map((c) => [c.coll, c.key]));
/**
 * 全体で 1 つの項目として保存している「図」（置き場所 → 項目の名前と、表示に使う呼び名）。
 * ほかの項目は、変えた項目だけを送るので、別々の項目の同時編集は、互いを上書きしない。図は、パーツを 1 つ動かしただけでも、
 * 図の全体を送る。ほかの端末の変更に気づかないまま送ると、その変更が丸ごと消えるので、図だけは、届いた変更を見分けて扱い（noteFigure）、
 * 保存のときにも、共有側の図が、編集を始めたときの図のままかを、確かめてから書く（sendFigure）。
 */
const FIGURE: Record<string, { field: string; what: string }> = {
  [PROJECT_COLL]: { field: 'layout', what: 'レイアウト' },
  [MASTER_COLL.venues]: { field: 'template', what: '雛形' },
};
const KIND_LABEL: Record<string, string> = Object.fromEntries([
  ...MASTER_KEYS.map((k) => [MASTER_COLL[k], MASTER_LABEL[k]] as [string, string]), [PROJECT_COLL, '案件'],
]);
const labelOf = (coll: string, item: unknown): string => {
  const name = (item as { name?: unknown } | null | undefined)?.name;
  return `${KIND_LABEL[coll] ?? ''}「${(typeof name === 'string' && name) || '名称未設定'}」`;
};

interface Inflight {
  rev: string;
  kind: 'create' | 'update' | 'delete';
  /** 送ったあとの中身の全体（拒否されたときの控え用） */
  body: Body | null;
  /** この書き込みで送った項目の名前（届いたと確認できたら、「届いたと確認できていない項目」から外す） */
  keys: string[];
  label: string;
  at: number;
}
/** 確かめてから書く書き込み（図を含む変更）の、送信中のもの */
interface FigureWrite {
  rev: string;
  /** 図の項目の名前 */
  field: string;
  /** 送った変更（図と、一緒に送った項目） */
  patch: Body;
  /** 図と同じ操作で変えた項目（DocState.tied）のうち、この書き込みで送ったもの。図を書かないときは、これらも書かない */
  tied: string[];
  /** 送っている間に、ほかの端末の図が、購読に届いた（共有側の図は、もう、もとにした図ではない。noteFigure） */
  foreign: boolean;
  /**
   * この書き込みの印の付いた内容が、購読に届いたときに、分かったこと（届いていなければ null）。
   *   figure … 送った図が入っていた＝書けた／rest … 図は、ほかの端末のものだった＝重なりで、図ではない項目だけが書かれた
   * 書き込みの結果より先に、購読に届くことがある（届くと、送った変更は、手元の「送信中」から外れる）。結果が返らないまま終わっても、
   * どちらだったかが分かるように、覚えておく（figureFailed）
   */
  seen: 'figure' | 'rest' | null;
  /** 送信中に、ほかの端末の図の変更が届いて、その上に重ねていた「まだ送っていない図の変更」を、既に控えに回した */
  yielded: boolean;
  /** 結果が返った（書けた・図は書かなかった）。あとは、共有側の内容を読み直して、手元の内容を、そこまで進めるだけ */
  landed: boolean;
  /** ほかの端末が図を変えていたので、図は書かなかった（図の変更は、もう手元から外してある。figureLost） */
  lost: boolean;
  /** 読み直している最中 */
  confirming: boolean;
  /**
   * 送信中に、その上へ重ねた図の変更（まだ送っていない）が、もとにした図（重ね始めたときに、画面に出ていた図）。重ねたことが無ければ null
   * （重ねた変更を、控えに回して外したあとも、値は残る。使うのは、書けたあとに、重ねた変更が待っているときだけで、そのときは、重ね直したときの値になっている）。
   * ふつうは、送っている図そのもの。送った図が先に購読へ届き、そのあとに、ほかの端末の図が届いてから重ねた場合は、その届いた図
   * （書けたあとで、次に確かめるときの「もとにした図」に使う。送っている図と決めつけると、届いた図の上に行った編集を、重なりと取り違える）
   */
  onto: { base: unknown } | null;
}
/**
 * 前回（この画面を開く前）から引き取った、送信前だった変更の情報。変更そのものは overlay.adopted にある。
 * これがある間は、そのドキュメントへの変更を送らない（先に、共有側の状態を確かめる）。
 */
interface Adopted {
  /** create＝共有側に無かったものを作っていた（届いていなければ、共有側には無い） */
  kind: 'create' | 'update';
  /** 控えに残っていた、変更後の中身。partial なら変えた項目だけ */
  body: Body;
  partial: boolean;
  /** 一連の変更を始めたときの、共有側の印。null＝共有側に無かった（最初に引き取った残りのもの） */
  baseRev: string | null;
  /** 引き取った残りが送信した書き込みの印 */
  revs: string[];
  /**
   * 共有側の印がこのどれかなら、引き取った変更を始めてから誰も触っていない。
   * **引き取った残り自身の履歴だけ**で決める（その上に重ねた今回の編集や、この画面の送信の印は入れない）。
   * 複数の残りをまとめたときは、すべての残りに共通する印だけにする。
   */
  safe: string[];
  /**
   * 引き取った変更に図があるとき、その図が、もとにした図と、書こうとした図（控えに残っていたもの）。共有側の図を、印だけでなく、内容でも確かめる
   * （judgeRecovery）。null＝図が無い、または、控えに残っていない（この仕組みより前の版の控え＝印だけで判定する）
   */
  fig: FigureTrail | null;
  /** 送信待ちに渡したことがある（＝端末内の送信待ちから、後で送られた可能性がある） */
  sent: boolean;
  /** この画面が、共有側を確かめたうえで書き終えた（あとは、購読がその内容を受け取ったことを確かめて、片付けるだけ） */
  landed?: boolean;
  /** 控えが書かれた時刻（複数あれば最も古いもの）／引き取った時刻 */
  at: number;
  takenAt: number;
  label: string;
}
interface DocState {
  overlay: Overlay;
  timer: ReturnType<typeof setTimeout> | null;
  /** 送信済みで、結果がまだ分からない書き込み（送った順） */
  inflight: Inflight[];
  /** 共有に届いたと確認できていない項目の名前 */
  fields: Set<string>;
  /** この画面で作り、まだ届いたと確認できていない */
  fresh: boolean;
  label: string;
  /** 拒否された書き込みのうち、まだ利用者に知らせていないもの */
  lost: (Inflight & { code: string }) | null;
  /**
   * 届いたと確認できていない一連の変更を始めたときの、共有側の印（rev）。
   * undefined＝一連の変更は無い／null＝共有側に無かった（この画面で作った）／''＝印の無いドキュメント
   */
  baseRev: string | null | undefined;
  /** この一連の変更で送信した書き込みの印（送った順） */
  revs: string[];
  adopted: Adopted | null;
  /** 前回から引き取った「削除」。送り直しはしない。共有側に残っていたら、知らせる */
  adoptedDelete: { label: string; at: number; takenAt: number } | null;
  /** 引き取った変更を、共有側と突き合わせている最中（この間は、このドキュメントに別の残りを足さない） */
  checking: boolean;
  /**
   * この画面の、まだ共有に届いたと確認できていない図の変更（無ければ null）。
   *   base  … その変更が、もとにしている図（編集を始めたときに、共有側にあった図）。保存のときに、共有側の図が、これのままかを確かめる
   *   tried … この一連の変更で、書こうとした図（送信中のもの・結果が分からないまま終わったものを含む）。
   *           購読に届いた図・共有側にあった図が、このどれかなら、この画面の図（ほかの端末の変更ではない）
   */
  fig: FigureTrail | null;
  /**
   * まだ送っていない変更のうち、図と同じ操作（1 回の変更）で変えた項目（会場の変更＝会場・会場費・図、など）。
   * 図と一緒に扱う: 図を書かないとき（ほかの端末が、図を変えていた）は、これらも書かずに、図と一緒に控えへ回す
   * （片方だけを保存すると、新しい会場に、古い会場の周辺環境が残る、というような、食い違った内容になる）。別の操作で変えた項目は、入れない。
   * いちど入った項目は、その図の変更が片付くまで、入ったまま（あとから、別の操作で変え直しても、図と一緒に扱う）
   */
  tied: string[];
  /** 確かめてから書く書き込み（図を含む変更）の、送信中のもの。同時には、1 つまで。これがある間は、このドキュメントへ、次の変更を送らない */
  cas: FigureWrite | null;
  /** 図を含む変更を、次に送ってよい時刻（通信できなかったあとの、やり直しの間隔）と、続けて送れなかった回数 */
  retryAt: number;
  retries: number;
  /** 図を含む変更を、送れずに持ち始めた時刻（0＝持っていない）。つながっているのに長く送れないときに、「送信待ち」と表示する */
  heldAt: number;
}

/**
 * 書き込みそのものが受け付けられなかった（やり直しても通らない）ことを表す理由。
 * これ以外の失敗（通信できない・時間切れ・ほかの人の保存と重なった）は、次の機会にやり直す。
 */
const REFUSED = ['permission-denied', 'invalid-argument', 'out-of-range', 'unimplemented', 'data-loss'];
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const isOnline = () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false);
const stamp = (d = new Date()) => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};
/** 「約 ◯ 時間前」「約 ◯ 日前」 */
function ago(at: number): string {
  const h = Math.max(1, Math.round((Date.now() - at) / 3600000));
  return h < 48 ? `約 ${h} 時間前` : `約 ${Math.round(h / 24)} 日前`;
}
function reason(code: string): string {
  if (code === 'permission-denied') return '権限がありません';
  if (code === 'timeout' || code === 'unavailable') return '通信できませんでした（時間切れ）';
  if (code === 'resource-exhausted') return '利用量の上限に達しました';
  return `理由: ${code}`;
}

export class SharedSession {
  private view: SharedView;
  private listeners = new Set<() => void>();
  private stopped = false;
  private gen = 0;
  private unsubs: (() => void)[] = [];
  private metaUnsub: (() => void) | null = null;
  private attached = false;
  private server: Record<string, Map<string, ServerDoc>> = {};
  private first: Record<string, boolean> = {};
  private cached: Record<string, boolean> = {};
  private composed: Record<string, { id: string; body: Body }[]> = {};
  private dirty = new Set<string>();
  /** 図が、この画面の操作によらずに入れ替わった回数（SharedView.foreign）。増やすときは、新しい入れ物に作り直す（変わったことが、比べて分かるように） */
  private foreign: Record<string, number> = {};
  private docs = new Map<string, DocState>();
  private items = new WeakMap<Body, unknown>();
  private busy = false;
  /** 最後に届いた形式の情報（この端末で移行・初期設定を実行している間は画面に反映しないので、覚えておく） */
  private lastMeta: Body | null = null;
  private lastCheck = 0;
  private recheckTimer: ReturnType<typeof setTimeout> | null = null;
  private adopting = false;
  private resolving = false;
  private storageWarned = false;
  /** 長く送信待ちだった変更が送信されたことの知らせ（まとめて 1 件にする） */
  private late: { label: string; at: number }[] = [];
  private lateTimer: ReturnType<typeof setTimeout> | null = null;
  /** 購読の失敗が続いた回数（使える状態になったら 0 に戻す。繰り返すようなら止める） */
  private listenFailures = 0;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private readonly actor: Actor;
  private readonly email: string;

  constructor(private readonly user: SessionUser, private readonly hooks: SessionHooks) {
    this.actor = { uid: user.uid, displayName: user.displayName || user.email || '不明' };
    this.email = normalizeEmail(user.email);
    this.view = { ...OFF_VIEW, phase: 'checking', email: this.email, online: isOnline() };
  }

  // ── 画面との接続 ──
  subscribe = (l: () => void): (() => void) => { this.listeners.add(l); return () => { this.listeners.delete(l); }; };
  getView = (): SharedView => this.view;
  private emit(patch: Partial<SharedView>): void {
    if (this.stopped) return;
    this.view = { ...this.view, ...patch };
    for (const l of [...this.listeners]) l();
  }

  // ── 開始・終了 ──
  start(): void {
    // この画面が以前のログインで書いた控えは「前回の残り」に回す（いまのログインで書くものと取り違えないため）
    retireOwn(this.user.uid);
    window.addEventListener('online', this.onOnline);
    window.addEventListener('offline', this.onOffline);
    window.addEventListener('focus', this.onFocus);
    window.addEventListener('pagehide', this.onHide);
    document.addEventListener('visibilitychange', this.onVisibility);
    // 表示（未送信の件数など）の更新と、前回の残り（送る前に閉じられた画面の変更）の引き取り
    let n = 0;
    this.ticker = setInterval(() => { this.refreshStatus(); this.kickAll(); if (++n % 4 === 0) void this.adopt(); }, 3000);
    void this.check();
  }
  stop(): void {
    this.flushLate();
    this.stopped = true;
    this.gen += 1;
    this.detach();
    this.unwatchMeta();
    window.removeEventListener('online', this.onOnline);
    window.removeEventListener('offline', this.onOffline);
    window.removeEventListener('focus', this.onFocus);
    window.removeEventListener('pagehide', this.onHide);
    document.removeEventListener('visibilitychange', this.onVisibility);
    if (this.ticker) clearInterval(this.ticker);
    if (this.recheckTimer) clearTimeout(this.recheckTimer);
    if (this.lateTimer) clearTimeout(this.lateTimer);
    for (const ds of this.docs.values()) if (ds.timer) clearTimeout(ds.timer);
  }
  private onOnline = () => {
    this.refreshStatus();
    if (this.view.phase === 'error') { void this.check(); return; }
    // つながった: 送れずに持っていた図の変更は、やり直しの間隔を待たずに、すぐ確かめる
    for (const ds of this.docs.values()) ds.retryAt = 0;
    this.kickAll();
    void this.adopt();
  };
  private onOffline = () => this.refreshStatus();
  private onFocus = () => { void this.adopt(); };
  // 画面を離れる・閉じるときは、待たずに送る（閉じられても、控え（outbox）が残る）
  private onHide = () => this.flush();
  private onVisibility = () => { if (document.visibilityState === 'hidden') this.flush(); };
  private dead(gen: number): boolean { return this.stopped || gen !== this.gen; }

  // ── 使えるかどうかの確認 ──
  /** アカウントの登録状況と、共有データの形式を確かめて、状態を決める */
  async check(): Promise<void> {
    const gen = ++this.gen;
    this.lastCheck = Date.now();
    this.detach();
    this.unwatchMeta();
    this.lastMeta = null;
    // 確かめ終わるまでは、前に受け取った内容を持ち続けない（使えなくなっていた場合に、残さないため）
    this.emit({ phase: 'checking', error: '', online: isOnline(), data: EMPTY });
    try {
      await claimCache(this.user.uid);
      if (this.dead(gen)) return;
      // メールアドレスの無いアカウントは、名簿と照合できない（メンバー制では通さない）
      if (!this.email) { this.emit({ phase: 'unregistered', role: 'none' }); return; }
      let access: Access | null = null;
      if (isOnline()) {
        try {
          access = await withTimeout(checkAccess(this.email), 12000);
          saveAccess(this.user.uid, access);
        } catch { access = null; }                  // 圏外・時間切れ → 前回の確認結果を使う
      }
      if (this.dead(gen)) return;
      const confirmed = !!access;
      access ??= loadAccess(this.user.uid);
      if (!access) {
        this.emit({ phase: 'error', error: '接続できないため、このアカウントで共有データを使えるか確認できませんでした。' });
        return;
      }
      this.emit({ role: access.role, enforced: access.enforced });
      if (access.role === 'none') {
        // 登録されていない（外された）アカウントの端末には、共有データの控えを残さない
        this.salvage('このアカウントはチームに登録されていないため');
        await claimCache(null);
        if (this.dead(gen)) return;
        this.emit({ phase: 'unregistered', ...this.status() });
        return;
      }
      let meta: Body | null | undefined;
      if (confirmed) {
        try { meta = await withTimeout(readMetaServer(), 12000); } catch { meta = undefined; }
      }
      // 端末内の控えから読む（接続が使えなくなっていると返ってこないことがあるので、待つ時間を区切る）
      if (meta === undefined) meta = await withTimeout(readMetaCache(), 5000).catch(() => undefined);
      if (this.dead(gen)) return;
      if (meta === undefined) {
        this.emit({ phase: 'error', error: '接続できないため、共有データの状態を確認できませんでした。' });
        return;
      }
      this.unwatchMeta();
      this.metaUnsub = watchMeta((body) => this.onMeta(body), () => { /* 権限の問題は、データの購読側で扱う */ });
      await this.decide(meta, gen, confirmed);
    } catch (e) {
      if (!this.dead(gen)) this.emit({ phase: 'error', error: `共有データを確認できませんでした（${reason(errorCode(e))}）。` });
    }
  }

  /**
   * 使っている最中に、登録状況を確かめ直す（名簿が変わった・書き込みが権限不足で拒否された、など）。
   * 画面はそのままにして、結果が変わったときだけ反映する（確かめ直すたびに画面が切り替わらないようにする）。
   */
  async recheck(): Promise<void> {
    if (this.stopped) return;
    if (this.view.phase !== 'ready') { await this.check(); return; }
    const gen = this.gen;
    this.lastCheck = Date.now();
    let access: Access;
    try { access = await withTimeout(checkAccess(this.email), 12000); } catch { return; }   // 確かめられないときは、そのまま
    if (this.dead(gen)) return;
    saveAccess(this.user.uid, access);
    if (access.role === 'none') { await this.check(); return; }                            // 使えなくなった → 未登録の表示へ
    if (access.role !== this.view.role || access.enforced !== this.view.enforced) this.emit({ role: access.role, enforced: access.enforced });
  }
  /** 確かめ直しを予約する（短い間に何度も確かめない） */
  private scheduleRecheck(): void {
    if (this.stopped || this.recheckTimer) return;
    const wait = Math.max(0, 5000 - (Date.now() - this.lastCheck));
    this.recheckTimer = setTimeout(() => { this.recheckTimer = null; void this.recheck(); }, wait);
  }

  private canAdmin(): boolean { return this.view.role === 'owner' || this.view.role === 'open'; }

  /** confirmed … この確認で、アカウントが使えることを、サーバーに確かめられたか（確かめられずに、前回の確認結果で進んでいるなら false） */
  private async decide(meta: Body | null, gen: number, confirmed = false): Promise<void> {
    this.emit({ meta });
    if (meta && Number(meta.formatVersion) > FORMAT_VERSION) { this.detach(); this.emit({ phase: 'too-new' }); return; }
    if (meta && meta.status === 'done') { this.attach(); return; }
    // まだ使える状態になっていない: 旧形式のデータがあるかを見る
    let legacy: LegacyData;
    try {
      legacy = await withTimeout(readLegacy(), 20000);
    } catch (e) {
      // 止まったのは、以前の形式のデータがあるかどうかの読み取り（確認の 3 段階目）。どの段階で、なぜ止まったかが分かるように書く
      const code = errorCode(e);
      const slow = code === 'timeout' || code === 'unavailable';
      if (!this.dead(gen)) {
        this.emit({
          phase: 'error',
          error: `共有データの状態を確認できませんでした（${reason(code)}）。`
            + (confirmed ? 'アカウントの確認は済んでいます。' : '')
            + (slow ? '通信が遅いか、切れている可能性があります。「もう一度確認する」を押してください。' : ''),
        });
      }
      return;
    }
    if (this.dead(gen)) return;
    // 旧形式を読んでいる間に、ほかの端末が用意を終えていた
    const latest = this.lastMeta;
    if (latest && Number(latest.formatVersion) > FORMAT_VERSION) { this.emit({ phase: 'too-new', meta: latest }); return; }
    if (latest && latest.status === 'done') { this.emit({ meta: latest }); this.attach(); return; }
    if (latest) meta = latest;
    // ログインしただけでは、共有側に何も書き込まない。初期設定も移行も、画面のボタンを押したときだけ行う
    if (!meta && !legacyHasData(legacy)) { this.emit({ phase: 'needs-init', meta, legacyCounts: null }); return; }
    this.emit({ phase: 'needs-migration', meta, legacyCounts: countLegacy(legacy) });
  }

  private onMeta(body: Body | null): void {
    this.lastMeta = body;
    if (this.stopped || this.busy) return;
    const p = this.view.phase;
    if (body && Number(body.formatVersion) > FORMAT_VERSION) {
      if (p !== 'too-new' && p !== 'checking') { this.detach(); this.emit({ phase: 'too-new', meta: body }); }
      return;
    }
    if (p === 'needs-init' || p === 'needs-migration') {
      this.emit({ meta: body });
      if (body && body.status === 'done') this.attach();   // 管理者（ほかの端末）が用意を終えた
    } else if (p === 'ready') {
      this.emit({ meta: body });
      // 「使える状態」の印が外れた（通常は起きない）: 使い続けずに、状態を確かめ直す
      if (!body || body.status !== 'done') void this.check();
    }
  }

  // ── 購読 ──
  private attach(): void {
    if (this.attached || this.stopped) return;
    this.attached = true;
    markCacheUsed(this.user.uid);                    // ここから、共有データが端末内キャッシュに入る
    for (const { coll } of COLLS) {
      this.server[coll] = new Map();
      this.first[coll] = false;
      this.cached[coll] = true;
      this.unsubs.push(watchCollection(coll, (changes, info) => this.onDocs(coll, changes, info), (code) => this.onListenError(code)));
    }
  }
  private unwatchMeta(): void {
    try { this.metaUnsub?.(); } catch { /* 接続を作り直したあとは、解除するものが無い */ }
    this.metaUnsub = null;
  }
  private detach(): void {
    for (const u of this.unsubs) { try { u(); } catch { /* 同上 */ } }
    this.unsubs = [];
    this.attached = false;
    this.server = {};
    this.first = {};
    this.composed = {};
  }
  private onListenError(code: string): void {
    if (this.stopped || !this.attached) return;
    // 読む権限が無くなった（名簿から外された・ルールが変わった）など。購読は止まっているので、状態を確かめ直す
    this.detach();
    this.listenFailures += 1;
    if (this.listenFailures > 3) {
      this.emit({ phase: 'error', error: `共有データを読み込めませんでした（${reason(code)}）。` });
      return;
    }
    this.emit({ phase: 'checking' });
    const wait = Math.max(0, 5000 - (Date.now() - this.lastCheck));
    if (this.recheckTimer) clearTimeout(this.recheckTimer);
    this.recheckTimer = setTimeout(() => { this.recheckTimer = null; void this.check(); }, wait);
  }
  private onDocs(coll: string, changes: DocChange[], info: SnapInfo): void {
    if (this.stopped || !this.attached) return;
    const map = this.server[coll];
    if (!map) return;
    for (const c of changes) {
      const old = map.get(c.id);
      if (c.body === null) map.delete(c.id);
      else map.set(c.id, { body: old && sameContent(old.body, c.body) ? old.body : c.body, pending: c.pending });
      const key = `${coll}/${c.id}`;
      const ds = this.docs.get(key);
      // 図に、ほかの端末の変更が届いたか（まだ送っていない図の変更に重なっていたら、ここで外す。届いた分の片付けは、そのあと）
      if (old && c.body) this.noteFigure(coll, c.id, old.body, c.body, ds);
      // 送っている図の書き込みの印が付いた内容が、届いた: 送った図が入っているか（書けた）、いないか（重なりで、ほかの項目だけが書かれた）を、覚える
      const w = ds?.cas;
      if (w && c.body && c.body.rev === w.rev) w.seen = sameContent(c.body[w.field], w.patch[w.field]) ? 'figure' : 'rest';
      if (ds) { ds.overlay = settleOverlay(ds.overlay, map.get(c.id)) ?? emptyOverlay(); this.gc(key); }
    }
    this.first[coll] = true;
    this.cached[coll] = info.fromCache;
    this.dirty.add(coll);
    if (this.view.phase !== 'ready' && COLLS.every((c) => this.first[c.coll])) {
      for (const c of COLLS) this.dirty.add(c.coll);
      this.listenFailures = 0;
      this.view = { ...this.view, phase: 'ready', error: '', job: '' };
      this.rebuild(true);
      void this.adopt();
      return;
    }
    this.rebuild();
  }

  // ── 図（レイアウト・雛形）に、ほかの端末の変更が届いたとき ──
  /** 図が、この画面の操作によらずに入れ替わったことを、数える（画面に知らせる） */
  private bumpForeign(coll: string, id: string): void {
    const k = `${KEY_OF[coll]}/${id}`;
    this.foreign = { ...this.foreign, [k]: (this.foreign[k] ?? 0) + 1 };
  }
  /**
   * 共有側の内容が before から after に変わった。図が、ほかの端末によって変わっていたら、数える（画面に知らせる）。
   * この画面で、まだ送っていない図の変更があれば、それは送らない（yieldFigure）。
   * 自分の書き込みで説明できる変わり方なら、何もしない:
   *   - この画面が、確かめてから書いた図（結果が分からないまま終わった試みの図を含む）が、届いた
   *   - 前回の残りとして送った図が、届いた
   */
  private noteFigure(coll: string, id: string, before: Body, after: Body, ds: DocState | undefined): void {
    const fig = FIGURE[coll];
    if (!fig || sameContent(before[fig.field], after[fig.field])) return;
    const f = fig.field;
    const o = ds?.overlay;
    if (ds?.fig?.tried.some((v) => sameContent(v, after[f]))) return;
    if (o?.adopted && f in o.adopted && sameContent(o.adopted[f], after[f])) return;
    // 図を送っている最中なら、覚えておく（結果が分からないまま終わっても、その図は、送り直さない。figureFailed）
    if (ds?.cas) ds.cas.foreign = true;
    this.bumpForeign(coll, id);
    if (ds && o?.pending && f in o.pending) this.yieldFigure(coll, id, ds, before);
  }
  /**
   * まだ送っていない図の変更に、ほかの端末の図の変更が重なった: 送らない（図は全体で 1 項目なので、送ると、届いた変更が丸ごと消える）。
   * 画面は、届いた内容に切り替わる（図を送っている最中は、その結果が出て、共有側を読み直すまで、送っている図が出たまま）。
   * 編集していた内容は、黙って捨てない（知らせて、「この端末だけのデータ」に控えを残す）。
   * 図のほかに、まだ送っていない項目（案件名など）があれば、それは、これまでどおり送る（図と同じ操作で変えた項目＝tied は、図と一緒に外す）。
   * before は、届く前の共有側の内容（控えに残す「編集していた内容」を作るのに使う）。
   */
  private yieldFigure(coll: string, id: string, ds: DocState, before: Body): void {
    const { field: f, what } = FIGURE[coll];
    const o = ds.overlay;
    if (!o.pending || !(f in o.pending)) return;
    const mine = applyOverlay(before, o);
    const tied = ds.tied.length > 0;
    this.dropPendingFigure(coll, id, ds, f);
    // 図を送信中（確かめている最中）なら、その結果を待つ（書けていれば、届いた変更は、その上に重ねられたもの。書けなければ、figureLost）
    if (ds.cas) ds.cas.yielded = true; else ds.fig = null;
    this.keepFigure(coll, ds, mine, what, tied);
    this.dirty.add(coll);
  }
  /**
   * まだ送っていない変更から、図と、図と同じ操作で変えた項目（tied）を外す（ほかの項目は、残す。残りが更新時刻だけなら、送るものは無い）。
   * 控え（outbox）も、書き直す
   */
  private dropPendingFigure(coll: string, id: string, ds: DocState, f: string): void {
    const o = ds.overlay;
    if (!o.pending || !(f in o.pending)) return;
    const pending = withoutField(o.pending, f, ...ds.tied);
    ds.overlay = { ...o, pending };
    ds.tied = [];
    ds.heldAt = 0;                                   // 送れずに持っていた図は、もう無い
    ds.retryAt = 0;                                  // やり直しの間隔も、引き継がない（次の図の変更は、すぐ、確かめて書く）
    ds.retries = 0;
    const still = (k: string) => (!!pending && k in pending) || o.issued.some((i) => k in i.patch) || (!!o.adopted && k in o.adopted);
    for (const k of Object.keys(o.pending)) if (!still(k)) ds.fields.delete(k);
    if (!pending && ds.timer) { clearTimeout(ds.timer); ds.timer = null; }
    // 控え（outbox）からも外す（外さないと、このあと画面が閉じられたときに、「前回の残り」として、もう一度送ろうとする）
    if (pending || ds.inflight.length || ds.adopted) this.persist(coll, id, ds, ds.fresh ? 'create' : 'update');
    else this.finishIfIdle(coll, id, ds);
  }
  /**
   * 共有データに反映しなかった図の変更を、黙って捨てない: 「この端末だけのデータ」に控えを残して、知らせる
   * （案件は、案件の控え。会場の雛形は、会場の控え）。mine は、編集していた内容（ドキュメントの全体）。
   * tied は、図と同じ操作で変えた項目も、一緒に、反映しなかったか。
   */
  private keepFigure(coll: string, ds: DocState, mine: Body | null, what: string, tied: boolean): void {
    let kept = '必要な場合は、もう一度入力してください。';
    if (mine && coll === PROJECT_COLL) {
      const name = this.hooks.stash(hydrateProject(stripMeta(mine) as unknown as Project), this.view.data);
      kept = `編集していた内容は、「この端末だけのデータ」に「${name}」として残しました。`;
    } else if (mine && coll === MASTER_COLL.venues) {
      const name = this.hooks.stashVenue(hydrateItem.venues(stripMeta(mine) as unknown as Venue));
      kept = `編集していた内容は、「この端末だけのデータ」の会場に「${name}」として残しました。`;
    }
    const also = tied ? `（${what}と同じ操作で変えた項目も、一緒に、反映していません）` : '';
    this.hooks.notify('warn', `${ds.label || labelOf(coll, mine)}の${what}が、ほかの端末で変更されました。この端末で、まだ保存していなかった${what}の変更は、ほかの端末の変更を上書きしないよう、共有データに反映していません${also}。${kept}`);
  }

  /** 2 つの「前回の残り」に、別々の図が入っていたときに、引き継がないほうを、控えに残して、知らせる（takeOver） */
  private keepEarlier(coll: string, label: string, mine: Body | null, what: string): void {
    let kept = '必要な場合は、もう一度入力してください。';
    if (mine && coll === PROJECT_COLL) {
      const name = this.hooks.stash(hydrateProject(stripMeta(mine) as unknown as Project), this.view.data);
      kept = `引き継がなかったほうは、「この端末だけのデータ」に「${name}」として残しました。`;
    } else if (mine && coll === MASTER_COLL.venues) {
      const name = this.hooks.stashVenue(hydrateItem.venues(stripMeta(mine) as unknown as Venue));
      kept = `引き継がなかったほうは、「この端末だけのデータ」の会場に「${name}」として残しました。`;
    }
    this.hooks.notify('warn', `${label || labelOf(coll, mine)}には、前回送信前だった${what}の変更が、2 つ残っていました（同じ端末の、別々の画面で行ったもの）。片方だけを引き継ぎます。${kept}`);
  }

  // ── 画面に出す内容の組み立て ──
  private overlaysOf(coll: string): Map<string, Overlay> {
    const out = new Map<string, Overlay>();
    const prefix = `${coll}/`;
    for (const [k, ds] of this.docs) if (k.startsWith(prefix)) out.set(k.slice(prefix.length), ds.overlay);
    return out;
  }
  private item(key: CollKey, body: Body): unknown {
    let it = this.items.get(body);
    if (!it) {
      const raw = stripMeta(body);
      it = key === 'projects' ? hydrateProject(raw as unknown as Project) : (hydrateItem[key] as (x: unknown) => unknown)(raw);
      this.items.set(body, it);
    }
    return it;
  }
  /** 共有側の最新の内容を、いま受け取れているか（圏外・端末内の控えを表示中なら false） */
  private inSync(): boolean {
    return this.attached && isOnline() && COLLS.every((c) => this.cached[c.coll] === false);
  }
  private status(): Pick<SharedView, 'unsent' | 'online' | 'stalled' | 'fromCache'> {
    const keys = new Set<string>();
    let oldest = Infinity;
    for (const [k, ds] of this.docs) {
      if (!ds.overlay.pending && ds.inflight.length === 0 && !ds.adopted && !ds.adoptedDelete) continue;
      keys.add(k);
      for (const f of ds.inflight) oldest = Math.min(oldest, f.at);
      if (ds.heldAt) oldest = Math.min(oldest, ds.heldAt);
      if (ds.adopted) oldest = Math.min(oldest, ds.adopted.takenAt);
      if (ds.adoptedDelete) oldest = Math.min(oldest, ds.adoptedDelete.takenAt);
    }
    for (const { coll } of COLLS) for (const [id, d] of this.server[coll] ?? []) if (d.pending) keys.add(`${coll}/${id}`);
    const online = isOnline();
    return {
      unsent: keys.size, online, stalled: online && oldest < Date.now() - STALL_MS,
      fromCache: this.attached && COLLS.some((c) => this.cached[c.coll] !== false),
    };
  }
  private refreshStatus(): void {
    if (this.stopped) return;
    const s = this.status();
    const v = this.view;
    if (s.unsent !== v.unsent || s.online !== v.online || s.stalled !== v.stalled || s.fromCache !== v.fromCache) this.emit(s);
  }
  private rebuild(force = false): void {
    if (this.stopped || this.view.phase !== 'ready') return;
    const data = { ...this.view.data } as Record<CollKey, unknown[]>;
    let changed = force;
    for (const { coll, key } of COLLS) {
      if (!this.dirty.has(coll) || !this.server[coll]) continue;
      const docs = composeDocs(this.server[coll], this.overlaysOf(coll));
      this.composed[coll] = docs;
      const items = docs.map((d) => this.item(key, d.body));
      const prev = data[key];
      if (prev.length !== items.length || items.some((x, i) => x !== prev[i])) { data[key] = items; changed = true; }
    }
    this.dirty.clear();
    const s = this.status();
    const v = this.view;
    if (changed || this.foreign !== v.foreign || s.unsent !== v.unsent || s.online !== v.online || s.stalled !== v.stalled || s.fromCache !== v.fromCache) {
      this.emit({ data: data as unknown as AppData, foreign: this.foreign, ...s });
    }
  }

  // ── 手元の変更 ──
  private ds(coll: string, id: string): DocState {
    const key = `${coll}/${id}`;
    let ds = this.docs.get(key);
    if (!ds) {
      ds = {
        overlay: emptyOverlay(), timer: null, inflight: [], fields: new Set(), fresh: false, label: '', lost: null,
        baseRev: undefined, revs: [], adopted: null, adoptedDelete: null, checking: false,
        fig: null, tied: [], cas: null, retryAt: 0, retries: 0, heldAt: 0,
      };
      this.docs.set(key, ds);
    }
    return ds;
  }
  /** 何も抱えていない状態になったら片付ける */
  private gc(key: string): void {
    const ds = this.docs.get(key);
    if (!ds) return;
    const o = ds.overlay;
    if (ds.timer || ds.inflight.length || ds.lost || ds.adopted || ds.adoptedDelete || ds.cas) return;
    if (o.pending || o.issued.length || o.created || o.deleted || o.adopted) return;
    this.docs.delete(key);
  }
  private serverBody(coll: string, id: string): Body | undefined { return this.server[coll]?.get(id)?.body; }
  /** 控え（outbox）に、いまの「届いたと確認できていない変更」を書く */
  private persist(coll: string, id: string, ds: DocState, kind: 'create' | 'update' | 'delete'): void {
    const a = ds.adopted;
    let body: Body | null = null;
    let partial = false;
    if (kind !== 'delete') {
      const full = applyOverlay(this.serverBody(coll, id), ds.overlay);
      if (full) {
        body = { ...full };
      } else {
        // 画面に出せる元の中身が無い（共有側にも手元にも無い）: 変えた項目だけを残す
        body = { ...(a?.body ?? {}), ...(ds.overlay.adopted ?? {}) };
        for (const i of ds.overlay.issued) Object.assign(body, i.patch);
        Object.assign(body, ds.overlay.pending ?? {});
        partial = true;
      }
      delete body.rev;
      delete body.updatedBy;
    }
    // 図の変更が入っているなら、その図が、もとにした図と、書こうとした図も残す（次に開いた画面が、共有側の図を、内容で確かめる）。
    // 引き取った残りに図があるなら、その残りのもの（その上に重ねた今回の編集は、その残りの図をもとにしている）
    const f = FIGURE[coll]?.field;
    const trail = kind === 'delete' ? null : a && f && ds.overlay.adopted && f in ds.overlay.adopted ? a.fig : ds.fig;
    const ok = putOutbox({
      uid: this.user.uid, coll, id,
      kind: kind !== 'delete' && a?.kind === 'create' ? 'create' : kind,
      fields: [...ds.fields], body, ...(partial ? { partial: true } : {}), label: ds.label,
      ...(trail ? { fig: { base: trail.base, tried: trail.tried } } : {}),
      // 引き取った変更を抱えている間は、引き取った残りの履歴（誰も触っていないと分かる印）だけを残す。
      // その上に重ねた今回の編集の基準の印は混ぜない（混ぜると、次に引き取る画面が、古い変更まで「安全」と判定してしまう）
      baseRev: a ? a.baseRev : ds.baseRev ?? null,
      revs: a ? [...a.revs] : [...ds.revs],
      ...(a ? { safe: [...a.safe] } : {}),
      dirty: !!ds.overlay.pending || !!a,
    });
    if (!ok) this.storageFull();
  }
  private storageFull(): void {
    if (this.storageWarned) return;
    this.storageWarned = true;
    this.hooks.notify('warn', 'このブラウザの保存領域がいっぱいのため、送信前の変更の控えを端末に残せませんでした。共有データへの送信は続けます。画面を閉じる前に、右上の表示が「保存済み」になっていることを確認してください。');
  }
  /** このドキュメントについて、届いたと確認できていないものが無くなっていたら、一連の変更を閉じる（控えを消す） */
  private finishIfIdle(coll: string, id: string, ds: DocState): void {
    if (ds.inflight.length || ds.overlay.pending || ds.adopted) return;
    ds.fields.clear();
    ds.baseRev = undefined;
    ds.revs = [];
    ds.fig = null;
    ds.tied = [];
    ds.retryAt = 0;
    ds.retries = 0;
    ds.heldAt = 0;
    if (ds.adoptedDelete) {
      // まだ確かめていない「前回の削除」は、控えに残しておく
      putOutbox({ uid: this.user.uid, coll, id, kind: 'delete', fields: [], body: null, label: ds.adoptedDelete.label, baseRev: null, revs: [], dirty: false });
    } else {
      removeOutbox(this.user.uid, coll, id);
    }
  }

  private create(coll: string, id: string, body: Body, label: string): void {
    const ds = this.ds(coll, id);
    if (ds.timer) { clearTimeout(ds.timer); ds.timer = null; }
    const rev = genId();
    ds.overlay = { ...emptyOverlay(), created: { ...body, rev } };
    ds.adopted = null;
    ds.adoptedDelete = null;
    ds.fresh = true;
    ds.baseRev = null;
    ds.revs = [rev];
    ds.label = label;
    for (const k of Object.keys(body)) ds.fields.add(k);
    this.persist(coll, id, ds, 'create');
    this.dirty.add(coll);
    this.send(coll, id, 'create', rev, body, Object.keys(body), () => createDoc(coll, id, { ...body, rev, updatedBy: this.actor }));
  }
  private patch(coll: string, id: string, patch: Body, label: string): void {
    if (Object.keys(patch).length === 0) return;
    const ds = this.ds(coll, id);
    const o = ds.overlay;
    if (o.deleted) return;
    const server = this.serverBody(coll, id);
    if (ds.baseRev === undefined) ds.baseRev = server ? (typeof server.rev === 'string' ? server.rev : '') : null;
    // まだ送っていない図の変更が無いところへの、最初の図の変更: もとにする図（いま画面に出ている図＝共有側の図。
    // 前回の残りを重ねているときは、その図。図を送っている間は、ふつう、送っている図）を、覚えておく
    const fig = FIGURE[coll];
    if (fig && fig.field in patch && !(o.pending && fig.field in o.pending)) {
      const shown = applyOverlay(server, o)?.[fig.field];
      // 図を送っている間（結果は、まだ出ていないか、書けた）: 送っている図の一連の変更が続く。重ね始めたときの図は、
      // その結果が出てから、次に確かめるときの「もとにした図」になる（confirmFigure）
      if (ds.cas && !ds.cas.lost) ds.cas.onto = { base: shown };
      // それ以外（送っている図が無い・重なりで書けなかったあとの、読み直しを待っている間）: ここから、新しい一連の変更
      else ds.fig = { base: shown, tried: [] };
    }
    // 図と同じ操作で変えた項目は、図と一緒に扱う（図を書かないときは、これらも書かない。DocState.tied）
    if (fig && fig.field in patch) {
      for (const k of Object.keys(patch)) if (k !== fig.field && !STAMP_KEYS.includes(k) && !ds.tied.includes(k)) ds.tied.push(k);
    }
    ds.overlay = { ...o, base: o.base ?? o.created ?? server, pending: { ...(o.pending ?? {}), ...patch } };
    for (const k of Object.keys(patch)) ds.fields.add(k);
    ds.label = label;
    this.persist(coll, id, ds, ds.fresh ? 'create' : 'update');
    if (ds.timer) clearTimeout(ds.timer);
    ds.timer = setTimeout(() => { ds.timer = null; this.issue(coll, id); this.rebuild(); }, SAVE_DELAY_MS);
    this.dirty.add(coll);
  }
  private remove(coll: string, id: string, label: string): void {
    const ds = this.ds(coll, id);
    if (ds.timer) { clearTimeout(ds.timer); ds.timer = null; }
    ds.overlay = { ...emptyOverlay(), deleted: true };
    ds.adopted = null;                               // 削除するので、前回の残りを送る必要は無くなった
    ds.adoptedDelete = null;
    ds.fields.clear();
    ds.fresh = false;
    ds.fig = null;
    ds.tied = [];
    ds.cas = null;                                   // 送信中の図の書き込みの結果は、待たない（返ってきたら、片付けるだけ。forgetFigure）
    ds.heldAt = 0;
    ds.label = label;
    this.persist(coll, id, ds, 'delete');
    this.dirty.add(coll);
    this.send(coll, id, 'delete', genId(), null, [], () => removeDoc(coll, id));
  }
  /** 待っている変更を送る */
  private issue(coll: string, id: string): void {
    const ds = this.docs.get(`${coll}/${id}`);
    if (!ds || !ds.overlay.pending) return;
    if (ds.timer) { clearTimeout(ds.timer); ds.timer = null; }
    // 前回の残りを引き取ったままのドキュメントには、まだ送らない（共有側の状態を確かめたあとで、まとめて送る）
    if (ds.adopted) { void this.resolveAdopted(); return; }
    // 図を含む変更を送っている間（確かめて、書いて、読み直すまで）は、このドキュメントへ、次の変更を送らない
    // （その変更は、端末内の送信待ちの列を通らないので、続けて送ると、順番が入れ替わる）。終わったら、まとめて送る（kick）
    if (ds.cas) return;
    const patch = ds.overlay.pending;
    const fig = FIGURE[coll];
    if (fig && fig.field in patch) {
      // 図を含む変更は、確かめてから書く。同じドキュメントへ、先に送った書き込みの結果が出てから（kick）、つながっているときにだけ送る
      // （圏外の間は、端末内の送信待ちに渡さずに持つ。画面には出したまま・未送信として数える・控えに残す）
      if (ds.inflight.length > 0 || !isOnline() || Date.now() < ds.retryAt) { if (!ds.heldAt) ds.heldAt = Date.now(); return; }
      this.sendFigure(coll, id, ds, fig.field);
      return;
    }
    const rev = genId();
    const body = applyOverlay(this.serverBody(coll, id), ds.overlay);          // 送ったあとの中身の全体（拒否されたときの控え用）
    ds.overlay = { ...ds.overlay, pending: null, issued: [...ds.overlay.issued, { rev, patch }] };
    ds.revs.push(rev);
    this.persist(coll, id, ds, ds.fresh ? 'create' : 'update');
    this.dirty.add(coll);
    this.send(coll, id, 'update', rev, body, Object.keys(patch), () => patchDoc(coll, id, { ...patch, rev, updatedBy: this.actor }));
  }
  private send(coll: string, id: string, kind: Inflight['kind'], rev: string, body: Body | null, keys: string[], fn: () => Promise<void>): void {
    const ds = this.ds(coll, id);
    ds.inflight.push({ rev, kind, body, keys, label: ds.label, at: Date.now() });
    let p: Promise<void>;
    try { p = fn(); } catch (e) { p = Promise.reject(e); }
    p.then(() => this.settled(coll, id, rev, null), (e) => this.settled(coll, id, rev, errorCode(e)));
  }
  /** 書き込みの結果が分かった（code が null なら受理、そうでなければ拒否） */
  private settled(coll: string, id: string, rev: string, code: string | null): void {
    if (this.stopped) return;
    const key = `${coll}/${id}`;
    const ds = this.docs.get(key);
    if (!ds) return;
    const f = ds.inflight.find((x) => x.rev === rev);
    if (!f) return;
    ds.inflight = ds.inflight.filter((x) => x !== f);
    const at = ds.overlay.issued.findIndex((i) => i.rev === rev);
    let o = ds.overlay;
    if (code) {
      // 拒否: 送った変更を手元からも外す（Firestore 側も、送る前の内容に戻している）
      if (at >= 0) o = { ...o, issued: o.issued.filter((i) => i.rev !== rev) };
      if (f.kind === 'create') { o = { ...o, created: undefined }; ds.fresh = false; }
      if (f.kind === 'delete') o = { ...o, deleted: false };
      ds.lost = { ...f, code };
    } else {
      if (at >= 0) o = { ...o, issued: o.issued.slice(at + 1) };
      if (f.kind === 'create') ds.fresh = false;
      // 長く送信待ちだった変更（作成は、ほかの人の変更を上書きしないので除く）
      if (f.kind !== 'create' && Date.now() - f.at > LATE_MS) this.noteLate(f.kind === 'delete' ? `${f.label}の削除` : f.label, f.at);
    }
    ds.overlay = o;
    // 結果が分かった書き込みの項目は、「届いたと確認できていない項目」から外す（あとから同じ項目を変えていれば、残す）。
    // 届いた項目を残したままにすると、この一連の変更の残りを後で送り直すときに、確認済みの項目まで古い値で送り直してしまう
    // （その間にほかの人がその項目を変えていたら、巻き戻してしまう）。拒否された項目は、手元からも外したので、送るものが無い
    const still = (k: string) => (!!o.pending && k in o.pending) || o.issued.some((i) => k in i.patch) || (!!o.adopted && k in o.adopted);
    for (const k of f.keys) if (!still(k)) ds.fields.delete(k);
    // 図の変更が、手元に残っていなければ（届いた・拒否された）、一連の図の変更は終わり
    const fl = FIGURE[coll]?.field;
    if (ds.fig && !ds.cas && fl && !still(fl)) ds.fig = null;
    if (ds.inflight.length === 0 && !ds.overlay.pending) {
      // このドキュメントについて、この画面から送るものが無くなった
      if (ds.lost) this.report(coll, ds.lost, code === null);
      ds.lost = null;
      this.finishIfIdle(coll, id, ds);
    } else if (!code && f.kind !== 'delete' && !ds.overlay.deleted) {
      this.persist(coll, id, ds, ds.fresh ? 'create' : 'update');     // 一連の変更は続く: 控えを、残っている項目だけに書き直す
    }
    this.gc(key);
    this.dirty.add(coll);
    this.rebuild();
    if (code === 'permission-denied' || code === 'unauthenticated') this.scheduleRecheck();
    this.kick(coll, id);                             // この結果を待っていた変更（図を含む変更）があれば、送る
  }

  // ── 図を含む変更は、確かめてから書く ──
  // 流れ: sendFigure（確かめて書く）→ figureJudged（結果）→ confirmFigure（共有側を読み直して、手元の内容をそこまで進める）→ settled（片付け）。
  // 書けなかったとき: 重なり（ほかの端末が図を変えていた）→ figureLost（控えに残して知らせる）／通信できない → figureFailed（持ったまま、やり直す）。
  /**
   * 図を含む変更を、確かめてから書く（remote.ts の writeFigure）。共有側の図が、この変更のもとにした図（ds.fig.base）のままなら書く。
   * ほかの端末が図を変えていたら、図は書かない（一緒に送る、図ではない項目だけを書く）。
   * 結果が出て、共有側の内容を読み直すまで、このドキュメントへ、次の変更は送らない（ds.cas）。
   */
  private sendFigure(coll: string, id: string, ds: DocState, f: string): void {
    const patch = ds.overlay.pending;
    if (!patch) return;
    // 図の変更があるのに、もとにした図の控えが無いことは、無いはず（念のため、いまの共有側の図をもとにする）
    const fig = ds.fig ?? (ds.fig = { base: this.serverBody(coll, id)?.[f], tried: [] });
    const rev = genId();
    const body = applyOverlay(this.serverBody(coll, id), ds.overlay);          // 送ったあとの中身の全体（拒否されたときの控え用）
    ds.overlay = { ...ds.overlay, pending: null, issued: [...ds.overlay.issued, { rev, patch }] };
    ds.revs.push(rev);
    const base = fig.base;
    const tried = [...fig.tried];
    if (!tried.some((v) => sameContent(v, patch[f]))) fig.tried = [...tried, patch[f]];
    // 図を書かないとき（重なり）に、代わりに書くもの: 図と、図と同じ操作で変えた項目を外した残り（別の操作で変えた、図ではない項目）
    const tied = ds.tied;
    ds.tied = [];
    ds.cas = { rev, field: f, patch, tied, foreign: false, seen: null, yielded: false, landed: false, lost: false, confirming: false, onto: null };
    const rest = withoutField(patch, f, ...tied);
    // 図ではない項目も一緒に送るとき（図と同じ操作で変えた項目を含む）は、送れずに持ち始めた時刻を、送信待ちの始まりとして扱う
    // （それらの項目は、これまでどおり、後から届いたほうが残る。長く持っていた場合は、送信されたことを知らせる＝noteLate）。
    // 図だけなら、確かめてから書くので、知らせない
    ds.inflight.push({ rev, kind: 'update', body, keys: Object.keys(patch), label: ds.label, at: (withoutField(patch, f) && ds.heldAt) || Date.now() });
    this.persist(coll, id, ds, ds.fresh ? 'create' : 'update');
    this.dirty.add(coll);
    let p: Promise<{ verdict: FigureVerdict; server: Body | null }>;
    try {
      p = writeFigure(
        coll, id, { ...patch, rev, updatedBy: this.actor }, rest && { ...rest, rev, updatedBy: this.actor },
        (server) => judgeFigure(patch, f, base, tried, server),
      );
    } catch (e) { p = Promise.reject(e); }
    p.then((r) => this.figureJudged(coll, id, ds, rev, r), (e) => this.figureFailed(coll, id, ds, rev, errorCode(e)));
  }
  /** 確かめた結果が返った（書けた・既に入っていた・ほかの端末が図を変えていた・削除されていた） */
  private figureJudged(coll: string, id: string, ds: DocState, rev: string, r: { verdict: FigureVerdict; server: Body | null }): void {
    if (this.stopped || this.docs.get(`${coll}/${id}`) !== ds) return;
    const c = ds.cas;
    if (!c || c.rev !== rev) { this.forgetFigure(coll, id, ds, rev); return; }
    ds.retryAt = 0;
    ds.retries = 0;
    ds.heldAt = 0;
    if (r.verdict === 'gone') {
      // ほかの端末で削除されていた: これまでの「更新が拒否された」と同じ扱い（知らせる。案件は、控えを残す）
      ds.cas = null;
      this.settled(coll, id, rev, 'not-found');
      return;
    }
    if (r.verdict === 'conflict') {
      // 重なり: 図は、書かなかった。控え・知らせと一緒に、画面も、すぐ、書かなかった内容を外す（共有側を読み直すのを、待たない）。
      // 確かめたときに読んだ内容（r.server）は、購読が持っている内容より、新しいことがある（ほかの端末の図が、まだ届いていない）。
      // 購読の図が、もとにした図のままなら、読んだ内容まで進める（画面に、すぐ、ほかの端末の図が出る。そのあとの編集は、その図をもとにする。
      // 進めないと、画面が、古い図に戻り、その上に行った編集が、もう一度、重なりになる）
      const map = this.server[coll];
      const old = map?.get(id);
      if (map && old && r.server && ds.fig && sameContent(old.body[c.field], ds.fig.base)) map.set(id, { body: r.server, pending: old.pending });
      c.lost = true;
      this.figureLost(coll, id, ds, c);
      this.rebuild();
    }
    c.landed = true;
    void this.confirmFigure(coll, id, ds, c);
  }
  /**
   * ほかの端末が図を変えていたので、図は書かなかった（図と同じ操作で変えた項目も、書かなかった。別の操作で変えた、図ではない項目は、書かれた）。
   * 送信中だった図と、その上に重ねていた、まだ送っていない図の変更を、手元から外す（どちらも、古い図をもとにしている）。
   * 編集していた内容は、控えに残して、知らせる。画面の図は、共有側の図に入れ替わる（編集画面が、古い図をもとにした操作をやめられるように、数える）。
   */
  private figureLost(coll: string, id: string, ds: DocState, c: FigureWrite): void {
    const f = c.field;
    const what = FIGURE[coll].what;
    // 控えに残す「編集していた内容」: 共有側の内容に、送っていた変更と、その上に重ねていた変更を、重ねたもの。
    // 送っていた変更は、手元の「送信中」から、もう外れていることがある（図を書かずに、ほかの項目だけを書いた結果が、先に購読へ届いた）ので、
    // 送った内容（c.patch）を、必ず重ねる（控えに、この端末の図が入らない、ということが無いように）
    const o0 = ds.overlay;
    const sent = o0.issued.some((i) => i.rev === c.rev) ? o0 : { ...o0, issued: [{ rev: c.rev, patch: c.patch }, ...o0.issued] };
    const mine = applyOverlay(this.serverBody(coll, id), sent);
    const again = !!ds.overlay.pending && f in ds.overlay.pending;
    const tied = c.tied.length > 0 || ds.tied.length > 0;
    ds.overlay = {
      ...ds.overlay,
      issued: ds.overlay.issued.map((i) => (i.rev === c.rev ? { rev: i.rev, patch: withoutField(i.patch, f, ...c.tied) ?? {} } : i)),
    };
    this.dropPendingFigure(coll, id, ds, f);
    ds.fig = null;
    // 送信前の控え（outbox）からも、書かなかった図（と、図と同じ操作で変えた項目）を外す。残したままにすると、片付け（共有側の読み直し）が
    // 終わる前に画面が閉じられたときに、次に開いた画面が、同じ変更を「前回の残り」として、もう一度、控えに回す
    const left = ds.overlay;
    const still = (k: string) => (!!left.pending && k in left.pending) || left.issued.some((i) => k in i.patch) || (!!left.adopted && k in left.adopted);
    for (const k of [f, ...c.tied]) if (!still(k)) ds.fields.delete(k);
    this.persist(coll, id, ds, ds.fresh ? 'create' : 'update');
    // 何も書かなかった（図と、図と同じ操作の項目だけだった）なら、「長く送信待ちだった変更が、送信されました」とは、知らせない（settled の noteLate）
    const w = ds.inflight.find((x) => x.rev === c.rev);
    if (w && !withoutField(c.patch, f, ...c.tied)) w.at = Date.now();
    // 送信中に届いた変更で、既に控えに回していれば（yieldFigure）、同じ内容を、もう一度は残さない（そのあとに重ねた変更があれば、残す）
    if (!c.yielded || again) this.keepFigure(coll, ds, mine, what, tied);
    // 先に残した控えには、送っていた変更も入っている。図と同じ操作で変えた項目も、反映しなかったことだけ、知らせる
    else if (c.tied.length > 0) this.hooks.notify('warn', `${ds.label || labelOf(coll, mine)}の、${what}と同じ操作で変えた項目も、共有データに反映していません（先に残した控えに、入っています）。`);
    this.bumpForeign(coll, id);
    this.dirty.add(coll);
  }
  /**
   * 結果が返ったあと、共有側のいまの内容を読み直して、購読が持っている内容を、そこまで進めてから、片付ける
   * （トランザクションで書いた内容は、購読には、少し遅れて届く。それまでに、重ねて表示するのをやめたり、続けて変更を送ったりすると、
   *   画面が古い図に戻る）。読み直せなければ（書けた直後に、切れた）、送信中の扱いのまま置き、次の機会に、読み直す（kickAll）。
   */
  private async confirmFigure(coll: string, id: string, ds: DocState, c: FigureWrite): Promise<void> {
    if (c.confirming) return;
    c.confirming = true;
    let fresh: Body | null;
    try {
      fresh = await withTimeout(readDocServer(coll, id), 10000);
    } catch {
      c.confirming = false;
      return;
    }
    c.confirming = false;
    const key = `${coll}/${id}`;
    if (this.stopped || this.docs.get(key) !== ds) return;
    if (ds.cas !== c) { this.forgetFigure(coll, id, ds, c.rev); return; }
    ds.cas = null;
    const map = this.server[coll];
    const old = map?.get(id);
    if (map && !fresh) map.delete(id);
    else if (map && fresh) {
      map.set(id, { body: old && sameContent(old.body, fresh) ? old.body : fresh, pending: old?.pending ?? false });
      // 書いたあとに、ほかの端末が、さらに図を変えていることがある（購読には、同じ内容が、あとから届くだけなので、ここで見る。
      // 重なっていれば、その上に重ねた、まだ送っていない図の変更は、控えに回る）。図を書かなかったとき（lost）は、入れ替わりを、もう数えてある
      if (old && !c.lost) this.noteFigure(coll, id, old.body, fresh, ds);
    }
    // 書いたあとに、その上へ重ねた図の変更が、待っている: 次は、重ね始めたときに画面に出ていた図（ふつうは、書いた図）をもとにする
    // （図を書かなかったあとで始めた図の変更は、そのときの画面の図をもとにしている。ここでは、変えない）
    const pending = ds.overlay.pending;
    if (!c.lost && pending && c.field in pending) ds.fig = { base: c.onto ? c.onto.base : c.patch[c.field], tried: [] };
    this.settled(coll, id, c.rev, null);
  }
  /** 確かめられなかった・書けなかった（通信できない・時間切れ・権限が無い、など） */
  private figureFailed(coll: string, id: string, ds: DocState, rev: string, code: string): void {
    if (this.stopped || this.docs.get(`${coll}/${id}`) !== ds) return;
    const c = ds.cas;
    if (!c || c.rev !== rev) { this.forgetFigure(coll, id, ds, rev); return; }
    ds.cas = null;
    // 書き込みそのものが受け付けられなかった（やり直しても通らない）: これまでの「拒否」と同じ扱い（知らせる。案件は、控えを残す）
    if (REFUSED.includes(code)) { this.settled(coll, id, rev, code); return; }
    const o = ds.overlay;
    const mine = o.issued.find((i) => i.rev === rev);
    if (!mine) {
      // 送った変更が、購読には、もう届いている（結果だけが、返らなかった）
      if (c.seen === 'rest') {
        // 届いた内容に、送った図は入っていなかった: 重なりで、図ではない項目だけが書かれた。図は、書かなかったものとして扱う（控えと知らせ）
        this.figureLost(coll, id, ds, c);
      } else {
        // 送った図が入っていた: 書けたものとして、片付ける
        const pending = o.pending;
        if (pending && c.field in pending) ds.fig = { base: c.onto ? c.onto.base : c.patch[c.field], tried: [] };
      }
      this.settled(coll, id, rev, null);
      return;
    }
    // 送っている間に、ほかの端末の図が、購読に届いていた: 共有側の図は、もう、もとにした図ではない（送った図が、先に書けていたとしても、
    // その上に、ほかの端末の図が載っている）。送り直しても、重なりになるだけなので、ここで、図を書かなかったものとして扱う（控えと知らせ）。
    // 古い図を、もう一度、画面に重ねて出さない。図ではない項目（別の操作で変えたもの）は、下で、手元に戻して、送り直す
    if (c.foreign) this.figureLost(coll, id, ds, c);
    // 通信できない・時間切れ・ほかの保存と重なり続けた: 送らなかったことにして、手元に持つ（画面には出したまま・未送信として数える・控えに残す）。
    // 次の機会に、もう一度、確かめてから書く。実は書けていた場合に備えて、試した図は、覚えたままにする（ds.fig.tried）
    const now = ds.overlay;
    const back = now.issued.find((i) => i.rev === rev)?.patch ?? {};
    const pending = withoutField({ ...back, ...(now.pending ?? {}) });     // 中身の項目が残らなければ、null（図だけの変更で、図は、控えに回した）
    ds.overlay = { ...now, issued: now.issued.filter((i) => i.rev !== rev), pending };
    if (!c.foreign) ds.tied = [...new Set([...c.tied, ...ds.tied])];
    ds.inflight = ds.inflight.filter((x) => x.rev !== rev);
    const left = ds.overlay;
    const still = (k: string) => (!!left.pending && k in left.pending) || left.issued.some((i) => k in i.patch) || (!!left.adopted && k in left.adopted);
    for (const k of Object.keys(c.patch)) if (!still(k)) ds.fields.delete(k);
    const again = !!pending && FIGURE[coll].field in pending;     // 図を、送り直す
    if (pending) {
      if (again) {
        ds.retries += 1;
        ds.retryAt = Date.now() + Math.min(30000, 2000 * 2 ** (ds.retries - 1));
        if (!ds.heldAt) ds.heldAt = Date.now();
      } else {
        ds.heldAt = 0;                               // 送れずに持っていた図は、もう無い（残りは、ふつうの変更として、すぐ送る）
      }
      this.persist(coll, id, ds, ds.fresh ? 'create' : 'update');
    } else {
      this.finishIfIdle(coll, id, ds);
      this.gc(`${coll}/${id}`);
    }
    this.dirty.add(coll);
    this.rebuild();
    if (code === 'unauthenticated') this.scheduleRecheck();
    // 図ではない項目だけが残ったなら、すぐ送る。図を送り直すときは、ここでは送らない（間をあけて、定期的な確認＝kickAll が送る。
    // 失敗のたびに、その場で送り直すと、届かない間、止まらずに繰り返す）
    if (pending && !again) this.kick(coll, id);
  }
  /** 結果を待つのをやめていた、図の書き込みの結果が返った（この画面で、そのドキュメントを削除した、など）: 送信中の印だけを片付ける */
  private forgetFigure(coll: string, id: string, ds: DocState, rev: string): void {
    if (!ds.inflight.some((x) => x.rev === rev)) return;
    ds.inflight = ds.inflight.filter((x) => x.rev !== rev);
    ds.overlay = { ...ds.overlay, issued: ds.overlay.issued.filter((i) => i.rev !== rev) };
    this.finishIfIdle(coll, id, ds);
    this.gc(`${coll}/${id}`);
    this.dirty.add(coll);
    this.rebuild();
  }
  /** 送れずに待っている変更（図を含む変更・その後ろで待っている変更）を、送れるようになっていたら、送る */
  private kick(coll: string, id: string): void {
    const ds = this.docs.get(`${coll}/${id}`);
    if (ds && ds.overlay.pending && !ds.timer && !ds.cas) this.issue(coll, id);
  }
  /** すべてのドキュメントについて、kick と、読み直しのやり直しを行う（つながったとき・定期的に） */
  private kickAll(): void {
    if (this.stopped || this.view.phase !== 'ready') return;
    for (const [key, ds] of [...this.docs]) {
      const i = key.indexOf('/');
      const coll = key.slice(0, i);
      const id = key.slice(i + 1);
      if (ds.cas) { if (ds.cas.landed && isOnline()) void this.confirmFigure(coll, id, ds, ds.cas); continue; }
      // 前回の残りを引き取ったままのドキュメントは、引き取りの側で、まとめて片付ける（adopt → resolveAdopted）
      if (ds.overlay.pending && !ds.timer && !ds.adopted) this.issue(coll, id);
    }
    this.rebuild();
  }
  /** 共有に反映できなかった変更を、利用者に知らせる（案件は控えを残す） */
  private report(coll: string, lost: Inflight & { code: string }, partly: boolean): void {
    if (lost.kind === 'delete') {
      this.hooks.notify('warn', `${lost.label}の削除は、共有データに反映されませんでした（${reason(lost.code)}）。`);
      return;
    }
    let kept = '';
    if (coll === PROJECT_COLL && lost.body) {
      const name = this.hooks.stash(hydrateProject(stripMeta(lost.body) as unknown as Project), this.view.data);
      kept = `編集していた内容は、「この端末だけのデータ」に「${name}」として残しました。`;
    } else if (coll === MASTER_COLL.venues && lost.body && lost.keys.includes(FIGURE[coll].field)) {
      // 会場の雛形（図）の変更は、会場の控えを残す（図は、入力し直すのが難しいため。ほかの項目だけの変更は、これまでどおり、知らせるだけ）
      const name = this.hooks.stashVenue(hydrateItem.venues(stripMeta(lost.body) as unknown as Venue));
      kept = `編集していた内容は、「この端末だけのデータ」の会場に「${name}」として残しました。`;
    }
    const what = partly ? `${lost.label}への変更の一部` : `${lost.label}への変更`;
    const why = lost.code === 'not-found' ? `${lost.label}は、ほかの端末で削除されていたため、変更を共有データに反映できませんでした。`
      : lost.code === 'permission-denied' ? `${what}は、共有データに書き込む権限がないため、反映されませんでした。`
      : `${what}を、共有データに保存できませんでした（${reason(lost.code)}）。`;
    this.hooks.notify('warn', `${why}${kept}`);
  }
  /** 長く送信待ちのままだった変更が送信されたことを、まとめて知らせる */
  private noteLate(label: string, at: number): void {
    this.late.push({ label, at });
    if (this.lateTimer) return;
    this.lateTimer = setTimeout(() => { this.lateTimer = null; this.flushLate(); }, 1500);
  }
  private flushLate(): void {
    const list = this.late;
    this.late = [];
    if (list.length === 0 || this.stopped) return;
    const names = [...new Set(list.map((x) => x.label))];
    const shown = `${names.slice(0, 5).join('、')}${names.length > 5 ? ` ほか ${names.length - 5} 件` : ''}`;
    this.hooks.notify('warn', `この端末で${ago(Math.min(...list.map((x) => x.at)))}に行い、送信待ちのまま残っていた変更が、共有データに送信されました（${shown}）。その間にほかの人が同じ項目を変更していた場合、その変更は上書きされています（後から届いた変更が残る仕組みのため）。心当たりがあれば、内容を確認してください。`);
  }

  // ── 前回の残りの引き取り ──
  /**
   * 前回の残り（書いた画面がもう無い控え）を引き取る。圏外でも行う（画面に重ね、未送信として数えるところまで）。
   * 共有へ送るかどうかは、つながってから、共有側のいまの状態を確かめて決める（resolveAdopted）。
   */
  private async adopt(): Promise<void> {
    if (this.stopped || this.adopting || this.view.phase !== 'ready') return;
    this.adopting = true;
    try {
      await exclusive(async () => {
        const alive = await aliveTabs();
        if (this.stopped || this.view.phase !== 'ready') return;
        const now = Date.now();
        for (const e of leftovers(this.user.uid)) {
          // 書いた画面がまだ開いている控えは、その画面のもの。見分けられない環境では、しばらく更新の無いものだけを引き取る
          if (alive ? alive.has(e.sid) : now - e.at < ORPHAN_AGE_MS) continue;
          // 共有側と突き合わせている最中のドキュメントには、足さない（突き合わせた内容と、片付ける内容がずれないように。次の機会に引き取る）
          if (this.docs.get(`${e.coll}/${e.id}`)?.checking) continue;
          this.takeOver(e);
        }
      });
      this.rebuild();
    } catch { /* 引き取れなくても、控えは残っている（次の機会に引き取る） */ } finally {
      this.adopting = false;
    }
    void this.resolveAdopted();
  }
  /** 控えを 1 件、この画面のものとして引き取る（画面に重ね、未送信として数える。まだ送らない） */
  private takeOver(e: OutboxEntry): void {
    removeEntry(e);                                    // 以後は、この画面の控えとして持つ（下で書き直す）
    if (!COLLS.some((c) => c.coll === e.coll)) return;
    const key = `${e.coll}/${e.id}`;
    const ds = this.ds(e.coll, e.id);
    const o = ds.overlay;
    if (o.deleted) return;                             // この画面で削除した（削除を送信中）: 前回の変更は不要
    const now = Date.now();
    if (e.kind === 'delete') {
      ds.adoptedDelete = { label: e.label, at: Math.min(e.at, ds.adoptedDelete?.at ?? e.at), takenAt: ds.adoptedDelete?.takenAt ?? now };
      this.finishIfIdle(e.coll, e.id, ds);             // ほかに送るものが無ければ、「前回の削除」を控えに残す
      return;
    }
    const patch: Body = {};
    if (e.body) for (const f of e.fields) if (f !== 'rev' && f !== 'updatedBy') patch[f] = e.body[f];
    if (!e.body || Object.keys(patch).length === 0) { this.gc(key); return; }   // 中身の無い控え（送るものが分からない）
    const server = this.serverBody(e.coll, e.id);
    const prev = ds.adopted;
    // 先に引き取った残りにも、別の内容の図がある（同じ端末の、別々の画面が、それぞれ、送れずに持っていた図。持っている間は、互いに見えない）。
    // あとから引き取るほうが、上に重なる。先のほうの図を、黙って捨てない: 控えに残して、知らせる
    // （あとのほうが、先のほうの図をもとにしていた場合は、あとの図に、先の変更も入っているので、残さない）
    const fg = FIGURE[e.coll];
    if (fg && fg.field in patch && o.adopted && fg.field in o.adopted && !sameContent(o.adopted[fg.field], patch[fg.field])) {
      const earlier = o.adopted[fg.field];
      const builtOn = !!e.fig && Array.isArray(e.fig.tried) && (sameContent(e.fig.base, earlier) || e.fig.tried.some((t) => sameContent(t, earlier)));
      if (!builtOn) this.keepEarlier(e.coll, prev?.label || e.label, applyOverlay(server, o), fg.what);
    }
    ds.overlay = {
      ...o,
      adopted: { ...(o.adopted ?? {}), ...patch },
      // 共有側に無い（届いていない・削除された）場合も、確かめ終わるまでは画面に出す
      base: o.base ?? o.created ?? server ?? (e.partial ? undefined : e.body),
    };
    ds.adopted = {
      kind: prev?.kind === 'create' || e.kind === 'create' ? 'create' : 'update',
      body: { ...(prev?.body ?? {}), ...e.body },
      partial: (prev ? prev.partial : true) && !!e.partial,
      baseRev: prev ? prev.baseRev : e.baseRev,
      revs: [...(prev?.revs ?? []), ...e.revs],
      // 複数の残りをまとめるときは、どの残りから見ても「誰も触っていない」と言える印だけを残す
      safe: prev ? prev.safe.filter((x) => safeRevs(e).includes(x)) : safeRevs(e),
      // 図は、この残りのものが、画面に重なる（あとから引き取ったものが、上）。その図が、もとにした図を、一緒に持つ
      fig: fg && fg.field in patch
        ? (e.fig && Array.isArray(e.fig.tried) ? { base: e.fig.base, tried: e.fig.tried } : null)
        : prev?.fig ?? null,
      sent: (prev?.sent ?? false) || e.revs.length > 0,
      at: Math.min(prev?.at ?? e.at, e.at),
      takenAt: prev?.takenAt ?? now,
      label: e.label || prev?.label || ds.label,
    };
    for (const f of Object.keys(patch)) ds.fields.add(f);
    if (!ds.label) ds.label = e.label;
    this.persist(e.coll, e.id, ds, ds.fresh ? 'create' : 'update');
    this.dirty.add(e.coll);
    // 引き取った変更に図があれば、画面の図が、それに入れ替わる（この画面の操作ではない）
    if (FIGURE[e.coll] && FIGURE[e.coll].field in patch) this.bumpForeign(e.coll, e.id);
  }
  /**
   * 引き取った変更を、共有側のいまの状態と突き合わせて片付ける（古い内容で、ほかの人の新しい変更を巻き戻さないため）:
   *   - 既に届いていた・内容が同じ → 何もしない
   *   - 誰も触っていない           → 送る（必ず「既にあるものの更新」として。削除されたものは復活しない）
   *   - ほかの人が変更していた・削除されていた → 上書きしない。表示し、案件は控えを残す
   * 「突き合わせる」ことと「送る」ことは、1 つのトランザクションで行う（remote.ts の recoverDoc）。
   * 突き合わせたあと、書き込みが届くまでの間にほかの人が保存しても、古い内容で上書きしない。
   * つながっていなければ、送らずに次の機会を待つ（突き合わせた結果が古くなってから送られる、ということが無い）。
   * 書き込みそのものが受け付けられなかった場合（権限が無い・内容を受け付けられない＝やり直しても通らない）は、
   * 繰り返さずに、理由を表示し、案件は控えを残す。
   *
   * この書き込みは、端末内の送信待ちの列を通らない。そのために、前後で次の 2 つを守る:
   *   1. 先に、送信待ちが空になるのを待つ。空にならなければ、今回は何もしない
   *      （送信待ちに残っている古い書き込みが、あとから届いて、いま送る内容を上書きしないように）。
   *   2. 片付ける前に、共有側のいまの内容を読み直して、購読が持っている内容をそこまで進める
   *      （書いた内容は、購読には少し遅れて届く。それまでに重ねて表示するのをやめたり、続けて編集を送ったりすると、
   *        画面が古い内容に戻る）。読み直せなければ、片付けずに次の機会を待つ（画面には出し続ける）。
   */
  private async resolveAdopted(): Promise<void> {
    if (this.stopped || this.resolving || this.view.phase !== 'ready' || !isOnline()) return;
    const keys = [...this.docs].filter(([, ds]) => ds.adopted || ds.adoptedDelete).map(([k]) => k);
    if (keys.length === 0) return;
    this.resolving = true;
    const gen = this.gen;
    try {
      const drained = await Promise.race([waitPending().then(() => true, () => false), sleep(8000).then(() => false)]);
      if (!drained) return;
      for (const key of keys) {
        if (this.dead(gen) || this.view.phase !== 'ready') return;
        const ds = this.docs.get(key);
        if (!ds || (!ds.adopted && !ds.adoptedDelete)) continue;
        // この画面が、図を含む変更を送っている最中（確かめて、書いて、読み直すまで）のドキュメントは、終わってから（次の機会に）片付ける
        if (ds.cas) continue;
        const i = key.indexOf('/');
        const coll = key.slice(0, i);
        const id = key.slice(i + 1);
        const a = ds.adopted;
        const mine = () => this.docs.get(key) === ds && ds.adopted === a;   // 待っている間に、利用者がこのドキュメントを削除した、などで変わる
        const patch: Body = { ...(ds.overlay.adopted ?? {}) };
        let verdict: RecoveryVerdict = 'same';
        let server: Body | null = null;
        let refused = '';
        ds.checking = true;
        try {
          if (a && !a.landed) {
            const rev = genId();
            const fg = FIGURE[coll];
            const trail = fg && a.fig ? { field: fg.field, ...a.fig } : null;
            try {
              ({ verdict, server } = await recoverDoc(coll, id, { ...patch, rev, updatedBy: this.actor }, (s) => judgeRecovery(patch, a.safe, s, trail)));
            } catch (e) {
              // やり直しても通らない失敗（権限が無い・内容を受け付けられない）は、繰り返さずに、下で知らせる
              refused = errorCode(e);
              if (!REFUSED.includes(refused)) throw e;
            }
            if (verdict === 'send' && !refused && mine()) {
              // 書けた。この書き込みの印も「誰も触っていない」しるしに加えて、控えに残す
              // （片付ける前にこの画面が閉じられても、次に引き取る画面が、重ねてある編集を正しく扱えるように）
              a.landed = true;
              a.safe = [...a.safe, rev];
              ds.revs.push(rev);
              // 書いた図は、この残りが書いた図（次に引き取る画面が、ほかの人の変更と取り違えないように、控えに残す）
              if (trail && trail.field in patch) a.fig = { base: trail.base, tried: [...trail.tried, patch[trail.field]] };
              this.persist(coll, id, ds, ds.fresh ? 'create' : 'update');
            }
          }
          // 上書きしない場合（changed・gone）・書き込みが受け付けられなかった場合は、読み直さない
          // （重ねて表示していた分は、控えに回して画面から外す）
          if (!refused && (!a || verdict === 'same' || verdict === 'send')) server = await withTimeout(readDocServer(coll, id), 10000);
        } catch {
          break;                                       // 確かめられない（圏外など）→ 次の機会に
        } finally {
          ds.checking = false;
        }
        if (this.dead(gen) || this.view.phase !== 'ready') return;
        if (!mine()) continue;
        if (refused) {
          this.dirty.add(coll);
          this.leftBehind(coll, id, ds, 'refused', null, refused);
          if (refused === 'permission-denied') this.scheduleRecheck();   // 名簿から外された・ルールが変わった、かもしれない
          continue;
        }
        this.applyRecovery(coll, id, ds, patch, verdict, server);
      }
    } finally {
      this.resolving = false;
      this.rebuild();
    }
  }
  /**
   * 突き合わせの結果を、手元に反映する（書き込みは、recoverDoc のトランザクションで済んでいる）。
   * server は、same・send のときは「読み直した、共有側のいまの内容」、changed・gone のときは「突き合わせたときの内容」。
   */
  private applyRecovery(coll: string, id: string, ds: DocState, patch: Body, verdict: RecoveryVerdict, server: Body | null): void {
    const key = `${coll}/${id}`;
    this.dirty.add(coll);
    const a = ds.adopted;
    const del = ds.adoptedDelete;
    if (del) {
      ds.adoptedDelete = null;
      if (server) this.hooks.notify('warn', `${del.label}の削除が、共有データに反映されていませんでした。必要な場合は、もう一度削除してください。`);
      else if (Date.now() - del.at > LATE_MS) this.noteLate(`${del.label}の削除`, del.at);
    }
    if (a && verdict === 'gone') { this.leftBehind(coll, id, ds, a.kind === 'create' && a.baseRev === null ? 'missing' : 'deleted', null); return; }
    if (a && verdict === 'changed') { this.leftBehind(coll, id, ds, 'changed', server); return; }
    // 購読が持っている内容を、読み直した内容まで進める（購読にも、同じ内容がすぐに届く）
    const map = this.server[coll];
    const old = map?.get(id);
    if (map && !server) map.delete(id);
    else if (map && server) {
      map.set(id, { body: old && sameContent(old.body, server) ? old.body : server, pending: old?.pending ?? false });
      // 読み直した内容に、ほかの端末による図の変更が入っていることがある（購読には、同じ内容が、あとから届くだけなので、ここで見る）
      if (old) this.noteFigure(coll, id, old.body, server, ds);
    }
    if (!a) { this.finishIfIdle(coll, id, ds); this.gc(key); return; }
    // 既に届いていた（この画面が書いたのではない）もののうち、長く送信待ちだったものは、知らせる
    if (!a.landed && a.sent && a.kind !== 'create' && Date.now() - a.at > LATE_MS) this.noteLate(a.label, a.at);
    // 引き取った分は片付いた。その上に重ねた今回の変更があれば、ふつうの変更として続けて送る
    const o = { ...ds.overlay, adopted: null };
    ds.overlay = o;
    ds.adopted = null;
    for (const k of Object.keys(patch)) if (!(o.pending && k in o.pending) && !o.issued.some((x) => k in x.patch)) ds.fields.delete(k);
    if (o.pending && !ds.timer) this.issue(coll, id);
    else if (o.pending || ds.inflight.length) this.persist(coll, id, ds, ds.fresh ? 'create' : 'update');   // 入力中（止まってから送る）／この画面の送信が残っている
    else this.finishIfIdle(coll, id, ds);
    this.gc(key);
  }
  /** 引き取った変更を、共有に反映しない場合の表示（上書きしない。案件は「この端末だけのデータ」に控えを残す） */
  private leftBehind(coll: string, id: string, ds: DocState, why: 'deleted' | 'missing' | 'changed' | 'refused', server: Body | null, code = ''): void {
    const a = ds.adopted;
    if (!a) return;
    const o = ds.overlay;
    const also = !!o.pending;                          // この画面で、その上に重ねた変更もある
    // 控えにする中身: 共有側のいまの内容（無ければ前回の中身）に、反映しなかった変更を重ねたもの
    const content = applyOverlay(server ?? undefined, o) ?? (a.partial ? null : a.body);
    // 外す変更に、図があるか（会場の雛形は、図の変更があるときだけ、会場の控えを残す。図は、入力し直すのが難しいため）
    const fig = FIGURE[coll];
    const figure = !!fig && ((!!o.adopted && fig.field in o.adopted) || (!!o.pending && fig.field in o.pending));
    let kept = '';
    if (coll === PROJECT_COLL && content) {
      const name = this.hooks.stash(hydrateProject(stripMeta(content) as unknown as Project), this.view.data);
      kept = `その内容は、「この端末だけのデータ」に「${name}」として残しました${also ? '（今回この画面で行った変更も含みます）' : ''}。`;
    } else if (coll === MASTER_COLL.venues && content && figure) {
      const name = this.hooks.stashVenue(hydrateItem.venues(stripMeta(content) as unknown as Venue));
      kept = `その内容は、「この端末だけのデータ」の会場に「${name}」として残しました${also ? '（今回この画面で行った変更も含みます）' : ''}。`;
    } else if (why !== 'deleted') {
      kept = `必要な場合は、もう一度入力してください${also ? '（今回この画面で行った変更も、反映されていません）' : ''}。`;
    }
    const text = why === 'deleted' ? `${a.label}は、ほかの端末で削除されていたため、前回送信前だった変更を共有データに反映できませんでした。`
      : why === 'missing' ? `前回作成した${a.label}は、共有データに保存されていませんでした（保存の前に画面が閉じられたか、その後に削除されています）。`
      : why === 'changed' ? `${a.label}には、前回送信前だった変更が残っていましたが、その後に共有側で内容が変更されていたため、自動では反映していません（新しい内容を、古い内容で上書きしないため）。`
      : code === 'permission-denied' ? `${a.label}に残っていた、前回送信前だった変更は、共有データに書き込む権限がないため、反映されませんでした。`
      : `${a.label}に残っていた、前回送信前だった変更を、共有データに保存できませんでした（${reason(code)}）。`;
    this.hooks.notify('warn', `${text}${kept}`);
    if (ds.timer) { clearTimeout(ds.timer); ds.timer = null; }
    // 外す変更に図があれば、画面の図が、共有側の内容に入れ替わる（この画面の操作ではない。入れ替わる前の図をもとにした
    // 「元に戻す」・動かしかけの移動を、編集画面がやめられるように、数える）
    if (figure) this.bumpForeign(coll, id);
    ds.overlay = { ...o, adopted: null, pending: null, base: undefined };
    ds.adopted = null;
    ds.tied = [];
    if (!ds.cas) ds.fig = null;
    this.finishIfIdle(coll, id, ds);
    this.gc(`${coll}/${id}`);
  }
  /** 共有を使えなくなったとき（名簿から外された）: 送れずに残っている変更を手放す。案件は「この端末だけのデータ」に控えを残す */
  private salvage(why: string): void {
    for (const ds of this.docs.values()) if (ds.timer) clearTimeout(ds.timer);
    this.docs.clear();
    void exclusive(() => {
      let kept = 0;
      let dropped = 0;
      for (const e of allEntries(this.user.uid)) {
        if (e.coll === PROJECT_COLL && e.kind !== 'delete' && e.body && !e.partial) {
          this.hooks.stash(hydrateProject(stripMeta(e.body) as unknown as Project), EMPTY);
          kept += 1;
        } else {
          dropped += 1;
        }
        removeEntry(e);
      }
      if (kept + dropped === 0) return;
      this.hooks.notify('warn', [
        `${why}、送信前だった変更 ${kept + dropped} 件を共有データに反映できませんでした。`,
        // この控えは、案件の中身だけ（共有マスタは、権限を失った端末には新たに保存しない。PR #86 での決定）。完全なバックアップではないことを伝える
        kept ? `案件の変更 ${kept} 件は、「この端末だけのデータ」に控えとして残しました。控えに入るのは案件の中身だけで、会場・コンテンツ・スタッフ・自作パーツは含まれません（金額や図が元どおりに表示されないことがあります。完全なバックアップではありません）。` : '',
        dropped ? `そのほかの ${dropped} 件（スタッフ・会場などの変更や、削除）は、控えを残せないため破棄しました。` : '',
      ].join(''));
    }).catch(() => { /* 控えは残っている */ });
  }

  /** 待っている変更を、待たずにすべて送る */
  flush(): void {
    if (this.stopped) return;
    for (const [key, ds] of [...this.docs]) {
      if (!ds.overlay.pending) continue;
      const i = key.indexOf('/');
      this.issue(key.slice(0, i), key.slice(i + 1));
    }
    this.rebuild();
  }
  /** ログアウトの前に呼ぶ。送れるものを送り、それでも残る未送信の件数を返す */
  async settle(): Promise<number> {
    this.flush();
    if (isOnline() && this.status().unsent > 0) {
      // 図を含む変更は、端末内の送信待ちを通らない（確かめてから書く）ので、その結果も待つ
      const figures = async () => { while (!this.stopped && [...this.docs.values()].some((d) => d.cas || (d.overlay.pending && !d.timer && !d.adopted && d.retryAt === 0))) await sleep(50); };
      await Promise.race([Promise.all([waitPending().catch(() => {}), figures()]), sleep(4000)]);
    }
    await sleep(50);
    return Math.max(this.status().unsent, this.stopped ? 0 : countOutbox(this.user.uid));
  }

  // ── 画面からの操作（ready のときだけ有効） ──
  /** マスタの置き換え。shown は画面が表示していた内容、next は操作後の内容（差分＝利用者が変えたところだけを送る） */
  setMaster<K extends MasterKey>(key: K, shown: AppData[K], next: AppData[K]): void {
    if (this.view.phase !== 'ready') return;
    const coll = MASTER_COLL[key];
    const before = shown as unknown as (Body & { id: string })[];
    const after = next as unknown as (Body & { id: string })[];
    const d = diffById(before, after);
    const byId = new Map(before.map((x) => [x.id, x]));
    for (const id of d.removed) this.remove(coll, id, labelOf(coll, byId.get(id)));
    for (const x of d.changed) {
      const patch = changedFields(byId.get(x.id)!, x);
      delete patch.id;
      this.patch(coll, x.id, patch, labelOf(coll, x));
    }
    let order = nextOrder(this.composed[coll] ?? []);
    for (const x of d.added) {
      if (this.serverBody(coll, x.id) || this.docs.has(`${coll}/${x.id}`)) continue;
      this.create(coll, x.id, { ...x, order: order++ }, labelOf(coll, x));
    }
    this.reorder(coll, after.map((x) => x.id));
    this.rebuild();
  }
  /** 画面での並びが、保存されている並び順と違っていたら、並び順を付け直す */
  private reorder(coll: string, seq: string[]): void {
    const docs = composeDocs(this.server[coll] ?? new Map(), this.overlaysOf(coll));
    const want = new Set(seq);
    const cur = docs.filter((d) => want.has(d.id)).map((d) => d.id);
    const have = new Set(cur);
    const target = seq.filter((id) => have.has(id));
    if (cur.length === target.length && cur.every((id, i) => id === target[i])) return;
    const bodies = new Map(docs.map((d) => [d.id, d.body]));
    seq.forEach((id, i) => {
      const b = bodies.get(id);
      if (b && b.order !== i) this.patch(coll, id, { order: i }, labelOf(coll, b));
    });
  }
  addProject(p: Project): void {
    if (this.view.phase !== 'ready') return;
    const body = { ...(p as unknown as Body), updatedAt: Date.now(), order: nextOrder(this.composed[PROJECT_COLL] ?? []) };
    this.create(PROJECT_COLL, p.id, body, labelOf(PROJECT_COLL, p));
    this.rebuild();
  }
  updateProject(id: string, fn: (p: Project) => Project): void {
    if (this.view.phase !== 'ready') return;
    const cur = this.view.data.projects.find((p) => p.id === id);
    if (!cur) return;
    const next = fn(cur);
    if (next === cur) return;
    const patch = changedFields(cur as unknown as Body, next as unknown as Body);
    delete patch.id;
    delete patch.updatedAt;
    if (Object.keys(patch).length === 0) return;
    this.patch(PROJECT_COLL, id, { ...patch, updatedAt: Date.now() }, labelOf(PROJECT_COLL, next));
    this.rebuild();
  }
  removeProject(id: string): void {
    if (this.view.phase !== 'ready') return;
    const cur = this.view.data.projects.find((p) => p.id === id);
    if (!cur) return;
    this.remove(PROJECT_COLL, id, labelOf(PROJECT_COLL, cur));
    this.rebuild();
  }
  /**
   * 「この端末だけのデータ」からコピーしてきた案件と、一緒に足すマスタを共有に入れる（既にあるものは上書きしない）。
   *   - 共有側の最新の内容を受け取れていないとき（圏外・端末内の控えを表示中）は、何もしない。
   *   - 作るのは、共有側にまだ無いものだけ。「無いことを確かめる」ことと「作る」ことは、1 つのトランザクションで行う
   *     （remote.ts の createMissing）。確かめたあとで、ほかの人が同じ ID のものを作っていても、上書きしない。
   *     つながっていなければ、その場で失敗する（送信待ちに残らないので、あとから勝手に作られない）。
   *   - 送信待ちに変更が残っている間は、作らない（理由は下）。
   * 返すのは、できたかどうか。できたときは、一緒に足すつもりだったマスタのうち、既にあった（足さなかった）件数も返す。
   */
  async importCopy(copy: ProjectCopy): Promise<{ ok: true; existed: number } | { ok: false; message: string }> {
    const notSynced = { ok: false as const, message: '共有データの最新の内容を確認できていないため、コピーしませんでした。接続を確認して、右上の表示が「保存済み」になってから、もう一度お試しください。' };
    if (this.view.phase !== 'ready' || !this.inSync()) return notSynced;
    // 先に、送信待ちが空になるのを待つ（下の書き込みは送信待ちの列を通らない。この端末が先に送った削除などが、
    // あとから届いて、いま作るものと順番が入れ替わらないように）
    const drained = await Promise.race([waitPending().then(() => true, () => false), sleep(8000).then(() => false)]);
    if (!drained) return { ok: false, message: '送信中の変更が残っているため、コピーしませんでした。右上の表示が「保存済み」になってから、もう一度お試しください。' };
    if (this.stopped || this.view.phase !== 'ready' || !this.inSync()) return notSynced;
    const docs: PlannedDoc[] = [];
    for (const key of MASTER_KEYS) {
      const coll = MASTER_COLL[key];
      let order = nextOrder(composeDocs(this.server[coll] ?? new Map(), this.overlaysOf(coll)));
      for (const x of (copy.add[key] ?? []) as unknown as (Body & { id: string })[]) {
        docs.push({ coll, id: x.id, body: { ...x, order: order++, rev: genId(), updatedBy: this.actor } });
      }
    }
    // 案件は最後に作る（途中で失敗したとき、案件だけがあって、使っている会場やスタッフが無い、という状態にしない）
    const p = copy.project;
    docs.push({
      coll: PROJECT_COLL, id: p.id,
      body: { ...(p as unknown as Body), updatedAt: Date.now(), order: nextOrder(this.composed[PROJECT_COLL] ?? []), rev: genId(), updatedBy: this.actor },
    });
    try {
      const existing = await createMissing(docs);
      // 案件の ID は、コピーのたびに新しく振る。既にあるのは、同じコピーが二重に送られたときだけ
      if (existing.includes(`${PROJECT_COLL}/${p.id}`)) return { ok: false, message: '同じコピーが、既に共有データにあります。案件一覧を確認してください。' };
      return { ok: true, existed: existing.length };
    } catch (e) {
      if (errorCode(e) === 'permission-denied') this.scheduleRecheck();   // 名簿から外された・ルールが変わった、かもしれない
      return {
        ok: false,
        message: `共有データへコピーできませんでした（${reason(errorCode(e))}）。接続を確認し、案件一覧にコピーが増えていないことを確かめてから、もう一度お試しください（一緒に追加する会場・スタッフなどは、一部が追加済みの場合があります）。`,
      };
    }
  }

  // ── 初期設定・移行 ──
  /**
   * 共有データを、空の状態から使い始める（形式の印と、パーツ・組み合わせ配置の初期値を作る）。
   * 以前の形式のデータがある場合も、それには触れない（移さずに始める。以前のデータはそのまま残る）。
   */
  async startFresh(): Promise<void> {
    if (this.busy || !this.canAdmin()) return;
    this.busy = true;
    this.emit({ job: '共有データを用意しています…', error: '' });
    try {
      const result = await initFresh(defaultDocs(), this.view.phase === 'needs-migration' ? 'fresh-skip-legacy' : 'fresh', this.actor);
      this.busy = false;
      this.emit({ job: '' });
      // 既に形式の情報があった（ほかの端末が、用意または移行を始めていた）: 自分では何も作っていない。状態を確かめ直す
      if (result === 'exists') { await this.check(); return; }
      this.attach();
    } catch (e) {
      this.busy = false;
      this.emit({ job: '', meta: this.lastMeta, error: `共有データを用意できませんでした（${reason(errorCode(e))}）。` });
    }
  }

  /**
   * 旧形式（V1・V2）の共有データを、新しい形式へ移す。
   *   1. 旧形式のデータを読む（読むだけ。書き換えも削除もしない）
   *   2. 移行前バックアップを取る（共有側の別の場所と、操作している端末のファイル）
   *   3. 新しい形式で書く（ドキュメント名は元の ID。やり直しても同じ場所に上書きされるだけで、増えない）
   *   4. サーバーから読み直して、件数と 1 件ずつの内容を照合する
   *   5. 一致して初めて「移行済み」の印を付ける（印が付くまで、どの端末も移行先を使わない）
   * 途中で失敗したら、印は付かない。「やり直す」で最初から安全に実行できる。
   * 2〜5 の書き込みは、どれも「いまも自分の試行が有効か」を確かめてから行う（remote.ts）。
   * ほかの端末がやり直した・完了したあとは、古い試行は 1 件も書けない（完了後のデータを、移行前の内容で上書きしない）。
   */
  async migrate(): Promise<void> {
    if (this.busy || !this.canAdmin()) return;
    this.busy = true;
    const gen = this.gen;
    this.emit({ phase: 'migrating', job: '以前の形式のデータを読み込んでいます…', report: null, error: '' });
    let attempt = 0;
    try {
      const legacy = await withTimeout(readLegacy(), 30000);
      const started = await beginMigration(`b${stamp()}`, this.actor);
      if (started !== 'done') {
        attempt = started.attempt;
        const plan = planMigration(legacy, started.backupId, { partTypes: defaultPartTypes(), composites: defaultComposites() });
        this.hooks.download(`workshop-planner-移行前バックアップ-${stamp()}.json`, legacyAsBackup(legacy));
        this.emit({ job: `移行前のバックアップを保存しています…（${plan.backups.length} 件）` });
        await writeAllGuarded(attempt, plan.backups);
        this.emit({ job: `新しい形式で保存しています…（0 / ${plan.docs.length} 件）` });
        await writeAllGuarded(attempt, plan.docs, (n, total) => this.emit({ job: `新しい形式で保存しています…（${n} / ${total} 件）` }));
        this.emit({ job: '保存した内容を、移行元と照合しています…' });
        const back = new Map<string, Body | null>();
        const extras: string[] = [];
        const planned = new Set([...plan.docs, ...plan.backups].map((d) => `${d.coll}/${d.id}`));
        for (const coll of [...COLLS.map((c) => c.coll), BACKUP_COLL]) {
          for (const d of await withTimeout(readCollServer(coll), 30000)) {
            back.set(`${coll}/${d.id}`, d.body);
            if (coll !== BACKUP_COLL && !planned.has(`${coll}/${d.id}`)) extras.push(`${coll}/${d.id}`);
          }
        }
        const report = verifyMigration(plan, back);
        if (extras.length) report.notes.push(`移行先に、移行元に無いデータが ${extras.length} 件ありました（以前の作業の残りの可能性があります。削除はしていません）。`);
        const record = { ok: report.ok, rows: report.rows, mismatches: report.mismatches.slice(0, 50), notes: report.notes.slice(0, 50) };
        if (!report.ok) {
          await endMigration(attempt, { status: 'failed', error: '照合で一致しないデータがありました', report: record, failedAt: Date.now() });
          this.busy = false;
          if (gen === this.gen) this.emit({ phase: 'needs-migration', job: '', report, meta: this.lastMeta, error: '保存した内容が移行元と一致しなかったため、移行を完了していません。以前の形式のデータは変わっていません。' });
          return;
        }
        await endMigration(attempt, { status: 'done', finishedAt: Date.now(), finishedBy: this.actor, report: record });
        this.emit({ report });
      }
      this.busy = false;
      if (gen !== this.gen) return;
      this.emit({ job: '共有データを読み込んでいます…', meta: await readMetaServer().catch(() => this.lastMeta) });
      this.attach();
    } catch (e) {
      const code = errorCode(e);
      if (code === 'superseded') {
        // ほかの端末が移行をやり直した・完了した: この端末の試行は、もう何も書けない。状態を確かめ直す
        this.busy = false;
        this.hooks.notify('info', 'ほかの端末で移行が進められた（または完了した）ため、この端末での移行は中止しました。この端末からは、それ以上書き込んでいません。');
        if (gen === this.gen) { this.emit({ job: '' }); await this.check(); }
        return;
      }
      const why = reason(code);
      if (attempt) { try { await endMigration(attempt, { status: 'failed', error: why, failedAt: Date.now() }); } catch { /* 記録できなくても、印が付かないので未完了のまま */ } }
      this.busy = false;
      if (gen === this.gen) this.emit({ phase: 'needs-migration', job: '', meta: this.lastMeta, error: `移行を完了できませんでした（${why}）。以前の形式のデータは変わっていません。「やり直す」で、最初から安全にやり直せます。` });
    }
  }

  // ── メンバー名簿（管理者用） ──
  listMembers(): Promise<Member[]> { return withTimeout(listMembers(), 15000); }
  /**
   * 名簿を変える前に、共有側のいまの名簿を読み直す（画面が表示している一覧は、古くなっていることがある）。
   * 返すのは、対象の登録と、対象以外の有効な管理者。読めなければ理由（文字列）を返す。
   */
  private async freshRoster(email: string): Promise<{ existing: Member | undefined; others: string[] } | string> {
    try {
      const fresh = await this.listMembers();
      return { existing: fresh.find((m) => m.email === email), others: effectiveOwners(fresh).filter((m) => m.email !== email).map((m) => m.email) };
    } catch (e) {
      return `名簿を変更できませんでした（いまの名簿を確認できません: ${reason(errorCode(e))}）。`;
    }
  }
  private memberError(e: unknown, what: '変更' | '削除'): string {
    // 「最後の管理者」の判定は、書き込みと同じトランザクションの中で、共有側のいまの名簿に対して行っている（remote.ts）
    if (errorCode(e) === 'last-owner') return `管理者が 1 人もいなくなるため、${what}できません（先に別の管理者を登録してください）。`;
    return `名簿を変更できませんでした（${reason(errorCode(e))}）。`;
  }
  /** 追加・役割の変更。問題があれば理由を返す（成功なら空文字） */
  async saveMember(raw: string, role: 'owner' | 'member'): Promise<string> {
    const email = normalizeEmail(raw);
    if (!isValidMemberEmail(email)) return 'メールアドレスの形式が正しくありません。';
    const roster = await this.freshRoster(email);
    if (typeof roster === 'string') return roster;
    try {
      await putMember(email, role, this.email, roster.existing?.addedAt || Date.now(), roster.others);
    } catch (e) {
      return this.memberError(e, '変更');
    }
    if (email === this.email) void this.recheck();
    return '';
  }
  async removeMember(email: string): Promise<string> {
    const roster = await this.freshRoster(email);
    if (typeof roster === 'string') return roster;
    try {
      await deleteMember(email, roster.others);
    } catch (e) {
      return this.memberError(e, '削除');
    }
    if (email === this.email) void this.recheck();
    return '';
  }
}

/**
 * 名簿のうち、実際に管理者として通るもの。
 * キーが「小文字にそろえたメールアドレス」でない登録（コンソールから手で作ったものなど）は、ルールの照合に一致しないので数えない。
 */
export function effectiveOwners(members: Member[]): Member[] {
  return members.filter((m) => m.role === 'owner' && m.email === normalizeEmail(m.email) && isValidMemberEmail(m.email));
}

/** 共有データを新しく使い始めるときに入れる初期値（パーツと組み合わせ配置） */
function defaultDocs(): PlannedDoc[] {
  return [
    ...defaultPartTypes().map((x, i) => ({ coll: MASTER_COLL.partTypes, id: x.id, body: { ...(x as unknown as Body), order: i } })),
    ...defaultComposites().map((x, i) => ({ coll: MASTER_COLL.composites, id: x.id, body: { ...(x as unknown as Body), order: i } })),
  ];
}
function countLegacy(l: LegacyData): Record<string, number> {
  const out: Record<string, number> = { projects: l.projects.length };
  for (const k of MASTER_KEYS) out[k] = Array.isArray(l.masters[k]?.items) ? (l.masters[k]!.items as unknown[]).length : 0;
  return out;
}
/** 旧形式のデータを、このアプリの「バックアップから復元」で読める形にする（端末に保存するファイル用） */
function legacyAsBackup(l: LegacyData): Record<string, unknown> {
  const out: Record<string, unknown> = { _kind: 'kkl-workshop-legacy-backup', _team: TEAM_ID, _takenAt: new Date().toISOString() };
  for (const k of MASTER_KEYS) if (Array.isArray(l.masters[k]?.items)) out[k] = l.masters[k]!.items;
  out.projects = l.projects.map((p) => ({ ...p.doc, id: p.id }));
  return out;
}
