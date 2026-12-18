// Version 3 で追加した確認項目（承認時の追加条件 A〜D）。main.mjs（修正前後を比べる 10 項目）とは別に置く。
//   M … データ移行（バックアップ・照合・やり直し・途中失敗）            ＝ 条件 B
//   C … 古いアプリ（Version 2・旧シフトアプリ）との互換性                ＝ 条件 C
//   A … メンバー制の画面側（未登録・アカウントの切り替え・名簿・権限）    ＝ 条件 A（ルールそのものは rules.mjs）
//   D … 圏外・競合・書き込みが拒否されたときの表示                      ＝ 条件 D
//   E … 図（レイアウト・会場の雛形）の編集が、ほかの端末と重なったとき（Version 6.1 の追補。2 台のうち 1 台を、スマホ相当の画面にした確認を含む）
// 起動は run.mjs から（エミュレータを立ち上げたうえで、このファイルを実行する）。
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  LEGACY_COLLS, ROOT, TEAM, V3_COLLS, add, addStaff, admin, cachedKeys, canon, createProject, deleteProject, eq, kv, legacyApp,
  loadSample, names, notices, ok, openProject, projectRows, rawAll, roster, runFile, same, seedLegacy, server, setStaffRate,
  sheet, shownSpace, signIn, signOut, signOutUi, sleep, space, staffNames, stopLegacyApp, syncLabel, tab, until, waitPhase, waitShared,
} from './lib.mjs';

const T = `teams/${TEAM}`;
const V3 = { needs: 'v3' };
const MEMBER_RULES = { needs: 'v3', rules: 'firestore.v3.rules' };
// 現在のルール（メンバー制 未適用）での動きそのものを確かめる項目（KKL_FORCE_RULES を付けても、ルールを差し替えない）
const CURRENT_RULES = { needs: 'v3', rules: 'firestore.rules' };
const COLLS = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/store/collections.json'), 'utf8'));

const strip = ({ order, rev, updatedBy, ...x }) => x;     // 管理用の項目を除いた中身
const byId = (xs) => [...xs].sort((a, b) => String(a.id).localeCompare(String(b.id)));
const phaseText = (page) => page.locator('[data-testid="shared-phase"]').innerText();
const hasTab = async (page, label) => (await page.locator('.app__tabs button', { hasText: label }).count()) > 0;
async function staffRate(page, name) {
  await tab(page, 'スタッフ');
  const i = (await page.locator('[data-c="name"]').evaluateAll((els) => els.map((e) => e.value))).indexOf(name);
  return i < 0 ? null : page.locator('[data-c="hourlyRate"]').nth(i).inputValue();
}
const row = (page, name) => page.locator('.grid tbody tr', { has: page.locator('td', { hasText: new RegExp(`^${name}$`) }) }).first();
async function copyProject(page, name) {
  await tab(page, '案件');
  await row(page, name).locator('[data-testid="copy-project"]').click();
}
const partCount = async (page, id) => Number(await page.locator(`[data-testid="count-${id}"]`).innerText());
const countOf = (project, partTypeId) => project.layout.items.filter((i) => i.partTypeId === partTypeId).length;
/** 端末を開き直す（ログイン状態が戻り、共有データが使えるようになるまで待つ） */
async function reopen(d, timeout = 20000) {
  const page = await d.open();
  await page.waitForSelector('.auth-user');
  await waitShared(page, timeout);
  return page;
}
/** 以前の形式のデータがある状態から、管理者として移行を実行し、使える状態になるまで待つ。端末に保存されたバックアップを返す */
async function migrate(page) {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.locator('[data-testid="migrate"]').click()]);
  await waitShared(page, 40000);
  return JSON.parse(fs.readFileSync(await download.path(), 'utf8'));
}
const legacyCounts = (docs) => ({
  projects: docs.workshopProjects.length,
  ...Object.fromEntries(docs.workshopData.map((d) => [d.id, (d.body.items ?? []).length])),
});
// メンバー画面
async function openMembers(page) { await tab(page, 'メンバー'); await page.waitForSelector('[data-testid="members"] tbody tr'); }
async function addMember(page, email, role = 'member') {
  await page.locator('[data-testid="member-email"]').fill(email);
  await page.locator('[data-testid="member-role"]').selectOption(role);
  await page.locator('[data-testid="member-add"]').click();
}
const memberRows = (page) => page.locator('[data-testid="members"] tbody tr[data-email]').evaluateAll((trs) => trs.map((tr) => `${tr.dataset.email}=${tr.querySelector('select').value}`));
const membersError = async (page) => ((await page.locator('[data-testid="members-error"]').count()) ? page.locator('[data-testid="members-error"]').innerText() : '');

// ══ M. データ移行（条件 B） ═══════════════════════════════════════════
add('M11', '移行: 移行前バックアップを取り、新しい形式へ写し、件数と内容の照合が通って初めて使えるようになる。以前の形式のデータは変わらない', async ({ device: mk }) => {
  const legacy = await seedLegacy(mk);
  const before = await rawAll(LEGACY_COLLS);
  const n = legacyCounts(legacy);
  const A = await mk('A');
  const a = await A.open();
  await signIn(a, 'owner@example.com', { expectPhase: 'needs-migration' });
  const panel = await phaseText(a);
  ok(panel.includes(`案件 ${n.projects} 件`) && panel.includes(`スタッフ ${n.staff} 件`), `移行前の件数の表示: ${panel.replace(/\s+/g, ' ')}`);
  eq(names((await server('v3')).projects), [], '移行するまで、新しい置き場所に案件が無いこと');
  eq(await shownSpace(a), 'none', '移行するまで、共有データは表示されないこと');
  const file = await migrate(a);

  // 1. 操作した端末に保存されたバックアップ（このアプリの「バックアップから復元」で読める形）
  eq([file.projects.length, file.staff.length, file.venues.length], [n.projects, n.staff, n.venues], '端末に保存されたバックアップの件数');
  // 2. 新しい形式の内容が、移行元と 1 件ずつ一致する（並び順も同じ）
  const s3 = await server('v3'), s2 = await server('legacy');
  for (const key of ['staff', 'venues', 'contents', 'partTypes', 'composites']) {
    eq(s3[key].length, n[key], `${key} の件数`);
    same(s3[key].map(strip), s2[key], `${key} の内容`);
  }
  same(byId(s3.projects.map(strip)), byId(s2.projects.map(strip)), '案件の内容');
  // 3. 以前の形式のデータは、1 件も変わっていない
  same(await rawAll(LEGACY_COLLS), before, '以前の形式のデータ（変わっていないこと）');
  // 4. 共有側の移行前バックアップ（以前の形式のドキュメントをそのまま写したもの）
  const backups = await admin.docs(`${T}/wsBackups`);
  eq(backups.length, 1 + legacy.workshopData.length + n.projects, 'バックアップの件数（目録 1 ＋ マスタの種類 ＋ 案件）');
  for (const d of legacy.workshopData) same(backups.find((b) => b.id.endsWith(`__data__${d.id}`))?.body.doc, d.body, `バックアップ（${d.id}）`);
  for (const d of legacy.workshopProjects) same(backups.find((b) => b.id.endsWith(`__project__${d.id}`))?.body.doc, d.body, `バックアップ（案件 ${d.id}）`);
  // 5. 「移行済み」の印と、件数表の記録
  const meta = await admin.get(`${T}/wsMeta/state`);
  eq([meta.status, meta.formatVersion, meta.source, meta.report.ok, meta.attempt], ['done', 1, 'legacy', true, 1], '形式の情報');
  ok(meta.report.rows.every((r) => r.match && r.source === r.target), `件数表の記録: ${JSON.stringify(meta.report.rows)}`);
  // 6. 画面に移行後のデータが出ている。データ画面に件数表が出ている
  eq((await projectRows(a)).sort(), names(s2.projects), 'A の案件一覧');
  eq((await staffNames(a)).sort(), names(s2.staff), 'A のスタッフ');
  await tab(a, 'データ');
  eq(await a.locator('[data-testid="migration-report"]').getAttribute('data-ok'), '1', 'データ画面の移行の記録');
  // 7. ほかの端末は、移行の案内なしでそのまま使える（再実行されない）
  const B = await mk('B');
  const b = await B.open();
  await signIn(b, 'b@example.com');
  eq((await until(() => projectRows(b), (r) => r.length === n.projects)).sort(), names(s2.projects), 'B の案件一覧');
  eq((await admin.get(`${T}/wsMeta/state`)).attempt, 1, '移行が再実行されていないこと');
}, V3);

add('M12', '移行の途中で書き込みが拒否されたら「移行済み」にならず、どの端末も移行先を使わない。やり直すと完了し、データもバックアップも重複しない', async ({ device: mk }) => {
  const legacy = await seedLegacy(mk);
  const before = await rawAll(LEGACY_COLLS);
  const n = legacyCounts(legacy);
  await admin.loadRules('e2e/sync/rules/deny-project-writes.rules');      // 案件の新しい置き場所にだけ書けない
  const A = await mk('A');
  const a = await A.open();
  await signIn(a, 'owner@example.com', { expectPhase: 'needs-migration' });
  await a.locator('[data-testid="migrate"]').click();
  const err = await a.locator('[data-testid="shared-error"]').innerText({ timeout: 40000 });
  ok(err.includes('完了できませんでした') && err.includes('権限'), `失敗の表示: ${err}`);
  eq(await shownSpace(a), 'none', '失敗後も、共有データは表示されないこと');
  let meta = await admin.get(`${T}/wsMeta/state`);
  eq([meta.status, meta.attempt], ['failed', 1], '形式の情報（「移行済み」になっていないこと）');
  let s3 = await server('v3');
  eq([s3.staff.length, s3.projects.length], [n.staff, 0], '途中まで書かれた状態（スタッフは書かれ、案件は書かれていない）');
  same(await rawAll(LEGACY_COLLS), before, '以前の形式のデータ（失敗しても変わっていないこと）');
  // ほかの端末も、印が無いので移行先を使わない
  const B = await mk('B');
  const b = await B.open();
  await signIn(b, 'b@example.com', { expectPhase: 'needs-migration' });
  ok((await phaseText(b)).includes('完了していません'), `B の表示: ${(await phaseText(b)).replace(/\s+/g, ' ')}`);
  // 原因を取り除いて、やり直す
  await admin.loadRules('firestore.rules');
  ok((await a.locator('[data-testid="migrate"]').innerText()).includes('やり直す'), 'やり直しのボタン');
  await migrate(a);
  await waitShared(b, 20000);                                             // B は、完了すると自動で切り替わる
  s3 = await server('v3');
  eq([s3.staff.length, s3.venues.length, s3.contents.length, s3.partTypes.length, s3.composites.length, s3.projects.length],
    [n.staff, n.venues, n.contents, n.partTypes, n.composites, n.projects], '件数（やり直しても重複していないこと）');
  same(byId(s3.projects.map(strip)), byId((await server('legacy')).projects.map(strip)), '案件の内容');
  meta = await admin.get(`${T}/wsMeta/state`);
  eq([meta.status, meta.attempt, meta.report.ok], ['done', 2, true], '形式の情報（2 回目で完了）');
  eq((await admin.docs(`${T}/wsBackups`)).length, 1 + legacy.workshopData.length + n.projects, 'バックアップ（やり直しても増えないこと）');
  same(await rawAll(LEGACY_COLLS), before, '以前の形式のデータ');
  eq((await until(() => projectRows(b), (r) => r.length === n.projects)).length, n.projects, 'B の案件一覧');
}, V3);

add('M13', 'メンバー制のルールでは、移行できるのは管理者だけ。メンバーの画面は、管理者の移行が終わると自動で使えるようになる', async ({ device: mk }) => {
  const legacy = await seedLegacy(mk, 'firestore.v3.rules');
  const before = await rawAll(LEGACY_COLLS);
  await roster({ 'owner@example.com': 'owner', 'member@example.com': 'member' });
  const M = await mk('M');
  const m = await M.open();
  await signIn(m, 'member@example.com', { expectPhase: 'needs-migration' });
  eq(await m.locator('[data-testid="migrate"]').count(), 0, 'メンバーには、移行のボタンが出ないこと');
  ok((await phaseText(m)).includes('管理者'), 'メンバーへの案内');
  const O = await mk('O');
  const o = await O.open();
  await signIn(o, 'owner@example.com', { expectPhase: 'needs-migration' });
  await migrate(o);
  await waitShared(m, 20000);
  eq((await until(() => projectRows(m), (r) => r.length === legacy.workshopProjects.length)).length, legacy.workshopProjects.length, 'メンバーの案件一覧');
  same(await rawAll(LEGACY_COLLS), before, '以前の形式のデータ');
  eq((await admin.get(`${T}/wsMeta/state`)).status, 'done', '形式の情報');
}, MEMBER_RULES);

add('M14', '「移行せず、空の状態から始める」を選ぶと、以前の形式のデータには触れずに、空の共有データで始まる', async ({ device: mk }) => {
  await seedLegacy(mk);
  const before = await rawAll(LEGACY_COLLS);
  const A = await mk('A');
  const a = await A.open();
  await signIn(a, 'owner@example.com', { expectPhase: 'needs-migration' });
  await a.locator('[data-testid="start-fresh"]').click();
  await waitShared(a);
  ok(A.dialogs.some((t) => t.includes('空の状態から')), '確認が出ること');
  const s3 = await server('v3');
  eq([s3.projects.length, s3.staff.length, s3.venues.length], [0, 0, 0], '共有データは空');
  ok(s3.partTypes.length >= 10 && s3.partTypes.every((p) => p.unitCost === 0), 'パーツは初期値');
  eq((await admin.get(`${T}/wsMeta/state`)).source, 'fresh-skip-legacy', '形式の情報');
  same(await rawAll(LEGACY_COLLS), before, '以前の形式のデータ（変わっていないこと）');
  eq((await admin.docs(`${T}/wsBackups`)).length, 0, 'バックアップは作られない（移行していないため）');
}, V3);

add('M15', '新しいチーム（データなし）: ログインしただけでは共有側に何も書き込まれない。管理者が「使い始める」を押すと用意され、待っていたメンバーの画面も切り替わる', async ({ device: mk }) => {
  await roster({ 'owner@example.com': 'owner', 'member@example.com': 'member' });
  const M = await mk('M');
  const m = await M.open();
  await signIn(m, 'member@example.com', { expectPhase: 'needs-init' });
  eq(await m.locator('[data-testid="init-shared"]').count(), 0, 'メンバーには「使い始める」のボタンが出ないこと');
  const O = await mk('O');
  const o = await O.open();
  await signIn(o, 'owner@example.com', { expectPhase: 'needs-init' });
  await sleep(1500);
  eq(Object.values(await rawAll(V3_COLLS)).flat().length, 0, '管理者がログインしただけでは、共有側に 1 件も書き込まれていないこと');
  await o.locator('[data-testid="init-shared"]').click();
  await waitShared(o);
  await waitShared(m, 20000);
  const meta = await admin.get(`${T}/wsMeta/state`);
  eq([meta.status, meta.source, meta.formatVersion], ['done', 'fresh', 1], '形式の情報');
  ok((await server('v3')).partTypes.length >= 10, 'パーツの初期値');
  await createProject(o, '管理者が作った案件');
  eq(await until(() => projectRows(m), (r) => r[0] === '管理者が作った案件'), ['管理者が作った案件'], 'メンバーの案件一覧');
}, MEMBER_RULES);

add('M16', '以前の形式のデータがあるチーム: ログインしただけでは、以前の形式にも新しい形式にも 1 件も書き込まれない（現在のルール）', async ({ device: mk }) => {
  await seedLegacy(mk);
  const before = await rawAll([...LEGACY_COLLS, ...V3_COLLS]);
  const A = await mk('A');
  const a = await A.open();
  await signIn(a, 'someone@example.com', { expectPhase: 'needs-migration' });
  await tab(a, 'データ');
  await tab(a, '案件');
  await sleep(2500);
  same(await rawAll([...LEGACY_COLLS, ...V3_COLLS]), before, '共有側のデータ（変わっていないこと）');
  eq((await admin.docs(`${T}/members`)).length, 0, '名簿にも何も書かれていないこと');
}, CURRENT_RULES);

// ══ C. 古いアプリとの互換性（条件 C） ═══════════════════════════════════
/**
 * Version 2 のアプリで、共有データを書き換える操作をひととおり行う。
 * 書き込みが拒否される状況（メンバー制のルール）では、Version 2 の画面は作ったばかりの案件を消すなど不安定になるので、
 * 個々の操作ができなくても先へ進む（確かめたいのは「何をしても、共有データが変わらないこと」）。
 */
async function useOldApp(mk, email) {
  const app = await legacyApp();
  const L = await mk('V2', app.url);
  const l = await L.open();
  l.setDefaultTimeout(4000);
  const done = [];
  const step = async (label, fn) => { try { await fn(); done.push(label); } catch { /* この操作はできなかった */ } };
  await step('未ログインでサンプル読込', () => loadSample(l));            // 古いデータを持った端末
  await signIn(l, email);                                                 // そのままログイン（V2 は、端末のデータを共有へ書き込む）
  await sleep(2500);
  await step('スタッフ追加', () => addStaff(l, 'V2 で追加したスタッフ', 999));
  await step('案件作成', () => createProject(l, 'V2 で作った案件'));
  await sleep(1800);
  await step('案件削除', () => deleteProject(l, 'V2 で作った案件'));
  await sleep(1500);
  await step('ログイン中のサンプル読込', () => loadSample(l));            // V2 では共有データを丸ごと置き換える操作
  await sleep(2500);
  L.errors.length = 0;                                                    // 古いアプリ自身のエラーは、この確認の対象外
  return done;
}
async function migratedTeam(mk, rules) {
  await seedLegacy(mk, rules);
  const A = await mk('A');
  const a = await A.open();
  await signIn(a, 'owner@example.com', { expectPhase: 'needs-migration' });
  await migrate(a);
  await createProject(a, 'V3 で作った案件');
  await addStaff(a, 'V3 のスタッフ', 1500);
  await until(() => server('v3'), (s) => s.projects.some((p) => p.name === 'V3 で作った案件') && s.staff.some((x) => x.hourlyRate === 1500));
  await until(() => syncLabel(a), (t) => t.includes('保存済み'));
  await sleep(800);
  return { A, a };
}

add('C11', '移行後に古いアプリ（Version 2）を使っても、新しい形式の共有データは 1 件も変わらない（現在のルール）', async ({ device: mk }) => {
  const { a } = await migratedTeam(mk, 'firestore.rules');
  const v3Before = await rawAll(V3_COLLS);
  const legacyBefore = await rawAll(LEGACY_COLLS);
  const rows = (await projectRows(a)).sort();
  const done = await useOldApp(mk, 'old@example.com');
  eq(done.length, 5, `Version 2 での操作がすべて行えたこと: ${done.join('、')}`);
  ok(canon(await rawAll(LEGACY_COLLS)) !== canon(legacyBefore), 'Version 2 の操作が、以前の形式の置き場所には届いていること（テストが空振りしていないことの確認）');
  same(await rawAll(V3_COLLS), v3Before, '新しい形式の共有データ（1 件も変わっていないこと）');
  eq((await projectRows(a)).sort(), rows, 'Version 3 の画面の案件一覧');
  ok((await staffNames(a)).includes('V3 のスタッフ') && !(await staffNames(a)).includes('V2 で追加したスタッフ'), 'Version 3 の画面のスタッフ');
}, CURRENT_RULES);

add('C12', 'メンバー制のルールでは、古いアプリ（Version 2）からは、以前の形式の置き場所にも書けない（新しい形式も変わらない）', async ({ device: mk }) => {
  await roster({ 'owner@example.com': 'owner', 'old@example.com': 'member' });
  const { a } = await migratedTeam(mk, 'firestore.v3.rules');
  const v3Before = await rawAll(V3_COLLS);
  const legacyBefore = await rawAll(LEGACY_COLLS);
  const done = await useOldApp(mk, 'old@example.com');     // 名簿にあるメンバーが、古いアプリを使い続けていた場合
  ok(done.includes('未ログインでサンプル読込') && done.length >= 2, `Version 2 での操作: ${done.join('、')}`);
  same(await rawAll(LEGACY_COLLS), legacyBefore, '以前の形式のデータ（古いアプリからも変わらないこと）');
  same(await rawAll(V3_COLLS), v3Before, '新しい形式の共有データ（1 件も変わっていないこと）');
  ok((await staffNames(a)).includes('V3 のスタッフ'), 'Version 3 の画面');
}, MEMBER_RULES);

add('C13', '古いアプリ（Version 2・旧シフトアプリ）のコードは、新しい形式の置き場所の名前を参照していない', async () => {
  const pattern = [...COLLS.app, COLLS.meta, COLLS.backups].join('|');
  const grep = (ref, dir) => spawnSync('git', ['grep', '-l', '-E', pattern, ref, '--', dir], { cwd: ROOT, encoding: 'utf8' });
  const v2 = grep('9daa441199ff493bc3cd048b074c24c02bb9e777', 'src');
  ok(v2.status === 1, `Version 2 のコードに参照があります: ${v2.stdout || v2.stderr}`);
  const arch = spawnSync('grep', ['-rlE', pattern, 'archive'], { cwd: ROOT, encoding: 'utf8' });
  ok(arch.status === 1, `旧シフトアプリ（archive）のコードに参照があります: ${arch.stdout}`);
  // 旧シフトアプリの、最後の版（本番移行＝PR #106 のマージの直前の `main`。Vercel の、前の本番のデプロイ＝戻し先）。
  // 本番移行の前は、`origin/main` を見ていた。本番移行のあとの `main` は、このアプリなので、旧シフトアプリの最後の commit を、名指しで見る
  // （履歴を持っていない環境＝浅い複製では、この確認を省く）
  const OLD_APP = 'efffa80099230f3ab84c925b7149b0f5a96c4a2a';
  if (spawnSync('git', ['cat-file', '-e', `${OLD_APP}^{commit}`], { cwd: ROOT }).status === 0) {
    const old = grep(OLD_APP, 'src');
    ok(old.status === 1, `旧シフトアプリの最後の版（本番移行の直前の main）のコードに参照があります: ${old.stdout || old.stderr}`);
  }
}, V3);

// ══ A. メンバー制の画面側（条件 A） ════════════════════════════════════
async function teamWithData(mk) {
  await roster({ 'owner@example.com': 'owner', 'member@example.com': 'member', 'member2@example.com': 'member' });
  const O = await mk('O');
  const o = await O.open();
  await signIn(o, 'owner@example.com');
  await createProject(o, '共有の案件');
  await addStaff(o, '山田', 1200);
  await until(() => server('v3'), (s) => s.projects.length === 1 && s.staff[0]?.hourlyRate === 1200);
  return { O, o };
}
const SHARED_KEYS = /wsStaff|wsVenues|wsContents|wsPartTypes|wsComposites|wsProjects|wsBackups/;

add('A11', '名簿に無いアカウント・メール未確認のアカウントでログインすると「登録されていません」と表示され、共有データは読み込まれない', async ({ device: mk }) => {
  await teamWithData(mk);
  const before = await rawAll(V3_COLLS);
  const X = await mk('X');
  const x = await X.open();
  await signIn(x, 'stranger@example.com', { expectPhase: 'unregistered' });
  const text = await phaseText(x);
  ok(text.includes('stranger@example.com') && text.includes('登録されていません'), `未登録の表示: ${text.replace(/\s+/g, ' ')}`);
  eq(await shownSpace(x), 'none', '共有データが表示されていないこと');
  eq(await x.locator('.grid').count(), 0, '一覧が出ていないこと');
  eq(await hasTab(x, 'メンバー'), false, 'メンバー画面が出ないこと');
  ok(!SHARED_KEYS.test(await cachedKeys(x)), '端末内に共有データの控えが無いこと');
  // 「この端末だけのデータ」は使える。そこで何をしても共有データは変わらない
  await x.getByRole('button', { name: '「この端末だけのデータ」を表示する' }).click();
  eq(await shownSpace(x), 'local', 'この端末だけのデータに切り替わること');
  await loadSample(x);
  await createProject(x, '未登録の人の案件');
  await sleep(2000);
  same(await rawAll(V3_COLLS), before, '共有データ（変わっていないこと）');
  // 名簿にあっても、メールアドレスが未確認のアカウントは通さない
  await admin.set(`${T}/members/unverified@example.com`, { role: 'member', addedAt: 1, addedBy: 'test' });
  const U = await mk('U');
  const u = await U.open();
  await signIn(u, 'unverified@example.com', { verified: false, expectPhase: 'unregistered' });
  eq(await shownSpace(u), 'none', 'メール未確認のアカウントにも表示されないこと');
}, MEMBER_RULES);

