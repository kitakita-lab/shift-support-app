// 共有データの同期（sharedSession.ts）の回帰テスト。
// Firestore とブラウザは、メモリ上の模擬（sessionTestkit.ts）に置き換えている。実物での確認は e2e/sync（エミュレータ）。
//
// ここで確かめるのは、主に「前回の残り（送る前に画面が閉じられた変更）」の扱い:
//   - 黙って消えない（あとから同じものを編集しても、ほかの画面が同じものを保存しても）
//   - 共有側のいまの状態を確かめてから送る（ほかの人の新しい変更を、古い内容で上書きしない）
//   - いまの画面が編集・送信しているものを、前回の残りと取り違えない
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Project, Venue } from '../types';
import { MASTER_COLL, MEMBER_COLL, META_COLL, META_DOC, PROJECT_COLL } from './paths';
import {
  browser, dispatch, fake, installBrowser, newWindow, outboxEntries, projectDoc, resetFake, serverDoc, setMeta, setNetwork, setOnline, setServer,
} from './sessionTestkit';
import type { SessionUser, SharedSession } from './sharedSession';
import type { ProjectCopy } from './sharedLogic';

vi.mock('./remote', async () => (await import('./sessionTestkit')).remote);
vi.mock('../firebase', async () => (await import('./sessionTestkit')).firebase);

type Mod = typeof import('./sharedSession');
interface Tab {
  mod: Mod;
  session: SharedSession;
  notices: string[];
  stashes: Project[];
  /** 「この端末だけのデータ」の会場に、控えとして残された会場 */
  venueStashes: Venue[];
  /** この画面だけにイベントを起こす（focus・pagehide） */
  fire: (type: string) => void;
  /** 強制終了（閉じる前の送信もされない） */
  kill: () => void;
  /** ふつうに閉じる（閉じる前に、待っている変更を送信へ回す） */
  close: () => void;
  /** 同じ画面のまま、ログインし直す（前のセッションは止まっている前提） */
  relogin: (user?: SessionUser) => SharedSession;
}
const USER: SessionUser = { uid: 'u1', email: 'a@example.com', displayName: 'A' };
const P = PROJECT_COLL;
const HOUR = 3600 * 1000;
const tabs: Tab[] = [];
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** 画面（タブ）を 1 つ開く＝同期のモジュール一式を読み込み直した、別の実体を作る */
async function openTab(user: SessionUser = USER): Promise<Tab> {
  vi.resetModules();
  const fire = newWindow();
  const before = new Set(browser.locks);
  const mod = await import('./sharedSession');
  const lock = browser.locks.find((l) => !before.has(l) && l.name.startsWith('kkl-tab-'));
  const notices: string[] = [];
  const stashes: Project[] = [];
  const venueStashes: Venue[] = [];
  const make = (u: SessionUser) => {
    const s = new mod.SharedSession(u, {
      stash: (p) => { stashes.push(p); return `${p.name}（控え）`; },
      stashVenue: (v) => { venueStashes.push(v); return `${v.name}（控え）`; },
      notify: (kind, text) => { notices.push(`${kind}: ${text}`); },
      download: () => { /* 使わない */ },
    });
    s.start();
    return s;
  };
  const tab: Tab = {
    mod, session: make(user), notices, stashes, venueStashes, fire,
    kill: () => { tab.session.stop(); browser.locks = browser.locks.filter((l) => l !== lock); },
    close: () => { fire('pagehide'); tab.kill(); },
    relogin: (u = user) => { tab.session = make(u); return tab.session; },
  };
  tabs.push(tab);
  return tab;
}
async function ready(t: Tab, max = 10000): Promise<void> {
  for (let i = 0; i < max / 20 && t.session.getView().phase !== 'ready'; i++) await tick(20);
  expect(t.session.getView().phase).toBe('ready');
}
const view = (t: Tab) => t.session.getView();
const project = (t: Tab, id: string) => view(t).data.projects.find((p) => p.id === id);
const memo = (text: string) => (p: Project): Project => ({ ...p, memo: text });
const rename = (name: string) => (p: Project): Project => ({ ...p, name });
const count = (coll: string) => [...fake.server.keys()].filter((k) => k.startsWith(`${coll}/`)).length;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-12T10:00:00+09:00'));
  resetFake();
  installBrowser();
  setServer(P, 'p1', projectDoc('p1'));
  fake.metaCache = { formatVersion: 1, status: 'done' };
});
afterEach(() => {
  for (const t of tabs.splice(0)) t.session.stop();
  vi.useRealTimers();
});

