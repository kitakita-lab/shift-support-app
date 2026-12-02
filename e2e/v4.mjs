#!/usr/bin/env node
// Version 4 で追加した確認（実ブラウザ・Chromium）。
//   P … スマホ幅（iPhone 14 相当・タッチ）の表示: はみ出し・入力欄の文字サイズ・下部タブ・カード表示・試算
//   N … 数値入力（タッチで 1 桁だけ直す・全選択して置き換える・全角・勝手に補正しない）
//   J … JCOS 案件の収支（請求と実費の分離・日別・予定と実績・レイアウトとの分離・汎用との行き来）
//   U … 図の近くの「元に戻す」
//   F … PDF・JSON の保存（保存用の URL が、すぐに破棄されない）
//
// 使い方:
//   node e2e/v4.mjs                                   … 開発サーバーを自分で起動して確認
//   BASE_URL=http://127.0.0.1:5173/ node e2e/v4.mjs   … 起動済みのサーバーを確認（以前の版に対して実行すれば、修正前の結果が分かる）
//   ONLY=N node e2e/v4.mjs                            … 記号が N で始まる項目だけ
//
// 確認していないもの（実機でしか分からないもの）: iPhone の Safari そのものの動作
//   （入力欄にフォーカスしたときの自動拡大・下部ツールバーとの重なり・ダウンロードの確認画面・日本語入力の実キー操作）。
//   ここで確かめているのは、Chromium のスマホ表示（タッチの模擬）での動作と、Safari で問題が起きる条件を作っていないこと。
// 日報の同期（ログインが必要）は e2e/sync/report.mjs。
import { spawn } from 'node:child_process';
import path from 'node:path';
import { ROOT, loadPlaywright } from './playwright.mjs';