add('A12', '同じ端末でアカウントを切り替えると、前のアカウントの共有データは、画面にも端末内の控えにも残らない', async ({ device: mk }) => {
  await teamWithData(mk);
  const D = await mk('D');
  const d = await D.open();
  await signIn(d, 'member@example.com');
  eq(await until(() => projectRows(d), (r) => r.length === 1), ['共有の案件'], 'メンバーの画面');
  ok(SHARED_KEYS.test(await until(() => cachedKeys(d), (k) => SHARED_KEYS.test(k))), 'ログイン中は、端末内に控えがあること（テストが空振りしていないことの確認）');
  await signOutUi(d);
  await d.waitForSelector('.auth-user', { state: 'detached' });
  eq(await shownSpace(d), 'local', 'ログアウト後は「この端末だけのデータ」');
  eq(await projectRows(d), [], 'ログアウト後の案件一覧（共有の案件が残っていないこと）');
  ok(!SHARED_KEYS.test(await until(() => cachedKeys(d), (k) => !SHARED_KEYS.test(k))), 'ログアウト後、端末内に共有データの控えが残っていないこと');
  await signIn(d, 'stranger@example.com', { expectPhase: 'unregistered' });
  eq(await d.locator('.grid').count(), 0, '未登録のアカウントに、前の人のデータが見えないこと');
  ok(!SHARED_KEYS.test(await cachedKeys(d)), '未登録のアカウントでログインした後も、控えが無いこと');
  await signOut(d);
  await signIn(d, 'member2@example.com');     // 別のメンバーに切り替えても、正しく読み直される
  eq(await until(() => projectRows(d), (r) => r.length === 1), ['共有の案件'], '別のメンバーの画面');
  eq(D.errors, [], 'ブラウザのエラーが無いこと');
}, MEMBER_RULES);

add('A13', '未送信の変更は、ログアウト時に確認が出て破棄され、別のアカウントの名前で送られることはない', async ({ device: mk }) => {
  await teamWithData(mk);
  const D = await mk('D');
  const d = await D.open();
  await signIn(d, 'member@example.com');
  await until(() => staffNames(d), (n) => n[0] === '山田');
  const writer = (await server('v3')).staff[0].updatedBy.uid;             // 最後に書いた人（管理者）
  await D.offline(true);
  await setStaffRate(d, '山田', 1999);
  await until(() => syncLabel(d), (t) => t.includes('未送信'));
  D.accept = false;                           // 確認で「キャンセル」→ ログアウトしない
  await signOutUi(d);
  await sleep(800);
  ok(D.dialogs.some((t) => t.includes('送れていない変更が 1 件')), `未送信の確認: ${JSON.stringify(D.dialogs)}`);
  eq(await d.locator('.auth-user').count(), 1, 'キャンセルするとログアウトしないこと');
  D.accept = true;                            // 「OK」→ 破棄してログアウト
  await signOutUi(d);
  await d.waitForSelector('.auth-user', { state: 'detached' });
  await sleep(500);
  await D.offline(false);
  await signIn(d, 'member2@example.com');
  await sleep(4000);
  const s = (await server('v3')).staff[0];
  eq([s.hourlyRate, s.updatedBy.uid], [1200, writer], 'サーバーのスタッフ（前の人の未送信の変更が、別の人の名前で送られていないこと）');
  await signOut(d);
  await signIn(d, 'member@example.com');      // 元の人が入り直しても、破棄した変更は送られない
  await sleep(3000);
  eq((await server('v3')).staff[0].hourlyRate, 1200, 'サーバーの時給（破棄した変更が、あとから送られないこと）');
}, MEMBER_RULES);

add('A14', '名簿から外されたメンバーは、開いたままの画面からも書けなくなり、その旨が表示される', async ({ device: mk }) => {
  const { o } = await teamWithData(mk);
  const L = await mk('L');
  const l = await L.open();
  await signIn(l, 'member@example.com');
  await until(() => staffNames(l), (n) => n[0] === '山田');
  await openMembers(o);
  await o.locator('[data-testid="members"] tr[data-email="member@example.com"] button').click();
  await until(() => admin.get(`${T}/members/member@example.com`), (m) => m === null);
  ok((await memberRows(o)).every((r) => !r.startsWith('member@example.com')), '名簿の画面から消えること');
  await setStaffRate(l, '山田', 1888);        // 外された人が、開いたままの画面で編集する
  await waitPhase(l, 'unregistered', 20000);
  ok((await notices(l)).some((t) => t.includes('権限')), `権限が無い旨の表示: ${JSON.stringify(await notices(l))}`);
  eq((await server('v3')).staff[0].hourlyRate, 1200, 'サーバーの時給（変わっていないこと）');
  ok(!SHARED_KEYS.test(await until(() => cachedKeys(l), (k) => !SHARED_KEYS.test(k))), '外された人の端末に、共有データの控えが残らないこと');
}, MEMBER_RULES);

add('A15', 'メンバー画面: 名簿を変更できるのは管理者だけ。メールアドレスは小文字で登録され、大文字まじりでログインしても通る。最後の管理者は外せない', async ({ device: mk }) => {
  await roster({ 'owner@example.com': 'owner' });
  const O = await mk('O');
  const o = await O.open();
  await signIn(o, 'owner@example.com');
  await openMembers(o);
  eq(await o.locator('[data-testid="rules-state"]').getAttribute('data-enforced'), '1', 'メンバー制の表示（適用中）');
  await addMember(o, '  New.Member@Example.COM ');
  await until(() => memberRows(o), (r) => r.length === 2);
  eq(await memberRows(o), ['owner@example.com=owner', 'new.member@example.com=member'], '名簿（小文字で登録されること）');
  eq((await admin.get(`${T}/members/new.member@example.com`))?.role, 'member', 'サーバーの名簿（小文字の名前）');
  eq(await admin.get(`${T}/members/New.Member@Example.COM`), null, '大文字まじりの名前では登録されていないこと');
  await addMember(o, 'メールではない文字');
  ok((await until(() => membersError(o), (t) => !!t)).includes('形式'), '形式が正しくないメールアドレスは登録できないこと');
  // 最後の管理者は、外すことも、メンバーに下げることもできない
  await o.locator('[data-testid="members"] tr[data-email="owner@example.com"] button').click();
  ok((await until(() => membersError(o), (t) => t.includes('管理者'))).includes('1 人もいなくなる'), '最後の管理者は外せないこと');
  await o.locator('[data-testid="members"] tr[data-email="owner@example.com"] select').selectOption('member');
  ok((await until(() => membersError(o), (t) => t.includes('管理者'))).includes('1 人もいなくなる'), '最後の管理者はメンバーに下げられないこと');
  eq((await admin.get(`${T}/members/owner@example.com`))?.role, 'owner', 'サーバーの名簿（管理者のまま）');
  // 登録された人は、大文字まじりのメールアドレスでログインしても使える。メンバーには名簿の画面が出ない
  const N = await mk('N');
  let n = await N.open();
  await signIn(n, 'New.Member@Example.COM');
  eq(await hasTab(n, 'メンバー'), false, 'メンバーには、メンバー画面が出ないこと');
  await createProject(n, '新メンバーの案件');
  eq(await until(() => projectRows(o), (r) => r[0] === '新メンバーの案件'), ['新メンバーの案件'], '管理者の画面に届くこと');
  // 管理者に上げると、名簿を扱えるようになる
  await openMembers(o);
  await o.locator('[data-testid="members"] tr[data-email="new.member@example.com"] select').selectOption('owner');
  await until(() => admin.get(`${T}/members/new.member@example.com`), (m) => m?.role === 'owner');
  await n.close();
  n = await reopen(N);
  eq(await until(() => hasTab(n, 'メンバー')), true, '管理者に上げると、メンバー画面が出ること');
}, MEMBER_RULES);

add('A16', '現在のルール（メンバー制 未適用）では、その旨が表示され、名簿を先に準備できる。ルールを切り替えると、名簿の人だけが使える', async ({ device: mk }) => {
  const A = await mk('A');
  let a = await A.open();
  await signIn(a, 'admin@example.com');
  ok((await a.locator('[data-testid="space"]').innerText()).includes('未適用'), '画面上部に「メンバー制 未適用」と出ること');
  await createProject(a, '切り替え前の案件');
  await openMembers(a);
  eq(await a.locator('[data-testid="rules-state"]').getAttribute('data-enforced'), '0', 'メンバー画面の表示（未適用）');
  await a.locator('[data-testid="member-self-owner"]').click();
  await until(() => memberRows(a), (r) => r.length === 1);
  eq(await memberRows(a), ['admin@example.com=owner'], '自分を最初の管理者として登録');
  await addMember(a, 'member@example.com');
  await until(() => memberRows(a), (r) => r.length === 2);
  await until(() => server('v3'), (s) => s.projects.length === 1);
  // ここでルールを切り替える（実環境では、Firebase へのルールのデプロイにあたる）
  await admin.loadRules('firestore.v3.rules');
  await a.close();
  a = await reopen(A);
  // 閉じる直前の入力（案件名）が送信前だった場合は、開き直したあとに送り直される。内容がそろうまで待つ
  eq(await until(() => projectRows(a), (r) => r[0] === '切り替え前の案件', 10000), ['切り替え前の案件'], '管理者は、切り替え後もそのまま使える');
  ok(!(await a.locator('[data-testid="space"]').innerText()).includes('未適用'), '「未適用」の表示が消えること');
  const M = await mk('M');
  const m = await M.open();
  await signIn(m, 'member@example.com');
  eq(await until(() => projectRows(m), (r) => r.length === 1), ['切り替え前の案件'], '名簿にあるメンバーは使える');
  const X = await mk('X');
  const x = await X.open();
  await signIn(x, 'stranger@example.com', { expectPhase: 'unregistered' });
}, CURRENT_RULES);

// ══ D. 圏外・競合・書き込みが拒否されたときの表示（条件 D） ════════════════════
add('D11', 'サーバーにつながらない状態で開き直しても、最後に受信した共有データが見え、未送信の変更は残って、つながると送られる', async ({ device: mk }) => {
  const A = await mk('A');
  let a = await A.open();
  await signIn(a, 'a@example.com');
  await addStaff(a, '山田', 1200);
  await createProject(a, '圏外の確認');
  await until(() => server('v3'), (s) => s.staff[0]?.hourlyRate === 1200 && s.projects.length === 1);
  await until(() => syncLabel(a), (t) => t.includes('保存済み'));
  await A.block(true);                        // ここから、Firestore との通信がすべて失敗する
  await a.close();
  a = await reopen(A, 40000);                 // つながらないまま開く → 前回の確認結果と、端末内の控えで表示される
  eq(await projectRows(a), ['圏外の確認'], 'つながらない状態での案件一覧');
  await setStaffRate(a, '山田', 1300);
  await sleep(1500);
  eq((await server('v3')).staff[0].hourlyRate, 1200, 'サーバーの時給（まだ届いていないこと）');
  ok((await until(() => syncLabel(a), (t) => t.includes('未送信'), 15000)).includes('未送信'), `未送信の表示: ${await syncLabel(a)}`);
  await a.close();
  a = await reopen(A, 40000);                 // もう一度開き直しても、未送信の変更が残っている
  eq(await staffRate(a, '山田'), '1300', '開き直した後の画面の時給（未送信の変更が残っていること）');
  eq((await server('v3')).staff[0].hourlyRate, 1200, 'サーバーの時給（まだ届いていないこと）');
  await A.block(false);
  eq((await until(() => server('v3'), (s) => s.staff[0].hourlyRate === 1300, 90000)).staff[0].hourlyRate, 1300, 'つながった後のサーバーの時給');
  ok((await until(() => syncLabel(a), (t) => t.includes('保存済み'), 20000)).includes('保存済み'), `つながった後の表示: ${await syncLabel(a)}`);
}, V3);

add('D12', '書き込みが権限不足で拒否されたときは、表示が出て、画面は共有の内容に戻る。案件の変更は控えとして端末に残る', async ({ device: mk }) => {
  const A = await mk('A');
  const a = await A.open();
  await signIn(a, 'a@example.com');
  await addStaff(a, '山田', 1200);
  await createProject(a, '権限の確認');
  await until(() => server('v3'), (s) => s.staff[0]?.hourlyRate === 1200 && s.projects.length === 1);
  await until(() => syncLabel(a), (t) => t.includes('保存済み'));
  await admin.loadRules('e2e/sync/rules/deny-app-writes.rules');          // スタッフと案件に書けなくなる
  await setStaffRate(a, '山田', 1700);
  const n1 = await until(() => notices(a), (xs) => xs.some((t) => t.includes('権限')), 12000);
  ok(n1.some((t) => t.includes('スタッフ「山田」') && t.includes('権限')), `スタッフの変更が拒否された表示: ${JSON.stringify(n1)}`);
  await waitShared(a);
  eq(await until(() => staffRate(a, '山田'), (v) => v === '1200'), '1200', '画面の時給（共有の内容に戻ること）');
  eq((await server('v3')).staff[0].hourlyRate, 1200, 'サーバーの時給');
  await openProject(a, '権限の確認');
  await kv(a, 'メモ').fill('拒否されるメモ');
  const n2 = await until(() => notices(a), (xs) => xs.some((t) => t.includes('案件「権限の確認」') && t.includes('控え')), 12000);
  ok(n2.some((t) => t.includes('権限') && t.includes('権限の確認（控え）')), `案件の変更が拒否された表示: ${JSON.stringify(n2)}`);
  eq((await server('v3')).projects[0].memo, '', 'サーバーの案件（変わっていないこと）');
  await waitShared(a);
  await space(a, 'local');
  ok((await projectRows(a)).includes('権限の確認（控え）'), `端末に残った控え: ${JSON.stringify(await projectRows(a))}`);
  await openProject(a, '権限の確認（控え）');
  eq(await kv(a, 'メモ').inputValue(), '拒否されるメモ', '控えの内容（編集していた内容が残っていること）');
}, V3);

add('D13', '書き込みがその他の理由（1 件あたりの大きさの上限超え）で失敗したときも、表示が出て、控えが残る', async ({ device: mk }) => {
  const A = await mk('A');
  const a = await A.open();
  await signIn(a, 'a@example.com');
  await createProject(a, '大きすぎる案件');
  await until(() => server('v3'), (s) => s.projects.length === 1);
  await openProject(a, '大きすぎる案件');
  const big = 'あ'.repeat(400000);            // 1 件 1 MB の上限を超える（日本語は 1 文字 3 バイト）
  await kv(a, 'メモ').fill(big);
  const ns = await until(() => notices(a), (xs) => xs.some((t) => t.includes('保存できませんでした')), 20000);
  ok(ns.some((t) => t.includes('案件「大きすぎる案件」') && t.includes('保存できませんでした') && t.includes('控え')), `失敗の表示: ${JSON.stringify(ns.map((t) => t.slice(0, 120)))}`);
  eq((await server('v3')).projects[0].memo, '', 'サーバーの案件（変わっていないこと）');
  await space(a, 'local');
  ok((await projectRows(a)).includes('大きすぎる案件（控え）'), '端末に残った控え');
}, V3);

/** サンプルの案件「ikyu」（スタッフ配置・レイアウト入り）を共有データへコピーして、2 台で開く */
async function sharedSampleProject(mk) {
  const A = await mk('A'), B = await mk('B');
  const a = await A.open();
  await signIn(a, 'a@example.com');
  await loadSample(a);
  await copyProject(a, 'ikyu');
  await until(() => server('v3'), (s) => s.projects.length === 1 && s.staff.length === 3);
  await space(a, 'shared');
  const b = await B.open();
  await signIn(b, 'b@example.com');
  await until(() => projectRows(b), (r) => r.length === 1);
  await openProject(a, 'ikyu');
  await openProject(b, 'ikyu');
  return { A, B, a, b, p0: (await server('v3')).projects[0] };
}

add('D14', '同じ案件で、一方がスタッフ配置、他方がレイアウトを同時に編集しても、両方の変更が残る', async ({ device: mk }) => {
  const { a, b, p0 } = await sharedSampleProject(mk);
  await sheet(a, 'スタッフ配置');
  await sheet(b, 'レイアウト');
  await Promise.all([
    a.locator('.matrix__cell:not(.is-on) button').first().click(),
    b.getByRole('button', { name: '椅子（制作席）を増やす' }).click(),
  ]);
  const p = await until(async () => (await server('v3')).projects[0], (x) => x.assignments.length === p0.assignments.length + 1 && countOf(x, 'pt-chair') === countOf(p0, 'pt-chair') + 1, 8000);
  eq([p.assignments.length, countOf(p, 'pt-chair')], [p0.assignments.length + 1, countOf(p0, 'pt-chair') + 1], 'サーバーの案件（配置 ＋1 と 椅子 ＋1 の両方）');
  await sheet(a, 'レイアウト');
  eq(await until(() => partCount(a, 'pt-chair'), (n) => n === countOf(p, 'pt-chair')), countOf(p, 'pt-chair'), 'A の画面の椅子の数');
  await sheet(b, 'スタッフ配置');
  eq(await until(() => b.locator('.matrix__cell.is-on').count(), (n) => n === p.assignments.length), p.assignments.length, 'B の画面の配置の数');
}, V3);

add('D15', '同じ案件のレイアウトを 2 人が同時に編集すると、残るのは、片方の図だけ（どの端末も同じ図になる。残らなかったほうの扱い＝知らせと控えは、F1）', async ({ device: mk }) => {
  const { a, b, p0 } = await sharedSampleProject(mk);
  await sheet(a, 'レイアウト');
  await sheet(b, 'レイアウト');
  await Promise.all([
    a.getByRole('button', { name: '椅子（制作席）を増やす' }).click(),
    b.getByRole('button', { name: 'バナースタンドを増やす' }).click(),
  ]);
  await sleep(5000);
  const p = (await server('v3')).projects[0];
  const dChair = countOf(p, 'pt-chair') - countOf(p0, 'pt-chair'), dBanner = countOf(p, 'pt-banner') - countOf(p0, 'pt-banner');
  eq(dChair + dBanner, 1, `残った変更は片方だけ（椅子 ${dChair}／バナー ${dBanner}）`);
  eq([await partCount(a, 'pt-chair'), await partCount(a, 'pt-banner')], [countOf(p, 'pt-chair'), countOf(p, 'pt-banner')], 'A の画面がサーバーと同じ');
  eq([await partCount(b, 'pt-chair'), await partCount(b, 'pt-banner')], [countOf(p, 'pt-chair'), countOf(p, 'pt-banner')], 'B の画面がサーバーと同じ');
}, V3);

add('D16', '入力している最中に、ほかの端末でその案件が削除されても、入力は途切れない。案件は復活せず、表示が出て、入力した内容は控えに残る', async ({ device: mk }) => {
  const A = await mk('A'), B = await mk('B');
  const a = await A.open();
  await signIn(a, 'a@example.com');
  await createProject(a, '入力中に消される案件');
  await until(() => server('v3'), (s) => s.projects.length === 1);
  const b = await B.open();
  await signIn(b, 'b@example.com');
  await until(() => projectRows(b), (r) => r.length === 1);
  await openProject(b, '入力中に消される案件');
  const text = 'abcdefghijklmnopqrstuvwxyz';
  await kv(b, 'メモ').click();
  await Promise.all([
    kv(b, 'メモ').pressSequentially(text, { delay: 140 }),                // 約 3.6 秒かけて入力し続ける
    (async () => { await sleep(1000); await deleteProject(a, '入力中に消される案件'); })(),
  ]);
  const ns = await until(() => notices(b), (xs) => xs.some((t) => t.includes('削除')), 10000);
  ok(ns.some((t) => t.includes('削除') && t.includes('控え')), `削除された旨の表示: ${JSON.stringify(ns)}`);
  eq(names((await server('v3')).projects), [], 'サーバーの案件（復活していないこと）');
  await space(b, 'local');
  await openProject(b, '入力中に消される案件（控え）');
  eq(await kv(b, 'メモ').inputValue(), text, '控えのメモ（入力が 1 文字も欠けていないこと）');
}, V3);

add('D17', '開いているだけ（編集していない）の案件が、ほかの端末で削除されたときは、一覧に戻って、その旨が表示される', async ({ device: mk }) => {
  const A = await mk('A'), B = await mk('B');
  const a = await A.open();
  await signIn(a, 'a@example.com');
  await createProject(a, '見ているだけの案件');
  await until(() => server('v3'), (s) => s.projects.length === 1);
  const b = await B.open();
  await signIn(b, 'b@example.com');
  await until(() => projectRows(b), (r) => r.length === 1);
  await openProject(b, '見ているだけの案件');
  await deleteProject(a, '見ているだけの案件');
  await b.waitForSelector('text=案件一覧');
  ok((await until(() => notices(b), (xs) => xs.length > 0)).some((t) => t.includes('見ているだけの案件') && t.includes('無くなりました')), `表示: ${JSON.stringify(await notices(b))}`);
  eq(names((await server('v3')).projects), [], 'サーバーの案件');
}, V3);

add('D18', '「共有へコピー」「端末へコピー」: 案件が使う会場・スタッフなども一緒に入り、既にあるものは上書きしない。コピー元は変わらない', async ({ device: mk }) => {
  const A = await mk('A');
  const a = await A.open();
  await signIn(a, 'a@example.com');
  await addStaff(a, '既存スタッフ', 1111);
  await until(() => server('v3'), (s) => s.staff.length === 1);
  const parts0 = (await server('v3')).partTypes;
  await loadSample(a);                        // サンプルは「この端末だけのデータ」へ
  eq(await shownSpace(a), 'local', 'サンプル読込後は「この端末だけのデータ」を表示');
  const localRows = await projectRows(a);
  await copyProject(a, 'ikyu');
  // 直前に入力した「既存スタッフ」の名前・時給は、入力が止まってから届く。コピーした分と合わせて、そろうまで待つ
  const s = await until(() => server('v3'), (x) => x.projects.length === 1 && x.staff.length === 4 && x.staff.some((y) => y.name === '既存スタッフ' && y.hourlyRate === 1111), 8000);
  eq(names(s.projects), ['ikyu'], '共有の案件');
  eq(names(s.staff), ['スタッフA（サンプル）', 'スタッフB（サンプル）', 'スタッフC（サンプル）', '既存スタッフ'].sort(), '共有のスタッフ（案件が使う 3 人が追加され、既存の 1 人はそのまま）');
  eq(s.staff.find((x) => x.name === '既存スタッフ').hourlyRate, 1111, '既存スタッフの時給');
  eq([names(s.venues), names(s.contents)], [['ラソラ札幌'], ['フラワーボトル']], '共有の会場・コンテンツ');
  same(s.partTypes.map(strip), parts0.map(strip), '共有のパーツ（サンプルの仮の単価で上書きされていないこと）');
  const p = s.projects[0];
  ok(p.assignments.every((x) => s.staff.some((y) => y.id === x.staffId)) && s.venues[0].id === p.venueId, 'コピーした案件の参照先（スタッフ・会場）が共有側にあること');
  // 共有へのコピーは、共有側に「まだ無い」ことを確かめながら作る。結果の表示は、作り終えたあとに出る
  ok((await until(() => notices(a), (xs) => xs.some((t) => t.includes('コピーしました')), 8000)).some((t) => t.includes('コピーしました') && t.includes('上書きしていません')), `コピーの表示: ${JSON.stringify(await notices(a))}`);
  eq(await projectRows(a), localRows, 'コピー元（この端末だけのデータ）は変わらないこと');
  await copyProject(a, 'ikyu');               // もう一度コピーしても、マスタは増えない
  const s2 = await until(() => server('v3'), (x) => x.projects.length === 2, 8000);
  await until(() => notices(a), (xs) => xs.filter((t) => t.includes('コピーしました')).length === 2, 8000);
  eq([s2.projects.length, s2.staff.length, s2.venues.length, s2.contents.length, s2.partTypes.length], [2, 4, 1, 1, parts0.length], '2 回目のコピー後の件数');
  // 共有 → この端末
  await space(a, 'shared');
  await createProject(a, '共有で作った案件');
  await until(() => server('v3'), (x) => x.projects.length === 3);
  await copyProject(a, '共有で作った案件');
  await space(a, 'local');
  ok((await projectRows(a)).includes('共有で作った案件'), 'この端末にコピーされること');
  eq((await server('v3')).projects.length, 3, '共有の案件数（コピー元は変わらないこと）');
}, V3);