describe('ふだんの編集', () => {
  it('変更は入力が止まって 0.7 秒後に送られ、届いたら控えが消える', async () => {
    const t = await openTab();
    await ready(t);
    t.session.updateProject('p1', memo('メモ'));
    expect(view(t).unsent).toBe(1);
    expect(outboxEntries()).toHaveLength(1);        // 変更した時点で、すぐ控えに書く
    await tick(600);
    expect(serverDoc(P, 'p1')?.memo).toBe('');      // まだ送っていない
    await tick(400);
    expect(serverDoc(P, 'p1')?.memo).toBe('メモ');
    expect(outboxEntries()).toHaveLength(0);
    expect(view(t).unsent).toBe(0);
    expect(t.notices).toEqual([]);
  });

  it('圏外での変更は未送信として残り、つながると送られる', async () => {
    const t = await openTab();
    await ready(t);
    setOnline(false);
    t.session.updateProject('p1', memo('圏外のメモ'));
    await tick(2000);
    expect(view(t)).toMatchObject({ unsent: 1, online: false });
    expect(outboxEntries()).toHaveLength(1);
    setOnline(true);
    await tick(1000);
    expect(serverDoc(P, 'p1')?.memo).toBe('圏外のメモ');
    expect(view(t).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);
    expect(t.notices).toEqual([]);
  });

  it('いま編集・送信しているものを、前回の残りと取り違えない（通信が遅くても、通知も控えも出ない）', async () => {
    fake.writeDelay = 60;
    fake.readDelay = 1600;                          // サーバーからの読み取りに 1.6 秒かかる
    const t = await openTab();
    await ready(t, 20000);
    await tick(2500);
    t.session.updateProject('p1', memo('あ'));
    await tick(720);                                // 送信中
    t.fire('focus');                                // 画面に戻った（引き取りの確認が走る）
    await tick(150);
    t.session.updateProject('p1', memo('あい'));    // そのまま入力を続ける
    await tick(15000);
    expect(serverDoc(P, 'p1')?.memo).toBe('あい');
    expect(t.notices).toEqual([]);
    expect(t.stashes).toEqual([]);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('拒否された書き込みは、1 回だけ知らせて 1 件だけ控えを残す（送り直さない）', async () => {
    fake.writeDelay = 900;
    fake.rejectWrite = (w) => (w.path === `${P}/p1` ? 'permission-denied' : null);
    const t = await openTab();
    await ready(t);
    t.session.updateProject('p1', memo('拒否される変更'));
    await tick(720);
    t.fire('focus');                                // 送信中に、引き取りの確認が走る
    await tick(20000);
    expect(fake.log.filter((l) => l.startsWith('REJECT'))).toHaveLength(1);
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('書き込む権限がない');
    expect(t.stashes.map((p) => p.memo)).toEqual(['拒否される変更']);
    expect(outboxEntries()).toHaveLength(0);
    expect(project(t, 'p1')?.memo).toBe('');        // 画面も、共有側の内容に戻る
  });

  it('控えを端末に保存できないときは、1 回だけ知らせる（送信は続ける）', async () => {
    const t = await openTab();
    await ready(t);
    browser.storageFull = true;
    t.session.updateProject('p1', memo('メモ'));
    t.session.updateProject('p1', rename('名前'));
    await tick(1500);
    expect(t.notices.filter((n) => n.includes('保存領域がいっぱい'))).toHaveLength(1);
    expect(serverDoc(P, 'p1')).toMatchObject({ memo: 'メモ', name: '名前' });
  });
});

describe('前回の残り（送る前に画面が閉じられた変更）', () => {
  for (const how of ['強制終了', '閉じた（送信待ちに残らなかった）', '閉じた（送信待ちに残った）'] as const) {
    it(`圏外で開き直して同じ案件を編集しても、前回の変更が消えない: ${how}`, async () => {
      let t = await openTab();
      await ready(t);
      await tick(100);
      t.session.updateProject('p1', memo('閉じる直前に書いた一文'));
      if (how === '強制終了') t.kill();              // 0.7 秒たつ前に、画面が消えた
      else t.close();
      if (how === '閉じた（送信待ちに残らなかった）') fake.queue.length = 0;
      expect(outboxEntries()).toHaveLength(1);

      setOnline(false);
      t = await openTab();
      await ready(t);
      await tick(200);
      // 引き取った変更が画面に出て、未送信として数えられる
      expect(project(t, 'p1')?.memo).toBe('閉じる直前に書いた一文');
      expect(view(t).unsent).toBe(1);
      t.session.updateProject('p1', rename('案件（改名）'));
      await tick(900);
      const entries = outboxEntries();
      expect(entries).toHaveLength(1);              // 控えは 1 件にまとまり、両方の変更を含む
      expect(entries[0].fields).toEqual(expect.arrayContaining(['memo', 'name']));
      expect(entries[0].body).toMatchObject({ memo: '閉じる直前に書いた一文', name: '案件（改名）' });

      setOnline(true);
      await tick(5000);
      expect(serverDoc(P, 'p1')).toMatchObject({ memo: '閉じる直前に書いた一文', name: '案件（改名）' });
      expect(outboxEntries()).toHaveLength(0);
      expect(view(t).unsent).toBe(0);
      expect(t.notices).toEqual([]);
      expect(t.stashes).toEqual([]);
    });
  }

  it('誰も触っていなければ、開き直したときに送る', async () => {
    let t = await openTab();
    await ready(t);
    t.session.updateProject('p1', memo('送る前に閉じたメモ'));
    t.kill();
    t = await openTab();
    await ready(t);
    await tick(3000);
    expect(serverDoc(P, 'p1')?.memo).toBe('送る前に閉じたメモ');
    expect(serverDoc(P, 'p1')?.updatedBy).toMatchObject({ uid: 'u1' });
    expect(outboxEntries()).toHaveLength(0);
    expect(t.notices).toEqual([]);
  });

  it('その後ほかの人が変更していたら、上書きしない（知らせて、控えを残す）', async () => {
    let t = await openTab();
    await ready(t);
    t.session.updateProject('p1', memo('A の古いメモ'));
    t.kill();
    setServer(P, 'p1', { ...serverDoc(P, 'p1'), memo: 'B の新しいメモ', name: 'B が付けた名前', rev: 'rB' });
    t = await openTab();
    await ready(t);
    await tick(3000);
    expect(serverDoc(P, 'p1')).toMatchObject({ memo: 'B の新しいメモ', name: 'B が付けた名前', rev: 'rB' });
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('自動では反映していません');
    // 控えには、反映しなかった自分の変更が入っている（ほかの項目は、共有側のいまの内容）
    expect(t.stashes).toHaveLength(1);
    expect(t.stashes[0]).toMatchObject({ memo: 'A の古いメモ', name: 'B が付けた名前' });
    expect(project(t, 'p1')?.memo).toBe('B の新しいメモ');     // 画面も、共有側の内容に戻る
    expect(outboxEntries()).toHaveLength(0);
    expect(view(t).unsent).toBe(0);
  });

  it('その後に削除されていたら、復活させない（知らせて、控えを残す）', async () => {
    let t = await openTab();
    await ready(t);
    t.session.updateProject('p1', memo('削除される前のメモ'));
    t.kill();
    setServer(P, 'p1', null);
    t = await openTab();
    await ready(t);
    await tick(3000);
    expect(serverDoc(P, 'p1')).toBeUndefined();
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('削除されていた');
    expect(t.stashes.map((p) => p.memo)).toEqual(['削除される前のメモ']);
    expect(project(t, 'p1')).toBeUndefined();
    expect(outboxEntries()).toHaveLength(0);
  });

  it('前回作成して届かなかった案件は、作り直さず、控えに残して知らせる', async () => {
    let t = await openTab();
    await ready(t);
    setOnline(false);
    t.session.addProject(projectDoc('p-new', { name: '圏外で作った案件' }) as unknown as Project);
    await tick(100);
    t.kill();
    fake.queue.length = 0;                          // 送信待ちに残らなかった
    setOnline(true);
    t = await openTab();
    await ready(t);
    await tick(3000);
    expect(serverDoc(P, 'p-new')).toBeUndefined();
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('共有データに保存されていませんでした');
    expect(t.stashes.map((p) => p.name)).toEqual(['圏外で作った案件']);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('前回の削除が届いていなければ、知らせる（送り直さない）', async () => {
    let t = await openTab();
    await ready(t);
    setOnline(false);
    t.session.removeProject('p1');
    await tick(100);
    t.kill();
    fake.queue.length = 0;
    setOnline(true);
    t = await openTab();
    await ready(t);
    await tick(3000);
    expect(serverDoc(P, 'p1')).toBeDefined();
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('削除が、共有データに反映されていませんでした');
    expect(outboxEntries()).toHaveLength(0);
    expect(view(t).unsent).toBe(0);
  });

  it('引き取ったあとに削除したら、前回の変更は送らず、削除だけを送る', async () => {
    let t = await openTab();
    await ready(t);
    t.session.updateProject('p1', memo('送る前に閉じたメモ'));
    t.kill();
    setOnline(false);
    t = await openTab();
    await ready(t);
    await tick(200);
    t.session.removeProject('p1');
    setOnline(true);
    await tick(3000);
    expect(serverDoc(P, 'p1')).toBeUndefined();
    expect(t.notices).toEqual([]);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('同じ画面でログインし直したとき、前のログインで送れなかった変更を引き取る', async () => {
    const t = await openTab();
    await ready(t);
    setOnline(false);
    t.session.updateProject('p1', memo('前のログインのメモ'));
    await tick(100);
    t.session.stop();                               // ほかの画面でのログアウトなどで、この画面の同期が止まった（画面は開いたまま）
    fake.queue.length = 0;
    setOnline(true);
    t.relogin();
    await ready(t);
    await tick(3000);
    expect(serverDoc(P, 'p1')?.memo).toBe('前のログインのメモ');
    expect(outboxEntries()).toHaveLength(0);
    expect(t.notices).toEqual([]);
  });

  it('別のアカウントの控えは引き取らない', async () => {
    let t = await openTab();
    await ready(t);
    t.session.updateProject('p1', memo('A のメモ'));
    t.kill();
    t = await openTab({ uid: 'u2', email: 'b@example.com', displayName: 'B' });
    await ready(t);
    await tick(15000);
    expect(serverDoc(P, 'p1')?.memo).toBe('');
    expect(project(t, 'p1')?.memo).toBe('');
    expect(outboxEntries()).toHaveLength(1);        // A の控えは、A が次にログインするまで残る
  });
});

// Codex のレビュー（PR #86 の 1 回目）P1 と、同じ種類の抜け:
// 引き取った古い変更が、あとから重ねた編集や別の残りの「基準の印」で「誰も触っていない」と判定されてはいけない。
describe('前回の残りを「誰も触っていない」と判定する根拠', () => {
  const byB = () => setServer(P, 'p1', { ...serverDoc(P, 'p1'), memo: 'B の新しいメモ', rev: 'rB' });

  it('確認が済む前に別の項目を編集しても、ほかの人が変更していたら上書きしない（確認に時間がかかっている間の編集）', async () => {
    let t = await openTab();
    await ready(t);
    t.session.updateProject('p1', memo('A の古いメモ'));
    t.kill();                                       // 送る前に消えた（控えの基準は r0）
    byB();                                          // その間に B が保存した
    fake.readDelay = 3000;                          // サーバーからの読み取りが遅い（確認に時間がかかる）
    t = await openTab();
    await ready(t, 30000);
    await tick(300);                                // 引き取りは済み、共有側の確認はまだ終わっていない
    expect(project(t, 'p1')?.memo).toBe('A の古いメモ');
    t.session.updateProject('p1', rename('A が今回付けた名前'));   // この時点の共有側の印は rB
    await tick(20000);
    expect(serverDoc(P, 'p1')).toMatchObject({ memo: 'B の新しいメモ', name: '案件', rev: 'rB' });
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('自動では反映していません');
    expect(t.stashes).toHaveLength(1);
    expect(t.stashes[0]).toMatchObject({ memo: 'A の古いメモ', name: 'A が今回付けた名前' });   // 反映しなかった変更は、どちらも控えに残る
    expect(outboxEntries()).toHaveLength(0);
    expect(view(t).unsent).toBe(0);
  });

  it('確認が済む前に別の項目を編集しても、ほかの人が変更していたら上書きしない（つながらないまま開き直して編集）', async () => {
    let t = await openTab();
    await ready(t);
    t.session.updateProject('p1', memo('A の古いメモ'));
    t.kill();
    byB();
    setOnline(false);
    t = await openTab();                            // 端末内の控えには、B の保存後の内容（rB）が入っている
    await ready(t);
    await tick(200);
    t.session.updateProject('p1', rename('A が今回付けた名前'));
    await tick(1000);
    setOnline(true);
    await tick(5000);
    expect(serverDoc(P, 'p1')).toMatchObject({ memo: 'B の新しいメモ', name: '案件', rev: 'rB' });
    expect(t.notices).toHaveLength(1);
    expect(t.stashes).toHaveLength(1);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('引き取った残りに編集を重ねた画面が、送る前にまた閉じられても、次に開いた画面は古い変更を送らない', async () => {
    let t = await openTab();
    await ready(t);
    t.session.updateProject('p1', memo('A の古いメモ'));
    t.kill();
    byB();
    setOnline(false);
    t = await openTab();
    await ready(t);
    await tick(200);
    t.session.updateProject('p1', rename('A が今回付けた名前'));
    await tick(100);
    t.kill();                                       // 残りと今回の編集をまとめた控えを残して、また消えた
    expect(outboxEntries()).toHaveLength(1);
    setOnline(true);
    t = await openTab();
    await ready(t);
    await tick(5000);
    expect(serverDoc(P, 'p1')).toMatchObject({ memo: 'B の新しいメモ', name: '案件', rev: 'rB' });
    expect(t.notices).toHaveLength(1);
    expect(t.stashes).toHaveLength(1);
    expect(t.stashes[0]).toMatchObject({ memo: 'A の古いメモ', name: 'A が今回付けた名前' });
    expect(outboxEntries()).toHaveLength(0);
  });

  it('基準の違う 2 つの残りをまとめて引き取ったとき、新しいほうの基準で、古いほうの変更を送らない', async () => {
    const x1 = await openTab();
    const x2 = await openTab();
    await ready(x1);
    await ready(x2);
    x1.session.updateProject('p1', memo('画面 1 の古いメモ'));
    x1.kill();                                      // 残り 1: 基準は r0
    byB();
    await tick(50);                                 // 画面 2 に、B の保存（rB）が届く
    x2.session.updateProject('p1', rename('画面 2 の名前'));
    x2.kill();                                      // 残り 2: 基準は rB
    expect(outboxEntries()).toHaveLength(2);
    const t = await openTab();
    await ready(t);
    await tick(5000);
    expect(serverDoc(P, 'p1')).toMatchObject({ memo: 'B の新しいメモ', rev: 'rB' });   // 古いメモで上書きしていない
    expect(t.notices).toHaveLength(1);
    expect(t.stashes).toHaveLength(1);
    expect(t.stashes[0]).toMatchObject({ memo: '画面 1 の古いメモ', name: '画面 2 の名前' });
    expect(outboxEntries()).toHaveLength(0);
  });

  it('基準が同じ 2 つの残りは、誰も触っていなければ、まとめて送る', async () => {
    const x1 = await openTab();
    const x2 = await openTab();
    await ready(x1);
    await ready(x2);
    x1.session.updateProject('p1', memo('画面 1 のメモ'));
    x2.session.updateProject('p1', rename('画面 2 の名前'));
    x1.kill();
    x2.kill();
    const t = await openTab();
    await ready(t);
    await tick(5000);
    expect(serverDoc(P, 'p1')).toMatchObject({ memo: '画面 1 のメモ', name: '画面 2 の名前' });
    expect(t.notices).toEqual([]);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('一連の変更のうち、届いたと確認できた項目は、残りを送るときに送り直さない（その後のほかの人の変更を巻き戻さない）', async () => {
    let t = await openTab();
    await ready(t);
    t.session.updateProject('p1', memo('A のメモ'));
    await tick(720);                                // メモを送信中
    t.session.updateProject('p1', rename('A の名前'));   // 一連の変更が続く
    await tick(200);                                // メモは届いた（確認済み）。名前は送信待ち
    expect(serverDoc(P, 'p1')?.memo).toBe('A のメモ');
    setServer(P, 'p1', { ...serverDoc(P, 'p1'), memo: 'B が書き直したメモ', rev: 'rB' });   // B がメモを書き直した
    await tick(520);                                // A の名前を送信中（一連の変更は、まだ続いている）
    t.session.updateProject('p1', (p) => ({ ...p, status: '確定' }));
    await tick(100);                                // A の名前が届く（共有側の印は A のものになる）
    expect(serverDoc(P, 'p1')).toMatchObject({ memo: 'B が書き直したメモ', name: 'A の名前' });
    t.kill();                                       // 最後の変更（状態）だけが、送る前に残った
    const left = outboxEntries();
    expect(left).toHaveLength(1);
    expect(left[0].fields).not.toContain('memo');   // 届いたと確認できた項目は、控えの「変えた項目」に残さない
    expect(left[0].fields).not.toContain('name');
    t = await openTab();
    await ready(t);
    await tick(5000);
    expect(serverDoc(P, 'p1')).toMatchObject({ memo: 'B が書き直したメモ', name: 'A の名前', status: '確定' });
    expect(t.notices).toEqual([]);
    expect(outboxEntries()).toHaveLength(0);
  });
});

// Codex のレビュー（PR #86 の 2 回目）P2: 「誰も触っていない」と確かめることと、書くことを、切り離さない。
// 確かめたあと、書き込みが届くまでの間に、ほかの人が保存した・接続が切れた場合に、古い値で上書きしてはいけない。
describe('前回の残りを「確かめてから送る」の、確かめたあと', () => {
  const leftover = async () => {
    const t = await openTab();
    await ready(t);
    t.session.updateProject('p1', memo('A の古いメモ'));
    t.kill();
  };
  /** 引き取った残りについて、共有側を読んだ直後に 1 回だけ fn を起こす */
  const justAfterCheck = (fn: () => void) => {
    let done = false;
    fake.afterRead = (path) => {
      if (path !== `${P}/p1` || done) return;
      done = true;
      fn();
    };
  };

  it('確かめたあと、書き込みが届く前に、ほかの人が同じ項目を保存したら、上書きしない', async () => {
    await leftover();
    justAfterCheck(() => setServer(P, 'p1', { ...serverDoc(P, 'p1'), memo: 'B の新しいメモ', rev: 'rB' }));
    const t = await openTab();
    await ready(t);
    await tick(5000);
    expect(serverDoc(P, 'p1')).toMatchObject({ memo: 'B の新しいメモ', rev: 'rB' });
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('自動では反映していません');
    expect(t.stashes.map((p) => p.memo)).toEqual(['A の古いメモ']);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('確かめたあと、書く前に接続が切れたら、端末内の送信待ちに残さない（つながったあとで、古い値が送られない）', async () => {
    await leftover();
    justAfterCheck(() => setNetwork(false));        // 読めた直後に切れた（アプリからは、まだつながっているように見える）
    const t = await openTab();
    await ready(t);
    await tick(3000);
    expect(fake.queue).toHaveLength(0);             // 引き取った変更は、送信待ちに入っていない
    expect(serverDoc(P, 'p1')?.memo).toBe('');
    setServer(P, 'p1', { ...serverDoc(P, 'p1'), memo: 'B の新しいメモ', rev: 'rB' });   // 切れている間に B が保存した
    setNetwork(true);
    await tick(40000);
    expect(serverDoc(P, 'p1')).toMatchObject({ memo: 'B の新しいメモ', rev: 'rB' });
    expect(t.notices).toHaveLength(1);
    expect(t.stashes.map((p) => p.memo)).toEqual(['A の古いメモ']);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('確かめたあと、書く前に接続が切れても、誰も触っていなければ、つながったあとで送る', async () => {
    await leftover();
    justAfterCheck(() => setNetwork(false));
    const t = await openTab();
    await ready(t);
    await tick(3000);
    expect(view(t).unsent).toBe(1);                 // 未送信のまま残っている
    expect(outboxEntries()).toHaveLength(1);
    setNetwork(true);
    await tick(40000);
    expect(serverDoc(P, 'p1')?.memo).toBe('A の古いメモ');
    expect(t.notices).toEqual([]);
    expect(outboxEntries()).toHaveLength(0);
    expect(view(t).unsent).toBe(0);
  });

  /** p1 のメモが、画面にどう出てきたか（変わるたびに 1 つ足す） */
  const watchMemo = (t: Tab): string[] => {
    const seen: string[] = [];
    t.session.subscribe(() => { const m = project(t, 'p1')?.memo; if (m !== undefined && seen[seen.length - 1] !== m) seen.push(m); });
    return seen;
  };

  // ここから下は、「確かめる」と「書く」を 1 つにまとめた（送信待ちの列を通さずに書く）ことで、新しく気をつける点。
  // そうして書いた内容は、購読には少し遅れて届く。それまでの間に、画面や、続けて送る編集が、古い内容を基にしてはいけない
  it('送った内容が購読に届くのが遅れても、画面は古い値に戻らない（その上に重ねた編集を送るときも）', async () => {
    await leftover();
    fake.watchDelay = 4000;                         // 書いた内容が、購読に届くまで 4 秒かかる
    const t = await openTab();
    await ready(t);
    const seen = watchMemo(t);
    t.session.updateProject('p1', rename('A が今回付けた名前'));
    await tick(10000);
    expect(seen).toEqual(['A の古いメモ']);
    expect(serverDoc(P, 'p1')).toMatchObject({ memo: 'A の古いメモ', name: 'A が今回付けた名前' });
    expect(t.notices).toEqual([]);
    expect(outboxEntries()).toHaveLength(0);
    expect(view(t).unsent).toBe(0);
  });

  it('既に届いていた場合も、購読が追いつくまでは、画面は引き取った内容を出し続ける', async () => {
    await leftover();
    fake.watchDelay = 4000;
    setServer(P, 'p1', { ...serverDoc(P, 'p1'), memo: 'A の古いメモ', rev: 'rX' });   // 同じ内容が、既に共有側にある（購読には、まだ届いていない）
    const t = await openTab();
    await ready(t);
    const seen = watchMemo(t);
    await tick(10000);
    expect(seen.filter((m) => m !== 'A の古いメモ')).toEqual([]);
    expect(serverDoc(P, 'p1')).toMatchObject({ memo: 'A の古いメモ', rev: 'rX' });   // 何も書いていない
    expect(t.notices).toEqual([]);
    expect(outboxEntries()).toHaveLength(0);
    expect(view(t).unsent).toBe(0);
  });

  it('書けた直後に接続が切れても、画面は古い値に戻らない。重ねた編集は、つながったあとで送る', async () => {
    await leftover();
    fake.afterCommit = () => { fake.afterCommit = null; setNetwork(false); };   // 書けた直後に切れた（アプリからは、まだつながっているように見える）
    const t = await openTab();
    await ready(t);
    const seen = watchMemo(t);
    t.session.updateProject('p1', rename('A が今回付けた名前'));
    await tick(30000);
    expect(serverDoc(P, 'p1')).toMatchObject({ memo: 'A の古いメモ', name: '案件' });   // 引き取った分は書けている。重ねた編集は、まだ
    expect(fake.queue).toHaveLength(0);             // 古い内容を基にした書き込みを、送信待ちに入れていない
    expect(seen).toEqual(['A の古いメモ']);
    expect(view(t).unsent).toBe(1);
    setNetwork(true);
    await tick(40000);
    expect(serverDoc(P, 'p1')).toMatchObject({ memo: 'A の古いメモ', name: 'A が今回付けた名前' });
    expect(seen).toEqual(['A の古いメモ']);
    expect(t.notices).toEqual([]);
    expect(outboxEntries()).toHaveLength(0);
    expect(view(t).unsent).toBe(0);
  });

  it('書けた直後に接続が切れ、そのまま画面が閉じられても、次に開いた画面は、重ねてあった編集を送る', async () => {
    await leftover();
    fake.afterCommit = () => { fake.afterCommit = null; setNetwork(false); };
    const b = await openTab();
    await ready(b);
    b.session.updateProject('p1', rename('B の画面で付けた名前'));
    await tick(15000);
    expect(serverDoc(P, 'p1')).toMatchObject({ memo: 'A の古いメモ', name: '案件' });
    b.kill();                                       // 片付く前に、画面が閉じられた
    setNetwork(true);
    const c = await openTab();
    await ready(c);
    await tick(40000);
    expect(serverDoc(P, 'p1')).toMatchObject({ memo: 'A の古いメモ', name: 'B の画面で付けた名前' });
    expect(c.notices).toEqual([]);
    expect(c.stashes).toEqual([]);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('前回の画面が先に送った書き込みが、まだ送信待ちに残っている間は、待つ（その古い書き込みが、あとから届いて上書きしない）', async () => {
    fake.writeDelay = 15000;                        // 送信待ちが、なかなかサーバーに届かない
    const a = await openTab();
    await ready(a);
    a.session.updateProject('p1', memo('途中のメモ'));
    await tick(1000);                               // 「途中のメモ」は、送信待ちに入った（まだ届いていない）
    a.session.updateProject('p1', memo('最後のメモ'));
    a.kill();                                       // 「最後のメモ」は、送る前に画面が閉じられた
    const t = await openTab();
    await ready(t);
    await tick(10000);
    expect(fake.log.filter((l) => l.includes('recover'))).toEqual([]);   // まだ書いていない（先に送った書き込みが、届いていない）
    expect(project(t, 'p1')?.memo).toBe('最後のメモ');                    // 画面には出ている
    await tick(40000);
    expect(fake.log.filter((l) => l.startsWith('ACK'))).toEqual([`ACK update ${P}/p1`, `ACK recover ${P}/p1`]);
    expect(serverDoc(P, 'p1')?.memo).toBe('最後のメモ');
    expect(t.notices).toEqual([]);
    expect(outboxEntries()).toHaveLength(0);
  });

  // トランザクションの失敗には、「あとでやり直せば通るもの（通信・競合）」と「やり直しても通らないもの（権限・内容）」がある。
  // 後者を前者と同じに扱うと、黙って繰り返し続け、後ろに並んだほかの残りも片付かない
  it('書き込みが受け付けられなかったら（権限が無い）、知らせて控えを残す。黙って繰り返さず、ほかの残りは続けて片付ける', async () => {
    setServer(P, 'p2', projectDoc('p2', { name: '別の案件' }));
    setServer(P, 'p3', projectDoc('p3', { name: 'もう 1 つの案件' }));
    const a = await openTab();
    await ready(a);
    a.session.updateProject('p2', memo('p2 のメモ'));
    a.session.updateProject('p1', memo('A の古いメモ'));
    a.session.updateProject('p3', memo('p3 のメモ'));
    a.kill();
    fake.rejectWrite = (w) => (w.path === `${P}/p1` ? 'permission-denied' : null);
    const t = await openTab();
    await ready(t);
    t.session.updateProject('p1', rename('A が今回付けた名前'));   // その上に重ねた編集も、同じ控えに入る
    await tick(40000);
    expect(fake.log.filter((l) => l.includes('REJECT'))).toEqual([`REJECT(permission-denied) recover ${P}/p1`]);   // 1 回だけ
    expect([serverDoc(P, 'p2')?.memo, serverDoc(P, 'p3')?.memo]).toEqual(['p2 のメモ', 'p3 のメモ']);              // ほかの残りは届いている
    expect(serverDoc(P, 'p1')).toMatchObject({ memo: '', name: '案件' });
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('書き込む権限がない');
    expect(t.notices[0]).toContain('今回この画面で行った変更も含みます');
    expect(t.stashes.map((p) => [p.memo, p.name])).toEqual([['A の古いメモ', 'A が今回付けた名前']]);
    expect(project(t, 'p1')).toMatchObject({ memo: '', name: '案件' });   // 画面は、共有の内容に戻る
    expect(outboxEntries()).toHaveLength(0);
    expect(view(t).unsent).toBe(0);
  });

  it('書き込みが受け付けられなかったら（内容が大きすぎる、など）、理由を知らせて控えを残す', async () => {
    await leftover();
    fake.rejectWrite = (w) => (w.path === `${P}/p1` ? 'invalid-argument' : null);
    const t = await openTab();
    await ready(t);
    await tick(40000);
    expect(fake.log.filter((l) => l.includes('REJECT'))).toHaveLength(1);
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('保存できませんでした（理由: invalid-argument）');
    expect(t.stashes.map((p) => p.memo)).toEqual(['A の古いメモ']);
    expect(serverDoc(P, 'p1')?.memo).toBe('');
    expect(outboxEntries()).toHaveLength(0);
    expect(view(t).unsent).toBe(0);
  });

  it('送ったあと、画面の内容が一瞬古い値に戻らない。その上に重ねた編集は、続けて送られる', async () => {
    await leftover();
    const t = await openTab();
    await ready(t);
    t.session.updateProject('p1', rename('A が今回付けた名前'));
    const seen: string[] = [];
    t.session.subscribe(() => { const m = project(t, 'p1')?.memo; if (m !== undefined) seen.push(m); });
    await tick(5000);
    expect(serverDoc(P, 'p1')).toMatchObject({ memo: 'A の古いメモ', name: 'A が今回付けた名前' });
    expect(seen.every((m) => m === 'A の古いメモ')).toBe(true);
    expect(t.notices).toEqual([]);
    expect(outboxEntries()).toHaveLength(0);
    expect(view(t).unsent).toBe(0);
  });
});

describe('図（レイアウト・会場の雛形）に、ほかの端末の変更が届いたとき', () => {
  // 図は、全体で 1 つの項目として保存している。ほかの端末の変更に気づかないまま、図を送ると、その変更が丸ごと消える
  const V = MASTER_COLL.venues;
  const figure = (notes: string) => (p: Project): Project => ({ ...p, layout: { ...p.layout, notes } });
  const notesOf = (coll: string, id: string, field = 'layout') => (serverDoc(coll, id)?.[field] as { notes?: string } | undefined)?.notes;
  const arrived = (t: Tab, key = 'projects/p1') => view(t).foreign[key] ?? 0;
  let n = 0;
  /** ほかの端末が、保存した */
  const other = (coll: string, id: string, extra: Record<string, unknown>) => setServer(coll, id, { ...serverDoc(coll, id)!, ...extra, rev: `x${++n}` });
  const otherFigure = (notes: string) => other(P, 'p1', { layout: { ...(serverDoc(P, 'p1')!.layout as object), notes } });

  it('ほかの端末が図を変えると、その図の「届いた回数」が増える。図ではない項目の変更では、増えない', async () => {
    const t = await openTab();
    await ready(t);
    expect(arrived(t)).toBe(0);
    other(P, 'p1', { memo: 'ほかの端末のメモ' });
    await tick(50);
    expect(project(t, 'p1')?.memo).toBe('ほかの端末のメモ');
    expect(arrived(t)).toBe(0);
    otherFigure('ほかの端末の図');
    await tick(50);
    expect(project(t, 'p1')?.layout.notes).toBe('ほかの端末の図');
    expect(arrived(t)).toBe(1);
    otherFigure('ほかの端末の図 2');
    await tick(50);
    expect(arrived(t)).toBe(2);
    expect(t.notices).toEqual([]);                    // 重なっていない（この画面は、何も編集していない）ので、知らせは無い
  });

  it('自分の変更が届いただけでは、増えない（続けて編集して、保存が何回かに分かれても。通信が遅くても）', async () => {
    const t = await openTab();
    await ready(t);
    fake.writeDelay = 400;
    t.session.updateProject('p1', figure('a'));
    await tick(750);                                  // a を送信中
    t.session.updateProject('p1', figure('b'));
    await tick(300);
    t.session.updateProject('p1', figure('c'));       // b は、まだ送っていない
    await tick(3000);
    expect(notesOf(P, 'p1')).toBe('c');
    expect(project(t, 'p1')?.layout.notes).toBe('c');
    expect(arrived(t)).toBe(0);
    expect(t.notices).toEqual([]);
    expect(t.stashes).toHaveLength(0);
    expect(view(t).unsent).toBe(0);
  });

  it('書き込みの結果が、購読より先に返っても、自分の変更を、ほかの端末の変更と取り違えない', async () => {
    const t = await openTab();
    await ready(t);
    fake.echoDelay = 200;                             // 購読に届くのが、0.2 秒遅れる（書き込みの結果は、0.04 秒で返る）
    t.session.updateProject('p1', figure('a'));
    await tick(800);                                  // a の結果は、返った。a が購読に届くのは、まだ
    t.session.updateProject('p1', figure('b'));       // まだ送っていない変更がある状態で、a が届く
    await tick(300);
    expect(arrived(t)).toBe(0);
    expect(project(t, 'p1')?.layout.notes).toBe('b');
    await tick(3000);
    expect(notesOf(P, 'p1')).toBe('b');
    expect(arrived(t)).toBe(0);
    expect(t.notices).toEqual([]);
    expect(t.stashes).toHaveLength(0);
    // そのあとに届いた、ほかの端末の変更は、ほかの端末の変更として数える（自分が送った図と同じ内容に戻された場合も）
    otherFigure('ほかの端末の図');
    await tick(300);
    otherFigure('b');
    await tick(300);
    expect(arrived(t)).toBe(2);
  });

  it('図の変更は、1 つずつ、確かめてから書く（送信中に重ねた変更は、結果を待ってから、まとめて送る）。自分の図どうしを、重なりと取り違えない', async () => {
    const t = await openTab();
    await ready(t);
    fake.readDelay = 1000;                            // 確かめるのに、時間がかかる
    fake.echoDelay = 500;                             // 購読に届くのも、遅い
    t.session.updateProject('p1', figure('a'));
    await tick(800);                                  // a を、確かめている最中（0.7 秒に送った）
    t.session.updateProject('p1', figure('b'));
    await tick(800);                                  // b は、a の結果を待っている（まだ送っていない）
    t.session.updateProject('p1', figure('c'));
    await tick(200);                                  // a は、書けた（1.7 秒）。読み直している最中
    expect(fake.log.filter((l) => l.startsWith('FIGURE'))).toEqual([`FIGURE(written) ${P}/p1`]);
    expect(notesOf(P, 'p1')).toBe('a');
    expect(arrived(t)).toBe(0);
    expect(project(t, 'p1')?.layout.notes).toBe('c');
    expect(t.notices).toEqual([]);
    expect(t.stashes).toHaveLength(0);
    await tick(15000);
    expect(notesOf(P, 'p1')).toBe('c');
    // b は、単独では送っていない（a の結果を待つ間に、c に置き換わった）
    expect(fake.log.filter((l) => l.startsWith('FIGURE'))).toEqual([`FIGURE(written) ${P}/p1`, `FIGURE(written) ${P}/p1`]);
    expect(fake.log.filter((l) => l.includes(' update '))).toEqual([]);   // 図は、端末内の送信待ち（無条件の「更新」）を通っていない
    expect(arrived(t)).toBe(0);
    expect(t.notices).toEqual([]);
    expect(t.stashes).toHaveLength(0);
    expect(view(t).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);
  });

  for (const echoDelay of [0, 300]) {
    it(`送った図が、書き込みそのものを拒否されても、ほかの端末の変更とは数えない。その上に重ねた、まだ送っていない変更は、これまでどおり送る（購読の遅れ ${echoDelay} ミリ秒）`, async () => {
      const t = await openTab();
      await ready(t);
      let n = 0;
      fake.rejectWrite = (w) => (w.kind === 'update' && n++ === 0 ? 'invalid-argument' : null);   // 最初の更新だけ、拒否される
      fake.readDelay = 400;
      fake.echoDelay = echoDelay;
      t.session.updateProject('p1', figure('拒否される図'));
      await tick(800);                                // 送信中（確かめている最中）
      t.session.updateProject('p1', figure('次の図'));   // まだ送っていない
      await tick(900);                                // 拒否された（共有側の図は、送る前のまま）
      expect(arrived(t)).toBe(0);
      expect(project(t, 'p1')?.layout.notes).toBe('次の図');    // まだ送っていない変更は、捨てていない
      expect(t.stashes).toHaveLength(0);
      await tick(5000);
      expect(notesOf(P, 'p1')).toBe('次の図');
      expect(arrived(t)).toBe(0);
      // 知らせるのは、拒否されたこと（これまでと同じ 1 件。「ほかの端末で変更されました」とは、言わない）
      expect(t.notices).toHaveLength(1);
      expect(t.notices[0]).toContain('保存できませんでした');
      expect(t.notices[0]).not.toContain('ほかの端末');
      expect(t.stashes).toHaveLength(1);
      expect(t.stashes[0].layout.notes).toBe('拒否される図');
      expect(view(t).unsent).toBe(0);
    });
  }

  it('まだ送っていない図の変更に、ほかの端末の図の変更が重なったら、送らない（知らせて、控えを残す）。画面は、届いた内容になる', async () => {
    const t = await openTab();
    await ready(t);
    t.session.updateProject('p1', figure('この端末の図'));
    await tick(300);                                  // まだ送っていない
    otherFigure('ほかの端末の図');
    await tick(50);
    expect(project(t, 'p1')?.layout.notes).toBe('ほかの端末の図');
    expect(arrived(t)).toBe(1);
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('案件「案件」のレイアウトが、ほかの端末で変更されました');
    expect(t.notices[0]).toContain('「案件（控え）」として残しました');
    expect(t.stashes).toHaveLength(1);
    expect(t.stashes[0].layout.notes).toBe('この端末の図');     // 控えは、この端末で編集していた内容
    expect(view(t).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);          // 控え（送信前の変更）からも外れている
    await tick(3000);
    expect(notesOf(P, 'p1')).toBe('ほかの端末の図');            // 上書きしていない
    // このあと画面を閉じて、開き直しても、「前回の残り」として送られない
    t.close();
    const t2 = await openTab();
    await ready(t2);
    await tick(30000);
    expect(notesOf(P, 'p1')).toBe('ほかの端末の図');
    expect(t2.notices).toEqual([]);
  });

  it('図のほかに、別の操作で変えた、まだ送っていない項目があれば、それは、これまでどおり送る', async () => {
    const t = await openTab();
    await ready(t);
    t.session.updateProject('p1', figure('この端末の図'));
    t.session.updateProject('p1', memo('この端末のメモ'));
    await tick(300);
    otherFigure('ほかの端末の図');
    await tick(3000);
    expect(serverDoc(P, 'p1')?.memo).toBe('この端末のメモ');
    expect(notesOf(P, 'p1')).toBe('ほかの端末の図');
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).not.toContain('同じ操作で変えた項目');
    expect(view(t).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('図と同じ操作で変えた項目は、図と一緒に、送らない（片方だけを保存しない。控えには、両方が入る）', async () => {
    const t = await openTab();
    await ready(t);
    t.session.updateProject('p1', (p) => ({ ...figure('この端末の図')(p), memo: '図と同じ操作で変えたメモ' }));
    t.session.updateProject('p1', rename('別の操作で変えた名前'));
    await tick(300);
    otherFigure('ほかの端末の図');
    await tick(3000);
    expect(notesOf(P, 'p1')).toBe('ほかの端末の図');
    expect(serverDoc(P, 'p1')?.memo).toBe('');                   // 図と同じ操作で変えた項目は、送っていない
    expect(serverDoc(P, 'p1')?.name).toBe('別の操作で変えた名前');   // 別の操作で変えた項目は、送る
    expect(project(t, 'p1')?.memo).toBe('');
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('レイアウトと同じ操作で変えた項目も、一緒に、反映していません');
    expect(t.stashes).toHaveLength(1);
    expect(t.stashes[0].layout.notes).toBe('この端末の図');
    expect(t.stashes[0].memo).toBe('図と同じ操作で変えたメモ');
    expect(view(t).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('ほかの端末が変えたのが、図ではない項目なら、まだ送っていない図の変更は、これまでどおり送る（別々の項目は、互いを上書きしない）', async () => {
    const t = await openTab();
    await ready(t);
    t.session.updateProject('p1', figure('この端末の図'));
    await tick(300);
    other(P, 'p1', { memo: 'ほかの端末のメモ' });
    await tick(3000);
    expect(notesOf(P, 'p1')).toBe('この端末の図');
    expect(serverDoc(P, 'p1')?.memo).toBe('ほかの端末のメモ');
    expect(arrived(t)).toBe(0);
    expect(t.notices).toEqual([]);
    expect(t.stashes).toHaveLength(0);
  });

  it('送ったあと（送信中）に届く、自分の変更は、重なりとして扱わない。その次の、まだ送っていない変更も、そのまま送る', async () => {
    const t = await openTab();
    await ready(t);
    fake.writeDelay = 600;
    t.session.updateProject('p1', figure('a'));
    await tick(720);                                  // a を送信中（手元には、a が届いている）
    t.session.updateProject('p1', figure('b'));       // まだ送っていない
    await tick(900);                                  // a がサーバーに届く
    expect(t.notices).toEqual([]);
    await tick(3000);
    expect(notesOf(P, 'p1')).toBe('b');
    expect(arrived(t)).toBe(0);
    expect(t.stashes).toHaveLength(0);
  });

  it('送った図が拒否されたあとで、ほかの端末が、同じ内容の図を保存したら、ほかの端末の変更として数える（拒否された図を、送ったままの扱いにしない）', async () => {
    const t = await openTab();
    await ready(t);
    fake.rejectWrite = (w) => (w.kind === 'update' ? 'permission-denied' : null);
    t.session.updateProject('p1', figure('拒否される図'));
    await tick(2000);
    expect(notesOf(P, 'p1')).toBe('');
    expect(project(t, 'p1')?.layout.notes).toBe('');
    expect(arrived(t)).toBe(0);                       // 自分の書き込みが、戻っただけ
    fake.rejectWrite = null;
    otherFigure('拒否される図');
    await tick(50);
    expect(project(t, 'p1')?.layout.notes).toBe('拒否される図');
    expect(arrived(t)).toBe(1);
  });

  it('会場の雛形も同じ（控えは、「この端末だけのデータ」の会場に残す）', async () => {
    const tpl = (notes: string) => ({ width: 1000, height: 800, env: [], items: [], groups: [], version: 1, issued: [], caption: '', notes });
    setServer(V, 'v1', { id: 'v1', name: '会場 A', template: tpl(''), order: 0, rev: 'r0' });
    const t = await openTab();
    await ready(t);
    const edit = (notes: string) => {
      const shown = view(t).data.venues;
      t.session.setMaster('venues', shown, shown.map((v) => (v.id === 'v1' ? { ...v, template: { ...v.template, notes } } : v)));
    };
    edit('この端末の雛形');
    await tick(1500);
    expect(notesOf(V, 'v1', 'template')).toBe('この端末の雛形');
    expect(arrived(t, 'venues/v1')).toBe(0);          // 自分の変更は、数えない
    edit('この端末の雛形 2');
    await tick(300);                                  // まだ送っていない
    other(V, 'v1', { template: tpl('ほかの端末の雛形') });
    await tick(3000);
    expect(notesOf(V, 'v1', 'template')).toBe('ほかの端末の雛形');
    expect(view(t).data.venues[0].template.notes).toBe('ほかの端末の雛形');
    expect(arrived(t, 'venues/v1')).toBe(1);
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('会場「会場 A」の雛形が、ほかの端末で変更されました');
    expect(t.notices[0]).toContain('「この端末だけのデータ」の会場に「会場 A（控え）」として残しました');
    expect(t.stashes).toHaveLength(0);
    expect(t.venueStashes).toHaveLength(1);
    expect(t.venueStashes[0].template.notes).toBe('この端末の雛形 2');   // 控えは、この端末で編集していた内容
    expect(outboxEntries()).toHaveLength(0);
  });

  for (const [how, watchDelay] of [['片付ける前に届く', 0], ['片付けたあとで届く', 300]] as const) {
    it(`前回の残り（送る前に閉じられた、図の変更）は、引き取ったときに 1 回だけ数える。誰も触っていなくて送った図が届いても、数えない: ${how}`, async () => {
      const t = await openTab();
      await ready(t);
      setNetwork(false);
      setOnline(false);
      t.session.updateProject('p1', figure('前回の図'));
      await tick(100);
      t.kill();
      setNetwork(true);
      setOnline(true);
      fake.watchDelay = watchDelay;                   // 送った図が、購読に届くまでの時間
      const t2 = await openTab();
      await ready(t2);
      await tick(30000);
      expect(notesOf(P, 'p1')).toBe('前回の図');
      expect(project(t2, 'p1')?.layout.notes).toBe('前回の図');
      expect(arrived(t2)).toBe(1);                    // 引き取って、画面の図が入れ替わったときの 1 回だけ
      expect(t2.notices).toEqual([]);
    });
  }

  it('開いている画面が、前回の残り（図の変更）を引き取って、画面の図が入れ替わったら、数える（その画面の「元に戻す」・動かしかけの移動を、やめられるように）', async () => {
    const t = await openTab();
    const t2 = await openTab();
    await ready(t);
    await ready(t2);
    setNetwork(false);
    setOnline(false);
    t.session.updateProject('p1', figure('閉じた画面の図'));
    await tick(100);
    t.kill();                                         // 送る前に、閉じられた。t2 は、開いたまま
    expect(arrived(t2)).toBe(0);
    await tick(15000);                                // t2 が、残りを引き取る（圏外のまま）
    expect(project(t2, 'p1')?.layout.notes).toBe('閉じた画面の図');
    expect(arrived(t2)).toBe(1);
  });

  it('前回の残りを片付けるときに読み直した内容に、ほかの端末の図の変更が入っていたら、数える（購読には、同じ内容が、あとから届くだけなので）', async () => {
    const t = await openTab();
    await ready(t);
    setNetwork(false);
    setOnline(false);
    t.session.updateProject('p1', memo('前回のメモ'));
    await tick(100);
    t.kill();
    setNetwork(true);
    setOnline(true);
    const t2 = await openTab();
    await ready(t2);
    fake.watchDelay = 20000;                          // ほかの端末の変更が、購読に届くのは、ずっとあと
    let done = false;
    fake.afterCommit = () => { if (!done) { done = true; otherFigure('ほかの端末の図'); } };   // 前回の残り（メモ）を書いた直後に、ほかの端末が、図を変えた
    await tick(15000);
    expect(done).toBe(true);
    expect(serverDoc(P, 'p1')?.memo).toBe('前回のメモ');
    expect(project(t2, 'p1')?.layout.notes).toBe('ほかの端末の図');   // 読み直した内容が、画面に出ている
    expect(arrived(t2)).toBe(1);
    await tick(30000);                                // 購読にも届く（同じ内容なので、もう一度は数えない）
    expect(arrived(t2)).toBe(1);
  });

  it('前回の残り（送る前に閉じられた、図の変更）は、これまでどおり、確かめてから送る（ほかの端末が変えていたら、送らない）', async () => {
    const t = await openTab();
    await ready(t);
    setNetwork(false);
    setOnline(false);
    t.session.updateProject('p1', figure('前回の図'));
    await tick(100);
    t.kill();                                         // 送る前に、画面が閉じられた
    setNetwork(true);
    setOnline(true);
    otherFigure('ほかの端末の図');                      // その間に、ほかの端末が、図を変えた
    const t2 = await openTab();
    await ready(t2);
    await tick(30000);
    expect(notesOf(P, 'p1')).toBe('ほかの端末の図');
    expect(t2.notices).toHaveLength(1);
    expect(t2.notices[0]).toContain('前回送信前だった変更');
    expect(t2.stashes).toHaveLength(1);
    expect(t2.stashes[0].layout.notes).toBe('前回の図');
    // 画面の図は、引き取ったとき（前回の図）と、反映せずに外したとき（ほかの端末の図）の 2 回、入れ替わった
    expect(project(t2, 'p1')?.layout.notes).toBe('ほかの端末の図');
    expect(arrived(t2)).toBe(2);
  });
});

describe('図を含む変更は、確かめてから書く（保存の時点で、共有側の図を照合する）', () => {
  // E（上の describe）は、ほかの端末の変更が「届いたあと」を扱う。ここは、届く前に保存しようとした場合:
  // 2 台が、ほぼ同時に保存した・通信が遅い・圏外から戻った。共有側の図が、編集を始めたときの図のままのときだけ、書く
  const V = MASTER_COLL.venues;
  const figure = (notes: string) => (p: Project): Project => ({ ...p, layout: { ...p.layout, notes } });
  const notesOf = (coll: string, id: string, field = 'layout') => (serverDoc(coll, id)?.[field] as { notes?: string } | undefined)?.notes;
  const arrived = (t: Tab, key = 'projects/p1') => view(t).foreign[key] ?? 0;
  const figureLog = () => fake.log.filter((l) => l.startsWith('FIGURE')).map((l) => l.slice('FIGURE('.length, l.indexOf(')')));
  /** 図を、確かめようとした回数（つながらずに失敗したものを含む） */
  const tries = () => fake.log.filter((l) => l.startsWith('TRY figure')).length;
  let n = 0;
  /** ほかの端末が、保存した */
  const other = (coll: string, id: string, extra: Record<string, unknown>) => setServer(coll, id, { ...serverDoc(coll, id)!, ...extra, rev: `y${++n}` });
  const otherFigure = (notes: string) => other(P, 'p1', { layout: { ...(serverDoc(P, 'p1')!.layout as object), notes } });
  const lost = (text: string) => text.includes('ほかの端末で変更されました') && text.includes('共有データに反映していません');

  it('ほかの端末の図の変更が、まだ届いていなくても、保存の時点で分かり、上書きしない（知らせて、控えを残す。画面は、共有側の図になる）', async () => {
    const t = await openTab();
    await ready(t);
    fake.watchDelay = 20000;                          // ほかの端末の変更が、購読に届くのは、ずっとあと
    otherFigure('ほかの端末の図');
    await tick(100);
    expect(project(t, 'p1')?.layout.notes).toBe('');  // この画面は、まだ知らない
    t.session.updateProject('p1', figure('この端末の図'));
    await tick(3000);
    expect(notesOf(P, 'p1')).toBe('ほかの端末の図');            // 上書きしていない
    expect(figureLog()).toEqual(['conflict']);
    expect(project(t, 'p1')?.layout.notes).toBe('ほかの端末の図');
    expect(arrived(t)).toBe(1);
    expect(t.notices).toHaveLength(1);
    expect(lost(t.notices[0])).toBe(true);
    expect(t.notices[0]).toContain('「案件（控え）」として残しました');
    expect(t.stashes).toHaveLength(1);
    expect(t.stashes[0].layout.notes).toBe('この端末の図');     // 控えは、この端末で編集していた内容
    expect(view(t).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);
    await tick(30000);                                // 購読にも届く（同じ内容なので、もう一度は数えない・もう一度は知らせない）
    expect(arrived(t)).toBe(1);
    expect(t.notices).toHaveLength(1);
    // そのあとの編集は、いまの共有側の図をもとに、ふつうに保存される
    t.session.updateProject('p1', figure('この端末の図 2'));
    await tick(3000);
    expect(notesOf(P, 'p1')).toBe('この端末の図 2');
    expect(t.notices).toHaveLength(1);
  });

  it('確かめてから、書くまでの間に、ほかの端末が図を変えても、上書きしない（確かめ直す）', async () => {
    const t = await openTab();
    await ready(t);
    fake.watchDelay = 20000;
    let done = false;
    fake.afterRead = () => { if (!done) { done = true; otherFigure('割り込んだ図'); } };   // 確かめた直後（書く前）に、ほかの端末が保存した
    t.session.updateProject('p1', figure('この端末の図'));
    await tick(3000);
    expect(done).toBe(true);
    expect(notesOf(P, 'p1')).toBe('割り込んだ図');
    expect(figureLog()).toEqual(['conflict']);        // 1 回目の判定（書く）は、やり直しになり、2 回目で、重なりと分かった
    expect(t.notices).toHaveLength(1);
    expect(t.stashes[0].layout.notes).toBe('この端末の図');
    expect(project(t, 'p1')?.layout.notes).toBe('割り込んだ図');
    expect(view(t).unsent).toBe(0);
  });

  it('確かめてから、書くまでの間に、ほかの端末が変えたのが、図ではない項目なら、そのまま書く（両方が残る）', async () => {
    const t = await openTab();
    await ready(t);
    let done = false;
    fake.afterRead = () => { if (!done) { done = true; other(P, 'p1', { memo: 'ほかの端末のメモ' }); } };
    t.session.updateProject('p1', figure('この端末の図'));
    await tick(3000);
    expect(notesOf(P, 'p1')).toBe('この端末の図');
    expect(serverDoc(P, 'p1')?.memo).toBe('ほかの端末のメモ');
    expect(t.notices).toEqual([]);
    expect(t.stashes).toHaveLength(0);
    expect(arrived(t)).toBe(0);
  });

  it('2 つの画面が、同じ図をもとに、ほぼ同時に保存したら、先に届いたほうだけが残る（あとのほうは、送らずに、知らせて、控えを残す）', async () => {
    const t1 = await openTab();
    const t2 = await openTab();
    await ready(t1);
    await ready(t2);
    fake.readDelay = 300;
    fake.watchDelay = 5000;                           // 相手の保存が、届く前に、自分の保存を送る
    t1.session.updateProject('p1', figure('画面 1 の図'));
    await tick(100);
    t2.session.updateProject('p1', figure('画面 2 の図'));
    await tick(20000);
    expect(notesOf(P, 'p1')).toBe('画面 1 の図');
    expect(figureLog()).toEqual(['written', 'conflict']);
    expect(t1.notices).toEqual([]);
    expect(t1.stashes).toHaveLength(0);
    expect(t2.notices).toHaveLength(1);
    expect(lost(t2.notices[0])).toBe(true);
    expect(t2.stashes).toHaveLength(1);
    expect(t2.stashes[0].layout.notes).toBe('画面 2 の図');
    expect(project(t1, 'p1')?.layout.notes).toBe('画面 1 の図');
    expect(project(t2, 'p1')?.layout.notes).toBe('画面 1 の図');
    expect(view(t1).unsent).toBe(0);
    expect(view(t2).unsent).toBe(0);
  });

  it('圏外の間の図の変更は、端末内の送信待ちに渡さずに持つ。つながったら、確かめてから書く（重なっていなければ、保存される）', async () => {
    const t = await openTab();
    await ready(t);
    setOnline(false);
    t.session.updateProject('p1', figure('圏外の図'));
    t.session.updateProject('p1', memo('圏外のメモ'));   // 図と一緒に待つ（同じ変更にまとまる）
    await tick(5000);
    expect(fake.queue).toHaveLength(0);               // 端末内の送信待ちには、入っていない（つながったときに、確かめずに送られない）
    expect(figureLog()).toEqual([]);
    expect(tries()).toBe(0);                          // 圏外の間は、確かめようともしない（つながったときに、間をあけずに送れるように）
    expect(view(t).unsent).toBe(1);
    expect(outboxEntries()).toHaveLength(1);          // 控えには、残っている（画面を閉じても、消えない）
    expect(project(t, 'p1')?.layout.notes).toBe('圏外の図');
    t.session.updateProject('p1', figure('圏外の図 2'));
    await tick(5000);
    expect(tries()).toBe(0);
    setOnline(true);
    await tick(600);                                  // つながったら、次の定期の確認（3 秒おき）を待たずに、すぐ送る
    expect(notesOf(P, 'p1')).toBe('圏外の図 2');
    expect(serverDoc(P, 'p1')?.memo).toBe('圏外のメモ');
    expect(figureLog()).toEqual(['written']);
    await tick(5000);
    expect(view(t).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);
    expect(t.notices).toEqual([]);
    expect(arrived(t)).toBe(0);
  });

  it('図ではない項目の変更は、これまでどおり（圏外なら、端末内の送信待ちに入り、つながると、そのまま送られる）', async () => {
    const t = await openTab();
    await ready(t);
    setOnline(false);
    t.session.updateProject('p1', memo('圏外のメモ'));
    await tick(2000);
    expect(fake.queue).toHaveLength(1);
    setOnline(true);
    await tick(2000);
    expect(serverDoc(P, 'p1')?.memo).toBe('圏外のメモ');
    expect(figureLog()).toEqual([]);
    expect(fake.log).toContain(`ACK update ${P}/p1`);
  });

  for (const [how, watchDelay] of [['購読が先に届く', 0], ['保存のほうが先（購読には、まだ届いていない）', 20000]] as const) {
    it(`圏外で図を編集して、つながったとき、その間に、ほかの端末が図を変えていたら、上書きしない（知らせて、控えを残す）: ${how}`, async () => {
      const t = await openTab();
      await ready(t);
      setOnline(false);
      t.session.updateProject('p1', figure('圏外の図'));
      t.session.updateProject('p1', memo('圏外のメモ'));   // 別の操作で変えた、図ではない項目（図を送れずに持っている間は、一緒に待つ）
      await tick(3000);
      fake.watchDelay = watchDelay;
      otherFigure('ほかの端末の図');                    // 圏外の間に、ほかの端末が、図を変えた
      setOnline(true);
      await tick(8000);
      expect(notesOf(P, 'p1')).toBe('ほかの端末の図');          // 圏外の間の図で、上書きしていない
      expect(serverDoc(P, 'p1')?.memo).toBe('圏外のメモ');      // 一緒に待っていた、図ではない項目は、保存される
      expect(project(t, 'p1')?.layout.notes).toBe('ほかの端末の図');
      expect(t.notices).toHaveLength(1);
      expect(lost(t.notices[0])).toBe(true);
      expect(t.stashes).toHaveLength(1);
      expect(t.stashes[0].layout.notes).toBe('圏外の図');
      expect(t.stashes[0].memo).toBe('圏外のメモ');
      expect(view(t).unsent).toBe(0);
      expect(outboxEntries()).toHaveLength(0);
      expect(fake.log.filter((l) => l.includes(' update ') && l.startsWith('ACK')).length).toBeLessThanOrEqual(1);   // 図は、無条件の「更新」では送っていない
    });
  }

  it('端末は「つながっている」と思っているが、サーバーに届かないとき: 図の変更を持ったまま、間をあけてやり直す。届くようになったら、保存される', async () => {
    const t = await openTab();
    await ready(t);
    setNetwork(false);                                // ネットワークだけが切れている（navigator.onLine は、true のまま）
    t.session.updateProject('p1', figure('届かない間の図'));
    await tick(1500);
    expect(fake.queue).toHaveLength(0);
    expect(view(t).unsent).toBe(1);
    expect(project(t, 'p1')?.layout.notes).toBe('届かない間の図');
    await tick(12000);
    expect(view(t).stalled).toBe(true);               // つながっているはずなのに、送れていない →「送信待ち」と表示する
    expect(t.notices).toEqual([]);
    await tick(18000);                                // 30 秒あまりの間に、確かめようとするのは、数回だけ（間隔を、2 秒・4 秒・8 秒…とあけていく）
    expect(tries()).toBeGreaterThanOrEqual(3);
    expect(tries()).toBeLessThanOrEqual(6);
    setNetwork(true);
    await tick(40000);
    expect(notesOf(P, 'p1')).toBe('届かない間の図');
    expect(view(t).unsent).toBe(0);
    expect(view(t).stalled).toBe(false);
    expect(t.notices).toEqual([]);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('書けていたのに、結果が返らなかった（時間切れ）とき: やり直しで、自分の図を、重なりと取り違えない', async () => {
    const t = await openTab();
    await ready(t);
    fake.loseResult = 1;
    t.session.updateProject('p1', figure('a'));
    await tick(1000);
    expect(notesOf(P, 'p1')).toBe('a');               // 実は、書けている
    expect(view(t).unsent).toBe(1);                   // この画面は、まだ、送れたと確かめていない
    expect(arrived(t)).toBe(0);                       // 届いたのは、自分の図
    await tick(10000);                                // 間をあけて、確かめ直す → 既に入っている
    expect(figureLog()).toEqual(['written', 'same']);
    expect(notesOf(P, 'p1')).toBe('a');
    expect(view(t).unsent).toBe(0);
    expect(t.notices).toEqual([]);
    expect(t.stashes).toHaveLength(0);
    expect(arrived(t)).toBe(0);
  });

  it('書けていて、購読にも届いたのに、結果だけが返らなかったとき: 書けたものとして片付ける（やり直さない）', async () => {
    const t = await openTab();
    await ready(t);
    fake.loseResult = 1;
    fake.loseDelay = 300;                             // 時間切れになる前に、書いた図が、購読に届く
    t.session.updateProject('p1', figure('a'));
    await tick(5000);
    expect(figureLog()).toEqual(['written']);         // もう一度は、確かめていない
    expect(notesOf(P, 'p1')).toBe('a');
    expect(view(t).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);
    expect(t.notices).toEqual([]);
    expect(arrived(t)).toBe(0);
    t.session.updateProject('p1', figure('b'));       // 続けて、ふつうに保存できる
    await tick(3000);
    expect(notesOf(P, 'p1')).toBe('b');
    expect(t.notices).toEqual([]);
  });

  it('結果が返らなかったあとで、さらに編集していても、自分が書いた図の上には、そのまま書ける（重なりと扱わない）', async () => {
    const t = await openTab();
    await ready(t);
    fake.loseResult = 1;
    fake.watchDelay = 20000;                          // 自分が書いた図も、購読には、なかなか届かない
    t.session.updateProject('p1', figure('a'));
    await tick(1000);
    t.session.updateProject('p1', figure('b'));       // 画面は a のまま（a は、まだ送れていない扱い）で、その上に編集した
    await tick(10000);
    expect(figureLog()).toEqual(['written', 'written']);
    expect(notesOf(P, 'p1')).toBe('b');
    expect(view(t).unsent).toBe(0);
    expect(t.notices).toEqual([]);
    expect(t.stashes).toHaveLength(0);
  });

  it('結果が返らなかったあとで、ほかの端末が図を変えていたら、やり直しでも、上書きしない', async () => {
    const t = await openTab();
    await ready(t);
    fake.loseResult = 1;
    fake.watchDelay = 20000;
    t.session.updateProject('p1', figure('a'));
    await tick(1000);
    otherFigure('ほかの端末の図');                      // 自分の a の上に、ほかの端末が保存した
    t.session.updateProject('p1', figure('b'));
    await tick(10000);
    expect(notesOf(P, 'p1')).toBe('ほかの端末の図');
    expect(figureLog()).toEqual(['written', 'conflict']);
    expect(t.notices).toHaveLength(1);
    expect(t.stashes[0].layout.notes).toBe('b');
  });

  it('書けた直後に、切れた（読み直せない）とき: 画面は、書いた図のまま。つながったら、読み直して、片付ける', async () => {
    const t = await openTab();
    await ready(t);
    fake.watchDelay = 20000;
    fake.afterCommit = () => { fake.afterCommit = null; setNetwork(false); };
    t.session.updateProject('p1', figure('a'));
    await tick(1000);
    expect(notesOf(P, 'p1')).toBe('a');
    t.session.updateProject('p1', figure('b'));       // 読み直しが終わるまで、次の変更は、送らない
    await tick(15000);
    expect(project(t, 'p1')?.layout.notes).toBe('b');
    expect(view(t).unsent).toBe(1);
    expect(figureLog()).toEqual(['written']);
    setNetwork(true);
    await tick(10000);
    expect(notesOf(P, 'p1')).toBe('b');
    expect(figureLog()).toEqual(['written', 'written']);
    expect(view(t).unsent).toBe(0);
    expect(t.notices).toEqual([]);
    expect(arrived(t)).toBe(0);
  });

  it('書いた直後に、ほかの端末が、その上に図を保存していたら（読み直しで分かる）、その上に重ねていた、まだ送っていない変更は、送らない', async () => {
    const t = await openTab();
    await ready(t);
    fake.readDelay = 400;
    fake.watchDelay = 20000;
    fake.afterCommit = () => { fake.afterCommit = null; otherFigure('その上に、ほかの端末が保存した図'); };
    t.session.updateProject('p1', figure('a'));
    await tick(800);                                  // a を、確かめている最中
    t.session.updateProject('p1', figure('b'));       // その上に重ねた、まだ送っていない変更
    await tick(5000);
    expect(notesOf(P, 'p1')).toBe('その上に、ほかの端末が保存した図');
    expect(figureLog()).toEqual(['written']);         // b は、送っていない
    expect(project(t, 'p1')?.layout.notes).toBe('その上に、ほかの端末が保存した図');
    expect(t.notices).toHaveLength(1);
    expect(lost(t.notices[0])).toBe(true);
    expect(t.stashes).toHaveLength(1);
    expect(t.stashes[0].layout.notes).toBe('b');
    expect(view(t).unsent).toBe(0);
    expect(arrived(t)).toBe(1);
  });

  it('書いた図が届いたあと、共有側を読み直している間に、ほかの端末の図が届き、その図の上に編集したとき: 届いた図をもとにした編集として、保存される（重なりと取り違えない）', async () => {
    const t = await openTab();
    await ready(t);
    fake.afterCommit = () => { fake.afterCommit = null; fake.readDelay = 3000; };   // 書いたあとの読み直しだけが、遅い
    t.session.updateProject('p1', figure('a'));
    await tick(1000);                                 // a は、書けて、購読にも届いた。共有側を読み直している最中（3.7 秒ごろまで）
    expect(figureLog()).toEqual(['written']);
    otherFigure('ほかの端末の図');                      // ほかの端末が、a の上に保存した図が、購読に届く
    await tick(200);
    expect(project(t, 'p1')?.layout.notes).toBe('ほかの端末の図');
    expect(arrived(t)).toBe(1);
    t.session.updateProject('p1', figure('届いた図の上に行った編集'));   // 画面に出ている図（ほかの端末の図）をもとにした編集
    fake.readDelay = 40;
    await tick(8000);
    expect(figureLog()).toEqual(['written', 'written']);
    expect(notesOf(P, 'p1')).toBe('届いた図の上に行った編集');
    expect(t.notices).toEqual([]);
    expect(t.stashes).toHaveLength(0);
    expect(arrived(t)).toBe(1);
    expect(view(t).unsent).toBe(0);
  });

  it('書いた図が届いたあと、結果が返らないまま、ほかの端末の図が届き、その図の上に編集したとき: 届いた図をもとにした編集として、保存される', async () => {
    const t = await openTab();
    await ready(t);
    fake.loseResult = 1;                              // a は、書けて、購読にも届くが、結果は、返らない（3.7 秒ごろに、時間切れ）
    fake.loseDelay = 3000;
    t.session.updateProject('p1', figure('a'));
    await tick(1000);
    expect(notesOf(P, 'p1')).toBe('a');
    otherFigure('ほかの端末の図');
    await tick(200);
    expect(project(t, 'p1')?.layout.notes).toBe('ほかの端末の図');
    t.session.updateProject('p1', figure('届いた図の上に行った編集'));
    await tick(10000);
    expect(figureLog()).toEqual(['written', 'written']);
    expect(notesOf(P, 'p1')).toBe('届いた図の上に行った編集');
    expect(t.notices).toEqual([]);
    expect(t.stashes).toHaveLength(0);
    expect(view(t).unsent).toBe(0);
  });

  it('図を送っている間に、その図の上に編集し、書いたあとで、ほかの端末が、さらに図を変えていたら: 重ねた編集は、送らない（もとにしたのは、自分が書いた図）', async () => {
    const t = await openTab();
    await ready(t);
    fake.readDelay = 1000;
    fake.watchDelay = 20000;                          // 書いた図も、ほかの端末の図も、購読には、まだ届かない
    t.session.updateProject('p1', figure('a'));
    await tick(900);                                  // a を、確かめている最中（1.7 秒に、判定）
    t.session.updateProject('p1', figure('a の上に行った編集'));   // 画面に出ているのは、送っている a
    await tick(1000);                                 // a は、書けた（1.7 秒）。共有側を読み直している最中（2.2 秒に読み、2.7 秒に返る）
    expect(figureLog()).toEqual(['written']);
    otherFigure('ほかの端末の図');                      // 読み直しが読む前に、ほかの端末が、a の上に保存した
    await tick(12000);
    expect(notesOf(P, 'p1')).toBe('ほかの端末の図');            // 上書きしていない
    expect(figureLog()).toEqual(['written']);
    expect(t.notices).toHaveLength(1);
    expect(lost(t.notices[0])).toBe(true);
    expect(t.stashes.map((x) => x.layout.notes)).toEqual(['a の上に行った編集']);
    expect(project(t, 'p1')?.layout.notes).toBe('ほかの端末の図');
    expect(view(t).unsent).toBe(0);
  });

  it('送った図が書けたあと、その上に保存された、ほかの端末の図だけが、購読に届いた（画面は、まだ、送った図）。その画面の図の上に編集したとき: 重ねた編集は、送らない', async () => {
    const t = await openTab();
    await ready(t);
    fake.watchDelay = 300;                            // 書いた図（a）は、購読には、少し遅れて届く
    fake.afterCommit = () => { fake.afterCommit = null; fake.readDelay = 4000; };   // 書いたあとの読み直しだけが、遅い（4.7 秒ごろまで）
    t.session.updateProject('p1', figure('a'));
    await tick(800);                                  // a は、書けた（0.74 秒）
    expect(figureLog()).toEqual(['written']);
    otherFigure('ほかの端末の図');                      // a が購読に届く前に、ほかの端末が、a の上に保存した
    await tick(600);                                  // 購読には、ほかの端末の図だけが届く（a は、とばされる）
    expect(arrived(t)).toBe(1);
    expect(project(t, 'p1')?.layout.notes).toBe('a'); // 画面は、まだ、送った図（読み直しが終わるまで、重ねて出している）
    t.session.updateProject('p1', figure('画面の a の上に行った編集'));
    fake.readDelay = 40;
    await tick(12000);
    expect(notesOf(P, 'p1')).toBe('ほかの端末の図');            // 上書きしていない
    expect(figureLog()).toEqual(['written', 'conflict']);
    expect(t.notices).toHaveLength(1);
    expect(lost(t.notices[0])).toBe(true);
    expect(t.stashes.map((x) => x.layout.notes)).toEqual(['画面の a の上に行った編集']);
    expect(project(t, 'p1')?.layout.notes).toBe('ほかの端末の図');
    expect(view(t).unsent).toBe(0);
  });

  it('図を送っている間に、ほかの端末の図が届き、まだ送っていない変更を控えに回したあとで、送っていた図も書けなかったとき: 控えと知らせは、1 回だけ', async () => {
    const t = await openTab();
    await ready(t);
    fake.readDelay = 1000;
    t.session.updateProject('p1', figure('a'));
    await tick(800);                                  // a を、確かめている最中（1.7 秒に、判定）
    t.session.updateProject('p1', figure('b'));       // まだ送っていない
    await tick(200);
    otherFigure('ほかの端末の図');                      // 購読に、すぐ届く
    await tick(100);
    expect(t.notices).toHaveLength(1);                // まだ送っていない変更（b）を、控えに回した
    expect(t.stashes).toHaveLength(1);
    expect(t.stashes[0].layout.notes).toBe('b');
    await tick(8000);
    expect(figureLog()).toEqual(['conflict']);        // 送っていた a も、書けなかった
    expect(notesOf(P, 'p1')).toBe('ほかの端末の図');
    expect(t.notices).toHaveLength(1);                // 同じ内容を、もう一度は知らせない
    expect(t.stashes).toHaveLength(1);
    expect(project(t, 'p1')?.layout.notes).toBe('ほかの端末の図');
    expect(view(t).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('重なりで書けなかったとき、その上に重ねていた、まだ送っていない図の変更も、送らない（控えには、最後の内容を残す）', async () => {
    const t = await openTab();
    await ready(t);
    fake.readDelay = 400;
    fake.watchDelay = 20000;
    otherFigure('ほかの端末の図');
    await tick(100);
    t.session.updateProject('p1', figure('a'));
    await tick(800);                                  // a を、確かめている最中
    t.session.updateProject('p1', figure('b'));       // その上に重ねた、まだ送っていない変更（図と、別の操作で変えた、図ではない項目）
    t.session.updateProject('p1', memo('この端末のメモ'));
    await tick(8000);
    expect(notesOf(P, 'p1')).toBe('ほかの端末の図');
    expect(figureLog()).toEqual(['conflict']);        // b は、送っていない
    expect(serverDoc(P, 'p1')?.memo).toBe('この端末のメモ');     // 図ではない項目は、保存される
    expect(t.notices).toHaveLength(1);
    expect(t.stashes).toHaveLength(1);
    expect(t.stashes[0].layout.notes).toBe('b');
    expect(project(t, 'p1')?.layout.notes).toBe('ほかの端末の図');
    expect(view(t).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('重なりで書けなかった直後に、切れた（共有側を読み直せない）ときも、書けなかった図を、画面に出し続けない。つながったら、共有側の図になる', async () => {
    const t = await openTab();
    await ready(t);
    fake.readDelay = 400;
    fake.watchDelay = 20000;
    otherFigure('ほかの端末の図');
    await tick(100);
    t.session.updateProject('p1', figure('a'));
    await tick(1200);                                 // a は、重なりで書けなかった（1.1 秒）。共有側を読み直している最中
    expect(figureLog()).toEqual(['conflict']);
    setNetwork(false);                                // 読み直しが終わる前に、切れた
    await tick(15000);
    expect(t.notices).toHaveLength(1);                // 書けなかったことは、もう知らせてある
    expect(t.stashes[0].layout.notes).toBe('a');
    expect(project(t, 'p1')?.layout.notes).not.toBe('a');     // 書けなかった図を、保存を待っているかのように、出し続けない
    setNetwork(true);
    await tick(10000);
    expect(project(t, 'p1')?.layout.notes).toBe('ほかの端末の図');
    expect(notesOf(P, 'p1')).toBe('ほかの端末の図');
    expect(view(t).unsent).toBe(0);
    expect(t.notices).toHaveLength(1);
  });

  it('重なりで書けなかったあと、共有側を読み直せないまま、画面を閉じても、開き直したときに、同じ変更を、もう一度、控えに回さない', async () => {
    let t = await openTab();
    await ready(t);
    fake.readDelay = 400;
    fake.watchDelay = 20000;
    otherFigure('ほかの端末の図');
    await tick(100);
    t.session.updateProject('p1', figure('a'));
    await tick(1200);                                 // a は、重なりで書けなかった（控えと知らせは、出した）。共有側を読み直している最中
    expect(figureLog()).toEqual(['conflict']);
    expect(t.stashes).toHaveLength(1);
    setNetwork(false);                                // 読み直しが終わる前に、切れた
    await tick(1000);
    expect(outboxEntries().every((e) => !e.fields.includes('layout'))).toBe(true);   // 書かなかった図は、送信前の控えから、外してある
    t.kill();                                         // そのまま、画面を閉じた
    fake.readDelay = 40;
    fake.watchDelay = 0;
    setNetwork(true);
    t = await openTab();
    await ready(t);
    await tick(10000);
    expect(t.stashes).toHaveLength(0);                // 開き直した画面は、同じ変更を、「前回の残り」として、もう一度は扱わない
    expect(t.notices).toEqual([]);
    expect(notesOf(P, 'p1')).toBe('ほかの端末の図');
    expect(view(t).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('重なりが分かったら、共有側を読み直す前でも、画面は、すぐ、ほかの端末の図になる。その図の上に行った編集は、保存される（古い図をもとにした編集に、ならない）', async () => {
    const t = await openTab();
    await ready(t);
    fake.readDelay = 400;
    fake.watchDelay = 20000;
    otherFigure('ほかの端末の図');
    await tick(100);
    t.session.updateProject('p1', figure('a'));
    await tick(1200);                                 // a は、重なりで書けなかった（1.1 秒）。共有側を読み直している最中（1.5 秒まで）
    expect(figureLog()).toEqual(['conflict']);
    expect(project(t, 'p1')?.layout.notes).toBe('ほかの端末の図');   // 確かめたときに読んだ内容を、すぐ、画面に出す
    t.session.updateProject('p1', figure('ほかの端末の図の上に行った編集'));
    await tick(8000);
    expect(figureLog()).toEqual(['conflict', 'written']);
    expect(notesOf(P, 'p1')).toBe('ほかの端末の図の上に行った編集');
    expect(t.notices).toHaveLength(1);
    expect(t.stashes.map((x) => x.layout.notes)).toEqual(['a']);
    expect(view(t).unsent).toBe(0);
  });

  it('重なりのあとで、画面に出た図の上に編集した。共有側を読み直す前に、ほかの端末が、さらに図を変えていたら、その編集でも、上書きしない', async () => {
    const t = await openTab();
    await ready(t);
    fake.readDelay = 400;
    fake.watchDelay = 20000;
    otherFigure('ほかの端末の図');
    await tick(100);
    t.session.updateProject('p1', figure('a'));
    await tick(1150);                                 // a は、重なりで書けなかった（1.1 秒）。共有側を読み直している最中（1.3 秒に読み、1.5 秒に返る）
    expect(figureLog()).toEqual(['conflict']);
    t.session.updateProject('p1', figure('ほかの端末の図の上に行った編集'));   // 画面に出ている図（ほかの端末の図）をもとにした編集
    await tick(50);
    otherFigure('さらに変わった図');                    // 読み直しが読む前に、ほかの端末が、もう一度、図を変えた
    await tick(8000);
    expect(notesOf(P, 'p1')).toBe('さらに変わった図');           // 上書きしていない
    expect(figureLog()).toEqual(['conflict', 'conflict']);
    expect(t.notices).toHaveLength(2);
    expect(t.stashes.map((x) => x.layout.notes)).toEqual(['a', 'ほかの端末の図の上に行った編集']);
    expect(project(t, 'p1')?.layout.notes).toBe('さらに変わった図');
    expect(view(t).unsent).toBe(0);
  });

  it('図を送っている間に行った、図ではない項目の変更は、図の結果を待ってから送る（同じドキュメントへの書き込みの順番を、入れ替えない）', async () => {
    const t = await openTab();
    await ready(t);
    fake.readDelay = 600;
    t.session.updateProject('p1', figure('a'));
    await tick(800);                                  // a を、確かめている最中
    t.session.updateProject('p1', memo('あとから書いたメモ'));
    await tick(800);                                  // メモは、0.7 秒たったが、まだ送っていない（a の結果と、読み直しを待っている）
    expect(serverDoc(P, 'p1')?.memo).toBe('');
    expect(fake.queue).toHaveLength(0);
    expect(project(t, 'p1')?.memo).toBe('あとから書いたメモ');
    await tick(3000);
    expect(notesOf(P, 'p1')).toBe('a');
    expect(serverDoc(P, 'p1')?.memo).toBe('あとから書いたメモ');
    expect(view(t).unsent).toBe(0);
    expect(t.notices).toEqual([]);
  });

  it('先に送った、図ではない項目の書き込みが、まだ届いていない間は、図の変更を送らない（届いてから、確かめて書く）', async () => {
    const t = await openTab();
    await ready(t);
    fake.writeDelay = 2000;
    t.session.updateProject('p1', memo('先に書いたメモ'));
    await tick(800);                                  // メモを送信中（2 秒かかる）
    t.session.updateProject('p1', figure('a'));
    await tick(1000);
    expect(figureLog()).toEqual([]);                  // 図は、まだ送っていない
    expect(project(t, 'p1')?.layout.notes).toBe('a');
    await tick(5000);
    expect(serverDoc(P, 'p1')?.memo).toBe('先に書いたメモ');
    expect(notesOf(P, 'p1')).toBe('a');
    expect(figureLog()).toEqual(['written']);
    expect(view(t).unsent).toBe(0);
  });

  it('ほかの端末が、案件を削除していたら、これまでどおり、削除されていたことを知らせて、控えを残す', async () => {
    const t = await openTab();
    await ready(t);
    fake.watchDelay = 20000;
    setServer(P, 'p1', null);
    await tick(100);
    t.session.updateProject('p1', figure('この端末の図'));
    await tick(3000);
    expect(serverDoc(P, 'p1')).toBeUndefined();       // 復活していない
    expect(figureLog()).toEqual(['gone']);
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('ほかの端末で削除されていたため');
    expect(t.stashes).toHaveLength(1);
    expect(t.stashes[0].layout.notes).toBe('この端末の図');
    expect(view(t).unsent).toBe(0);
  });

  it('図を送っている間に、この画面で、その案件を削除したら、あとから返る結果は、片付けるだけ（未送信が残らない・知らせも出ない）', async () => {
    const t = await openTab();
    await ready(t);
    fake.readDelay = 600;
    t.session.updateProject('p1', figure('a'));
    await tick(800);                                  // a を、確かめている最中
    t.session.removeProject('p1');
    await tick(5000);
    expect(serverDoc(P, 'p1')).toBeUndefined();
    expect(view(t).data.projects).toHaveLength(0);
    expect(view(t).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);
    expect(t.notices).toEqual([]);
    expect(t.stashes).toHaveLength(0);
  });

  it('会場の雛形も同じ: 保存の時点で、ほかの端末が変えていたら、上書きしない（控えは、「この端末だけのデータ」の会場に残す）', async () => {
    const tpl = (notes: string) => ({ width: 1000, height: 800, env: [], items: [], groups: [], version: 1, issued: [], caption: '', notes });
    setServer(V, 'v1', { id: 'v1', name: '会場 A', feeFixed: 0, feePerDay: 0, feeRatePct: 0, memo: '', template: tpl(''), reportNames: ['会場Ａ'], order: 0, rev: 'r0' });
    const t = await openTab();
    await ready(t);
    fake.watchDelay = 20000;
    other(V, 'v1', { template: tpl('ほかの端末の雛形') });
    await tick(100);
    const shown = view(t).data.venues;
    t.session.setMaster('venues', shown, shown.map((v) => (v.id === 'v1' ? { ...v, template: { ...v.template, notes: 'この端末の雛形' } } : v)));
    const shown2 = view(t).data.venues;               // 別の操作で、図ではない項目を変える
    t.session.setMaster('venues', shown2, shown2.map((v) => (v.id === 'v1' ? { ...v, memo: 'この端末のメモ' } : v)));
    await tick(3000);
    expect(notesOf(V, 'v1', 'template')).toBe('ほかの端末の雛形');
    expect(serverDoc(V, 'v1')?.memo).toBe('この端末のメモ');     // 図ではない項目は、保存される
    expect(view(t).data.venues[0].template.notes).toBe('ほかの端末の雛形');
    expect(arrived(t, 'venues/v1')).toBe(1);
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('会場「会場 A」の雛形が、ほかの端末で変更されました');
    expect(t.notices[0]).toContain('「この端末だけのデータ」の会場に「会場 A（控え）」として残しました');
    expect(t.venueStashes).toHaveLength(1);
    expect(t.venueStashes[0].template.notes).toBe('この端末の雛形');
    expect(view(t).unsent).toBe(0);
  });

  it('前回の残り（図）を引き取って、その上に図を編集したとき: 残りを片付けてから、その図をもとに、確かめて書く', async () => {
    const t = await openTab();
    await ready(t);
    setNetwork(false);
    setOnline(false);
    t.session.updateProject('p1', figure('前回の図'));
    await tick(100);
    t.kill();                                         // 送る前に、画面が閉じられた
    setNetwork(true);
    setOnline(true);
    const t2 = await openTab();
    await ready(t2);
    await tick(100);
    expect(project(t2, 'p1')?.layout.notes).toBe('前回の図');   // 引き取って、画面に重ねている（まだ送っていない）
    t2.session.updateProject('p1', figure('その上に編集した図'));
    await tick(30000);
    expect(notesOf(P, 'p1')).toBe('その上に編集した図');
    expect(t2.notices).toEqual([]);
    expect(t2.stashes).toHaveLength(0);
    expect(view(t2).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('圏外で、図ではない項目と、図を変えて、画面を閉じた。その間に、ほかの端末が図を変えていたら、開き直しても、上書きしない（先に送信待ちに入っていた、図ではない項目が、あとから届いても）', async () => {
    let t = await openTab();
    await ready(t);
    setOnline(false);
    t.session.updateProject('p1', memo('圏外で書いたメモ'));
    await tick(1000);                                 // メモは、端末内の送信待ちに入った（画面を閉じても、残る）
    t.session.updateProject('p1', figure('圏外で変えた図'));
    await tick(1000);                                 // 図は、送信待ちに渡さずに、持っている（控えに残る）
    expect(tries()).toBe(0);
    t.kill();
    otherFigure('ほかの端末の図');                      // その間に、ほかの端末が、図を保存した
    setOnline(true);                                  // つながると、送信待ちのメモが、そのまま送られる（共有側の印は、この端末が送った印になる）
    t = await openTab();
    await ready(t);
    await tick(10000);
    expect(serverDoc(P, 'p1')?.memo).toBe('圏外で書いたメモ');
    expect(notesOf(P, 'p1')).toBe('ほかの端末の図');            // 印だけを見て、「誰も触っていない」と判定しない（図の内容を、確かめる）
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('自動では反映していません');
    expect(t.stashes.map((x) => x.layout.notes)).toEqual(['圏外で変えた図']);
    expect(project(t, 'p1')?.layout.notes).toBe('ほかの端末の図');
    expect(view(t).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('圏外で、図ではない項目と、図を変えて、画面を閉じた。ほかの端末が、図を変えていなければ、開き直したときに、図も保存される', async () => {
    let t = await openTab();
    await ready(t);
    setOnline(false);
    t.session.updateProject('p1', memo('圏外で書いたメモ'));
    await tick(1000);
    t.session.updateProject('p1', figure('圏外で変えた図'));
    await tick(1000);
    t.kill();
    setOnline(true);
    t = await openTab();
    await ready(t);
    await tick(10000);
    expect(serverDoc(P, 'p1')?.memo).toBe('圏外で書いたメモ');
    expect(notesOf(P, 'p1')).toBe('圏外で変えた図');
    expect(t.notices).toEqual([]);
    expect(t.stashes).toHaveLength(0);
    expect(view(t).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('図を、確かめて書いている最中に、画面を閉じた（結果は、分からない）。書けていて、その上に重ねた編集が残っていたら、開き直したときに、その編集も保存される', async () => {
    let t = await openTab();
    await ready(t);
    fake.readDelay = 400;
    t.session.updateProject('p1', figure('a'));
    await tick(800);                                  // a を、確かめている最中（1.1 秒に、書く）
    t.session.updateProject('p1', figure('a の上に行った編集'));
    await tick(100);
    t.kill();                                         // 結果を受け取る前に、閉じた
    await tick(2000);
    expect(notesOf(P, 'p1')).toBe('a');               // a は、書けていた
    fake.readDelay = 40;
    t = await openTab();
    await ready(t);
    await tick(10000);
    expect(notesOf(P, 'p1')).toBe('a の上に行った編集');
    expect(t.notices).toEqual([]);
    expect(t.stashes).toHaveLength(0);
    expect(view(t).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('保存の時点で、図が重なっていたとき: 図と同じ操作で変えた項目も、書かない（別の操作で変えた項目だけを書く。控えには、すべてが入る）', async () => {
    const t = await openTab();
    await ready(t);
    fake.watchDelay = 20000;
    otherFigure('ほかの端末の図');
    await tick(100);
    t.session.updateProject('p1', (p) => ({ ...figure('この端末の図')(p), memo: '図と同じ操作で変えたメモ' }));
    t.session.updateProject('p1', rename('別の操作で変えた名前'));
    await tick(3000);
    expect(figureLog()).toEqual(['conflict']);
    expect(notesOf(P, 'p1')).toBe('ほかの端末の図');
    expect(serverDoc(P, 'p1')?.memo).toBe('');                   // 図と同じ操作で変えた項目は、書いていない（片方だけを保存しない）
    expect(serverDoc(P, 'p1')?.name).toBe('別の操作で変えた名前');
    expect(project(t, 'p1')?.memo).toBe('');                     // 画面も、共有側の内容になる
    expect(project(t, 'p1')?.name).toBe('別の操作で変えた名前');
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('レイアウトと同じ操作で変えた項目も、一緒に、反映していません');
    expect(t.stashes).toHaveLength(1);
    expect(t.stashes[0].layout.notes).toBe('この端末の図');
    expect(t.stashes[0].memo).toBe('図と同じ操作で変えたメモ');
    expect(view(t).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('図が重なっていたと分かったら、共有側を読み直す前でも、図と同じ操作で変えた項目を、保存を待っているかのように、画面に出し続けない', async () => {
    const t = await openTab();
    await ready(t);
    fake.readDelay = 400;
    fake.watchDelay = 20000;
    otherFigure('ほかの端末の図');
    await tick(100);
    t.session.updateProject('p1', (p) => ({ ...figure('この端末の図')(p), memo: '図と同じ操作で変えたメモ' }));
    await tick(1200);                                 // 重なりで書けなかった（1.1 秒）。共有側を読み直している最中（1.5 秒まで）
    expect(figureLog()).toEqual(['conflict']);
    expect(project(t, 'p1')?.memo).toBe('');
    expect(project(t, 'p1')?.layout.notes).not.toBe('この端末の図');
    await tick(3000);
    expect(serverDoc(P, 'p1')?.memo).toBe('');
    expect(view(t).unsent).toBe(0);
  });

  it('図と同じ操作の項目ごと送っている間に、ほかの端末の図が届いて、重ねていた変更を控えに回した。送っていた図も書けなかったとき: 同じ操作の項目も反映しなかったことを、知らせる（控えは、増やさない）', async () => {
    const t = await openTab();
    await ready(t);
    fake.readDelay = 1000;
    t.session.updateProject('p1', (p) => ({ ...figure('a')(p), memo: '図と同じ操作で変えたメモ' }));
    await tick(800);                                  // 確かめている最中（1.7 秒に、判定）
    t.session.updateProject('p1', figure('b'));       // その上に重ねた、まだ送っていない変更
    await tick(100);
    otherFigure('ほかの端末の図');                      // 購読に、すぐ届く → 重ねていた変更を、控えに回す
    await tick(100);
    expect(t.stashes).toHaveLength(1);
    expect(t.stashes[0].layout.notes).toBe('b');
    expect(t.stashes[0].memo).toBe('図と同じ操作で変えたメモ');     // 控えには、送っていた変更も入っている
    expect(t.notices).toHaveLength(1);
    await tick(8000);
    expect(figureLog()).toEqual(['conflict']);        // 送っていた図も、書けなかった
    expect(serverDoc(P, 'p1')?.memo).toBe('');        // 図と同じ操作で変えた項目も、書いていない
    expect(project(t, 'p1')?.memo).toBe('');
    expect(t.stashes).toHaveLength(1);                // 控えは、増やさない
    expect(t.notices).toHaveLength(2);
    expect(t.notices[1]).toContain('レイアウトと同じ操作で変えた項目も、共有データに反映していません');
    expect(view(t).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('図と同じ操作で変えた項目は、図が書けたときには、一緒に保存される', async () => {
    const t = await openTab();
    await ready(t);
    t.session.updateProject('p1', (p) => ({ ...figure('この端末の図')(p), memo: '図と同じ操作で変えたメモ' }));
    await tick(3000);
    expect(figureLog()).toEqual(['written']);
    expect(notesOf(P, 'p1')).toBe('この端末の図');
    expect(serverDoc(P, 'p1')?.memo).toBe('図と同じ操作で変えたメモ');
    expect(t.notices).toEqual([]);
    expect(view(t).unsent).toBe(0);
  });

  it('送れずに持ち直したあとも、図と同じ操作で変えた項目は、図と一緒に扱う（やり直しで、図が重なっていたら、書かない）', async () => {
    const t = await openTab();
    await ready(t);
    setNetwork(false);                                // 端末は「つながっている」と思っているが、届かない
    t.session.updateProject('p1', (p) => ({ ...figure('この端末の図')(p), memo: '図と同じ操作で変えたメモ' }));
    await tick(1500);
    expect(tries()).toBe(1);                          // 1 回目は、届かずに失敗（持ち直した）
    fake.watchDelay = 20000;
    otherFigure('ほかの端末の図');
    setNetwork(true);
    await tick(8000);
    expect(figureLog()).toEqual(['conflict']);
    expect(notesOf(P, 'p1')).toBe('ほかの端末の図');
    expect(serverDoc(P, 'p1')?.memo).toBe('');
    expect(t.stashes).toHaveLength(1);
    expect(t.stashes[0].memo).toBe('図と同じ操作で変えたメモ');
    expect(t.notices).toHaveLength(1);
    expect(view(t).unsent).toBe(0);
  });

  it('図を送っている間に、ほかの端末の図が届き、そのあと、結果が分からないまま終わった（切れた）とき: その図は、送り直さない（控えと知らせは、1 回。画面は、届いた図になる）', async () => {
    const t = await openTab();
    await ready(t);
    fake.readDelay = 1000;
    t.session.updateProject('p1', figure('a'));
    await tick(900);                                  // a を、確かめている最中（1.7 秒に、判定）
    otherFigure('ほかの端末の図');                      // 購読に、すぐ届く
    await tick(100);
    expect(arrived(t)).toBe(1);
    expect(project(t, 'p1')?.layout.notes).toBe('a'); // 結果が出るまでは、送っている図が出ている
    setNetwork(false);                                // 結果が返る前に、切れた
    await tick(1500);
    expect(figureLog()).toEqual([]);                  // 判定できないまま、失敗した
    expect(t.notices).toHaveLength(1);
    expect(lost(t.notices[0])).toBe(true);
    expect(t.stashes.map((x) => x.layout.notes)).toEqual(['a']);
    expect(project(t, 'p1')?.layout.notes).toBe('ほかの端末の図');   // 古い図を、もう一度、画面に重ねて出さない
    expect(arrived(t)).toBe(2);
    expect(view(t).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);
    setNetwork(true);
    await tick(15000);
    expect(tries()).toBe(1);                          // 送り直していない
    expect(notesOf(P, 'p1')).toBe('ほかの端末の図');
    expect(t.notices).toHaveLength(1);
    expect(t.stashes).toHaveLength(1);
  });

  it('図を送っている間に、ほかの端末の図が届いて、重ねていた変更を控えに回したあと、送っていた図の結果が分からないまま終わっても、控えと知らせは、1 回だけ', async () => {
    const t = await openTab();
    await ready(t);
    fake.readDelay = 1000;
    t.session.updateProject('p1', figure('a'));
    await tick(800);                                  // a を、確かめている最中
    t.session.updateProject('p1', figure('b'));       // まだ送っていない
    await tick(100);
    otherFigure('ほかの端末の図');
    await tick(100);
    expect(t.stashes.map((x) => x.layout.notes)).toEqual(['b']);   // 重ねていた変更を、控えに回した
    expect(t.notices).toHaveLength(1);
    setNetwork(false);
    await tick(1500);
    setNetwork(true);
    await tick(15000);
    expect(t.stashes.map((x) => x.layout.notes)).toEqual(['b']);   // 同じ内容を、もう一度は残さない
    expect(t.notices).toHaveLength(1);
    expect(tries()).toBe(1);
    expect(project(t, 'p1')?.layout.notes).toBe('ほかの端末の図');
    expect(notesOf(P, 'p1')).toBe('ほかの端末の図');
    expect(view(t).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('図を送り直さないときも、一緒に送っていた、別の操作の項目は、送り直す', async () => {
    const t = await openTab();
    await ready(t);
    fake.readDelay = 1000;
    t.session.updateProject('p1', figure('a'));
    t.session.updateProject('p1', memo('この端末のメモ'));
    await tick(900);
    otherFigure('ほかの端末の図');
    await tick(100);
    setNetwork(false);
    await tick(1500);
    expect(t.stashes).toHaveLength(1);
    expect(view(t).unsent).toBe(1);                   // メモは、まだ送れていない
    setNetwork(true);
    await tick(5000);
    expect(serverDoc(P, 'p1')?.memo).toBe('この端末のメモ');
    expect(notesOf(P, 'p1')).toBe('ほかの端末の図');
    expect(tries()).toBe(1);
    expect(t.notices).toHaveLength(1);
    expect(view(t).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('送れずに持っていた図を、控えに回したあとは、残りの項目を、「長く送れていない」と表示しない', async () => {
    const t = await openTab();
    await ready(t);
    setNetwork(false);
    t.session.updateProject('p1', figure('届かない間の図'));
    t.session.updateProject('p1', memo('この端末のメモ'));
    await tick(40000);
    expect(view(t).stalled).toBe(true);               // 図を、長く送れていない
    otherFigure('ほかの端末の図');
    setNetwork(true);                                 // つながって、やり直しの前に、ほかの端末の図が届いた
    await tick(50);
    expect(t.stashes).toHaveLength(1);                // 図は、控えに回した
    expect(view(t).unsent).toBe(1);                   // メモは、これから送る
    expect(view(t).stalled).toBe(false);
    await tick(5000);
    expect(serverDoc(P, 'p1')?.memo).toBe('この端末のメモ');
    expect(view(t).unsent).toBe(0);
  });

  it('長く送れずにいた図を、送り直さずに控えへ回したあとは、残りの項目を、「長く送れていない」と表示しない', async () => {
    const t = await openTab();
    await ready(t);
    setNetwork(false);
    t.session.updateProject('p1', figure('届かない間の図'));
    t.session.updateProject('p1', memo('この端末のメモ'));
    await tick(40000);
    expect(view(t).stalled).toBe(true);
    fake.readDelay = 1000;
    setOnline(true);                                  // つながった: すぐ、確かめ直す（判定は、1 秒後）
    await tick(300);
    otherFigure('ほかの端末の図');                      // 確かめている最中に、ほかの端末の図が届いた
    await tick(100);
    setNetwork(false);                                // 結果が返る前に、切れた
    await tick(1000);
    expect(t.stashes).toHaveLength(1);                // 図は、送り直さずに、控えへ回した
    expect(view(t).unsent).toBe(1);                   // メモは、これから送る（送信待ちに入った）
    expect(view(t).stalled).toBe(false);
    setNetwork(true);
    await tick(5000);
    expect(serverDoc(P, 'p1')?.memo).toBe('この端末のメモ');
    expect(notesOf(P, 'p1')).toBe('ほかの端末の図');
    expect(view(t).unsent).toBe(0);
  });

  it('会場の雛形を、送る前に閉じた画面の残り: 共有側が変更されていたら、反映せずに、会場の控えを残す（雛形の変更を、捨てない）', async () => {
    const tpl = (notes: string) => ({ width: 1000, height: 800, env: [], items: [], groups: [], version: 1, issued: [], caption: '', notes });
    setServer(V, 'v1', { id: 'v1', name: '会場 A', feeFixed: 0, feePerDay: 0, feeRatePct: 0, memo: '', template: tpl(''), order: 0, rev: 'r0' });
    let t = await openTab();
    await ready(t);
    setOnline(false);
    const shown = view(t).data.venues;
    t.session.setMaster('venues', shown, shown.map((v) => (v.id === 'v1' ? { ...v, template: { ...v.template, notes: '圏外で変えた雛形' } } : v)));
    await tick(1000);
    t.kill();
    other(V, 'v1', { memo: 'ほかの人が書いたメモ' });   // ほかの人が、同じ会場を変更した
    setOnline(true);
    t = await openTab();
    await ready(t);
    await tick(10000);
    expect(notesOf(V, 'v1', 'template')).toBe('');    // 自動では、反映しない
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('自動では反映していません');
    expect(t.notices[0]).toContain('「この端末だけのデータ」の会場に「会場 A（控え）」として残しました');
    expect(t.venueStashes).toHaveLength(1);
    expect(t.venueStashes[0].template.notes).toBe('圏外で変えた雛形');
    expect(view(t).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('会場の雛形の書き込みが、受け付けられなかったとき（権限が無い）も、会場の控えを残す', async () => {
    const tpl = (notes: string) => ({ width: 1000, height: 800, env: [], items: [], groups: [], version: 1, issued: [], caption: '', notes });
    setServer(V, 'v1', { id: 'v1', name: '会場 A', feeFixed: 0, feePerDay: 0, feeRatePct: 0, memo: '', template: tpl(''), order: 0, rev: 'r0' });
    const t = await openTab();
    await ready(t);
    fake.rejectWrite = (w) => (w.path === `${V}/v1` ? 'permission-denied' : null);
    const shown = view(t).data.venues;
    t.session.setMaster('venues', shown, shown.map((v) => (v.id === 'v1' ? { ...v, template: { ...v.template, notes: 'この端末の雛形' } } : v)));
    await tick(3000);
    expect(notesOf(V, 'v1', 'template')).toBe('');
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('書き込む権限がない');
    expect(t.notices[0]).toContain('「この端末だけのデータ」の会場に「会場 A（控え）」として残しました');
    expect(t.venueStashes).toHaveLength(1);
    expect(t.venueStashes[0].template.notes).toBe('この端末の雛形');
    expect(view(t).unsent).toBe(0);
  });

  it('この仕組みより前の版が残した控え（もとにした図の記録が無い）は、これまでどおり、印だけで判定する', async () => {
    let t = await openTab();
    await ready(t);
    setOnline(false);
    t.session.updateProject('p1', figure('圏外で変えた図'));
    await tick(1000);
    t.kill();
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)!;
      if (!k.startsWith('kkl_outbox_v2:')) continue;
      const e = JSON.parse(localStorage.getItem(k)!) as { fig?: unknown };
      expect(e.fig).toBeTruthy();                     // いまの版は、もとにした図を、控えに残している
      delete e.fig;
      localStorage.setItem(k, JSON.stringify(e));
    }
    setOnline(true);
    t = await openTab();
    await ready(t);
    await tick(10000);
    expect(notesOf(P, 'p1')).toBe('圏外で変えた図');      // 誰も触っていない（印が同じ）ので、送る
    expect(t.notices).toEqual([]);
    expect(outboxEntries()).toHaveLength(0);
  });

  for (const [how, lose] of [['結果が、あとから返る', false], ['結果が、返らない（時間切れ）', true]] as const) {
    it(`重なりで、図は書かず、別の操作の項目だけを書いた。その書き込みが、結果より先に、購読へ届いたとき（${how}）: 控えには、この端末の図が入る（黙って消えない）`, async () => {
      const t = await openTab();
      await ready(t);
      fake.watchDelay = 20000;
      otherFigure('ほかの端末の図');                    // この画面には、まだ届いていない
      await tick(100);
      fake.afterCommit = () => { fake.afterCommit = null; fake.stale.clear(); };   // 書いた直後に、購読が追いつく（ほかの端末の図と、この端末が書いた項目が、一緒に届く）
      if (lose) { fake.loseResult = 1; fake.loseDelay = 300; } else fake.resultDelay = 300;
      t.session.updateProject('p1', figure('この端末の図'));
      t.session.updateProject('p1', memo('別の操作で書いたメモ'));
      await tick(900);                                // 0.74 秒: 重なり。メモだけが書かれ、購読に届いた（結果は、まだ）
      expect(serverDoc(P, 'p1')?.memo).toBe('別の操作で書いたメモ');
      expect(notesOf(P, 'p1')).toBe('ほかの端末の図');
      await tick(8000);
      expect(tries()).toBe(1);                        // 送り直していない
      expect(t.stashes).toHaveLength(1);
      expect(t.stashes[0].layout.notes).toBe('この端末の図');   // 控えに、この端末で編集していた図が入っている
      expect(t.notices).toHaveLength(1);
      expect(lost(t.notices[0])).toBe(true);
      expect(project(t, 'p1')?.layout.notes).toBe('ほかの端末の図');
      expect(project(t, 'p1')?.memo).toBe('別の操作で書いたメモ');
      expect(view(t).unsent).toBe(0);
      expect(outboxEntries()).toHaveLength(0);
    });
  }

  it('同じ端末の 2 つの画面が、それぞれ、送れずに持っていた図（別々の内容）を残して閉じたとき: 片方を、黙って捨てない（控えに残して、知らせる）', async () => {
    const t1 = await openTab();
    const t2 = await openTab();
    await ready(t1);
    await ready(t2);
    setOnline(false);
    t1.session.updateProject('p1', figure('1 つ目の画面の図'));
    await tick(1000);
    t2.session.updateProject('p1', figure('2 つ目の画面の図'));   // 圏外の間は、互いの図の変更が、見えない
    await tick(1000);
    t1.kill();
    t2.kill();
    setOnline(true);
    const t = await openTab();
    await ready(t);
    await tick(10000);
    const saved = notesOf(P, 'p1');
    expect(['1 つ目の画面の図', '2 つ目の画面の図']).toContain(saved);   // どちらか一方が、保存される
    expect(t.stashes).toHaveLength(1);                // もう一方は、控えに残る
    expect(t.stashes[0].layout.notes).toBe(saved === '1 つ目の画面の図' ? '2 つ目の画面の図' : '1 つ目の画面の図');
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('2 つ残っていました');
    expect(view(t).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('会場の雛形でも同じ: 2 つの画面が、それぞれ、送れずに持っていた雛形を残して閉じたとき、引き継がないほうを、会場の控えに残す', async () => {
    const tpl = (notes: string) => ({ width: 1000, height: 800, env: [], items: [], groups: [], version: 1, issued: [], caption: '', notes });
    setServer(V, 'v1', { id: 'v1', name: '会場 A', feeFixed: 0, feePerDay: 0, feeRatePct: 0, memo: '', template: tpl(''), order: 0, rev: 'r0' });
    const t1 = await openTab();
    const t2 = await openTab();
    await ready(t1);
    await ready(t2);
    setOnline(false);
    const edit = (t: Tab, notes: string) => {
      const shown = view(t).data.venues;
      t.session.setMaster('venues', shown, shown.map((v) => (v.id === 'v1' ? { ...v, template: { ...v.template, notes } } : v)));
    };
    edit(t1, '1 つ目の画面の雛形');
    await tick(1000);
    edit(t2, '2 つ目の画面の雛形');
    await tick(1000);
    t1.kill();
    t2.kill();
    setOnline(true);
    const t = await openTab();
    await ready(t);
    await tick(10000);
    const saved = notesOf(V, 'v1', 'template');
    expect(['1 つ目の画面の雛形', '2 つ目の画面の雛形']).toContain(saved);
    expect(t.venueStashes).toHaveLength(1);
    expect(t.venueStashes[0].template.notes).toBe(saved === '1 つ目の画面の雛形' ? '2 つ目の画面の雛形' : '1 つ目の画面の雛形');
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('2 つ残っていました');
    expect(t.notices[0]).toContain('会場に「会場 A（控え）」として残しました');
    expect(view(t).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('2 つの残りの図のうち、あとのほうが、先のほうの図をもとにしていたときは、先のほうを、控えに回さない（あとの図に、先の変更も入っている）', async () => {
    const t1 = await openTab();
    const t2 = await openTab();
    await ready(t1);
    await ready(t2);
    let wrote = false;
    fake.afterCommit = () => { fake.afterCommit = null; wrote = true; };
    fake.afterRead = () => { if (wrote) { fake.afterRead = null; t1.kill(); } };   // 1 つ目の画面: 図を書いたあと、片付けの途中で、閉じた
    t1.session.updateProject('p1', figure('1 つ目の画面の図'));
    await tick(2000);
    expect(notesOf(P, 'p1')).toBe('1 つ目の画面の図');
    expect(project(t2, 'p1')?.layout.notes).toBe('1 つ目の画面の図');     // 2 つ目の画面には、届いている
    setOnline(false);
    t2.session.updateProject('p1', figure('1 つ目の図の上に行った編集'));   // 届いた図をもとに、圏外で編集した
    await tick(1000);
    t2.kill();
    setOnline(true);
    const t = await openTab();
    await ready(t);
    await tick(10000);
    expect(notesOf(P, 'p1')).toBe('1 つ目の図の上に行った編集');
    expect(t.stashes).toHaveLength(0);
    expect(t.notices).toEqual([]);
    expect(view(t).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('前回の残り（図）を、確かめて書いた直後に、その画面も閉じた。その上に重ねた図の編集が残っていたら、次に開いた画面が、保存する（自分が書いた図を、ほかの人の変更と取り違えない）', async () => {
    let t = await openTab();
    await ready(t);
    setOnline(false);
    t.session.updateProject('p1', figure('前回の図'));
    await tick(1000);
    t.kill();
    setOnline(true);
    fake.readDelay = 400;
    t = await openTab();
    await ready(t);
    await tick(300);                                  // 前回の残りを引き取った（まだ、確かめていない）
    t.session.updateProject('p1', figure('前回の図の上に行った編集'));
    const second = t;
    let wrote = false;
    fake.afterCommit = () => { fake.afterCommit = null; wrote = true; };
    fake.afterRead = () => { if (wrote) { fake.afterRead = null; second.kill(); } };   // 前回の図を書いたあと、片付け（共有側の読み直し）の途中で、この画面も閉じた
    await tick(5000);
    expect(notesOf(P, 'p1')).toBe('前回の図');
    fake.readDelay = 40;
    t = await openTab();
    await ready(t);
    await tick(10000);
    expect(notesOf(P, 'p1')).toBe('前回の図の上に行った編集');
    expect(t.notices).toEqual([]);
    expect(t.stashes).toHaveLength(0);
    expect(view(t).unsent).toBe(0);
    expect(outboxEntries()).toHaveLength(0);
  });

  it('送れずにいた図を、控えに回したあとで始めた図の編集は、前の失敗の間隔を、引き継がない（すぐ、確かめて書く）', async () => {
    const t = await openTab();
    await ready(t);
    setNetwork(false);
    t.session.updateProject('p1', figure('届かない間の図'));
    t.session.updateProject('p1', memo('この端末のメモ'));   // 別の操作の項目も、一緒に待っている
    await tick(40000);                                // 何度も失敗して、やり直しの間隔が、長くなっている
    otherFigure('ほかの端末の図');
    setNetwork(true);
    await tick(50);                                   // やり直しの前に、ほかの端末の図が届いた → 図は、控えに回した（メモは、まだ送っていない）
    expect(t.stashes).toHaveLength(1);
    const before = tries();
    t.session.updateProject('p1', figure('届いた図の上に行った編集'));
    await tick(1500);
    expect(tries()).toBe(before + 1);                 // 入力が止まって 0.7 秒で、送っている
    expect(notesOf(P, 'p1')).toBe('届いた図の上に行った編集');
    expect(serverDoc(P, 'p1')?.memo).toBe('この端末のメモ');
    expect(view(t).unsent).toBe(0);
  });

  it('ログアウトの前の確認（settle）は、図の書き込みの結果も待つ', async () => {
    const t = await openTab();
    await ready(t);
    fake.readDelay = 300;
    t.session.updateProject('p1', figure('a'));
    const left = t.session.settle();                  // 待たずに送り、結果を待つ
    await tick(3000);
    expect(await left).toBe(0);
    expect(notesOf(P, 'p1')).toBe('a');
  });
});

describe('同じブラウザの 2 つの画面', () => {
  it('片方が保存しても、もう片方の控えを消さない。閉じられた画面の変更は、黙って消えない', async () => {
    const t1 = await openTab();
    const t2 = await openTab();
    await ready(t1);
    await ready(t2);
    await tick(200);
    t1.session.updateProject('p1', memo('画面 1 のメモ'));
    await tick(650);
    t2.session.updateProject('p1', rename('画面 2 で付けた名前'));
    expect(outboxEntries()).toHaveLength(2);        // 控えは画面ごと
    await tick(200);                                // 画面 1 の変更が届く
    const left = outboxEntries();
    expect(left).toHaveLength(1);                   // 画面 2 の控えは残っている
    expect(left[0].fields).toContain('name');
    t2.kill();                                      // 画面 2 が、送る前に消えた
    await tick(20000);                              // 残っている画面 1 が引き取る
    const s = serverDoc(P, 'p1')!;
    expect(s.memo).toBe('画面 1 のメモ');
    // 送られたか、知らせて控えを残したかのどちらか（黙って消えない）
    const applied = s.name === '画面 2 で付けた名前';
    const told = t1.notices.length === 1 && t1.stashes.length === 1 && t1.stashes[0].name === '画面 2 で付けた名前';
    expect(applied || told).toBe(true);
    expect(outboxEntries()).toHaveLength(0);
    expect(view(t1).unsent).toBe(0);
  });

  it('開いている画面の控えは引き取らない', async () => {
    const t1 = await openTab();
    const t2 = await openTab();
    await ready(t1);
    await ready(t2);
    setOnline(false);
    t2.session.updateProject('p1', memo('画面 2 が編集中'));
    const sid = outboxEntries()[0].sid;
    await tick(30000);                              // 画面 1 の引き取りの確認が、何度か走る
    expect(outboxEntries().map((e) => e.sid)).toEqual([sid]);   // 控えは、画面 2 のもののまま
    // 端末内の送信待ちは画面の間で共有されるので、未送信の件数はどちらの画面にも出る
    expect(view(t1).unsent).toBe(1);
    expect(view(t2).unsent).toBe(1);
    expect(project(t1, 'p1')?.memo).toBe('画面 2 が編集中');
    setOnline(true);
    await tick(3000);
    expect(serverDoc(P, 'p1')?.memo).toBe('画面 2 が編集中');
    expect([...t1.notices, ...t2.notices]).toEqual([]);
  });

  it('2 つの画面が同時に開いても、同じ控えを二重に引き取らない', async () => {
    let t = await openTab();
    await ready(t);
    t.session.updateProject('p1', memo('A の古いメモ'));
    t.kill();
    setServer(P, 'p1', { ...serverDoc(P, 'p1'), memo: 'B の新しいメモ', rev: 'rB' });
    const t1 = await openTab();
    const t2 = await openTab();
    await ready(t1);
    await ready(t2);
    await tick(20000);
    expect([...t1.notices, ...t2.notices]).toHaveLength(1);
    expect([...t1.stashes, ...t2.stashes]).toHaveLength(1);
    t = t1;
    expect(outboxEntries()).toHaveLength(0);
  });
});

describe('長く送信待ちだった変更', () => {
  it('同じ画面のまま 12 時間以上たってから送信されたら、知らせる', async () => {
    const t = await openTab();
    await ready(t);
    setOnline(false);
    t.session.updateProject('p1', memo('圏外で書いたメモ'));
    await tick(1000);
    vi.setSystemTime(Date.now() + 13 * HOUR);
    setOnline(true);
    await tick(3000);
    expect(serverDoc(P, 'p1')?.memo).toBe('圏外で書いたメモ');
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('送信待ちのまま残っていた変更');
    expect(t.notices[0]).toContain('約 13 時間前');
    expect(t.notices[0]).toContain('案件「案件」');
  });

  it('画面を閉じ、12 時間以上たって開き直したときに送信された場合も、知らせる', async () => {
    let t = await openTab();
    await ready(t);
    setOnline(false);
    t.session.updateProject('p1', memo('圏外で書いたメモ'));
    await tick(1000);                               // 端末内の送信待ちに入った
    t.kill();
    vi.setSystemTime(Date.now() + 3 * 24 * HOUR);
    setOnline(true);                                // 開き直した時点で、送信待ちがそのまま送られる
    t = await openTab();
    await ready(t);
    await tick(5000);
    expect(serverDoc(P, 'p1')?.memo).toBe('圏外で書いたメモ');
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('約 3 日前');
    expect(outboxEntries()).toHaveLength(0);
  });

  it('短い時間で送信されたものは、知らせない', async () => {
    const t = await openTab();
    await ready(t);
    setOnline(false);
    t.session.updateProject('p1', memo('圏外で書いたメモ'));
    await tick(1000);
    vi.setSystemTime(Date.now() + 2 * HOUR);
    setOnline(true);
    await tick(3000);
    expect(serverDoc(P, 'p1')?.memo).toBe('圏外で書いたメモ');
    expect(t.notices).toEqual([]);
  });

  it('圏外で、図と一緒に、図ではない項目も変えて、12 時間以上たってから送信されたら、知らせる（図ではない項目は、これまでどおり、後から届いたほうが残る）', async () => {
    const t = await openTab();
    await ready(t);
    setOnline(false);
    t.session.updateProject('p1', (p) => ({ ...p, layout: { ...p.layout, notes: '圏外で変えた図' }, memo: '圏外で書いたメモ' }));
    await tick(1000);                               // 図を含む変更は、端末内の送信待ちに渡さずに、持っている
    vi.setSystemTime(Date.now() + 13 * HOUR);
    setOnline(true);
    await tick(5000);
    expect(serverDoc(P, 'p1')?.memo).toBe('圏外で書いたメモ');
    expect((serverDoc(P, 'p1')?.layout as { notes?: string }).notes).toBe('圏外で変えた図');
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('送信待ちのまま残っていた変更');
    expect(t.notices[0]).toContain('約 13 時間前');
  });

  it('圏外で、図と、図と同じ操作の項目を変えて、12 時間以上たってからつながり、図が重なっていたとき: 「反映していません」だけを知らせる（何も送信していないので、「送信されました」は出さない）', async () => {
    const t = await openTab();
    await ready(t);
    setOnline(false);
    t.session.updateProject('p1', (p) => ({ ...p, layout: { ...p.layout, notes: '圏外で変えた図' }, memo: '図と同じ操作で変えたメモ' }));
    await tick(1000);
    vi.setSystemTime(Date.now() + 13 * HOUR);
    fake.watchDelay = 20000;
    setServer(P, 'p1', { ...serverDoc(P, 'p1')!, layout: { ...(serverDoc(P, 'p1')!.layout as object), notes: 'ほかの端末の図' }, rev: 'y1' });
    setOnline(true);
    await tick(5000);
    expect((serverDoc(P, 'p1')?.layout as { notes?: string }).notes).toBe('ほかの端末の図');
    expect(serverDoc(P, 'p1')?.memo).toBe('');
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('共有データに反映していません');
    expect(t.notices[0]).not.toContain('送信待ちのまま残っていた変更');
  });

  it('圏外で、図だけを変えて、12 時間以上たってから送信されたときは、知らせない（図は、確かめてから書くので、ほかの端末の変更を上書きしない）', async () => {
    const t = await openTab();
    await ready(t);
    setOnline(false);
    t.session.updateProject('p1', (p) => ({ ...p, layout: { ...p.layout, notes: '圏外で変えた図' } }));
    await tick(1000);
    vi.setSystemTime(Date.now() + 13 * HOUR);
    setOnline(true);
    await tick(5000);
    expect((serverDoc(P, 'p1')?.layout as { notes?: string }).notes).toBe('圏外で変えた図');
    expect(t.notices).toEqual([]);
  });
});

describe('「使える状態」の印（形式の情報）', () => {
  const legacy = () => ({
    masters: { staff: null, venues: null, contents: null, partTypes: null, composites: null },
    projects: [1, 2, 3, 4, 5, 6].map((n) => {
      const doc = projectDoc(`old${n}`, { name: `以前の案件 ${n}` });
      delete doc.rev;
      delete doc.order;
      return { id: `old${n}`, doc };
    }),
  });
  const meta = () => fake.server.get(`${META_COLL}/${META_DOC}`);

  it('「空の状態から始める」を押したとき、ほかの端末が移行を始めていたら、何も作らず、使い始めない', async () => {
    setMeta(null);
    fake.metaCache = null;
    fake.legacy = legacy();
    const t = await openTab();
    await tick(500);
    expect(view(t).phase).toBe('needs-migration');
    setMeta({ formatVersion: 1, status: 'running', attempt: 1 });   // ほかの端末が移行を始めた（この画面には、まだ届いていない）
    const run = t.session.startFresh();
    await tick(1000);
    await run;
    expect(view(t).phase).toBe('needs-migration');
    expect(view(t).data.projects).toHaveLength(0);
    expect(meta()).toMatchObject({ status: 'running', attempt: 1 });
    expect(count(MASTER_COLL.partTypes)).toBe(0);
  });

  it('使っている最中に印が外れたら、使い続けない', async () => {
    const t = await openTab();
    await ready(t);
    setMeta({ formatVersion: 1, status: 'failed', attempt: 1 });
    await tick(1000);
    expect(view(t).phase).toBe('needs-migration');
    expect(view(t).data.projects).toHaveLength(0);
  });

  it('移行: バックアップ → 保存 → 照合 → 印、の順に進む', async () => {
    setMeta(null);
    fake.metaCache = null;
    setServer(P, 'p1', null);
    fake.legacy = legacy();
    fake.access = { role: 'owner', enforced: true };
    const t = await openTab();
    await tick(500);
    expect(view(t).phase).toBe('needs-migration');
    const run = t.session.migrate();
    await tick(5000);
    await run;
    await tick(500);
    expect(meta()).toMatchObject({ status: 'done', attempt: 1 });
    expect(view(t).phase).toBe('ready');
    expect(view(t).data.projects.map((p) => p.name)).toEqual([1, 2, 3, 4, 5, 6].map((n) => `以前の案件 ${n}`));
    expect(view(t).report?.ok).toBe(true);
  });

  it('移行の途中で、ほかの端末がやり直したら、それ以上 1 件も書かない（失敗の記録もしない）', async () => {
    setMeta(null);
    fake.metaCache = null;
    setServer(P, 'p1', null);
    fake.legacy = legacy();
    fake.access = { role: 'owner', enforced: true };
    const t = await openTab();
    await tick(500);
    const run = t.session.migrate();
    for (let i = 0; i < 500 && count(P) < 2; i++) await tick(5);
    const written = count(P);
    expect(written).toBeGreaterThanOrEqual(2);
    expect(written).toBeLessThan(6);
    setMeta({ ...meta(), attempt: 2, startedBy: { uid: 'other', displayName: 'ほかの端末' } });
    await tick(5000);
    await run;
    expect(count(P)).toBe(written);
    expect(meta()).toMatchObject({ status: 'running', attempt: 2 });
    expect(t.notices.some((n) => n.includes('この端末での移行は中止しました'))).toBe(true);
    expect(view(t).phase).toBe('needs-migration');
  });

  it('移行の途中で、ほかの端末が完了させていたら、完了後のデータを上書きしない', async () => {
    setMeta(null);
    fake.metaCache = null;
    setServer(P, 'p1', null);
    fake.legacy = legacy();
    fake.access = { role: 'owner', enforced: true };
    const t = await openTab();
    await tick(500);
    const run = t.session.migrate();
    for (let i = 0; i < 500 && count(P) < 2; i++) await tick(5);
    // ほかの端末が移行を完了させ、そのあと誰かが案件を編集した
    setMeta({ formatVersion: 1, status: 'done', attempt: 2 });
    setServer(P, 'old1', { ...serverDoc(P, 'old1'), name: '移行後に編集した名前', rev: 'rX' });
    const snapshot = JSON.stringify([...fake.server]);
    await tick(5000);
    await run;
    await tick(500);
    expect(JSON.stringify([...fake.server])).toBe(snapshot);
    expect(view(t).phase).toBe('ready');
    expect(project(t, 'old1')?.name).toBe('移行後に編集した名前');
  });
});

describe('置き場所をまたぐコピー', () => {
  const copy = (add: ProjectCopy['add'] = {}): ProjectCopy => ({ project: projectDoc('p-copy', { name: 'コピー' }) as unknown as Project, add, notes: [] });
  /** importCopy の結果（空文字＝できた／文字列＝できなかった理由）。直す前の版（true／false を、待たずに返す）も同じ形にそろえる */
  const run = async (t: Tab, c: ProjectCopy, ms = 3000): Promise<string> => {
    const r = (t.session.importCopy as unknown as (c: ProjectCopy) => unknown).call(t.session, c);
    await tick(ms);
    const v = (await r) as boolean | { ok: boolean; message?: string };
    return typeof v === 'boolean' ? (v ? '' : 'しませんでした') : v.ok ? '' : v.message ?? '';
  };
  const staffS1 = { id: 's1', name: '端末側の古いスタッフ', hourlyRate: 1000, transportPerDay: 0, memo: '' };

  it('共有側の最新の内容を受け取れていない間（圏外）は、共有へコピーしない', async () => {
    const t = await openTab();
    await ready(t);
    setOnline(false);
    await tick(100);
    expect(await run(t, copy())).toContain('しませんでした');
    expect(fake.queue).toHaveLength(0);
    expect(outboxEntries()).toHaveLength(0);
    setOnline(true);
    await tick(100);
    expect(await run(t, copy())).toBe('');
    expect(serverDoc(P, 'p-copy')?.name).toBe('コピー');
  });

  // Codex の 2 回目の指摘と同じ種類の抜け: 「共有側に無い」と確かめることと、作ることを、切り離さない
  it('「無い」と確かめたあと、作る前に、ほかの人が同じ ID のものを作っていたら、上書きしない（案件はコピーされる）', async () => {
    const t = await openTab();
    await ready(t);
    const c = copy({ staff: [staffS1] as never });
    const r = (t.session.importCopy as unknown as (c: ProjectCopy) => unknown).call(t.session, c);
    setServer(MASTER_COLL.staff, 's1', { ...staffS1, name: 'B が先に作ったスタッフ', order: 0, rev: 'rB' });   // 確かめた直後に、B が同じ ID で作った
    await tick(3000);
    const v = await r;
    expect(serverDoc(MASTER_COLL.staff, 's1')).toMatchObject({ name: 'B が先に作ったスタッフ', rev: 'rB' });
    expect(serverDoc(P, 'p-copy')?.name).toBe('コピー');
    if (typeof v === 'object') expect(v).toEqual({ ok: true, existed: 1 });   // 足さなかった件数を、呼び出し側へ伝える（利用者への表示用）
  });

  // 「確かめてから作る」書き込みは、送信待ちの列を通らない。先に送った書き込みが残っている間に作ると、順番が入れ替わる
  it('この端末が先に送った削除が、まだ送信待ちに残っている間は、コピーしない（削除があとから届いて、コピーした案件の参照先が消えない）', async () => {
    setServer(MASTER_COLL.staff, 's1', { ...staffS1, name: '共有側のスタッフ', order: 0, rev: 'r0' });
    const t = await openTab();
    await ready(t);
    fake.writeDelay = 15000;                        // 送信待ちが、なかなかサーバーに届かない
    t.session.setMaster('staff', view(t).data.staff, []);   // 共有側の s1 を削除した（まだ届いていない。画面からは消えている）
    expect(view(t).data.staff).toEqual([]);
    expect(await run(t, copy({ staff: [staffS1] as never }), 9000)).toContain('送信中の変更が残っている');
    expect(serverDoc(P, 'p-copy')).toBeUndefined();
    await tick(10000);                              // 削除が届いた
    expect(serverDoc(MASTER_COLL.staff, 's1')).toBeUndefined();
    expect(await run(t, copy({ staff: [staffS1] as never }))).toBe('');
    expect(serverDoc(MASTER_COLL.staff, 's1')?.name).toBe('端末側の古いスタッフ');
    expect(serverDoc(P, 'p-copy')?.name).toBe('コピー');
  });

  it('押した直後に接続が切れたら、何も作らず、端末内の送信待ちにも残さない（あとから勝手に作られない）', async () => {
    const t = await openTab();
    await ready(t);
    setNetwork(false);                              // 切れた直後（アプリからは、まだつながっているように見える）
    expect(await run(t, copy({ staff: [staffS1] as never }))).not.toBe('');
    expect(fake.queue).toHaveLength(0);
    expect(outboxEntries()).toHaveLength(0);
    setNetwork(true);
    await tick(5000);
    expect(serverDoc(P, 'p-copy')).toBeUndefined();
    expect(serverDoc(MASTER_COLL.staff, 's1')).toBeUndefined();
  });
});

describe('アカウントの登録・端末内キャッシュ', () => {
  it('名簿から外されたら、送信前の変更を手放す（案件は控えに残し、件数を知らせる）', async () => {
    fake.writeDelay = 600000;                       // 送信が終わらない
    const t = await openTab();
    await ready(t);
    t.session.updateProject('p1', memo('送信前のメモ'));
    t.session.setMaster('staff', [], [{ id: 's1', name: '新しいスタッフ' }] as never);
    await tick(1000);
    expect(outboxEntries()).toHaveLength(2);
    fake.access = { role: 'none', enforced: true };
    const resets = fake.resets;
    const run = t.session.recheck();
    await tick(1000);
    await run;
    expect(view(t).phase).toBe('unregistered');
    expect(t.stashes.map((p) => p.memo)).toEqual(['送信前のメモ']);
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toContain('送信前だった変更 2 件');
    expect(t.notices[0]).toContain('案件の変更 1 件は');
    expect(t.notices[0]).toContain('そのほかの 1 件');
    expect(outboxEntries()).toHaveLength(0);
    expect(fake.resets).toBe(resets + 1);           // 端末内の共有データの控えを消した
    expect(view(t).unsent).toBe(0);
  });

  it('ログアウトの処理が遅れた別の画面は、開いている画面が使っているキャッシュを消さない', async () => {
    const a = await openTab();
    await ready(a);
    const resets = fake.resets;
    vi.resetModules();
    newWindow();
    const late = await import('./sharedSession');   // まだどのキャッシュも使っていない、別の画面
    await late.claimCache(null);
    expect(fake.resets).toBe(resets);
    await a.mod.claimCache(null);                   // キャッシュを使っていた画面がログアウトしたら、消す
    expect(fake.resets).toBe(resets + 1);
    expect(browser.store.has('kkl_shared_cache_v2')).toBe(false);
  });

  it('登録されていないアカウントは、端末内キャッシュを使っていないので、消さない（ほかの画面を読み込み直させない）', async () => {
    fake.access = { role: 'none', enforced: true };
    const resets = fake.resets;
    const t = await openTab();
    await tick(1000);
    expect(view(t).phase).toBe('unregistered');
    expect(fake.resets).toBe(resets);
    expect(browser.store.has('kkl_shared_cache_v2')).toBe(false);
  });

  it('名簿から外されて消したあと、読み込み直した画面は、もう一度消さない（2 つの画面が交互に読み込み直しを続けない）', async () => {
    const a = await openTab();
    await ready(a);
    fake.access = { role: 'none', enforced: true };
    const run = a.session.recheck();
    await tick(1000);
    await run;
    const resets = fake.resets;                     // 共有データを受け取っていた画面が、1 回消した
    const b = await openTab();                      // 知らせを受けて読み込み直した、もう 1 つの画面
    await tick(1000);
    expect(view(b).phase).toBe('unregistered');
    expect(fake.resets).toBe(resets);
  });

  it('別のアカウントに切り替えたら、前のアカウントのキャッシュを消す。消せなければ、印を前のアカウントのまま残す', async () => {
    const a = await openTab();
    await ready(a);
    const mark = () => JSON.parse(browser.store.get('kkl_shared_cache_v2') ?? 'null') as { uid: string } | null;
    expect(mark()?.uid).toBe('u1');
    fake.resetOk = false;
    await a.mod.claimCache('u2');
    expect(mark()?.uid).toBe('u1');                 // 消せなかった: 次に開いたときに、もう一度消す
    fake.resetOk = true;
    const resets = fake.resets;
    await a.mod.claimCache('u2');
    expect(fake.resets).toBe(resets + 1);
    expect(mark()?.uid).toBe('u2');
  });
});

describe('メンバー名簿', () => {
  const member = (email: string, role: 'owner' | 'member') => ({ email, role, addedAt: 1, addedBy: 'x' });

  it('管理者の人数は、実際に照合に使われる登録（小文字のメールアドレス）だけを数える', async () => {
    const t = await openTab();
    const list = [member('Owner@Example.com', 'owner'), member('b@example.com', 'owner'), member('c@example.com', 'member'), member('not-an-email', 'owner')];
    expect(t.mod.effectiveOwners(list).map((m) => m.email)).toEqual(['b@example.com']);
    await ready(t);
    for (const m of list) setServer(MEMBER_COLL, m.email, { role: m.role, addedAt: 1, addedBy: 'x' });
    // 有効な管理者は b だけなので、外すことも、メンバーに下げることもできない
    const refuse1 = t.session.removeMember('b@example.com');
    await tick(500);
    expect(await refuse1).toContain('管理者が 1 人もいなくなる');
    const refuse2 = t.session.saveMember('b@example.com', 'member');
    await tick(500);
    expect(await refuse2).toContain('管理者が 1 人もいなくなる');
    expect(serverDoc(MEMBER_COLL, 'b@example.com')?.role).toBe('owner');
    // 無効な登録は、外せる
    const run = t.session.removeMember('Owner@Example.com');
    await tick(500);
    expect(await run).toBe('');
    expect(serverDoc(MEMBER_COLL, 'Owner@Example.com')).toBeUndefined();
  });

  // Codex のレビュー（PR #86 の 1 回目）P2: 「最後の管理者」の確認を、画面が持っている古い一覧ではなく、共有側のいまの名簿で行う
  it('2 人の管理者が、それぞれ古い一覧のまま自分をメンバーに下げても、後のほうは止める', async () => {
    const t = await openTab();
    await ready(t);
    for (const e of ['a@example.com', 'b@example.com']) setServer(MEMBER_COLL, e, { role: 'owner', addedAt: 1, addedBy: 'x' });
    const stale = [member('a@example.com', 'owner'), member('b@example.com', 'owner')];   // どちらの画面も、最初に読んだ一覧のまま
    const save = t.session.saveMember as unknown as (email: string, role: string, current?: unknown) => Promise<string>;
    const first = save.call(t.session, 'a@example.com', 'member', stale);
    await tick(1000);
    expect(await first).toBe('');
    const second = save.call(t.session, 'b@example.com', 'member', stale);
    await tick(1000);
    expect(await second).toContain('管理者が 1 人もいなくなる');
    expect(serverDoc(MEMBER_COLL, 'b@example.com')?.role).toBe('owner');
  });

  it('2 人の管理者が、それぞれ古い一覧のまま自分を名簿から外しても、後のほうは止める', async () => {
    const t = await openTab();
    await ready(t);
    for (const e of ['a@example.com', 'b@example.com']) setServer(MEMBER_COLL, e, { role: 'owner', addedAt: 1, addedBy: 'x' });
    const stale = [member('a@example.com', 'owner'), member('b@example.com', 'owner')];
    const remove = t.session.removeMember as unknown as (email: string, current?: unknown) => Promise<string>;
    const first = remove.call(t.session, 'a@example.com', stale);
    await tick(1000);
    expect(await first).toBe('');
    const second = remove.call(t.session, 'b@example.com', stale);
    await tick(1000);
    expect(await second).toContain('管理者が 1 人もいなくなる');
    expect(serverDoc(MEMBER_COLL, 'b@example.com')?.role).toBe('owner');
  });

  it('圏外では、名簿の変更はその場で失敗する（送信待ちに残らない）', async () => {
    const t = await openTab();
    await ready(t);
    setOnline(false);
    const run = t.session.saveMember('new@example.com', 'member');
    await tick(20000);                              // 名簿の読み直しが時間切れになるまで
    expect(await run).toContain('名簿を変更できませんでした');
    setOnline(true);
    await tick(5000);
    expect(serverDoc(MEMBER_COLL, 'new@example.com')).toBeUndefined();
    dispatch('focus');
  });
});
