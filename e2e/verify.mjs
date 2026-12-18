#!/usr/bin/env node
// 実ブラウザ（Chromium）での動作確認。`npm test`（計算・警告・版数などの単体テスト）では確かめられない、
// 「画面で実際に操作したときの挙動」を自動操作で確認する。実機確認の前の先回り検証用。
//
// 使い方:
//   node e2e/verify.mjs                                   … 開発サーバーを自分で起動して確認
//   BASE_URL=http://127.0.0.1:5173/ node e2e/verify.mjs   … 起動済みのサーバーを確認
//   ONLY=E node e2e/verify.mjs                            … 記号が E で始まる項目だけ
//
// 必要なもの: playwright と Chromium（このリポジトリの依存には入れていない）。
//   見つからない場合は `npm i -D playwright && npx playwright install chromium`、
//   または PLAYWRIGHT_PATH=<playwright の入った node_modules> を指定する。
// 確認していないもの: Firebase へのログインと同期、Safari / iPhone / iPad、日本語入力（IME）の実キー操作。
import { spawn } from 'node:child_process';
import path from 'node:path';
import { ROOT, loadPlaywright } from './playwright.mjs';

// ── 小道具 ──────────────────────────────────────────────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const yenNum = (s) => Number(String(s).replace(/[^\d.-]/g, ''));
function eq(actual, expected, label) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: 期待 ${e} ／ 実際 ${a}`);
}
function ok(cond, label) { if (!cond) throw new Error(label); }
/** 条件が満たされるまで待つ（最大 4 秒）。最後の値を返す */
async function until(fn, pred = (v) => !!v, timeout = 4000) {
  const t0 = Date.now();
  let v;
  for (;;) {
    v = await fn();
    if (pred(v) || Date.now() - t0 > timeout) return v;
    await sleep(60);
  }
}

// ── 画面操作 ────────────────────────────────────────────────
const tab = (page, label) => page.locator('.app__tabs button', { hasText: label }).click();
const sheet = (page, label) => page.locator('.sheettabs button', { hasText: label }).click();
async function loadSample(page) {
  await tab(page, 'データ');
  await page.getByRole('button', { name: 'サンプルデータを読み込む' }).click();
  await page.waitForSelector('text=案件一覧');
}
/** ラソラ札幌 11/13〜17 の案件を開く。無ければ（V1 など）先頭の案件を開く */
async function openTarget(page) {
  // スマホ幅では、案件一覧はカード（カード全体を押して開く。Version 4）。それ以外は表の「開く」
  if (await page.locator('[data-testid="project-cards"]').count()) {
    const card = page.locator('[data-testid="project-card"]', { hasText: '11/13' });
    const found = (await card.count()) > 0;
    await (found ? card.first() : page.locator('[data-testid="project-card"]').first()).locator('.pcard__open').click();
    await page.waitForSelector('.sheettabs');
    return found;
  }
  const lasora = page.locator('.grid tbody tr', { hasText: '11/13' });
  const isLasora = (await lasora.count()) > 0;
  await (isLasora ? lasora.first() : page.locator('.grid tbody tr').first()).getByRole('button', { name: '開く', exact: true }).click();
  await page.waitForSelector('.sheettabs');
  return isLasora;
}
async function setup(page) { await loadSample(page); return openTarget(page); }
/** 試算サマリーを { 項目名: 金額 } で読む */
async function readEstimate(page) {
  await sheet(page, '試算');
  const rows = await page.locator('.est__summary tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent.trim())));
  const out = {};
  for (const [label, value] of rows) out[label.replace(/（.*$/, '')] = value;
  return out;
}
const warnCount = async (page) => Number(/警告 (\d+)件/.exec(await page.locator('.warnbtn').innerText())[1]);
const versionText = (page) => page.locator('.toolbar__ver').innerText().then((t) => t.replace(/\s+/g, ' '));
const partCount = async (page, id) => Number(await page.locator(`[data-testid="count-${id}"]`).innerText());
const issuedText = async (page) => ((await page.locator('.panel__hint', { hasText: '出力履歴' }).count()) ? page.locator('.panel__hint', { hasText: '出力履歴' }).innerText() : '');
const labelsOnFigure = (page) => page.locator('svg.layout-svg tspan').allTextContents();
async function clickAt(page, locator, frac) {
  const b = await locator.boundingBox();
  await page.mouse.click(b.x + b.width * frac, b.y + b.height / 2);
}
async function type(page, text) { for (const ch of text) await page.keyboard.type(ch); }
async function exportPdf(page) {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /PDF ダウンロード/ }).click()]);
  const stream = await dl.createReadStream();
  const chunks = [];
  for await (const c of stream) chunks.push(c);
  await page.waitForFunction(() => !document.querySelector('.toolbar button.primary')?.disabled);
  return { name: dl.suggestedFilename(), bytes: Buffer.concat(chunks) };
}

// ── 確認項目 ────────────────────────────────────────────────
const scenarios = [];
const add = (id, title, fn, opts = {}) => scenarios.push({ id, title, fn, opts });

// A. サンプルと試算
add('A1', 'サンプルを読み込むと、ラソラ札幌 11/13〜17 の案件が警告 0 件で開き、試算が期待値どおり', async ({ page }) => {
  await loadSample(page);
  const rows = await page.locator('.grid tbody tr').allInnerTexts();
  eq(rows.length, 2, '案件数');
  ok(rows.some((r) => r.includes('11/13(金)〜11/17(火)（5日）') && r.includes('ラソラ札幌') && r.includes('フラワーボトル')), 'ラソラ札幌 11/13〜17 の案件がサンプルにありません');
  ok(await openTarget(page), 'ラソラ案件を開けません');
  eq(await page.locator('.warnbtn').innerText().then((t) => t.replace(/\s+/g, ' ').trim()), '⚠ 警告 0件 ▼', '警告ボタン');
  const e = await readEstimate(page);
  eq([e['売上 計'], e['人件費'], e['材料費'], e['会場費'], e['備品費'], e['その他費用'], e['費用 計'], e['利益'], e['利益率']],
    ['¥400,000', '¥84,800', '¥97,350', '¥100,000', '¥29,000', '¥22,000', '¥333,150', '¥66,850', '16.7%'], '試算');
  ok(Object.values(e).some((v) => v === '70.0h／制作席 16席／その他 6脚'), `総労働時間／制作席／その他の椅子: ${JSON.stringify(e)}`);
  eq(e['参考: 必要な回転数'], '3.8回', '必要な回転数（300 個 ÷（16 席 × 5 日）＝ 3.75）');
});
add('A2', '再読み込み（F5）してもデータが残る', async ({ page }) => {
  await loadSample(page);
  const before = await page.locator('.grid tbody tr').allInnerTexts();
  await sleep(1200);
  await page.reload();
  eq(await page.locator('.grid tbody tr').allInnerTexts(), before, '案件一覧');
});

add('A3', '入力した直後に再読み込みしても、最後の入力が消えない', async ({ page }) => {
  await setup(page);
  await sleep(1200);
  const memo = () => page.locator('table.kv tr', { hasText: 'メモ' }).locator('input');
  await memo().fill('直前の入力');
  await page.reload();                     // 待たずに再読み込み
  await openTarget(page);
  eq(await memo().inputValue(), '直前の入力', 'メモ');
});

add('A4', 'ブラウザの保存領域がいっぱいで「この端末だけのデータ」を保存できないときは、その旨を 1 回だけ知らせる', async ({ page }) => {
  await setup(page);
  const notices = () => page.locator('[data-testid="notices"] li').allInnerTexts();
  const memo = () => page.locator('table.kv tr', { hasText: 'メモ' }).locator('input');
  eq(await notices(), [], '保存できている間は、何も表示されないこと');
  // 保存を失敗させる（容量超過の模擬）
  await page.evaluate(() => {
    const orig = Storage.prototype.setItem;
    window.__restore = () => { Storage.prototype.setItem = orig; };
    Storage.prototype.setItem = function (k, v) { if (k === 'kkl_workshop_v1') throw new DOMException('quota', 'QuotaExceededError'); return orig.call(this, k, v); };
  });
  await memo().fill('保存できない入力 1');
  const shown = await until(notices, (n) => n.length > 0);
  ok(shown.length === 1 && shown[0].includes('保存できませんでした') && shown[0].includes('バックアップ'), `表示: ${JSON.stringify(shown)}`);
  await memo().fill('保存できない入力 2');
  await sleep(300);
  eq((await notices()).length, 1, '続けて失敗しても、表示は 1 件のまま');
  // 保存できるようになれば、次の変更は保存される
  await page.evaluate(() => window.__restore());
  await memo().fill('保存できた入力');
  await sleep(300);
  await page.reload();
  await openTarget(page);
  eq(await memo().inputValue(), '保存できた入力', '再読み込み後のメモ');
});

// B. 数値入力
add('B1', '0 が入っている欄をクリックして 120 と打つと 120 になる（クリック位置によらない）', async ({ page }) => {
  await setup(page);
  await page.getByRole('button', { name: '＋ コンテンツを追加' }).click();
  const cell = page.locator('[data-c="plannedCount"]').nth(1);
  const got = [];
  for (const frac of [0.1, 0.5, 0.9, 0.97]) {
    await cell.fill('0');
    await page.locator('h3').first().click();
    await clickAt(page, cell, frac);
    await type(page, '120');
    await page.locator('h3').first().click();
    got.push(await cell.inputValue());
  }
  eq(got, ['120', '120', '120', '120'], '予定個数（左端・中央・右寄り・右端をクリック）');
  await page.getByRole('button', { name: '＋ 費目を追加' }).click();
  const amount = page.locator('[data-c="amount"]').last();
  await clickAt(page, amount, 0.5);
  await type(page, '5000');
  await page.locator('h3').first().click();
  eq(await amount.inputValue(), '5000', 'その他費用の金額');
  const fee = page.locator('table.kv tr', { hasText: '会場費：固定額' }).locator('input');
  await clickAt(page, fee, 0.5);
  await type(page, '30000');
  await page.locator('h3').first().click();
  eq(await fee.inputValue(), '30000', '会場費：固定額');
});
add('B2', '値が入っている欄をクリックして打つと、その数字に置き換わる（休憩 60 → 45）', async ({ page }) => {
  await setup(page);
  await sheet(page, 'スタッフ配置');
  const brk = page.locator('[data-c="breakMinutes"]').first();
  eq(await brk.inputValue(), '60', '休憩（初期値）');
  await clickAt(page, brk, 0.5);
  await type(page, '45');
  await page.locator('h3').first().click();
  eq(await brk.inputValue(), '45', '休憩');
});
add('B3', '数値欄で ↑↓ キーを押したり、ホイールを回したりしても値が変わらない', async ({ page }) => {
  await setup(page);
  const cell = page.locator('[data-c="plannedCount"]').first();
  const before = await cell.inputValue();
  await cell.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  eq(await cell.inputValue(), before, '↑↓ キーの後');
  await cell.focus();
  const b = await cell.boundingBox();
  await page.mouse.move(b.x + 20, b.y + b.height / 2);
  await page.mouse.wheel(0, 120);
  await sleep(200);
  eq(await cell.inputValue(), before, 'ホイールの後');
  // 右端（スピンボタンがあった位置）をクリックしても変わらない
  await page.locator('h3').first().click();
  await clickAt(page, cell, 0.9);
  await page.locator('h3').first().click();
  eq(await cell.inputValue(), before, '右寄りをクリックした後');
});
add('B4', 'マイナス（-5）と小数（12.5）をそのまま入力できる', async ({ page }) => {
  await setup(page);
  const spare = page.locator('[data-c="sparePct"]').first();
  await spare.click(); await page.keyboard.press('Control+A'); await type(page, '-5');
  await page.locator('h3').first().click();
  eq(await spare.inputValue(), '-5', '予備率に -5');
  await spare.click(); await page.keyboard.press('Control+A'); await type(page, '12.5');
  await page.locator('h3').first().click();
  eq(await spare.inputValue(), '12.5', '予備率に 12.5');
  const rate = page.locator('table.kv tr', { hasText: '歩合' }).locator('input');
  await rate.click(); await type(page, '3.5');
  await page.locator('h3').first().click();
  eq(await rate.inputValue(), '3.5', '会場費の歩合に 3.5');
});
add('B5', '図面サイズに 1200 と打てる（Enter で確定）', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await page.getByRole('button', { name: '周辺環境（雛形）' }).click();
  const w = page.locator('label', { hasText: '図面サイズ(cm) 幅' }).locator('input');
  await w.click(); await page.keyboard.press('Control+A'); await type(page, '1200');
  await page.keyboard.press('Enter');
  const vb = await until(() => page.locator('svg.layout-svg').getAttribute('viewBox'), (v) => v.split(' ')[2] === '1200');
  eq(vb.split(' ')[2], '1200', '図面の幅');
  eq(await w.inputValue(), '1200', '入力欄');
});
add('B6', '日本語入力の変換確定の Enter ではセルが移動しない。通常の Enter は下のセルへ移動する', async ({ page }) => {
  await setup(page);
  await page.getByRole('button', { name: '＋ 費目を追加' }).click();
  const first = page.locator('[data-c="name"]').nth(0);
  const active = () => page.evaluate(() => `${document.activeElement?.dataset?.c}@${document.activeElement?.dataset?.r}`);
  await first.focus();
  await page.evaluate(() => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 229, which: 229, isComposing: true, bubbles: true, cancelable: true })));
  eq(await active(), 'name@0', '変換確定の Enter の後のフォーカス');
  await page.keyboard.press('Enter');
  eq(await active(), 'name@1', '通常の Enter の後のフォーカス');
  await page.keyboard.press('Shift+Enter');
  eq(await active(), 'name@0', 'Shift+Enter の後のフォーカス');
});

add('B7', 'Tab で入った欄の中をクリックすると、その位置にカーソルが入って追記できる（全部が置き換わらない）', async ({ page }) => {
  await setup(page);
  await page.locator('table.kv tr', { hasText: '状態' }).locator('select').focus();
  const fixed = page.locator('table.kv tr', { hasText: '固定売上' }).locator('input');
  // Tab で固定売上の欄まで進む（Version 4 で、間に「収支の計算方法」の切り替えが入った）
  for (let i = 0; i < 6 && !(await fixed.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
  ok(await fixed.evaluate((el) => el === document.activeElement), 'Tab で固定売上の欄に入れません');
  const before = await fixed.inputValue();
  const b = await fixed.boundingBox();
  await page.mouse.click(b.x + b.width - 6, b.y + b.height / 2);   // 数字の末尾あたり
  await type(page, '9');
  eq(await fixed.inputValue(), `${before}9`, '固定売上');
});
add('B8', '図面サイズ: 打ちかけのまま図をドラッグしても変更が消えない。空欄で離れても、同じ値を打ち直しても何も変わらない', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await exportPdf(page);                                            // V1 を出力済みにしておく
  await page.getByRole('button', { name: '周辺環境（雛形）' }).click();
  const w = page.locator('label', { hasText: '図面サイズ(cm) 幅' }).locator('input');
  const width = () => page.locator('svg.layout-svg').getAttribute('viewBox').then((v) => v.split(' ')[2]);
  await w.click(); await page.keyboard.press('Control+A'); await type(page, '1440.0'); await page.keyboard.press('Enter');
  eq(await versionText(page), '現在の版 V1（出力済み・編集すると V2 になります）', '同じ値を打ち直した後の版');
  await w.click(); await page.keyboard.press('Control+A'); await page.keyboard.press('Backspace');
  await page.locator('.panel__hint').first().click();
  eq([await width(), await versionText(page)], ['1440', '現在の版 V1（出力済み・編集すると V2 になります）'], '空欄で離れた後');
  await w.click(); await page.keyboard.press('Control+A'); await type(page, '1600');   // 確定しないまま…
  const t = await page.locator('svg.layout-svg text', { hasText: 'DECO HOME' }).first().boundingBox();
  await page.mouse.move(t.x + 5, t.y + 5);
  await page.mouse.down();                                          // …図の中の周辺環境をドラッグ
  await page.mouse.move(t.x + 45, t.y + 35, { steps: 5 });
  await page.mouse.up();
  eq(await until(width, (v) => v === '1600'), '1600', '打ちかけのままドラッグした後の図面の幅');
});

// C. スタッフ配置と警告
add('C1', '配置表のクリックで配置／解除でき、人件費が連動する', async ({ page }) => {
  await setup(page);
  const base = yenNum((await readEstimate(page))['人件費']);
  await sheet(page, 'スタッフ配置');
  const head = (await page.locator('.matrix thead th').allInnerTexts()).filter((t) => /\d+\/\d+\(/.test(t));
  const empty = page.locator('.matrix__cell:not(.is-on) button').first();
  const label = await empty.getAttribute('aria-label');
  ok(head.length > 0 && label, '配置表が表示されていません');
  const rows = await page.locator('[data-c="breakMinutes"]').count();
  await empty.click();
  const cellBtn = page.getByRole('button', { name: label, exact: true });
  eq(await cellBtn.innerText(), '10:00-18:00', 'クリック後のセル');
  eq(await page.locator('[data-c="breakMinutes"]').count(), rows + 1, '配置明細の行数');
  const cost = yenNum(await page.locator('.grid tbody tr').last().locator('td').nth(8).innerText());
  ok(cost > 0, `追加した配置の人件費が 0 です`);
  eq(yenNum((await readEstimate(page))['人件費']), base + cost, '試算の人件費');
  await sheet(page, 'スタッフ配置');
  await cellBtn.click();
  eq((await cellBtn.innerText()).trim(), '', 'もう一度クリックした後のセル');
  eq(yenNum((await readEstimate(page))['人件費']), base, '解除後の人件費');
});
add('C2', '掛け持ちになる配置は確認ダイアログで選べる（キャンセルなら配置されず、OK なら配置される＝禁止しない）', async ({ page, dialogs, setAnswer }) => {
  await loadSample(page);
  const row = page.locator('.grid tbody tr').last();
  await row.getByRole('button', { name: '複製', exact: true }).click();          // 同じ期間の案件ができる（スタッフ配置は引き継がない）
  await page.locator('.grid tbody tr').last().getByRole('button', { name: '開く', exact: true }).click();
  await sheet(page, 'スタッフ配置');
  eq(await page.locator('.matrix__cell.is-on').count(), 0, '複製した直後は、誰も配置されていない');
  const cell = page.locator('.matrix__cell button').first();        // スタッフA × 11/13（元の案件で配置済みの枠）
  setAnswer(false);
  await cell.click();                                               // 元の案件と掛け持ちになる → 確認 → キャンセル
  ok(dialogs.some((m) => m.includes('別案件') && m.includes('このまま配置しますか')), `確認ダイアログが出ていません: ${JSON.stringify(dialogs)}`);
  eq((await cell.innerText()).trim(), '', 'キャンセルした場合');
  setAnswer(true);
  await cell.click();                                               // OK
  eq(await cell.innerText(), '10:00-18:00', 'OK した場合');
  ok((await warnCount(page)) > 0, '掛け持ちの警告が案件に表示されていません');
});
add('C3', '明細で同じ人を同じ日に重ねると、警告が出てセルが黄色になるが、入力はそのまま残る', async ({ page }) => {
  await setup(page);
  await sheet(page, 'スタッフ配置');
  eq(await warnCount(page), 0, '最初の警告件数');
  const firstStaff = await page.locator('[data-c="staffId"]').first().inputValue();
  await page.getByRole('button', { name: '＋ 配置を追加' }).click();
  await page.locator('[data-c="staffId"]').last().selectOption(firstStaff);
  eq(await warnCount(page), 2, '重複させた後の警告件数（2 行とも）');
  ok((await page.locator('td.is-warn').count()) >= 2, '黄色のセルがありません');
  eq(await page.locator('[data-c="staffId"]').last().inputValue(), firstStaff, '入力した値');
  await page.locator('.warnbtn').click();
  ok((await page.locator('.warnlist li').allInnerTexts()).every((t) => t.includes('同じ時間帯に重複して配置されています')), '警告一覧の文言');
  await page.locator('.grid button[title="この行を削除"]').last().click();
  eq(await warnCount(page), 0, '重複を消した後の警告件数');
});

add('C4', '使用中のスタッフをマスタから消そうとすると確認が出る（キャンセルで残り、OK で消えて案件側に警告が出る）', async ({ page, dialogs, setAnswer }) => {
  await loadSample(page);
  await tab(page, 'スタッフ');
  const n = await page.locator('.grid tbody tr').count();
  setAnswer(false);
  await page.locator('.grid button[title="この行を削除"]').first().click();
  ok(dialogs.at(-1)?.includes('使われています') && dialogs.at(-1)?.includes('削除しますか'), `確認ダイアログ: ${dialogs.at(-1)}`);
  eq(await page.locator('.grid tbody tr').count(), n, 'キャンセルした場合の行数');
  setAnswer(true);
  await page.locator('.grid button[title="この行を削除"]').first().click();
  eq(await page.locator('.grid tbody tr').count(), n - 1, 'OK した場合の行数');
  await tab(page, '案件');
  await openTarget(page);
  ok((await warnCount(page)) > 0, '案件に警告が出ていません');
  await page.locator('.warnbtn').click();
  ok((await page.locator('.warnlist li').allInnerTexts()).some((t) => t.includes('スタッフが未選択、またはマスタから削除されています')), '警告一覧の文言');
});
add('C5', '会場をマスタから消すと、その会場を使っている案件に警告が出る', async ({ page, dialogs }) => {
  await loadSample(page);
  await tab(page, '会場');
  await page.locator('.grid button[title="この行を削除"]').first().click();
  ok(dialogs.at(-1)?.includes('使われています'), `確認ダイアログ: ${dialogs.at(-1)}`);
  await tab(page, '案件');
  await openTarget(page);
  eq(await warnCount(page), 1, '警告件数');
  await page.locator('.warnbtn').click();
  ok((await page.locator('.warnlist li').allInnerTexts()).some((t) => t.includes('会場がマスタから削除されています')), '警告一覧の文言');
});

add('C6', '会場の雛形エディタの「元に戻す」は、別の会場の雛形に影響しない', async ({ page }) => {
  await loadSample(page);
  await tab(page, '会場');
  await page.getByRole('button', { name: '＋ 会場を追加' }).click();
  await page.locator('[data-c="name"]').nth(1).fill('別会場');
  const rows = page.locator('.grid tbody tr');
  const count = (i) => rows.nth(i).locator('td').nth(4).innerText();
  const [a0, b0] = [await count(0), await count(1)];
  await rows.nth(0).getByRole('button', { name: '雛形を編集' }).click();
  await page.getByRole('button', { name: '＋ 文字' }).click();      // 1 つ目の会場を編集
  await rows.nth(1).getByRole('button', { name: '雛形を編集' }).click();   // 2 つ目の会場の編集に切り替え
  const undo = page.getByRole('button', { name: /元に戻す/ });
  if (await undo.isEnabled()) await undo.click();
  eq([await count(0), await count(1)], [String(Number(a0) + 1), b0], '雛形の要素数（1 つ目は編集後のまま、2 つ目は変わらない）');
});

// D. レイアウトと試算の連動
add('D1', '椅子（制作席）を ＋1 すると制作席の数と備品費が増え、−1 で元に戻る', async ({ page }) => {
  await setup(page);
  const e0 = await readEstimate(page);
  const days = Number(/× (\d+)日/.exec(await page.locator('.est__summary').innerText())[1]);
  const chairRow = await page.locator('.est .grid tbody tr', { hasText: '椅子（制作席）' }).last().locator('td').allInnerTexts();
  const unit = yenNum(chairRow[3]) * (chairRow[3].includes('/日') ? days : 1);
  const seats0 = Number(/制作席 (\d+)席/.exec(JSON.stringify(e0))[1]);
  await sheet(page, 'レイアウト');
  const n0 = await partCount(page, 'pt-chair');
  eq(n0, seats0, '椅子（制作席）の個数と制作席の数');
  await page.getByRole('button', { name: '椅子（制作席）を増やす' }).click();
  eq(await partCount(page, 'pt-chair'), n0 + 1, '＋1 後の椅子の個数');
  const e1 = await readEstimate(page);
  eq(Number(/制作席 (\d+)席/.exec(JSON.stringify(e1))[1]), seats0 + 1, '＋1 後の制作席の数');
  eq(yenNum(e1['備品費']), yenNum(e0['備品費']) + unit, '＋1 後の備品費');
  eq(yenNum(e1['利益']), yenNum(e0['利益']) - unit, '＋1 後の利益');
  await sheet(page, 'レイアウト');
  await page.getByRole('button', { name: '椅子（制作席）を減らす' }).click();
  const e2 = await readEstimate(page);
  eq([e2['備品費'], e2['利益']], [e0['備品費'], e0['利益']], '−1 後（元に戻る）');
});
add('D2', '組み合わせ配置「L字」を追加すると、テーブルが 3 台増えて ③-1〜③-3 の番号が付き、備品費が 3 台分増える', async ({ page }) => {
  await setup(page);
  const e0 = await readEstimate(page);
  const days = Number(/× (\d+)日/.exec(await page.locator('.est__summary').innerText())[1]);
  const tableRow = await page.locator('.est .grid tbody tr', { hasText: 'テーブル 150×60' }).last().locator('td').allInnerTexts();
  const unit = yenNum(tableRow[3]) * (tableRow[3].includes('/日') ? days : 1);
  await sheet(page, 'レイアウト');
  const n0 = await partCount(page, 'pt-table');
  await page.locator('.editor__side tr', { hasText: /^\s*1\s*L字/ }).getByRole('button', { name: '＋ 配置' }).click();
  eq(await partCount(page, 'pt-table'), n0 + 3, 'テーブルの個数');
  const labels = await labelsOnFigure(page);
  ok(['③-1', '③-2', '③-3'].every((l) => labels.includes(l)), `③-1〜③-3 の番号: ${labels.filter((l) => /[①②③]/.test(l))}`);
  ok(await page.locator('svg.layout-svg text', { hasText: 'L字③' }).count(), 'グループ名 L字③');
  eq(yenNum((await readEstimate(page))['備品費']), yenNum(e0['備品費']) + unit * 3, '備品費');
});
add('D3', 'L字のテーブルを 1 台ドラッグすると 3 台とも同じだけ動き、Ctrl+Z で元に戻る', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  // 図の左上からの相対位置（警告欄の出入りで図全体が上下しても影響を受けないようにする）
  const pos = async () => {
    const svg = await page.locator('svg.layout-svg').boundingBox();
    const out = [];
    for (const l of ['①-1', '①-2', '①-3']) {
      const b = await page.locator('svg.layout-svg tspan', { hasText: new RegExp(`^${l}$`) }).boundingBox();
      out.push([Math.round(b.x - svg.x), Math.round(b.y - svg.y)]);
    }
    return out;
  };
  const p0 = await pos();
  const b = await page.locator('svg.layout-svg tspan', { hasText: /^①-1$/ }).boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 60, b.y + b.height / 2 - 40, { steps: 6 });
  await page.mouse.up();
  const p1 = await pos();
  const d = p1.map((p, i) => [p[0] - p0[i][0], p[1] - p0[i][1]]);
  ok(Math.abs(d[0][0]) > 20 && Math.abs(d[0][1]) > 10, `動いていません: ${JSON.stringify(d)}`);
  ok(d.every((x) => Math.abs(x[0] - d[0][0]) <= 1 && Math.abs(x[1] - d[0][1]) <= 1), `3 台の移動量がそろっていません: ${JSON.stringify(d)}`);
  eq(await page.locator('svg.layout-svg rect[data-noexport]').count(), 3, '選択枠の数（グループ全体）');
  await page.locator('.editor').focus();
  await page.keyboard.press('Control+z');
  eq(await until(pos, (p) => JSON.stringify(p) === JSON.stringify(p0)), p0, 'Ctrl+Z の後の位置');
});
add('D4', 'テーブル番号を手動で上書きできる。上書きした台は連番を使わず（①-1・受付・①-2）、空に戻すと自動の番号に戻る', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const b = await page.locator('svg.layout-svg tspan', { hasText: /^①-2$/ }).boundingBox();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  const input = page.locator('.panel label', { hasText: '表示名' }).locator('input');
  await input.click();
  await page.keyboard.type('受付');
  const group1 = async () => (await labelsOnFigure(page)).filter((t) => /^①-|受付/.test(t));
  eq(await until(group1, (v) => v.includes('受付')), ['①-1', '受付', '①-2'], '上書き後（上書きした台は連番を使わない）');
  await input.fill('');
  eq(await until(group1, (v) => !v.includes('受付')), ['①-1', '①-2', '①-3'], '空に戻した後');
});

add('D5', '画面幅の狭い端末（縦並びの表示）でも、図が幅いっぱいに出て、ドラッグしたパーツが飛ばない', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const svg = () => page.locator('svg.layout-svg').boundingBox();
  ok((await svg()).width >= 390 - 40, `図の幅が狭すぎます（${Math.round((await svg()).width)}px）`);
  // 単体（商談席1）と、グループ（L字①）をそれぞれ (+20, +15)px ドラッグ
  for (const name of ['商談席1', '①-1']) {
    const label = page.locator('svg.layout-svg tspan', { hasText: new RegExp(`^${name}$`) });
    await label.scrollIntoViewIfNeeded();
    const rel = async () => { const s = await svg(); const b = await label.boundingBox(); return [b.x - s.x, b.y - s.y]; };
    const p0 = await rel();
    const b = await label.boundingBox();
    await page.mouse.move(b.x + 3, b.y + 3);
    await page.mouse.down();
    await page.mouse.move(b.x + 23, b.y + 18, { steps: 5 });
    await page.mouse.up();
    const p1 = await until(rel, (p) => Math.abs(p[0] - p0[0]) > 5);
    const d = [Math.round(p1[0] - p0[0]), Math.round(p1[1] - p0[1])];
    ok(Math.abs(d[0] - 20) <= 3 && Math.abs(d[1] - 15) <= 3, `「${name}」を (+20,+15)px ドラッグ → 図の中での移動 (${d})px`);
  }
}, { viewport: { width: 390, height: 844 } });

add('D6', 'ドラッグの途中でページをスクロールしても、パーツはカーソルに付いてくる', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const label = page.locator('svg.layout-svg tspan', { hasText: /^商談席1$/ });
  // 動かすパーツを、画面の中ほどに出してから押す（画面の下端は、固定のシートタブが覆っている。図の上に帯を足して図が下がっても、タブを押さないように）
  await label.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const b = await label.boundingBox();
  await page.mouse.move(b.x + 3, b.y + 3);
  await page.mouse.down();
  await page.mouse.move(b.x + 13, b.y + 13, { steps: 3 });
  await page.mouse.wheel(0, 150);
  await sleep(150);
  await page.mouse.move(b.x + 14, b.y + 14);
  await sleep(100);
  const b2 = await label.boundingBox();
  await page.mouse.up();
  const off = [Math.round(b2.x - (b.x + 11)), Math.round(b2.y - (b.y + 11))];
  ok(Math.abs(off[0]) <= 4 && Math.abs(off[1]) <= 4, `カーソルとパーツのずれ (${off})px`);
}, { viewport: { width: 1440, height: 600 } });

add('D7', 'グループ（L字）を選んで Delete を押すと、選択枠のとおりグループごと消える（Ctrl+Z で戻る）。「この 1 台を削除」は 1 台だけ消す', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const n0 = await partCount(page, 'pt-table');
  const pick = async () => {
    const b = await page.locator('svg.layout-svg tspan', { hasText: /^①-1$/ }).boundingBox();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    eq(await page.locator('svg.layout-svg rect[data-noexport]').count(), 3, '選択枠の数（グループ全体）');
  };
  await pick();
  await page.locator('.editor').focus();
  await page.keyboard.press('Delete');
  eq(await until(() => partCount(page, 'pt-table'), (n) => n === n0 - 3), n0 - 3, 'Delete 後のテーブルの個数（3 台とも消える）');
  eq(await page.locator('svg.layout-svg text', { hasText: /^L字②$/ }).count(), 0, 'グループは 1 つに減る');
  await page.keyboard.press('Control+z');
  eq(await until(() => partCount(page, 'pt-table'), (n) => n === n0), n0, 'Ctrl+Z の後のテーブルの個数');
  await pick();
  await page.getByRole('button', { name: 'この 1 台を削除' }).click();
  eq(await until(() => partCount(page, 'pt-table'), (n) => n === n0 - 1), n0 - 1, '「この 1 台を削除」の後のテーブルの個数');
  const labels = await labelsOnFigure(page);
  ok(labels.includes('①-1') && labels.includes('①-2') && !labels.includes('①-3'), `残った 2 台は ①-1・①-2 に詰まる: ${labels.filter((l) => /^①/.test(l))}`);
});
add('D8', '図面サイズを小さくしてパーツが図面の外に出ると、警告が出る（パーツは自動では動かさない）。元に戻すと消える', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const total = async () => (await page.locator('.editor__side .stepper span').allInnerTexts()).reduce((a, b) => a + Number(b), 0);
  const n0 = await total();
  await page.getByRole('button', { name: '周辺環境（雛形）' }).click();
  const width = page.locator('label', { hasText: '図面サイズ(cm) 幅' }).locator('input');
  await width.click();
  await type(page, '700');
  await page.keyboard.press('Enter');
  const warn = await until(() => page.locator('.editor__canvas .warnlist').innerText().catch(() => ''), (t) => t.includes('図面の外'));
  ok(/図面の外にパーツがあります（\d+個: /.test(warn), `図面外の警告: ${warn}`);
  await page.getByRole('button', { name: 'パーツ配置' }).click();
  eq(await total(), n0, 'パーツの個数（自動では消えない・動かさない）');
  await page.getByRole('button', { name: /元に戻す/ }).click();
  eq(await until(() => page.locator('.editor__canvas .warnlist').count(), (n) => n === 0), 0, '元に戻した後は警告が消える');
});
add('D9', '制作席とその他の椅子を分けて数える。上限回転数を入力すると、席が足りない計算のときだけ警告が出る', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await page.getByRole('button', { name: '椅子（その他）を増やす' }).click();
  let e = await readEstimate(page);
  ok(Object.values(e).some((v) => v === '70.0h／制作席 16席／その他 7脚'), `その他の椅子を増やしても制作席は変わらない: ${JSON.stringify(e)}`);
  eq(e['参考: 必要な回転数'], '3.8回', '必要な回転数（その他の椅子では変わらない）');
  eq(await warnCount(page), 0, '上限回転数 4（サンプルの仮の値）では警告なし');
  await sheet(page, '基本情報');
  const turns = page.locator('[data-c="maxTurns"]').first();
  eq(await turns.inputValue(), '4', 'サンプルの上限回転数');
  await turns.click();
  await type(page, '3');                      // 300 個 ÷ 3 回 ＝ 100 席・日 ＞ 16 席 × 5 日 ＝ 80 席・日
  eq(await until(() => warnCount(page), (n) => n === 1), 1, '上限回転数 3 では警告 1 件');
  await page.locator('.warnbtn').click();
  ok((await page.locator('.pv .warnlist').first().innerText()).includes('制作席が足りない計算です：必要 100 席・日'), '警告文');
  ok(await turns.evaluate((el) => el.closest('td').classList.contains('is-warn')), '上限回転数の欄が黄色になる');
  eq(await turns.inputValue(), '3', '入力した値はそのまま残る（拒否しない）');
  await turns.fill('');
  eq(await until(() => warnCount(page), (n) => n === 0), 0, '空欄に戻すと警告しない');
});
add('D10', '案件を複製すると、コンテンツ・費用・レイアウトは引き継ぎ、スタッフ配置は引き継がない', async ({ page }) => {
  await loadSample(page);
  await page.locator('.grid tbody tr', { hasText: '11/13' }).first().getByRole('button', { name: '複製', exact: true }).click();
  const copy = page.locator('.grid tbody tr', { hasText: 'ikyu（コピー）' });
  await copy.waitFor();
  ok((await page.locator('[data-testid="notices"]').innerText()).includes('スタッフ配置 10 件は引き継いでいません'), '複製時の表示');
  await copy.getByRole('button', { name: '開く', exact: true }).click();
  await page.waitForSelector('.sheettabs');
  const e = await readEstimate(page);
  eq([e['人件費'], e['材料費'], e['会場費'], e['備品費'], e['その他費用']], ['¥0', '¥97,350', '¥100,000', '¥29,000', '¥22,000'], '複製した案件の試算（人件費だけ 0）');
  await sheet(page, 'スタッフ配置');
  eq(await page.locator('.matrix__cell.is-on').count(), 0, '配置表は空');
  await sheet(page, 'レイアウト');
  eq([await partCount(page, 'pt-table'), await partCount(page, 'pt-chair'), await versionText(page)], [6, 16, '現在の版 V1（未出力）'], 'レイアウトは複製され、版は V1 から');
});

// E. PDF と版数
add('E1', 'PDF をダウンロードできる（A4 横・1 ページ・画像 1 枚）。保存名に案件名・会場名・会期の開始日・版数が入る', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const { name, bytes } = await exportPdf(page);
  const text = bytes.toString('latin1');
  ok(text.startsWith('%PDF-1.4'), 'PDF のヘッダーがありません');
  ok(text.trimEnd().endsWith('%%EOF'), 'PDF の終端がありません');
  ok(text.includes('/Count 1'), '1 ページではありません');
  ok(text.includes('/MediaBox [0 0 841.89 595.28]'), 'A4 横ではありません');
  eq((text.match(/\/Subtype \/Image/g) ?? []).length, 1, '画像の数');
  ok(bytes.length > 100000, `サイズが小さすぎます（${bytes.length} バイト）`);
  eq(name, 'ikyu_ラソラ札幌_20261113_イベント配置図_V1.pdf', '保存名');
});
add('E2', 'PDF の画像に、未確認事項欄（黄色い枠と文字）が入っている', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const box = await page.evaluate(() => {
    const svg = document.querySelector('svg.layout-svg');
    const r = [...svg.querySelectorAll('rect')].find((x) => x.getAttribute('fill') === '#fffbe6');
    const vb = svg.viewBox.baseVal;
    const items = [...svg.querySelectorAll('text')].map((t) => t.textContent).filter((t) => t.startsWith('・'));
    return r ? { x: r.x.baseVal.value, y: r.y.baseVal.value, w: r.width.baseVal.value, h: r.height.baseVal.value, vb: [vb.x, vb.y, vb.width, vb.height], items } : null;
  });
  ok(box, '画面の図に未確認事項欄がありません');
  ok(box.items.length >= 3, `未確認事項の項目数: ${box.items.length}`);
  const { bytes } = await exportPdf(page);
  const text = bytes.toString('latin1');
  const m = /\/Width (\d+) \/Height (\d+)[^>]*\/Length (\d+) >>\nstream\n/.exec(text);
  ok(m, 'PDF に画像がありません');
  const start = m.index + m[0].length;
  const jpeg = bytes.subarray(start, start + Number(m[3])).toString('base64');
  const px = await page.evaluate(async ({ jpeg, box }) => {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = `data:image/jpeg;base64,${jpeg}`; });
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const sx = img.width / box.vb[2], sy = img.height / box.vb[3];
    const at = (x, y) => [...g.getImageData(Math.round((x - box.vb[0]) * sx), Math.round((y - box.vb[1]) * sy), 1, 1).data].slice(0, 3);
    // 欄の中（文字のない右側）と、欄のすぐ上（図面の地の色）
    const inside = at(box.x + box.w - 60, box.y + box.h / 2);
    const above = at(box.x + box.w - 60, box.y - 4);
    // 見出し・項目の文字があるあたりの濃い画素の数
    const d = g.getImageData(Math.round((box.x + 16 - box.vb[0]) * sx), Math.round((box.y + 8 - box.vb[1]) * sy), Math.round(420 * sx), Math.round((box.h - 16) * sy)).data;
    let dark = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] < 140 && d[i + 1] < 140) dark += 1;
    return { inside, above, dark, size: [img.width, img.height] };
  }, { jpeg, box });
  eq(px.size[0], 3000, '画像の幅（px）');
  ok(px.inside[0] > 245 && px.inside[2] < 240 && px.inside[0] - px.inside[2] > 15, `欄の中が黄色ではありません: rgb(${px.inside})`);
  ok(px.above[0] - px.above[2] < 12, `欄の上が地の色ではありません: rgb(${px.above})`);
  ok(px.dark > 2000, `欄の中に文字が描かれていません（濃い画素 ${px.dark}）`);
});
add('E3', '出力すると V1 が「出力済み」になる。再出力では上がらず、編集した時点で V2 になる', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  eq(await versionText(page), '現在の版 V1（未出力）', '最初');
  await page.getByRole('button', { name: '椅子（制作席）を増やす' }).click();
  await page.getByRole('button', { name: '椅子（制作席）を減らす' }).click();
  eq(await versionText(page), '現在の版 V1（未出力）', '出力前の編集');
  await exportPdf(page);
  eq(await versionText(page), '現在の版 V1（出力済み・編集すると V2 になります）', '出力後');
  const again = await exportPdf(page);
  eq([await versionText(page), again.name.endsWith('_V1.pdf')], ['現在の版 V1（出力済み・編集すると V2 になります）', true], '再出力後');
  await page.getByRole('button', { name: '椅子（制作席）を増やす' }).click();
  eq(await versionText(page), '現在の版 V2（未出力）', '出力後に編集');
  eq(await page.locator('svg.layout-svg > text').first().textContent(), 'ikyu｜ラソラ札幌 イベント配置図 V2', '図のタイトル');
  ok((await issuedText(page)).includes('V1（'), '出力履歴に V1 がありません');
  const v2 = await exportPdf(page);
  ok(v2.name.endsWith('_V2.pdf'), `V2 の保存名: ${v2.name}`);
  ok(/V1（[\d-]+）、V2（[\d-]+）/.test(await issuedText(page)), `出力履歴: ${await issuedText(page)}`);
});
add('E4', '出力後に「元に戻す」で出力前の状態まで戻しても、出力履歴は消えず、版は V2 になる（V1 が 2 種類できない）', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const n0 = await partCount(page, 'pt-chair');
  await page.getByRole('button', { name: '椅子（制作席）を増やす' }).click();
  await exportPdf(page);                                            // 椅子 +1 の状態を V1 として出力
  await page.getByRole('button', { name: /元に戻す/ }).click();     // 椅子を増やす前へ
  eq(await partCount(page, 'pt-chair'), n0, '椅子の個数');
  ok((await issuedText(page)).includes('V1（'), `出力履歴が消えています: 「${await issuedText(page)}」`);
  eq(await versionText(page), '現在の版 V2（未出力）', '版');
  const pdf = await exportPdf(page);
  ok(pdf.name.endsWith('_V2.pdf'), `保存名: ${pdf.name}`);
});
add('E5', '出力済みの版で「会場雛形を読み込み直す」と、図が変わるので V2 になる', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await exportPdf(page);
  await page.getByRole('button', { name: '周辺環境（雛形）' }).click();
  await page.getByRole('button', { name: '会場雛形を読み込み直す' }).click();
  eq(await versionText(page), '現在の版 V2（未出力）', '版');
});
add('E6', '日本時間の朝 8:30 に出力しても、作成日と出力履歴は当日の日付になる（前日にならない）', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  eq(await page.locator('svg.layout-svg > text').last().textContent(), '作成日 2026-11-13', '図の作成日');
  await exportPdf(page);
  eq(await issuedText(page), '出力履歴: V1（2026-11-13）', '出力履歴');
}, { fixedTime: '2026-11-12T23:30:00Z' });

add('E7', '「編集すると V? になります」の表示と、実際に編集したときの版が一致する', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await exportPdf(page);                                            // V1
  await page.getByRole('button', { name: '椅子（制作席）を増やす' }).click();
  await exportPdf(page);                                            // V2
  await page.getByRole('button', { name: /元に戻す/ }).click();     // V1 を出力した時点の状態へ
  const said = /編集すると (V\d+) になります/.exec(await versionText(page))?.[1];
  await page.getByRole('button', { name: '椅子（制作席）を増やす' }).click();
  const got = /現在の版 (V\d+)/.exec(await versionText(page))?.[1];
  ok(said && said === got, `表示は ${said}、実際は ${got}`);
});

const nameInput = (page) => page.locator('table.kv tr', { hasText: '案件名' }).locator('input');
const figureTitleText = (page) => page.locator('svg.layout-svg > text').first().textContent();

add('E8', '出力後に案件名を変えると、次の版（未出力）と表示され、何が変わったかが分かる。次に出力した時点で、その版として記録される', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await exportPdf(page);                                            // V1
  await sheet(page, '基本情報');
  await nameInput(page).fill('ikyu 秋');
  await sheet(page, 'レイアウト');
  eq(await versionText(page), '現在の版 V2（未出力：V1 の出力後に「案件名・会場名」が変わりました）', '案件名を変えた後');
  eq(await figureTitleText(page), 'ikyu 秋｜ラソラ札幌 イベント配置図 V2', '図のタイトル');
  ok(/^出力履歴: V1（[\d-]+）$/.test(await issuedText(page)), `出力するまで、出力履歴は増えない: ${await issuedText(page)}`);
  const v2 = await exportPdf(page);
  eq(v2.name, 'ikyu_秋_ラソラ札幌_20261113_イベント配置図_V2.pdf', 'V2 の保存名');
  eq(await versionText(page), '現在の版 V2（出力済み・編集すると V3 になります）', 'V2 を出力した後');
  ok(/V1（[\d-]+）、V2（[\d-]+）/.test(await issuedText(page)), `出力履歴: ${await issuedText(page)}`);
  // 名前を元に戻すと、V2 として出力した図とは違うので V3（V1 と同じ図でも、V1 には戻さない＝番号は進むだけ）
  await sheet(page, '基本情報');
  await nameInput(page).fill('ikyu');
  await sheet(page, 'レイアウト');
  eq(await versionText(page), '現在の版 V3（未出力：V2 の出力後に「案件名・会場名」が変わりました）', '名前を戻した後');
});
add('E9', '出力後にパーツマスタの寸法を変えると次の版（未出力）になる。単価・保有数だけの変更では、出力済みのまま', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await exportPdf(page);
  const reopen = async () => { await tab(page, '案件'); await openTarget(page); await sheet(page, 'レイアウト'); };
  await tab(page, 'パーツ');
  await page.locator('[data-c="unitCost"]').first().fill('777');    // テーブルの単価（図には出ない）
  await page.locator('[data-c="stockQty"]').first().fill('50');
  await reopen();
  eq(await versionText(page), '現在の版 V1（出力済み・編集すると V2 になります）', '単価・保有数を変えた後');
  await tab(page, 'パーツ');
  await page.locator('[data-c="widthCm"]').first().fill('160');     // テーブルの幅（図が変わる）
  await reopen();
  eq(await versionText(page), '現在の版 V2（未出力：V1 の出力後に「パーツ（位置・寸法・種類・表示名）」が変わりました）', '寸法を変えた後');
  ok((await exportPdf(page)).name.endsWith('_V2.pdf'), '次の出力は V2');
});
add('E10', '会期が図のタイトルの下に入る。会期を変えると図が変わるので、出力済みの版は次の版になる。会期を消すと、図にもファイル名にも入らない', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const period = () => page.locator('[data-testid="figure-period"]');
  eq(await period().textContent(), '会期 2026/11/13(金)〜11/17(火)', '図の会期');
  const box = async (loc) => loc.boundingBox();
  const [t, p] = [await box(page.locator('svg.layout-svg > text').first()), await box(period())];
  ok(p.y > t.y + t.height * 0.5, '会期はタイトルの下にある');
  await exportPdf(page);
  await sheet(page, '基本情報');
  await page.locator('table.kv tr', { hasText: '終了日' }).locator('input').fill('2026-11-18');
  await sheet(page, 'レイアウト');
  eq(await period().textContent(), '会期 2026/11/13(金)〜11/18(水)', '終了日を変えた後の会期');
  eq(await versionText(page), '現在の版 V2（未出力：V1 の出力後に「会期」が変わりました）', '会期を変えた後の版');
  await sheet(page, '基本情報');
  await page.locator('table.kv tr', { hasText: '終了日' }).locator('input').fill('');
  await sheet(page, 'レイアウト');
  eq(await period().count(), 0, '会期が未入力なら、図に出さない');
  eq((await exportPdf(page)).name, 'ikyu_ラソラ札幌_イベント配置図_V2.pdf', '会期が無いときの保存名（日付なし）');
});
add('E11', '出力済みで図が変わっていない版を、別の日に出力し直しても、作成日は最初に出力した日のまま。編集して次の版になると、その日の日付になる', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const stamp = () => page.locator('svg.layout-svg > text').last().textContent();
  eq(await stamp(), '作成日 2026-11-13', '出力前（今日の日付）');
  await exportPdf(page);
  await page.clock.setFixedTime(new Date('2026-11-20T03:00:00Z'));  // 1 週間後
  await sheet(page, '試算');
  await sheet(page, 'レイアウト');
  eq(await stamp(), '作成日 2026-11-13', '1 週間後に開いても、V1 の作成日は出力した日');
  await exportPdf(page);
  eq(await issuedText(page), '出力履歴: V1（2026-11-13）', '出し直しても記録は増えない');
  await page.getByRole('button', { name: '椅子（制作席）を増やす' }).click();
  eq([await versionText(page), await stamp()], ['現在の版 V2（未出力）', '作成日 2026-11-20'], '編集して V2 になると、その日の日付');
}, { fixedTime: '2026-11-13T03:00:00Z' });
add('E12', '以前の版のアプリ（Version 2 まで）で出力済みだった図は、次の版（未出力）として表示され、次の出力で版が上がる', async ({ page }) => {
  await loadSample(page);
  await sleep(300);
  // Version 2 までの出力の記録（図の内容の指紋が無い）を持つデータにして、開き直す
  await page.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('kkl_workshop_v1'));
    for (const p of d.projects) p.layout.issued = [{ version: 1, issuedAt: '2026-11-01' }];
    localStorage.setItem('kkl_workshop_v1', JSON.stringify(d));
  });
  await page.reload();
  await openTarget(page);
  await sheet(page, 'レイアウト');
  eq(await versionText(page), '現在の版 V2（未出力：V1 は以前の版のアプリで出力したため、次は V2 として出力します）', '以前の版で出力済みの図');
  eq(await figureTitleText(page), 'ikyu｜ラソラ札幌 イベント配置図 V2', '図のタイトル');
  ok((await exportPdf(page)).name.endsWith('_V2.pdf'), '次の出力は V2');
  eq(await versionText(page), '現在の版 V2（出力済み・編集すると V3 になります）', '出力後');
  ok(/V1（2026-11-01）、V2（[\d-]+）/.test(await issuedText(page)), `出力履歴: ${await issuedText(page)}`);
});

// F. 提出用の図（Version 6: 区画・動線・柱・電源・設置不可、凡例・制作表記・寸法の確認状況、画像の出力、ファイルでの受け渡し）
const figTexts = (page) => page.locator('svg.layout-svg text').allTextContents();
const envKinds = (page) => page.locator('.editor__envgrid tbody tr td:nth-child(2)').allInnerTexts();
/** 周辺環境の表の行を、種別の表示（例: 区画（コンテンツ）・動線）で探す */
const envRow = (page, kind) => page.locator('.editor__envgrid tbody tr', { has: page.locator('.grid__ro', { hasText: kind }) });
async function download(page, action) {
  const [dl] = await Promise.all([page.waitForEvent('download'), action()]);
  const chunks = [];
  for await (const c of await dl.createReadStream()) chunks.push(c);
  return { name: dl.suggestedFilename(), bytes: Buffer.concat(chunks) };
}
/** サンプルを読み込み、新しい案件（会場はラソラ札幌。体裁あり）を作って、レイアウトを開く */
async function newLayout(page, name = '冬の案件') {
  await loadSample(page);
  await page.getByRole('button', { name: '＋ 新しい案件' }).first().click();
  await page.waitForSelector('.sheettabs');
  await page.locator('table.kv tr', { hasText: '案件名' }).locator('input').fill(name);
  await sheet(page, 'レイアウト');
  await page.waitForSelector('svg.layout-svg');
}
// スマホの幅の、案件のレイアウトの画面では、ツールバー（版・用紙・PDF・画像・吸着・編集する層）は、案件の見出しの「出力・設定」で開く（Version 7.2）。
// 広い画面では、いつも出ている（「出力・設定」のボタンは、見えない）＝そのときは、中身だけを行う。済んだら、閉じた状態に戻す（図の位置を、変えないため）
async function withTools(page, fn) {
  const t = page.locator('[data-testid="tools-toggle"]');
  const shut = (await t.count()) > 0 && (await t.isVisible()) && (await t.getAttribute('aria-expanded')) === 'false';
  if (shut) await t.click();
  try { return await fn(); } finally { if (shut && (await t.getAttribute('aria-expanded')) === 'true') await t.click(); }
}
const envLayer = (page) => withTools(page, () => page.getByRole('button', { name: '周辺環境（雛形）' }).click());
/** 案件一覧から、名前で案件を開く（タブを切り替えると一覧に戻るので、開き直すときに使う） */
async function openProject(page, name) {
  await tab(page, '案件');
  await page.locator('.grid tbody tr', { hasText: name }).first().getByRole('button', { name: '開く', exact: true }).click();
  await page.waitForSelector('.sheettabs');
}
/** 画像にする前の SVG（アプリが画像化に使った文字列）を覚えておく仕掛け。出力の中身を、文字として確かめるため */
async function captureSvg(page) {
  await page.evaluate(() => {
    window.__svgs = [];
    const orig = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (b) => {
      if (b instanceof Blob && b.type === 'image/svg+xml') b.text().then((t) => window.__svgs.push(t));
      return orig(b);
    };
  });
}

add('F1', '新しい案件の図には、短い注意書き「※ 配置イメージ（寸法未確認）」と制作表記が入り、縮尺・凡例・未確認事項は入らない（Version 6.6）。サンプルの案件は従来の図のまま', async ({ page }) => {
  await newLayout(page);
  const t = await figTexts(page);
  ok(t.includes('※ 配置イメージ（寸法未確認）'), `寸法未確認の、短い注意書きが無い: ${t.slice(-4)}`);
  ok(!t.some((x) => x.includes('縮尺は正確ではありません') || x === '配置イメージ・寸法未確認'), 'Version 6.5 までの、長い文・タイトルの下の枠は、出さない');
  eq(await page.locator('[data-testid="figure-dimension-badge"]').count(), 0, 'タイトルの下の枠（Version 6.5 まで）は、出さない');
  ok(t.includes('企画・運営設計：KitaKita Lab'), '制作表記');
  // 凡例・未確認事項は、初めは図に出さない（内部の情報として、欄には持つ）
  eq(await page.locator('[data-testid="figure-legend"]').count(), 0, '凡例は、初めは出さない');
  ok(!t.includes('凡例') && !t.includes('未確認事項（要確認）'), `凡例・未確認事項が、初めから図に出ている: ${t.filter((x) => /凡例|未確認事項/.test(x))}`);
  eq([await page.locator('[data-testid="finish-legend"]').isChecked(), await page.locator('[data-testid="finish-show-notes"]').isChecked()], [false, false], '「図に出す項目」の、凡例・未確認事項の初期値');
  eq(await Promise.all(['title', 'period', 'credit', 'date', 'version'].map((k) => page.locator(`[data-testid="finish-show-${k}"]`).isChecked())), [true, true, true, true, true], '「図に出す項目」の、ほかの初期値');
  eq(await page.locator('[data-testid="figure-scale"]').count(), 0, 'スケールバー（未確認なので出ない）');
  ok(t.some((x) => x.startsWith('冬の案件｜ラソラ札幌 イベント配置図 V1')), `タイトル: ${t[0]}`);
  eq(await page.locator('.panel--notes input.full').inputValue(), '', 'タイトル下の注記（体裁ありは空から）');
  // サンプルの案件（体裁なし）は、凡例・制作表記・寸法の表示が無い
  await page.getByRole('button', { name: '← 案件一覧' }).click();
  await openTarget(page);
  await sheet(page, 'レイアウト');
  const s = await figTexts(page);
  ok(!s.some((x) => /凡例|寸法：|企画・運営設計|配置イメージ/.test(x)), `サンプルの図に体裁が入っている: ${s.filter((x) => /凡例|寸法|企画/.test(x))}`);
  eq(await page.locator('[data-testid="finish-enable"]').count(), 1, '「提出用の体裁を有効にする」ボタン');
});

add('F2', '体裁なしの案件で「提出用の体裁を有効にする」と、制作表記・寸法の注意書きが入る（凡例は、「図に出す項目」で選ぶと入る）。出力済みなら次の版になる', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await exportPdf(page);
  ok((await versionText(page)).includes('V1（出力済み'), `出力前提: ${await versionText(page)}`);
  await page.locator('[data-testid="finish-enable"]').click();
  const v = await until(() => versionText(page), (x) => x.includes('V2'));
  ok(v.includes('現在の版 V2（未出力）'), `体裁を有効にした後の版: ${v}`);
  let t = await figTexts(page);
  ok(t.includes('企画・運営設計：KitaKita Lab') && t.includes('※ 配置イメージ（寸法未確認）'), `制作表記と寸法の注意書き: ${t.slice(-4)}`);
  ok(!t.includes('配置確認用・縮尺なし／実寸・通路幅・防災条件は未確認'), '体裁なしの頃の決まり文句の注記が残っている');
  ok(!t.includes('凡例') && !t.includes('未確認事項（要確認）'), '凡例・未確認事項は、初めは出さない（サンプルの案件には、未確認事項が書いてある）');
  // 「図に出す項目」で、凡例を選ぶと、凡例が入る
  await page.locator('[data-testid="finish-legend"]').check();
  t = await until(() => figTexts(page), (x) => x.includes('凡例'));
  ok(t.includes('凡例') && t.includes('テーブル') && t.includes('参加者席') && t.includes('椅子（商談・待合など）') && t.includes('バナー・POP'), `凡例: ${t.filter((x) => x.length < 14).slice(-16)}`);
  // 未確認事項も、選ぶと入る（外すと、図から消える。欄の中身は、残る）
  const notes = await page.locator('.panel--notes textarea').inputValue();
  ok(notes.trim() !== '', '前提: サンプルの案件には、未確認事項が書いてある');
  await page.locator('[data-testid="finish-show-notes"]').check();
  ok((await until(() => figTexts(page), (x) => x.includes('未確認事項（要確認）'))).includes('未確認事項（要確認）'), '未確認事項を選ぶと、図に入る');
  await page.locator('[data-testid="finish-show-notes"]').uncheck();
  ok(!(await until(() => figTexts(page), (x) => !x.includes('未確認事項（要確認）'))).includes('未確認事項（要確認）'), '未確認事項を外すと、図から消える');
  eq(await page.locator('.panel--notes textarea').inputValue(), notes, '図に出さなくても、未確認事項の欄の中身は、残る（内部の情報として持つ）');
  // 元に戻す（未確認事項を外す → 入れる → 凡例 → 体裁）と、体裁なしの図に戻る
  for (let k = 0; k < 4; k++) await page.getByRole('button', { name: /元に戻す/ }).first().click();
  t = await until(() => figTexts(page), (x) => !x.includes('企画・運営設計：KitaKita Lab'));
  ok(!t.includes('凡例') && !t.includes('企画・運営設計：KitaKita Lab'), '元に戻しても、体裁（凡例・制作表記）が残っている');
  eq(await page.locator('[data-testid="finish-enable"]').count(), 1, '元に戻すと、体裁なしに戻る（「提出用の体裁を有効にする」が出る）');
});

add('F3', '区画・動線・柱・電源・設置不可を追加でき、図と凡例に出る。区画は名前と色を変えられ、会場区画のすぐ後ろに入る', async ({ page }) => {
  await newLayout(page);
  await envLayer(page);
  const before = await envKinds(page);
  for (const name of ['＋ 区画', '＋ 動線', '＋ 柱', '＋ 電源', '＋ 設置不可']) await page.getByRole('button', { name, exact: true }).click();
  const kinds = await envKinds(page);
  eq(kinds.length, before.length + 5, '周辺環境の数');
  eq(kinds.slice(-4), ['動線', '柱', '電源', '設置不可'], '末尾に足される種別');
  const zi = kinds.indexOf('区画（コンテンツ）');
  eq(kinds[zi - 1], '会場区画', `区画の位置（会場区画のすぐ後ろ）: ${kinds}`);
  ok(zi < kinds.indexOf('周辺店舗'), '区画は、周辺店舗・文字より前（奥）');
  const row = envRow(page, '区画（コンテンツ）');
  await row.locator('[data-c="label"]').fill('ワークショップ');
  await row.locator('[data-c="sublabel"]').fill('運営：テスト');
  await row.locator('select[data-c="tone"]').selectOption('pink');
  // 凡例は、初めは図に出さない（Version 6.6）。「図に出す項目」で選んでから、確かめる
  ok(!(await figTexts(page)).includes('参加者の動線'), '凡例は、初めは出さない');
  await page.locator('[data-testid="finish-legend"]').check();
  const t = await until(() => figTexts(page), (x) => x.includes('ワークショップ') && x.includes('凡例'));
  ok(t.includes('ワークショップ') && t.includes('運営：テスト'), `区画の名前が図に無い: ${t.slice(-20)}`);
  for (const w of ['参加者の動線', '柱', '電源', '設置不可', '通路', '入口']) ok(t.includes(w), `凡例に「${w}」が無い`);
  eq(await page.locator('svg.layout-svg ellipse').count(), 1, '柱（円）');
  eq(await page.locator('svg.layout-svg pattern#kkl-hatch').count(), 1, '設置不可の斜線');
  // 動線の矢印の向きを変えられる
  const flow = envRow(page, '動線');
  eq(await flow.locator('select[data-c="dir"]').inputValue(), 'right', '動線の向きの初期値');
  await flow.locator('select[data-c="dir"]').selectOption('down');
  // 再読み込みしても残る
  await sleep(1200);
  await page.reload();
  await openProject(page, '冬の案件');
  await sheet(page, 'レイアウト');
  await envLayer(page);
  eq(await until(() => envKinds(page), (k) => k.length === kinds.length), kinds, '再読み込み後の周辺環境（再読み込みの前と同じ並び）');
  eq(await envRow(page, '動線').locator('select[data-c="dir"]').inputValue(), 'down', '再読み込み後の動線の向き');
  ok((await figTexts(page)).includes('ワークショップ'), '再読み込み後の区画の名前');
});

add('F4', '「会場雛形として保存」で区画・動線は雛形に入らず、「読み込み直す」でも区画・動線は消えない', async ({ page }) => {
  await newLayout(page);
  await envLayer(page);
  for (const name of ['＋ 区画', '＋ 動線', '＋ 柱']) await page.getByRole('button', { name, exact: true }).click();
  await envRow(page, '区画（コンテンツ）').locator('[data-c="label"]').fill('残る区画');
  const n = (await envKinds(page)).length;
  await page.getByRole('button', { name: 'この周辺環境を会場雛形として保存' }).click();
  await tab(page, '会場');
  eq(await page.locator('.grid tbody tr').first().locator('td').nth(4).innerText(), String(n - 2), '雛形の要素数（区画・動線を除く。柱は入る）');
  // 雛形を読み込み直しても、区画・動線は残る
  await openProject(page, '冬の案件');
  await sheet(page, 'レイアウト');
  await envLayer(page);
  await page.getByRole('button', { name: '会場雛形を読み込み直す' }).click();
  const kinds = await envKinds(page);
  eq(kinds.length, n, '読み込み直した後の周辺環境の数');
  ok(kinds.includes('区画（コンテンツ）') && kinds.includes('動線'), `区画・動線が消えた: ${kinds}`);
  ok((await figTexts(page)).includes('残る区画'), '区画の名前');
  // 同じ会場で新しく作る案件には、柱は入るが、区画・動線は入らない
  await page.getByRole('button', { name: /案件一覧/ }).first().click();
  await page.getByRole('button', { name: '＋ 新しい案件' }).first().click();
  await sheet(page, 'レイアウト');
  await envLayer(page);
  const fresh = await envKinds(page);
  ok(fresh.includes('柱') && !fresh.includes('区画（コンテンツ）') && !fresh.includes('動線'), `新しい案件の周辺環境: ${fresh}`);
});

add('F5', '寸法の確認状況を「確認済み」にすると、縮尺（スケールバー）が入り、「未確認」の表示が消える。一部確認では縮尺は入らない', async ({ page }) => {
  await newLayout(page);
  const dim = page.locator('[data-testid="finish-dimension"]');
  eq(await dim.inputValue(), 'unconfirmed', '初期値');
  eq(await page.locator('[data-testid="finish-note"]').count(), 0, '未確認の間は、確認の根拠の欄を出さない');
  await dim.selectOption('partial');
  await page.locator('[data-testid="finish-note"]').fill('間口のみ確認');
  let t = await until(() => figTexts(page), (x) => x.includes('※ 一部の寸法は未確認（間口のみ確認）'));
  ok(t.includes('※ 一部の寸法は未確認（間口のみ確認）'), `一部確認（短い注意書きと、確認の根拠）: ${t.slice(-4)}`);
  ok(!t.some((x) => x.includes('縮尺は参考です')), 'Version 6.5 までの、長い文は、出さない');
  eq(await page.locator('[data-testid="figure-scale"]').count(), 0, 'スケールバー（一部確認では出ない）');
  await dim.selectOption('confirmed');
  t = await until(() => figTexts(page), (x) => x.includes('寸法：確認済み（間口のみ確認）'));
  ok(t.includes('寸法：確認済み（間口のみ確認）'), `確認済み: ${t.slice(-6)}`);
  eq(await page.locator('[data-testid="figure-scale"]').count(), 1, 'スケールバー');
  ok(!t.some((x) => x.includes('未確認')), `「未確認」が残っている: ${t.filter((x) => x.includes('未確認'))}`);
  // 制作表記・凡例
  await page.locator('[data-testid="finish-credit"]').fill('');
  await until(() => page.locator('[data-testid="figure-credit"]').count(), (c) => c === 0);
  eq(await page.locator('[data-testid="figure-credit"]').count(), 0, '制作表記を空にすると、図から消える');
  await page.getByRole('button', { name: '椅子（制作席）を増やす' }).click();
  eq(await page.locator('[data-testid="figure-legend"]').count(), 0, '凡例は、初めは入れない');
  await page.locator('[data-testid="finish-legend"]').check();
  eq(await page.locator('[data-testid="figure-legend"]').count(), 1, '凡例を入れる');
  await page.locator('[data-testid="finish-legend"]').uncheck();
  eq(await page.locator('[data-testid="figure-legend"]').count(), 0, '凡例を入れない');
  // 会場雛形として保存すると、寸法の確認状況が会場に残り、次の案件に引き継がれる
  await envLayer(page);
  await page.getByRole('button', { name: 'この周辺環境を会場雛形として保存' }).click();
  await page.getByRole('button', { name: /案件一覧/ }).first().click();
  await page.getByRole('button', { name: '＋ 新しい案件' }).first().click();
  await sheet(page, 'レイアウト');
  eq(await page.locator('[data-testid="finish-dimension"]').inputValue(), 'confirmed', '次の案件の寸法の確認状況');
  eq(await page.locator('[data-testid="finish-credit"]').inputValue(), '企画・運営設計：KitaKita Lab', '次の案件の制作表記（初期値）');
});

add('F6', '画像（PNG）をダウンロードできる。保存名は PDF と同じで拡張子だけが違い、出力すると「出力済み」になる', async ({ page }) => {
  await newLayout(page);
  await page.getByRole('button', { name: '椅子（制作席）を増やす' }).click();
  const png = await download(page, () => page.locator('[data-testid="export-png"]').click());
  eq(png.name, '冬の案件_ラソラ札幌_イベント配置図_V1.png', '保存名');
  eq([...png.bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'PNG の先頭');
  const [w, h] = [png.bytes.readUInt32BE(16), png.bytes.readUInt32BE(20)];
  eq(w, 3000, '画像の幅（余白込み）');
  ok(h > 2000 && h < 3600 && w * h <= 12_000_000, `画像の高さ: ${h}`);
  ok(png.bytes.length > 30_000, `画像が小さすぎます（${png.bytes.length} バイト）`);
  const v = await until(() => versionText(page), (x) => x.includes('出力済み'));
  ok(v.includes('V1（出力済み'), `出力後の版: ${v}`);
  ok((await page.locator('[data-testid="exported"]').innerText()).includes('冬の案件_ラソラ札幌_イベント配置図_V1.png'), '保存したファイルの案内');
  // 続けて PDF を出しても、同じ版のまま（同じ図）
  const pdf = await exportPdf(page);
  eq(pdf.name, '冬の案件_ラソラ札幌_イベント配置図_V1.pdf', 'PDF の保存名');
  ok((await versionText(page)).includes('V1（出力済み'), '同じ図の再出力で版が上がった');
  // 図に手を入れると、案内は消え、次の版になる
  await page.getByRole('button', { name: '椅子（制作席）を増やす' }).click();
  await until(() => page.locator('[data-testid="exported"]').count(), (c) => c === 0);
  eq(await page.locator('[data-testid="exported"]').count(), 0, '図を変えた後の案内');
  ok((await versionText(page)).includes('V2'), '編集後の版');
});

add('F7', '出力する図（PDF・PNG の元になる SVG）に、選択枠・補助グリッドと、内部情報（金額・メモ・スタッフ名・パーツの名称）が入らない', async ({ page }) => {
  await setup(page);
  // 内部の欄に目印を入れる（メモ・スタッフ名・パーツの名称）
  await page.locator('table.kv tr', { hasText: 'メモ' }).locator('input').fill('内部メモLEAK');
  await tab(page, 'スタッフ');
  await page.locator('[data-c="name"]').first().fill('担当LEAK');
  await tab(page, 'パーツ');
  await page.locator('[data-c="name"]').first().fill('テーブルLEAK仕入れ値');
  await tab(page, '案件');
  await openTarget(page);
  // この案件の試算に出ている金額（1 万円以上）を覚えておく。図に、同じ数が出ていないことを確かめるため
  const amounts = [...new Set(Object.values(await readEstimate(page)).map(yenNum).filter((n) => Number.isFinite(n) && Math.abs(n) >= 10000).map((n) => Math.abs(n)))];
  ok(amounts.length >= 3, `前提: 試算に金額が出ている（${amounts}）`);
  await sheet(page, 'レイアウト');
  await page.locator('[data-testid="finish-enable"]').click();
  await page.locator('[data-testid="finish-legend"]').check();                             // 凡例も、出力に入れる（初めは、入れない）
  await page.locator('.toolbar select:not([data-testid="paper-select"])').selectOption('50');   // 補助グリッドを出す（吸着の欄。用紙の向きの欄ではなく）
  // テーブルを選ぶ（選択枠が出る）。椅子が重なっていることがあるので、テーブルの左上の角を押す。
  // 体裁の欄（左の欄の下のほう）を押すために、ページが下へ送られているので、図の見える所まで戻してから、位置を測る
  // （送られたままだと、押す位置が、画面の上の帯の下に入ることがある。左の欄の長さで変わる）
  await page.evaluate(() => window.scrollTo(0, 0));
  const table = await page.locator('svg.layout-svg rect[rx="3"]').first().boundingBox();
  await page.mouse.click(table.x + 4, table.y + 4);
  ok(await page.locator('svg.layout-svg [data-noexport]').count() >= 2, '前提: 画面には選択枠と補助グリッドが出ている');
  await captureSvg(page);
  await exportPdf(page);
  await download(page, () => page.locator('[data-testid="export-png"]').click());
  const svgs = await until(() => page.evaluate(() => window.__svgs), (x) => x.length >= 2);
  eq(svgs.length, 2, '画像にした SVG の数（PDF・PNG）');
  for (const svg of svgs) {
    ok(!svg.includes('data-noexport'), '編集用の表示（選択枠・補助グリッド）が出力に入っている');
    ok(!svg.includes('#1a73e8'), '選択枠の色が出力に入っている');
    ok(!/LEAK|仕入れ値|スタッフ|¥|円/.test(svg), `内部情報が出力に入っている: ${/LEAK|仕入れ値|スタッフ|¥|円/.exec(svg)}`);
    // 金額は、桁区切りあり・なしの両方で探す。前後が数字・小数点のもの（座標の一部）は数えない
    for (const n of amounts) {
      const re = new RegExp(`(?<![\\d.,])(?:${n}|${n.toLocaleString('en-US')})(?![\\d,]|\\.\\d)`);
      ok(!re.test(svg), `試算の金額（${n}）が出力に入っている`);
    }
    ok(svg.includes('凡例') && svg.includes('企画・運営設計：KitaKita Lab') && svg.includes('ラソラ札幌'), '図の中身（凡例・制作表記・会場名）');
  }
});

add('F8', 'レイアウトを書き出して別の案件に読み込むと、同じ配置になる。「元に戻す」で読み込む前に戻る', async ({ page, dialogs }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await envLayer(page);
  await page.getByRole('button', { name: '＋ 区画', exact: true }).click();
  await envRow(page, '区画（コンテンツ）').locator('[data-c="label"]').fill('持ち運ぶ区画');
  const srcKinds = await envKinds(page);
  const file = await download(page, () => page.locator('[data-testid="file-export"]').click());
  eq(file.name, 'レイアウト_ikyu_ラソラ札幌.json', '保存名');
  const json = JSON.parse(file.bytes.toString('utf8'));
  eq([json.format, json.kind, json.layout.items.length, json.parts.length], ['kkl-layout-file', 'layout', 42, 11], 'ファイルの中身（種類・パーツの数・パーツの種類の数）');
  ok(!/unitCost|stockQty|memo|feePerDay|"id"/.test(file.bytes.toString('utf8')), 'ファイルに内部の項目が入っている');
  // パーツマスタの名称（自由に書ける内部の名前）は入らない。入るのは、図に出る表示名だけ
  ok(json.parts.every((p) => !('name' in p)) && !/パーテーション区画|POPパネル|アイキャッチ台|テーブル 150/.test(file.bytes.toString('utf8')), 'ファイルに、パーツマスタの名称が入っている');
  ok(json.parts.some((p) => p.shortName === '登録スペース') && json.parts.some((p) => p.shortName === 'アイキャッチ'), `表示名: ${json.parts.map((p) => p.shortName)}`);
  // パーツの照合用の値（同じデータの中で、元のパーツに戻すため）は、内部の ID の要約値。ID そのもの（pt-table など）は入らない
  ok(json.parts.every((p) => /^[0-9a-f]{14}$/.test(p.ref)) && !/pt-[a-z]/.test(file.bytes.toString('utf8')), 'ファイルに、パーツの内部の ID が入っている');
  // 新しい案件に読み込む
  await page.getByRole('button', { name: /案件一覧/ }).first().click();
  await page.getByRole('button', { name: '＋ 新しい案件' }).first().click();
  await sheet(page, 'レイアウト');
  eq(await partCount(page, 'pt-table'), 0, '読み込む前のテーブルの数');
  await page.locator('[data-testid="file-input"]').setInputFiles({ name: file.name, mimeType: 'application/json', buffer: file.bytes });
  await until(() => partCount(page, 'pt-table'), (c) => c === 6);
  eq([await partCount(page, 'pt-table'), await partCount(page, 'pt-chair'), await partCount(page, 'pt-chair-other')], [6, 16, 6], '読み込んだ後のパーツの数');
  ok(dialogs.some((d) => d.includes('この案件のレイアウトとして読み込みます') && d.includes('パーツ 42 個') && d.includes('未確認事項・提出用の体裁（寸法の確認状況を含む）も、ファイルの内容になります')), `確認の文: ${dialogs.slice(-1)}`);
  ok(!dialogs.some((d) => d.includes('単価 0 円で足します')), '同じパーツがマスタにあるのに、足そうとしている');
  ok((await figTexts(page)).includes('持ち運ぶ区画'), '区画の名前');
  await envLayer(page);
  eq(await envKinds(page), srcKinds, '周辺環境の並び');
  // 元に戻す
  await page.getByRole('button', { name: /元に戻す/ }).first().click();
  await page.getByRole('button', { name: 'パーツ配置' }).click();
  eq(await partCount(page, 'pt-table'), 0, '元に戻した後のテーブルの数');
});

add('F9', '壊れたファイル・別の種類のファイルは読み込まない（配置は変わらず、理由が表示される）', async ({ page, dialogs }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const n0 = await partCount(page, 'pt-table');
  const good = JSON.parse((await download(page, () => page.locator('[data-testid="file-export"]').click())).bytes.toString('utf8'));
  const tryFile = async (text, expect) => {
    const before = dialogs.length;
    await page.locator('[data-testid="file-input"]').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(text) });
    const msg = await until(() => dialogs[before], (x) => !!x);
    ok(msg && msg.includes(expect), `「${expect}」と表示されない: ${msg}`);
    eq(dialogs.length, before + 1, '確認（読み込みますか）まで進んでいる');
    eq(await partCount(page, 'pt-table'), n0, '配置が変わった');
  };
  await tryFile('これは JSON ではない', 'JSON 形式ではありません');
  await tryFile(JSON.stringify({ projects: [], venues: [] }), 'このアプリのレイアウトファイルではありません');
  await tryFile(JSON.stringify({ ...good, version: 9 }), '新しい版のアプリ');
  const broken = JSON.parse(JSON.stringify(good));
  broken.layout.items[3].x = 'abc';
  await tryFile(JSON.stringify(broken), '配置 4 件目の位置');
  const unknown = JSON.parse(JSON.stringify(good));
  unknown.layout.env[0].kind = 'tree';
  await tryFile(JSON.stringify(unknown), '周辺環境 1 件目の種別');
});

add('F10', '会場の雛形をファイルで受け渡す: 既存の会場の行に読み込み、会場名・会場費・別名は変わらない。区画・パーツは雛形に入らない（未登録の会場では、基本レイアウトに入る。Version 7.3）', async ({ page, dialogs }) => {
  await setup(page);
  // 案件のレイアウト（区画つき）を書き出す
  await sheet(page, 'レイアウト');
  await envLayer(page);
  await page.getByRole('button', { name: '＋ 区画', exact: true }).click();
  const layoutFile = await download(page, () => page.locator('[data-testid="file-export"]').click());
  // 会場を 1 件足し、その行の雛形に読み込む
  await tab(page, '会場');
  await page.getByRole('button', { name: '＋ 会場を追加' }).click();
  const rows = page.locator('section > .grid-wrap').first().locator('tbody tr');
  await rows.nth(1).locator('[data-c="name"]').fill('北街モール（中央広場）');
  await rows.nth(1).locator('[data-c="feePerDay"]').fill('12345');
  await rows.nth(1).locator('[data-c="reportNames"]').fill('北街モール中央広場');
  await rows.nth(1).getByRole('button', { name: '雛形を編集' }).click();
  await page.locator('[data-testid="file-input"]').setInputFiles({ name: layoutFile.name, mimeType: 'application/json', buffer: layoutFile.bytes });
  await until(() => rows.nth(1).locator('td').nth(4).innerText(), (x) => x === '17');
  eq(await rows.nth(1).locator('td').nth(4).innerText(), '17', '雛形の要素数（区画を除く 17 個）');
  ok(dialogs.some((d) => d.includes('会場「北街モール（中央広場）」の雛形として読み込みます') && d.includes('ファイルにある配置（区画・動線・図形 1 個・パーツ 42 個）は、雛形には入れず、この会場の「基本レイアウト」として登録します') && d.includes('会場名・会場費・別名は変わりません')), `確認の文: ${dialogs.slice(-1)}`);
  // 配置（区画・パーツ）は、雛形には入らず、この会場の基本レイアウトに入る（Version 7.3。未登録の会場のとき）
  eq(await rows.nth(1).locator('td').nth(5).innerText(), '登録済み（パーツ 42）', '会場の一覧の「基本レイアウト」（ファイルの配置が、登録される）');
  // ファイルの会場名（ラソラ札幌）が、読み込み先の会場と違うことを、先頭で知らせる
  ok(dialogs.some((d) => d.startsWith('⚠ ファイルの会場名は「ラソラ札幌」で、読み込み先の会場「北街モール（中央広場）」と違います')), `会場名が違うときの知らせ: ${dialogs.slice(-1)}`);
  eq([await rows.nth(1).locator('[data-c="name"]').inputValue(), await rows.nth(1).locator('[data-c="feePerDay"]').inputValue(), await rows.nth(1).locator('[data-c="reportNames"]').inputValue()],
    ['北街モール（中央広場）', '12345', '北街モール中央広場'], '会場名・会場費・別名');
  eq(await rows.count(), 2, '会場の数（読み込みで会場は増えない）');
  // 会場情報を足して、雛形として書き出す → 中身を確かめる
  await page.getByRole('button', { name: '＋ 会場情報を追加' }).click();
  const fact = page.locator('[data-testid="venue-facts"] tbody tr').first();
  await fact.locator('[data-c="label"]').fill('面積');
  await fact.locator('[data-c="value"]').fill('約100㎡');
  await fact.locator('select[data-c="basis"]').selectOption('official');
  await fact.locator('[data-c="source"]').fill('施設の案内');
  const tpl = await download(page, () => page.locator('[data-testid="file-export"]').click());
  eq(tpl.name, '会場雛形_北街モール（中央広場）.json', '雛形の保存名');
  const json = JSON.parse(tpl.bytes.toString('utf8'));
  eq([json.kind, json.name, json.layout.env.length, json.layout.items.length, json.parts.length], ['venue-template', '北街モール（中央広場）', 17, 0, 0], '雛形のファイルの中身');
  eq(json.facts, [{ label: '面積', value: '約100㎡', basis: 'official', source: '施設の案内', checkedAt: '' }], '会場情報');
  ok(!/12345|北街モール中央広場|feePerDay|reportNames|memo/.test(tpl.bytes.toString('utf8')), '雛形のファイルに、会場費・別名が入っている');
  ok((await page.locator('[data-testid="file-hint"]').innerText()).includes('会場情報の「出典・メモ」も入る'), 'ファイルに入るものの案内');
  // 会場情報つきの雛形のファイルを、3 件目の会場（雛形は空・会場情報が 1 件ある）に読み込む
  await rows.nth(1).getByRole('button', { name: '閉じる' }).click();
  await page.getByRole('button', { name: '＋ 会場を追加' }).click();
  await rows.nth(2).locator('[data-c="name"]').fill('南港アウトレット ゲート前');
  await rows.nth(2).getByRole('button', { name: '雛形を編集' }).click();
  const facts = page.locator('[data-testid="venue-facts"] tbody tr');
  await page.getByRole('button', { name: '＋ 会場情報を追加' }).click();
  await facts.first().locator('[data-c="label"]').fill('電源');
  await facts.first().locator('[data-c="value"]').fill('2 口');
  eq(await rows.nth(2).locator('td').nth(4).innerText(), '0', '読み込む前の雛形の要素数');
  let before = dialogs.length;
  await page.locator('[data-testid="file-input"]').setInputFiles({ name: tpl.name, mimeType: 'application/json', buffer: tpl.bytes });
  await until(() => rows.nth(2).locator('td').nth(4).innerText(), (x) => x === '17');
  // 雛形と会場情報の両方が入っている（別々に更新すると、「この端末だけのデータ」では、会場情報の更新が雛形の更新を消していた）
  eq(await rows.nth(2).locator('td').nth(4).innerText(), '17', '読み込んだ後の雛形の要素数（会場情報と一緒に読み込んでも、雛形が入る）');
  eq(await facts.count(), 2, '会場情報の数（いまの 1 件を残して、ファイルの 1 件を足す）');
  eq([await facts.nth(0).locator('[data-c="value"]').inputValue(), await facts.nth(1).locator('[data-c="value"]').inputValue()], ['2 口', '約100㎡'], '会場情報（いまの行が先・足した行が後）');
  ok(dialogs[before].includes('会場情報 1 件を、いまの会場情報に足します') && dialogs[before].includes('「元に戻す」では戻りません'), `確認の文: ${dialogs[before]}`);
  // 同じファイルをもう一度読み込んでも、会場情報は増えない
  before = dialogs.length;
  await page.locator('[data-testid="file-input"]').setInputFiles({ name: tpl.name, mimeType: 'application/json', buffer: tpl.bytes });
  await until(() => dialogs.length, (n) => n > before);
  await sleep(300);
  eq(await facts.count(), 2, '同じファイルを 2 回読み込んだ後の会場情報の数');
  ok(!dialogs[before].includes('会場情報'), `2 回目の確認の文（足す会場情報が無い）: ${dialogs[before]}`);
  // 「元に戻す」を 2 回押すと、雛形は読み込む前（空）に戻る。会場情報は、そのまま残る
  await page.getByRole('button', { name: /元に戻す/ }).first().click();
  await page.getByRole('button', { name: /元に戻す/ }).first().click();
  await until(() => rows.nth(2).locator('td').nth(4).innerText(), (x) => x === '0');
  eq([await rows.nth(2).locator('td').nth(4).innerText(), await facts.count()], ['0', 2], '元に戻した後の、雛形の要素数と会場情報の数');
  // 再読み込みしても、会場情報は残る
  await sleep(1200);
  await page.reload();
  await tab(page, '会場');
  await page.locator('section > .grid-wrap').first().locator('tbody tr').nth(1).getByRole('button', { name: '雛形を編集' }).click();
  eq(await page.locator('[data-testid="venue-facts"] tbody tr').first().locator('[data-c="value"]').inputValue(), '約100㎡', '再読み込み後の会場情報');
  eq(await page.locator('[data-testid="venue-facts"] tbody tr').first().locator('select[data-c="basis"]').inputValue(), 'official', '再読み込み後の根拠');
});

add('F11', '会場の未確認事項と寸法の確認状況は、雛形に書いておくと、その会場で新しく作る案件に引き継がれる', async ({ page }) => {
  await loadSample(page);
  await tab(page, '会場');
  await page.locator('section > .grid-wrap').first().locator('tbody tr').first().getByRole('button', { name: '雛形を編集' }).click();
  await page.locator('.panel--notes textarea').fill('区画の寸法\n柱の位置');
  await page.locator('[data-testid="finish-enable"]').click();
  await page.locator('[data-testid="finish-dimension"]').selectOption('partial');
  await page.locator('[data-testid="finish-note"]').fill('間口のみ');
  const t = await until(() => figTexts(page), (x) => x.includes('※ 一部の寸法は未確認（間口のみ）'));
  ok(t.includes('※ 一部の寸法は未確認（間口のみ）') && t.includes('・柱の位置'), `雛形の図（雛形の編集では、会場の未確認事項を、いつも出す）: ${t.slice(-6)}`);
  eq(await page.locator('[data-testid="finish-credit"]').count(), 0, '雛形の編集では、制作表記の欄を出さない');
  await tab(page, '案件');
  await page.getByRole('button', { name: '＋ 新しい案件' }).first().click();
  await sheet(page, 'レイアウト');
  eq(await page.locator('.panel--notes textarea').inputValue(), '区画の寸法\n柱の位置', '新しい案件の未確認事項');
  eq([await page.locator('[data-testid="finish-dimension"]').inputValue(), await page.locator('[data-testid="finish-note"]').inputValue()], ['partial', '間口のみ'], '新しい案件の寸法の確認状況');
  // 既存の案件（サンプル）は変わらない
  await page.getByRole('button', { name: /案件一覧/ }).first().click();
  await openTarget(page);
  await sheet(page, 'レイアウト');
  ok(!(await page.locator('.panel--notes textarea').inputValue()).includes('柱の位置'), '既存の案件の未確認事項が変わった');
  // 会場が 2 件以上あるときは、案件を、会場を選ばずに作る。あとから会場を選んだ時点で、同じように引き継ぐ
  await tab(page, '会場');
  await page.getByRole('button', { name: '＋ 会場を追加' }).click();
  await page.locator('section > .grid-wrap').first().locator('tbody tr').nth(1).locator('[data-c="name"]').fill('北街モール（東口前）');
  await tab(page, '案件');
  await page.getByRole('button', { name: '＋ 新しい案件' }).first().click();
  await page.waitForSelector('.sheettabs');
  eq(await page.locator('[data-testid="venue-select"]').inputValue(), '', '会場が 2 件あるときの、新しい案件の会場（未選択）');
  await sheet(page, 'レイアウト');
  eq([await page.locator('.panel--notes textarea').inputValue(), await page.locator('[data-testid="finish-dimension"]').inputValue()], ['', 'unconfirmed'], '会場を選ぶ前');
  await page.locator('.panel--notes textarea').fill('搬入の時間');
  await sheet(page, '基本情報');
  await page.locator('[data-testid="venue-select"]').selectOption({ label: 'ラソラ札幌' });
  await sheet(page, 'レイアウト');
  eq(await page.locator('.panel--notes textarea').inputValue(), '搬入の時間\n区画の寸法\n柱の位置', '会場を選んだ後の未確認事項（案件の行を残して、会場の行を足す）');
  eq([await page.locator('[data-testid="finish-dimension"]').inputValue(), await page.locator('[data-testid="finish-note"]').inputValue()], ['partial', '間口のみ'], '会場を選んだ後の寸法の確認状況');
  // 寸法の確認状況を記録していない会場に変えると、「未確認」に戻る（前の会場の確認を、別の会場の図に残さない）
  await sheet(page, '基本情報');
  await page.locator('[data-testid="venue-select"]').selectOption({ label: '北街モール（東口前）' });
  await sheet(page, 'レイアウト');
  eq(await page.locator('[data-testid="finish-dimension"]').inputValue(), 'unconfirmed', '確認状況の無い会場に変えた後');
  ok((await figTexts(page)).includes('※ 配置イメージ（寸法未確認）'), '「※ 配置イメージ（寸法未確認）」の注意書き');
});

add('F12', 'スマホ幅でも、区画の追加・体裁の設定・画像の出力ができ、図が画面の幅に収まる', async ({ page }) => {
  await loadSample(page);
  await page.getByRole('button', { name: '＋ 新しい案件' }).first().click();
  await page.waitForSelector('.sheettabs');
  await sheet(page, 'レイアウト');
  await envLayer(page);
  await page.getByRole('button', { name: '＋ 区画', exact: true }).click();
  ok((await figTexts(page)).includes('区画名'), '区画が図に無い');
  await page.locator('[data-testid="finish-dimension"]').selectOption('confirmed');
  eq(await page.locator('[data-testid="figure-scale"]').count(), 1, 'スケールバー');
  // スマホの幅では、画像・PDF のボタンは、見出しの「出力・設定」の中（Version 7.2。開くまで、出ていない）
  ok(!(await page.locator('[data-testid="export-png"]').isVisible()), '前提: スマホの幅では、「出力・設定」を開くまで、画像のボタンは出ていない');
  const png = await withTools(page, () => download(page, () => page.locator('[data-testid="export-png"]').click()));
  ok(png.name.endsWith('.png') && png.bytes.length > 20_000, `画像: ${png.name} ${png.bytes.length}`);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  ok(over <= 1, `画面が横にはみ出しています（${over}px）`);
  const box = await page.locator('svg.layout-svg').boundingBox();
  ok(box.width <= 390 && box.width >= 340, `図の幅: ${box.width}`);
}, { viewport: { width: 390, height: 844 } });

add('F13', '幅の狭い図・長い根拠・長い制作表記でも、寸法の注意書き（「寸法未確認」）・確認の根拠・制作表記・凡例が、図の外にはみ出さない（実際の字形で測る）', async ({ page }) => {
  await newLayout(page);
  // 凡例で、いちばん長い項目（椅子（商談・待合など））が出るようにする。凡例は、「図に出す項目」で選ぶ（初めは、出さない。Version 6.6）
  await page.getByRole('button', { name: '椅子（その他）を増やす' }).click();
  await page.locator('[data-testid="finish-legend"]').check();
  await envLayer(page);
  const inside = async (label) => {
    const r = await page.evaluate(() => {
      const svg = document.querySelector('svg.layout-svg');
      const vb = svg.viewBox.baseVal;
      const box = (sel) => { const el = svg.querySelector(sel); if (!el) return null; const b = el.getBBox(); return [b.x, b.x + b.width, b.y, b.y + b.height]; };
      return { vb: [vb.x, vb.x + vb.width, vb.y, vb.y + vb.height], badge: box('[data-testid="figure-dimension-badge"]'), dim: box('[data-testid="figure-dimension"]'), note: box('[data-testid="figure-dimension-note"]'), credit: box('[data-testid="figure-credit"]'), scale: box('[data-testid="figure-scale"]'), legend: box('[data-testid="figure-legend"]') };
    });
    for (const k of ['badge', 'dim', 'note', 'credit', 'scale', 'legend']) {
      const b = r[k];
      if (!b) continue;
      ok(b[0] >= r.vb[0] - 0.5 && b[1] <= r.vb[1] + 0.5 && b[2] >= r.vb[2] - 0.5 && b[3] <= r.vb[3] + 0.5, `${label}: ${k} が図の外にはみ出しています（${b.map(Math.round)}／図 ${r.vb.map(Math.round)}）`);
    }
    return r;
  };
  const long = '確認の根拠がとても長い'.repeat(8).slice(0, 80);
  const width = page.locator('label.panel__row', { hasText: '図面サイズ(cm) 幅' }).locator('input');
  for (const w of ['100', '300', '1440']) {
    await width.fill(w);
    await width.press('Enter');
    await until(() => page.evaluate(() => document.querySelector('svg.layout-svg').viewBox.baseVal.width), (x) => x === Number(w));
    // 未確認（表示あり）
    await page.locator('[data-testid="finish-dimension"]').selectOption('unconfirmed');
    await page.locator('[data-testid="finish-credit"]').fill('企画・運営設計：KitaKita Lab');
    let r = await inside(`幅 ${w}・未確認`);
    ok(r.dim && r.credit && r.legend, `幅 ${w}: 表示が欠けています`);
    ok(!r.badge, `幅 ${w}: タイトルの下の枠（Version 6.5 まで）は、出さない（注意書きは、図の下の 1 か所だけ）`);
    ok((await figTexts(page)).includes('※ 配置イメージ（寸法未確認）'), `幅 ${w}: 寸法未確認の、短い注意書きが出ていない`);
    ok((await figTexts(page)).includes('椅子（商談・待合など）'), `幅 ${w}: 凡例に、いちばん長い項目が出ていない`);
    // 一部確認＋長い根拠＋長い制作表記
    await page.locator('[data-testid="finish-dimension"]').selectOption('partial');
    await page.locator('[data-testid="finish-note"]').fill(long);
    await page.locator('[data-testid="finish-credit"]').fill('制作表記がとても長い'.repeat(8));
    eq((await page.locator('[data-testid="finish-credit"]').inputValue()).length, 80, '制作表記は 80 文字まで');
    await until(() => figTexts(page), (t) => t.some((x) => x.endsWith(`（${long}）`)));
    r = await inside(`幅 ${w}・一部確認・長い文`);
    // 長い根拠は、注意書きの後ろに入らなければ、次の行に分かれる（注意書きは、小さくしない）。
    // 注意書きが短くなったので（Version 6.6）、幅の広い図（1440）では、80 文字の根拠も、同じ行に入る
    const texts = await figTexts(page);
    ok(r.dim && r.credit && (r.note ? texts.includes('※ 一部の寸法は未確認') : texts.includes(`※ 一部の寸法は未確認（${long}）`)), `幅 ${w}・一部確認: 表示が欠けています（${texts.slice(-3)}）`);
    if (w !== '1440') ok(r.note, `幅 ${w}・一部確認: 長い根拠は、次の行に分かれるはずです`);
    // 確認済み（スケールバー）
    await page.locator('[data-testid="finish-dimension"]').selectOption('confirmed');
    await until(() => page.locator('[data-testid="figure-scale"]').count(), (c) => c === 1);
    r = await inside(`幅 ${w}・確認済み`);
    ok(r.scale && !r.badge && !(await figTexts(page)).some((x) => x.includes('未確認')), `幅 ${w}・確認済み: スケールバーが無い／未確認の表示が残っている`);
  }
});

add('F14', 'レイアウトの読み込み: パーツマスタに無いパーツは、単価 0 円で足す（名称は、区分・表示名・寸法から付ける）。確認で「キャンセル」を選ぶと、何も変わらない', async ({ page, dialogs, setAnswer }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const srcLabels = (await labelsOnFigure(page)).sort();
  ok(srcLabels.length > 10, `前提: 図にパーツの表示がある（${srcLabels.length}）`);
  const file = await download(page, () => page.locator('[data-testid="file-export"]').click());
  // テーブルの幅だけが違うファイルにする（マスタには、同じ性質のパーツが無い）。配置に使っていないパーツも 1 つ混ぜる
  const json = JSON.parse(file.bytes.toString('utf8'));
  const table = json.parts.find((p) => p.shortName === 'T');
  table.widthCm = 151;
  json.parts.push({ key: 'unused', shortName: '使わない', category: 'other', widthCm: 33, depthCm: 33, numbered: false });
  const bytes = Buffer.from(JSON.stringify(json));
  await tab(page, 'パーツ');
  const partRows = page.locator('section > .grid-wrap').first().locator('tbody tr');
  const n0 = await partRows.count();
  await tab(page, '案件');
  await page.getByRole('button', { name: '＋ 新しい案件' }).first().click();
  await page.waitForSelector('.sheettabs');
  await page.locator('table.kv tr', { hasText: '案件名' }).locator('input').fill('読み込み先');
  await sheet(page, 'レイアウト');
  // キャンセル: 何も変わらない
  setAnswer(false);
  let before = dialogs.length;
  await page.locator('[data-testid="file-input"]').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: bytes });
  await until(() => dialogs.length, (n) => n > before);
  ok(dialogs[before].includes('パーツマスタに無いパーツ 1 種類（テーブル「T」 151×60）を、単価 0 円で足します'), `確認の文: ${dialogs[before]}`);
  await sleep(300);
  eq(await partCount(page, 'pt-chair'), 0, 'キャンセルした後の椅子の数');
  eq(await page.locator('.editor__side table.grid').first().locator('tbody tr').count(), n0, 'キャンセルした後のパーツの種類の数');
  ok(await page.getByRole('button', { name: /元に戻す/ }).first().isDisabled(), 'キャンセルしたのに「元に戻す」が押せる');
  // OK: パーツが 1 種類だけ足される（使っていないパーツは足さない）
  setAnswer(true);
  before = dialogs.length;
  await page.locator('[data-testid="file-input"]').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: bytes });
  await until(() => partCount(page, 'pt-chair'), (c) => c === 16);
  eq(await page.locator('.editor__side table.grid').first().locator('tbody tr').count(), n0 + 1, '読み込んだ後のパーツの種類の数');
  eq((await labelsOnFigure(page)).sort(), srcLabels, '図のパーツの表示（番号・表示名）が、書き出した案件と同じ');
  await tab(page, 'パーツ');
  eq(await partRows.count(), n0 + 1, 'パーツマスタの行数');
  const added = partRows.nth(n0);
  eq([await added.locator('[data-c="name"]').inputValue(), await added.locator('[data-c="widthCm"]').inputValue(), await added.locator('[data-c="unitCost"]').inputValue(), await added.locator('[data-c="stockQty"]').inputValue()],
    ['テーブル「T」 151×60', '151', '0', '0'], '足したパーツ（名称・幅・単価・保有数。単価 0 円なので、備品費を増やさない）');
  // 使っていないパーツ（「使わない」）は、マスタに足されていない
  ok(!(await partRows.locator('[data-c="shortName"]').evaluateAll((els) => els.map((e) => e.value))).includes('使わない'), '配置に使っていないパーツが、マスタに足された');
});

add('F15', '会場の雛形のファイルを案件に読み込むと、会場のものだけが置き換わる。パーツ・区画・動線・未確認事項は残る（パーツが消えない）', async ({ page, dialogs }) => {
  await loadSample(page);
  // 会場の雛形（未確認事項・寸法の確認状況つき）を、ファイルに書き出す
  await tab(page, '会場');
  await page.locator('section > .grid-wrap').first().locator('tbody tr').first().getByRole('button', { name: '雛形を編集' }).click();
  await page.locator('.panel--notes textarea').fill('柱の位置');
  await page.locator('[data-testid="finish-enable"]').click();
  await page.locator('[data-testid="finish-dimension"]').selectOption('confirmed');
  await page.locator('[data-testid="finish-note"]').fill('区画図');
  await page.locator('[data-testid="finish-note"]').blur();
  const tpl = await download(page, () => page.locator('[data-testid="file-export"]').click());
  eq(JSON.parse(tpl.bytes.toString('utf8')).kind, 'venue-template', 'ファイルの種類');
  // サンプルの案件（パーツ 42 個）に、区画を足してから読み込む
  await tab(page, '案件');
  await openTarget(page);
  await sheet(page, 'レイアウト');
  await page.locator('[data-testid="finish-enable"]').click();
  await envLayer(page);
  await page.getByRole('button', { name: '＋ 区画', exact: true }).click();
  await envRow(page, '区画（コンテンツ）').locator('[data-c="label"]').fill('残る区画');
  const kinds = await envKinds(page);
  const notes = await page.locator('.panel--notes textarea').inputValue();
  ok(notes.length > 0 && !notes.includes('柱の位置'), `前提: 案件の未確認事項（${notes}）`);
  const before = dialogs.length;
  await page.locator('[data-testid="file-input"]').setInputFiles({ name: tpl.name, mimeType: 'application/json', buffer: tpl.bytes });
  await until(() => page.locator('[data-testid="finish-dimension"]').inputValue(), (v) => v === 'confirmed');
  ok(dialogs[before].includes('会場の雛形のファイルを、この案件に読み込みます') && dialogs[before].includes('パーツ（42 個）') && dialogs[before].includes('そのまま残ります'), `確認の文: ${dialogs[before]}`);
  ok(!dialogs[before].includes('と違います'), `同じ会場のファイルなのに、会場名が違うと知らせている: ${dialogs[before]}`);
  eq(await envKinds(page), kinds, '周辺環境の並び（会場のものは同じ雛形・区画は残る）');
  ok((await figTexts(page)).includes('残る区画'), '区画が消えた');
  eq(await page.locator('.panel--notes textarea').inputValue(), `${notes.replace(/\n+$/, '')}\n柱の位置`, '未確認事項（案件の行を残して、ファイルの行を足す）');
  eq([await page.locator('[data-testid="finish-dimension"]').inputValue(), await page.locator('[data-testid="finish-note"]').inputValue()], ['confirmed', '区画図'], '寸法の確認状況（ファイルのもの）');
  await page.getByRole('button', { name: 'パーツ配置' }).click();
  eq([await partCount(page, 'pt-table'), await partCount(page, 'pt-chair')], [6, 16], 'パーツの数（読み込んでも消えない）');
  // 元に戻すと、読み込む前に戻る
  await page.getByRole('button', { name: /元に戻す/ }).first().click();
  eq(await page.locator('[data-testid="finish-dimension"]').inputValue(), 'unconfirmed', '元に戻した後の寸法の確認状況');
  eq(await page.locator('.panel--notes textarea').inputValue(), notes, '元に戻した後の未確認事項');
});

add('F16', 'ファイルを読んでいる間に起きた変更（会場の追加）を、読み込みが消さない（読み終えた時点の、最新の一覧に入れる）', async ({ page, dialogs }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const layoutFile = await download(page, () => page.locator('[data-testid="file-export"]').click());
  await tab(page, '会場');
  const rows = page.locator('section > .grid-wrap').first().locator('tbody tr');
  await page.getByRole('button', { name: '＋ 会場を追加' }).click();
  await rows.nth(1).locator('[data-c="name"]').fill('北街モール（中央広場）');
  await rows.nth(1).getByRole('button', { name: '雛形を編集' }).click();
  eq(await rows.count(), 2, '前提: 会場は 2 件');
  // ファイルの読み込みを、わざと遅くする（実際には、端末やクラウド上のファイルで時間がかかることがある）
  await page.evaluate(() => {
    const orig = FileReader.prototype.readAsText;
    FileReader.prototype.readAsText = function (...args) { setTimeout(() => orig.apply(this, args), 1500); };
  });
  const before = dialogs.length;
  await page.locator('[data-testid="file-input"]').setInputFiles({ name: layoutFile.name, mimeType: 'application/json', buffer: layoutFile.bytes });
  // 読んでいる間に、会場を 1 件足す
  await page.getByRole('button', { name: '＋ 会場を追加' }).click();
  eq(await rows.count(), 3, '読んでいる間に足した会場');
  await rows.nth(2).locator('[data-c="name"]').fill('南港アウトレット ゲート前');
  eq(dialogs.length, before, '前提: まだ、読み込みの確認は出ていない（読んでいる途中）');
  await until(() => rows.nth(1).locator('td').nth(4).innerText(), (x) => x === '17', 6000);
  eq(await rows.nth(1).locator('td').nth(4).innerText(), '17', '読み込んだ雛形の要素数');
  eq(await rows.count(), 3, '読み込んだ後の会場の数（読んでいる間に足した会場が、消えていない）');
  eq(await rows.nth(2).locator('[data-c="name"]').inputValue(), '南港アウトレット ゲート前', '読んでいる間に足した会場の名前');
});

// ── 実行 ────────────────────────────────────────────────────
async function startServer() {
  if (process.env.BASE_URL) return { base: process.env.BASE_URL, stop: () => {} };
  const port = 5180 + Math.floor(Math.random() * 400);
  const child = spawn(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), '--port', String(port), '--strictPort', '--host', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base)).ok) return { base, stop: () => child.kill() }; } catch { /* まだ起動中 */ }
    await sleep(200);
  }
  child.kill();
  throw new Error('開発サーバーを起動できませんでした（npm install は済んでいますか？）');
}

const { chromium } = loadPlaywright();
const server = await startServer();
// 既定のロケール（POSIX）のままだと、ヘッドレス Chromium が日本語の保存名を捨ててしまうため UTF-8 にする
const browser = await chromium.launch({ env: { ...process.env, LANG: process.env.LANG || 'C.UTF-8', LC_ALL: process.env.LC_ALL || 'C.UTF-8' } });
const results = [];
try {
  for (const s of scenarios.filter((x) => !process.env.ONLY || x.id.startsWith(process.env.ONLY))) {
    const context = await browser.newContext({ viewport: s.opts.viewport ?? { width: 1440, height: 950 }, timezoneId: 'Asia/Tokyo', locale: 'ja-JP', acceptDownloads: true });
    const page = await context.newPage();
    const dialogs = [];
    const errors = [];
    let answer = true;
    page.on('dialog', async (d) => { dialogs.push(d.message()); if (answer) await d.accept(); else await d.dismiss(); });
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.setDefaultTimeout(8000);
    let detail = '';
    try {
      if (s.opts.fixedTime) await page.clock.setFixedTime(new Date(s.opts.fixedTime));
      await page.goto(server.base);
      await s.fn({ page, dialogs, setAnswer: (v) => { answer = v; } });
      if (errors.length) throw new Error(`ブラウザのエラー: ${errors[0]}`);
    } catch (e) {
      detail = String(e.message ?? e).split('\n')[0];
      if (process.env.E2E_FULL) console.log(String(e.stack ?? e));     // 調べるとき用: どの操作で止まったかを全部出す
    }
    results.push({ ...s, ok: !detail, detail });
    console.log(`${detail ? '✗' : '✓'} ${s.id} ${s.title}${detail ? `\n      → ${detail}` : ''}`);
    await context.close();
  }
} finally {
  await browser.close();
  server.stop();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length} 項目中 ${results.length - failed.length} 合格／${failed.length} 不合格${failed.length ? `（${failed.map((r) => r.id).join(', ')}）` : ''}`);
process.exit(failed.length ? 1 : 0);