add('D19', '共有データが、このアプリより新しい形式になったら、表示と編集を止める（古い版のアプリで書き換えない）', async ({ device: mk }) => {
  const A = await mk('A');
  const a = await A.open();
  await signIn(a, 'a@example.com');
  await createProject(a, '新しい形式の確認');
  await until(() => server('v3'), (s) => s.projects.length === 1);
  await until(() => syncLabel(a), (t) => t.includes('保存済み'));
  const before = await rawAll(V3_COLLS.filter((c) => c !== 'wsMeta'));
  const meta = await admin.get(`${T}/wsMeta/state`);
  const { id: _id, ...body } = meta;
  await admin.set(`${T}/wsMeta/state`, { ...body, formatVersion: 2 });    // 将来の版のアプリが、形式を上げた想定
  await waitPhase(a, 'too-new');
  eq(await shownSpace(a), 'none', '共有データの表示を止めること');
  ok((await phaseText(a)).includes('新しい版の形式'), '案内の表示');
  const B = await mk('B');
  const b = await B.open();
  await signIn(b, 'b@example.com', { expectPhase: 'too-new' });
  await sleep(1500);
  same(await rawAll(V3_COLLS.filter((c) => c !== 'wsMeta')), before, '共有データ（古い版のアプリが書き換えていないこと）');
}, V3);

add('D20', '同じ端末で 2 つの画面（タブ）を開いていても同期し、片方を入力の直後に閉じても、もう片方が引き継いで送る', async ({ device: mk }) => {
  const A = await mk('A');
  const t1 = await A.open();
  await signIn(t1, 'a@example.com');
  await createProject(t1, 'タブの確認');
  await until(() => server('v3'), (s) => s.projects.length === 1);
  const t2 = await reopen(A);                 // 同じ端末の 2 つ目の画面
  eq(await until(() => projectRows(t2), (r) => r[0] === 'タブの確認'), ['タブの確認'], '2 つ目の画面の一覧');
  await addStaff(t2, '山田', 1200);
  eq(await until(() => staffNames(t1), (n) => n[0] === '山田'), ['山田'], '1 つ目の画面に届くこと');
  await openProject(t1, 'タブの確認');
  await kv(t1, 'メモ').fill('1 つ目の画面で、閉じる直前に入力');
  await t1.close();                           // 待たずに閉じる
  eq((await until(async () => (await server('v3')).projects[0], (p) => p.memo === '1 つ目の画面で、閉じる直前に入力', 30000)).memo, '1 つ目の画面で、閉じる直前に入力', 'サーバーのメモ（残った画面が引き継いで送ること）');
  eq(A.errors, [], 'ブラウザのエラーが無いこと');
}, V3);

add('D21', '送る前に閉じられた変更が端末に残っていても、その間にほかの人が同じ案件を変更していたら、古い内容で上書きしない（表示して、控えに残す）', async ({ device: mk }) => {
  const A = await mk('A'), B = await mk('B');
  let a = await A.open();
  await signIn(a, 'a@example.com');
  await createProject(a, '後から開く案件');
  await until(() => server('v3'), (s) => s.projects[0]?.name === '後から開く案件');
  await until(() => syncLabel(a), (t) => t.includes('保存済み'));
  const b = await B.open();
  await signIn(b, 'b@example.com');
  await openProject(a, '後から開く案件');
  await kv(a, 'メモ').fill('A が閉じる直前に書いた古いメモ');
  await a.close();                            // 送る前に閉じる（変更は端末の控えに残る）
  await openProject(b, '後から開く案件');
  await kv(b, 'メモ').fill('B が後から書いた新しいメモ');
  await until(async () => (await server('v3')).projects[0], (p) => p.memo === 'B が後から書いた新しいメモ');
  await sleep(1000);
  a = await reopen(A);                        // A が、後になって開き直す
  const ns = await until(() => notices(a), (xs) => xs.some((t) => t.includes('上書きしない')), 25000);
  ok(ns.some((t) => t.includes('後から開く案件') && t.includes('控え')), `表示: ${JSON.stringify(ns)}`);
  await sleep(1500);
  eq((await server('v3')).projects[0].memo, 'B が後から書いた新しいメモ', 'サーバーのメモ（新しい内容が残っていること）');
  eq(await a.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('kkl_outbox')).length), 0, '控えが片付いていること');
  await space(a, 'local');
  await openProject(a, '後から開く案件（控え）');
  eq(await kv(a, 'メモ').inputValue(), 'A が閉じる直前に書いた古いメモ', '控えのメモ（A が書いた内容が残っていること）');
}, V3);

add('D22', '閉じる前に送信待ちになっていた変更は、開き直したときに 1 回だけ届く（届いたものを、もう一度送り直さない）', async ({ device: mk }) => {
  const A = await mk('A');
  let a = await A.open();
  await signIn(a, 'a@example.com');
  await addStaff(a, '山田', 1200);
  await until(() => server('v3'), (s) => s.staff[0]?.hourlyRate === 1200);
  await until(() => syncLabel(a), (t) => t.includes('保存済み'));
  await A.offline(true);
  await setStaffRate(a, '山田', 1400);
  await until(() => syncLabel(a), (t) => t.includes('未送信'));
  await sleep(1200);                          // 送信待ちになる（端末内に残る）
  await a.close();
  await A.offline(false);
  a = await reopen(A);
  const s1 = (await until(() => server('v3'), (s) => s.staff[0]?.hourlyRate === 1400, 12000)).staff[0];
  eq(s1.hourlyRate, 1400, 'サーバーの時給');
  await sleep(16000);                         // 控えの引き取り（定期的に行う）を 1 回以上はさむ
  eq((await server('v3')).staff[0].rev, s1.rev, '届いたあと、同じ変更がもう一度書き込まれていないこと');
  eq(await a.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('kkl_outbox')).length), 0, '控えが片付いていること');
  eq(await notices(a), [], '余計な表示が出ていないこと');
}, V3);

add('D23', '圏外で編集したまま閉じた案件が、その間にほかの端末で削除されていたら、開き直しても復活せず、表示が出て、控えが残る', async ({ device: mk }) => {
  const A = await mk('A'), B = await mk('B');
  const a = await A.open();
  await signIn(a, 'a@example.com');
  await createProject(a, '閉じている間に消される案件');
  await until(() => server('v3'), (s) => s.projects[0]?.name === '閉じている間に消される案件');
  let b = await B.open();
  await signIn(b, 'b@example.com');
  await openProject(b, '閉じている間に消される案件');
  await B.offline(true);
  await kv(b, 'メモ').fill('B が圏外で書いたメモ');
  await sleep(1500);                          // 送信待ちになる
  await b.close();
  await deleteProject(a, '閉じている間に消される案件');
  await until(() => server('v3'), (s) => s.projects.length === 0);
  await B.offline(false);
  b = await reopen(B);
  const ns = await until(() => notices(b), (xs) => xs.some((t) => t.includes('削除')), 25000);
  ok(ns.some((t) => t.includes('削除') && t.includes('控え')), `表示: ${JSON.stringify(ns)}`);
  eq(names((await server('v3')).projects), [], 'サーバーの案件（復活していないこと）');
  await space(b, 'local');
  await openProject(b, '閉じている間に消される案件（控え）');
  eq(await kv(b, 'メモ').inputValue(), 'B が圏外で書いたメモ', '控えのメモ');
}, V3);

/** 突然終了の模擬: 閉じるときの「待たずに送る」処理を走らせずに、画面を閉じる */
async function kill(page) {
  await page.evaluate(() => {
    const stop = (e) => e.stopImmediatePropagation();
    window.addEventListener('pagehide', stop, true);
    document.addEventListener('visibilitychange', stop, true);
  });
  await page.close();
}
const outbox = (page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('kkl_outbox')).length);

add('A17', '名簿を変更できなかった理由は、表示されたまま残る。つながっていない間の変更はその場で失敗し、つながったあとで勝手に適用されない', async ({ device: mk }) => {
  await roster({ 'owner@example.com': 'owner' });
  const O = await mk('O');
  const o = await O.open();
  await signIn(o, 'owner@example.com');
  await openMembers(o);
  // 1. 変更できなかった理由が、直後の名簿の読み直しで消えないこと
  await o.locator('[data-testid="members"] tr[data-email="owner@example.com"] button').click();
  ok((await until(() => membersError(o), (t) => t.includes('1 人もいなくなる'))).includes('1 人もいなくなる'), '最後の管理者は外せないこと');
  await sleep(2500);                           // 名簿の読み直しが終わるのを待つ
  ok((await membersError(o)).includes('1 人もいなくなる'), `読み直しのあとも理由が表示されていること: 「${await membersError(o)}」`);
  // 2. つながっていない間の変更は、その場で失敗する
  await O.block(true);
  await addMember(o, 'late@example.com');
  ok((await until(() => membersError(o), (t) => t.includes('名簿を変更できませんでした'), 60000)).includes('名簿を変更できませんでした'), `つながっていない間の変更の表示: 「${await membersError(o)}」`);
  eq(await admin.get(`${T}/members/late@example.com`), null, '名簿に追加されていないこと');
  // 3. つながったあとで、失敗した変更が勝手に適用されないこと
  await O.block(false);
  await sleep(8000);
  eq(await admin.get(`${T}/members/late@example.com`), null, 'つながったあとも、名簿に追加されていないこと');
  // つながっていれば、同じ操作で追加できる
  await addMember(o, 'late@example.com');
  eq((await until(() => admin.get(`${T}/members/late@example.com`), (m) => !!m, 30000))?.role, 'member', 'つながっていれば追加できること');
}, MEMBER_RULES);

add('A18', '「この端末だけのデータ」の案件を開いたままログインすると、案件は閉じて一覧に戻り、「共有データから無くなりました」という誤った表示は出ない', async ({ device: mk }) => {
  const C = await mk('C');
  const c = await C.open();
  await loadSample(c);                         // 未ログイン: 「この端末だけのデータ」にサンプルを入れる
  const localRows = await projectRows(c);
  await openProject(c, 'ikyu');
  eq(await c.locator('.sheettabs').count(), 1, '案件を開いていること');
  await signIn(c, 'a@example.com');            // ログインすると、表示が共有データに切り替わる
  eq(await shownSpace(c), 'shared', '共有データを表示');
  await sleep(1500);
  eq(await c.locator('.sheettabs').count(), 0, '開いていた案件が閉じていること');
  eq((await notices(c)).filter((t) => t.includes('無くなりました')), [], '誤った表示が出ていないこと');
  eq(await projectRows(c), [], '共有データの一覧（空）が出ていること');
  await space(c, 'local');
  eq(await projectRows(c), localRows, '「この端末だけのデータ」は、そのまま残っていること');
}, V3);

// Codex のレビュー（PR #86 の 1 回目）P2: 「最後の管理者」の確認は、画面が持っている古い一覧ではなく、共有側のいまの名簿で行う
add('A19', '2 人の管理者が、それぞれ古い一覧を表示したまま自分をメンバーに下げても、後のほうは止まり、管理者が 1 人残る', async ({ device: mk }) => {
  await roster({ 'owner1@example.com': 'owner', 'owner2@example.com': 'owner' });
  const O1 = await mk('O1'), O2 = await mk('O2');
  const o1 = await O1.open(), o2 = await O2.open();
  await signIn(o1, 'owner1@example.com');
  await signIn(o2, 'owner2@example.com');
  await openMembers(o1);
  await openMembers(o2);                       // どちらの画面も「管理者 2 人」の一覧を表示している
  for (const o of [o1, o2]) eq(await until(() => memberRows(o), (r) => r.length === 2), ['owner1@example.com=owner', 'owner2@example.com=owner'], '最初に表示した一覧');
  await o1.locator('[data-testid="members"] tr[data-email="owner1@example.com"] select').selectOption('member');
  await until(() => admin.get(`${T}/members/owner1@example.com`), (m) => m?.role === 'member', 15000);
  // 2 人目は、一覧を読み直さないまま、自分をメンバーに下げようとする
  eq(await memberRows(o2), ['owner1@example.com=owner', 'owner2@example.com=owner'], '2 人目の画面の一覧（古いまま）');
  await o2.locator('[data-testid="members"] tr[data-email="owner2@example.com"] select').selectOption('member');
  ok((await until(() => membersError(o2), (t) => t.includes('1 人もいなくなる'), 15000)).includes('1 人もいなくなる'), `2 人目の表示: 「${await membersError(o2)}」`);
  await sleep(1500);
  eq((await admin.get(`${T}/members/owner2@example.com`))?.role, 'owner', 'サーバーの名簿（2 人目は管理者のまま）');
  eq((await admin.docs(`${T}/members`)).filter((d) => d.body.role === 'owner').length, 1, '管理者が 1 人残っていること');
}, MEMBER_RULES);

add('A20', '2 人の管理者が、それぞれ古い一覧を表示したまま自分を名簿から外しても、後のほうは止まり、管理者が 1 人残る', async ({ device: mk }) => {
  await roster({ 'owner1@example.com': 'owner', 'owner2@example.com': 'owner' });
  const O1 = await mk('O1'), O2 = await mk('O2');
  const o1 = await O1.open(), o2 = await O2.open();
  await signIn(o1, 'owner1@example.com');
  await signIn(o2, 'owner2@example.com');
  await openMembers(o1);
  await openMembers(o2);
  for (const o of [o1, o2]) eq(await until(() => memberRows(o), (r) => r.length === 2), ['owner1@example.com=owner', 'owner2@example.com=owner'], '最初に表示した一覧');
  await o1.locator('[data-testid="members"] tr[data-email="owner1@example.com"] button').click();   // 自分を外す（確認は OK）
  await until(() => admin.get(`${T}/members/owner1@example.com`), (m) => m === null, 15000);
  eq(await memberRows(o2), ['owner1@example.com=owner', 'owner2@example.com=owner'], '2 人目の画面の一覧（古いまま）');
  await o2.locator('[data-testid="members"] tr[data-email="owner2@example.com"] button').click();
  ok((await until(() => membersError(o2), (t) => t.includes('1 人もいなくなる'), 15000)).includes('1 人もいなくなる'), `2 人目の表示: 「${await membersError(o2)}」`);
  await sleep(1500);
  eq((await admin.get(`${T}/members/owner2@example.com`))?.role, 'owner', 'サーバーの名簿（2 人目は管理者のまま）');
}, MEMBER_RULES);

add('A21', '2 人の管理者が、まったく同時に自分をメンバーに下げても、通るのは片方だけで、管理者が 1 人残る', async ({ device: mk }) => {
  await roster({ 'owner1@example.com': 'owner', 'owner2@example.com': 'owner' });
  const O1 = await mk('O1'), O2 = await mk('O2');
  const o1 = await O1.open(), o2 = await O2.open();
  await signIn(o1, 'owner1@example.com');
  await signIn(o2, 'owner2@example.com');
  await openMembers(o1);
  await openMembers(o2);
  for (const o of [o1, o2]) await until(() => memberRows(o), (r) => r.length === 2);
  await Promise.all([
    o1.locator('[data-testid="members"] tr[data-email="owner1@example.com"] select').selectOption('member'),
    o2.locator('[data-testid="members"] tr[data-email="owner2@example.com"] select').selectOption('member'),
  ]);
  // どちらが通るかは決まっていない。確かめるのは「通ったのは片方だけ」「管理者が 1 人残っている」こと
  const owners = async () => (await admin.docs(`${T}/members`)).filter((d) => d.body.role === 'owner').map((d) => d.id);
  await until(owners, (xs) => xs.length === 1, 20000);
  await sleep(3000);
  eq((await owners()).length, 1, '管理者が 1 人残っていること');
  const errors = [await membersError(o1), await membersError(o2)].filter((t) => t.includes('1 人もいなくなる'));
  eq(errors.length, 1, `止められたのは片方だけであること: ${JSON.stringify([await membersError(o1), await membersError(o2)])}`);
}, MEMBER_RULES);

add('M17', '移行をやり直した・完了させたあとは、古い試行からは 1 件も書けない（完了後のデータを移行前の内容で上書きしない。完了の印も外せない）', async ({ device: mk }) => {
  const A = await mk('A');
  const a = await A.open();
  await signIn(a, 'a@example.com', { expectPhase: 'needs-init' });
  // 移行の書き込みの入口を、直接呼ぶ（画面からは順番どおりにしか呼ばれない。ここでは「止まっていた古い端末が、後から動き出した」場合を作る）
  const call = (fn, ...args) => a.evaluate(async ([f, xs]) => {
    try { return { ok: true, value: (await window.__kkl.migration[f](...xs)) ?? null }; } catch (e) { return { ok: false, code: e.code ?? String(e.message ?? e) }; }
  }, [fn, args]);
  const actor = { uid: 'test', displayName: 'テスト' };
  const staff = (name) => [{ coll: 'wsStaff', id: 's1', body: { id: 's1', name, hourlyRate: 1000, transportPerDay: 0, memo: '', order: 0 } }];
  const s1 = async () => (await admin.get(`${T}/wsStaff/s1`))?.name ?? null;
  const meta = async () => { const m = await admin.get(`${T}/wsMeta/state`); return [m?.status, m?.attempt]; };

  eq(await call('begin', 'b-1', actor), { ok: true, value: { backupId: 'b-1', attempt: 1 } }, '1 回目の開始');
  eq((await call('writeAll', 1, staff('1 回目の内容'))).ok, true, '1 回目の試行は書ける');
  eq(await s1(), '1 回目の内容', 'サーバーの内容');
  eq(await call('begin', 'b-2', actor), { ok: true, value: { backupId: 'b-1', attempt: 2 } }, 'やり直し（2 回目の開始。バックアップ名は 1 回目のものを使う）');
  // 止まっていた 1 回目の試行が、後から動き出した
  eq(await call('writeAll', 1, staff('古い試行が後から書こうとした内容')), { ok: false, code: 'superseded' }, '古い試行の書き込み');
  eq(await s1(), '1 回目の内容', 'サーバーの内容（古い試行で上書きされていないこと）');
  eq(await call('end', 1, { status: 'done' }), { ok: false, code: 'superseded' }, '古い試行が「完了」の印を付けようとした場合');
  eq(await call('end', 1, { status: 'failed', error: '古い試行の失敗' }), { ok: false, code: 'superseded' }, '古い試行が「失敗」を記録しようとした場合');
  eq(await meta(), ['running', 2], '形式の情報（2 回目の試行のまま）');
  // つながっていない間の書き込みは、その場で失敗し、あとから送られない
  await A.block(true);
  const blocked = await call('writeAll', 2, staff('つながっていない間に書こうとした内容'));
  ok(!blocked.ok && blocked.code !== 'superseded', `つながっていない間の書き込みは失敗すること: ${JSON.stringify(blocked)}`);
  await A.block(false);
  await sleep(5000);
  eq(await s1(), '1 回目の内容', 'つながったあとも、失敗した書き込みが後から届いていないこと');
  // 2 回目の試行が完了する
  eq((await call('writeAll', 2, staff('2 回目の内容'))).ok, true, '有効な試行は書ける');
  eq((await call('end', 2, { status: 'done' })).ok, true, '有効な試行は「完了」の印を付けられる');
  eq(await meta(), ['done', 2], '形式の情報（完了）');
  // 完了のあと
  eq(await call('writeAll', 2, staff('完了後に書こうとした内容')), { ok: false, code: 'superseded' }, '完了後の書き込み（同じ試行でも書けない）');
  eq(await call('end', 2, { status: 'failed', error: '完了後の失敗の記録' }), { ok: false, code: 'superseded' }, '完了の印を「失敗」に書き換えようとした場合');
  eq(await call('begin', 'b-3', actor), { ok: true, value: 'done' }, '完了後に移行を始めようとした場合（何もしない）');
  eq(await s1(), '2 回目の内容', 'サーバーの内容（完了時のまま）');
  eq(await meta(), ['done', 2], '形式の情報（完了のまま）');
  // 画面は、完了した共有データを使い始める
  await waitShared(a, 20000);
  eq(await until(() => staffNames(a), (n) => n[0] === '2 回目の内容'), ['2 回目の内容'], 'A の画面');
}, V3);

add('D24', '入力の直後に画面が突然終了しても、その変更は消えない。サーバーにつながらないまま開き直して同じ案件を編集しても、両方の変更が届く', async ({ device: mk }) => {
  const A = await mk('A');
  let a = await A.open();
  await signIn(a, 'a@example.com');
  await createProject(a, '突然終了する案件');
  await until(() => server('v3'), (s) => s.projects[0]?.name === '突然終了する案件');
  await until(() => syncLabel(a), (t) => t.includes('保存済み'));
  await openProject(a, '突然終了する案件');
  await kv(a, 'メモ').fill('終了の直前に書いた一文');
  await kill(a);                               // 送る前（0.7 秒たつ前）に、画面が消えた
  await sleep(1500);
  eq((await server('v3')).projects[0].memo, '', 'サーバーのメモ（まだ届いていないこと）');
  await A.block(true);                         // サーバーにつながらない状態で開き直す
  a = await reopen(A, 40000);
  await openProject(a, '突然終了する案件');
  eq(await kv(a, 'メモ').inputValue(), '終了の直前に書いた一文', '開き直した画面のメモ（前回の変更が出ていること）');
  ok((await until(() => syncLabel(a), (t) => t.includes('未送信'), 20000)).includes('未送信 1 件'), `未送信の表示: ${await syncLabel(a)}`);
  await kv(a, '案件名').fill('突然終了する案件（改名）');
  await sleep(1500);
  eq(await outbox(a), 1, '控えは 1 件（前回の変更と今回の変更を、まとめて持っていること）');
  eq((await server('v3')).projects[0].name, '突然終了する案件', 'サーバーの案件名（つながっていないので、まだ届いていないこと）');
  await A.block(false);
  const p = await until(async () => (await server('v3')).projects[0], (x) => x.memo === '終了の直前に書いた一文' && x.name === '突然終了する案件（改名）', 90000);
  eq([p.memo, p.name], ['終了の直前に書いた一文', '突然終了する案件（改名）'], 'サーバーの内容（両方の変更が届いていること）');
  await until(() => outbox(a), (n) => n === 0, 20000);
  eq(await notices(a), [], '余計な表示が出ていないこと');
  eq(A.errors, [], 'ブラウザのエラーが無いこと');
}, V3);

add('D25', '同じ端末の別の画面でログアウトしても、もう一方の画面が固まらない（未ログインの表示になり、ログインし直すと読み書きできる）', async ({ device: mk }) => {
  const A = await mk('A');
  const t1 = await A.open();
  await signIn(t1, 'a@example.com');
  await createProject(t1, '2 つの画面の案件');
  await until(() => server('v3'), (s) => s.projects[0]?.name === '2 つの画面の案件');
  await until(() => syncLabel(t1), (t) => t.includes('保存済み'));
  const t2 = await reopen(A);
  eq(await until(() => projectRows(t2), (r) => r[0] === '2 つの画面の案件'), ['2 つの画面の案件'], '2 つ目の画面の一覧');
  await signOutUi(t1);                         // 1 つ目の画面でログアウト
  await t1.waitForSelector('.auth-user', { state: 'detached', timeout: 20000 });
  // 2 つ目の画面も未ログインになる（端末内の共有データの控えは消える）
  await t2.waitForSelector('.auth-user', { state: 'detached', timeout: 20000 });
  eq(await until(() => shownSpace(t2).catch(() => ''), (v) => v === 'local', 20000), 'local', '2 つ目の画面は「この端末だけのデータ」を表示');
  await sleep(2500);                           // 読み込み直しが落ち着くのを待つ
  for (const t of [t1, t2]) await t.waitForFunction(() => !!window.__kkl && document.readyState === 'complete', null, { timeout: 20000 });
  eq((await cachedKeys(t2)).split('\n').filter((k) => SHARED_KEYS.test(k)), [], '端末内に共有データの控えが残っていないこと');
  // ログインし直すと、どちらの画面でも読み書きできる（接続が固まっていない）
  await signIn(t2, 'a@example.com');
  eq(await until(() => projectRows(t2), (r) => r[0] === '2 つの画面の案件', 20000), ['2 つの画面の案件'], 'ログインし直した 2 つ目の画面');
  // 1 つ目の画面: ログイン状態が自動で伝わる環境と、伝わらない環境がある。伝わっていなければ、この画面でもログインする
  await sleep(2000);
  if ((await t1.locator('.auth-user').count()) === 0) await signIn(t1, 'a@example.com');
  await waitShared(t1, 30000);
  eq(await until(() => projectRows(t1), (r) => r[0] === '2 つの画面の案件', 20000), ['2 つの画面の案件'], '1 つ目の画面');
  await addStaff(t2, '山田', 1200);
  eq((await until(() => server('v3'), (s) => s.staff[0]?.hourlyRate === 1200, 20000)).staff[0].name, '山田', '2 つ目の画面からの書き込み');
  eq(await until(() => staffNames(t1), (n) => n[0] === '山田', 20000), ['山田'], '1 つ目の画面に届くこと');
  eq(A.errors, [], 'ブラウザのエラーが無いこと');
}, V3);