// ── 小道具 ──────────────────────────────────────────────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const yenNum = (s) => Number(String(s).replace(/−/g, '-').replace(/[^\d.-]/g, ''));
function eq(actual, expected, label) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: 期待 ${e} ／ 実際 ${a}`);
}
function ok(cond, label) { if (!cond) throw new Error(label); }
async function until(fn, pred = (v) => !!v, timeout = 4000) {
  const t0 = Date.now();
  let v;
  for (;;) {
    v = await fn();
    if (pred(v) || Date.now() - t0 > timeout) return v;
    await sleep(60);
  }
}

// ── 画面操作（スマホ幅・PC 幅のどちらでも動くように書く。以前の版の画面でも、開くところまでは動く） ──
const tab = (page, label) => page.locator('.app__tabs button', { hasText: label }).first().click();
const sheet = (page, label) => page.locator('.sheettabs button', { hasText: label }).click();
async function loadSample(page) {
  // 以前の版では、スマホ幅だと「データ」のタブが画面の外にある。画面の中に入れてから押す
  await page.locator('.app__tabs button', { hasText: 'データ' }).first().evaluate((el) => el.scrollIntoView({ inline: 'center', block: 'nearest' }));
  await tab(page, 'データ');
  await page.getByRole('button', { name: 'サンプルデータを読み込む' }).click();
  await page.waitForSelector('text=案件一覧');
}
/** 案件を開く（スマホ幅はカード、PC 幅は表）。what は、案件の行・カードに含まれる文字 */
async function openProject(page, what = '11/13') {
  if (await page.locator('[data-testid="project-cards"]').count()) {
    await page.locator('[data-testid="project-card"]', { hasText: what }).first().locator('.pcard__open').click();
  } else {
    // 以前の版のスマホ幅では「開く」が画面の外（横スクロールの先）にあるため、直接押す
    await page.locator('.grid tbody tr', { hasText: what }).first().locator('button', { hasText: '開く' }).evaluate((b) => b.click());
  }
  await page.waitForSelector('.sheettabs');
}
async function setup(page) { await loadSample(page); await openProject(page); }
const back = (page) => page.getByRole('button', { name: '← 案件一覧' }).click();
/** 収支の計算方法を「JCOS案件」にするだけ（アルバイトは、どの日にも配置していない＝0 人のまま） */
const toJcosBare = (page) => page.locator('[data-testid="calc-mode"] button', { hasText: 'JCOS案件' }).click();
/**
 * JCOS 案件にして、開催する日すべてに、アルバイトを 1 人ずつ配置する（基本情報のシートに戻る）。
 * アルバイト代は、配置した日・人数だけ計上される（配置を入れなければ 0 円。J1 で確かめる）。すでに配置してあれば、何もしない。
 */
async function toJcos(page) {
  await toJcosBare(page);
  await sheet(page, '試算');
  await page.waitForSelector('[data-testid="jcos-view"]');
  const all = page.locator('[data-testid="jcos-staff-all"]');
  if (await all.count()) await all.click();
  await sheet(page, '基本情報');
}
const toGeneric = (page) => page.locator('[data-testid="calc-mode"] button', { hasText: '汎用' }).click();
const headProfit = (page) => page.locator('.pv__profit').innerText().then((t) => t.replace(/\s+/g, ' ').trim());
/** JCOS の試算の数値（請求 計・実費 計・粗利・実績個数・予定だけの粗利・材料費の超過／残り） */
async function jcos(page) {
  await sheet(page, '試算');
  await page.waitForSelector('[data-testid="jcos-view"]');
  const t = (id) => page.locator(`[data-testid="${id}"]`).innerText();
  return {
    billing: yenNum(await t('jcos-billing')), cost: yenNum(await t('jcos-cost')), gross: yenNum(await t('jcos-gross')),
    actual: Number(await t('jcos-actual')), plannedGross: yenNum(await t('jcos-planned-gross')),
    over: yenNum(await t('jcos-over')), overText: (await page.locator('[data-testid="jcos-material"]').innerText()).replace(/\s+/g, ' '),
    basis: await page.locator('[data-testid="jcos-view"]').getAttribute('data-basis'),
  };
}
const dayRow = (page, date) => page.locator(`[data-testid="jcos-day-${date}"]`);
const kv = (page, label) => page.locator('table.kv tr', { hasText: label }).locator('input');
async function type(page, text) { for (const ch of text) await page.keyboard.type(ch); }

// ── 表示の確認 ───────────────────────────────────────────────
/**
 * ページが横にはみ出している量（px）。0 なら、横スクロールなしで全体が画面の幅に収まっている。
 * スマホの表示では、はみ出した中身に合わせてブラウザが「ページの幅」のほうを広げる（そのぶん全体が縮む・固定した部品がずれる）ことがあるので、
 * ページの幅そのもの（innerWidth）ではなく、端末の画面の幅と比べる。
 */
const overflowX = (page) => page.evaluate((w) => Math.max(0, Math.max(document.documentElement.scrollWidth, window.innerWidth) - w), page.viewportSize().width);
/** 文字が 16px 未満の入力欄（iPhone の Safari は、16px 未満の欄にフォーカスすると画面を自動で拡大する） */
const smallInputs = (page) => page.evaluate(() => [...document.querySelectorAll('input:not([type=checkbox]):not([type=file]):not([hidden]), select, textarea')]
  .filter((el) => el.getClientRects().length > 0 && parseFloat(getComputedStyle(el).fontSize) < 16)
  .map((el) => `${el.tagName.toLowerCase()}${el.getAttribute('data-c') ? `[${el.getAttribute('data-c')}]` : ''}(${getComputedStyle(el).fontSize})`));
/** 要素が、いま見えている画面の中に収まっているか */
async function onScreen(page, locator) {
  const b = await locator.boundingBox();
  const v = page.viewportSize();
  return !!b && b.x >= -0.5 && b.y >= -0.5 && b.x + b.width <= v.width + 0.5 && b.y + b.height <= v.height + 0.5;
}
/** 要素を画面の中央あたりに持ってくる（画面上部に固定した見出しの下に隠れた状態で押さないため） */
const center = (locator) => locator.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
/** タッチで、要素の右端の近く（数字の末尾あたり）を押す */
async function tapEnd(page, locator) {
  await center(locator);
  const b = await locator.boundingBox();
  await page.touchscreen.tap(b.x + b.width - 8, b.y + b.height / 2);
}
async function tapOn(page, locator) {
  await center(locator);
  const b = await locator.boundingBox();
  await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
}

// ── 確認項目 ────────────────────────────────────────────────
const scenarios = [];
const add = (id, title, fn, opts = {}) => scenarios.push({ id, title, fn, opts });
const phone = { phone: true };

// サンプルの案件（ラソラ札幌 11/13〜17・5 日・予定 300 個・その他費用 22,000 円）を JCOS 案件にしたときの値。
// 実装（domain/jcos.ts）を使わずに、条件から計算する
const BILL_DAY = 30000 + 10000, PART = 15000, UNIT = 220, DAYS = 5, PLANNED = 300, OTHER = 22000;
// J0 … 毎日アルバイト 1 人を配置したとき ／ J00 … アルバイトを配置していないとき（アルバイト代は、自動では計上しない）
const J0 = { billing: BILL_DAY * DAYS, cost: PART * DAYS + PLANNED * UNIT + OTHER };
J0.gross = J0.billing - J0.cost;                                   // 200,000 − 163,000 ＝ 37,000
const J00 = { billing: BILL_DAY * DAYS, cost: PLANNED * UNIT + OTHER };
J00.gross = J00.billing - J00.cost;                                // 200,000 − 88,000 ＝ 112,000
const D = ['2026-11-13', '2026-11-14', '2026-11-15', '2026-11-16', '2026-11-17'];

// P. スマホ幅の表示 ─────────────────────────────────────────
add('P1', '案件一覧はカードで並び、カード全体を押すと開く（横スクロールなしで開ける）', async ({ page }) => {
  await loadSample(page);
  const cards = page.locator('[data-testid="project-card"]');
  eq(await cards.count(), 2, 'カードの数');
  const card = cards.filter({ hasText: '11/13' });
  ok(await onScreen(page, card.locator('.pcard__open')), '案件のカードが、画面の幅に収まっていません');
  const text = (await card.innerText()).replace(/\s+/g, ' ');
  ok(text.includes('ikyu') && text.includes('ラソラ札幌') && text.includes('11/13(金)〜11/17(火)（5日）') && text.includes('利益 ¥66,850'), `カードの内容: ${text}`);
  // カードの端（名前でも金額でもない場所）を押しても開く
  const b = await card.locator('.pcard__open').boundingBox();
  await page.touchscreen.tap(b.x + b.width - 12, b.y + b.height - 8);
  await page.waitForSelector('.sheettabs');
  eq(await page.locator('.pv__head h2').innerText().then((t) => t.split('\n')[0]), 'ikyu', '開いた案件');
  // カードの「複製」「削除」は、開く操作とは別のボタン
  await back(page);
  await card.getByRole('button', { name: '複製', exact: true }).click();
  eq(await page.locator('[data-testid="project-card"]').count(), 3, '複製後のカードの数');
}, phone);

add('P2', 'どの画面でも、ページが横にはみ出さない（一覧・各マスタ・データ・案件の 4 シート・JCOS の基本情報と試算）', async ({ page }) => {
  // はみ出しは、最後にまとめて報告する（最初の 1 画面で止めず、どの画面がはみ出しているかを全部出す）
  const seen = [];
  const check = async (label) => { await sleep(120); seen.push([label, await overflowX(page)]); };
  await loadSample(page);
  await check('案件一覧');
  for (const t of ['スタッフ', '会場', 'コンテンツ', 'パーツ', 'データ']) { await tab(page, t); await check(`タブ:${t}`); }
  await tab(page, '案件');
  await openProject(page);
  // シートの切り替えは、直接押す（はみ出した画面では、下のタブが画面の外に出て押せないことがある。押せるかどうかは P4 で確かめる）
  const go = (label) => page.locator('.sheettabs button', { hasText: label }).evaluate((b) => b.click());
  for (const s of ['基本情報', 'スタッフ配置', 'レイアウト', '試算']) { await go(s); await check(`シート:${s}`); }
  await go('基本情報');
  await page.locator('.warnbtn').evaluate((b) => b.click());
  await check('基本情報＋警告欄');
  if (await page.locator('[data-testid="calc-mode"]').count()) {
    await toJcos(page);
    await check('基本情報（JCOS）');
    await go('試算');
    await check('試算（JCOS）');
  }
  const bad = seen.filter(([, o]) => o > 0);
  ok(bad.length === 0, `ページが横にはみ出している画面: ${bad.map(([l, o]) => `${l}（${o}px）`).join('、')}`);
  eq(seen.length, 13, '確認した画面の数');
}, phone);

add('P3', 'タッチ端末では、入力欄の文字が 16px 以上（iPhone の Safari が、入力時に画面を自動で拡大する条件を作らない）', async ({ page }) => {
  const check = async (label) => { const small = await smallInputs(page); ok(small.length === 0, `「${label}」に 16px 未満の入力欄があります: ${small.slice(0, 5).join('、')}`); };
  await loadSample(page);
  for (const t of ['スタッフ', '会場', 'コンテンツ', 'パーツ']) { await tab(page, t); await check(`タブ:${t}`); }
  await tab(page, '案件');
  await openProject(page);
  for (const s of ['基本情報', 'スタッフ配置', 'レイアウト']) { await sheet(page, s); await check(`シート:${s}`); }
  await page.getByRole('button', { name: '周辺環境（雛形）' }).click();
  await check('レイアウト（周辺環境）');
  await sheet(page, '基本情報');
  await toJcos(page);
  await check('基本情報（JCOS）');
  await sheet(page, '試算');
  await check('試算（JCOS）');
  // 入力欄が実際にあること（何も無い画面を見て合格にしない）
  ok((await page.locator('[data-testid="jcos-days"] input').count()) >= 5, '日別の表に入力欄がありません');
}, phone);

add('P4', '下のシートタブは、どのシートでも画面の中にあり、タッチで切り替えられる。上のタブ（データまで）も横スクロールなしで見える', async ({ page }) => {
  await loadSample(page);
  for (const t of ['案件', 'スタッフ', '会場', 'コンテンツ', 'パーツ', 'データ']) {
    ok(await onScreen(page, page.locator('.app__tabs button', { hasText: t }).first()), `上のタブ「${t}」が画面の外にあります`);
  }
  await openProject(page);
  const order = ['試算', 'レイアウト', 'スタッフ配置', '基本情報', '試算'];
  for (const s of order) {
    for (const name of ['基本情報', 'スタッフ配置', 'レイアウト', '試算']) {
      ok(await onScreen(page, page.locator('.sheettabs button', { hasText: name })), `下のタブ「${name}」が画面の外にあります（切り替え先: ${s}）`);
    }
    const b = await page.locator('.sheettabs button', { hasText: s }).boundingBox();
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await page.waitForSelector(`.sheettabs button.is-on:has-text("${s}")`);
    // ページの下までスクロールしても、タブは画面の下に固定されたまま
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await sleep(120);
    ok(await onScreen(page, page.locator('.sheettabs')), `「${s}」を下までスクロールすると、下のタブが画面の外に出ます`);
    ok((await page.locator('.sheettabs button').first().boundingBox()).height >= 40, '下のタブの高さが 40px 未満です（タッチで押しにくい）');
  }
}, phone);

add('P5', '試算（汎用）は、主要な数値が横スクロールなしで読める。計算式は項目名の下に出る。明細の表は、表の中だけで横に動く', async ({ page }) => {
  await setup(page);
  await sheet(page, '試算');
  const row = (label) => page.locator('.est__summary tbody tr', { hasText: label }).first();
  for (const [label, value] of [['売上 計', '¥400,000'], ['費用 計', '¥333,150'], ['利益', '¥66,850']]) {
    const cell = row(label).locator('td').nth(1);
    eq((await cell.innerText()).trim(), value, label);
    await cell.scrollIntoViewIfNeeded();
    const b = await cell.boundingBox();
    ok(b.x >= 0 && b.x + b.width <= page.viewportSize().width + 0.5, `「${label}」の金額が、画面の幅に収まっていません`);
  }
  // 計算式（3 列目）は隠し、項目名の下に出している
  eq(await row('材料費').locator('td').nth(2).isVisible(), false, '計算式の列');
  const shown = await row('材料費').locator('.est__label').evaluate((el) => getComputedStyle(el, '::after').content);
  ok(shown.includes('予定個数') && shown.includes('材料原価'), `項目名の下の計算式: ${shown}`);
  // 明細の表（人件費の内訳）は、はみ出すぶんを表の中でスクロールする（ページは動かない）
  const wrap = page.locator('.est .grid-wrap').first();
  ok(await wrap.evaluate((el) => el.scrollWidth > el.clientWidth), '人件費の内訳が、表の中でスクロールできる状態になっていません');
  eq(await overflowX(page), 0, 'ページの横はみ出し');
}, phone);

add('P6', 'PC の幅でも、試算のまとめの表がページからはみ出さない（幅 1,000px）', async ({ page }) => {
  await setup(page);
  await sheet(page, '試算');
  eq(await overflowX(page), 0, 'ページの横はみ出し');
  ok(await page.locator('.est__summary tbody tr', { hasText: '材料費' }).first().locator('td').nth(2).isVisible(), 'PC の幅では、計算式の列が見えるはずです');
  // PC の幅では、一覧は表のまま（案件名を押しても開ける）
  await back(page);
  eq(await page.locator('[data-testid="project-cards"]').count(), 0, 'PC の幅でのカード表示');
  await page.locator('.grid tbody tr', { hasText: '11/13' }).locator('.grid__link').click();
  await page.waitForSelector('.sheettabs');
}, { viewport: { width: 1000, height: 800 } });

// N. 数値入力 ──────────────────────────────────────────────
add('N1', 'タッチで欄に触れて、末尾の 1 桁だけを消して打ち直せる（321 → 末尾の 1 を消して 0 → 320。以前は 0 になった）', async ({ page }) => {
  await setup(page);
  const count = page.locator('[data-c="plannedCount"]').first();
  await tapEnd(page, count);
  await page.keyboard.press('Control+A');
  await type(page, '321');
  eq(await count.inputValue(), '321', '321 と入力');
  ok((await headProfit(page)).includes('¥60,035'), `321 個のときの利益: ${await headProfit(page)}`);
  await tapOn(page, page.locator('h3', { hasText: '実施コンテンツ' }));        // いったん欄の外に触れる
  await tapEnd(page, count);                                                 // もう一度、欄に触れる
  await page.keyboard.press('Backspace');
  eq(await count.inputValue(), '32', '削除キーを 1 回押したあと');
  await type(page, '0');
  eq(await count.inputValue(), '320', '0 を打ったあと');
  ok((await headProfit(page)).includes('¥60,360'), `320 個のときの利益: ${await headProfit(page)}`);
  await tapOn(page, page.locator('h3', { hasText: '実施コンテンツ' }));
  eq(await count.inputValue(), '320', '欄を離れたあと');
}, phone);

add('N2', 'タッチで欄に触れても、全選択にならない。全選択してから打てば、置き換わる', async ({ page }) => {
  await setup(page);
  const count = page.locator('[data-c="plannedCount"]').first();
  await tapEnd(page, count);
  eq(await count.evaluate((el) => [el.selectionStart, el.selectionEnd]), [3, 3], '触れた直後の選択範囲（末尾にカーソル）');
  await type(page, '5');
  eq(await count.inputValue(), '3005', '触れてそのまま打つと、追記になる');
  await page.keyboard.press('Control+A');
  await type(page, '250');
  eq(await count.inputValue(), '250', '全選択して打つと、置き換わる');
  // 数字のキーボードが開く指定になっている
  eq(await count.evaluate((el) => [el.type, el.inputMode]), ['text', 'decimal'], '入力欄の種類');
}, phone);

add('N3', '打っている途中の文字は、勝手に確定・補正されない。全角で打った数字・桁区切りも受け取る', async ({ page }) => {
  await setup(page);
  const fixed = kv(page, '固定売上');
  await tapEnd(page, fixed);
  await page.keyboard.press('Control+A');
  await type(page, '0120');
  eq(await fixed.inputValue(), '0120', '先頭の 0 は、打っている間は消えない');
  await page.keyboard.press('Control+A');
  await type(page, '12.');
  eq(await fixed.inputValue(), '12.', '小数点を打った直後');
  await type(page, '5');
  eq(await fixed.inputValue(), '12.5', '小数');
  await page.keyboard.press('Control+A');
  await page.keyboard.insertText('４０００００');                              // 全角（日本語入力のまま打った数字）
  eq(await fixed.inputValue(), '400000', '全角の数字');
  ok((await headProfit(page)).includes('¥66,850'), `全角で 400000 と打ったあとの利益: ${await headProfit(page)}`);
  await page.keyboard.press('Control+A');
  await page.keyboard.insertText('1,234,567円');
  eq(await fixed.inputValue(), '1234567', '桁区切り・単位つき');
  await page.keyboard.press('Control+A');
  await page.keyboard.insertText('abc');
  eq(await fixed.inputValue(), '', '数字でない文字');
  await tapOn(page, page.locator('h3', { hasText: '実施コンテンツ' }));
  eq(await fixed.inputValue(), '0', '空欄で離れると 0');
}, phone);

add('N4', '日本語入力の変換中は、打ったままの文字を見せ、確定したときに数値にする（変換の途中で書き換えない）', async ({ page }) => {
  await setup(page);
  const fixed = kv(page, '固定売上');
  await tapEnd(page, fixed);
  await page.keyboard.press('Control+A');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: '５', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.imeSetComposition', { text: '５０', selectionStart: 2, selectionEnd: 2 });
  eq(await fixed.inputValue(), '５０', '変換中（確定前）は、打ったままの全角');
  await cdp.send('Input.insertText', { text: '５０' });                        // 確定
  eq(await until(() => fixed.inputValue(), (v) => v === '50'), '50', '確定後は半角の数値');
  ok((await until(() => headProfit(page), (t) => t.includes('−') || t.includes('-'))).length > 0, '確定した値が試算に反映されていません');
}, phone);

add('N5', 'PC（マウス）では、これまでどおり、クリックして打つと数字が置き換わる', async ({ page }) => {
  await setup(page);
  const count = page.locator('[data-c="plannedCount"]').first();
  await count.click();
  await type(page, '320');
  eq(await count.inputValue(), '320', 'クリックして打った値');
  ok((await headProfit(page)).includes('¥60,360'), `利益: ${await headProfit(page)}`);
});

// J. JCOS 案件の収支 ─────────────────────────────────────────
add('J1', '収支の計算方法を JCOS 案件にすると、請求と実費を分けた粗利になる。アルバイト代は、配置した日・人数だけ計上する（配置前: 請求 200,000 − 実費 88,000 ＝ 112,000 ／ 毎日 1 人を配置: 実費 163,000・粗利 37,000）', async ({ page }) => {
  await setup(page);
  ok((await headProfit(page)) === '利益 ¥66,850', `切り替え前: ${await headProfit(page)}`);
  await toJcosBare(page);
  // アルバイトを配置していない間は、粗利のそばに「アルバイト代 0 円で計算」と出す（確定した実績と、取り違えないように）
  eq(await headProfit(page), `粗利（管理上） ¥${J00.gross.toLocaleString('ja-JP')}（アルバイト代 0 円で計算）`, '見出しの表示（アルバイトを配置する前）');
  eq([await kv(page, '請求：人件費').inputValue(), await kv(page, '請求：材料費').inputValue(), await kv(page, '支払い：アルバイト代').inputValue(), await kv(page, '支払い：材料原価').inputValue()],
    ['30000', '10000', '15000', '220'], 'JCOS の条件の初期値');
  eq(await page.locator('table.kv tr', { hasText: '固定売上' }).count(), 0, 'JCOS 案件では、固定売上の欄を出さない');
  // アルバイトを配置していない間は、アルバイト代を計上しない（どの日も 0 人）
  const bare = await jcos(page);
  eq([bare.billing, bare.cost, bare.gross], [J00.billing, J00.cost, J00.gross], '配置する前の請求・実費・粗利（アルバイト代 0 円）');
  const nostaff = page.locator('[data-testid="jcos-nostaff"]');
  ok((await nostaff.innerText()).includes('どの日にも配置されていません'), `配置していないことの表示: ${await nostaff.innerText()}`);
  const top = page.locator('[data-testid="jcos-nostaff-top"]');
  ok((await top.innerText()).includes('アルバイト代は、0 円で計算しています') && (await top.innerText()).includes('確定した実績ではありません'), `粗利のすぐ下の注意: ${await top.innerText()}`);
  ok((await page.locator('.cards .card--main .card__label').innerText()).includes('試算'), '粗利のカードに「試算」と出ること');
  ok((await page.locator('.cards').innerText()).replace(/\s+/g, ' ').includes('アルバイト 0 人日'), '人日の表示（0 人日）');
  eq(await dayRow(page, D[0]).locator('td[data-label="アルバイト"]').innerText().then((t) => t.replace(/\s+/g, '')), '−0人＋¥0', '日別の表（0 人・0 円）');
  // 「開催する 5 日すべてに 1 人ずつ入れる」で、毎日 1 人を配置する
  await page.locator('[data-testid="jcos-staff-all"]').click();
  eq([await nostaff.count(), await top.count(), await page.locator('[data-testid="pv-nostaff"]').count()], [0, 0, 0], '配置したあとは、案内・注意を出さない');
  await sheet(page, '基本情報');
  eq(await headProfit(page), `粗利（管理上） ¥${J0.gross.toLocaleString('ja-JP')}`, '見出しの表示（毎日 1 人を配置）');
  const j = await jcos(page);
  eq([j.billing, j.cost, j.gross, j.basis, j.actual], [J0.billing, J0.cost, J0.gross, 'planned', 0], '請求・実費・粗利');
  eq(j.over, PLANNED * UNIT - 10000 * DAYS, '材料費の超過（原価 66,000 − 請求 50,000）');
  // 計算に入れていない汎用の項目が、金額つきで出ている（黙って落とさない）
  const ex = (await page.locator('[data-testid="jcos-excluded"]').innerText()).replace(/\s+/g, ' ');
  for (const s of ['固定売上：¥400,000', 'スタッフ配置の人件費（時給・交通費）：¥84,800', 'コンテンツの材料マスタによる材料費：¥97,350', '会場費：¥100,000', '備品費（レイアウト連動）：¥29,000']) {
    ok(ex.includes(s), `「この計算に入れていない項目」に「${s}」がありません: ${ex}`);
  }
  // 一覧にも粗利で出る
  await back(page);
  const row = (await page.locator('.grid tbody tr', { hasText: '11/13' }).innerText()).replace(/\s+/g, ' ');
  ok(row.includes('¥200,000') && row.includes('¥163,000') && row.includes('¥37,000（粗利）'), `一覧の行: ${row}`);
});

add('J2', '汎用に戻すと元の試算に戻り、JCOS に戻すと前の JCOS の条件に戻る（どちらの入力値も消えない）', async ({ page }) => {
  await setup(page);
  await toJcos(page);
  await kv(page, '支払い：材料原価').fill('250');
  await sheet(page, '試算');
  await dayRow(page, D[0]).locator('input[aria-label*="実績個数"]').fill('80');
  const before = await jcos(page);
  await sheet(page, '基本情報');
  await toGeneric(page);
  eq(await headProfit(page), '利益 ¥66,850', '汎用に戻したあと');
  eq(await kv(page, '固定売上').inputValue(), '400000', '固定売上（消えていない）');
  await sheet(page, '試算');
  eq(await page.locator('[data-testid="jcos-view"]').count(), 0, '汎用では JCOS の表示を出さない');
  eq((await page.locator('.est__summary tbody tr', { hasText: '利益' }).first().locator('td').nth(1).innerText()).trim(), '¥66,850', '汎用の試算の利益');
  eq(await page.locator('[data-testid="report-bar"]').count(), 0, '汎用では日報の同期の帯を出さない');
  await sheet(page, '基本情報');
  await toJcos(page);
  eq(await kv(page, '支払い：材料原価').inputValue(), '250', '材料原価（前の値に戻る）');
  eq(await jcos(page), before, 'JCOS に戻したあとの収支');
});

add('J3', 'レイアウトで椅子・テーブルを増やしても、JCOS 案件の粗利は変わらない（汎用の案件では、備品費のぶん利益が変わる）', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await page.getByRole('button', { name: '椅子（制作席）を増やす' }).click();
  eq(await headProfit(page), '利益 ¥66,350', '汎用: 椅子を 1 脚増やすと、利益が 500 円下がる');
  await sheet(page, '基本情報');
  await toJcos(page);
  const g0 = await headProfit(page);
  eq(g0, `粗利（管理上） ¥${J0.gross.toLocaleString('ja-JP')}`, 'JCOS: 椅子を増やした状態でも、粗利は条件どおり');
  await sheet(page, 'レイアウト');
  await page.getByRole('button', { name: '椅子（制作席）を増やす' }).click();
  await page.getByRole('button', { name: 'テーブル 150×60を増やす' }).click();
  await page.getByRole('button', { name: '登録スペース（パーテーション区画）を増やす' }).click();
  await page.getByRole('button', { name: '椅子（その他）を減らす' }).click();
  eq(await headProfit(page), g0, 'JCOS: パーツを増減したあとの粗利');
  const j = await jcos(page);
  eq([j.billing, j.cost, j.gross], [J0.billing, J0.cost, J0.gross], 'JCOS: 請求・実費・粗利');
});

add('J4', '請求する日と、アルバイトが稼働する日は、別々に変えられる（請求対象日数とアルバイト稼働日数を混同しない）', async ({ page }) => {
  await setup(page);
  await toJcos(page);
  await sheet(page, '試算');
  await dayRow(page, D[2]).locator('input[type=checkbox]').uncheck();                          // 11/15 は請求しない
  let j = await jcos(page);
  eq([j.billing, j.cost], [BILL_DAY * 4, J0.cost], '請求しない日を作ると、請求だけが 1 日ぶん減る（実費は同じ）');
  await dayRow(page, D[0]).getByRole('button', { name: /アルバイトを減らす/ }).click();          // 11/13 はアルバイトなし
  await dayRow(page, D[1]).getByRole('button', { name: /アルバイトを増やす/ }).click();          // 11/14 は 2 人
  await dayRow(page, D[1]).getByRole('button', { name: /アルバイトを増やす/ }).click();          // 11/14 は 3 人
  j = await jcos(page);
  const partDays = 0 + 3 + 1 + 1 + 1;
  eq([j.billing, j.cost], [BILL_DAY * 4, PART * partDays + PLANNED * UNIT + OTHER], 'アルバイトの人数を変えると、実費だけが変わる（請求は同じ）');
  const cards = (await page.locator('.cards').innerText()).replace(/\s+/g, ' ');
  ok(cards.includes('請求 4 日／会期 5 日') && cards.includes(`アルバイト ${partDays} 人日`), `日数の表示: ${cards}`);
  // 日別の粗利: 11/13 ＝ 請求 40,000 − アルバイト 0 − 材料 60×220 ／ 11/15 ＝ 請求 0 − 15,000 − 13,200
  const gross = async (d) => yenNum((await dayRow(page, d).locator('td[data-label="粗利"]').innerText()).split(/\s/)[0]);
  eq([await gross(D[0]), await gross(D[1]), await gross(D[2])], [BILL_DAY - 60 * UNIT, BILL_DAY - 3 * PART - 60 * UNIT, -PART - 60 * UNIT], '日別の粗利');
  // 再読み込みしても残る
  await page.reload();
  await openProject(page);
  eq(await jcos(page), j, '再読み込み後');
});

add('J5', '実績個数を入れた日は実績、入れていない日は予定で計算する。予定だけの粗利は別に出る。消すと予定に戻る', async ({ page }) => {
  await setup(page);
  await toJcos(page);
  await sheet(page, '試算');
  const manual = (d) => dayRow(page, d).locator('input[aria-label*="実績個数"]');
  await manual(D[0]).fill('80');
  await manual(D[1]).fill('40');
  let j = await jcos(page);
  const count = 80 + 40 + 60 * 3;
  eq([j.basis, j.actual, j.cost, j.gross], ['mixed', 120, PART * DAYS + count * UNIT + OTHER, J0.billing - (PART * DAYS + count * UNIT + OTHER)], '実績 2 日 ＋ 予定 3 日');
  eq(j.plannedGross, J0.gross, '予定だけで計算した粗利は、実績を入れても変わらない');
  eq([await dayRow(page, D[0]).getAttribute('data-basis'), await dayRow(page, D[2]).getAttribute('data-basis')], ['actual', 'planned'], '日ごとの計算のもと');
  ok((await dayRow(page, D[0]).locator('td[data-label="材料原価"]').innerText()).replace(/\s+/g, ' ').includes(`超過 ¥${(80 * UNIT - 10000).toLocaleString('ja-JP')}`), '11/13 の材料費の超過（80 個 × 220 − 10,000 ＝ 7,600）');
  ok(!(await dayRow(page, D[1]).locator('td[data-label="材料原価"]').innerText()).includes('超過'), '11/14（40 個＝8,800 円）は超過なし');
  ok((await page.locator('[data-testid="jcos-basis"]').innerText()).includes('実績 2 日分（120 個）＋ 残り 3 日は予定個数で計算'), `計算のもとの表示: ${await page.locator('[data-testid="jcos-basis"]').innerText()}`);
  // 0 個も実績（未入力とは区別する）
  await manual(D[2]).fill('0');
  j = await jcos(page);
  eq([j.actual, j.basis, j.cost], [120, 'mixed', PART * DAYS + (80 + 40 + 0 + 120) * UNIT + OTHER], '0 個の実績');
  // 消すと予定に戻る
  for (const d of [D[0], D[1], D[2]]) await manual(d).fill('');
  j = await jcos(page);
  eq([j.basis, j.actual, j.gross], ['planned', 0, J0.gross], '実績を消したあと');
});

add('J6', '単価・追加の請求（予備費）・その他実費は、案件ごとに変えられ、収支に反映される', async ({ page }) => {
  await setup(page);
  await toJcos(page);
  await kv(page, '請求：人件費').fill('35000');
  await kv(page, '請求：材料費').fill('12000');
  await kv(page, '支払い：アルバイト代').fill('16000');
  await kv(page, '支払い：材料原価').fill('250');
  await page.getByRole('button', { name: '＋ 請求を追加' }).click();
  const extra = page.locator('h3:has-text("追加の請求") + .grid-wrap');
  await extra.locator('[data-c="name"]').fill('予備費');
  await extra.locator('[data-c="amount"]').fill('20000');
  const other = page.locator('h3:has-text("その他実費") + .grid-wrap');
  await other.getByRole('button', { name: '＋ 費目を追加' }).click();
  await other.locator('[data-c="name"]').last().fill('追加レンタル（椅子）');
  await other.locator('[data-c="amount"]').last().fill('8000');
  const j = await jcos(page);
  const billing = (35000 + 12000) * DAYS + 20000;
  const cost = 16000 * DAYS + PLANNED * 250 + OTHER + 8000;
  eq([j.billing, j.cost, j.gross], [billing, cost, billing - cost], '変更後の請求・実費・粗利');
  // ほかの案件（デモ）には影響しない
  await back(page);
  const demo = (await page.locator('.grid tbody tr', { hasText: '12/5' }).innerText()).replace(/\s+/g, ' ');
  ok(demo.includes('¥11,260') && !demo.includes('（粗利）'), `デモ案件（汎用）の行: ${demo}`);
});

add('J7', 'JCOS 案件を複製すると、条件（単価・追加の請求）は引き継ぎ、実績と日ごとの設定は引き継がない', async ({ page }) => {
  await setup(page);
  await toJcos(page);
  await kv(page, '支払い：材料原価').fill('250');
  await sheet(page, '試算');
  await dayRow(page, D[0]).locator('input[aria-label*="実績個数"]').fill('99');
  await dayRow(page, D[1]).locator('input[type=checkbox]').uncheck();
  await back(page);
  await page.locator('.grid tbody tr', { hasText: '11/13' }).getByRole('button', { name: '複製', exact: true }).click();
  await page.locator('.grid tbody tr', { hasText: 'ikyu（コピー）' }).getByRole('button', { name: '開く', exact: true }).click();
  await page.waitForSelector('.sheettabs');
  eq(await kv(page, '支払い：材料原価').inputValue(), '250', '複製先の材料原価');
  const j = await jcos(page);
  eq([j.basis, j.actual, j.billing, j.cost], ['planned', 0, J0.billing, PLANNED * 250 + OTHER], '複製先の収支（実績なし・全日請求・アルバイトの配置なし＝日ごとの設定は引き継がない）');
  eq(await page.locator('[data-testid="jcos-nostaff"]').count(), 1, '複製先は、アルバイトを配置していない状態から始まる');
});

add('J9', '材料原価は、内容ごとに変えられる（220 円は標準の初期値。変えた内容にだけ効き、空欄に戻すと標準に戻る）。内容の分からない個数（手入力の実績）は、標準で計算する', async ({ page }) => {
  await setup(page);
  await toJcos(page);
  await sheet(page, '試算');
  const rows = page.locator('[data-testid="jcos-content"]');
  const cells = async () => (await rows.evaluateAll((els) => els.map((e) => [e.getAttribute('data-custom'), ...[...e.querySelectorAll('td')].map((td) => (td.querySelector('input')?.value ?? td.innerText).replace(/\s+/g, ' ').trim())])));
  // サンプルの実施コンテンツは「フラワーボトル」（予定 300 個）。指定が無いので、標準（220 円）で計算している
  eq(await cells(), [['0', 'フラワーボトル', '予定 300', '', '¥66,000']], '内訳（指定なし）');
  eq(await rows.first().locator('input').getAttribute('placeholder'), '標準 220', '空欄のときの表示');
  // フラワーボトルの原価を 250 円にすると、その分だけ実費が増える（請求・アルバイト代は変わらない）
  await rows.first().locator('input').fill('250');
  let j = await jcos(page);
  eq([j.billing, j.cost], [J0.billing, J0.cost + PLANNED * 30], '内容の原価を変えたあとの請求・実費');
  eq(await cells(), [['1', 'フラワーボトル', '予定 300', '250', '¥75,000']], '内訳（250 円）');
  // 手入力の実績（内容が分からない個数）は、標準の原価で計算する（内訳には「内容の指定なし」として出る）
  await dayRow(page, D[0]).locator('input[aria-label*="実績個数"]').fill('80');
  j = await jcos(page);
  eq(j.cost, PART * DAYS + 80 * UNIT + 240 * 250 + OTHER, '実績 80 個（標準 220 円）＋ 予定 240 個（フラワーボトル 250 円）');
  eq(await cells(), [['1', 'フラワーボトル', '予定 240', '250', '¥60,000'], ['0', '内容の指定なし', '実績 80', '¥220（標準）', '¥17,600']], '内訳（実績と予定）');
  ok((await page.locator('.jcos__summary').innerText()).replace(/\s+/g, ' ').includes('内容ごとの原価 × 個数'), '計算式の表示（原価が内容ごとに違うとき）');
  // 標準（基本情報）を変えても、原価を決めてある内容には効かない
  await sheet(page, '基本情報');
  eq(await kv(page, '支払い：材料原価').inputValue(), '220', '標準は、内容ごとの指定では変わらない');
  await kv(page, '支払い：材料原価').fill('200');
  j = await jcos(page);
  eq(j.cost, PART * DAYS + 80 * 200 + 240 * 250 + OTHER, '標準を 200 円にしたあと');
  // 再読み込みしても残る。空欄に戻すと、標準に戻る
  await page.reload();
  await openProject(page);
  eq((await jcos(page)).cost, j.cost, '再読み込み後');
  await rows.first().locator('input').fill('');
  j = await jcos(page);
  eq(j.cost, PART * DAYS + (80 + 240) * 200 + OTHER, '指定を外したあと（どちらも標準 200 円）');
  eq((await cells()).map((r) => r[0]), ['0', '0'], '指定の印');
});

add('J8', 'ログインしていないときは、日報の同期のボタンを出さず、手入力できることを案内する', async ({ page }) => {
  await setup(page);
  await toJcos(page);
  const bar = page.locator('[data-testid="report-bar"]');
  ok((await bar.innerText()).includes('実績個数は、試算の「日別」の表に手入力もできます'), `案内: ${await bar.innerText()}`);
  eq(await page.locator('[data-testid="report-sync"]').count(), 0, '同期のボタン');
});

// U. 図の近くの「元に戻す」 ─────────────────────────────────────
add('U1', '図を操作している位置から、すぐに元に戻せる（上部のツールバーが見えていないとき、右下に「元に戻す」が出る。下のタブとは重ならない）', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const fab = page.locator('[data-testid="undo-fab"] button');
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(250);
  eq(await page.locator('[data-testid="undo-fab"]').count(), 0, '上部のツールバーが見えている間は、出さない');
  const label = page.locator('svg.layout-svg tspan', { hasText: /^商談席1$/ });
  await label.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await fab.waitFor();
  ok(await fab.isDisabled(), 'まだ何も変えていないので、押せない状態のはずです');
  // 下のシートタブ・画面の端と重ならない
  const f = await fab.boundingBox(), t = await page.locator('.sheettabs').boundingBox(), v = page.viewportSize();
  ok(f.y + f.height <= t.y, `「元に戻す」が下のタブと重なっています（ボタンの下端 ${Math.round(f.y + f.height)} ／ タブの上端 ${Math.round(t.y)}）`);
  ok(f.x >= 0 && f.x + f.width <= v.width && f.height >= 44, '「元に戻す」が画面からはみ出している、または小さすぎます');
  // タッチでパーツを動かして、その場で元に戻す
  const pos = async () => { const s = await page.locator('svg.layout-svg').boundingBox(); const b = await label.boundingBox(); return [Math.round(b.x - s.x), Math.round(b.y - s.y)]; };
  const p0 = await pos();
  const b = await label.boundingBox();
  const cdp = await page.context().newCDPSession(page);
  const touch = (kind, x, y) => cdp.send('Input.dispatchTouchEvent', { type: kind, touchPoints: kind === 'touchEnd' ? [] : [{ x, y }] });
  await touch('touchStart', b.x + 3, b.y + 3);
  for (let i = 1; i <= 8; i++) { await touch('touchMove', b.x + 3 + i * 4, b.y + 3 + i * 3); await sleep(16); }
  await touch('touchEnd');
  const p1 = await until(pos, (p) => Math.abs(p[0] - p0[0]) > 10);
  ok(Math.abs(p1[0] - p0[0]) > 10, `タッチのドラッグでパーツが動いていません（${p0} → ${p1}）`);
  const y0 = await page.evaluate(() => window.scrollY);
  const top0 = (await page.locator('svg.layout-svg').boundingBox()).y;
  ok(await fab.isEnabled(), '変更したあとは、押せるはずです');
  // 指を離してからボタンに触れるまでの間（人の操作では 0.2 秒以上あく）。間を置かずに触れると、ブラウザが「なぞった勢いを止めるタップ」と
  // みなして、押したことにならない（Chromium の模擬タッチで確認。0.05 秒あければ押せる）
  await sleep(200);
  const fb = await fab.boundingBox();
  await page.touchscreen.tap(fb.x + fb.width / 2, fb.y + fb.height / 2);
  eq(await until(pos, (p) => p[0] === p0[0] && p[1] === p0[1]), p0, '「元に戻す」を押したあとの位置');
  ok(Math.abs((await page.evaluate(() => window.scrollY)) - y0) < 5, '「元に戻す」を押しても、画面の位置は動かない（上までスクロールしない）');
  ok(Math.abs((await page.locator('svg.layout-svg').boundingBox()).y - top0) < 2, '「元に戻す」を押しても、図は画面の中で上下に動かない');
  // 「選択中のパーツ」は図の下にある（パーツを選んでも、図が押し下げられない）
  const figure = await page.locator('.editor__canvas').boundingBox(), selPanel = await page.locator('.panel--sel').boundingBox();
  ok(selPanel.y >= figure.y + figure.height - 1, '狭い画面では、「選択中のパーツ」の欄は図の下に置くはずです');
  ok(await fab.isDisabled(), '戻しきったので、押せない状態に戻るはずです');
}, phone);

add('U2', '会場の雛形の編集でも、図の近くで元に戻せる（下のタブが無い画面では、画面の下端に出る）', async ({ page }) => {
  await loadSample(page);
  await tab(page, '会場');
  await page.getByRole('button', { name: '雛形を編集' }).click();
  await page.getByRole('button', { name: '＋ 通路' }).click();
  const n = () => page.locator('.editor__envgrid tbody tr').count();
  const before = await n();
  await page.locator('svg.layout-svg').evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const fab = page.locator('[data-testid="undo-fab"] button');
  await fab.waitFor();
  const f = await fab.boundingBox();
  await page.touchscreen.tap(f.x + f.width / 2, f.y + f.height / 2);
  eq(await until(n, (c) => c === before - 1), before - 1, '元に戻したあとの、周辺環境の数');
}, phone);

// F. 保存 ────────────────────────────────────────────────
/** 保存用に作られた URL（blob:）を記録する */
const TRACK_BLOBS = () => {
  window.__blobs = [];
  const make = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (b) => { const u = make(b); window.__blobs.push({ url: u, type: b.type, size: b.size, at: Date.now() }); return u; };
};
/** 保存用の URL が、まだ読めるか */
const alive = (page, type) => page.evaluate(async (type) => {
  const b = window.__blobs.filter((x) => x.type === type).pop();
  if (!b) return 'URL が作られていません';
  try { const r = await fetch(b.url); return r.ok ? (await r.blob()).size === b.size : false; } catch { return false; }
}, type);
async function saved(dl) {
  const chunks = [];
  for await (const c of await dl.createReadStream()) chunks.push(c);
  return Buffer.concat(chunks);
}

add('F1', 'JSON バックアップを保存できる。保存用の URL は、3 秒たっても破棄されていない（以前は 1 秒で破棄していた）', async ({ page }) => {
  await loadSample(page);
  await tab(page, 'データ');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'バックアップを保存（JSON）' }).click()]);
  ok(/^workshop-planner-backup-この端末-\d{4}-\d{2}-\d{2}\.json$/.test(dl.suggestedFilename()), `保存名: ${dl.suggestedFilename()}`);
  const json = JSON.parse((await saved(dl)).toString('utf8'));
  eq([json.projects.length, json.venues.length, json.staff.length], [2, 1, 3], 'バックアップの中身（案件・会場・スタッフの数）');
  await sleep(3000);
  eq(await alive(page, 'application/json'), true, '3 秒後に、保存用の URL を読めるか');
}, { ...phone, init: TRACK_BLOBS });

add('F2', '配置図の PDF を保存できる。保存用の URL は、3 秒たっても破棄されていない', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /PDF ダウンロード/ }).click()]);
  eq(dl.suggestedFilename(), 'ikyu_ラソラ札幌_20261113_イベント配置図_V1.pdf', '保存名');
  const bytes = await saved(dl);
  ok(bytes.subarray(0, 5).toString() === '%PDF-' && bytes.length > 50000, `PDF の中身（${bytes.length} バイト）`);
  await page.waitForFunction(() => !document.querySelector('.toolbar button.primary')?.disabled);
  await sleep(3000);
  eq(await alive(page, 'application/pdf'), true, '3 秒後に、保存用の URL を読めるか');
  ok((await page.locator('[data-testid="version-state"]').getAttribute('data-status')) === 'issued', '出力後は「出力済み」になる');
}, { ...phone, init: TRACK_BLOBS });

add('F3', 'JCOS の条件・手入力の実績を含むバックアップを復元すると、同じ収支に戻る', async ({ page }) => {
  await setup(page);
  await toJcos(page);
  await sheet(page, '試算');
  await dayRow(page, D[0]).locator('input[aria-label*="実績個数"]').fill('77');
  const before = await jcos(page);
  await tab(page, 'データ');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'バックアップを保存（JSON）' }).click()]);
  const file = await saved(dl);
  await page.getByRole('button', { name: 'サンプルデータを読み込む' }).click();     // いったんサンプルで上書き（JCOS の設定が消える）
  await openProject(page);
  eq(await headProfit(page), '利益 ¥66,850', '上書き後は汎用');
  await tab(page, 'データ');
  await page.locator('input[type=file]').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: file });
  await page.waitForSelector('text=案件一覧');
  await openProject(page);
  eq(await jcos(page), before, '復元後の収支');
});

add('J10', 'JCOS 案件の一覧: アルバイトを配置していない間は、粗利のセルに注意の印（アルバイト代 0 円で計算）が出る。配置すると消える。汎用の案件には出ない', async ({ page }) => {
  await setup(page);
  await toJcosBare(page);
  await back(page);
  const cell = () => page.locator('.grid tbody tr', { hasText: '11/13' }).locator('td.is-warn');
  eq(await cell().count(), 1, '注意の印の付いたセル（1 つ＝粗利）');
  ok((await cell().getAttribute('title')).includes('アルバイト代を 0 円で計算しています') && (await cell().innerText()).includes('（粗利）'), `注意の内容: ${await cell().getAttribute('title')}`);
  eq(await page.locator('.grid tbody tr', { hasText: 'デモ' }).locator('td.is-warn').count(), 0, '汎用の案件（デモ）には、付かない');
  // 1 日でも配置を入れると、消える
  await openProject(page);
  await sheet(page, '試算');
  await page.locator('[data-testid="jcos-staff-all"]').click();
  await back(page);
  eq(await cell().count(), 0, '配置したあとの、注意の印');
});

add('J11', 'スマホ幅の案件一覧: アルバイトを配置していない JCOS 案件のカードに「アルバイト代 0 円で計算」と出る', async ({ page }) => {
  await setup(page);
  await toJcosBare(page);
  await back(page);
  const card = page.locator('[data-testid="project-card"]', { hasText: '11/13' });
  ok((await card.locator('[data-testid="pcard-nostaff"]').innerText()).includes('アルバイト代 0 円で計算'), 'カードの注意');
  eq(await page.locator('[data-testid="project-card"]', { hasText: 'デモ' }).locator('[data-testid="pcard-nostaff"]').count(), 0, '汎用の案件のカードには、出ない');
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), '画面が横にはみ出さないこと');
}, { phone: true });

// S. 一覧に出す「状態」（会期中は「開催中」。保存してある状態は変えない） ─────────────────
/** 端末の日付を決めて、読み込み直す（「今日」に依る表示を確かめるため。時計は進めず、日付だけを固定する） */
async function onDay(page, ymd, hm = '12:00') {
  await page.clock.setFixedTime(new Date(`${ymd}T${hm}:00+09:00`));
  await page.reload();
  await page.waitForSelector('text=案件一覧');
}
const listStatus = (page, what = '11/13') => page.locator('.grid tbody tr', { hasText: what }).innerText().then((t) => ['開催中', '計画中', '確定', '実施済', '中止'].filter((x) => t.includes(x)));
async function setStatus(page, value) {
  await openProject(page);
  await page.locator('table.kv tr', { hasText: '状態' }).locator('select').selectOption({ label: value });
  await back(page);
}
add('S1', '一覧の「状態」: 「確定」の案件は、会期中だけ「開催中」と出る（会期の前・あとは「確定」のまま。保存してある状態は変えない）。「計画中」「中止」・手で決めた「実施済」は、会期中でも、そのまま', async ({ page }) => {
  await loadSample(page);                       // サンプルの案件（11/13〜11/17）は「計画中」
  await onDay(page, '2026-11-14');
  eq(await listStatus(page), ['計画中'], '計画中の案件（会期中）');
  await setStatus(page, '確定');
  eq(await listStatus(page), ['開催中'], '確定の案件（会期中）');
  // 案件の画面では、保存してある状態（確定）のままで、一覧での表示の理由を添える
  await openProject(page);
  eq(await page.locator('table.kv tr', { hasText: '状態' }).locator('select').inputValue(), '確定', '保存してある状態');
  ok((await page.locator('[data-testid="status-shown"]').innerText()).includes('会期中のため「開催中」と表示しています'), '表示の理由');
  await back(page);
  await onDay(page, '2026-11-12');
  eq(await listStatus(page), ['確定'], '確定の案件（会期の前＝開催予定）');
  await onDay(page, '2026-11-17');
  eq(await listStatus(page), ['開催中'], '確定の案件（会期の最終日）');
  await onDay(page, '2026-11-18');
  eq(await listStatus(page), ['確定'], '確定の案件（会期のあと＝過去。実施済にするのは、利用者）');
  // 日付の変わり目（日本時間の深夜・早朝）でも、端末の日付で決まる（世界標準時の日付に、ずれない）
  await onDay(page, '2026-11-12', '23:30');
  eq(await listStatus(page), ['確定'], '会期の前日の 23:30');
  await onDay(page, '2026-11-13', '00:30');
  eq(await listStatus(page), ['開催中'], '会期の初日の 0:30');
  await onDay(page, '2026-11-17', '23:30');
  eq(await listStatus(page), ['開催中'], '会期の最終日の 23:30');
  await onDay(page, '2026-11-18', '00:30');
  eq(await listStatus(page), ['確定'], '会期の翌日の 0:30');
  // 手で決めた「実施済」「中止」は、会期中でも、そのまま
  await onDay(page, '2026-11-14');
  await setStatus(page, '実施済');
  eq(await listStatus(page), ['実施済'], '手で「実施済」にした案件（会期中）');
  await openProject(page);
  eq(await page.locator('[data-testid="status-shown"]').count(), 0, '表示が同じときは、理由を出さない');
  await back(page);
  await setStatus(page, '中止');
  eq(await listStatus(page), ['中止'], '中止の案件（会期中）');
});

// Z. 図の拡大表示と、選んだものへの操作（Version 6.1。iPhone 相当の幅・タッチ）
const vbOf = (page) => page.evaluate(() => { const b = document.querySelector('svg.layout-svg').viewBox.baseVal; return [b.x, b.y, b.width, b.height]; });
const zoomPct = (page) => page.locator('[data-testid="zoom-pct"]').innerText();
const scrollYOf = (page) => page.evaluate(() => Math.round(window.scrollY));
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const figure = (page) => page.locator('svg.layout-svg');
/** 図を、画面の中ほどに出す（画面上部の固定の見出し・下のタブに隠れないように） */
const showFigure = (page) => figure(page).evaluate((el) => el.scrollIntoView({ block: 'center' }));
/** 図の中で、何も置かれていない（背景を押せる）画面上の点。固定の見出し・下のタブに隠れていない所から探す */
const bgPoint = (page) => page.evaluate(() => {
  const svg = document.querySelector('svg.layout-svg');
  const r = svg.getBoundingClientRect();
  const top = Math.max(r.top, 120), bottom = Math.min(r.bottom, window.innerHeight - 100);
  for (let j = 1; j < 12; j++) for (let i = 1; i < 12; i++) {
    const x = r.left + (r.width * i) / 12, y = top + ((bottom - top) * j) / 12;
    const el = document.elementFromPoint(x, y);
    if (el && el.tagName === 'rect' && el.parentNode === svg && el.getAttribute('fill') === '#faf9f6') return { x, y };
  }
  return null;
});
/**
 * 図の中の、画面上の点を探す。kind: 'other' ＝背景の四角でも、動かせるものでもない所（タイトル・未確認事項の枠など）／'movable' ＝動かせるもの（パーツ・周辺環境）の上
 */
const figurePoint = (page, kind) => page.evaluate((k) => {
  const svg = document.querySelector('svg.layout-svg');
  const r = svg.getBoundingClientRect();
  const top = Math.max(r.top, 120), bottom = Math.min(r.bottom, window.innerHeight - 100);
  for (let j = 1; j < 24; j++) for (let i = 2; i < 23; i++) {
    const x = r.left + (r.width * i) / 24, y = top + ((bottom - top) * j) / 24;
    const el = document.elementFromPoint(x, y);
    if (!el || el === svg || !svg.contains(el)) continue;
    const bg = el.tagName === 'rect' && el.parentNode === svg && el.getAttribute('fill') === '#faf9f6';
    const movable = !!el.closest('g[style*="cursor"]');
    if (k === 'other' ? !bg && !movable : movable) return { x, y };
  }
  return null;
}, kind);
const undoDisabled = (page) => page.getByRole('button', { name: /元に戻す/ }).first().isDisabled();
/** 指の操作（1 本でなぞる・2 本で広げる／狭める）を、ブラウザのタッチの入力として送る */
async function touches(page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((p, i) => ({ x: p.x, y: p.y, id: p.id ?? i })) });
  return {
    /**
     * 指の合図を、そのまま送る（指を 1 本ずつ置く・途中で増やす・1 本だけ離す、など）。
     * touchStart・touchMove の pts は、いま触れている指すべて（id で、どの指かを決める。省くと、並び順）。
     * touchEnd の pts は、離す指（空なら、すべての指を離す）
     */
    raw: send,
    async drag(from, dx, dy, steps = 8) {
      await send('touchStart', [from]);
      for (let i = 1; i <= steps; i++) { await send('touchMove', [{ x: from.x + (dx * i) / steps, y: from.y + (dy * i) / steps }]); await sleep(16); }
      await send('touchEnd', []);
      await sleep(120);
    },
    /** 2 本の指を、c の左右に d0 ずつ離して置き、d1 まで広げる（狭める） */
    async pinch(c, d0, d1, steps = 10) {
      const at = (d) => [{ x: c.x - d, y: c.y }, { x: c.x + d, y: c.y }];
      await send('touchStart', at(d0));
      for (let i = 1; i <= steps; i++) { await send('touchMove', at(d0 + ((d1 - d0) * i) / steps)); await sleep(16); }
      await send('touchEnd', []);
      await sleep(120);
    },
  };
}
const zoomIn = (page) => page.getByRole('button', { name: '図を拡大' });
/** 「拡大」を 2 回押して、225% にする（1 回ごとに、倍率が変わったことを確かめてから、次を押す） */
async function zoomTo225(page) {
  for (const want of ['150%', '225%']) {
    await sleep(350);                 // 続けて触れるまでの間（人の操作では 0.3 秒以上あく。U1 の注記と同じ）
    await tapOn(page, zoomIn(page));
    eq(await until(() => zoomPct(page), (s) => s === want), want, '「拡大」を押したあとの倍率');
  }
}
const selPanel = (page) => page.locator('.panel--sel');
/** 「選択中」の欄の、位置と大きさ [X, Y, 幅, 奥行] */
const posOf = async (page) => { const m = /位置 X (-?\d+) \/ Y (-?\d+)・([\d.]+)×([\d.]+)cm/.exec(await selPanel(page).innerText()); return m ? m.slice(1).map(Number) : null; };
/** 図の近くの「元に戻す」（上部のツールバーが見えていないときに出る）。無ければ、ツールバーのもの */
async function undoTap(page) {
  const fab = page.locator('[data-testid="undo-fab"] button');
  if (await fab.count()) { await sleep(200); const b = await fab.boundingBox(); await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); } else await page.getByRole('button', { name: /元に戻す/ }).first().click();
  await sleep(120);
}
const countOf = async (page, id) => Number(await page.locator(`[data-testid="count-${id}"]`).innerText());
const figureTexts = (page) => page.locator('svg.layout-svg text').allTextContents();

add('Z1', '図を拡大・縮小できる（＋／−／全体）。拡大しても、画面の図の大きさは変わらず、ページは横にはみ出さない。拡大中に出力した画像も、図の全体', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await showFigure(page);
  const vb0 = await vbOf(page);
  const box0 = await figure(page).boundingBox();
  eq(await zoomPct(page), '100%', '初めの倍率');
  ok(await page.getByRole('button', { name: '図を縮小' }).isDisabled(), '全体表示のときは、「縮小」を押せないはずです');
  // 「選択を拡大」は、選んでいないときも出ている（押せないだけ）。選ぶたびに、帯の高さが変わって、図が上下に動かないように
  ok(await page.locator('[data-testid="zoom-fit"]').isDisabled(), '何も選んでいないときは、「選択を拡大」を押せないはずです');
  eq(await figure(page).getAttribute('data-fullbox'), null, '全体表示のときは、図に余分な属性を付けない');
  for (const name of ['図を拡大', '図を縮小']) {
    const b = await page.getByRole('button', { name }).boundingBox();
    ok(b.height >= 44 && b.width >= 44, `「${name}」が、指で押すには小さすぎます（${Math.round(b.width)}×${Math.round(b.height)}）`);
  }
  await tapOn(page, zoomIn(page));
  eq(await until(() => zoomPct(page), (t) => t === '150%'), '150%', '1 回押したあとの倍率');
  const vb1 = await vbOf(page);
  ok(near(vb1[2], vb0[2] / 1.5, 0.5) && near(vb1[3], vb0[3] / 1.5, 0.5), `見えている範囲の大きさ（${vb1} ／ 全体 ${vb0}）`);
  ok(near(vb1[0] + vb1[2] / 2, vb0[0] + vb0[2] / 2, 0.5) && near(vb1[1] + vb1[3] / 2, vb0[1] + vb0[3] / 2, 0.5), 'ボタンでの拡大は、見えている範囲の中心で行う');
  const box1 = await figure(page).boundingBox();
  ok(near(box1.width, box0.width, 1) && near(box1.height, box0.height, 1), `拡大で、画面の図の大きさが変わった（${box0.width}×${box0.height} → ${box1.width}×${box1.height}）`);
  eq(await overflowX(page), 0, 'ページの横のはみ出し');
  await tapOn(page, zoomIn(page));
  eq(await until(() => zoomPct(page), (t) => t === '225%'), '225%', '2 回押したあとの倍率');
  // 拡大中に出力しても、図の全体が画像になる（全体表示で出力したものと、同じ大きさ。画像にする SVG の範囲も、全体）
  const pngSize = async () => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-testid="export-png"]').click()]);
    const b = await saved(dl);
    await page.waitForFunction(() => !document.querySelector('.toolbar button.primary')?.disabled);
    return [b.readUInt32BE(16), b.readUInt32BE(20)];
  };
  /** アプリが、画像にするために作った SVG（最後のもの）の viewBox */
  const exportedBox = async () => {
    const t = await until(() => page.evaluate(() => window.__svgs.at(-1)), (x) => !!x);
    return /viewBox="([^"]+)"/.exec(t)[1].split(/\s+/).map(Number);
  };
  const zoomed = await pngSize();
  eq(await zoomPct(page), '225%', '出力しても、拡大の状態は変わらない');
  ok((await vbOf(page))[2] < vb0[2] / 2, '前提: 画面は、拡大した範囲を見せている');
  eq(await exportedBox(), vb0, '拡大中に出力した画像の範囲（見えている範囲ではなく、図の全体）');
  await tapOn(page, page.locator('[data-testid="zoom-reset"]'));
  eq(await until(() => zoomPct(page), (t) => t === '100%'), '100%', '「全体」を押したあとの倍率');
  eq(await vbOf(page), vb0, '全体表示に戻ったときの範囲');
  eq(await pngSize(), zoomed, '拡大中に出力した画像の大きさ（全体表示で出力したものと同じ）');
  ok(zoomed[0] === 3000 && near(zoomed[1] / zoomed[0], (vb0[3] + vb0[2] * 0.04) / (vb0[2] * 1.04), 0.01), `画像の縦横比が、図の全体と合わない（${zoomed} ／ 図 ${vb0}）`);
  eq(await exportedBox(), vb0, '全体表示で出力した画像の範囲');
  // 拡大・縮小は、図の内容ではない: 出力済みの版は、拡大しても「出力済み」のまま（版が進まない）
  const status = () => page.locator('[data-testid="version-state"]').getAttribute('data-status');
  eq(await status(), 'issued', '出力したあとの版の状態');
  await tapOn(page, zoomIn(page));
  eq(await until(() => zoomPct(page), (t) => t === '150%'), '150%', 'もう一度、拡大');
  eq(await status(), 'issued', '拡大したあとの版の状態（変わらない）');
}, { ...phone, init: () => {
  // 画像にする前の SVG（アプリが画像化に使った文字列）を覚えておく
  window.__svgs = [];
  const orig = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (b) => { if (b instanceof Blob && b.type === 'image/svg+xml') b.text().then((t) => window.__svgs.push(t)); return orig(b); };
} });

add('Z2', '図の何もない所を指でなぞる: 拡大していなければ、ページがスクロールする。拡大中は、表示が動き（ページは動かない）、端まで動かしきった残りだけが、ページのスクロールになる', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await showFigure(page);
  const t = await touches(page);
  const vb0 = await vbOf(page);
  // 拡大していない: 図の上をなぞっても、ページを送れる
  let p = await bgPoint(page);
  ok(p, '前提: 図の中に、何も置かれていない所がある');
  let y0 = await scrollYOf(page);
  await t.drag(p, 0, -120);
  const y1 = await until(() => scrollYOf(page), (y) => y > y0 + 60);
  ok(y1 > y0 + 60, `拡大していないときに、図の上をなぞっても、ページが動かない（${y0} → ${y1}）`);
  eq(await vbOf(page), vb0, '拡大していないときは、表示の範囲は変わらない');
  // 拡大中: 横になぞると、表示が動く。ページは動かない
  await zoomTo225(page);
  await showFigure(page);
  p = await bgPoint(page);
  ok(p, '前提: 拡大した図の中に、何も置かれていない所がある');
  const a = await vbOf(page);
  const box = await figure(page).boundingBox();
  const cmPerPx = a[2] / box.width;
  y0 = await scrollYOf(page);
  await t.drag(p, -40, 0);
  const b = await until(() => vbOf(page), (v) => v[0] > a[0] + 1);
  ok(near(b[0] - a[0], 40 * cmPerPx, 40 * cmPerPx * 0.2 + 2) && near(b[1], a[1], 0.5), `横になぞったあとの表示（${a} → ${b}。期待する移動 ${Math.round(40 * cmPerPx)}cm）`);
  ok(near(await scrollYOf(page), y0, 2), '横になぞっても、ページは動かない');
  // 縦になぞる: 表示が動く間は、ページは動かない
  p = await bgPoint(page);
  await t.drag(p, 0, -30);
  const c = await until(() => vbOf(page), (v) => v[1] > b[1] + 1);
  ok(near(c[1] - b[1], 30 * cmPerPx, 30 * cmPerPx * 0.2 + 2), `縦になぞったあとの表示（${b} → ${c}）`);
  ok(near(await scrollYOf(page), y0, 2), '表示が動いている間は、ページは動かない');
  // 下の端まで動かしきると、残りがページのスクロールになる
  const bottom = vb0[1] + vb0[3];
  for (let i = 0; i < 12; i++) {
    const v = await vbOf(page);
    if (near(v[1] + v[3], bottom, 0.5)) break;
    await showFigure(page);
    p = await bgPoint(page);
    ok(p, '何も置かれていない所が見つからない');
    await t.drag(p, 0, -140);
  }
  const end = await vbOf(page);
  ok(near(end[1] + end[3], bottom, 0.5), `表示が、下の端まで動かない（${end} ／ 下端 ${bottom}）`);
  await showFigure(page);
  p = await bgPoint(page);
  y0 = await scrollYOf(page);
  await t.drag(p, 0, -120);
  const y2 = await until(() => scrollYOf(page), (y) => y > y0 + 60);
  ok(y2 > y0 + 60, `端まで動かしきったあとは、ページがスクロールするはずです（${y0} → ${y2}）`);
  eq(await vbOf(page), end, '端では、表示はそれ以上動かない');
}, phone);

add('Z3', '2 本の指で広げると、図が拡大する（ページ全体は拡大されない・パーツは動かない）。狭めると、全体表示に戻る', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await showFigure(page);
  const t = await touches(page);
  const vb0 = await vbOf(page);
  const box = await figure(page).boundingBox();
  const c = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await t.pinch(c, 30, 90);                                    // 指の間隔を 3 倍に
  const pct = Number((await until(() => zoomPct(page), (s) => s !== '100%')).replace('%', ''));
  ok(near(pct, 300, 20), `広げたあとの倍率（${pct}%。指の間隔 3 倍 → 約 300%）`);
  const v = await vbOf(page);
  // 指の中点（図のまん中）の下にあった所は、動かない
  ok(near(v[0] + v[2] / 2, vb0[0] + vb0[2] / 2, vb0[2] * 0.02) && near(v[1] + v[3] / 2, vb0[1] + vb0[3] / 2, vb0[3] * 0.02), `指の中点を中心に拡大していない（${v} ／ 全体 ${vb0}）`);
  eq(await page.evaluate(() => window.visualViewport?.scale ?? 1), 1, 'ページ全体の拡大率（図だけが拡大される）');
  eq(await overflowX(page), 0, 'ページの横のはみ出し');
  ok(await page.getByRole('button', { name: /元に戻す/ }).first().isDisabled(), '拡大の操作で、パーツが動いた（「元に戻す」が押せる）');
  // 続けて、もう一度広げても、上限（800%）で止まる
  await t.pinch(c, 20, 140);
  eq(await until(() => zoomPct(page), (s) => s === '800%'), '800%', '上限の倍率');
  ok(await zoomIn(page).isDisabled(), '上限では、「拡大」を押せないはずです');
  // 狭めると、全体表示に戻る
  await t.pinch(c, 140, 10);
  eq(await until(() => zoomPct(page), (s) => s === '100%'), '100%', '狭めたあとの倍率');
  eq(await vbOf(page), vb0, '全体表示に戻ったときの範囲');
  ok(await page.getByRole('button', { name: /元に戻す/ }).first().isDisabled(), '縮小の操作で、パーツが動いた');
}, phone);

add('Z4', '選んだパーツを、ボタンで少しずつ動かせる（吸着の設定の幅）。回転・複製ができ、「元に戻す」で 1 つずつ戻る', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const label = page.locator('svg.layout-svg tspan', { hasText: /^商談席1$/ });
  await tapOn(page, label);
  const panel = selPanel(page);
  await panel.locator('[data-testid="nudge"]').waitFor();
  const p0 = await posOf(page);
  const n0 = await countOf(page, 'pt-nego');
  for (const name of ['左へ動かす', '上へ動かす', '下へ動かす', '右へ動かす']) {
    const b = await panel.getByRole('button', { name }).boundingBox();
    ok(b.height >= 44 && b.width >= 44, `「${name}」が、指で押すには小さすぎます（${Math.round(b.width)}×${Math.round(b.height)}）`);
  }
  ok((await panel.locator('[data-testid="nudge"]').innerText()).includes('5cm ずつ'), '動かす幅の表示');
  for (const b of [panel.getByRole('button', { name: '⟳ 90°回転' }), panel.locator('[data-testid="duplicate"]'), panel.locator('[data-testid="deselect"]')]) {
    const r = await b.boundingBox();
    ok(r.height >= 44, `「${await b.innerText()}」が、指で押すには小さすぎます（高さ ${Math.round(r.height)}）`);
  }
  await tapOn(page, panel.getByRole('button', { name: '右へ動かす' }));
  await tapOn(page, panel.getByRole('button', { name: '右へ動かす' }));
  await tapOn(page, panel.getByRole('button', { name: '下へ動かす' }));
  eq(await until(() => posOf(page), (p) => p && p[0] === p0[0] + 10 && p[1] === p0[1] + 5), [p0[0] + 10, p0[1] + 5, p0[2], p0[3]], '3 回押したあとの位置（右へ 10cm・下へ 5cm）');
  await tapOn(page, panel.getByRole('button', { name: '左へ動かす' }));
  await tapOn(page, panel.getByRole('button', { name: '上へ動かす' }));
  eq(await until(() => posOf(page), (p) => p && p[0] === p0[0] + 5 && p[1] === p0[1]), [p0[0] + 5, p0[1], p0[2], p0[3]], '左・上へ 1 回ずつ戻したあとの位置');
  // 回転: 幅と奥行が入れ替わる
  await tapOn(page, panel.getByRole('button', { name: '⟳ 90°回転' }));
  const r = await until(() => posOf(page), (p) => p && p[2] === p0[3]);
  eq([r[2], r[3]], [p0[3], p0[2]], '回転したあとの大きさ');
  // 複製: 1 つ増え、複製したほうが選ばれる（続けて動かせる）
  await tapOn(page, panel.locator('[data-testid="duplicate"]'));
  eq(await until(() => countOf(page, 'pt-nego'), (c) => c === n0 + 1), n0 + 1, '複製したあとの数');
  const d = await until(() => posOf(page), (p) => p && (p[0] !== r[0] || p[1] !== r[1]));
  ok(d && (d[0] !== r[0] || d[1] !== r[1]) && d[2] === r[2] && d[3] === r[3], `複製したほうが選ばれていない（元 ${r} ／ いま ${d}）`);
  ok((await page.locator('svg.layout-svg tspan').allTextContents()).includes(`商談席${n0 + 1}`), '複製したパーツの番号が、図に無い');
  await tapOn(page, panel.getByRole('button', { name: '右へ動かす' }));
  eq((await until(() => posOf(page), (p) => p && p[0] === d[0] + 5))[0], d[0] + 5, '複製したパーツを、続けて動かせる');
  // 元に戻す: 1 つずつ戻る（複製の移動 → 複製 → 回転 → 微調整 5 回）
  await undoTap(page);
  await undoTap(page);
  eq(await until(() => countOf(page, 'pt-nego'), (c) => c === n0), n0, '2 回戻したあとの数（複製が取り消される）');
  for (let i = 0; i < 6; i++) await undoTap(page);
  await tapOn(page, label);
  eq(await until(() => posOf(page), (p) => same(p, p0)), p0, 'すべて戻したあとの位置と大きさ');
}, phone);

add('Z5', 'グループ（L 字）を選ぶと、まとめて回転・複製できる。複製は、新しいグループになる（番号は自動で続く）', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const titles = () => figureTexts(page).then((t) => t.filter((x) => /^L字/.test(x)).sort());
  eq(await titles(), ['L字①', 'L字②'], '前提: L 字が 2 組');
  const tables = await countOf(page, 'pt-table');
  await tapOn(page, page.locator('svg.layout-svg tspan', { hasText: /^①-1$/ }));
  const panel = selPanel(page);
  await panel.locator('[data-testid="rotate-group"]').waitFor();
  ok((await panel.innerText()).includes('グループ: L字'), 'グループの表示');
  const shape = () => page.evaluate(() => [...document.querySelectorAll('svg.layout-svg tspan')].filter((t) => /^①-\d$/.test(t.textContent))
    .map((t) => [t.textContent, Math.round(Number(t.getAttribute('x'))), Math.round(Number(t.getAttribute('y')))]).sort());
  const s0 = await shape();
  eq(s0.length, 3, '前提: L 字 ① は 3 台');
  await tapOn(page, panel.locator('[data-testid="rotate-group"]'));
  const s1 = await until(shape, (s) => !same(s, s0));
  ok(!same(s1, s0), 'グループを回しても、配置が変わらない');
  ok((await panel.innerText()).includes('グループ: L字'), '回したあとも、グループが選ばれたまま');
  for (let i = 0; i < 3; i++) { await tapOn(page, panel.locator('[data-testid="rotate-group"]')); await sleep(150); }
  eq(await until(shape, (s) => same(s, s0)), s0, '4 回まわすと、元の配置に戻る');
  // グループを複製: 新しいグループ（L字③）になり、テーブルが 3 台増える
  await tapOn(page, panel.locator('[data-testid="duplicate"]'));
  eq(await until(titles, (t) => t.length === 3), ['L字①', 'L字②', 'L字③'], '複製したあとのグループ');
  eq(await countOf(page, 'pt-table'), tables + 3, '複製したあとのテーブルの数');
  ok((await page.locator('svg.layout-svg tspan').allTextContents()).includes('③-1'), '複製したグループの番号が、図に無い');
  ok((await panel.innerText()).includes('グループ: L字'), '複製したグループが選ばれている');
  await undoTap(page);
  eq(await until(titles, (t) => t.length === 2), ['L字①', 'L字②'], '元に戻したあとのグループ');
  eq(await countOf(page, 'pt-table'), tables, '元に戻したあとのテーブルの数');
}, phone);

add('Z6', '周辺環境（区画）を選ぶと、図のそばの欄で、名称・補足・色・大きさを変えられ、複製できる（下の表まで行かなくてよい）', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await page.getByRole('button', { name: '周辺環境（雛形）' }).click();
  await page.locator('[data-testid="add-zone"]').click();
  const zoneLabel = page.locator('svg.layout-svg text', { hasText: /^区画名$/ });
  await zoneLabel.waitFor();
  // 図の上で、区画の端（ほかのものが重なっていない所）を押して選ぶ
  await center(zoneLabel);
  const zb = await page.evaluate(() => {
    const r = [...document.querySelectorAll('svg.layout-svg rect')].find((x) => x.getAttribute('fill-opacity') === '0.62' || x.getAttribute('stroke-dasharray') === '14 8');
    const b = (r ?? document.querySelector('svg.layout-svg')).getBoundingClientRect();
    return { x: b.left, y: b.top, w: b.width, h: b.height, found: !!r };
  });
  ok(zb.found, '前提: 図に区画の枠がある');
  const panel = selPanel(page);
  let picked = false;
  for (const [fx, fy] of [[0.5, 0.5], [0.12, 0.12], [0.88, 0.12], [0.12, 0.88], [0.88, 0.88], [0.5, 0.1], [0.5, 0.9]]) {
    await page.touchscreen.tap(zb.x + zb.w * fx, zb.y + zb.h * fy);
    await sleep(120);
    if ((await panel.innerText()).includes('区画（コンテンツ）')) { picked = true; break; }
  }
  ok(picked, `図の上で区画を選べない（欄: ${(await panel.innerText()).slice(0, 40)}）`);
  ok(await page.getByRole('button', { name: /元に戻す/ }).first().isEnabled(), '前提: 区画を足したので、「元に戻す」は押せる');
  // 名称・補足・色
  await panel.locator('[data-testid="env-label"]').fill('ワークショップ');
  await panel.locator('[data-testid="env-sublabel"]').fill('運営：テスト');
  await panel.locator('[data-testid="env-tone"]').selectOption('pink');
  const t = await until(() => figureTexts(page), (x) => x.includes('ワークショップ') && x.includes('運営：テスト'));
  ok(t.includes('ワークショップ') && t.includes('運営：テスト'), '名称・補足が、図に出ない');
  // 大きさ・位置（5cm ずつ）
  const size = async () => { const m = /位置 X (-?\d+) \/ Y (-?\d+)・([\d.]+)×([\d.]+)cm/.exec(await panel.locator('[data-testid="env-size"]').innerText()); return m.slice(1).map(Number); };
  const s0 = await size();
  await tapOn(page, panel.getByRole('button', { name: '幅を広くする' }));
  await tapOn(page, panel.getByRole('button', { name: '幅を広くする' }));
  await tapOn(page, panel.getByRole('button', { name: '奥行を短くする' }));
  await tapOn(page, panel.getByRole('button', { name: '右へ動かす' }));
  eq(await until(size, (s) => s[2] === s0[2] + 10 && s[3] === s0[3] - 5 && s[0] === s0[0] + 5), [s0[0] + 5, s0[1], s0[2] + 10, s0[3] - 5], '大きさと位置を変えたあと');
  // 複製: 区画が 2 つになり、複製したほうが選ばれる
  await tapOn(page, panel.locator('[data-testid="duplicate"]'));
  await until(() => figureTexts(page).then((x) => x.filter((y) => y === 'ワークショップ').length), (n) => n === 2);
  eq((await figureTexts(page)).filter((y) => y === 'ワークショップ').length, 2, '複製したあとの区画の数');
  const s1 = await until(size, (s) => s[0] !== s0[0] + 5 || s[1] !== s0[1]);
  ok(s1[2] === s0[2] + 10 && s1[3] === s0[3] - 5 && (s1[0] !== s0[0] + 5 || s1[1] !== s0[1]), `複製した区画が選ばれていない（${s1}）`);
  await undoTap(page);
  await until(() => figureTexts(page).then((x) => x.filter((y) => y === 'ワークショップ').length), (n) => n === 1);
  eq((await figureTexts(page)).filter((y) => y === 'ワークショップ').length, 1, '元に戻したあとの区画の数');
}, phone);

add('Z7', '拡大している間に足したパーツは、見えている範囲の中に出る。拡大したまま、指でパーツを動かせる（指の動きと、動く量が合う。ページは動かない）', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await showFigure(page);
  await zoomTo225(page);
  const rects = () => page.evaluate(() => [...document.querySelectorAll('svg.layout-svg > g > rect:first-child')].map((r) => ['x', 'y', 'width', 'height'].map((a) => r.getAttribute(a)).join(',')));
  const before = new Set(await rects());
  await page.getByRole('button', { name: '椅子（制作席）を増やす' }).click();
  const fresh = (await until(rects, (r) => r.some((x) => !before.has(x)))).filter((x) => !before.has(x));
  eq(fresh.length, 1, '足したパーツ（1 個）');
  const [x, y, w, h] = fresh[0].split(',').map(Number);
  await showFigure(page);
  const vb = await vbOf(page);
  ok(x >= vb[0] && x + w <= vb[0] + vb[2] && y >= vb[1] && y + h <= vb[1] + vb[3], `足したパーツが、見えている範囲の外にある（${fresh[0]} ／ 範囲 ${vb}）`);
  // 指で動かす: 画面の 40px ＝ 図面の 40 × 見えている幅 ÷ 図の画面上の幅（吸着 5cm ぶんの誤差）
  const box = await figure(page).boundingBox();
  const cmPerPx = vb[2] / box.width;
  const at = { x: box.x + ((x + w / 2 - vb[0]) / vb[2]) * box.width, y: box.y + ((y + h / 2 - vb[1]) / vb[3]) * box.height };
  const t = await touches(page);
  const y0 = await scrollYOf(page);
  await t.drag(at, 40, 24);
  const after = (await until(rects, (r) => !r.includes(fresh[0]))).filter((v) => !before.has(v));
  eq(after.length, 1, '動かしたあとも、足したパーツは 1 個');
  const [x2, y2] = after[0].split(',').map(Number);
  ok(near(x2 - x, 40 * cmPerPx, 6) && near(y2 - y, 24 * cmPerPx, 6), `動いた量が、指の動きと合わない（${x2 - x}, ${y2 - y} ／ 期待 ${Math.round(40 * cmPerPx)}, ${Math.round(24 * cmPerPx)}）`);
  ok(near(await scrollYOf(page), y0, 2), 'パーツを動かしている間に、ページが動いた');
  eq(await vbOf(page), vb, 'パーツを動かしても、表示の範囲は変わらない');
  eq(await zoomPct(page), '225%', '倍率');
}, phone);

add('Z8', '微調整した配置は、再読み込みしても残る。拡大の状態は、表示だけのものなので、全体表示に戻る', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const label = page.locator('svg.layout-svg tspan', { hasText: /^商談席1$/ });
  await tapOn(page, label);
  const panel = selPanel(page);
  await panel.locator('[data-testid="nudge"]').waitFor();
  const p0 = await posOf(page);
  await tapOn(page, panel.getByRole('button', { name: '右へ動かす' }));
  await tapOn(page, panel.getByRole('button', { name: '右へ動かす' }));
  await until(() => posOf(page), (p) => p && p[0] === p0[0] + 10);
  await tapOn(page, zoomIn(page));
  eq(await until(() => zoomPct(page), (s) => s === '150%'), '150%', '拡大');
  // 選んだものを拡大（「選択を拡大」）: 選んだパーツが、見えている範囲に入る
  await tapOn(page, page.locator('[data-testid="zoom-fit"]'));
  const v = await until(() => vbOf(page), (b) => b[2] < 900);
  ok(p0[0] + 10 >= v[0] && p0[0] + 10 + p0[2] <= v[0] + v[2] && p0[1] >= v[1] && p0[1] + p0[3] <= v[1] + v[3], `「選択を拡大」で、選んだパーツが見えている範囲に入らない（${v}）`);
  await sleep(1300);
  await page.reload();
  await openProject(page);
  await sheet(page, 'レイアウト');
  eq(await zoomPct(page), '100%', '再読み込みしたあとの倍率（全体表示）');
  await tapOn(page, label);
  eq(await until(() => posOf(page), (p) => !!p), [p0[0] + 10, p0[1], p0[2], p0[3]], '再読み込みしたあとの位置');
}, phone);

add('Z9', '区画を動かすと、中のパーツも一緒に動く（寸法が分かって、区画の位置を直すとき）。「一緒に動かす」を外すと、区画だけが動く', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  // 商談席 1 の位置を覚える
  const label = page.locator('svg.layout-svg tspan', { hasText: /^商談席1$/ });
  await tapOn(page, label);
  await selPanel(page).locator('[data-testid="nudge"]').waitFor();
  const p0 = await posOf(page);
  // 区画を足し、表で、商談席 1 を囲む位置・大きさにする
  await page.getByRole('button', { name: '周辺環境（雛形）' }).click();
  await page.locator('[data-testid="add-zone"]').click();
  const row = page.locator('.editor__envgrid tbody tr', { has: page.locator('.grid__ro', { hasText: '区画（コンテンツ）' }) });
  const setCell = async (c, v) => { const el = row.locator(`[data-c="${c}"]`); await center(el); await el.fill(String(v)); await el.press('Enter'); };
  await setCell('x', p0[0] - 60);
  await setCell('y', p0[1] - 60);
  await setCell('w', p0[2] + 120);
  await setCell('h', p0[3] + 120);
  // 表の行を選ぶ（図の上では、ほかのものと重なっていることがあるため）
  await center(row.locator('th').first());
  await row.locator('th').first().click();
  const panel = selPanel(page);
  await panel.locator('[data-testid="zone-with-contents"]').waitFor();
  ok(await panel.locator('[data-testid="zone-with-contents"]').isChecked(), '初めは、「一緒に動かす」が選ばれている');
  ok(/いま [1-9]\d* 個/.test(await panel.innerText()), `区画の中のものの数の表示: ${(await panel.innerText()).slice(0, 80)}`);
  const size = async () => { const m = /位置 X (-?\d+) \/ Y (-?\d+)・([\d.]+)×([\d.]+)cm/.exec(await panel.locator('[data-testid="env-size"]').innerText()); return m.slice(1).map(Number); };
  const z0 = await size();
  // 区画を右へ 2 回・下へ 1 回（5cm ずつ）→ 中の商談席も、同じだけ動く
  await tapOn(page, panel.getByRole('button', { name: '右へ動かす' }));
  await tapOn(page, panel.getByRole('button', { name: '右へ動かす' }));
  await tapOn(page, panel.getByRole('button', { name: '下へ動かす' }));
  eq((await until(size, (z) => z[0] === z0[0] + 10 && z[1] === z0[1] + 5)).slice(0, 2), [z0[0] + 10, z0[1] + 5], '区画の位置');
  // 指で、選んである区画をなぞっても、中の商談席が一緒に動く（商談席の上＝区画の中を押す）
  await center(label);
  const lb = await label.boundingBox();
  const t = await touches(page);
  await t.drag({ x: lb.x + lb.width / 2, y: lb.y + lb.height / 2 }, 30, 0);
  const z1 = await until(size, (z) => z[0] > z0[0] + 10);
  const dragged = z1[0] - (z0[0] + 10);
  ok(dragged > 0 && z1[1] === z0[1] + 5, `指でなぞっても、区画が動かない（${z1}）`);
  // 「一緒に動かす」を外して、区画だけを動かす
  await tapOn(page, panel.locator('[data-testid="zone-with-contents"]'));
  ok(!(await panel.locator('[data-testid="zone-with-contents"]').isChecked()), '「一緒に動かす」を外せない');
  await tapOn(page, panel.getByRole('button', { name: '右へ動かす' }));
  eq((await until(size, (z) => z[0] === z1[0] + 5))[0], z1[0] + 5, '区画だけを動かしたあとの位置');
  // 商談席 1 は、一緒に動かした分（ボタンで右 10・下 5 ＋ 指でなぞった分）だけ動いている
  await page.getByRole('button', { name: 'パーツ配置' }).click();
  await tapOn(page, label);
  eq(await until(() => posOf(page), (p) => !!p), [p0[0] + 10 + dragged, p0[1] + 5, p0[2], p0[3]], '商談席 1 の位置（区画と一緒に動いた分だけ）');
  // 元に戻す（区画だけの移動 → 指での移動 → ボタンでの移動 3 回）と、商談席は元の位置に戻る
  for (let i = 0; i < 5; i++) await undoTap(page);
  await tapOn(page, label);
  eq(await until(() => posOf(page), (p) => p && p[0] === p0[0]), p0, '元に戻したあとの、商談席 1 の位置');
}, phone);

add('Z10', '図の、背景の四角ではない所（タイトル・未確認事項の枠など）からなぞっても、ページを送れる。拡大中は、そこからでも、表示が動く', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  // 図の上の端（タイトルのあたり）を、画面に出す
  await figure(page).evaluate((el) => window.scrollTo(0, window.scrollY + el.getBoundingClientRect().top - 150));
  const t = await touches(page);
  const vb0 = await vbOf(page);
  let p = await figurePoint(page, 'other');
  ok(p, '前提: 図の中に、背景の四角でも、動かせるものでもない所（タイトルなど）がある');
  let y0 = await scrollYOf(page);
  await t.drag(p, 0, -120);
  const y1 = await until(() => scrollYOf(page), (y) => y > y0 + 60);
  ok(y1 > y0 + 60, `タイトル・枠の上からなぞっても、ページが動かない（${y0} → ${y1}）`);
  eq(await vbOf(page), vb0, '拡大していないときは、表示の範囲は変わらない');
  ok(await undoDisabled(page), 'なぞっただけで、図が変わった（「元に戻す」が押せる）');
  // 拡大中: 同じような所からなぞると、表示が動く（ページは動かない）
  await figure(page).evaluate((el) => window.scrollTo(0, window.scrollY + el.getBoundingClientRect().top - 150));
  p = await figurePoint(page, 'other');
  ok(p, '前提: タイトルなどが、画面に見えている');
  const box = await figure(page).boundingBox();
  await t.pinch({ x: box.x + box.width / 2, y: p.y }, 30, 60);          // その高さを中心に、2 倍に
  const pct = Number((await until(() => zoomPct(page), (x) => x !== '100%')).replace('%', ''));
  ok(near(pct, 200, 15), `前提: 2 本の指で、約 200% に拡大（${pct}%）`);
  p = await figurePoint(page, 'other');
  ok(p, '前提: 拡大した図の中に、背景でも、動かせるものでもない所が見えている');
  const a = await vbOf(page);
  y0 = await scrollYOf(page);
  await t.drag(p, -40, 0);
  const b = await until(() => vbOf(page), (v) => v[0] > a[0] + 1);
  ok(b[0] > a[0] + 1 && near(b[1], a[1], 0.5), `タイトル・枠の上からなぞっても、表示が動かない（${a} → ${b}）`);
  ok(near(await scrollYOf(page), y0, 2), '横になぞっても、ページは動かない');
}, phone);

add('Z11', '指で触れただけ（数 px のぶれ）では、パーツは動かない（選ばれるだけで、「元に戻す」に残らない）。はっきり動かせば、動く', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const label = page.locator('svg.layout-svg tspan', { hasText: /^商談席1$/ });
  await center(label);
  const lb = await label.boundingBox();
  const at = { x: lb.x + lb.width / 2, y: lb.y + lb.height / 2 };
  const t = await touches(page);
  // 触れて、5px・4px ぶれて、離す（拡大していない図では、1px が 3〜4cm。遊びが無いと、20cm ほど動いてしまう）
  await t.drag(at, 5, 4, 2);
  const panel = selPanel(page);
  await panel.locator('[data-testid="nudge"]').waitFor();
  const p0 = await posOf(page);
  ok(await undoDisabled(page), '触れただけで、パーツが動いた（「元に戻す」が押せる）');
  // はっきり動かす（40px）と、動く
  await t.drag(at, 40, 0);
  const p1 = await until(() => posOf(page), (p) => p && p[0] !== p0[0]);
  ok(p1 && p1[0] > p0[0] + 50, `はっきり動かしても、パーツが動かない（${p0} → ${p1}）`);
  ok(!(await undoDisabled(page)), '動かしたあとは、「元に戻す」を押せるはずです');
}, phone);

add('Z12', 'パーツを動かしている途中で 2 本目の指を置くと、拡大・縮小に切り替わる。動かしかけたパーツは、元の位置に戻り（「元に戻す」に残らない）、選択も、指を置く前のまま', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  // 商談席 1 を選んでおく
  const nego = page.locator('svg.layout-svg tspan', { hasText: /^商談席1$/ });
  await tapOn(page, nego);
  const panel = selPanel(page);
  await panel.locator('[data-testid="nudge"]').waitFor();
  const p0 = await posOf(page);
  await showFigure(page);
  const shape = () => page.evaluate(() => [...document.querySelectorAll('svg.layout-svg tspan')].filter((x) => /^①-\d$/.test(x.textContent))
    .map((x) => [x.textContent, Math.round(Number(x.getAttribute('x'))), Math.round(Number(x.getAttribute('y')))]).sort());
  const s0 = await shape();
  eq(s0.length, 3, '前提: L 字 ① は 3 台');
  // 1 本目の指を、L 字のテーブルに置いて、40px 動かす（動かしかけ。まだ離していない）
  const lb = await page.locator('svg.layout-svg tspan', { hasText: /^①-1$/ }).boundingBox();
  const box = await figure(page).boundingBox();
  const f0 = { x: lb.x + lb.width / 2, y: lb.y + lb.height / 2 };
  const dir = f0.x + 140 < box.x + box.width ? 1 : -1;                   // 図の中で、指を広げられる向き
  const t = await touches(page);
  await t.raw('touchStart', [f0]);
  for (let i = 1; i <= 4; i++) { await t.raw('touchMove', [{ x: f0.x + dir * 10 * i, y: f0.y }]); await sleep(16); }
  const f1 = { x: f0.x + dir * 40, y: f0.y };
  ok(!same(await until(shape, (x) => !same(x, s0)), s0), '前提: 1 本目の指で、L 字が動きかけている');
  // 2 本目の指を置いて、広げる
  const g = (d) => [f1, { x: f1.x + dir * d, y: f1.y }];
  await t.raw('touchStart', g(40));
  for (let i = 1; i <= 8; i++) { await t.raw('touchMove', g(40 + 6 * i)); await sleep(16); }
  await t.raw('touchEnd', []);
  await sleep(150);
  const pct = Number((await until(() => zoomPct(page), (x) => x !== '100%')).replace('%', ''));
  ok(pct > 150, `2 本目の指を置いても、拡大に切り替わらない（${pct}%）`);
  eq(await shape(), s0, '動かしかけた L 字の位置（元に戻っている）');
  ok(await undoDisabled(page), '動かしかけた移動が、確定している（「元に戻す」が押せる）');
  eq(await posOf(page), p0, '選択（指を置く前に選んでいた、商談席 1 のまま）');
}, phone);

add('Z13', '周辺環境の層で、指でなぞっても、選んでいないもの（通路・会場区画など）は動かず、ページが送られる。触れて選んでからなぞると、動く。「選択を外す」で、外せる', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await page.getByRole('button', { name: '周辺環境（雛形）' }).click();
  await showFigure(page);
  const t = await touches(page);
  const panel = selPanel(page);
  const selected = () => panel.locator('[data-testid="env-size"]').count();
  const size = async () => { const m = /位置 X (-?\d+) \/ Y (-?\d+)・([\d.]+)×([\d.]+)cm/.exec(await panel.locator('[data-testid="env-size"]').innerText()); return m.slice(1).map(Number); };
  let p = await figurePoint(page, 'movable');
  ok(p, '前提: 図の中に、周辺環境がある');
  // 選んでいないものの上をなぞる: 動かさず、ページを送る
  let y0 = await scrollYOf(page);
  await t.drag(p, 0, -120);
  const y1 = await until(() => scrollYOf(page), (y) => y > y0 + 60);
  ok(y1 > y0 + 60, `周辺環境の上からなぞっても、ページが動かない（${y0} → ${y1}）`);
  ok(await undoDisabled(page), 'なぞっただけで、周辺環境が動いた（「元に戻す」が押せる）');
  eq(await selected(), 0, 'なぞっただけでは、選ばれない');
  // 触れると、選ばれる（動かない）
  await showFigure(page);
  p = await figurePoint(page, 'movable');
  await t.drag(p, 3, 2, 2);                                   // 触れて、少し（3px・2px）ぶれて、離す
  await panel.locator('[data-testid="env-size"]').waitFor();
  const s0 = await size();
  ok(await undoDisabled(page), '触れただけで、周辺環境が動いた');
  // 選んだものの上をなぞると、動く（ページは動かない）
  y0 = await scrollYOf(page);
  await t.drag(p, 30, 24);
  const s1 = await until(size, (x) => x[0] !== s0[0] || x[1] !== s0[1]);
  ok(s1[0] !== s0[0] || s1[1] !== s0[1], `選んでからなぞっても、動かない（${s0} → ${s1}）`);
  ok(near(await scrollYOf(page), y0, 2), '周辺環境を動かしている間に、ページが動いた');
  ok(!(await undoDisabled(page)), '動かしたあとは、「元に戻す」を押せるはずです');
  // 「選択を外す」
  await tapOn(page, panel.locator('[data-testid="deselect"]'));
  eq(await until(selected, (n) => n === 0), 0, '「選択を外す」を押したあとの選択');
}, phone);

add('Z14', '何も変わらない操作（図面の端にあるものを、さらに外へ動かす）では、版が進まない（出力済みの図は、出力済みのまま）。動いたときだけ、次の版になる', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await page.getByRole('button', { name: '周辺環境（雛形）' }).click();
  await page.locator('[data-testid="add-zone"]').click();
  const row = page.locator('.editor__envgrid tbody tr', { has: page.locator('.grid__ro', { hasText: '区画（コンテンツ）' }) });
  const setCell = async (c, v) => { const el = row.locator(`[data-c="${c}"]`); await center(el); await el.fill(String(v)); await el.press('Enter'); };
  await setCell('x', 0);
  await setCell('y', 0);
  // 出力して、「出力済み」にする
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-testid="export-png"]').click()]);
  await saved(dl);
  await page.waitForFunction(() => !document.querySelector('.toolbar button.primary')?.disabled);
  const state = async () => { const el = page.locator('[data-testid="version-state"]'); return [await el.getAttribute('data-status'), (await el.innerText()).replace(/\s+/g, ' ')]; };
  const s0 = await state();
  eq(s0[0], 'issued', '出力したあとの版の状態');
  // 区画を選び、図面の左上の角から、さらに左・上へ
  await center(row.locator('th').first());
  await row.locator('th').first().click();
  const panel = selPanel(page);
  await panel.locator('[data-testid="nudge"]').waitFor();
  await tapOn(page, panel.getByRole('button', { name: '左へ動かす' }));
  await tapOn(page, panel.getByRole('button', { name: '上へ動かす' }));
  await sleep(200);
  eq(await state(), s0, '動かなかったあとの版（変わらない）');
  // 「一緒に動かす」を外したとき（区画だけを動かす）も、同じ
  await tapOn(page, panel.locator('[data-testid="zone-with-contents"]'));
  ok(!(await panel.locator('[data-testid="zone-with-contents"]').isChecked()), '前提: 「一緒に動かす」を外した');
  await tapOn(page, panel.getByRole('button', { name: '左へ動かす' }));
  await tapOn(page, panel.getByRole('button', { name: '上へ動かす' }));
  await sleep(200);
  eq(await state(), s0, '区画だけを動かそうとして、動かなかったあとの版（変わらない）');
  await tapOn(page, panel.locator('[data-testid="zone-with-contents"]'));
  // 動いたときは、次の版（未出力）になる
  await tapOn(page, panel.getByRole('button', { name: '右へ動かす' }));
  const s1 = await until(state, (x) => x[0] !== 'issued');
  ok(s1[0] !== 'issued' && s1[1] !== s0[1], `動かしたのに、版が変わらない（${s1}）`);
}, phone);

add('Z15', 'PC: Ctrl＋ホイールで拡大できる（細かい動きも、たまって効く）。そのままのホイールでは、拡大しない。拡大中は、何もない所のドラッグで表示が動く。ボタンを押していないマウスの動きでは、何も動かない', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await showFigure(page);
  const mid = async () => { const b = await figure(page).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width }; };
  let c = await mid();
  const vb0 = await vbOf(page);
  // そのままのホイール: 拡大しない（ページのスクロール）
  await page.mouse.move(c.x, c.y);
  await page.mouse.wheel(0, -40);
  await sleep(150);
  eq(await zoomPct(page), '100%', 'そのままのホイールのあとの倍率');
  // Ctrl＋細かいホイール（1 回の量が小さい。トラックパッドの 2 本指など）: たまって、拡大する
  await showFigure(page);
  c = await mid();
  await page.mouse.move(c.x, c.y);
  await page.keyboard.down('Control');
  for (let i = 0; i < 60; i++) await page.mouse.wheel(0, -4);
  await page.keyboard.up('Control');
  const pct = Number((await until(() => zoomPct(page), (x) => x !== '100%')).replace('%', ''));
  ok(near(pct, 143, 10), `細かいホイール 60 回（合計 240）のあとの倍率（${pct}%。期待 約 143%）`);
  let v = await vbOf(page);
  ok(near(v[0] + v[2] / 2, vb0[0] + vb0[2] / 2, vb0[2] * 0.02) && near(v[1] + v[3] / 2, vb0[1] + vb0[3] / 2, vb0[3] * 0.02), `カーソルの位置（図のまん中）を中心に拡大していない（${v}）`);
  eq(await overflowX(page), 0, 'ページの横のはみ出し');
  // 拡大中: 何もない所をドラッグすると、表示が動く
  await showFigure(page);
  let p = await bgPoint(page);
  ok(p, '前提: 拡大した図の中に、何も置かれていない所がある');
  const cmPerPx = v[2] / (await mid()).w;
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x - 40, p.y, { steps: 4 });
  await page.mouse.up();
  const b = await until(() => vbOf(page), (x) => x[0] > v[0] + 1);
  ok(near(b[0] - v[0], 40 * cmPerPx, 40 * cmPerPx * 0.2 + 2), `ドラッグしたあとの表示（${v} → ${b}。期待する移動 ${Math.round(40 * cmPerPx)}cm）`);
  // 表示を動かしている途中で、ボタンが表示を変えたら、移動をやめる（次の動きで、変えた表示が、打ち消されない）
  await showFigure(page);
  p = await bgPoint(page);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x - 20, p.y, { steps: 2 });
  const pctA = await zoomPct(page);
  await page.evaluate(() => document.querySelector('[aria-label="図を拡大"]').click());
  const pctB = await until(() => zoomPct(page), (x) => x !== pctA);
  ok(pctB !== pctA, `前提: ボタンで、倍率が変わった（${pctA} → ${pctB}）`);
  await page.mouse.move(p.x - 40, p.y, { steps: 2 });
  await sleep(150);
  eq(await zoomPct(page), pctB, '表示の移動の途中で、ボタンで拡大したあとの倍率（次の動きで、元に戻らない）');
  await page.mouse.up();
  const held = await vbOf(page);
  // 離した合図が届かなかったあと（押した合図だけが届いた状態）で、ボタンを押していないマウスを動かしても、表示もパーツも動かない
  const press = (pt) => page.evaluate(({ x, y }) => {
    document.elementFromPoint(x, y).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1, clientX: x, clientY: y }));
  }, pt);
  p = await bgPoint(page);
  await press(p);
  await page.mouse.move(p.x - 60, p.y - 30, { steps: 3 });
  await sleep(150);
  eq(await vbOf(page), held, 'ボタンを押していないマウスの動きでは、表示は動かない');
  const part = await figurePoint(page, 'movable');
  ok(part, '前提: 拡大した図の中に、パーツがある');
  const rects = () => page.evaluate(() => [...document.querySelectorAll('svg.layout-svg > g > rect:first-child')].map((r) => ['x', 'y'].map((k) => r.getAttribute(k)).join(',')).join(' '));
  const r0 = await rects();
  await press(part);
  await page.mouse.move(part.x + 50, part.y + 30, { steps: 3 });
  await sleep(150);
  eq(await rects(), r0, 'ボタンを押していないマウスの動きでは、パーツは動かない');
  await page.locator('[data-testid="zoom-reset"]').click();
  eq(await until(() => zoomPct(page), (x) => x === '100%'), '100%', '「全体」を押したあとの倍率');
  ok(await undoDisabled(page), '押していないマウスの動きが、パーツの移動として確定している（「元に戻す」が押せる）');
  // 全体表示では、何もない所を押した時点で、選択が外れる（これまでと同じ）
  await showFigure(page);
  // （パーツの文字は、押した合図を受け取らない。文字のある位置＝パーツの上を、マウスで押す）
  const lb = await page.locator('svg.layout-svg tspan', { hasText: /^商談席1$/ }).boundingBox();
  await page.mouse.click(lb.x + lb.width / 2, lb.y + lb.height / 2);
  await selPanel(page).locator('[data-testid="nudge"]').waitFor();
  p = await bgPoint(page);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  eq(await until(() => selPanel(page).locator('[data-testid="nudge"]').count(), (n) => n === 0), 0, '何もない所を押した時点の選択（外れる）');
  await page.mouse.up();
});

add('Z16', '2 本の指で拡大している途中で、3 本目の指を置いても・指を 1 本離しても、表示は飛ばない（初めの 2 本だけで、拡大・縮小する）', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await showFigure(page);
  const box = await figure(page).boundingBox();
  const c = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const t = await touches(page);
  const A = (d) => ({ x: c.x - d, y: c.y, id: 0 }), B = (d) => ({ x: c.x + d, y: c.y, id: 1 });
  await t.raw('touchStart', [A(30), B(30)]);
  for (let i = 1; i <= 6; i++) { await t.raw('touchMove', [A(30 + 5 * i), B(30 + 5 * i)]); await sleep(16); }
  const pct = (await until(() => zoomPct(page), (x) => x !== '100%'));
  ok(near(Number(pct.replace('%', '')), 200, 15), `前提: 2 本の指で、約 200% に拡大（${pct}）`);
  const v1 = await vbOf(page);
  // 3 本目の指を置いて、動かす: 表示は変わらない
  const C = (dy) => ({ x: c.x, y: c.y + 80 + dy, id: 2 });
  await t.raw('touchStart', [A(60), B(60), C(0)]);
  for (let i = 1; i <= 4; i++) { await t.raw('touchMove', [A(60), B(60), C(-10 * i)]); await sleep(16); }
  await sleep(100);
  eq(await vbOf(page), v1, '3 本目の指を動かしたあとの表示（変わらない）');
  // 1 本目の指を離し、残った指を少し動かす: 表示は飛ばない（離すまで、何も動かさない）
  // （1 本だけ離すときは、「離した」の合図に、その指だけを入れて送る。指を入れなければ、すべての指を離す）
  await t.raw('touchEnd', [A(60)]);
  await sleep(30);
  await t.raw('touchMove', [B(64), C(-44)]);
  await sleep(100);
  eq(await vbOf(page), v1, '指を 1 本離して、残った指を動かしたあとの表示（変わらない）');
  await t.raw('touchEnd', []);
  await sleep(120);
  eq(await vbOf(page), v1, 'すべての指を離したあとの表示');
  ok(await undoDisabled(page), '指の操作で、パーツが動いた（「元に戻す」が押せる）');
}, phone);

add('Z17', '区画を、ボタンで少しずつ動かしていっても、通り道にあるパーツを巻き込まない（動かし始めたときに、中にあったものだけが、一緒に動く）', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  // 商談席 1 を複製して、すぐ右隣に、もう 1 台置く
  const label = page.locator('svg.layout-svg tspan', { hasText: /^商談席1$/ });
  await tapOn(page, label);
  const panel = selPanel(page);
  await panel.locator('[data-testid="nudge"]').waitFor();
  const p0 = await posOf(page);
  const n0 = await countOf(page, 'pt-nego');
  await tapOn(page, panel.locator('[data-testid="duplicate"]'));
  const c0 = await until(() => posOf(page), (p) => p && (p[0] !== p0[0] || p[1] !== p0[1]));
  ok(c0[0] > p0[0] + p0[2] && c0[1] === p0[1], `前提: 複製は、右隣にある（元 ${p0} ／ 複製 ${c0}）`);
  // 区画: 商談席 1 を囲み、右の辺は、複製の中心の 15cm 手前（複製は、区画の外）
  await page.getByRole('button', { name: '周辺環境（雛形）' }).click();
  await page.locator('[data-testid="add-zone"]').click();
  const row = page.locator('.editor__envgrid tbody tr', { has: page.locator('.grid__ro', { hasText: '区画（コンテンツ）' }) });
  const setCell = async (k, v) => { const el = row.locator(`[data-c="${k}"]`); await center(el); await el.fill(String(v)); await el.press('Enter'); };
  const zx = p0[0] - 20, right = c0[0] + c0[2] / 2 - 15;
  await setCell('x', zx);
  await setCell('y', p0[1] - 20);
  await setCell('w', right - zx);
  await setCell('h', p0[3] + 40);
  await center(row.locator('th').first());
  await row.locator('th').first().click();
  await panel.locator('[data-testid="zone-with-contents"]').waitFor();
  const inside = async () => Number(/いま (\d+) 個/.exec(await panel.innerText())[1]);
  const n1 = await inside();
  ok(n1 >= 1, `前提: 区画の中に、商談席 1（と、そのまわりの椅子など）がある（${n1} 個）`);
  // 右へ 6 回（30cm）: 区画の右の辺が、複製の中心を通り過ぎる
  const size = async () => { const m = /位置 X (-?\d+) \/ Y (-?\d+)・([\d.]+)×([\d.]+)cm/.exec(await panel.locator('[data-testid="env-size"]').innerText()); return m.slice(1).map(Number); };
  for (let i = 1; i <= 6; i++) {
    await tapOn(page, panel.getByRole('button', { name: '右へ動かす' }));
    await until(size, (z) => z[0] === zx + 5 * i);
  }
  eq((await size())[0], zx + 30, '6 回押したあとの、区画の位置');
  eq(await inside(), n1, '動かしている間の「一緒に動かすもの」の数（増えない）');
  await page.getByRole('button', { name: 'パーツ配置' }).click();
  await tapOn(page, page.locator('svg.layout-svg tspan', { hasText: new RegExp(`^商談席${n0 + 1}$`) }));
  eq(await until(() => posOf(page), (p) => !!p), c0, '複製（区画の外にあった）の位置（動かない）');
  await tapOn(page, label);
  eq(await until(() => posOf(page), (p) => p && p[0] !== c0[0]), [p0[0] + 30, p0[1], p0[2], p0[3]], '商談席 1（区画の中にあった）の位置（区画と一緒に動く）');
}, phone);

add('Z18', '図の何もない所を指でなぞって、ページを送ったあと、指を離さずに戻すと、ページも、なぞり始めの位置に戻る（送った分が残って、図が指からずれない）', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await showFigure(page);
  const t = await touches(page);
  const vb0 = await vbOf(page);
  const out = [];
  /** p に指を置き、上へ up なぞってから、離さずに back の位置まで戻す。stepPx は、戻すときの、合図 1 回あたりの移動（0 なら、1 回で戻す） */
  const upAndBack = async (name, p, up, back, stepPx, scrolledBy) => {
    const y0 = await scrollYOf(page);
    await t.raw('touchStart', [p]);
    for (let i = 1; i <= 12; i++) { await t.raw('touchMove', [{ x: p.x, y: p.y - (up * i) / 12 }]); await sleep(16); }
    const y1 = await until(() => scrollYOf(page), (y) => y > y0 + scrolledBy - 12);
    const n = stepPx ? Math.round((up - back) / stepPx) : 1;
    for (let i = 1; i <= n; i++) { await t.raw('touchMove', [{ x: p.x, y: p.y - up + ((up - back) * i) / n }]); await sleep(16); }
    await sleep(250);
    const y2 = await scrollYOf(page);
    await t.raw('touchEnd', []);
    await sleep(150);
    out.push({ name, y0, y1, y2 });
    ok(y1 > y0 + scrolledBy - 12, `${name}: 前提: 上へなぞると、ページが送られる（${y0} → ${y1}）`);
  };
  // 拡大していない: 上へ 100px（ページが、100px 送られる）→ なぞり始めの位置まで戻す
  let p = await bgPoint(page);
  ok(p, '前提: 図の中に、何も置かれていない所がある');
  await upAndBack('拡大していない・細かく戻す', p, 100, 0, 8, 100);
  eq(await vbOf(page), vb0, '拡大していないときは、表示の範囲は変わらない');
  // 拡大中: 表示を、下の端の 40px ほど手前まで動かしておく（残りの 60px ほどが、ページのスクロールに回る）
  await zoomTo225(page);
  const bottom = vb0[1] + vb0[3];
  const cmPerPx = async () => (await vbOf(page))[2] / (await figure(page).boundingBox()).width;
  const roomPx = async () => { const v = await vbOf(page); return (bottom - (v[1] + v[3])) / (await cmPerPx()); };
  const nearBottom = async () => {
    for (let i = 0; i < 14; i++) {
      const room = await roomPx();
      if (room >= 30 && room <= 48) return room;
      await showFigure(page);
      const q = await bgPoint(page);
      ok(q, '何も置かれていない所が見つからない');
      await t.drag(q, 0, room < 30 ? 40 - room + 20 : -Math.min(120, room - 40));
    }
    return roomPx();
  };
  for (const [name, stepPx] of [['拡大中・細かく戻す', 8], ['拡大中・1 回の合図で戻す', 0]]) {
    const room = await nearBottom();
    ok(room >= 30 && room <= 48, `前提: 表示が、下の端の手前にある（あと ${Math.round(room)}px）`);
    await showFigure(page);
    p = await bgPoint(page);
    ok(p, '前提: 拡大した図の中に、何も置かれていない所がある');
    const v0 = await vbOf(page);
    // 上へ 100px（表示が端まで動き、残りで、ページが送られる）→ 20px の位置まで戻す（表示だけで足りる位置）
    await upAndBack(name, p, 100, 20, stepPx, 100 - room);
    const v1 = await vbOf(page);
    ok(near((v1[1] - v0[1]) / (await cmPerPx()), 20, 3), `${name}: 戻したあとの表示は、なぞり始めから 20px 分だけ動いている（${v0} → ${v1}）`);
  }
  for (const o of out) ok(Math.abs(o.y2 - o.y0) <= 1, `${o.name}: ページが、なぞり始めの位置に戻らない（始め ${o.y0} → 送られたあと ${o.y1} → 戻したあと ${o.y2}。残り ${o.y2 - o.y0}px）`);
}, phone);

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

const { chromium, devices } = loadPlaywright();
const server = await startServer();
const browser = await chromium.launch({ env: { ...process.env, LANG: process.env.LANG || 'C.UTF-8', LC_ALL: process.env.LC_ALL || 'C.UTF-8' } });
const results = [];
try {
  for (const s of scenarios.filter((x) => !process.env.ONLY || process.env.ONLY.split(',').some((p) => x.id.startsWith(p)))) {
    const base = { timezoneId: 'Asia/Tokyo', locale: 'ja-JP', acceptDownloads: true };
    // スマホ: iPhone 14 相当（幅 390px・タッチ）。それ以外: PC の幅
    const context = await browser.newContext(s.opts.phone ? { ...devices['iPhone 14'], ...base } : { viewport: s.opts.viewport ?? { width: 1440, height: 950 }, ...base });
    if (s.opts.init) await context.addInitScript(s.opts.init);
    const page = await context.newPage();
    const errors = [];
    page.on('dialog', (d) => d.accept());
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.setDefaultTimeout(8000);
    let detail = '';
    try {
      await page.goto(server.base);
      await s.fn({ page });
      if (errors.length) throw new Error(`ブラウザのエラー: ${errors[0]}`);
    } catch (e) {
      detail = String(e.message ?? e).split('\n')[0];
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