add('D26', '同じ端末の 2 つの画面で同じ案件を編集し、片方が送る前に突然終了しても、その変更は黙って消えない（残った画面が引き取る）', async ({ device: mk }) => {
  const A = await mk('A');
  const t1 = await A.open();
  await signIn(t1, 'a@example.com');
  await createProject(t1, '2 画面で編集する案件');
  await until(() => server('v3'), (s) => s.projects[0]?.name === '2 画面で編集する案件');
  await until(() => syncLabel(t1), (t) => t.includes('保存済み'));
  const t2 = await reopen(A);
  await openProject(t1, '2 画面で編集する案件');
  await openProject(t2, '2 画面で編集する案件');
  await kv(t1, 'メモ').fill('画面 1 のメモ');   // 画面 1 が先に編集（0.7 秒後に送られる）
  await sleep(300);
  await kv(t2, '案件名').fill('画面 2 で付けた名前');   // 画面 2 が別の項目を編集し…
  await kill(t2);                              // …送る前に突然終了
  await until(async () => (await server('v3')).projects[0], (p) => p.memo === '画面 1 のメモ', 15000);
  // 画面 2 の変更は、残った画面 1 が引き取る: 共有に届くか、届けられない場合は表示して控えを残す（黙って消えない）
  const result = await until(async () => {
    const p = (await server('v3')).projects[0];
    if (p.name === '画面 2 で付けた名前') return 'applied';
    return (await notices(t1)).some((t) => t.includes('自動では反映していません') && t.includes('控え')) ? 'told' : '';
  }, (r) => r !== '', 45000);
  ok(result === 'applied' || result === 'told', `結果: ${result}`);
  if (result === 'told') {
    await space(t1, 'local');
    eq(await until(() => projectRows(t1), (r) => r.length === 1), ['画面 2 で付けた名前（控え）'], '控えの案件（画面 2 の変更が入っていること）');
  }
  eq((await server('v3')).projects[0].memo, '画面 1 のメモ', 'サーバーのメモ（画面 1 の変更が残っていること）');
  await until(() => outbox(t1), (n) => n === 0, 20000);
  eq(A.errors, [], 'ブラウザのエラーが無いこと');
}, V3);

// Codex のレビュー（PR #86 の 2 回目）P2: 前回の残りを「送ってよい」と確かめることと、書くことを、切り離さない
add('D27', '前回の残りを送ってよいと確かめたあと、書き込みが届かないうちにほかの人が同じ案件を保存したら、つながったあとで、古い内容で上書きしない（表示して、控えに残す）', async ({ device: mk }) => {
  await teamWithData(mk);                      // 管理者が使い始めていて、案件「共有の案件」がある
  const A = await mk('A'), B = await mk('B');
  let a = await A.open();
  await signIn(a, 'member@example.com');
  const b = await B.open();
  await signIn(b, 'member2@example.com');
  await openProject(a, '共有の案件');
  await kv(a, 'メモ').fill('A が閉じる直前に書いた古いメモ');
  await kill(a);                               // 送る前に、画面が消えた（変更は端末の控えに残る）
  await sleep(1500);
  eq((await server('v3')).projects[0].memo, '', 'サーバーのメモ（まだ届いていないこと）');
  // A の端末で、書き込みだけが届かない状態にする（読み取りはできる＝「誰も触っていない」と確かめるところまでは進む）
  const writes = (url) => url.pathname.includes('/Write/channel') || url.pathname.endsWith(':commit');
  await A.ctx.route(writes, (r) => r.abort());
  a = await reopen(A, 40000);
  await openProject(a, '共有の案件');
  eq(await kv(a, 'メモ').inputValue(), 'A が閉じる直前に書いた古いメモ', '開き直した画面のメモ（前回の変更が出ていること）');
  await sleep(12000);                          // 「確かめる」が済むのに十分な時間
  eq((await server('v3')).projects[0].memo, '', 'サーバーのメモ（書き込みは届いていないこと）');
  await openProject(b, '共有の案件');           // その間に、B が同じ案件のメモを保存する
  await kv(b, 'メモ').fill('B が後から書いた新しいメモ');
  await until(async () => (await server('v3')).projects[0], (p) => p.memo === 'B が後から書いた新しいメモ');
  await sleep(1000);
  await A.ctx.unroute(writes);                 // A の書き込みが、届くようになる
  // 直す前: 確かめた時点の判断のまま、端末内の送信待ちにあった古いメモが送られて、B のメモを上書きする
  // 直した後: 書く直前に確かめ直すので、上書きしない（表示して、控えに残す）
  const result = await until(async () => {
    if ((await server('v3')).projects[0].memo !== 'B が後から書いた新しいメモ') return 'overwritten';
    return (await notices(a)).some((t) => t.includes('上書きしない')) ? 'told' : '';
  }, (r) => r !== '', 120000);
  eq(result, 'told', '結果（古い内容で上書きせず、表示が出ること）');
  await sleep(3000);
  eq((await server('v3')).projects[0].memo, 'B が後から書いた新しいメモ', 'サーバーのメモ（B の新しい内容が残っていること）');
  ok((await notices(a)).some((t) => t.includes('共有の案件') && t.includes('控え')), `表示: ${JSON.stringify(await notices(a))}`);
  await until(() => outbox(a), (n) => n === 0, 20000);
  await space(a, 'local');
  await openProject(a, '共有の案件（控え）');
  eq(await kv(a, 'メモ').inputValue(), 'A が閉じる直前に書いた古いメモ', '控えのメモ（A が書いた内容が残っていること）');
  eq(A.errors, [], 'ブラウザのエラーが無いこと');
}, MEMBER_RULES);

add('D28', '前回の残りを送る書き込みが届く直前に、ほかの人が同じ案件を保存しても、古い内容で上書きしない（確かめ直して、表示して、控えに残す）', async ({ device: mk }) => {
  await teamWithData(mk);
  const A = await mk('A'), B = await mk('B');
  let a = await A.open();
  await signIn(a, 'member@example.com');
  const b = await B.open();
  await signIn(b, 'member2@example.com');
  await openProject(b, '共有の案件');
  await openProject(a, '共有の案件');
  await kv(a, 'メモ').fill('A が閉じる直前に書いた古いメモ');
  await kill(a);
  await sleep(1500);
  eq((await server('v3')).projects[0].memo, '', 'サーバーのメモ（まだ届いていないこと）');
  // A が「誰も触っていない」と確かめて書き込みを送った、その書き込みがサーバーに届く直前に、B の保存を割り込ませる
  let held = 0;
  const commit = (url) => url.pathname.endsWith(':commit');
  await A.ctx.route(commit, async (route) => {
    if ((route.request().postData() ?? '').includes('wsProjects/') && held++ === 0) {
      await kv(b, 'メモ').fill('B が直前に書いた新しいメモ');
      await until(async () => (await server('v3')).projects[0], (p) => p.memo === 'B が直前に書いた新しいメモ', 10000);
    }
    await route.continue();
  });
  a = await reopen(A, 40000);
  const ns = await until(() => notices(a), (xs) => xs.some((t) => t.includes('上書きしない')), 60000);
  ok(held > 0, '前回の残りを送る書き込みに、B の保存を割り込ませたこと');
  ok(ns.some((t) => t.includes('共有の案件') && t.includes('控え')), `表示: ${JSON.stringify(ns)}`);
  await sleep(3000);
  eq((await server('v3')).projects[0].memo, 'B が直前に書いた新しいメモ', 'サーバーのメモ（B の新しい内容が残っていること）');
  await until(() => outbox(a), (n) => n === 0, 20000);
  await space(a, 'local');
  await openProject(a, '共有の案件（控え）');
  eq(await kv(a, 'メモ').inputValue(), 'A が閉じる直前に書いた古いメモ', '控えのメモ（A が書いた内容が残っていること）');
  eq(A.errors, [], 'ブラウザのエラーが無いこと');
}, MEMBER_RULES);

// ── E … 図（レイアウト・会場の雛形）の編集が、ほかの端末と重なったとき ─────────────────────
// レイアウト・雛形は、全体で 1 つの項目として保存される。ほかの端末の変更に気づかないまま、古い図をもとにした操作を確定すると、
// ほかの端末の変更が、知らせも無く消える。確かめるのは、次の 3 つの経路と、直したあとも、ふだんの編集が変わらないこと:
//   - 「元に戻す」（履歴にあるのは、変更の前の図の全体。ほかの端末の変更が届く前の図に戻すと、その変更も消える）
//   - 動かしている途中（ドラッグ）に届いた変更（動かし始めたときの図をもとに、離したときに確定する）
//   - 続けて編集している間（保存の前）に届いた変更（入力が止まるまで送らないので、その間に届いた変更を、あとから上書きする）
const selPanel = (page) => page.locator('.panel--sel');
/** 選んでいるものの、位置と大きさ（X・Y・幅・奥行） */
const boxOf = async (page) => { const m = /位置 X (-?\d+) \/ Y (-?\d+)・([\d.]+)×([\d.]+)cm/.exec(await selPanel(page).innerText()); return m ? m.slice(1).map(Number) : null; };
const undoBtn = (page) => page.locator('.toolbar').getByRole('button', { name: /元に戻す/ });
/** 図の上に出る、ほかの端末の変更が届いたことの知らせ */
const foreignNote = (page) => page.locator('[data-testid="foreign-note"]');
const firstProject = async () => (await server('v3')).projects[0];
const itemOf = (project, id) => project.layout.items.find((i) => i.id === id);
const partsOf = (project, partTypeId) => project.layout.items.filter((i) => i.partTypeId === partTypeId);
const center = (locator) => locator.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
/** 図の上のパーツ（表示名）の、画面上の位置。文字は押せない（下の図形が受け取る）ので、位置を求めて、そこを押す */
async function partPoint(page, text) {
  const el = page.locator('svg.layout-svg tspan', { hasText: new RegExp(`^${text}$`) }).first();
  await center(el);
  const b = await el.boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}
async function selectPart(page, text, touch = false) {
  const pt = await partPoint(page, text);
  if (touch) await page.touchscreen.tap(pt.x, pt.y); else await page.mouse.click(pt.x, pt.y);
  await selPanel(page).locator('[data-testid="nudge"]').waitFor();
}
async function dragBy(page, pt, dx) {
  await page.mouse.move(pt.x, pt.y);
  await page.mouse.down();
  await page.mouse.move(pt.x + dx, pt.y, { steps: 6 });
  await page.mouse.up();
}
const ctrlZ = async (page) => { await page.locator('.editor').focus(); await page.keyboard.press('Control+z'); };
/** PC（a）とスマホ相当の画面（b）で、同じ共有の案件「ikyu」のレイアウトを開く */
async function pcAndPhone(mk) {
  const A = await mk('PC'), B = await mk('スマホ', undefined, { phone: true });
  const a = await A.open();
  await signIn(a, 'a@example.com');
  await loadSample(a);
  await copyProject(a, 'ikyu');
  await until(() => server('v3'), (s) => s.projects.length === 1 && s.staff.length === 3);
  await space(a, 'shared');
  await openProject(a, 'ikyu');
  await sheet(a, 'レイアウト');
  const b = await B.open();
  await signIn(b, 'b@example.com');
  await tab(b, '案件');
  const card = b.locator('[data-testid="project-card"]', { hasText: 'ikyu' }).first();
  await card.waitFor();
  await card.locator('.pcard__open').click();
  await b.waitForSelector('.sheettabs');
  await sheet(b, 'レイアウト');
  await b.waitForSelector('svg.layout-svg');
  return { a, b, p0: await firstProject() };
}
/** 2 台とも、共有の案件「ikyu」のレイアウトを開く */
async function bothOnLayout(mk) {
  const r = await sharedSampleProject(mk);
  await sheet(r.a, 'レイアウト');
  await sheet(r.b, 'レイアウト');
  await r.a.waitForSelector('svg.layout-svg');
  await r.b.waitForSelector('svg.layout-svg');
  return r;
}

add('E11', '「元に戻す」は、ほかの端末の変更を消さない（ほかの端末の変更が届いたら、それより前には戻せない。自分がそのあとに行った変更は、戻せる）', async ({ device: mk }) => {
  const { a, b, p0 } = await bothOnLayout(mk);
  const c0 = countOf(p0, 'pt-chair'), n0 = countOf(p0, 'pt-banner');
  await a.getByRole('button', { name: '椅子（制作席）を増やす' }).click();
  await until(firstProject, (p) => countOf(p, 'pt-chair') === c0 + 1, 8000);
  await until(() => partCount(b, 'pt-chair'), (n) => n === c0 + 1, 8000);
  eq(await undoBtn(a).isDisabled(), false, '前提: A は、自分の変更を「元に戻す」で戻せる状態');
  await b.getByRole('button', { name: 'バナースタンドを増やす' }).click();
  await until(firstProject, (p) => countOf(p, 'pt-banner') === n0 + 1, 8000);
  eq(await until(() => partCount(a, 'pt-banner'), (n) => n === n0 + 1, 8000), n0 + 1, '前提: A の画面に、B の変更が出ている');
  // A: ほかの端末の変更が届いたあとは、それより前には戻せない
  eq(await until(() => undoBtn(a).isDisabled(), (v) => v === true, 4000), true, 'A の「元に戻す」は、押せない');
  ok((await foreignNote(a).innerText()).includes('元に戻す'), 'A の図の上に、「元に戻す」の履歴を消したことの知らせが出る');
  await ctrlZ(a);
  await sleep(2500);
  let p = await firstProject();
  eq([countOf(p, 'pt-chair') - c0, countOf(p, 'pt-banner') - n0], [1, 1], 'Ctrl+Z を押しても、サーバーの図は変わらない（椅子 ＋1・バナー ＋1）');
  eq(await partCount(b, 'pt-banner'), n0 + 1, 'B の画面のバナーの数（消えない）');
  // A が、そのあとに行った変更は、戻せる（戻るのは、A の変更だけ）
  await a.getByRole('button', { name: '椅子（制作席）を増やす' }).click();
  await until(firstProject, (x) => countOf(x, 'pt-chair') === c0 + 2, 8000);
  await undoBtn(a).click();
  p = await until(firstProject, (x) => countOf(x, 'pt-chair') === c0 + 1, 8000);
  eq([countOf(p, 'pt-chair') - c0, countOf(p, 'pt-banner') - n0], [1, 1], '「元に戻す」で戻るのは、A のその後の変更だけ（椅子 ＋2 → ＋1。バナーは ＋1 のまま）');
}, V3);

add('E12', 'PC でレイアウトを開いたまま、あとからスマホで編集し、PC に戻って操作しても、スマホの変更は消えない（「元に戻す」は効かない。そのあとのドラッグは、スマホの変更に重ねて保存される）', async ({ device: mk }) => {
  const { a, b, p0 } = await pcAndPhone(mk);
  const c0 = countOf(p0, 'pt-chair'), n0 = countOf(p0, 'pt-banner');
  const [nego1, nego2] = partsOf(p0, 'pt-nego');
  // PC: 2 回編集して、そのまま開いておく
  for (let i = 1; i <= 2; i++) {
    await a.getByRole('button', { name: '椅子（制作席）を増やす' }).click();
    await until(firstProject, (p) => countOf(p, 'pt-chair') === c0 + i, 8000);
  }
  eq(await undoBtn(a).isDisabled(), false, '前提: PC は、「元に戻す」を押せる状態');
  await sleep(3000);                                       // 同時ではない（PC の保存が済んで、しばらくたってから）
  // スマホ: パーツを足し、商談席 1 を、微調整のボタンで右へ 2 回
  eq(await until(() => partCount(b, 'pt-chair'), (n) => n === c0 + 2, 8000), c0 + 2, '前提: スマホに、PC の変更が出ている');
  const more = b.getByRole('button', { name: 'バナースタンドを増やす' });
  await center(more);
  await more.tap();
  await until(firstProject, (p) => countOf(p, 'pt-banner') === n0 + 1, 8000);
  await selectPart(b, '商談席1', true);
  const at0 = await boxOf(b);
  for (let i = 1; i <= 2; i++) {
    const right = selPanel(b).getByRole('button', { name: '右へ動かす' });
    await center(right);
    await right.tap();
    await until(() => boxOf(b), (q) => q && q[0] === at0[0] + 5 * i);
  }
  let p = await until(firstProject, (x) => itemOf(x, nego1.id)?.x === nego1.x + 10, 8000);
  eq([itemOf(p, nego1.id).x, countOf(p, 'pt-banner') - n0], [nego1.x + 10, 1], '前提: スマホの変更が、サーバーにある（商談席 1 を右へ 10cm・バナー ＋1）');
  // PC: スマホの変更が届いている。ここで「元に戻す」（Ctrl+Z）を押しても、スマホの変更は消えない
  await until(() => partCount(a, 'pt-banner'), (n) => n === n0 + 1, 8000);
  eq(await until(() => undoBtn(a).isDisabled(), (v) => v === true, 4000), true, 'PC の「元に戻す」は、押せない');
  await ctrlZ(a);
  await sleep(2500);
  p = await firstProject();
  eq([countOf(p, 'pt-chair') - c0, countOf(p, 'pt-banner') - n0, itemOf(p, nego1.id).x], [2, 1, nego1.x + 10], 'Ctrl+Z のあとのサーバー（何も戻らない）');
  // PC: 別のパーツをドラッグ → スマホの変更に重ねて、保存される
  await dragBy(a, await partPoint(a, '商談席2'), 60);
  p = await until(firstProject, (x) => itemOf(x, nego2.id)?.x !== nego2.x, 8000);
  ok(itemOf(p, nego2.id).x > nego2.x, `PC のドラッグが保存される（商談席 2 の X: ${nego2.x} → ${itemOf(p, nego2.id).x}）`);
  eq([countOf(p, 'pt-banner') - n0, itemOf(p, nego1.id).x], [1, nego1.x + 10], 'スマホの変更は、そのまま（バナー ＋1・商談席 1 の位置）');
  // PC: 「元に戻す」で戻るのは、いまのドラッグだけ
  await undoBtn(a).click();
  p = await until(firstProject, (x) => itemOf(x, nego2.id)?.x === nego2.x, 8000);
  eq([itemOf(p, nego2.id).x, countOf(p, 'pt-chair') - c0, countOf(p, 'pt-banner') - n0, itemOf(p, nego1.id).x], [nego2.x, 2, 1, nego1.x + 10], '「元に戻す」で戻るのは、PC のその後のドラッグだけ');
  eq(await until(() => partCount(b, 'pt-banner'), (n) => n === n0 + 1), n0 + 1, 'スマホの画面のバナーの数');
}, V3);

add('E13', 'パーツを動かしている途中で、ほかの端末の変更が届いたら、動かしかけの操作を取り消す（古い図をもとにした移動で、届いた変更を上書きしない）', async ({ device: mk }) => {
  const { a, b, p0 } = await bothOnLayout(mk);
  const n0 = countOf(p0, 'pt-banner');
  const [nego1] = partsOf(p0, 'pt-nego');
  const pt = await partPoint(a, '商談席1');
  await a.mouse.move(pt.x, pt.y);
  await a.mouse.down();
  await a.mouse.move(pt.x + 40, pt.y, { steps: 4 });        // 押したまま
  await b.getByRole('button', { name: 'バナースタンドを増やす' }).click();
  await until(firstProject, (p) => countOf(p, 'pt-banner') === n0 + 1, 8000);
  eq(await until(() => partCount(a, 'pt-banner'), (n) => n === n0 + 1, 6000), n0 + 1, 'A の画面に、届いた変更が出る（動かしている途中でも）');
  ok((await foreignNote(a).innerText()).includes('取り消しました'), '動かしかけの操作を取り消したことの知らせが出る');
  await a.mouse.move(pt.x + 70, pt.y, { steps: 3 });
  await a.mouse.up();
  await sleep(3000);
  let p = await firstProject();
  eq([countOf(p, 'pt-banner') - n0, itemOf(p, nego1.id).x], [1, nego1.x], '離したあとのサーバー: 届いた変更（バナー ＋1）は残り、動かしかけの移動は確定していない');
  // もう一度動かせば、届いた変更に重ねて、保存される
  await dragBy(a, await partPoint(a, '商談席1'), 60);
  p = await until(firstProject, (x) => itemOf(x, nego1.id)?.x !== nego1.x, 8000);
  ok(itemOf(p, nego1.id).x > nego1.x && countOf(p, 'pt-banner') === n0 + 1, `やり直した移動は保存され、バナーも残る（X ${nego1.x} → ${itemOf(p, nego1.id).x}・バナー ＋${countOf(p, 'pt-banner') - n0}）`);
  eq(await until(() => partCount(b, 'pt-banner'), (n) => n === n0 + 1), n0 + 1, 'B の画面のバナーの数');
}, V3);

add('E14', '続けて編集している間（保存の前）に、ほかの端末の変更が届いたら、保存していなかった変更は送らない（届いた変更を上書きしない。知らせて、控えを残す）', async ({ device: mk }) => {
  const { a, b, p0 } = await bothOnLayout(mk);
  const n0 = countOf(p0, 'pt-banner');
  await selectPart(a, '商談席1');
  // A: 0.15 秒おきに、左右へ動かし続ける（入力が止まらないので、その間は保存されない＝保存は、止まって 0.7 秒後）。
  // 押すのは、画面の中のタイマー（検査の側から 1 回ずつ押すと、検査が遅い環境で、間があいて、保存されてしまう）
  await a.evaluate(() => {
    let i = 0;
    window.__kklNudge = setInterval(() => {
      document.querySelector(`.panel--sel button[aria-label="${i++ % 2 === 0 ? '右へ動かす' : '左へ動かす'}"]`)?.click();
    }, 150);
  });
  await sleep(900);
  // B: その途中で、バナーを足す
  await b.getByRole('button', { name: 'バナースタンドを増やす' }).click();
  await until(firstProject, (p) => countOf(p, 'pt-banner') === n0 + 1, 8000);
  // A に届く（A は、まだ動かし続けている）
  await until(() => notices(a), (xs) => xs.some((t) => t.includes('ほかの端末で変更されました')), 6000);
  await sleep(600);
  await a.evaluate(() => clearInterval(window.__kklNudge));
  await sleep(3500);
  const p = await firstProject();
  eq(countOf(p, 'pt-banner') - n0, 1, 'サーバーの図に、B の変更（バナー ＋1）が残っている');
  eq(await partCount(a, 'pt-banner'), n0 + 1, 'A の画面にも、B の変更が出ている');
  const ns = await notices(a);
  ok(ns.some((t) => t.includes('ほかの端末') && t.includes('レイアウト') && t.includes('控え')), `A に、反映しなかったことの知らせが出る: ${JSON.stringify(ns.map((t) => t.slice(0, 90)))}`);
  await space(a, 'local');
  ok((await projectRows(a)).includes('ikyu（控え）'), 'A の「この端末だけのデータ」に、保存していなかった内容の控えが残る');
}, V3);

add('E15', '共有データでも、区画を、ボタンで少しずつ動かしていく間に、通り道にあるパーツを巻き込まない（保存のたびに、中身を決め直さない）', async ({ device: mk }) => {
  const { a } = await bothOnLayout(mk);
  // 商談席 1 を複製して、すぐ右隣に、もう 1 台置く
  await selectPart(a, '商談席1');
  const p0 = await boxOf(a);
  await selPanel(a).locator('[data-testid="duplicate"]').click();
  const c0 = await until(() => boxOf(a), (q) => q && (q[0] !== p0[0] || q[1] !== p0[1]));
  ok(c0[0] > p0[0] + p0[2] && c0[1] === p0[1], `前提: 複製は、右隣にある（元 ${p0} ／ 複製 ${c0}）`);
  const dupId = (await until(firstProject, (x) => partsOf(x, 'pt-nego').some((i) => i.x === c0[0] && i.y === c0[1]), 8000)).layout.items.find((i) => i.partTypeId === 'pt-nego' && i.x === c0[0] && i.y === c0[1]).id;
  // 区画: 商談席 1 を囲み、右の辺は、複製の中心の 15cm 手前（複製は、区画の外）
  await a.getByRole('button', { name: '周辺環境（雛形）' }).click();
  await a.locator('[data-testid="add-zone"]').click();
  const zrow = a.locator('.editor__envgrid tbody tr', { has: a.locator('.grid__ro', { hasText: '区画（コンテンツ）' }) });
  const setCell = async (k, v) => { const el = zrow.locator(`[data-c="${k}"]`); await center(el); await el.fill(String(v)); await el.press('Enter'); };
  const zx = p0[0] - 20, right = c0[0] + c0[2] / 2 - 15;
  await setCell('x', zx);
  await setCell('y', p0[1] - 20);
  await setCell('w', right - zx);
  await setCell('h', p0[3] + 40);
  await center(zrow.locator('th').first());
  await zrow.locator('th').first().click();
  await selPanel(a).locator('[data-testid="zone-with-contents"]').waitFor();
  const inside = async () => Number(/いま (\d+) 個/.exec(await selPanel(a).innerText())[1]);
  const n1 = await inside();
  ok(n1 >= 1, `前提: 区画の中に、商談席 1（と、そのまわりのもの）がある（${n1} 個）`);
  // 右へ 6 回（30cm）: 区画の右の辺が、複製の中心を通り過ぎる。途中で、保存が済むのを待つ（保存の前後で、同じ結果になること）
  for (let i = 1; i <= 6; i++) {
    await selPanel(a).getByRole('button', { name: '右へ動かす' }).click();
    await until(() => boxOf(a), (z) => z && z[0] === zx + 5 * i);
    await sleep(i % 2 === 0 ? 1300 : 150);
  }
  eq(await inside(), n1, '動かしている間の「一緒に動かすもの」の数（増えない）');
  const p = await until(firstProject, (x) => x.layout.env.some((e) => e.kind === 'zone' && e.x === zx + 30), 8000);
  eq(itemOf(p, dupId).x, c0[0], 'サーバー: 複製（区画の外にあった）の位置（動かない）');
  eq(partsOf(p, 'pt-nego').some((i) => i.x === p0[0] + 30 && i.y === p0[1]), true, 'サーバー: 商談席 1（区画の中にあった）は、区画と一緒に 30cm 動く');
}, V3);

add('E16', '会場の雛形でも同じ: ほかの端末の変更が届いたあとは、「元に戻す」で、その変更を消さない', async ({ device: mk }) => {
  const { a, b } = await sharedSampleProject(mk);
  const open = async (page) => {
    await tab(page, '会場');
    await page.locator('section > .grid-wrap').first().locator('tbody tr').first().getByRole('button', { name: '雛形を編集' }).click();
    await page.waitForSelector('svg.layout-svg');
  };
  await open(a);
  await open(b);
  const envCount = async () => (await server('v3')).venues.reduce((n, v) => n + v.template.env.length, 0);
  const rows = (page) => page.locator('.editor__envgrid tbody tr').count();
  const e0 = await envCount(), r0 = await rows(a);
  await a.getByRole('button', { name: '＋ 柱' }).click();
  await until(envCount, (n) => n === e0 + 1, 8000);
  await until(() => rows(b), (n) => n === r0 + 1, 8000);
  eq(await undoBtn(a).isDisabled(), false, '前提: A は、「元に戻す」を押せる状態');
  await b.getByRole('button', { name: '＋ 電源' }).click();
  await until(envCount, (n) => n === e0 + 2, 8000);
  eq(await until(() => rows(a), (n) => n === r0 + 2, 8000), r0 + 2, '前提: A の画面に、B の変更が出ている');
  eq(await until(() => undoBtn(a).isDisabled(), (v) => v === true, 4000), true, 'A の「元に戻す」は、押せない');
  await ctrlZ(a);
  await sleep(2500);
  eq(await envCount(), e0 + 2, 'Ctrl+Z を押しても、サーバーの雛形は変わらない（柱・電源の両方が残る）');
  await a.getByRole('button', { name: '＋ 文字' }).click();
  await until(envCount, (n) => n === e0 + 3, 8000);
  await undoBtn(a).click();
  eq(await until(envCount, (n) => n === e0 + 2, 8000), e0 + 2, '「元に戻す」で戻るのは、A のその後の変更だけ');
}, V3);

add('E17', '1 台で続けて編集しているだけなら、自分の保存を、ほかの端末の変更と取り違えない（知らせは出ず、「元に戻す」は、1 つずつ、すべて戻る）', async ({ device: mk }) => {
  const { a, p0 } = await bothOnLayout(mk);
  const c0 = countOf(p0, 'pt-chair');
  const before = (await notices(a)).length;
  // 保存の前後をまたいで、続けて編集する（押す → 保存が済むまで待つ → 押す → すぐ押す → …）
  const waits = [1500, 100, 900, 0, 300, 1200];
  for (const w of waits) { await a.getByRole('button', { name: '椅子（制作席）を増やす' }).click(); await sleep(w); }
  const p = await until(firstProject, (x) => countOf(x, 'pt-chair') === c0 + waits.length, 8000);
  eq(countOf(p, 'pt-chair') - c0, waits.length, 'サーバーの椅子の数');
  await sleep(1500);
  eq(await foreignNote(a).count(), 0, '図の上に、ほかの端末の変更の知らせは出ない');
  eq((await notices(a)).length, before, '「お知らせ」は増えない');
  // 「元に戻す」は、1 つずつ、すべて戻る（途中で、保存が済むのを待つ場合も、待たない場合も）
  for (let i = waits.length - 1; i >= 0; i--) {
    await undoBtn(a).click();
    eq(await until(() => partCount(a, 'pt-chair'), (n) => n === c0 + i), c0 + i, `「元に戻す」${waits.length - i} 回目のあとの椅子の数`);
    await sleep(i % 2 === 0 ? 1200 : 50);
  }
  eq(await undoBtn(a).isDisabled(), true, 'すべて戻すと、「元に戻す」は押せなくなる');
  eq(countOf(await until(firstProject, (x) => countOf(x, 'pt-chair') === c0, 8000), 'pt-chair'), c0, 'サーバーの椅子の数（元に戻る）');
}, V3);

add('E18', '区画を中身ごと動かしている途中で、ほかの端末が、中のパーツを区画の外へ動かしたら、そのパーツは、区画に付いてこない（届いた内容で、中身を決め直す）', async ({ device: mk }) => {
  const { a, b, p0 } = await bothOnLayout(mk);
  const [nego1] = partsOf(p0, 'pt-nego');
  // A: 区画を足して、商談席 1 を囲む
  await a.getByRole('button', { name: '周辺環境（雛形）' }).click();
  await a.locator('[data-testid="add-zone"]').click();
  const zrow = a.locator('.editor__envgrid tbody tr', { has: a.locator('.grid__ro', { hasText: '区画（コンテンツ）' }) });
  const setCell = async (k, v) => { const el = zrow.locator(`[data-c="${k}"]`); await center(el); await el.fill(String(v)); await el.press('Enter'); };
  await setCell('x', nego1.x - 30);
  await setCell('y', nego1.y - 30);
  await setCell('w', 160);
  await setCell('h', 200);
  await center(zrow.locator('th').first());
  await zrow.locator('th').first().click();
  await selPanel(a).locator('[data-testid="zone-with-contents"]').waitFor();
  const inside = async () => Number(/いま (\d+) 個/.exec(await selPanel(a).innerText())?.[1] ?? NaN);
  const n1 = await inside();
  await selPanel(a).getByRole('button', { name: '右へ動かす' }).click();
  let p = await until(firstProject, (x) => itemOf(x, nego1.id).x === nego1.x + 5, 8000);
  eq(itemOf(p, nego1.id).x, nego1.x + 5, '前提: A が区画を動かすと、中の商談席 1 も動く（サーバー）');
  // B: 商談席 1 を、区画の外へ大きく動かす（吸着 50cm で、右へ 6 回）
  await until(() => b.locator('svg.layout-svg tspan', { hasText: /^商談席1$/ }).count(), (n) => n > 0);
  await sleep(1500);                                       // B の画面に、A の変更（区画・商談席 1 の移動）が届くのを待つ
  await b.locator('.toolbar select').first().selectOption('50');
  await selectPart(b, '商談席1');
  for (let i = 0; i < 6; i++) { await selPanel(b).getByRole('button', { name: '右へ動かす' }).click(); await sleep(80); }
  p = await until(firstProject, (x) => itemOf(x, nego1.id).x >= nego1.x + 250, 8000);
  const far = itemOf(p, nego1.id).x;
  ok(far >= nego1.x + 250, `前提: B が動かした商談席 1 の位置（サーバー）: ${far}`);
  const zone = p.layout.env.find((e) => e.kind === 'zone');
  // A に届くと、区画の中の数が減る（区画は、選んだまま）
  eq(await until(inside, (n) => n === n1 - 1, 8000), n1 - 1, 'A の「一緒に動かすもの」の数（届いた内容に合う）');
  await selPanel(a).getByRole('button', { name: '右へ動かす' }).click();
  p = await until(firstProject, (x) => x.layout.env.find((e) => e.kind === 'zone').x === zone.x + 5, 8000);
  eq([p.layout.env.find((e) => e.kind === 'zone').x, itemOf(p, nego1.id).x], [zone.x + 5, far], 'A がもう一度区画を動かしても、B が外へ動かした商談席 1 は、動かない');
}, V3);

add('E19', '矢印を押したままにして、続けて動かしている途中で、ほかの端末の変更が届いたら、動かしかけの操作を取り消す（古い図をもとにした移動で、届いた変更を上書きしない。離しても、動かない）。もう一度、押したままにすれば、届いた変更に重ねて、1 回で保存される', async ({ device: mk }) => {
  const { A, B, a, b, p0 } = await bothOnLayout(mk);
  const n0 = countOf(p0, 'pt-banner');
  const [nego1] = partsOf(p0, 'pt-nego');
  await selectPart(a, '商談席1');
  const right = selPanel(a).locator('[data-testid="nudge"] button[aria-label="右へ動かす"]');
  const press = async () => { await right.scrollIntoViewIfNeeded(); const r = await right.boundingBox(); await a.mouse.move(r.x + r.width / 2, r.y + r.height / 2); await a.mouse.down(); };
  const shownX = async () => (await boxOf(a))?.[0];
  await press();
  ok((await until(shownX, (x) => x >= nego1.x + 20, 6000)) >= nego1.x + 20, '前提: 押したままにすると、続けて動く（「選択中」の欄の X）');
  eq(itemOf(await firstProject(), nego1.id).x, nego1.x, '押している間は、保存しない（サーバーの位置は、そのまま）');
  // 押している途中で、B が備品を足す → A の長押しは、取り消される（元の位置に戻る。知らせが出る）
  await b.getByRole('button', { name: 'バナースタンドを増やす' }).click();
  await until(firstProject, (p) => countOf(p, 'pt-banner') === n0 + 1, 8000);
  eq(await until(() => partCount(a, 'pt-banner'), (n) => n === n0 + 1, 6000), n0 + 1, 'A の画面に、届いた変更が出る（押している途中でも）');
  ok((await foreignNote(a).innerText()).includes('取り消しました'), '動かしかけの操作を取り消したことの知らせが出る');
  await sleep(700);                                          // 押したまま: もう、動かない
  eq(await shownX(), nego1.x, '取り消したあとは、押したままでも、動かない（元の位置）');
  await a.mouse.up();
  await sleep(3000);
  let p = await firstProject();
  eq([countOf(p, 'pt-banner') - n0, itemOf(p, nego1.id).x], [1, nego1.x], '離したあとのサーバー: 届いた変更（バナー ＋1）は残り、動かしかけの移動は確定していない（離したときに、1 回分も動かない）');
  // もう一度、押したままにすれば、届いた変更に重ねて、保存される（保存は、離したときの 1 回）
  await foreignNote(a).locator('[data-testid="foreign-note-close"]').click();
  await selectPart(a, '商談席1');
  await press();
  const moved = await until(shownX, (x) => x >= nego1.x + 20, 6000);
  await a.mouse.up();
  p = await until(firstProject, (x) => itemOf(x, nego1.id)?.x !== nego1.x, 8000);
  ok(itemOf(p, nego1.id).x >= moved && (itemOf(p, nego1.id).x - nego1.x) % 5 === 0, `もう一度、押したままにしたあとの、サーバーの位置（${nego1.x} → ${itemOf(p, nego1.id).x}）`);
  eq(countOf(p, 'pt-banner'), n0 + 1, '届いた変更（バナー ＋1）は、残っている');
  await saved(a);
  eq(await foreignNote(a).count(), 0, '自分の保存では、ほかの端末の変更の知らせは出ない');
  eq([...(await notices(a)), ...(await notices(b))].filter((t) => t.includes('反映していません') || t.includes('保存できません')), [], 'どちらの端末にも、保存できなかった旨の知らせは出ない');
  eq([...A.errors, ...B.errors], [], 'ブラウザのエラーが無いこと');
}, V3);

add('E20', 'スマホで、レイアウトの画面の見出しから案件名・会期を直すと、共有データに保存され、開いたままの PC の見出し・図のタイトルにも出る（図の中身は、変わらない）。PC の基本情報で直すと、スマホの見出し・開いたままの欄にも出る。開き直しても、残る', async ({ device: mk }) => {
  const { a, b, p0 } = await pcAndPhone(mk);
  const tid = (page, id) => page.locator(`[data-testid="${id}"]`);
  const nameOn = async (page) => (await tid(page, 'meta-now').locator('.pv__name').innerText()).trim();
  const figTexts = (page) => page.locator('svg.layout-svg text').allTextContents();
  // スマホ: アプリの見出し・帯は出ていないが、どちらのデータか（共有）・保存の状態は、案件の見出しで分かる
  eq([await b.locator('.app__head').isVisible(), await b.locator('.pv__head--layout.pv__head--shared').count()], [false, 1], 'スマホのレイアウトの画面: アプリの見出しは出さない・共有データの印（見出しの線の色）');
  eq(await until(() => tid(b, 'pv-sync').innerText(), (t) => t === '保存済み', 8000), '保存済み', 'スマホの見出しの、保存の状態');
  // スマホ: 見出しの案件名を押して、案件名・終了日を直す
  await tid(b, 'meta-toggle').click();
  await tid(b, 'meta-form').waitFor();
  await tid(b, 'meta-name').fill('ikyu 共有の回');
  await tid(b, 'meta-end').fill('2026-11-19');
  const p1 = await until(firstProject, (p) => p.name === 'ikyu 共有の回' && p.endDate === '2026-11-19', 8000);
  eq([p1.name, p1.startDate, p1.endDate], ['ikyu 共有の回', p0.startDate, '2026-11-19'], 'サーバーの案件（案件名・会期）');
  same(p1.layout.items, p0.layout.items, 'サーバーの図（備品）は、変わらない');
  same(p1.layout.env, p0.layout.env, 'サーバーの図（周辺環境）は、変わらない');
  eq(await until(() => tid(b, 'pv-sync').innerText(), (t) => t === '保存済み', 8000), '保存済み', '保存したあとの、スマホの見出しの保存の状態');
  // PC: 開いたままのレイアウトの画面の、見出し・図のタイトルに出る
  eq(await until(() => nameOn(a), (t) => t === 'ikyu 共有の回', 8000), 'ikyu 共有の回', 'PC の見出しの案件名');
  eq((await tid(a, 'meta-period').innerText()).trim(), '11/13(金)〜11/19(木)（7日間）', 'PC の見出しの会期');
  ok((await until(() => figTexts(a), (ts) => ts.some((x) => x.includes('ikyu 共有の回')), 8000)).some((x) => x.includes('ikyu 共有の回')), 'PC の図のタイトルに、直した案件名が出ない');
  // PC: 基本情報で直す → スマホの見出しと、開いたままの欄に出る
  await sheet(a, '基本情報');
  await a.locator('table.kv tr', { hasText: '案件名' }).locator('input').fill('ikyu PC の回');
  await until(firstProject, (p) => p.name === 'ikyu PC の回', 8000);
  eq(await until(() => nameOn(b), (t) => t === 'ikyu PC の回', 8000), 'ikyu PC の回', 'スマホの見出しの案件名（PC の基本情報で直したもの）');
  eq([await tid(b, 'meta-name').inputValue(), await tid(b, 'meta-end').inputValue()], ['ikyu PC の回', '2026-11-19'], 'スマホの、開いたままの欄の値');
  await tid(b, 'meta-close').click();
  // スマホが圏外のとき: 見出しの保存の状態は、短い文（場所が狭いので。全文は、アプリの見出しと同じものを、title に持つ）。圏内に戻ると、「保存済み」に戻る
  await b.context().setOffline(true);
  eq(await until(() => tid(b, 'pv-sync').innerText(), (t) => t === 'オフライン', 8000), 'オフライン', '圏外のときの、スマホの見出しの保存の状態（短い文）');
  eq(await tid(b, 'pv-sync').getAttribute('title'), 'オフライン（最後に受信した内容を表示）', '全文（アプリの見出しに出す文と、同じ）');
  await b.context().setOffline(false);
  eq(await until(() => tid(b, 'pv-sync').innerText(), (t) => t === '保存済み', 20000), '保存済み', '圏内に戻ったあとの、保存の状態');
  // スマホを開き直しても、残る（一覧のカード）
  await b.reload();
  await b.locator('[data-testid="project-card"]', { hasText: 'ikyu PC の回' }).first().waitFor({ timeout: 20000 });
  const p2 = await firstProject();
  eq([p2.name, p2.startDate, p2.endDate], ['ikyu PC の回', p0.startDate, '2026-11-19'], '開き直したあとの、サーバーの案件');
  eq([...(await notices(a)), ...(await notices(b))].filter((t) => t.includes('反映していません') || t.includes('保存できません')), [], 'どちらの端末にも、保存できなかった知らせは出ない');
}, V3);

// ── F … 図の保存は、確かめてから書く（保存の時点で、共有側の図が、編集を始めたときのままかを、サーバーの側で確かめる） ─────────
// E は、ほかの端末の変更が「届いたあと」の操作を扱う。F は、届く前に送ってしまう場合（2 台が、ほぼ同時に保存した・通信が遅い・
// 圏外やサーバーにつながらない状態から戻った）を扱う。どの場合も、古い図をもとにした保存で、ほかの端末の図の変更を、知らせずに
// 上書きしないこと。保存できなかった編集は、消さずに、「この端末だけのデータ」の控えに残ること。重なっていなければ、これまでどおり保存されること。
const addBanner = (page) => page.getByRole('button', { name: 'バナースタンドを増やす' }).click();
const addChair = (page) => page.getByRole('button', { name: '椅子（制作席）を増やす' }).click();
/** 図の変更を、共有データに反映しなかったことの知らせ（控えを残した、という文を含む） */
const notSaved = (xs) => xs.some((t) => t.includes('レイアウト') && t.includes('共有データに反映していません') && t.includes('控え'));
const figCounts = (project) => [countOf(project, 'pt-banner'), countOf(project, 'pt-chair')];
const shownCounts = async (page) => [await partCount(page, 'pt-banner'), await partCount(page, 'pt-chair')];
const saved = (page, timeout = 30000) => until(() => syncLabel(page), (t) => t.includes('保存済み'), timeout);
/** 「この端末だけのデータ」に残った控えの案件を開いて、パーツの数を読む（＝保存できなかった編集を、取り出せること） */
async function stashCounts(page, name = 'ikyu（控え）') {
  await space(page, 'local');
  await openProject(page, name);
  await sheet(page, 'レイアウト');
  await page.waitForSelector('svg.layout-svg');
  return shownCounts(page);
}

add('F1', '2 台が、ほぼ同時に図を保存しても、片方の変更を、知らせずに上書きしない（先に届いたほうが残る。あとのほうは、送らずに、知らせて、控えを残す）', async ({ device: mk }) => {
  const { A, B, a, b, p0 } = await bothOnLayout(mk);
  const [banner0, chair0] = figCounts(p0);
  // どちらの端末も、送る通信が 1 秒遅い（相手の変更が届く前に、自分の保存を送ってしまう状況を作る）
  await A.slow(1000);
  await B.slow(1000);
  await Promise.all([addBanner(a), addChair(b)]);
  await sleep(2500);
  await saved(a);
  await saved(b);
  await A.slow(0);
  await B.slow(0);
  await sleep(1500);
  const [banner, chair] = figCounts(await firstProject());
  ok((banner - banner0 === 1) !== (chair - chair0 === 1), `サーバーの図には、どちらか一方の変更だけが入っている（バナー ${banner0} → ${banner}・椅子 ${chair0} → ${chair}）`);
  const aWon = banner - banner0 === 1;
  const [winner, loser] = aWon ? [a, b] : [b, a];
  eq(await until(() => shownCounts(a), (c) => canon(c) === canon([banner, chair]), 8000), [banner, chair], 'A の画面の図（サーバーの図と同じ）');
  eq(await until(() => shownCounts(b), (c) => canon(c) === canon([banner, chair]), 8000), [banner, chair], 'B の画面の図（サーバーの図と同じ）');
  const lost = await notices(loser);
  ok(notSaved(lost), `保存できなかった端末に、知らせが出る（控えを残した、という文を含む）: ${JSON.stringify(lost.map((t) => t.slice(0, 80)))}`);
  ok(!notSaved(await notices(winner)), '保存できた端末には、「反映していません」の知らせは出ない');
  eq(await stashCounts(loser), aWon ? [banner0, chair0 + 1] : [banner0 + 1, chair0], '保存できなかった端末の控えに、送らなかった変更が入っている');
  eq([...A.errors, ...B.errors], [], 'ブラウザのエラーが無いこと');
}, V3);

add('F2', '通信が遅い端末の保存が、あとから届いても、その間に保存された、ほかの端末の図を上書きしない（送らずに、知らせて、控えを残す）', async ({ device: mk }) => {
  const { A, B, a, b, p0 } = await bothOnLayout(mk);
  const [banner0, chair0] = figCounts(p0);
  await A.slow(3000);
  await addBanner(a);                                  // A の保存は、3 秒遅れて届く
  await sleep(1000);                                   // A が送り始めたあと（入力が止まって 0.7 秒後）
  await addChair(b);                                   // B の保存は、すぐ届く
  await until(firstProject, (p) => countOf(p, 'pt-chair') === chair0 + 1, 8000);
  const ns = await until(() => notices(a), notSaved, 30000);
  ok(notSaved(ns), `A に、反映しなかったことの知らせが出る: ${JSON.stringify(ns.map((t) => t.slice(0, 80)))}`);
  await A.slow(0);
  await saved(a);
  await sleep(1500);
  eq(figCounts(await firstProject()), [banner0, chair0 + 1], 'サーバーの図（B の椅子 ＋1 が残り、A のバナーは、入っていない）');
  eq(await until(() => shownCounts(a), (c) => canon(c) === canon([banner0, chair0 + 1]), 8000), [banner0, chair0 + 1], 'A の画面の図（B の図になる）');
  eq(await shownCounts(b), [banner0, chair0 + 1], 'B の画面の図（変わらない）');
  ok(!notSaved(await notices(b)), 'B には、「反映していません」の知らせは出ない');
  eq(await stashCounts(a), [banner0 + 1, chair0], 'A の控えに、送らなかった変更（バナー ＋1）が入っている');
  eq([...A.errors, ...B.errors], [], 'ブラウザのエラーが無いこと');
}, V3);

add('F3', '圏外で図を編集して、つながったとき、その間に、ほかの端末が図を変えていたら、圏外の間の図で上書きしない（送らずに、知らせて、控えを残す）', async ({ device: mk }) => {
  const { A, a, b, p0 } = await bothOnLayout(mk);
  const [banner0, chair0] = figCounts(p0);
  await A.offline(true);
  await addBanner(a);
  await until(() => syncLabel(a), (t) => t.includes('未送信'), 8000);
  await addChair(b);
  await until(firstProject, (p) => countOf(p, 'pt-chair') === chair0 + 1, 8000);
  await sleep(1000);
  eq(figCounts(await firstProject()), [banner0, chair0 + 1], '前提: 圏外の間は、A の変更は、届いていない');
  await A.offline(false);
  const ns = await until(() => notices(a), notSaved, 45000);
  ok(notSaved(ns), `A に、反映しなかったことの知らせが出る: ${JSON.stringify(ns.map((t) => t.slice(0, 80)))}`);
  await saved(a);
  await sleep(1500);
  eq(figCounts(await firstProject()), [banner0, chair0 + 1], 'サーバーの図（B の椅子 ＋1 が残り、A のバナーは、入っていない）');
  eq(await until(() => shownCounts(a), (c) => canon(c) === canon([banner0, chair0 + 1]), 8000), [banner0, chair0 + 1], 'A の画面の図（B の図になる）');
  eq(await stashCounts(a), [banner0 + 1, chair0], 'A の控えに、圏外の間の変更（バナー ＋1）が入っている');
  eq(A.errors, [], 'ブラウザのエラーが無いこと');
}, V3);

add('F4', '圏外で図を編集して、つながったとき、ほかの端末が図を変えていなければ、そのまま保存される（知らせは出ない。続けて編集した分も、すべて入る）', async ({ device: mk }) => {
  const { A, a, b, p0 } = await bothOnLayout(mk);
  const [banner0, chair0] = figCounts(p0);
  await A.offline(true);
  await addBanner(a);
  await until(() => syncLabel(a), (t) => t.includes('未送信'), 8000);
  await sleep(1200);
  await addBanner(a);                                  // 圏外のまま、もう 1 回（先の変更は、送れずに待っている）
  await sheet(b, '基本情報');
  await kv(b, 'メモ').fill('B が、図ではない項目を変えた');   // B は、図ではない項目を変える（図の保存の邪魔にならない）
  await kv(b, 'メモ').blur();
  await sheet(b, 'レイアウト');
  await until(firstProject, (p) => p.memo === 'B が、図ではない項目を変えた', 8000);
  await A.offline(false);
  await until(firstProject, (p) => countOf(p, 'pt-banner') === banner0 + 2, 45000);
  await saved(a);
  const p = await firstProject();
  eq([...figCounts(p), p.memo], [banner0 + 2, chair0, 'B が、図ではない項目を変えた'], 'サーバーの内容（A の図の変更 2 回分と、B のメモの両方が入っている）');
  eq(await until(() => shownCounts(b), (c) => canon(c) === canon([banner0 + 2, chair0]), 8000), [banner0 + 2, chair0], 'B の画面にも、A の図が出る');
  ok(!(await notices(a)).some((t) => t.includes('反映していません')), 'A に、「反映していません」の知らせは出ない');
  await sleep(1000);
  await space(a, 'local');
  ok(!(await projectRows(a)).includes('ikyu（控え）'), 'A に、控えは作られない');
  eq(A.errors, [], 'ブラウザのエラーが無いこと');
}, V3);

add('F5', 'サーバーにつながらない間に図を編集して、画面を読み込み直しても（前回の残り）、その間に、ほかの端末が変えた図を上書きしない', async ({ device: mk }) => {
  const { A, a, b, p0 } = await bothOnLayout(mk);
  const [banner0, chair0] = figCounts(p0);
  await A.block(true);                                 // Firestore との通信だけが、失敗する（アプリは開ける。端末は「つながっている」と思っている）
  await addBanner(a);
  await sleep(2500);
  await addChair(b);
  await until(firstProject, (p) => countOf(p, 'pt-chair') === chair0 + 1, 8000);
  eq(figCounts(await firstProject()), [banner0, chair0 + 1], '前提: つながらない間は、A の変更は、届いていない');
  await a.reload();                                    // A: 送れないまま、読み込み直す（変更は、端末の中の控えに残っている）
  await a.waitForFunction(() => !!window.__kkl);
  await sleep(1500);
  await A.block(false);
  const kept = (xs) => xs.some((t) => t.includes('前回送信前だった変更') && t.includes('控え'));
  const ns = await until(() => notices(a), kept, 90000);
  ok(kept(ns), `A に、前回の変更を反映しなかったことの知らせが出る: ${JSON.stringify(ns.map((t) => t.slice(0, 80)))}`);
  await sleep(2000);
  eq(figCounts(await firstProject()), [banner0, chair0 + 1], 'サーバーの図（B の椅子 ＋1 が残り、A のバナーは、入っていない）');
  eq(await stashCounts(a), [banner0 + 1, chair0], 'A の控えに、送れなかった変更（バナー ＋1）が入っている');
}, V3);

add('F6', '会場の雛形でも同じ: 通信が遅い端末の保存が、ほかの端末の雛形の変更を上書きしない（送らなかった雛形は、「この端末だけのデータ」の会場に、控えとして残る）', async ({ device: mk }) => {
  const { A, a, b } = await sharedSampleProject(mk);
  const open = async (page) => {
    await tab(page, '会場');
    await page.locator('section > .grid-wrap').first().locator('tbody tr').first().getByRole('button', { name: '雛形を編集' }).click();
    await page.waitForSelector('svg.layout-svg');
  };
  await open(a);
  await open(b);
  const venue = async () => (await server('v3')).venues[0];
  const kinds = (v) => ['pillar', 'power'].map((k) => v.template.env.filter((e) => e.kind === k).length);
  const v0 = await venue();
  const [pillar0, power0] = kinds(v0);
  await A.slow(3000);
  await a.getByRole('button', { name: '＋ 柱' }).click();          // A の保存は、3 秒遅れて届く
  await sleep(1000);
  await b.getByRole('button', { name: '＋ 電源' }).click();        // B の保存は、すぐ届く
  await until(venue, (v) => kinds(v)[1] === power0 + 1, 8000);
  const lost = (xs) => xs.some((t) => t.includes('雛形') && t.includes('共有データに反映していません') && t.includes('控え'));
  const ns = await until(() => notices(a), lost, 30000);
  ok(lost(ns), `A に、反映しなかったことの知らせが出る: ${JSON.stringify(ns.map((t) => t.slice(0, 80)))}`);
  await A.slow(0);
  await saved(a);
  await sleep(1500);
  eq(kinds(await venue()), [pillar0, power0 + 1], 'サーバーの雛形（B の電源 ＋1 が残り、A の柱は、入っていない）');
  // 控え: 「この端末だけのデータ」の会場に、「（控え）」として残る（柱 ＋1 が入っている）
  await space(a, 'local');
  await tab(a, '会場');
  const row = a.locator('section > .grid-wrap').first().locator('tbody tr', { has: a.locator(`[data-c="name"]`) }).filter({ has: a.locator(`input[value="${v0.name}（控え）"]`) });
  eq(await until(() => row.count(), (n) => n === 1, 5000), 1, `「この端末だけのデータ」に、会場「${v0.name}（控え）」がある`);
  await row.getByRole('button', { name: '雛形を編集' }).click();
  await a.waitForSelector('svg.layout-svg');
  const types = await a.locator('.editor__envgrid tbody tr').allInnerTexts();
  eq(types.filter((t) => t.includes('柱')).length, pillar0 + 1, '控えの雛形に、送らなかった変更（柱 ＋1）が入っている');
  eq(A.errors, [], 'ブラウザのエラーが無いこと');
}, V3);

add('F7', '通信が遅いときに、1 台で続けて図を編集しても、自分の保存どうしを、重なりと取り違えない（すべて、順に保存される。知らせは出ない）', async ({ device: mk }) => {
  const { A, a, b, p0 } = await bothOnLayout(mk);
  const [banner0, chair0] = figCounts(p0);
  await A.slow(1200);
  // 保存が終わる前に、次の編集をする（入力が止まるたびに送るので、送信中の保存の上に、次の変更が待つ）
  for (let i = 0; i < 4; i++) { await addBanner(a); await sleep(1000); }
  await addChair(a);
  await sheet(b, '基本情報');
  await kv(b, 'メモ').fill('B のメモ');                // その間に、B が、図ではない項目を変える（図の重なりではない）
  await kv(b, 'メモ').blur();
  await sheet(b, 'レイアウト');
  await until(firstProject, (p) => canon(figCounts(p)) === canon([banner0 + 4, chair0 + 1]) && p.memo === 'B のメモ', 40000);
  await A.slow(0);
  const label = await saved(a, 60000);
  ok(label.includes('保存済み'), `A の保存が、すべて終わる（表示「${label}」）`);
  const p = await firstProject();
  eq([...figCounts(p), p.memo], [banner0 + 4, chair0 + 1, 'B のメモ'], 'サーバーの内容（A の 5 回の変更と、B のメモが、すべて入っている）');
  eq(await until(() => shownCounts(b), (c) => canon(c) === canon([banner0 + 4, chair0 + 1]), 8000), [banner0 + 4, chair0 + 1], 'B の画面にも、A の図が出る');
  eq((await notices(a)).filter((t) => t.includes('ほかの端末')), [], 'A に、ほかの端末の変更についての知らせは出ない');
  eq(await foreignNote(a).count(), 0, 'A の図の上に、「ほかの端末の変更が届きました」は出ない');
  // 「元に戻す」は、1 つずつ効く（自分の保存で、履歴が消えていない）
  await undoBtn(a).click();
  await until(firstProject, (x) => countOf(x, 'pt-chair') === chair0, 15000);
  const diag = `A の画面 ${canon(await shownCounts(a))}／表示「${await syncLabel(a)}」／知らせ ${canon(await notices(a))}／図の上の知らせ ${await foreignNote(a).count()}`;
  eq(figCounts(await firstProject()), [banner0 + 4, chair0], `「元に戻す」で、最後の変更（椅子）だけが戻る（${diag}）`);
  await space(a, 'local');
  ok(!(await projectRows(a)).includes('ikyu（控え）'), 'A に、控えは作られない');
  eq(A.errors, [], 'ブラウザのエラーが無いこと');
}, V3);

add('F8', '図と、図ではない項目を、2 台で同時に変えても、どちらも保存される（図の確かめは、ほかの項目の保存を妨げない）', async ({ device: mk }) => {
  const { A, B, a, b, p0 } = await bothOnLayout(mk);
  const [banner0, chair0] = figCounts(p0);
  await A.slow(800);
  await B.slow(800);
  await sheet(b, '基本情報');
  await Promise.all([
    addBanner(a),
    (async () => { await kv(b, 'メモ').fill('B が、同時にメモを変えた'); await kv(b, 'メモ').blur(); })(),
  ]);
  await until(firstProject, (p) => countOf(p, 'pt-banner') === banner0 + 1 && p.memo === 'B が、同時にメモを変えた', 30000);
  await A.slow(0);
  await B.slow(0);
  await saved(a);
  await saved(b);
  const p = await firstProject();
  eq([...figCounts(p), p.memo], [banner0 + 1, chair0, 'B が、同時にメモを変えた'], 'サーバーの内容（A の図と、B のメモの両方）');
  eq([...(await notices(a)), ...(await notices(b))].filter((t) => t.includes('反映していません')), [], 'どちらにも、「反映していません」の知らせは出ない');
  eq([...A.errors, ...B.errors], [], 'ブラウザのエラーが無いこと');
}, V3);

add('F9', 'メンバー制のルールでも同じ: 図を確かめたあと、書き込みが届く直前に、ほかの人が図を保存しても、古い図で上書きしない（確かめ直して、知らせて、控えを残す）', async ({ device: mk }) => {
  await teamWithData(mk);
  const A = await mk('A'), B = await mk('B');
  const a = await A.open();
  await signIn(a, 'member@example.com');
  const b = await B.open();
  await signIn(b, 'member2@example.com');
  await openProject(a, '共有の案件');
  await openProject(b, '共有の案件');
  await sheet(a, 'レイアウト');
  await sheet(b, 'レイアウト');
  await a.waitForSelector('svg.layout-svg');
  await b.waitForSelector('svg.layout-svg');
  const [banner0, chair0] = figCounts(await firstProject());
  // A が「共有側の図は、編集を始めたときのまま」と確かめて送った書き込みが、サーバーに届く直前に、B の保存を割り込ませる
  let held = 0;
  const commit = (url) => url.pathname.endsWith(':commit');
  await A.ctx.route(commit, async (route) => {
    if ((route.request().postData() ?? '').includes('wsProjects/') && held++ === 0) {
      await addChair(b);
      await until(firstProject, (p) => countOf(p, 'pt-chair') === chair0 + 1, 10000);
    }
    await route.continue();
  });
  await addBanner(a);
  const ns = await until(() => notices(a), notSaved, 40000);
  ok(held > 0, 'A の書き込みに、B の保存を割り込ませたこと');
  ok(notSaved(ns), `A に、反映しなかったことの知らせが出る: ${JSON.stringify(ns.map((t) => t.slice(0, 80)))}`);
  await A.ctx.unroute(commit);
  await saved(a);
  await sleep(1500);
  eq(figCounts(await firstProject()), [banner0, chair0 + 1], 'サーバーの図（B の椅子 ＋1 が残り、A のバナーは、入っていない）');
  eq(await until(() => shownCounts(a), (c) => canon(c) === canon([banner0, chair0 + 1]), 8000), [banner0, chair0 + 1], 'A の画面の図（B の図になる）');
  eq(await stashCounts(a, '共有の案件（控え）'), [banner0 + 1, chair0], 'A の控えに、送らなかった変更（バナー ＋1）が入っている');
  eq([...A.errors, ...B.errors], [], 'ブラウザのエラーが無いこと');
}, MEMBER_RULES);

add('F10', '図と同じ操作で変えた項目（会場の変更＝会場・会場費と、図）は、図が重なっていたら、どれも保存しない（片方だけを保存して、新しい会場に、古い会場の周辺環境が残る、という内容にしない）', async ({ device: mk }) => {
  const { A, B, a, b, p0 } = await sharedSampleProject(mk);
  // 会場を、もう 1 つ用意する（A が足す）
  await tab(a, '会場');
  await a.getByRole('button', { name: '＋ 会場を追加' }).click();
  const row = a.locator('section > .grid-wrap').first().locator('tbody tr').last();
  await row.locator('[data-c="name"]').fill('別の会場');
  await row.locator('[data-c="name"]').blur();
  const other = await until(async () => (await server('v3')).venues.find((v) => v.name === '別の会場'), (v) => !!v, 8000);
  await tab(a, '案件');
  await openProject(a, 'ikyu');                        // 基本情報のシートが開く
  await until(() => a.locator('[data-testid="venue-select"] option', { hasText: '別の会場' }).count(), (n) => n === 1, 8000);
  await sheet(b, 'レイアウト');
  await b.waitForSelector('svg.layout-svg');
  const [banner0, chair0] = figCounts(p0);
  const env0 = p0.layout.env.length;
  ok(env0 > 0, '前提: 案件の図に、周辺環境がある（会場を変えると、図も変わる）');
  ok(p0.venueId && p0.venueId !== other.id, '前提: 案件は、別の会場を選んでいる');
  await A.slow(3000);
  // A: 会場を変える（確認には「置き換える」と答える）＝会場・会場費と、図の周辺環境が、1 回の変更になる
  await a.locator('[data-testid="venue-select"]').selectOption({ label: '別の会場' });
  await sleep(1000);                                   // A が送り始めたあと
  await addChair(b);                                   // B の図の保存は、すぐ届く
  await until(firstProject, (p) => countOf(p, 'pt-chair') === chair0 + 1, 8000);
  const ns = await until(() => notices(a), notSaved, 30000);
  ok(notSaved(ns), `A に、図を反映しなかったことの知らせが出る: ${JSON.stringify(ns.map((t) => t.slice(0, 80)))}`);
  ok(ns.some((t) => t.includes('同じ操作で変えた項目も')), `知らせに、図と同じ操作で変えた項目も、反映しなかったことが出る: ${JSON.stringify(ns.map((t) => t.slice(0, 160)))}`);
  await A.slow(0);
  const label = await saved(a, 60000);
  ok(label.includes('保存済み'), `A の保存が、すべて終わる（表示「${label}」）`);
  await sleep(1500);
  const p = await firstProject();
  eq([p.venueId, p.venueFeeFixed, p.venueFeePerDay, p.venueFeeRatePct], [p0.venueId, p0.venueFeeFixed, p0.venueFeePerDay, p0.venueFeeRatePct], 'サーバーの案件の会場・会場費（図と同じ操作で変えた項目は、保存していない）');
  eq([...figCounts(p), p.layout.env.length], [banner0, chair0 + 1, env0], 'サーバーの図（B の椅子 ＋1 が残り、A の図の変更〔周辺環境の置き換え〕は、入っていない）');
  eq(await a.locator('[data-testid="venue-select"]').inputValue(), p0.venueId, 'A の画面の会場も、共有側の内容（もとの会場）になる');
  ok(A.dialogs.some((t) => t.includes('別の会場')), `前提: A は、会場の変更の確認に答えた: ${JSON.stringify(A.dialogs.map((t) => t.slice(0, 40)))}`);
  // 控えには、A が行った変更（新しい会場と、置き換えたあとの図）が、そろって入っている
  eq(await stashCounts(a), [banner0, chair0], 'A の控えの図（B の椅子は、入っていない＝A が編集していた内容）');
  await sheet(a, '基本情報');
  const kept = await a.locator('[data-testid="venue-select"]').evaluate((el) => el.options[el.selectedIndex]?.text ?? '');
  ok(kept.includes('別の会場'), `A の控えの会場は、変更後の会場: 「${kept}」`);
  eq([...A.errors, ...B.errors], [], 'ブラウザのエラーが無いこと');
}, V3);

add('F11', '圏外で、図と、別の操作で、図ではない項目（メモ）を変えた。つながったとき、図が重なっていたら、図は書かず、メモは保存する（別の操作で変えた項目は、図の重なりに巻き込まない）', async ({ device: mk }) => {
  const { A, a, b, p0 } = await bothOnLayout(mk);
  const [banner0, chair0] = figCounts(p0);
  await A.offline(true);
  await addBanner(a);
  await until(() => syncLabel(a), (t) => t.includes('未送信'), 8000);
  await sheet(a, '基本情報');
  await kv(a, 'メモ').fill('A が、圏外で書いたメモ');     // 図を送れずに持っている間の、別の操作（図と一緒に、送るのを待つ）
  await kv(a, 'メモ').blur();
  await sheet(a, 'レイアウト');
  await sleep(1200);
  await addChair(b);
  await until(firstProject, (p) => countOf(p, 'pt-chair') === chair0 + 1, 8000);
  await A.offline(false);
  const ns = await until(() => notices(a), notSaved, 45000);
  ok(notSaved(ns), `A に、図を反映しなかったことの知らせが出る: ${JSON.stringify(ns.map((t) => t.slice(0, 80)))}`);
  ok(!ns.some((t) => t.includes('同じ操作で変えた項目')), '知らせに、「同じ操作で変えた項目」は出ない（メモは、別の操作）');
  const label = await saved(a, 60000);
  ok(label.includes('保存済み'), `A の保存が、すべて終わる（表示「${label}」）`);
  const p = await until(firstProject, (x) => x.memo === 'A が、圏外で書いたメモ', 15000);
  eq([...figCounts(p), p.memo], [banner0, chair0 + 1, 'A が、圏外で書いたメモ'], 'サーバーの内容（B の図が残り、A のメモは、保存されている）');
  eq(await stashCounts(a), [banner0 + 1, chair0], 'A の控えに、圏外の間の図の変更（バナー ＋1）が入っている');
  eq(A.errors, [], 'ブラウザのエラーが無いこと');
}, V3);

add('F12', '圏外で、図ではない項目と、図を変えて、読み込み直した。その間に、ほかの端末が図を変えていたら、つながっても、上書きしない（先に送信待ちに入っていた、図ではない項目が、あとから届いて、共有側の印が、この端末のものになっても）', async ({ device: mk }) => {
  const { A, a, b, p0 } = await bothOnLayout(mk);
  const [banner0, chair0] = figCounts(p0);
  await A.offline(true);                               // 圏外（購読も、届かない）
  await sheet(a, '基本情報');
  await kv(a, 'メモ').fill('A が、圏外で書いたメモ');     // 図ではない項目: 端末内の送信待ちに入る（読み込み直しても、残る）
  await kv(a, 'メモ').blur();
  await sleep(1500);
  await sheet(a, 'レイアウト');
  await a.waitForSelector('svg.layout-svg');
  await addBanner(a);                                  // 図: 送信待ちには渡さずに、持つ（控えに残る）
  await until(() => syncLabel(a), (t) => t.includes('未送信'), 8000);
  await sleep(1500);
  await addChair(b);                                   // その間に、B が、図を保存した
  await until(firstProject, (p) => countOf(p, 'pt-chair') === chair0 + 1, 8000);
  // A: 読み込み直す。アプリは開けるが、Firestore には、まだ、つながらない（つながる前に、前回の残りとして引き取る）
  await A.block(true);
  await A.offline(false);
  await a.reload();
  await a.waitForFunction(() => !!window.__kkl);
  await sleep(1500);
  const before = await firstProject();
  eq([...figCounts(before), before.memo], [banner0, chair0 + 1, p0.memo], '前提: ここまで、A の変更は、どれも届いていない');
  await A.block(false);                                // つながる: 送信待ちのメモが、そのまま送られる（共有側の印は、A が送った印になる）
  const kept = (xs) => xs.some((t) => t.includes('前回送信前だった変更') && t.includes('控え'));
  const ns = await until(() => notices(a), kept, 90000);
  const now = await firstProject();
  ok(kept(ns), `A に、前回の変更を反映しなかったことの知らせが出る: ${JSON.stringify(ns.map((t) => t.slice(0, 60)))}（サーバーの図 ${canon(figCounts(now))}・メモ「${now.memo}」／A の表示「${await syncLabel(a)}」）`);
  await sleep(2000);
  const p = await firstProject();
  eq(figCounts(p), [banner0, chair0 + 1], 'サーバーの図（B の椅子 ＋1 が残り、A のバナーは、入っていない＝印だけを見て、上書きしていない）');
  eq(p.memo, 'A が、圏外で書いたメモ', '前提: 先に送信待ちに入っていたメモは、届いている（共有側の印は、A のもの）');
  ok(!ns.some((t) => t.includes('共有データに反映していません')), '前提: 読み込み直す前には、図の重なりは、分かっていない（前回の残りの経路で、止まった）');
  eq(await stashCounts(a), [banner0 + 1, chair0], 'A の控えに、送れなかった図の変更（バナー ＋1）が入っている');
}, V3);

add('F13', '同じ端末の 2 つの画面（タブ）でも、図を、確かめてから保存できる（どちらの画面からも保存でき、もう片方の画面に出る。自分の画面どうしを、知らせずに上書きしない）', async ({ device: mk }) => {
  const { A, a, p0 } = await sharedSampleProject(mk);
  const [banner0, chair0] = figCounts(p0);
  const a2 = await reopen(A);                          // 同じ端末の、2 つ目の画面（同じアカウント。端末内キャッシュは、2 つの画面で共有する）
  await openProject(a2, 'ikyu');
  await sheet(a, 'レイアウト');
  await sheet(a2, 'レイアウト');
  await a.waitForSelector('svg.layout-svg');
  await a2.waitForSelector('svg.layout-svg');
  // 2 つ目の画面から保存する
  await addBanner(a2);
  await until(firstProject, (p) => countOf(p, 'pt-banner') === banner0 + 1, 20000);
  const l2 = await saved(a2, 30000);
  ok(l2.includes('保存済み'), `2 つ目の画面の保存が終わる（表示「${l2}」）`);
  eq(await until(() => shownCounts(a), (c) => canon(c) === canon([banner0 + 1, chair0]), 20000), [banner0 + 1, chair0], '1 つ目の画面に、2 つ目の画面の変更が出る');
  // 1 つ目の画面から保存する（2 つ目の画面の変更の上に）
  await addChair(a);
  await until(firstProject, (p) => countOf(p, 'pt-chair') === chair0 + 1, 20000);
  const l1 = await saved(a, 30000);
  ok(l1.includes('保存済み'), `1 つ目の画面の保存が終わる（表示「${l1}」）`);
  eq(await until(() => shownCounts(a2), (c) => canon(c) === canon([banner0 + 1, chair0 + 1]), 20000), [banner0 + 1, chair0 + 1], '2 つ目の画面に、1 つ目の画面の変更が出る');
  eq(figCounts(await firstProject()), [banner0 + 1, chair0 + 1], 'サーバーの図（両方の画面の変更が、順に入っている）');
  eq([...(await notices(a)), ...(await notices(a2))].filter((t) => t.includes('反映していません')), [], 'どちらの画面にも、「反映していません」の知らせは出ない');
  eq(A.errors, [], 'ブラウザのエラーが無いこと');
}, V3);

add('F14', '共有データでも、図のそばの「追加」の欄・数値での入力が使える。数値を打っている途中に、ほかの端末の図の変更が届いても、その変更は消えない（打った値は、届いたあとの図に入る）', async ({ device: mk }) => {
  const { A, B, a, b, p0 } = await bothOnLayout(mk);
  const banner0 = countOf(p0, 'pt-banner'), env0 = p0.layout.env.length;
  const passageOf = (p) => p.layout.env.filter((e) => e.kind === 'passage').slice(-1)[0];
  // A: 「追加」の欄から、通路を足す（足した通路が、選ばれる）→ サーバーと、B に届く
  await a.locator('[data-testid="quick-env-passage"]').click();
  await selPanel(a).locator('[data-testid="sel-w"]').waitFor();
  let p = await until(firstProject, (x) => x.layout.env.length === env0 + 1, 20000);
  eq([p.layout.env.length, passageOf(p).w, passageOf(p).h], [env0 + 1, 600, 120], 'A が足した通路（サーバー）');
  await saved(a);
  // A: 幅を打ちかける（まだ決めない）
  await selPanel(a).locator('[data-testid="sel-w"]').fill('900');
  // B: その間に、バナーを足す → サーバーと、A の画面に届く（A は、打ちかけのまま）
  await until(() => b.locator('svg.layout-svg text', { hasText: /^通路$/ }).count(), (n) => n > 0, 20000);
  await addBanner(b);
  p = await until(firstProject, (x) => countOf(x, 'pt-banner') === banner0 + 1, 20000);
  eq([countOf(p, 'pt-banner'), passageOf(p).w], [banner0 + 1, 600], 'B がバナーを足したあと（サーバー。通路の幅は、まだ 600）');
  await foreignNote(a).waitFor({ timeout: 20000 });         // A に、B の変更が届いた
  eq(await selPanel(a).locator('[data-testid="sel-w"]').inputValue(), '900', 'A の欄には、打ちかけの値が残っている（届いた変更で、消えない）');
  // A: Enter で決める → 打った幅は、届いたあとの図（B のバナーを含む）に入る
  await selPanel(a).locator('[data-testid="sel-w"]').press('Enter');
  p = await until(firstProject, (x) => passageOf(x)?.w === 900, 20000);
  eq([passageOf(p).w, countOf(p, 'pt-banner'), p.layout.env.length], [900, banner0 + 1, env0 + 1], 'A が幅を決めたあと（サーバー: 通路の幅 900・B のバナーは残っている）');
  await saved(a);
  await sleep(1500);
  p = await firstProject();
  eq([passageOf(p).w, countOf(p, 'pt-banner')], [900, banner0 + 1], '落ち着いたあとのサーバーの図');
  eq([...(await notices(a)), ...(await notices(b))].filter((t) => t.includes('反映していません')), [], 'どちらの端末にも、「反映していません」の知らせは出ない');
  eq([...A.errors, ...B.errors], [], 'ブラウザのエラーが無いこと');
}, V3);

// （F16 は、見積書の確認項目が使う。この項目で使う checkerPng は、すぐ下で定義している）
add('F17', '共有データでも、フリーパーツ（図形・画像）を置ける。画像は、案件の行に、置き方は、案件の図に保存され、ほかの端末の図にも出る。ほかの端末が備品を足しても、消えない。画像のパーツを消すと、画像も案件の行から外れ、「元に戻す」で、画像ごと戻る。読み込み直しても、残る', async ({ device: mk }) => {
  const { A, B, a, b, p0 } = await bothOnLayout(mk);
  const banner0 = countOf(p0, 'pt-banner'), env0 = p0.layout.env.length;
  const freeOf = (p, kind) => p.layout.env.filter((e) => e.kind === kind);
  const imgKeys = (p) => Object.keys(p.images ?? {});
  const imgCount = (page) => page.locator('svg.layout-svg [data-testid="figure-image"]').count();
  const rectCount = (page) => page.locator('svg.layout-svg [data-free="rect"]').count();
  eq([imgKeys(p0).length, freeOf(p0, 'rect').length, freeOf(p0, 'image').length], [0, 0, 0], '前提: フリーパーツ・画像は、まだ無い');
  // A: 四角形を足す → サーバーと、B の図に届く（備品の数は、変わらない）
  await a.locator('[data-testid="quick-free-rect"]').click();
  let p = await until(firstProject, (x) => freeOf(x, 'rect').length === 1, 20000);
  eq([p.layout.env.length, p.layout.items.length], [env0 + 1, p0.layout.items.length], 'A が足した四角形（サーバー。備品は、そのまま）');
  eq(await until(() => rectCount(b), (n) => n === 1, 20000), 1, 'B の図にも、四角形が出る');
  await saved(a);
  // A: 画像を足す → 画像は、案件の行、置き方は、案件の図（サーバー）。B の図にも、同じ画像が出る
  await a.locator('[data-testid="image-input"]').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: await checkerPng(a) });
  p = await until(firstProject, (x) => freeOf(x, 'image').length === 1 && imgKeys(x).length === 1, 20000);
  const el = freeOf(p, 'image')[0], im = p.images[el.img];
  ok(im && im.src.startsWith('data:image/') && im.src.length <= 80000 && im.w > 0 && im.h > 0, `サーバーの案件の行の画像（${im?.src.slice(0, 22)}… ${im?.src.length} 字・${im?.w}×${im?.h}）`);
  ok(el.w > 0 && el.h > 0 && el.venue !== true, `サーバーの案件の図の、画像の置き方（${el.w}×${el.h}。この案件のもの）`);
  eq(await until(() => imgCount(b), (n) => n === 1, 20000), 1, 'B の図にも、画像が出る');
  ok((await b.locator('svg.layout-svg [data-testid="figure-image"]').getAttribute('href')) === im.src, 'B の図の画像（サーバーの画像と同じ）');
  await saved(a);
  // B: 備品を足す → サーバーの案件の行に、画像とフリーパーツが残っている。A の図にも、出たまま
  await addBanner(b);
  p = await until(firstProject, (x) => countOf(x, 'pt-banner') === banner0 + 1, 20000);
  same([p.images, freeOf(p, 'image').length, freeOf(p, 'rect').length], [{ [el.img]: im }, 1, 1], 'B が備品を足したあとの、サーバーの画像とフリーパーツ（消えていない）');
  await saved(b);
  eq(await until(() => partCount(a, 'pt-banner'), (n) => n === banner0 + 1, 20000), banner0 + 1, 'A の画面に、B の備品が届く');
  eq([await imgCount(a), await rectCount(a)], [1, 1], 'A の図の画像・四角形は、出たまま');
  // A: 画像のパーツを消す → 案件の行から、画像も外れる。B の図からも消える（四角形・B の備品は、残る）
  await a.locator('svg.layout-svg [data-free="image"]').click();        // 図の上の画像を押して、選ぶ
  await selPanel(a).getByRole('button', { name: '削除', exact: true }).click();
  p = await until(firstProject, (x) => freeOf(x, 'image').length === 0 && imgKeys(x).length === 0, 20000);
  eq([freeOf(p, 'image').length, imgKeys(p).length, freeOf(p, 'rect').length, countOf(p, 'pt-banner')], [0, 0, 1, banner0 + 1], '画像のパーツを消したあとのサーバー（画像も外れる。四角形・B の備品は、残る）');
  eq(await until(() => imgCount(b), (n) => n === 0, 20000), 0, 'B の図からも、画像が消える');
  await saved(a);
  // A: 「元に戻す」→ 画像ごと戻る（サーバー・B の図）
  await undoBtn(a).click();
  p = await until(firstProject, (x) => freeOf(x, 'image').length === 1 && imgKeys(x).length === 1, 20000);
  same(p.images, { [el.img]: im }, '「元に戻す」のあとの、サーバーの画像（消す前と同じ）');
  eq(await until(() => imgCount(b), (n) => n === 1, 20000), 1, 'B の図にも、画像が戻る');
  await saved(a);
  // A: 読み込み直しても、残る
  const a2 = await reopen(A);
  await openProject(a2, 'ikyu');
  await sheet(a2, 'レイアウト');
  await a2.waitForSelector('svg.layout-svg');
  eq(await until(async () => [await imgCount(a2), await rectCount(a2)], (v) => v[0] === 1 && v[1] === 1, 20000), [1, 1], '読み込み直したあとの A の図にも、画像と四角形が出る');
  p = await firstProject();
  same([p.images, freeOf(p, 'image').length, freeOf(p, 'rect').length, countOf(p, 'pt-banner')], [{ [el.img]: im }, 1, 1, banner0 + 1], '読み込み直したあとも、サーバーの案件は、そのまま');
  eq([...(await notices(a2)), ...(await notices(b))].filter((t) => t.includes('反映していません') || t.includes('保存できません')), [], 'どちらの端末にも、保存できなかった旨の知らせは出ない');
  eq([...A.errors, ...B.errors], [], 'ブラウザのエラーが無いこと');
}, V3);


/** 架空の会場図（1200×800px の市松）。実際の会場図は、検査に使わない */
const checkerPng = async (page) => Buffer.from(await page.evaluate(() => {
  const c = document.createElement('canvas'); c.width = 1200; c.height = 800;
  const x = c.getContext('2d');
  for (let j = 0; j < 8; j++) for (let i = 0; i < 12; i++) { x.fillStyle = (i + j) % 2 ? 'rgb(60,60,230)' : 'rgb(230,60,60)'; x.fillRect(i * 100, j * 100, 100, 100); }
  return c.toDataURL('image/png').split(',')[1];
}), 'base64');

add('F15', '共有データでも、会場図（画像）を取り込める。画像は、会場の行に、置き方は、案件の図と、会場の雛形に保存され、ほかの端末の図にも出る。ほかの端末が備品を足しても、会場図は消えない。読み込み直しても、残る', async ({ device: mk }) => {
  const { A, B, a, b, p0 } = await bothOnLayout(mk);
  ok(p0.venueId, '前提: 共有の案件に、会場が選ばれている');
  const venueOf = async () => (await server('v3')).venues.find((v) => v.id === p0.venueId);
  const bgCount = (page) => page.locator('svg.layout-svg [data-testid="figure-bg"]').count();
  const bgShown = (page) => page.locator('svg.layout-svg [data-testid="figure-bg"]').getAttribute('data-bg');
  eq([(await venueOf()).map ?? null, p0.layout.bg ?? null, await bgCount(a), await bgCount(b)], [null, null, 0, 0], '前提: 会場図は、まだ無い');
  const banner0 = countOf(p0, 'pt-banner');
  // A: 画像を取り込む → 会場の行に画像、案件の図に置き方（サーバー）
  await a.locator('[data-testid="map-input"]').setInputFiles({ name: 'floor.png', mimeType: 'image/png', buffer: await checkerPng(a) });
  const v1 = await until(venueOf, (v) => !!v?.map, 20000);
  ok(v1.map.src.startsWith('data:image/jpeg;base64,') && v1.map.src.length <= 300000 && v1.map.w === 1200 && v1.map.h === 800 && typeof v1.map.id === 'string',
    `サーバーの会場の行の画像（${v1.map.src.slice(0, 30)}… ${v1.map.src.length} 字・${v1.map.w}×${v1.map.h}）`);
  let p = await until(firstProject, (x) => !!x.layout.bg, 20000);
  ok(p.layout.bg.w > 0 && p.layout.bg.h > 0 && p.layout.items.length === p0.layout.items.length, `サーバーの案件の図の、会場図の置き方（${JSON.stringify(p.layout.bg)}）。備品は、そのまま`);
  // A: 固定する（置き方を、会場の雛形にも保存する。確認の窓には、OK で答える）
  await a.locator('[data-testid="map-lock"]').first().click();
  const v2 = await until(venueOf, (v) => !!v?.template?.bg, 20000);
  same(v2.template.bg, p.layout.bg, 'サーバーの会場の雛形の置き方（案件の図と同じ）');
  same(v2.map, v1.map, '雛形を保存しても、会場の画像は、そのまま');
  ok(A.dialogs.some((t) => t.includes('雛形')), `固定するときに、雛形にも保存するかを聞く（窓: ${JSON.stringify(A.dialogs)}）`);
  await saved(a);
  // B: 何もしなくても、同じ会場図が、同じ置き方で出る
  eq(await until(() => bgCount(b), (n) => n === 1, 20000), 1, 'B の図にも、会場図が出る');
  eq(await bgShown(b), await bgShown(a), 'B の図の会場図の置き方（A と同じ）');
  ok((await b.locator('svg.layout-svg [data-testid="figure-bg"]').getAttribute('href')) === v1.map.src, 'B の図の会場図の画像（サーバーの画像と同じ）');
  // B: 備品を足す → サーバーの図に、会場図の置き方が残っている。A の図にも、会場図が出たまま
  await addBanner(b);
  p = await until(firstProject, (x) => countOf(x, 'pt-banner') === banner0 + 1, 20000);
  same(p.layout.bg, v2.template.bg, 'B が備品を足したあとの、サーバーの図の置き方（消えていない）');
  await saved(b);
  eq(await until(() => partCount(a, 'pt-banner'), (n) => n === banner0 + 1, 20000), banner0 + 1, 'A の画面に、B の備品が届く');
  eq(await bgCount(a), 1, 'A の図の会場図は、出たまま');
  // A: 読み込み直しても、残る
  const a2 = await reopen(A);
  await openProject(a2, 'ikyu');
  await sheet(a2, 'レイアウト');
  await a2.waitForSelector('svg.layout-svg');
  eq(await until(() => bgCount(a2), (n) => n === 1, 20000), 1, '読み込み直したあとの A の図にも、会場図が出る');
  same((await venueOf()).map, v1.map, '読み込み直したあとも、サーバーの会場の画像は、そのまま');
  eq([...(await notices(a2)), ...(await notices(b))].filter((t) => t.includes('反映していません') || t.includes('保存できません')), [], 'どちらの端末にも、保存できなかった旨の知らせは出ない');
  eq([...A.errors, ...B.errors], [], 'ブラウザのエラーが無いこと');
}, V3);

add('F16', '共有データでも、見積書を作れる（Version 7）。作った見積書は、ほかの端末の「見積書」にも出て、ほかの端末で直した内容も、開いたままの画面に届く。見積書を直しても、ほかの端末のレイアウトの変更は消えず、レイアウトを直しても、見積書は消えない。案件を使わずに作った見積書（見積書の入れ物）も、ほかの端末に届き、案件の一覧には出ない。読み込み直しても、残る。入れ物がまだ届いていない端末（圏外）で、案件を使わない見積書を作っても、ほかの端末で作った見積書は、消えない（入れ物は、端末ごとに別の ID で作られ、一覧には、すべて出る）', async ({ device: mk }) => {
  const { A, B, a, b, p0 } = await sharedSampleProject(mk);
  eq(p0.quotes ?? null, null, '前提: 共有の案件に、見積書は、まだ無い');
  const q = (page, id) => page.locator(`[data-testid="${id}"]`);
  // サーバーの、案件（サンプルの「ikyu」）と、見積書の入れ物（案件を使わずに作った見積書の置き場所。案件と同じ置き場所にある。ID は、決まった頭 ＋ 乱数）
  const project = async () => (await server('v3')).projects.find((x) => x.id === p0.id);
  const boxes = async () => (await server('v3')).projects.filter((x) => x.id.startsWith('kkl-quote-box-'));
  const box = async () => (await boxes())[0];
  await sheet(a, '見積書');
  await sheet(b, '見積書');
  // A: 見積書を作り、取引先と発行者を入れる（どちらも架空の名前）→ サーバーの案件に入る。案件の、ほかの項目は、そのまま
  await q(a, 'quote-new').click();
  await a.waitForSelector('[data-testid="quote-editor"]');
  await q(a, 'quote-toName').fill('架空商事株式会社');
  await q(a, 'quote-issuer-name').fill('テスト工房');
  let p = await until(project, (x) => x?.quotes?.[0]?.toName === '架空商事株式会社' && x.quotes[0].issuer.name === 'テスト工房', 20000);
  // 明細: 見出し（会期：会場）・材料費 2 行（0 円）・人件費 5 日（1 名 × 30,000 円）
  eq([p.quotes.length, p.quotes[0].no, p.quotes[0].lines.map((l) => (l.kind === 'heading' ? '見出し' : `${l.qty}${l.unit}×${l.unitPrice}`))],
    [1, '0000001', ['見出し', '1式×0', '1式×0', '1名×30000', '1名×30000', '1名×30000', '1名×30000', '1名×30000']], 'サーバーの案件の見積書（番号・明細）');
  same(p.layout, p0.layout, '見積書を作っても、案件の図は、そのまま');
  eq([p.fixedRevenue, p.assignments.length, p.contents.length], [p0.fixedRevenue, p0.assignments.length, p0.contents.length], '見積書を作っても、収支の元（固定売上・配置・コンテンツ）は、そのまま');
  await saved(a);
  // B: 何もしなくても、一覧に出る → 開いて、支払条件を直す → サーバーに入り、A の入れた内容は、残っている
  eq(await until(() => q(b, 'quote-card').count(), (n) => n === 1, 20000), 1, 'B の一覧に、A の作った見積書が出る');
  ok((await until(() => q(b, 'quote-card').innerText(), (t) => t.includes('架空商事株式会社'), 20000)).includes('架空商事株式会社'), 'B の一覧の、取引先');
  await q(b, 'quote-card').locator('.qcard__open').click();
  eq(await q(b, 'quote-issuer-name').inputValue(), 'テスト工房', 'B の画面の、発行者');
  await q(b, 'quote-payment').fill('月末締め翌々月10日払い');
  p = await until(project, (x) => x?.quotes?.[0]?.payment === '月末締め翌々月10日払い', 20000);
  eq([p.quotes.length, p.quotes[0].toName, p.quotes[0].issuer.name, p.quotes[0].lines.length], [1, '架空商事株式会社', 'テスト工房', 8], 'B が直したあとも、A の入れた内容は、残っている');
  await saved(b);
  // A: 開いたままの編集の画面に、B の変更が届く（書面の下見にも）
  eq(await until(() => q(a, 'quote-payment').inputValue(), (v) => v === '月末締め翌々月10日払い', 20000), '月末締め翌々月10日払い', 'A の画面（開いたまま）に、B の変更が届く');
  ok((await a.locator('[data-testid="quote-preview"] svg.quote-page text').allTextContents()).includes('月末締め翌々月10日払い'), 'A の書面の下見にも、B の変更が出る');
  // B: レイアウトで備品を足す → 見積書は、消えない
  const banner0 = countOf(p0, 'pt-banner');
  await sheet(b, 'レイアウト');
  await b.waitForSelector('svg.layout-svg');
  await addBanner(b);
  p = await until(project, (x) => countOf(x, 'pt-banner') === banner0 + 1, 20000);
  eq([p.quotes.length, p.quotes[0].payment], [1, '月末締め翌々月10日払い'], 'B が備品を足したあとの、サーバーの見積書（消えていない）');
  await saved(b);
  // A: 見積書の明細を直す（材料費（予算分）を 50,000 円に）→ B の足した備品は、消えない
  await q(a, 'quote-line-price').first().fill('50000');
  p = await until(project, (x) => x?.quotes?.[0]?.lines[1].unitPrice === 50000, 20000);
  eq(countOf(p, 'pt-banner'), banner0 + 1, 'A が見積書を直したあとの、サーバーの図（B の備品は、消えていない）');
  await saved(a);
  // A を、圏外にする（このあと、B が作る見積書の入れ物は、A には届かない）
  await A.offline(true);
  // B: 案件を使わずに、見積書を作る → 番号は、続き。取引先・発行者は、引き継ぐ。サーバーに、見積書の入れ物ができる（案件は、そのまま）
  await tab(b, '見積書');
  await q(b, 'quote-new').click();
  await q(b, 'quote-new-blank').click();
  await b.waitForSelector('[data-testid="quote-editor"]');
  eq([await q(b, 'quote-no').inputValue(), await q(b, 'quote-toName').inputValue(), await q(b, 'quote-issuer-name').inputValue()], ['0000002', '架空商事株式会社', 'テスト工房'], 'B が、案件を使わずに作った見積書（番号・取引先・発行者）');
  await q(b, 'quote-line-add').click();
  await q(b, 'quote-line-name').fill('オプション一式');
  await q(b, 'quote-line-price').fill('12000');
  const bx = await until(box, (x) => x?.quotes?.[0]?.lines?.[0]?.unitPrice === 12000 && x.quotes[0].lines[0].name === 'オプション一式', 20000);
  eq([bx?.name, bx?.quotes.length, bx?.quotes[0].no, bx?.quotes[0].toName], ['見積書（案件なし）', 1, '0000002', '架空商事株式会社'], 'サーバーの、見積書の入れ物');
  const all = (await server('v3')).projects;
  eq([all.length, (await project()).quotes.length], [2, 1], 'サーバーの案件の置き場所（案件 1 件 ＋ 見積書の入れ物 1 件）。案件の見積書は、そのまま');
  await saved(b);
  // A（圏外。B の作った入れ物は、届いていない）: 案件を使わずに、見積書を作る → つながっても、B の作った入れ物を、置き換えない
  // （入れ物の ID は、入れ物ごとに別。同じ ID で「作る」と、ほかの端末で作った見積書が、丸ごと消える）
  await tab(a, '見積書');
  eq(await q(a, 'quote-card').count(), 1, '前提: 圏外の A には、B の作った見積書は、届いていない');
  await q(a, 'quote-new').click();
  await q(a, 'quote-new-blank').click();
  await a.waitForSelector('[data-testid="quote-editor"]');
  eq(await q(a, 'quote-no').inputValue(), '0000002', '圏外の A が作った見積書の番号（B の見積書が見えていないので、同じ番号になる。番号は、手で直せる）');
  await q(a, 'quote-no').fill('0000003');
  await q(a, 'quote-line-add').click();
  await q(a, 'quote-line-name').fill('圏外で作った行');
  await q(a, 'quote-line-price').fill('7000');
  await until(() => syncLabel(a), (t) => t.includes('未送信'), 8000);
  await sleep(1200);
  eq((await boxes()).length, 1, '前提: 圏外の間は、A の作った見積書は、届いていない');
  await A.offline(false);
  const two = await until(boxes, (xs) => xs.length === 2 && xs.every((x) => x.quotes?.length === 1) && xs.some((x) => x.quotes[0].lines?.[0]?.unitPrice === 7000), 45000);
  eq(two.map((x) => [x.name, x.quotes[0].no, x.quotes[0].lines[0]?.name, x.quotes[0].lines[0]?.unitPrice]).sort((m, n) => m[1].localeCompare(n[1])),
    [['見積書（案件なし）', '0000002', 'オプション一式', 12000], ['見積書（案件なし）', '0000003', '圏外で作った行', 7000]],
    'サーバーの、見積書の入れ物（2 つ。B の作った見積書は、消えていない）');
  eq([(await server('v3')).projects.length, (await project()).quotes.length], [3, 1], 'サーバーの案件の置き場所（案件 1 件 ＋ 見積書の入れ物 2 つ）。案件の見積書は、そのまま');
  await saved(a);
  // A・B: 「見積書」のタブに、3 件とも出る（番号の新しいものが上）。案件の一覧には、見積書の入れ物は出ない
  await q(a, 'quote-back').click();
  eq(await until(() => q(a, 'quote-card').count(), (n) => n === 3, 20000), 3, 'A の「見積書」のタブ（案件の見積書 ＋ 案件を使わずに作った見積書 2 件）');
  const cards = (await q(a, 'quote-card').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
  ok(cards[0].includes('圏外で作った行') && cards[0].includes('No. 0000003') && cards[0].includes('¥7,700（税込）')
    && cards[1].includes('オプション一式') && cards[1].includes('No. 0000002') && cards[1].includes('¥13,200（税込）')
    && cards[2].includes('No. 0000001') && cards[2].includes('¥220,000（税込）'), `A の「見積書」のタブの内容: ${cards.join(' ／ ')}`);
  eq(await projectRows(a), ['ikyu'], 'A の案件の一覧（見積書の入れ物は、出ない）');
  await q(b, 'quote-back').click();
  eq(await until(() => q(b, 'quote-card').count(), (n) => n === 3, 20000), 3, 'B の「見積書」のタブにも、A が圏外で作った見積書が出る');
  // B: 次に、案件を使わずに作る見積書は、空きのある入れ物に入る（入れ物は、増えない）。番号は、続き
  await q(b, 'quote-new').click();
  await q(b, 'quote-new-blank').click();
  await b.waitForSelector('[data-testid="quote-editor"]');
  eq(await q(b, 'quote-no').inputValue(), '0000004', 'B が、続けて作った見積書の番号');
  const after = await until(boxes, (xs) => xs.reduce((n, x) => n + (x.quotes?.length ?? 0), 0) === 3, 20000);
  eq([after.length, after.map((x) => x.quotes.length).sort()], [2, [1, 2]], 'サーバーの、見積書の入れ物（2 つのまま。空きのある入れ物に、足される）');
  await saved(b);
  // A: 読み込み直しても、残る（案件の見積書: 50,000 ＋ 30,000 × 5 ＝ 200,000 円 ＋ 消費税 10% ＝ 220,000 円）
  const a2 = await reopen(A);
  eq(await projectRows(a2), ['ikyu'], '読み込み直したあとの A の案件の一覧');
  await tab(a2, '見積書');
  eq(await until(() => q(a2, 'quote-card').count(), (n) => n === 4, 20000), 4, '読み込み直したあとの A の「見積書」のタブ');
  await openProject(a2, 'ikyu');
  await sheet(a2, '見積書');
  eq(await until(() => q(a2, 'quote-card').count(), (n) => n === 1, 20000), 1, '読み込み直したあとの A の、案件の「見積書」のシート');
  const card = (await q(a2, 'quote-card').innerText()).replace(/\s+/g, ' ');
  ok(card.includes('架空商事株式会社') && card.includes('¥220,000（税込）'), `読み込み直したあとの A の、案件の見積書: ${card}`);
  eq([...(await notices(a2)), ...(await notices(b))].filter((t) => t.includes('反映していません') || t.includes('保存できません')), [], 'どちらの端末にも、保存できなかった旨の知らせは出ない');
  eq([...A.errors, ...B.errors], [], 'ブラウザのエラーが無いこと');
}, V3);

add('F18', '共有データでも、販促物の控えを付けられる（Version 7.1）。控えは、案件の図に、プレビュー画像は、案件の行（図に置く画像とは、別の項目）に保存され、ほかの端末の一覧にも出る。ほかの端末が備品を足しても・同じパーツの設置メモを足しても、消えない。控えのあるパーツを消すと、画像も案件の行から外れ、「元に戻す」で、画像ごと戻る。読み込み直しても、残る', async ({ device: mk }) => {
  const { A, B, a, b, p0 } = await bothOnLayout(mk);
  const banner0 = countOf(p0, 'pt-banner');
  const slot = p0.layout.items.find((i) => ['pt-pop-l', 'pt-pop-s', 'pt-banner'].includes(i.partTypeId));
  const thumbKeys = (p) => Object.keys(p.promoImages ?? {});
  const promoAt = (p) => itemOf(p, slot.id)?.promo;
  const t = (page, id) => page.locator(`[data-testid="${id}"]`);
  const openList = async (page) => { if (!(await t(page, 'promo-list').evaluate((el) => el.open))) await t(page, 'promo-list').locator('summary').click(); };
  eq([thumbKeys(p0).length, p0.layout.items.filter((i) => i.promo).length, Object.keys(p0.images ?? {}).length], [0, 0, 0], '前提: 控え・画像は、まだ無い');
  // A: 一覧の 1 行目（置いた順で、初めのバナー・POP）を選び、プレビュー画像と名称を入れる
  await openList(a);
  await t(a, 'promo-row').first().click();
  const [fc] = await Promise.all([a.waitForEvent('filechooser'), t(a, 'promo-pick').click()]);
  await fc.setFiles({ name: 'pop.png', mimeType: 'image/png', buffer: await checkerPng(a) });
  let p = await until(firstProject, (x) => !!promoAt(x)?.img && thumbKeys(x).length === 1, 20000);
  const img = promoAt(p)?.img, th = p.promoImages?.[img];
  ok(th && th.src.startsWith('data:image/jpeg;base64,') && th.src.length <= 30000 && Math.max(th.w, th.h) <= 400, `サーバーの案件の行のプレビュー画像（${th?.src.slice(0, 22)}… ${th?.src.length} 字・${th?.w}×${th?.h}）`);
  eq(Object.keys(p.images ?? {}).length, 0, 'プレビュー画像は、図に置く画像（images）には、入らない');
  await t(a, 'promo-name').fill('体験メニュー ポスター');
  p = await until(firstProject, (x) => promoAt(x)?.name === '体験メニュー ポスター', 20000);
  same(promoAt(p), { name: '体験メニュー ポスター', img }, 'サーバーの案件の図の、控え');
  eq([p.layout.version, p.layout.items.length], [p0.layout.version, p0.layout.items.length], '控えを書いても、版・備品の数は、変わらない');
  await saved(a);
  // B: 一覧に、控えと、同じ画像が出る
  await openList(b);
  const rowB = t(b, 'promo-row').first();
  eq(await until(() => rowB.locator('img').count(), (n) => n === 1, 20000), 1, 'B の一覧に、プレビュー画像が出る');
  ok((await rowB.locator('img').getAttribute('src')) === th.src, 'B の一覧の画像（サーバーの画像と同じ）');
  ok((await until(() => rowB.innerText(), (x) => x.includes('体験メニュー ポスター'), 20000)).includes('体験メニュー ポスター'), 'B の一覧に、名称が出る');
  // B: 備品を足す（図の変更）→ サーバーの控え・画像は、残る
  await addBanner(b);
  p = await until(firstProject, (x) => countOf(x, 'pt-banner') === banner0 + 1, 20000);
  same([promoAt(p), p.promoImages], [{ name: '体験メニュー ポスター', img }, { [img]: th }], 'B が備品を足したあとの、サーバーの控えと画像（消えていない）');
  await saved(b);
  // B: 同じパーツに、設置メモを足す → サーバーと、A の一覧に出る。画像は、そのまま
  await rowB.click();
  await t(b, 'promo-memo').fill('入口の右');
  p = await until(firstProject, (x) => promoAt(x)?.memo === '入口の右', 20000);
  same([promoAt(p), p.promoImages], [{ name: '体験メニュー ポスター', memo: '入口の右', img }, { [img]: th }], 'B が設置メモを足したあとの、サーバーの控えと画像');
  await saved(b);
  ok((await until(() => t(a, 'promo-row').first().innerText(), (x) => x.includes('入口の右'), 20000)).includes('入口の右'), 'A の一覧に、B の設置メモが出る');
  eq(await t(a, 'promo-row').first().locator('img').count(), 1, 'A の一覧の画像は、出たまま');
  // A: 控えのあるパーツを消す → 案件の行から、画像も外れる。B の一覧からも、画像が消える（B の備品は、残る）
  await t(a, 'promo-row').first().click();
  await selPanel(a).getByRole('button', { name: '削除', exact: true }).click();
  p = await until(firstProject, (x) => !itemOf(x, slot.id) && thumbKeys(x).length === 0, 20000);
  eq([!!itemOf(p, slot.id), thumbKeys(p).length, 'promoImages' in p, countOf(p, 'pt-banner')], [false, 0, false, banner0 + 1 - (slot.partTypeId === 'pt-banner' ? 1 : 0)], '控えのあるパーツを消したあとのサーバー（画像も外れる。B の備品は、残る）');
  eq(await until(() => t(b, 'promo-row').locator('img').count(), (n) => n === 0, 20000), 0, 'B の一覧からも、画像が消える');
  await saved(a);
  // A: 「元に戻す」→ 控えも、画像も戻る（サーバー・B の一覧）
  await undoBtn(a).click();
  p = await until(firstProject, (x) => !!promoAt(x)?.img && thumbKeys(x).length === 1, 20000);
  same([promoAt(p), p.promoImages], [{ name: '体験メニュー ポスター', memo: '入口の右', img }, { [img]: th }], '「元に戻す」のあとの、サーバーの控えと画像（消す前と同じ）');
  eq(await until(() => t(b, 'promo-row').locator('img').count(), (n) => n === 1, 20000), 1, 'B の一覧にも、画像が戻る');
  await saved(a);
  // A: 読み込み直しても、残る
  const a2 = await reopen(A);
  await openProject(a2, 'ikyu');
  await sheet(a2, 'レイアウト');
  await a2.waitForSelector('svg.layout-svg');
  await openList(a2);
  eq(await until(() => t(a2, 'promo-row').locator('img').count(), (n) => n === 1, 20000), 1, '読み込み直したあとの A の一覧にも、画像が出る');
  ok((await t(a2, 'promo-row').locator('img').first().getAttribute('src')) === th.src, '読み込み直したあとの A の一覧の画像（サーバーの画像と同じ）');
  p = await firstProject();
  same([promoAt(p), p.promoImages, countOf(p, 'pt-banner')], [{ name: '体験メニュー ポスター', memo: '入口の右', img }, { [img]: th }, banner0 + 1], '読み込み直したあとも、サーバーの案件は、そのまま');
  eq([...(await notices(a2)), ...(await notices(b))].filter((x) => x.includes('反映していません') || x.includes('保存できません')), [], 'どちらの端末にも、保存できなかった旨の知らせは出ない');
  eq([...A.errors, ...B.errors], [], 'ブラウザのエラーが無いこと');
}, V3);

add('F19', '共有データでも、控えだけを「元に戻す」で戻したときに、版は、進まない（Version 7.1）。図を変えて（次の版・未出力）、控えを書き、その版を出力したあとで、控えを戻す場合（共有データでは、保存のたびに、図が、同じ内容の、別の入れ物に作り直される。入れ物で見比べると、控えを戻すだけで、出力済みの図が、次の版になってしまう）。続けて、図の変更を戻すと、これまでどおり、その図を出力したときの版に戻る', async ({ device: mk }) => {
  const { A, a, p0 } = await bothOnLayout(mk);
  const slot = p0.layout.items.find((i) => ['pt-pop-l', 'pt-pop-s', 'pt-banner'].includes(i.partTypeId));
  const promoAt = (p) => itemOf(p, slot.id)?.promo;
  const t = (page, id) => page.locator(`[data-testid="${id}"]`);
  const status = () => t(a, 'version-state').getAttribute('data-status');
  /** 図を出力する（画像） */
  const exportPng = async () => {
    const [dl] = await Promise.all([a.waitForEvent('download'), t(a, 'export-png').click()]);
    await dl.path();
    await a.waitForFunction(() => !document.querySelector('[data-testid="export-png"]')?.disabled);
  };
  /** サーバーの図の [版, その版を出力済みか] */
  const versionOf = (p) => [p.layout.version, p.layout.issued.some((r) => r.version === p.layout.version)];
  /** 保存が往復するのを待つ（保存済みになったあと、サーバーから届いた内容に、入れ替わるまで） */
  const settled = async () => { await saved(a); await a.waitForTimeout(1500); };
  // 先に、図を出力する（出力済みの版 v0）
  await exportPng();
  let p = await until(firstProject, (x) => x.layout.issued.some((r) => r.version === x.layout.version), 20000);
  const v0 = p.layout.version, n0 = countOf(p, 'pt-banner');
  eq([versionOf(p), await until(status, (x) => x === 'issued', 8000)], [[v0, true], 'issued'], '前提: 出力済みの版');
  await settled();
  // 図を変える（備品を足す）→ 次の版（未出力）
  await addBanner(a);
  p = await until(firstProject, (x) => countOf(x, 'pt-banner') === n0 + 1, 20000);
  eq([versionOf(p), await until(status, (x) => x === 'draft', 8000)], [[v0 + 1, false], 'draft'], '前提: 図を変えると、次の版（未出力）になる');
  await settled();
  // 控えを書く（版は、そのまま）→ その版を、出力する
  if (!(await t(a, 'promo-list').evaluate((el) => el.open))) await t(a, 'promo-list').locator('summary').click();
  await t(a, 'promo-row').first().click();
  await t(a, 'promo-name').fill('体験メニュー ポスター');
  p = await until(firstProject, (x) => promoAt(x)?.name === '体験メニュー ポスター', 20000);
  eq(versionOf(p), [v0 + 1, false], '控えを書いても、版は、そのまま');
  await settled();
  await exportPng();
  p = await until(firstProject, (x) => x.layout.issued.some((r) => r.version === v0 + 1), 20000);
  eq([versionOf(p), await until(status, (x) => x === 'issued', 8000)], [[v0 + 1, true], 'issued'], '前提: 次の版を、出力した');
  await settled();
  // 「元に戻す」1 回目: 控えだけが戻る。図は変わらないので、出力済みの版は、そのまま
  await undoBtn(a).click();
  p = await until(firstProject, (x) => !promoAt(x), 20000);
  await settled();
  p = await firstProject();
  eq([versionOf(p), countOf(p, 'pt-banner'), await status()], [[v0 + 1, true], n0 + 1, 'issued'], '控えだけを「元に戻す」で戻しても、出力済みの版は、そのまま（次の版に進まない。備品は、そのまま）');
  // 「元に戻す」2 回目: 図の変更（足した備品）が戻る → これまでどおり、その図を出力したときの版（初めの版）に戻る
  await undoBtn(a).click();
  p = await until(firstProject, (x) => countOf(x, 'pt-banner') === n0, 20000);
  await settled();
  p = await firstProject();
  eq([versionOf(p), await status()], [[v0, true], 'issued'], '図の変更を戻したときは、これまでどおり、その図を出力したときの版に戻る');
  eq(A.errors, [], 'ブラウザのエラーが無いこと');
}, V3);

add('F20', '共有データでも、会場の基本レイアウトを登録できる（Version 7.3）。会場の行に保存され、会場の雛形・会場費・メモは、変わらない。ほかの端末の「何から作るか」に、サムネイルつきで出て、そこから作った案件は、共有データに入る（案件名・コンテンツ・スタッフ配置は、空から）。ほかの端末が、会場のメモを直しても、基本レイアウトは消えない。登録し直すときは、確かめてから。登録し直しても、ほかの端末のメモ・作ってある案件は、変わらない。圏外のとき（最新の内容を、受け取れていない間）は、登録しない。読み込み直しても、残る', async ({ device: mk }) => {
  const { A, B, a, b, p0 } = await bothOnLayout(mk);
  const t = (page, id) => page.locator(`[data-testid="${id}"]`);
  const venueOf = async () => (await server('v3')).venues.find((v) => v.id === p0.venueId);
  const projectOf = async (id) => (await server('v3')).projects.find((p) => p.id === id);
  const plain = ({ base, order, rev, updatedBy, updatedAt, ...x }) => x;      // 基本レイアウトと、管理用の項目を除いた、会場の中身
  const v0 = await venueOf();
  ok(v0 && !('base' in v0), '前提: 共有の会場に、基本レイアウトは無い');
  // A: 「この配置を会場の基本レイアウトに登録」→ 会場の行に、いまの配置の写しが入る。会場の、ほかの項目は、変わらない
  await t(a, 'base-save').click();
  const v1 = await until(venueOf, (v) => !!v?.base, 20000);
  eq([v1.base.layout.items.length, v1.base.layout.env.length, v1.base.layout.version], [p0.layout.items.length, p0.layout.env.length, 1], 'サーバーの会場の行の、基本レイアウト（いまの配置の写し）');
  same(plain(v1), plain(v0), '登録しても、会場の雛形・会場費・メモは、変わらない');
  same((await projectOf(p0.id)).layout, p0.layout, '登録しても、案件の図は、変わらない');
  await saved(a);
  eq(A.dialogs.filter((x) => x.includes('基本レイアウト')), [], '未登録のときは、確かめずに登録する');
  // B: 案件の一覧 → 新しいレイアウト → 会場 → 何から作るか。A が登録した基本レイアウトが、サムネイルつきで出る
  await b.getByRole('button', { name: '← 案件一覧' }).click();
  await t(b, 'new-layout').click();
  await t(b, 'new-layout-venue').first().click();
  await t(b, 'new-layout-how').waitFor();
  const card = t(b, 'new-layout-from-base');
  eq([await until(() => card.isDisabled(), (x) => x === false, 20000), await card.locator('svg').count()], [false, 1], 'B の「基本レイアウトから作成」（押せる・サムネイルが出る）');
  await card.click();
  await b.waitForSelector('.pv svg.layout-svg');
  const made = (await until(() => server('v3'), (s) => s.projects.length === 2, 20000)).projects.find((p) => p.id !== p0.id);
  eq([made.name, made.venueId, made.layout.items.length, made.layout.env.length, made.contents.length, made.assignments.length],
    ['', p0.venueId, p0.layout.items.length, p0.layout.env.length, 0, 0], 'B が作った案件（サーバー）: 図は、基本レイアウトのとおり。案件名・コンテンツ・スタッフ配置は、空から');
  await saved(b);
  // B: 会場のメモを直す → サーバーの基本レイアウトは、消えない
  await b.getByRole('button', { name: '← 案件一覧' }).click();
  await tab(b, '会場');
  await b.locator('[data-c="memo"]').first().fill('搬入口は裏');
  await b.locator('[data-c="memo"]').first().blur();
  const v2 = await until(venueOf, (v) => v?.memo === '搬入口は裏', 20000);
  same(v2.base, v1.base, 'ほかの端末が、会場のメモを直しても、基本レイアウトは、そのまま');
  await saved(b);
  // A: バナーを足して、登録し直す（確かめる窓に、OK で答える）。B のメモ・B が作った案件は、変わらない
  await addBanner(a);
  await until(() => projectOf(p0.id), (p) => countOf(p, 'pt-banner') === countOf(p0, 'pt-banner') + 1, 20000);
  await until(() => a.locator('[data-testid="base-hint"]').innerText(), (x) => x.includes('登録済みです'), 20000);
  await t(a, 'base-save').click();
  const v3 = await until(venueOf, (v) => v?.base?.layout.items.length === p0.layout.items.length + 1, 20000);
  ok(A.dialogs.some((x) => x.includes('基本レイアウトが登録済みです') && x.includes('置き換えますか')), `登録し直す前に、確かめる（窓: ${JSON.stringify(A.dialogs)}）`);
  eq([v3.memo, v3.base.layout.items.length], ['搬入口は裏', p0.layout.items.length + 1], 'A が登録し直したあと: B が直したメモは、消えない・基本レイアウトは、いまの配置');
  same((await projectOf(made.id)).layout, made.layout, '基本レイアウトを登録し直しても、作ってある案件の図は、変わらない');
  await saved(a);
  // A: 圏外のとき（共有データの最新の内容を、受け取れていない間）は、登録しない（ほかの端末の登録を、確かめずに置き換えないように）。サーバーの基本レイアウトは、変わらない
  await a.context().setOffline(true);
  await until(() => syncLabel(a), (x) => x.includes('オフライン'), 20000);
  const nd = A.dialogs.length;
  await t(a, 'base-save').click();
  await until(() => A.dialogs.length, (n) => n > nd, 8000);
  const offDialogs = A.dialogs.slice(nd);
  ok(offDialogs.some((x) => x.includes('最新の内容を確認できていない') && x.includes('基本レイアウトを登録できません')) && !offDialogs.some((x) => x.includes('置き換えますか')), `圏外のときの窓: ${JSON.stringify(offDialogs)}`);
  await a.context().setOffline(false);
  await saved(a);
  same((await venueOf()).base, v3.base, '圏外のときに押しても、サーバーの基本レイアウトは、変わらない（圏内に戻ったあとも）');
  // A: 読み込み直しても、残る（会場の一覧に「登録済み」）
  const a2 = await reopen(A);
  await tab(a2, '会場');
  const rowText = await until(() => a2.locator('.grid tbody tr').first().innerText(), (x) => x.includes('登録済み'), 20000);
  ok(rowText.includes(`登録済み（パーツ ${p0.layout.items.length + 1}）`), `読み込み直したあとの、会場の一覧: ${rowText.replace(/\s+/g, ' ')}`);
  same((await venueOf()).base, v3.base, '読み込み直しても、サーバーの基本レイアウトは、そのまま（送り直さない）');
  eq([...(await notices(a2)), ...(await notices(b))].filter((x) => x.includes('反映していません') || x.includes('保存できません')), [], 'どちらの端末にも、保存できなかった旨の知らせは出ない');
  eq([...A.errors, ...B.errors], [], 'ブラウザのエラーが無いこと');
}, V3);

add('F21', '共有データでも、新しいアイテムを登録できる（Version 7.4）。レイアウトの「＋ 新しいアイテム」で登録したパーツは、形・色・絵・設置区分などの項目ごと、共有のパーツに入り、ほかの端末の図・「＋ 備品」の並びにも出る。ほかの端末が、同じアイテムを置いても、どちらも残る。「最背面へ」で決めた重なり順は、案件の図に保存され、ほかの端末の図にも出る。読み込み直しても、残る（パーツを、送り直さない）', async ({ device: mk }) => {
  const { A, B, a, b, p0 } = await bothOnLayout(mk);
  const t = (page, id) => page.locator(`[data-testid="${id}"]`);
  const partOf = async (name) => (await server('v3')).partTypes.find((x) => x.name === name);
  const projectOf = async () => (await server('v3')).projects.find((p) => p.id === p0.id);
  const trees = (p, id) => p.layout.items.filter((i) => i.partTypeId === id);
  const icons = (page) => page.locator('.pv svg.layout-svg g[data-icon="tree"]').count();
  const n0 = (await server('v3')).partTypes.length;
  // A: 「＋ 新しいアイテム」→ 候補「クリスマスツリー」→ 登録して、図に置く
  await t(a, 'quick-part-new').click();
  await t(a, 'item-preset').filter({ hasText: 'クリスマスツリー' }).click();
  await t(a, 'item-submit').click();
  const tree = await until(() => partOf('クリスマスツリー'), (x) => !!x, 20000);
  eq([tree.shortName, tree.shape, tree.tone, tree.icon, tree.heightCm, tree.widthCm, tree.unitCost, tree.stockQty], ['ツリー', 'ellipse', 'green', 'tree', 180, 100, 0, 0], 'サーバーのパーツの行（形・色・絵・高さ。単価 0 円）');
  eq((await server('v3')).partTypes.length, n0 + 1, 'サーバーのパーツは、1 行だけ増える');
  const p1 = await until(projectOf, (p) => trees(p, tree.id).length === 1, 20000);
  const mine = trees(p1, tree.id)[0];
  await saved(a);
  // B: 図に、A が置いたもの（絵つき）が出る。「＋ 備品」の並びから、B も 1 個置く → どちらも残る
  eq(await until(() => icons(b), (n) => n === 1, 20000), 1, 'B の図に、A が置いたもの（絵つき）が出る');
  await t(b, `quick-part-${tree.id}`).click();
  await until(projectOf, (p) => trees(p, tree.id).length === 2, 20000);
  await saved(b);
  eq(await until(() => icons(a), (n) => n === 2, 20000), 2, 'A の図に、B が置いたものも出る（A が置いたものは、消えない）');
  // A: 自分が置いたものを選んで、「最背面へ」→ 案件の図に、重なり順が保存される。B の図でも、テーブルより奥に描く
  await a.locator('svg.layout-svg').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  // B が置いたもの（同じ大きさ）が、近くに重なっていることがある。自分が置いたものだけが見えている点を探して、押す
  const other = trees(await projectOf(), tree.id).find((i) => i.id !== mine.id);
  const free = [[8, 50], [92, 50], [50, 8], [50, 92]].map(([dx, dy]) => [mine.x + dx, mine.y + dy]).find(([x, y]) => !(x >= other.x && x <= other.x + 100 && y >= other.y && y <= other.y + 100));
  ok(!!free, `前提: A が置いたものの、押せる所がある（A ${mine.x},${mine.y}／B ${other.x},${other.y}）`);
  const q = await a.evaluate(([x, y]) => { const s = document.querySelector('svg.layout-svg'); const m = new DOMPoint(x, y).matrixTransform(s.getScreenCTM()); return { x: m.x, y: m.y }; }, free);
  await a.mouse.click(q.x, q.y);
  await until(() => a.locator('.panel--sel').innerText(), (x) => x.includes('クリスマスツリー'), 8000);
  await t(a, 'item-back').click();
  const p3 = await until(projectOf, (p) => (p.layout.items.find((i) => i.id === mine.id)?.z ?? 0) < 0, 20000);
  eq(p3.layout.items.map((i) => i.id), (await projectOf()).layout.items.map((i) => i.id), '重なり順を変えても、パーツの並びは、変わらない');
  await saved(a);
  const backOnB = () => b.evaluate(() => {
    const svg = document.querySelector('.pv svg.layout-svg');
    const first = svg.querySelector('g[data-icon="tree"]'), tables = [...svg.querySelectorAll('rect[fill="#e8c49c"]')];
    return !!first && tables.length > 0 && tables.every((r) => !!(first.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING));
  });
  eq(await until(backOnB, (x) => x === true, 20000), true, 'B の図でも、「最背面へ」にしたものは、テーブルより奥に描く');
  // A: 読み込み直しても、残る（パーツの行は、送り直さない）
  const a2 = await reopen(A);
  await tab(a2, 'パーツ');
  const row = await until(() => a2.locator('[data-c="name"]').evaluateAll((els) => els.findIndex((el) => el.value === 'クリスマスツリー')), (i) => i >= 0, 20000);
  const cell = (key) => a2.locator('.grid').first().locator('tbody tr').nth(row).locator(`[data-c="${key}"]`);
  eq([await cell('shape').inputValue(), await cell('tone').inputValue(), await cell('icon').inputValue(), await cell('heightCm').inputValue()], ['ellipse', 'green', 'tree', '180'], '読み込み直したあとの「パーツ」の行');
  same(await partOf('クリスマスツリー'), tree, '読み込み直しても、サーバーのパーツの行は、そのまま（送り直さない）');
  eq([...(await notices(a2)), ...(await notices(b))].filter((x) => x.includes('反映していません') || x.includes('保存できません')), [], 'どちらの端末にも、保存できなかった旨の知らせは出ない');
  eq([...A.errors, ...B.errors], [], 'ブラウザのエラーが無いこと');
}, V3);

await runFile('Version 3 で追加した確認項目', stopLegacyApp);
