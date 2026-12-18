#!/usr/bin/env node
// Version 4 で追加した確認（実ブラウザ・Chromium）。
//   P … スマホ幅（iPhone 14 相当・タッチ）の表示: はみ出し・入力欄の文字サイズ・下部タブ・カード表示・試算
//   N … 数値入力（タッチで 1 桁だけ直す・全選択して置き換える・全角・勝手に補正しない）
//   J … JCOS 案件の収支（請求と実費の分離・日別・予定と実績・レイアウトとの分離・汎用との行き来）
//   U … 図の近くの「元に戻す」
//   F … PDF・JSON の保存（保存用の URL が、すぐに破棄されない）
//   Z … 図の拡大表示と、選んだものへの操作（Version 6.1）
//   Q … 図のそばの「追加」の欄・数値での入力・スマホでの並び順・ボタンの文字の選択（Version 6.3・Issue #107）
//   R … 図の上での直の操作（層をまたぐ選択・下の操作の帯・つまみでの大きさ変更）と、レイアウトへの導線（Version 6.4・Issue #107・#109）
//   A … 斜めの配置（備品・周辺環境・グループの傾き。Version 6.5）
//   B … 会場図（背景の画像）の取り込み・位置合わせ・固定・濃さ・縮尺合わせ・出力・くり返しの利用（Version 6.5）
//   W … 販促物の控え（POP・バナーと、名称・版・印刷サイズ・原本の場所・設置メモ・プレビュー画像の紐付け）と、長押しでの連続変更（Version 7.1）
//   M … 見積書（外部提出用）の作成（最初の画面から・案件から・案件を使わずに・いくつかの案件をまとめて）・明細と消費税・書面の下見・PDF・保存・収支との分離（Version 7）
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
// ── スマホの幅の、案件のレイアウトの画面（Version 7.2） ──
// ツールバー（版・用紙・PDF・画像・吸着・編集する層）は、案件の見出しの「出力・設定」で開く（閉じている間は、図の上の場所を取らない）。
// 広い画面・会場の雛形の編集では、いつも出ている（「出力・設定」のボタンは、見えない・無い）＝そのときは、下の補助は、何もせずに、中身だけを行う
const toolsToggle = (page) => page.locator('[data-testid="tools-toggle"]');
const toolsState = async (page) => { const t = toolsToggle(page); return (await t.count()) > 0 && (await t.isVisible()) ? await t.getAttribute('aria-expanded') : null; };
const openTools = async (page) => { if ((await toolsState(page)) === 'false') await toolsToggle(page).click(); };
const closeTools = async (page) => { if ((await toolsState(page)) === 'true') await toolsToggle(page).click(); };
/** ツールバーの中のものを押す間だけ、開く。済んだら、閉じた状態に戻す（図の位置・大きさを、変えないため）。初めから開いていれば、そのまま */
async function withTools(page, fn) {
  const shut = (await toolsState(page)) === 'false';
  if (shut) await toolsToggle(page).click();
  try { return await fn(); } finally { if (shut) await closeTools(page); }
}
/** 編集する層（「パーツ配置」「周辺環境（雛形）」）を、切り替える */
const layerTo = (page, name) => withTools(page, () => page.getByRole('button', { name }).click());
/**
 * 画面の上に固定されているものの、下端（ここより下が、見える範囲）。
 * アプリの見出し・置き場所の帯。スマホの幅の、案件のレイアウトの画面では、それらを出さず、案件の見出しだけが、固定される（Version 7.2）
 */
const fixedBottom = (page) => page.evaluate(() => Math.max(0, ...[...document.querySelectorAll('.app__head, .spacebar, .pv__head--layout')]
  .filter((x) => ['sticky', 'fixed'].includes(getComputedStyle(x).position)).map((x) => x.getBoundingClientRect().bottom)));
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
  // 最初の画面は、「レイアウト」の欄（新規作成・最近のレイアウト）が先（Version 6.4）。案件のカードは、その下にあるので、画面に出してから確かめる
  await center(card);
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

add('P2', 'どの画面でも、ページが横にはみ出さない（一覧・各マスタ・データ・案件の 5 シート・JCOS の基本情報と試算）', async ({ page }) => {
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
  for (const s of ['基本情報', 'スタッフ配置', 'レイアウト', '試算', '見積書']) { await go(s); await check(`シート:${s}`); }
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
  eq(seen.length, 14, '確認した画面の数');
}, phone);

add('P3', 'タッチ端末では、入力欄の文字が 16px 以上（iPhone の Safari が、入力時に画面を自動で拡大する条件を作らない）', async ({ page }) => {
  const check = async (label) => { const small = await smallInputs(page); ok(small.length === 0, `「${label}」に 16px 未満の入力欄があります: ${small.slice(0, 5).join('、')}`); };
  await loadSample(page);
  for (const t of ['スタッフ', '会場', 'コンテンツ', 'パーツ']) { await tab(page, t); await check(`タブ:${t}`); }
  await tab(page, '案件');
  await openProject(page);
  for (const s of ['基本情報', 'スタッフ配置', 'レイアウト']) { await sheet(page, s); await check(`シート:${s}`); }
  // レイアウトの見出しから開く、案件名・会期の欄と、「出力・設定」の中の欄（Version 7.2。開いている間だけ、画面にある）
  await page.locator('[data-testid="meta-toggle"]').click();
  await page.locator('[data-testid="meta-form"]').waitFor();
  eq(await page.locator('[data-testid="meta-form"] input').count(), 3, '前提: 案件名・開始日・終了日の欄がある');
  await check('レイアウト（案件名・会期の欄）');
  await page.locator('[data-testid="meta-close"]').click();
  await openTools(page);
  ok(await page.locator('[data-testid="paper-select"]').isVisible(), '前提: 「出力・設定」を開くと、用紙の欄が出る');
  await check('レイアウト（出力・設定）');
  await closeTools(page);
  await layerTo(page, '周辺環境（雛形）');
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
  const order = ['試算', 'レイアウト', 'スタッフ配置', '見積書', '基本情報', '試算'];
  for (const s of order) {
    for (const name of ['基本情報', 'スタッフ配置', 'レイアウト', '試算', '見積書']) {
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
  // スマホの幅では、ツールバー（「元に戻す」を含む）は、見出しの「出力・設定」を開くまで出ていない（Version 7.2）＝ページの先頭でも、右下の「元に戻す」が出ている
  eq([await page.locator('[data-testid="toolbar"]').isVisible(), await page.locator('[data-testid="undo-fab"]').count()], [false, 1], 'ツールバーを閉じている間は、ページの先頭でも、右下に出す');
  await openTools(page);
  await until(() => page.locator('[data-testid="undo-fab"]').count(), (c) => c === 0);
  eq([await page.locator('[data-testid="toolbar"]').isVisible(), await page.locator('[data-testid="undo-fab"]').count()], [true, 0], '上部のツールバーが見えている間は、出さない（ツールバーの「元に戻す」と、二重にしない）');
  await closeTools(page);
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
  // スマホの幅では、PDF・画像のボタンは、見出しの「出力・設定」の中（Version 7.2）
  ok(!(await page.getByRole('button', { name: /PDF ダウンロード/ }).isVisible()), '前提: スマホの幅では、開くまで、PDF のボタンは出ていない');
  await openTools(page);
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
const figurePoint = (page, kind, n = 24) => page.evaluate(([k, n]) => {
  const svg = document.querySelector('svg.layout-svg');
  const r = svg.getBoundingClientRect();
  const top = Math.max(r.top, 120), bottom = Math.min(r.bottom, window.innerHeight - 100);
  for (let j = 1; j < n; j++) for (let i = 2; i < n - 1; i++) {
    const x = r.left + (r.width * i) / n, y = top + ((bottom - top) * j) / n;
    const el = document.elementFromPoint(x, y);
    if (!el || el === svg || !svg.contains(el)) continue;
    const bg = el.tagName === 'rect' && el.parentNode === svg && el.getAttribute('fill') === '#faf9f6';
    const movable = !!el.closest('g[style*="cursor"]');
    if (k === 'other' ? !bg && !movable : movable) return { x, y };
  }
  return null;
}, [kind, n]);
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
  const pngSize = () => withTools(page, async () => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-testid="export-png"]').click()]);
    const b = await saved(dl);
    await page.waitForFunction(() => !document.querySelector('.toolbar button.primary')?.disabled);
    return [b.readUInt32BE(16), b.readUInt32BE(20)];
  });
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
  await layerTo(page, '周辺環境（雛形）');
  await page.locator('[data-testid="add-zone"]').click();
  const zoneLabel = page.locator('svg.layout-svg text', { hasText: /^区画名$/ });
  await zoneLabel.waitFor();
  // 図の上で、区画の端（ほかのものが重なっていない所）を押して選ぶ。
  // Version 6.4 から、「周辺環境（雛形）」の層でも、備品が重なった所を押すと、備品のほうが選ばれて、「パーツ配置」に切り替わる（R1）。
  // 「パーツ配置」の間は、区画は、押しても選ばれないので、備品に当たったら、層を戻してから、次の所を試す
  const zoneBox = () => page.evaluate(() => {
    const r = [...document.querySelectorAll('svg.layout-svg rect')].find((x) => x.getAttribute('fill-opacity') === '0.62' || x.getAttribute('stroke-dasharray') === '14 8');
    const b = (r ?? document.querySelector('svg.layout-svg')).getBoundingClientRect();
    return { x: b.left, y: b.top, w: b.width, h: b.height, found: !!r };
  });
  await center(zoneLabel);
  ok((await zoneBox()).found, '前提: 図に区画の枠がある');
  const panel = selPanel(page);
  let picked = false;
  for (const [fx, fy] of [[0.5, 0.5], [0.12, 0.12], [0.88, 0.12], [0.12, 0.88], [0.88, 0.88], [0.5, 0.1], [0.5, 0.9]]) {
    if ((await layerOn(page)) !== '周辺環境（雛形）') await layerTo(page, '周辺環境（雛形）');
    await center(zoneLabel);
    const zb = await zoneBox();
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
  await layerTo(page, '周辺環境（雛形）');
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
  await layerTo(page, 'パーツ配置');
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
  // 拡大した図では、細かい目で探す（会期の 1 行は、高さ 12px ほど。24 等分＝約 15px おきの目だと、行が、目の間に落ちることがある）
  p = await figurePoint(page, 'other', 96);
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
  await layerTo(page, '周辺環境（雛形）');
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
  await layerTo(page, '周辺環境（雛形）');
  await page.locator('[data-testid="add-zone"]').click();
  const row = page.locator('.editor__envgrid tbody tr', { has: page.locator('.grid__ro', { hasText: '区画（コンテンツ）' }) });
  const setCell = async (c, v) => { const el = row.locator(`[data-c="${c}"]`); await center(el); await el.fill(String(v)); await el.press('Enter'); };
  await setCell('x', 0);
  await setCell('y', 0);
  // 出力して、「出力済み」にする
  await withTools(page, async () => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-testid="export-png"]').click()]);
    await saved(dl);
    await page.waitForFunction(() => !document.querySelector('.toolbar button.primary')?.disabled);
  });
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
  await layerTo(page, '周辺環境（雛形）');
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
  await layerTo(page, 'パーツ配置');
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

// Q. 図のそばの「追加」の欄・数値での入力・スマホでの並び順・ボタンの文字の選択（Version 6.3・Issue #107。iPhone 相当の幅・タッチ）
//    本番での利用で見つかった課題: 「＋」の連打／周辺環境の層では備品を足せない／図と編集の欄を行き来する縦スクロール／「元に戻す」で文字が選択される
/** 保存してあるデータ（この端末だけのデータ） */
const appData = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('kkl_workshop_v1')));
/** 開いている案件（サンプルの「ikyu」）の図 */
const openLayout = async (page) => (await appData(page)).projects.find((x) => x.name === 'ikyu').layout;
const layerOn = (page) => page.locator('.toolbar .seg button.is-on').innerText();
/** 「選択中」の欄の、周辺環境の [X, Y, 幅, 奥行] */
const envBox = async (page) => { const m = /位置 X (-?\d+) \/ Y (-?\d+)・([\d.]+)×([\d.]+)cm/.exec(await selPanel(page).locator('[data-testid="env-size"]').innerText()); return m.slice(1).map(Number); };
const selNum = (page, id) => selPanel(page).locator(`[data-testid="sel-${id}"]`);
/** 数値の欄に打って、Enter（iPhone では「完了」）で決める */
async function typeNum(page, id, text) {
  await selNum(page, id).fill(text);
  await selNum(page, id).press('Enter');
}
/** 図面上の点（cm）の、画面上の位置 */
const screenOf = (page, x, y) => page.evaluate(([cx, cy]) => {
  const svg = document.querySelector('svg.layout-svg');
  const q = new DOMPoint(cx, cy).matrixTransform(svg.getScreenCTM());
  return { x: q.x, y: q.y };
}, [x, y]);
/**
 * iPhone の Safari の動き（ボタン・図を押しても、入力欄からフォーカスが外れない＝欄を離れた合図が来ない）を模す:
 * 押したときに、ブラウザがフォーカスを移すのを、止める（押した合図・クリックは、ふだんどおり、本物の入力として届く）。入力欄を押したときは、止めない。
 * （合図をスクリプトから直接送る方法は、使わない。本物の入力と違って、合図を受ける処理の間に、画面の描き直しが入らない）
 */
const noFocusMove = (page) => page.evaluate(() => {
  if (window.__noFocusMove) return;
  window.__noFocusMove = (e) => { if (!(e.target instanceof Element && e.target.closest('input, textarea, select'))) e.preventDefault(); };
  document.addEventListener('mousedown', window.__noFocusMove, true);
});
const focusedTestId = (page) => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? '');

add('Q1', '図のそばの「追加」の欄から、層を切り替えずに、会場のもの（通路）も、備品（テーブル・L 字）も足せる。足したものは、選ばれた状態になる（層は、自動で切り替わる）。「元に戻す」で、1 つずつ戻る', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  eq(await layerOn(page), 'パーツ配置', '前提: 初めは、パーツ配置の層');
  const l0 = await openLayout(page);
  // 「追加」の欄は、図のすぐ上。指で押せる大きさ。ページは、横にはみ出さない
  const strip = await page.locator('[data-testid="quickadd"]').boundingBox(), fig = await figure(page).boundingBox();
  ok(strip.y + strip.height <= fig.y + 1, '「追加」の欄は、図の上に置くはずです');
  for (const id of ['quick-part-pt-table', 'quick-env-passage', 'quick-env-zone']) {
    const b = await page.locator(`[data-testid="${id}"]`).boundingBox();
    ok(b.height >= 40, `「追加」の欄のボタンが、指で押すには小さすぎます（${id}: 高さ ${Math.round(b.height)}）`);
  }
  eq(await overflowX(page), 0, '「追加」の欄を足しても、ページは横にはみ出さない');
  // パーツ配置の層のまま、通路（会場のもの）を足す → 通路が選ばれ、周辺環境の層になる
  await tapOn(page, page.locator('[data-testid="quick-env-passage"]'));
  await selPanel(page).locator('[data-testid="env-size"]').waitFor();
  ok((await selPanel(page).innerText()).includes('通路'), '足した通路が、選ばれていない');
  eq((await envBox(page)).slice(2), [600, 120], '足した通路の大きさ（初期値）');
  eq(await layerOn(page), '周辺環境（雛形）', '通路を足したあとの層');
  eq((await openLayout(page)).env.length, l0.env.length + 1, '周辺環境の数');
  // 周辺環境の層のまま、テーブル（備品）を足す → テーブルが選ばれ、パーツ配置の層になる
  await tapOn(page, page.locator('[data-testid="quick-part-pt-table"]'));
  await selPanel(page).locator('[data-testid="nudge"]').waitFor();
  await until(() => layerOn(page), (x) => x === 'パーツ配置');
  eq(await layerOn(page), 'パーツ配置', 'テーブルを足したあとの層');
  ok((await selPanel(page).innerText()).includes('テーブル 150×60'), '足したテーブルが、選ばれていない');
  eq((await posOf(page)).slice(2), [150, 60], '足したテーブルの大きさ');
  eq(await countOf(page, 'pt-table'), l0.items.filter((i) => i.partTypeId === 'pt-table').length + 1, 'テーブルの数');
  // 足したものは、そのまま動かせる（選び直さなくてよい）
  const p0 = await posOf(page);
  await tapOn(page, selPanel(page).getByRole('button', { name: '右へ動かす' }));
  eq((await until(() => posOf(page), (q) => q && q[0] === p0[0] + 5))[0], p0[0] + 5, '足した直後のテーブルを、微調整で動かせる');
  // 組み合わせ（L 字）も足せる。グループごと選ばれる
  await tapOn(page, page.locator('[data-testid="quick-comp-cp-l-a"]'));
  await until(() => selPanel(page).innerText(), (t) => t.includes('グループ: L字'));
  ok((await selPanel(page).innerText()).includes('グループ: L字'), '足した L 字が、グループごと選ばれていない');
  eq((await openLayout(page)).items.length, l0.items.length + 1 + 3, 'L 字（3 台）を足したあとの、パーツの数');
  // 「元に戻す」で、1 つずつ戻る（L 字 → 微調整 → テーブル → 通路）
  for (let i = 0; i < 4; i++) await undoTap(page);
  const l1 = await until(() => openLayout(page), (l) => l.items.length === l0.items.length && l.env.length === l0.env.length);
  eq([l1.items.length, l1.env.length], [l0.items.length, l0.env.length], 'すべて戻したあとの、パーツと周辺環境の数');
}, phone);

add('Q2', '選んだ周辺環境の幅・奥行・位置を、数値で決められる（「＋」を連打しなくてよい）。1 回の入力は、「元に戻す」1 回で戻る。図面の外に出る値は、端までに収まる。空欄は、何もしない', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await tapOn(page, page.locator('[data-testid="quick-env-passage"]'));
  await selPanel(page).locator('[data-testid="env-size"]').waitFor();
  const W = (await openLayout(page)).width, H = (await openLayout(page)).height;
  // 入力欄は、指で押せる大きさ・文字は 16px 以上（iPhone が、入力時に画面を拡大しない）
  for (const id of ['x', 'y', 'w', 'h']) {
    const b = await selNum(page, id).boundingBox();
    ok(b.height >= 40 && b.width >= 60, `数値の欄（${id}）が、小さすぎます（${Math.round(b.width)}×${Math.round(b.height)}）`);
    ok(parseFloat(await selNum(page, id).evaluate((el) => getComputedStyle(el).fontSize)) >= 16, `数値の欄（${id}）の文字が、16px 未満です`);
    eq(await selNum(page, id).getAttribute('inputmode'), 'decimal', `数値の欄（${id}）は、数字のキーボードを開く`);
  }
  const s0 = await envBox(page);
  eq([await selNum(page, 'w').inputValue(), await selNum(page, 'h').inputValue()], ['600', '120'], '数値の欄の、初めの値');
  // 幅 600 → 1000（5cm ずつなら 80 回）。奥行 120 → 200。位置は、変わらない
  await typeNum(page, 'w', '1000');
  eq(await until(() => envBox(page), (s) => s[2] === 1000), [s0[0], s0[1], 1000, 120], '幅を 1000 と打ったあと');
  await typeNum(page, 'h', '200');
  eq(await until(() => envBox(page), (s) => s[3] === 200), [s0[0], s0[1], 1000, 200], '奥行を 200 と打ったあと');
  // 位置
  await typeNum(page, 'x', '0');
  await typeNum(page, 'y', '300');
  eq(await until(() => envBox(page), (s) => s[0] === 0 && s[1] === 300), [0, 300, 1000, 200], '位置を X 0・Y 300 と打ったあと');
  // 図面より大きい値: 左上はそのままで、図面の端まで。欄には、収めた値が出る
  await typeNum(page, 'w', '99999');
  eq(await until(() => envBox(page), (s) => s[2] === W), [0, 300, W, 200], '図面より大きい幅を打ったあと（図面の幅まで）');
  eq(await until(() => selNum(page, 'w').inputValue(), (v) => v === String(W)), String(W), '欄に出る値（収めた値）');
  await typeNum(page, 'y', '99999');
  eq(await until(() => envBox(page), (s) => s[1] === H - 200), [0, H - 200, W, 200], '図面より下の位置を打ったあと（図面の中まで）');
  // 空欄・同じ値では、何も変わらない（「元に戻す」の履歴も、進まない＝下で確かめる）。空欄で決めたあとは、欄に、元の値が戻る
  await typeNum(page, 'w', '');
  await typeNum(page, 'h', '200');
  await sleep(150);
  eq(await envBox(page), [0, H - 200, W, 200], '空欄・同じ値を打ったあと');
  eq(await selNum(page, 'w').inputValue(), String(W), '空欄で決めたあとは、元の値に戻る');
  // 全角の数字・小数も受け取る
  await typeNum(page, 'h', '１５０.５');
  eq((await until(() => envBox(page), (s) => s[3] === 150.5))[3], 150.5, '全角で打った奥行（150.5）');
  // これまでの「−／＋」も、そのまま使える。数値の欄も、変わる
  await tapOn(page, selPanel(page).getByRole('button', { name: '幅を狭くする' }));
  eq((await until(() => envBox(page), (s) => s[2] === W - 5))[2], W - 5, '「幅 −」を押したあと');
  eq(await until(() => selNum(page, 'w').inputValue(), (v) => v === String(W - 5)), String(W - 5), '「幅 −」のあと、数値の欄も変わる');
  // 「元に戻す」は、1 回の入力ごとに、1 回（戻すと、選択は外れるので、保存してある図で確かめる）
  const passage = async () => { const e = (await openLayout(page)).env.filter((x) => x.kind === 'passage').slice(-1)[0]; return [e.x, e.y, e.w, e.h]; };
  eq(await passage(), [0, H - 200, W - 5, 150.5], '前提: 保存してある図の、足した通路');
  const steps = [
    [[0, H - 200, W, 150.5], '「幅 −」'], [[0, H - 200, W, 200], '奥行（全角）'], [[0, 300, W, 200], '位置 Y（図面の中まで）'], [[0, 300, 1000, 200], '幅（図面の幅まで）'],
    [[0, s0[1], 1000, 200], '位置 Y'], [[s0[0], s0[1], 1000, 200], '位置 X'], [[s0[0], s0[1], 1000, 120], '奥行'], [[s0[0], s0[1], 600, 120], '幅'],
  ];
  for (const [want, name] of steps) {
    await undoTap(page);
    eq(await until(passage, (x) => same(x, want)), want, `「元に戻す」: ${name} を戻したあと（空欄・同じ値は、履歴に残っていない）`);
  }
}, phone);

add('Q3', 'パーツも、位置を数値で決められる（グループは、まとめて動く）。大きさは、パーツマスタの寸法（1 台ごとには、変えられない）', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await tapOn(page, page.locator('[data-testid="quick-part-pt-table"]'));
  await selPanel(page).locator('[data-testid="nudge"]').waitFor();
  eq(await selNum(page, 'w').count(), 0, 'パーツには、大きさの欄は出さない');
  ok((await selPanel(page).locator('[data-testid="item-size-hint"]').innerText()).includes('パーツマスタの寸法'), '大きさを変えられない理由の案内');
  await typeNum(page, 'x', '700');
  await typeNum(page, 'y', '40');
  eq(await until(() => posOf(page), (q) => q && q[0] === 700 && q[1] === 40), [700, 40, 150, 60], 'テーブルの位置を、数値で決めたあと');
  // 図面の外: 中まで
  await typeNum(page, 'x', '-50');
  eq((await until(() => posOf(page), (q) => q && q[0] === 0))[0], 0, 'マイナスの位置を打ったあと（図面の左端まで）');
  // 指で、0 の入っている欄に触れると、空欄になる（触れただけでは、全選択にならないので、0 が残ると、「25」と打ったつもりが「025」「250」になる）
  await tapEnd(page, selNum(page, 'x'));
  eq(await until(() => selNum(page, 'x').inputValue(), (v) => v === ''), '', '0 の欄に触れたときの表示（空欄）');
  await type(page, '25');
  await selNum(page, 'x').press('Enter');
  eq((await until(() => posOf(page), (q) => q && q[0] === 25))[0], 25, '指で触れて、25 と打ったあとの位置 X');
  // 触れただけで、何も打たずに離れても、変わらない
  await tapEnd(page, selNum(page, 'y'));
  await selNum(page, 'y').press('Enter');
  await sleep(120);
  eq((await posOf(page)).slice(0, 2), [25, 40], '触れただけで離れたあとの位置');
  // グループ（L 字）: 選んでいる 1 台の位置を打つと、まとめて、同じだけ動く
  await tapOn(page, page.locator('[data-testid="quick-comp-cp-l-a"]'));
  await until(() => selPanel(page).innerText(), (t) => t.includes('グループ: L字'));
  const group = async () => { const l = await openLayout(page); const g = l.items[l.items.length - 1].groupId; return l.items.filter((i) => i.groupId === g).map((i) => [i.x, i.y]); };
  const g0 = await group(), q0 = await posOf(page);
  await typeNum(page, 'x', String(q0[0] + 200));
  const g1 = await until(group, (g) => g[0][0] !== g0[0][0]);
  eq(g1, g0.map(([x, y]) => [x + 200, y]), 'L 字の 3 台が、まとめて 200cm 動く');
  await undoTap(page);
  eq(await until(group, (g) => g[0][0] === g0[0][0]), g0, '「元に戻す」1 回で、3 台とも戻る');
}, phone);

add('Q4', '数値を打ったあと、「完了」を押さずに、図の上のもの・ほかのボタン・下のタブを押しても、打った値は、打ち始めたときに選んでいたものに決まる（iPhone では、ボタンを押しても、欄を離れた合図が来ない）。ほかのものには、入らない。決まったあとは、欄に、決まった値が出る', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const envs = async () => (await openLayout(page)).env;
  const n0 = (await envs()).length;
  // 柱を 2 本足して、離して置く（柱は、ほかのものより上に描かれるので、図の上で、確実に押せる）
  await tapOn(page, page.locator('[data-testid="quick-env-pillar"]'));
  await selPanel(page).locator('[data-testid="env-size"]').waitFor();
  await typeNum(page, 'x', '300');
  await typeNum(page, 'y', '300');
  await tapOn(page, page.locator('[data-testid="quick-env-pillar"]'));
  await until(() => envs(), (e) => e.length === n0 + 2);
  await until(() => envBox(page), (s) => s[0] !== 300);
  await typeNum(page, 'x', '600');
  await typeNum(page, 'y', '300');
  eq(await until(() => envBox(page), (s) => s[0] === 600 && s[1] === 300), [600, 300, 60, 60], '前提: 2 本目の柱を選んでいる');
  const pillars = async () => (await envs()).filter((e) => e.kind === 'pillar').slice(-2).map((e) => [e.x, e.y, e.w, e.h]);
  eq(await pillars(), [[300, 300, 60, 60], [600, 300, 60, 60]], '前提: 柱 2 本の位置と大きさ');
  await noFocusMove(page);                                  // ここから先は、iPhone と同じく、ボタン・図を押しても、フォーカスが動かない
  // (1) 幅を打って、「完了」を押さずに、図の上で、1 本目の柱を押す → 打った値は、2 本目に入る。1 本目は、変わらず、選ばれる
  await selNum(page, 'w').fill('90');
  await showFigure(page);
  eq(await focusedTestId(page), 'sel-w', '前提: フォーカスは、幅の欄にある');
  const at = await screenOf(page, 330, 330);
  await page.touchscreen.tap(at.x, at.y);
  eq(await until(pillars, (x) => x[1][2] === 90), [[300, 300, 60, 60], [600, 300, 90, 60]], '図の上で、ほかの柱を押したあと（打った幅は、打ち始めたときの柱に入る）');
  eq(await until(() => envBox(page), (s) => s[0] === 300), [300, 300, 60, 60], '押した柱（1 本目）が選ばれる');
  eq(await selNum(page, 'w').inputValue(), '60', '新しく選んだ柱の欄には、その柱の値が出る（前の柱へ打った値は、残らない）');
  // (2) 奥行を打って、フォーカスを欄に残したまま、「複製」を押す → 先に、打った値が決まり、複製にも、その値が入る
  await selNum(page, 'h').fill('75');
  eq(await focusedTestId(page), 'sel-h', '前提: フォーカスは、奥行の欄にある');
  await tapOn(page, selPanel(page).locator('[data-testid="duplicate"]'));
  const e2 = await until(() => envs(), (e) => e.length === n0 + 3);
  eq(e2.length, n0 + 3, '複製したあとの、周辺環境の数');
  const ps = e2.filter((e) => e.kind === 'pillar').slice(-3).map((e) => [e.w, e.h]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  eq(ps, [[60, 75], [60, 75], [90, 60]], '打った奥行（75）は、元の柱と、その複製に入る。もう 1 本は、変わらない');
  // (3) 図面より大きい幅を打って、フォーカスを欄に残したまま、「幅 −」を押す → 打った値が決まり（図面の端まで）、そこから 5cm 狭くなる。
  //     欄には、打った文字ではなく、決まったあとの値が出る（フォーカスは、欄から外れる）
  await until(() => envBox(page), (s) => s[3] === 75);
  const b3 = await envBox(page), W = (await openLayout(page)).width;
  await selNum(page, 'w').fill('99999');
  await tapOn(page, selPanel(page).getByRole('button', { name: '幅を狭くする' }));
  eq((await until(() => envBox(page), (s) => s[2] === W - b3[0] - 5))[2], W - b3[0] - 5, '図面より大きい幅を打って、「幅 −」を押したあと（図面の端まで − 5cm）');
  eq(await until(() => selNum(page, 'w').inputValue(), (v) => v === String(W - b3[0] - 5)), String(W - b3[0] - 5), '欄には、決まったあとの値が出る（打った「99999」が、残らない）');
  ok((await focusedTestId(page)) !== 'sel-w', '決まったあとは、フォーカスが、欄から外れる（iPhone では、キーボードが閉じる）');
  // (4) 位置を打って、フォーカスを欄に残したまま、下のタブ（エディタの外）を押して、ほかのシートへ移る（欄ごと消える）→ 打った値は、移る前に決まる
  const before = await envBox(page);
  await selNum(page, 'y').fill('500');
  eq(await focusedTestId(page), 'sel-y', '前提: フォーカスは、位置 Y の欄にある');
  await tapOn(page, page.locator('.sheettabs button', { hasText: '基本情報' }));
  await page.waitForSelector('.sheettabs button.is-on:has-text("基本情報")');
  const e3 = await until(() => envs(), (e) => e.some((x) => x.kind === 'pillar' && x.y === 500));
  eq(e3.filter((x) => x.kind === 'pillar' && x.y === 500).map((x) => [x.x, x.y, x.w, x.h]), [[before[0], 500, before[2], before[3]]], 'ほかのシートへ移ったあと（打った位置 Y は、選んでいた柱に入る）');
  eq(e3.length, n0 + 3, 'ほかのものは、増えも減りもしない');
}, phone);

add('Q5', 'スマホの幅では、図が、追加の表より上にある。「選択中」の欄は、図のすぐ下。何かを選んでも・足しても、図は、画面の中で動かない（ページが、勝手に送られない）', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const top = (sel) => page.locator(sel).first().boundingBox().then((b) => b.y);
  const order = async () => {
    const c = await page.locator('.editor__canvas').boundingBox(), sp = await selPanel(page).boundingBox();
    return { canvasTop: c.y, canvasBottom: c.y + c.height, sel: sp.y, selBottom: sp.y + sp.height, table: await top('.editor__side table.grid'), notes: await top('.panel--notes') };
  };
  const o = await order();
  ok(o.canvasTop < o.table, `図が、パーツの表より下にあります（図 ${Math.round(o.canvasTop)} ／ 表 ${Math.round(o.table)}）`);
  ok(o.sel >= o.canvasBottom - 1 && o.sel < o.table, '「選択中」の欄は、図のすぐ下（パーツの表より上）のはずです');
  ok(o.table < o.notes, '注記の欄は、パーツの表の下のはずです');
  // 図を画面に出して、パーツを選ぶ: 図の位置も、ページの位置も、変わらない（「選択中」の欄が伸びるだけ）
  await showFigure(page);
  const label = page.locator('svg.layout-svg tspan', { hasText: /^商談席1$/ });
  const y0 = await scrollYOf(page), f0 = (await figure(page).boundingBox()).y, h0 = (await selPanel(page).boundingBox()).height;
  const b = await label.boundingBox();
  await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
  await selPanel(page).locator('[data-testid="nudge"]').waitFor();
  await sleep(250);
  ok((await selPanel(page).boundingBox()).height > h0 + 100, '前提: 選ぶと、「選択中」の欄が伸びる');
  ok(near(await scrollYOf(page), y0, 1), `パーツを選んだら、ページが送られた（${y0} → ${await scrollYOf(page)}）`);
  ok(near((await figure(page).boundingBox()).y, f0, 1), 'パーツを選んだら、図が、画面の中で動いた');
  // 周辺環境の層でも、同じ並び（図 → 選択中 → 追加の欄）。「追加」の欄から足しても、図は動かない
  // 図の欄（「追加」・拡大縮小・図）の上端を、画面上部の固定の見出しのすぐ下に合わせると、図の全体まで、1 画面に収まる（下のタブに隠れない）
  await page.locator('.editor__canvas').evaluate((el) => {
    const head = Math.max(0, ...[...document.querySelectorAll('.app__head, .spacebar, .pv__head--layout')].filter((x) => ['sticky', 'fixed'].includes(getComputedStyle(x).position)).map((x) => x.getBoundingClientRect().bottom));
    window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - head - 2);
  });
  await sleep(250);
  const headBottom = await fixedBottom(page);
  ok(headBottom > 40, `前提: 画面の上に、固定の見出しがある（下端 ${Math.round(headBottom)}）`);
  const tabsTop = (await page.locator('.sheettabs').boundingBox()).y;
  const chip = await page.locator('[data-testid="quick-env-zone"]').boundingBox(), zoom = await page.locator('[data-testid="zoombar"]').boundingBox(), figNow = await figure(page).boundingBox();
  ok(chip.y >= headBottom - 0.5, `「追加」の欄が、固定の見出しに隠れています（${Math.round(chip.y)} ／ 見出しの下端 ${Math.round(headBottom)}）`);
  ok(zoom.y >= chip.y + chip.height - 0.5 && figNow.y >= zoom.y + zoom.height - 0.5, '並びは、「追加」→ 拡大縮小 → 図 のはずです');
  ok(figNow.y + figNow.height <= tabsTop + 0.5, `「追加」の欄・拡大縮小・図の全体が、1 画面に収まりません（図の下端 ${Math.round(figNow.y + figNow.height)} ／ 下のタブの上端 ${Math.round(tabsTop)}）`);
  const y1b = await scrollYOf(page), f1b = figNow.y;
  await page.touchscreen.tap(chip.x + chip.width / 2, chip.y + chip.height / 2);
  await selPanel(page).locator('[data-testid="env-size"]').waitFor();
  await sleep(250);
  ok(near(await scrollYOf(page), y1b, 1), `区画を足したら、ページが送られた（${y1b} → ${await scrollYOf(page)}）`);
  ok(near((await figure(page).boundingBox()).y, f1b, 1), '区画を足したら、図が、画面の中で動いた');
  const c2 = await page.locator('.editor__canvas').boundingBox(), sp2 = await selPanel(page).boundingBox();
  const envAdd = await page.locator('.editor__side > .panel', { hasText: '周辺環境を追加' }).boundingBox();
  ok(sp2.y >= c2.y + c2.height - 1 && sp2.y < envAdd.y, '周辺環境の層でも、「選択中」の欄は、図のすぐ下（これまでの追加の欄より上）のはずです');
  eq(await overflowX(page), 0, 'ページは、横にはみ出さない');
}, phone);

add('Q6', 'ボタンには、文字を選択させない・続けて押しても画面を拡大しない指定が入っている（iPhone で、「元に戻す」などを続けて押す・長押しすると、文字が選択されていた）。入力欄は、これまでどおり選択できる', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await tapOn(page, page.locator('[data-testid="quick-env-passage"]'));
  await selPanel(page).locator('[data-testid="env-size"]').waitFor();
  await showFigure(page);
  await page.locator('[data-testid="undo-fab"] button').waitFor();
  const styles = await page.evaluate(() => {
    const pick = (sel) => [...document.querySelectorAll(sel)].filter((el) => el.getClientRects().length > 0);
    const of = (el) => { const c = getComputedStyle(el); return { text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 12), userSelect: c.userSelect || c.webkitUserSelect, touchAction: c.touchAction }; };
    return {
      buttons: pick('.editor button, .undofab button, .sheettabs button, .app__tabs button').map(of),
      around: pick('.nudge__label, .stepper span, .zoombar__pct, .quickadd__label').map(of),
    };
  });
  ok(styles.buttons.length >= 20, `前提: 画面にボタンがある（${styles.buttons.length} 個）`);
  const bad = styles.buttons.filter((b) => b.userSelect !== 'none' || b.touchAction !== 'manipulation');
  eq(bad, [], '文字を選択できる・続けて押すと拡大するボタン');
  eq(styles.around.filter((b) => b.userSelect !== 'none'), [], 'ボタンのまわりの文字（見出し・数）も、選択されない');
  // （続けて押したときに、実際に選択されないことは、ここでは確かめられない。Chromium は、もともと、ボタンの文字を選択しない。確かめているのは、指定が入っていること）
  // 入力欄の文字は、これまでどおり、選択できる（打ち直すため）
  await tapOn(page, page.locator('[data-testid="quick-env-passage"]'));
  await selPanel(page).locator('[data-testid="env-label"]').waitFor();
  eq(await selPanel(page).locator('[data-testid="env-label"]').evaluate((el) => getComputedStyle(el).userSelect), 'auto', '入力欄は、選択できる');
}, phone);

add('Q7', '案件の中で、会場のもの（通路）を足して、大きさ・位置を変えても、会場マスタの雛形・ほかの案件は、変わらない', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const d0 = await appData(page);
  const others = (d) => JSON.stringify(d.projects.filter((x) => x.name !== 'ikyu'));
  ok(d0.projects.length >= 2 && d0.venues.length >= 1, '前提: サンプルに、案件が 2 件以上・会場が 1 件以上ある');
  await tapOn(page, page.locator('[data-testid="quick-env-passage"]'));
  await selPanel(page).locator('[data-testid="env-size"]').waitFor();
  await typeNum(page, 'w', '900');
  await typeNum(page, 'x', '100');
  await tapOn(page, page.locator('[data-testid="quick-part-pt-banner"]'));
  await selPanel(page).locator('[data-testid="nudge"]').waitFor();
  const d1 = await until(() => appData(page), (d) => d.projects.find((x) => x.name === 'ikyu').layout.items.length === d0.projects.find((x) => x.name === 'ikyu').layout.items.length + 1);
  const l0 = d0.projects.find((x) => x.name === 'ikyu').layout, l1 = d1.projects.find((x) => x.name === 'ikyu').layout;
  eq([l1.env.length, l1.items.length], [l0.env.length + 1, l0.items.length + 1], 'この案件の図には、通路とバナーが増える');
  ok(l1.env.some((e) => e.kind === 'passage' && e.w === 900 && e.x === 100), 'この案件の通路は、打った大きさ・位置になる');
  eq(JSON.stringify(d1.venues), JSON.stringify(d0.venues), '会場マスタ（雛形を含む）は、変わらない');
  eq(others(d1), others(d0), 'ほかの案件は、変わらない');
  eq(JSON.stringify(d1.partTypes), JSON.stringify(d0.partTypes), 'パーツマスタは、変わらない');
}, phone);

add('Q8', '会場の雛形の編集でも、図のそばの「追加」の欄（会場のものだけ）と、数値での入力が使える。備品・区画・動線は、出ない', async ({ page }) => {
  await loadSample(page);
  await tab(page, '会場');
  await page.getByRole('button', { name: '雛形を編集' }).click();
  await page.locator('[data-testid="quickadd"]').waitFor();
  eq(await page.locator('[data-testid="quickadd-parts"]').count(), 0, '雛形の編集では、備品の「追加」は出さない');
  eq(await page.locator('[data-testid="quick-env-zone"], [data-testid="quick-env-flow"]').count(), 0, '雛形の編集では、区画・動線の「追加」は出さない');
  const rows = () => page.locator('.editor__envgrid tbody tr').count();
  const n0 = await rows();
  await tapOn(page, page.locator('[data-testid="quick-env-wall"]'));
  await selPanel(page).locator('[data-testid="env-size"]').waitFor();
  eq(await until(rows, (n) => n === n0 + 1), n0 + 1, '壁を足したあとの、周辺環境の数');
  ok((await selPanel(page).innerText()).includes('壁・扉'), '足した壁が、選ばれていない');
  await typeNum(page, 'w', '450');
  await typeNum(page, 'h', '3');
  eq((await until(() => envBox(page), (s) => s[2] === 450 && s[3] === 3)).slice(2), [450, 3], '壁の長さ 450・太さ 3 を、数値で決めたあと（細いものも、打った値のとおり）');
  const venue = (await appData(page)).venues.find((v) => v.template.env.some((e) => e.kind === 'wall' && e.w === 450 && e.h === 3));
  ok(venue, '雛形に、打った大きさの壁が入っていない');
}, phone);

add('Q9', 'PC（マウス）でも、「追加」の欄から足せて、数値で決められる。欄を離れる（ほかのボタンを押す）と決まる。これまでの層の切り替え・表の「＋」も、そのまま使える', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const l0 = await openLayout(page);
  // 「追加」の欄は、横に送らなくても、全部が見える（折り返す）
  const strip = await page.locator('[data-testid="quickadd"]').boundingBox();
  for (const id of ['quick-part-pt-eye', 'quick-comp-cp-row2', 'quick-env-nogo']) {
    const b = await page.locator(`[data-testid="${id}"]`).boundingBox();
    ok(b.x >= strip.x - 0.5 && b.x + b.width <= strip.x + strip.width + 0.5, `「追加」の欄のボタン（${id}）が、欄の外にはみ出しています`);
  }
  await page.locator('[data-testid="quick-env-wall"]').click();
  await selPanel(page).locator('[data-testid="env-size"]').waitFor();
  eq(await layerOn(page), '周辺環境（雛形）', '壁を足したあとの層');
  // 打って、Enter を押さずに、ほかのボタン（選択を拡大）を押す → 欄を離れた時点で決まる
  await selNum(page, 'w').fill('820');
  await page.locator('[data-testid="zoom-fit"]').click();
  eq((await until(() => envBox(page), (s) => s[2] === 820))[2], 820, '欄を離れたあとの幅');
  await page.locator('[data-testid="zoom-reset"]').click();
  // Tab で次の欄へ移っても、決まる
  await selNum(page, 'x').fill('15');
  await page.keyboard.press('Tab');
  eq((await until(() => envBox(page), (s) => s[0] === 15))[0], 15, 'Tab で欄を移ったあとの位置 X');
  // これまでの操作: 表の「＋ 通路」・層の切り替え・パーツの表の「＋」
  await page.getByRole('button', { name: '＋ 通路' }).click();
  eq((await until(() => openLayout(page), (l) => l.env.length === l0.env.length + 2)).env.length, l0.env.length + 2, '表の「＋ 通路」で足したあとの数');
  await layerTo(page, 'パーツ配置');
  await page.getByRole('button', { name: '椅子（制作席）を増やす' }).click();
  eq(await until(() => countOf(page, 'pt-chair'), (c) => c === l0.items.filter((i) => i.partTypeId === 'pt-chair').length + 1), l0.items.filter((i) => i.partTypeId === 'pt-chair').length + 1, '表の「＋」で足したあとの、椅子の数');
  eq(await selPanel(page).locator('[data-testid="nudge"]').count(), 0, '表の「＋」で足したものは、これまでどおり、選ばれない（続けて押す間に、欄の高さが変わらないように）');
});

add('Q10', '会場の雛形の編集で、数値を打ちかけたまま（「完了」を押さずに）、その会場の行を削除しても、会場は、削除されたまま（打ちかけの値の保存で、会場が戻らない）。ほかの会場は、変わらない', async ({ page }) => {
  await loadSample(page);
  await tab(page, '会場');
  // 会場を 1 つ足して（2 行目）、その雛形を編集する
  await page.getByRole('button', { name: '＋ 会場を追加' }).click();
  const d0 = await until(() => appData(page), (d) => d.venues.length === 2);
  eq(d0.venues.length, 2, '前提: 会場が 2 つ');
  const firstVenue = JSON.stringify(d0.venues[0]);
  // スマホの幅では、会場は、カードで並ぶ（Version 6.4。会場名と「雛形を編集」が、横スクロールで離れない）。
  // 会場費・別名・削除の表は、たたんであるので、先に開いておく（数値を打ちかけてから開くと、開くために押した時点で、打った値が決まってしまう）
  await page.locator('[data-testid="venue-table"] summary').click();
  const row = page.locator('.grid tbody tr').nth(1);
  await page.locator('[data-testid="venue-card"]').nth(1).locator('[data-testid="venue-edit-template"]').click();
  await tapOn(page, page.locator('[data-testid="quick-env-passage"]'));
  await selPanel(page).locator('[data-testid="env-size"]').waitFor();
  const d1 = await until(() => appData(page), (d) => d.venues[1].template.env.length === 1);
  eq(d1.venues[1].template.env.length, 1, '前提: 足した会場の雛形に、通路が 1 つ');
  // 幅を打ちかけて、フォーカスを欄に残したまま（iPhone の動き）、その会場の行の「×」を押す
  await noFocusMove(page);
  await selNum(page, 'w').fill('777');
  eq(await focusedTestId(page), 'sel-w', '前提: フォーカスは、幅の欄にある');
  await tapOn(page, row.locator('button[title="この行を削除"]'));
  const d2 = await until(() => appData(page), (d) => d.venues.length === 1);
  await sleep(300);
  const d3 = await appData(page);
  eq(d3.venues.length, 1, '削除したあとの、会場の数（打ちかけの値の保存で、会場が戻っていない）');
  eq(JSON.stringify(d3.venues[0]), firstVenue, '残った会場は、変わらない');
  eq(d2.venues.length, 1, '削除した直後の、会場の数');
  eq(await page.locator('[data-testid="quickadd"]').count(), 0, '雛形の編集の欄は、閉じる');
}, phone);

add('Q11', '数値を打っている途中で、ページを送っても・図の何もない所をなぞっても・図の何もない所から 2 本の指で拡大しても、打ちかけの値は、まだ決まらない（「1200」の途中の「12」が、図に入らない）。ボタンを押すと、1 回分として決まる', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await tapOn(page, page.locator('[data-testid="quick-env-passage"]'));
  await selPanel(page).locator('[data-testid="env-size"]').waitFor();
  const passage = async () => { const e = (await openLayout(page)).env.filter((x) => x.kind === 'passage').slice(-1)[0]; return [e.w, e.h]; };
  eq(await passage(), [600, 120], '前提: 足した通路の大きさ');
  await noFocusMove(page);
  const t = await touches(page);
  await selNum(page, 'w').fill('12');
  // (1) 「選択中」の欄の上を、指でなぞって、ページを送る
  const title = await selPanel(page).locator('.panel__title').boundingBox();
  let y0 = await scrollYOf(page);
  await t.drag({ x: title.x + 40, y: title.y + 8 }, 0, -90);
  ok((await until(() => scrollYOf(page), (y) => y > y0 + 40)) > y0 + 40, '前提: なぞると、ページが送られる');
  // (2) 図の何もない所を、指でなぞる（ページが送られる）
  await showFigure(page);
  let p = await bgPoint(page);
  ok(p, '前提: 図の中に、何も置かれていない所がある');
  y0 = await scrollYOf(page);
  await t.drag(p, 0, -80);
  ok((await until(() => scrollYOf(page), (y) => y > y0 + 40)) > y0 + 40, '前提: 図の何もない所をなぞると、ページが送られる');
  // (3) 2 本の指で、図を拡大する（指を置くのは、何もない所の両側。動かせるものの上に置いた指は、「動かし始め」として扱われ、その時点で、打った値が決まる）
  await showFigure(page);
  p = await bgPoint(page);
  ok(p, '前提: 図の中に、何も置かれていない所がある');
  await t.pinch(p, 6, 60);
  ok((await until(() => zoomPct(page), (z) => z !== '100%')) !== '100%', '前提: 2 本の指で、図が拡大される');
  await sleep(200);
  eq(await passage(), [600, 120], 'なぞった・拡大しただけでは、打ちかけの「12」は、図に入らない');
  eq(await selNum(page, 'w').inputValue(), '12', '打ちかけの文字は、欄に残っている');
  eq(await focusedTestId(page), 'sel-w', 'フォーカスも、欄に残っている（続きを打てる）');
  eq(await page.getByRole('button', { name: /元に戻す/ }).first().isEnabled(), true, '前提: 通路を足したので、「元に戻す」は押せる');
  // 続きを打って、ボタン（全体）を押す → 決まる（1 回分として）。図の上のものを押して決まることは、Q4 の (1)
  await selNum(page, 'w').fill('1200');
  await tapOn(page, page.locator('[data-testid="zoom-reset"]'));
  eq(await until(passage, (x) => x[0] === 1200), [1200, 120], '続きを打って、ボタン（全体）を押したあと');
  await undoTap(page);
  eq(await until(passage, (x) => x[0] === 600), [600, 120], '「元に戻す」1 回で、打つ前の幅に戻る（途中の「12」は、履歴に無い）');
}, phone);

add('Q12', 'スマホの幅で、パーツの表の「−」を押して、選んでいたパーツが消えても（「選択中」の欄が縮んでも）、押した「−」は、指の下から動かない（続けて押しても、ほかの行のボタンに当たらない）', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const counts = async () => { const l = await openLayout(page); const m = {}; for (const i of l.items) m[i.partTypeId] = (m[i.partTypeId] ?? 0) + 1; return m; };
  const c0 = await counts();
  // 椅子を足す（足した椅子が、選ばれる）→ パーツの表の、椅子の「−」を、画面に出す
  await tapOn(page, page.locator('[data-testid="quick-part-pt-chair"]'));
  await selPanel(page).locator('[data-testid="nudge"]').waitFor();
  const minus = page.getByRole('button', { name: '椅子（制作席）を減らす' });
  await center(minus);
  await sleep(250);
  const b0 = await minus.boundingBox(), h0 = (await selPanel(page).boundingBox()).height;
  const at = { x: b0.x + b0.width / 2, y: b0.y + b0.height / 2 };
  eq(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.getAttribute('aria-label') ?? '', [at.x, at.y]), '椅子（制作席）を減らす', '前提: 押す位置にあるのは、椅子の「−」（ほかのものに隠れていない）');
  // 1 回目: 足した椅子（＝選んでいたもの）が消える。「選択中」の欄は縮むが、「−」は、同じ位置にある
  await page.touchscreen.tap(at.x, at.y);
  await until(counts, (c) => c['pt-chair'] === c0['pt-chair']);
  await sleep(250);
  ok((await selPanel(page).boundingBox()).height < h0 - 100, '前提: 選んでいた椅子が消えて、「選択中」の欄が縮む');
  const b1 = await minus.boundingBox();
  ok(near(b1.y, b0.y, 2), `「−」が、指の下から動いた（${Math.round(b0.y)} → ${Math.round(b1.y)}）`);
  // 2 回目: 同じ位置を、もう一度押す → 椅子が、もう 1 つ減る（ほかの種類は、変わらない）
  await sleep(300);
  await page.touchscreen.tap(at.x, at.y);
  const c2 = await until(counts, (c) => c['pt-chair'] === c0['pt-chair'] - 1);
  eq(c2, { ...c0, 'pt-chair': c0['pt-chair'] - 1 }, '同じ位置を 2 回押したあとの、パーツの数（椅子だけが、2 回分減る）');
  // 表のボタンを押した直後（1 秒以内）に、図の上のパーツに触れても、ページを送らない（「選択中」の欄が伸びるが、押した所を保つのは、表のボタンを押したときだけ。
  // 図に触れた時点で、覚えた位置は捨てる。捨てないと、欄が伸びた分だけ、ページが送られて、図が、指の下から動く）
  const plus = page.getByRole('button', { name: 'テーブル 150×60を増やす' });        // 表の 1 行目（図に、いちばん近い行）
  const label = page.locator('svg.layout-svg tspan', { hasText: /^ikyuアクセサリー$/ });   // 図の下のほうにあるパーツ
  // 図の上のパーツと、表の「＋」が、同じ画面に入る位置にする（パーツを、固定の見出しのすぐ下に。見出しの下端から 110px。
  // Version 7.2 から、スマホの幅のレイアウトの画面では、固定されるのは、案件の見出しだけ＝下端は、80px ではなく、50px ほど）
  const under = (await fixedBottom(page)) + 110;
  await label.evaluate((el, y) => window.scrollBy(0, el.getBoundingClientRect().top - y), under);
  await sleep(250);
  const pb = await plus.boundingBox(), lb = await label.boundingBox();
  /** その位置を押したときに、当たるもの（図の上の、動かせるものなら「図のパーツ」。ボタンなら、その名前） */
  const hit = (pt) => page.evaluate(([x, y]) => {
    const el = document.elementFromPoint(x, y);
    if (!el) return '';
    if (el.closest('svg.layout-svg')) return el.closest('g[style*="cursor"]') ? '図のパーツ' : '図';
    return el.getAttribute('aria-label') ?? el.textContent ?? el.tagName;
  }, pt);
  const plusAt = [pb.x + pb.width / 2, pb.y + pb.height / 2], labelAt = [lb.x + lb.width / 2, lb.y + lb.height / 2];
  eq([await hit(plusAt), await hit(labelAt)], ['テーブル 150×60を増やす', '図のパーツ'], '前提: 表の「＋」と、図の上のパーツが、同じ画面にあって、ほかのもの（右下の「元に戻す」など）に隠れていない');
  const hBefore = (await selPanel(page).boundingBox()).height, tables = c0['pt-table'];
  await page.touchscreen.tap(plusAt[0], plusAt[1]);                                    // 表の「＋」（テーブルが 1 つ増える。選ばれない）
  eq((await until(counts, (c) => c['pt-table'] === tables + 1))['pt-table'], tables + 1, '前提: 表の「＋」で、テーブルが 1 つ増える');
  // （足したテーブルが、ほかのパーツに重なって、図の下に警告が出ると、その分だけ、表が下がる。押した「＋」は、指の下に保たれ、図が、その分だけ上へ動く。図の上のパーツの位置を、測り直す）
  const lb2 = await label.boundingBox();
  const labelAt2 = [lb2.x + lb2.width / 2, lb2.y + lb2.height / 2];
  eq([await hit(labelAt2), near((await plus.boundingBox()).y, pb.y, 2)], ['図のパーツ', true], '前提: 図の上のパーツは、まだ画面にあり、表の「＋」は、押した位置から動いていない');
  const y0 = await scrollYOf(page);
  await page.touchscreen.tap(labelAt2[0], labelAt2[1]);                                // すぐに、図の上のパーツに触れる（選ばれて、「選択中」の欄が伸びる）
  await selPanel(page).locator('[data-testid="nudge"]').waitFor();
  ok((await selPanel(page).boundingBox()).height > hBefore + 100, '前提: パーツを選んで、「選択中」の欄が伸びる');
  await sleep(250);
  ok(near(await scrollYOf(page), y0, 1), `表のボタンを押した直後に、図の上のパーツを選んだら、ページが送られた（${y0} → ${await scrollYOf(page)}）`);
}, phone);

// R. 図を中心にした操作と、レイアウトへの導線（Version 6.4・Issue #107・#109。iPhone 相当の幅・タッチ）
//    本番での利用で見つかった課題: 備品と周辺環境の層を、何度も切り替える／選んだものへの操作が、図の下にあって、図と同時に見えない／
//    大きさを、指で変えられない／レイアウトを開くまでに、案件の一覧・基本情報を経由する／会場名と「雛形を編集」が、横スクロールで離れる
const bar = (page) => page.locator('[data-testid="selbar"]');
/** 画面の下に固定した帯のボタンを、指で押す（帯の中で、横に送ってから。ページは、動かさない） */
async function tapBar(page, id) {
  const btn = bar(page).locator(`[data-testid="${id}"]`);
  await btn.evaluate((el) => el.scrollIntoView({ inline: 'center', block: 'nearest' }));
  await sleep(120);
  const b = await btn.boundingBox();
  await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
  await sleep(150);
}
/** 図面上の点（cm）を、指で押す */
async function tapCm(page, x, y) {
  const q = await screenOf(page, x, y);
  await page.touchscreen.tap(q.x, q.y);
  await sleep(200);
}
/** 図面上の四角（cm）の中で、押すと、背景（何もない所）に当たる点（cm）。固定の見出し・下のタブに隠れていない所から探す */
const freeCmIn = (page, box) => page.evaluate(([x, y, w, h]) => {
  const svg = document.querySelector('svg.layout-svg');
  const m = svg.getScreenCTM();
  for (let j = 1; j < 12; j++) for (let i = 1; i < 12; i++) {
    const cx = x + (w * i) / 12, cy = y + (h * j) / 12;
    const q = new DOMPoint(cx, cy).matrixTransform(m);
    if (q.y < 130 || q.y > window.innerHeight - 130) continue;
    const el = document.elementFromPoint(q.x, q.y);
    if (el && el.tagName === 'rect' && el.parentNode === svg && el.getAttribute('fill') === '#faf9f6') return { x: cx, y: cy };
  }
  return null;
}, [box.x, box.y, box.w, box.h]);
/** 開いているシート（下のタブ） */
const sheetOn = (page) => page.locator('.sheettabs button.is-on').innerText();

add('R1', '層を切り替えずに、図の上の備品も、周辺環境（店舗など）も、触れて選べる。会場区画・通路・区画は、「パーツ配置」の間は選ばれず（押しそこねても、動かない）、何も選んでいないときに押すと出る「これを選ぶ」か、「周辺環境」の層で選べる。「周辺環境」の層の備品は、押して離すと選ばれて「パーツ配置」に戻り、なぞっただけでは動かない。重なっている所は、いまの層のものが選ばれる', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await showFigure(page);
  eq(await layerOn(page), 'パーツ配置', '前提: 初めは、パーツ配置の層');
  const l = await openLayout(page);
  const t = await touches(page);
  const offer = page.locator('[data-testid="offerbar"]');
  const envOf = async () => JSON.stringify((await openLayout(page)).env);
  const itemsOf = async () => JSON.stringify((await openLayout(page)).items);
  // (1) 「パーツ配置」のまま、周辺店舗に触れる → 選ばれる（層は、そのまま。大きさを変える ● が出る）
  const shop = l.env.find((e) => e.kind === 'shop' && e.label.includes('DECO'));
  ok(shop, '前提: サンプルの図に、周辺店舗（DECO HOME）がある');
  await tapCm(page, shop.x + shop.w / 2, shop.y + shop.h * 0.7);
  await selPanel(page).locator('[data-testid="env-size"]').waitFor();
  eq(await envBox(page), [shop.x, shop.y, shop.w, shop.h], '「パーツ配置」のまま、触れた店舗が選ばれる');
  ok((await bar(page).locator('[data-testid="selbar-name"]').innerText()).includes('周辺店舗'), '下の帯に、選んだものの種類が出る');
  eq(await layerOn(page), 'パーツ配置', '周辺環境を選んでも、層は、「パーツ配置」のまま');
  eq(await page.locator('[data-testid="resize-handle"]').count(), 1, '選んだ周辺環境には、大きさを変える ● が出る');
  // (2) 続けて、備品（商談席 1）に触れる → 備品が選ばれる（Version 6.6 から、備品にも ● が出る: 1 台ごとに、大きさを変えられる。U1）
  const label = page.locator('svg.layout-svg tspan', { hasText: /^商談席1$/ });
  const labelAt = async () => { const b = await label.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  const tapLabel = async () => { const q = await labelAt(); await page.touchscreen.tap(q.x, q.y); await sleep(200); };
  await tapLabel();
  await selPanel(page).locator('[data-testid="nudge"]').waitFor();
  const seat = await posOf(page);
  eq(await page.locator('[data-testid="resize-handle"]').count(), 1, '1 台だけ選んだ備品にも、大きさを変える ● が出る');
  // (3) 備品を選んだまま、会場区画の、何も置いていない所に触れる → 選択が外れるだけ（会場区画は、選ばれない。「これを選ぶ」も、まだ出ない）
  const booth = l.env.find((e) => e.kind === 'booth');
  const free = await freeCmIn(page, booth);
  ok(free, '前提: 会場区画の中に、何も置いていない所がある（「パーツ配置」の間、会場区画は、何もない所と同じに当たる）');
  await tapCm(page, free.x, free.y);
  eq(await bar(page).count(), 0, '「パーツ配置」の間は、会場区画に触れても、選ばれない');
  eq(await selPanel(page).locator('[data-testid="env-size"], [data-testid="nudge"]').count(), 0, '「選択中」の欄も、空のまま');
  eq(await offer.count(), 0, '選択を外すために押した 1 回目では、「これを選ぶ」を出さない');
  // (3') 何も選んでいないときに、もう一度、同じ所に触れる → まだ選ばれないが、画面の下に「これを選ぶ」が出る（どれのことかも出る）
  await tapCm(page, free.x, free.y);
  await offer.waitFor();
  eq(await offer.locator('[data-testid="offerbar-name"]').innerText(), '会場区画', '「これを選ぶ」の帯に出る名前');
  eq([await bar(page).count(), await selPanel(page).locator('[data-testid="env-size"]').count(), await layerOn(page)], [0, 0, 'パーツ配置'], '「これを選ぶ」が出ただけでは、選ばれない（層も、そのまま）');
  const ob = await offer.boundingBox(), tabs = await page.locator('.sheettabs').boundingBox();
  ok(near(ob.y + ob.height, tabs.y, 1.5) && (await offer.locator('[data-testid="offer-select"]').boundingBox()).height >= 44, '「これを選ぶ」の帯は、下のタブのすぐ上にあり、ボタンは、指で押せる大きさ');
  //      そのまま、同じ所から上へなぞる → ページが送られるだけ（会場区画は、動かない）。図に触れたら、「これを選ぶ」は消える
  const y0 = await scrollYOf(page);
  await t.drag(await screenOf(page, free.x, free.y), 0, -80);
  ok((await scrollYOf(page)) > y0 + 40, `会場区画の上をなぞっても、ページが送られない（${y0} → ${await scrollYOf(page)}）`);
  eq([await envOf(), await offer.count(), await bar(page).count()], [JSON.stringify(l.env), 0, 0], 'なぞっても、周辺環境は動かない・何も選ばれない・「これを選ぶ」は消える');
  //      ✕ で、選ばずに閉じられる
  await showFigure(page);
  await tapCm(page, free.x, free.y);
  await offer.waitFor();
  await tapOn(page, offer.locator('[data-testid="offer-close"]'));
  eq(await until(() => offer.count(), (c) => c === 0), 0, '✕ を押すと、「これを選ぶ」が消える');
  //      「これを選ぶ」を押す → 「周辺環境（雛形）」に切り替わって、会場区画が選ばれる（層のボタンまで、戻らなくてよい）
  await tapCm(page, free.x, free.y);
  await offer.waitFor();
  await tapOn(page, offer.locator('[data-testid="offer-select"]'));
  await selPanel(page).locator('[data-testid="env-size"]').waitFor();
  eq([await envBox(page), await layerOn(page)], [[booth.x, booth.y, booth.w, booth.h], '周辺環境（雛形）'], '「これを選ぶ」を押すと、会場区画が選ばれて、「周辺環境」の層になる');
  ok((await bar(page).locator('[data-testid="selbar-name"]').innerText()).includes('会場区画') && (await page.locator('[data-testid="resize-handle"]').count()) === 1, '選んだあとは、ふつうの帯と、大きさを変える ● が出る');
  // (4) 「周辺環境」の層では、会場区画も、押して離すだけで選べる
  await tapBar(page, 'bar-close');
  eq(await until(() => bar(page).count(), (c) => c === 0), 0, '前提: ✕ で、選択を外した');
  await tapCm(page, free.x, free.y);
  await selPanel(page).locator('[data-testid="env-size"]').waitFor();
  eq(await envBox(page), [booth.x, booth.y, booth.w, booth.h], '「周辺環境」の層では、会場区画を、直に選べる');
  // (5) 「周辺環境」の層で、何も選んでいないときに、備品の上からなぞる → ページが送られるだけ。備品は動かず、選ばれず、層も変わらない
  //     （周辺環境を直している間に、ページを送ろうとして、備品の並んだ所をなぞっても、配置が崩れない）
  await tapBar(page, 'bar-close');
  eq(await until(() => bar(page).count(), (c) => c === 0), 0, '前提: ✕ で、選択を外した（層は、「周辺環境」のまま）');
  await showFigure(page);
  const y1 = await scrollYOf(page);
  await t.drag(await labelAt(), 0, -80);
  ok((await scrollYOf(page)) > y1 + 40, `「周辺環境」の層で、備品の上をなぞっても、ページが送られない（${y1} → ${await scrollYOf(page)}）`);
  eq([await itemsOf(), await layerOn(page), await bar(page).count()], [JSON.stringify(l.items), '周辺環境（雛形）', 0], '「周辺環境」の層で、備品の上をなぞっても、備品は動かない・層は変わらない・何も選ばれない');
  //     備品を、押して離す → 備品が選ばれ、「パーツ配置」に戻る（層のボタンを押さなくてよい）
  await showFigure(page);
  await tapLabel();
  await selPanel(page).locator('[data-testid="nudge"]').waitFor();
  eq(await until(() => layerOn(page), (x) => x === 'パーツ配置'), 'パーツ配置', '備品に触れたあとの層');
  eq(await posOf(page), seat, '選ばれたのは、触れた備品（動いていない）');
  eq(await envOf(), JSON.stringify(l.env), '周辺環境は、動いていない');
  // (5') 区画（案件ごとのもの）も、「パーツ配置」の間は、選ばれない。区画の中の、空いた所を押しても、なぞっても、区画は（中の備品ごと）動かない。
  //      何も選んでいないときに押すと、「これを選ぶ」に、区画（会場区画ではなく、上に見えているほう）が出る
  await tapOn(page, page.locator('[data-testid="quick-env-zone"]'));
  await selPanel(page).locator('[data-testid="env-size"]').waitFor();
  const zone = await until(async () => (await openLayout(page)).env.find((e) => e.kind === 'zone'));
  ok(zone, '前提: 区画を足した');
  const withZone = await envOf();
  await layerTo(page, 'パーツ配置');                    // 選択が外れて、「パーツ配置」の層
  await showFigure(page);
  const inZone = await freeCmIn(page, zone);
  ok(inZone, '前提: 区画の中に、何も置いていない所がある（「パーツ配置」の間、区画は、何もない所と同じに当たる）');
  await tapCm(page, inZone.x, inZone.y);
  await offer.waitFor();
  ok((await offer.locator('[data-testid="offerbar-name"]').innerText()).startsWith('区画'), `区画の中を押したときの「これを選ぶ」は、区画のはずです（${await offer.locator('[data-testid="offerbar-name"]').innerText()}）`);
  eq([await bar(page).count(), await selPanel(page).locator('[data-testid="env-size"]').count()], [0, 0], '「パーツ配置」の間は、区画の中の空いた所を押しても、区画は選ばれない');
  await t.drag(await screenOf(page, inZone.x, inZone.y), 0, -80);
  eq([await envOf(), await itemsOf(), await bar(page).count()], [withZone, JSON.stringify(l.items), 0], '続けて、区画の上をなぞっても、区画も、中の備品も、動かない');
  await showFigure(page);
  await tapCm(page, inZone.x, inZone.y);
  await offer.waitFor();
  await tapOn(page, offer.locator('[data-testid="offer-select"]'));
  await selPanel(page).locator('[data-testid="env-size"]').waitFor();
  eq([await envBox(page), await layerOn(page)], [[zone.x, zone.y, zone.w, zone.h], '周辺環境（雛形）'], '「これを選ぶ」で、区画が選ばれる');
  // (6) 備品の上に、柱（備品より上に描く）を重ねる。「パーツ配置」では、重なった所に触れると、備品が選ばれる。「周辺環境」では、上に見えている柱が選ばれる
  await tapOn(page, page.locator('[data-testid="quick-env-pillar"]'));
  await until(() => selPanel(page).innerText(), (x) => x.includes('柱'));
  const px = Math.round(seat[0] + seat[2] / 2 - 30), py = Math.round(seat[1] + seat[3] / 2 - 30);   // 柱は 60×60
  await typeNum(page, 'x', String(px));
  await typeNum(page, 'y', String(py));
  eq(await until(() => envBox(page), (b) => b[0] === px && b[1] === py), [px, py, 60, 60], '前提: 柱を、商談席 1 の真ん中に重ねた');
  await layerTo(page, 'パーツ配置');                    // 選択が外れて、「パーツ配置」の層
  await showFigure(page);
  await tapCm(page, px + 30, py + 30);
  await selPanel(page).locator('[data-testid="nudge"]').waitFor();
  eq(await posOf(page), seat, '「パーツ配置」では、柱の下の備品が選ばれる');
  await layerTo(page, '周辺環境（雛形）');
  await showFigure(page);
  await tapCm(page, px + 30, py + 30);
  await selPanel(page).locator('[data-testid="env-size"]').waitFor();
  eq(await envBox(page), [px, py, 60, 60], '「周辺環境」では、上に見えている柱が選ばれる');
  eq(await itemsOf(), JSON.stringify(l.items), 'ここまでの操作で、備品は、1 つも動いていない');
}, phone);

add('R2', '何かを選ぶと、画面の下（下のタブのすぐ上）に、操作の帯が出る。図を見たまま、回転・微調整・複製・削除ができる。帯は、図を動かさず、「元に戻す」とも重ならない。「数値・名前」で、「選択中」の欄へ送る。✕ で、選択を外す', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const tables = (await openLayout(page)).items.filter((i) => i.partTypeId === 'pt-table').length;
  const tableCount = async () => (await openLayout(page)).items.filter((i) => i.partTypeId === 'pt-table').length;
  eq(await bar(page).count(), 0, '何も選んでいないときは、帯を出さない');
  // テーブルを足す（足したテーブルが、選ばれる）→ 帯が出る
  await tapOn(page, page.locator('[data-testid="quick-part-pt-table"]'));
  await selPanel(page).locator('[data-testid="nudge"]').waitFor();
  await showFigure(page);
  await sleep(300);
  const vw = page.viewportSize().width;
  const bb = await bar(page).boundingBox(), tabs = await page.locator('.sheettabs').boundingBox();
  ok(near(bb.y + bb.height, tabs.y, 1.5), `帯は、下のタブのすぐ上にあるはずです（帯の下端 ${Math.round(bb.y + bb.height)} ／ タブの上端 ${Math.round(tabs.y)}）`);
  ok(bb.x >= -0.5 && bb.x + bb.width <= vw + 0.5, '帯は、画面の幅に収まるはずです');
  eq(await overflowX(page), 0, '帯を出しても、ページは横にはみ出さない');
  ok((await bar(page).locator('[data-testid="selbar-name"]').innerText()).includes('テーブル 150×60'), '帯に、選んでいるものの名前が出る');
  for (const id of ['bar-rotate', 'bar-duplicate', 'bar-delete']) {
    const b = await bar(page).locator(`[data-testid="${id}"]`).boundingBox();
    ok(b.height >= 44 && b.width >= 44, `帯のボタン（${id}）が、指で押すには小さすぎます（${Math.round(b.width)}×${Math.round(b.height)}）`);
    ok(b.x >= 0 && b.x + b.width <= vw, `帯のボタン（${id}）は、横に送らなくても、画面の中にあるはずです`);
  }
  eq(await bar(page).locator('input, select, textarea').count(), 0, '帯には、入力欄を置かない（iPhone では、画面に固定した入力欄が、キーボードに隠れる）');
  const fab = await page.locator('[data-testid="undo-fab"] button').boundingBox();
  ok(fab, '前提: 図の近くの「元に戻す」が出ている（上部のツールバーが、画面の外）');
  ok(fab.y + fab.height <= bb.y + 0.5, `「元に戻す」が、帯に重なっています（下端 ${Math.round(fab.y + fab.height)} ／ 帯の上端 ${Math.round(bb.y)}）`);
  // 回転・微調整: 図を見たまま（ページも、図も、動かない）
  const y0 = await scrollYOf(page), f0 = (await figure(page).boundingBox()).y;
  eq((await posOf(page)).slice(2), [150, 60], '前提: 足したテーブルの向き');
  await tapBar(page, 'bar-rotate');
  eq((await until(() => posOf(page), (q) => q && q[2] === 60)).slice(2), [60, 150], '帯の「回転」を押したあとの向き');
  const p1 = await posOf(page);
  await tapBar(page, 'bar-right');
  await tapBar(page, 'bar-right');
  await tapBar(page, 'bar-down');
  eq((await until(() => posOf(page), (q) => q && q[0] === p1[0] + 10 && q[1] === p1[1] + 5)).slice(0, 2), [p1[0] + 10, p1[1] + 5], '帯の矢印で、5cm ずつ動く');
  ok(near(await scrollYOf(page), y0, 1) && near((await figure(page).boundingBox()).y, f0, 1), '帯のボタンを押しても、図は、画面の中で動かない（ページが、送られない）');
  // 複製: 1 つ増えて、複製したほうが選ばれる。削除: 選んでいるもの（複製）が消えて、帯も消える。「元に戻す」で、削除が戻る
  const p2 = await posOf(page);
  await tapBar(page, 'bar-duplicate');
  eq(await until(tableCount, (c) => c === tables + 2), tables + 2, '帯の「複製」を押したあとの、テーブルの数');
  const p3 = await until(() => posOf(page), (q) => q && (q[0] !== p2[0] || q[1] !== p2[1]));
  ok(p3 && (p3[0] !== p2[0] || p3[1] !== p2[1]) && p3[2] === 60 && p3[3] === 150, `複製したほうが、選ばれていない（${p3}）`);
  await tapBar(page, 'bar-delete');
  eq(await until(tableCount, (c) => c === tables + 1), tables + 1, '帯の「削除」を押したあとの、テーブルの数');
  eq(await until(() => bar(page).count(), (c) => c === 0), 0, '選んでいたものが消えたら、帯も消える');
  await undoTap(page);
  eq(await until(tableCount, (c) => c === tables + 2), tables + 2, '「元に戻す」で、削除が戻る');
  // 「数値・名前」: 図の下の「選択中」の欄を、画面に出す。✕: 選択を外す
  await showFigure(page);
  const label = page.locator('svg.layout-svg tspan', { hasText: /^商談席1$/ });
  const lb = await label.boundingBox();
  await page.touchscreen.tap(lb.x + lb.width / 2, lb.y + lb.height / 2);
  await bar(page).waitFor();
  await tapBar(page, 'bar-detail');
  await sleep(300);
  const sp = await selPanel(page).boundingBox();
  ok(sp.y >= 0 && sp.y < page.viewportSize().height / 2, `「数値・名前」を押しても、「選択中」の欄が、画面の上のほうに来ない（上端 ${Math.round(sp.y)}）`);
  ok(await onScreen(page, selNum(page, 'x')), '位置の数値の欄が、画面の中にある');
  await tapBar(page, 'bar-close');
  eq(await until(() => bar(page).count(), (c) => c === 0), 0, '✕ を押すと、帯が消える');
  eq(await selPanel(page).locator('[data-testid="nudge"]').count(), 0, '✕ を押すと、選択が外れる');
}, phone);

add('R3', '選んだ周辺環境の、右下の ● を指でなぞると、大きさが変わる（左上は、動かない。角は、吸着の 5cm にそろう）。横にだけなぞれば、幅だけが変わる。1 回のなぞりは、「元に戻す」1 回で戻る。壁は、長さだけが変わる（太さは、変わらない）', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const t = await touches(page);
  const lastEnv = async (kind) => { const e = (await openLayout(page)).env.filter((x) => x.kind === kind).slice(-1)[0]; return e ? [e.x, e.y, e.w, e.h] : null; };
  /** ● の中心（画面上の位置）。ほかのもの（右下の「元に戻す」など）に隠れていないことも確かめる */
  const handleAt = async () => {
    const b = await page.locator('[data-testid="resize-handle"] circle').last().boundingBox();
    const at = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    ok(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('[data-testid="resize-handle"]'), [at.x, at.y]), '前提: ● が、ほかのものに隠れていない');
    ok(b.width >= 16, `● が、小さすぎます（見た目の直径 ${Math.round(b.width)}px）`);
    return at;
  };
  const cmPerPx = async () => (await vbOf(page))[2] / (await figure(page).boundingBox()).width;
  // 区画を足して、図の中ほどに置く
  await tapOn(page, page.locator('[data-testid="quick-env-zone"]'));
  await selPanel(page).locator('[data-testid="env-size"]').waitFor();
  await typeNum(page, 'x', '300');
  await typeNum(page, 'y', '300');
  eq(await until(() => envBox(page), (s) => s[0] === 300 && s[1] === 300), [300, 300, 360, 300], '前提: 足した区画の位置と大きさ');
  // ● を、ほぼ横にだけなぞる（右へ 40px。指のぶれで、下へ 5px）: 幅だけが変わる。奥行は、そのまま（指のぶれが入らない。吸着の 5cm に、そろえ直されもしない）
  await typeNum(page, 'h', '303');
  const a0 = await until(() => envBox(page), (s) => s[3] === 303);
  eq(a0, [300, 300, 360, 303], '前提: 奥行を、吸着の線に乗らない値（303）にした');
  await showFigure(page);
  await sleep(250);
  const k = await cmPerPx();
  await t.drag(await handleAt(), 40, 5);
  const a1 = await until(() => envBox(page), (s) => s[2] !== a0[2]);
  ok(near(a1[2] - a0[2], 40 * k, 6) && (a1[0] + a1[2]) % 5 === 0, `横になぞったときの幅が、指の動きと合わない（${a0} → ${a1} ／ 期待 +${Math.round(40 * k)}）`);
  eq([a1[0], a1[1], a1[3]], [300, 300, 303], '横にだけなぞったときは、奥行は変わらない（指のぶれ・吸着が入らない。左上も、動かない）');
  await typeNum(page, 'w', '360');
  await typeNum(page, 'h', '300');
  const s0 = await until(() => envBox(page), (s) => s[2] === 360 && s[3] === 300);
  eq(s0, [300, 300, 360, 300], '前提: 区画の大きさを、元に戻した');
  await showFigure(page);
  await sleep(250);
  // ● を、右へ 40px・下へ 24px なぞる
  await t.drag(await handleAt(), 40, 24);
  const s1 = await until(() => envBox(page), (s) => s[2] !== s0[2] && s[3] !== s0[3]);
  eq(s1.slice(0, 2), [300, 300], '左上の位置は、動かない');
  ok(near(s1[2] - s0[2], 40 * k, 6) && near(s1[3] - s0[3], 24 * k, 6), `大きさの変わった量が、指の動きと合わない（${s1[2] - s0[2]}, ${s1[3] - s0[3]} ／ 期待 ${Math.round(40 * k)}, ${Math.round(24 * k)}）`);
  ok((s1[0] + s1[2]) % 5 === 0 && (s1[1] + s1[3]) % 5 === 0, `動かした角が、吸着の 5cm にそろっていない（${s1}）`);
  eq(await until(() => lastEnv('zone'), (z) => z && z[2] === s1[2]), s1, '保存してある図にも、入っている');
  eq(await layerOn(page), '周辺環境（雛形）', '大きさを変えても、層は、そのまま');
  // 小さくなぞる（左上へ）と、小さくなる
  await t.drag(await handleAt(), -20, -12);
  const s2 = await until(() => envBox(page), (s) => s[2] < s1[2]);
  ok(s2[2] < s1[2] && s2[3] < s1[3] && s2[0] === 300 && s2[1] === 300, `● を左上へなぞっても、小さくならない（${s2}）`);
  // 「元に戻す」は、1 回のなぞりごとに、1 回
  await undoTap(page);
  eq(await until(() => lastEnv('zone'), (z) => z && z[2] === s1[2]), s1, '「元に戻す」1 回で、2 回目のなぞりの前に戻る');
  await undoTap(page);
  eq(await until(() => lastEnv('zone'), (z) => z && z[2] === s0[2]), s0, '「元に戻す」もう 1 回で、1 回目のなぞりの前に戻る');
  // 壁（細長いもの）: 長さだけが変わる。太さは、指がぶれても、変わらない
  await tapOn(page, page.locator('[data-testid="quick-env-wall"]'));
  await until(() => selPanel(page).innerText(), (x) => x.includes('壁'));
  await typeNum(page, 'x', '300');
  await typeNum(page, 'y', '700');
  const w0 = await until(() => envBox(page), (s) => s[0] === 300 && s[1] === 700);
  eq(w0.slice(2), [600, 8], '前提: 足した壁の大きさ');
  await showFigure(page);
  await sleep(250);
  await t.drag(await handleAt(), 30, 30);
  const w1 = await until(() => envBox(page), (s) => s[2] !== w0[2]);
  ok(w1[2] > w0[2] && w1[3] === 8 && w1[0] === 300 && w1[1] === 700, `壁は、長さだけが変わるはずです（${w0} → ${w1}）`);
}, phone);

add('R4', '最初の画面から、レイアウトを、直に開ける・作れる（案件の一覧 → 基本情報 → 「レイアウト」のタブ、を経由しない）。開くと、図が、すぐに見える', async ({ page }) => {
  await loadSample(page);
  const home = page.locator('[data-testid="home-layouts"]');
  ok((await home.boundingBox()).y < (await page.locator('[data-testid="project-cards"]').boundingBox()).y, '「レイアウト」の欄は、案件一覧より上');
  eq(await overflowX(page), 0, '最初の画面は、横にはみ出さない');
  // 最近のレイアウト: 押すと、その案件の「レイアウト」のシートが開く。図は、送らなくても、画面に入っている
  const recent = page.locator('[data-testid="recent-layout"]');
  eq(await recent.count(), 2, '最近のレイアウト（サンプルの 2 件）');
  await recent.filter({ has: page.locator('.lcard__name', { hasText: /^ikyu$/ }) }).click();
  await page.waitForSelector('.pv svg.layout-svg');
  eq(await sheetOn(page), 'レイアウト', '開いたシート');
  eq(await page.locator('.pv__head h2').innerText().then((x) => x.split('\n')[0]), 'ikyu', '開いた案件');
  await sleep(300);
  const fb = await figure(page).boundingBox(), vh = page.viewportSize().height;
  ok(fb.y > 0 && fb.y < vh * 0.5, `レイアウトを開いた直後に、図が、画面の上半分から始まっていない（図の上端 ${Math.round(fb.y)}）`);
  // 図の欄（「追加」の欄から）は、上に固定している見出し・帯の、すぐ下から始まる（隠れない・離れすぎない）
  // （Version 7.2 から、スマホの幅のレイアウトの画面では、アプリの見出し・置き場所の帯・上のタブを出さず、案件の見出しだけが、上に固定される）
  eq(await page.evaluate(() => ['.app__head', '.spacebar', '.app__tabs'].map((q) => getComputedStyle(document.querySelector(q)).display)), ['none', 'none', 'none'], 'レイアウトの画面では、アプリの見出し・置き場所の帯・上のタブを、出さない');
  const headBottom = await fixedBottom(page);
  ok(headBottom > 40 && headBottom < 70, `案件の見出しは、1 行に収まっている（下端 ${Math.round(headBottom)}）`);
  const canvasTop = await page.locator('.editor__canvas').evaluate((el) => el.getBoundingClientRect().top);
  ok(canvasTop >= headBottom - 0.5 && canvasTop <= headBottom + 12, `図の欄の上端（${Math.round(canvasTop)}）が、固定の帯の下端（${Math.round(headBottom)}）のすぐ下になっていない`);
  ok(await onScreen(page, page.locator('[data-testid="quickadd"]')), '図のそばの「追加」の欄も、画面の中にある');
  // 基本情報から開く、これまでの道も、そのまま（カード全体 → 基本情報）
  await back(page);
  await openProject(page);
  eq(await sheetOn(page), '基本情報', 'カード全体を押したときに開くシート（これまでどおり）');
  await back(page);
  // 案件のカードの「レイアウト」でも、直に開ける
  await page.locator('[data-testid="project-card"]', { hasText: '11/13' }).locator('[data-testid="pcard-layout"]').click();
  await page.waitForSelector('.pv svg.layout-svg');
  eq(await sheetOn(page), 'レイアウト', 'カードの「レイアウト」を押したときに開くシート');
  await back(page);
  // 新しいレイアウト: 会場を選ぶ → その会場の雛形が入った図（新しい案件）が、レイアウトのシートから開く
  const d0 = await appData(page);
  await page.locator('[data-testid="new-layout"]').click();
  const pick = page.locator('[data-testid="new-layout-pick"]');
  await pick.waitFor();
  eq(await pick.locator('[data-testid="new-layout-venue"]').allInnerTexts(), d0.venues.map((v) => v.name), '選べる会場（会場マスタのとおり）');
  await pick.locator('[data-testid="new-layout-venue"]').first().click();
  // （Version 7.3）会場を選ぶと、何から作るかを選ぶ欄が出る。「会場の周辺環境だけで作成」が、これまでの作り方（雛形から）
  await page.locator('[data-testid="new-layout-how"]').waitFor();
  eq(await page.locator('[data-testid="new-layout-pick"]').count(), 0, '会場を選んだあとは、会場を選ぶ欄は、閉じる（何から作るかの欄に替わる）');
  await page.locator('[data-testid="new-layout-from-template"]').click();
  await page.waitForSelector('.pv svg.layout-svg');
  eq(await sheetOn(page), 'レイアウト', '新しいレイアウトを作ったときに開くシート');
  const d1 = await until(() => appData(page), (d) => d.projects.length === d0.projects.length + 1);
  eq(d1.projects.length, d0.projects.length + 1, '案件が、1 件増える');
  const made = d1.projects.find((x) => !d0.projects.some((y) => y.id === x.id));
  eq([made.venueId, made.layout.env.length, made.layout.items.length], [d0.venues[0].id, d0.venues[0].template.env.length, 0], '新しい案件: 選んだ会場・雛形の周辺環境が入っている・備品は、まだ無い');
  eq(JSON.stringify(d1.venues), JSON.stringify(d0.venues), '会場マスタは、変わらない');
  // 足したものは、そのまま保存される（ふつうの案件と同じ）。一覧に戻ると、いちばん新しいレイアウトとして、先頭に出る
  await tapOn(page, page.locator('[data-testid="quick-part-pt-table"]'));
  await until(() => appData(page), (d) => d.projects.find((x) => x.id === made.id)?.layout.items.length === 1);
  await back(page);
  eq(await recent.count(), 3, '最近のレイアウトの数');
  ok((await recent.first().innerText()).includes('備品 1 点'), `作ったばかりのレイアウトが、先頭に出ていない（${(await recent.first().innerText()).replace(/\s+/g, ' ')}）`);
  // 会場を決めずに作る（白紙）
  await page.locator('[data-testid="new-layout"]').click();
  await page.locator('[data-testid="new-layout-blank"]').click();
  await page.waitForSelector('.pv svg.layout-svg');
  const d2 = await until(() => appData(page), (d) => d.projects.length === d0.projects.length + 2);
  const blank = d2.projects.find((x) => !d1.projects.some((y) => y.id === x.id));
  eq([blank.venueId, blank.layout.env.length, await sheetOn(page)], ['', 0, 'レイアウト'], '白紙のレイアウト: 会場なし・周辺環境なし・レイアウトのシート');
  // 会場が無いことは、見出しの色で分かる。案件名を押して開く欄に、会場を選ぶ場所の案内が出る（この欄では、会場は変えない。Version 7.2）
  eq(await page.locator('.pv__venue.is-missing').count(), 1, '見出しの「会場未選択」の印');
  await tid(page, 'meta-toggle').click();
  const venueHint = await tid(page, 'meta-venue-hint').innerText();
  ok(venueHint.includes('会場が未選択です。') && venueHint.includes('「基本情報」'), `会場が未選択のときの案内: ${venueHint}`);
  await tid(page, 'meta-close').click();
  await tid(page, 'meta-form').waitFor({ state: 'detached' });
  // 「基本情報」を、下まで送ってから、下のタブで「レイアウト」に切り替えても、図が、画面の上から始まる
  // （送った位置が、そのまま残ると、図は、画面の上に隠れる。合わせる処理を、「図が、いまの位置より下にあるときだけ」にすると、図の上端が −429px になって、不合格になる）
  await back(page);
  await openProject(page);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await sleep(150);
  const s0 = await page.evaluate(() => window.scrollY);
  await page.locator('.sheettabs button', { hasText: 'レイアウト' }).click();
  await page.waitForSelector('.pv svg.layout-svg');
  await sleep(300);
  const docY = await page.locator('.editor__canvas').evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
  ok(s0 > docY, `前提: 基本情報を送った位置（${Math.round(s0)}）が、図の位置（${Math.round(docY)}）より下になっていない（この確認が、意味を持たない）`);
  const fb2 = await figure(page).boundingBox();
  ok(fb2.y > 0 && fb2.y < vh * 0.5, `基本情報を下まで送ってから、レイアウトに切り替えると、図が、画面の上半分から始まっていない（図の上端 ${Math.round(fb2.y)}）`);
  ok(await onScreen(page, page.locator('[data-testid="quickadd"]')), '（下まで送ってから切り替えた場合も）「追加」の欄が、画面の中にある');
}, phone);

add('R5', '会場の一覧（スマホの幅）は、カードで並ぶ。会場名と「レイアウトを作る」「雛形を編集」が、横スクロールなしで、同じカードに収まる。「雛形を編集」で、編集の欄が開く。「レイアウトを作る」で、その会場の新しいレイアウトが開く', async ({ page }) => {
  await loadSample(page);
  await tab(page, '会場');
  const d0 = await appData(page);
  const card = page.locator('[data-testid="venue-card"]').first();
  eq(await page.locator('[data-testid="venue-card"]').count(), d0.venues.length, '会場のカードの数');
  eq(await overflowX(page), 0, '会場の一覧は、横にはみ出さない');
  eq(await card.locator('.vcard__name').inputValue(), d0.venues[0].name, 'カードの会場名');
  for (const sel of ['.vcard__name', '[data-testid="venue-new-layout"]', '[data-testid="venue-edit-template"]']) {
    ok(await onScreen(page, card.locator(sel)), `カードの中のもの（${sel}）が、画面の中に収まっていません（横に送らないと、押せない）`);
    ok((await card.locator(sel).boundingBox()).height >= 40, `カードの中のもの（${sel}）が、指で押すには小さすぎます`);
  }
  eq(await page.locator('[data-testid="venue-table"]').evaluate((el) => el.open), false, '横に長い表（会場費・別名・メモ・削除）は、初めは、たたんである');
  // 「雛形を編集」: 編集の欄が開き、その見出しが、画面に入る。もう一度押すと、閉じる
  await card.locator('[data-testid="venue-edit-template"]').click();
  await page.waitForSelector('[data-testid="quickadd"]');
  await sleep(300);
  ok(await onScreen(page, page.locator('h3', { hasText: '雛形の編集' })), '「雛形を編集」を押しても、編集の欄の見出しが、画面に入らない');
  eq(await card.locator('[data-testid="venue-edit-template"]').innerText(), '雛形を閉じる', '開いている間の、ボタンの文字');
  await card.locator('[data-testid="venue-edit-template"]').evaluate((b) => b.click());
  eq(await until(() => page.locator('[data-testid="quickadd"]').count(), (c) => c === 0), 0, 'もう一度押すと、編集の欄が閉じる');
  // たたんである表を開くと、これまでの表（会場費・削除など）が使える
  await page.locator('[data-testid="venue-table"] summary').click();
  ok(await page.locator('[data-testid="venue-table"] .grid tbody tr').first().isVisible(), '表を開いても、会場の行が出ない');
  // 「レイアウトを作る」: 何から作るかを選ぶ欄（Version 7.3）が、画面の中に出る。選ぶと、その会場の、新しい案件が作られ、レイアウトのシートが開く
  await card.locator('[data-testid="venue-new-layout"]').evaluate((b) => b.scrollIntoView({ block: 'center' }));
  await card.locator('[data-testid="venue-new-layout"]').click();
  const how = page.locator('[data-testid="new-layout-how"]');
  await how.waitFor();
  await sleep(300);
  ok((await how.locator('.panel__title').innerText()).includes(d0.venues[0].name), `何から作るかの欄に、押した会場の名前が出る: ${await how.locator('.panel__title').innerText()}`);
  ok(await onScreen(page, how.locator('.panel__title')), '「レイアウトを作る」を押したあと、何から作るかの欄が、画面の中に入っていない');
  await how.locator('[data-testid="new-layout-from-template"]').click();
  await page.waitForSelector('.pv svg.layout-svg');
  eq(await sheetOn(page), 'レイアウト', '「レイアウトを作る」で開くシート');
  const d1 = await until(() => appData(page), (d) => d.projects.length === d0.projects.length + 1);
  const made = d1.projects.find((x) => !d0.projects.some((y) => y.id === x.id));
  eq([made?.venueId, made?.layout.env.length], [d0.venues[0].id, d0.venues[0].template.env.length], '新しい案件: その会場・雛形の周辺環境が入っている');
  eq(JSON.stringify(d1.venues), JSON.stringify(d0.venues), '会場マスタは、変わらない');
}, phone);

add('R6', 'PC（マウス）でも、「パーツ配置」の間は、会場区画は選ばれず、「選択中」の欄に「…を選ぶ」が出る（画面の下の帯は、出さない）。押すと、「周辺環境」に切り替わって選ばれる。「周辺環境」の層でも、マウスは、備品を、押してそのまま動かせる（「パーツ配置」に戻る）', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await showFigure(page);
  const l = await openLayout(page);
  const booth = l.env.find((e) => e.kind === 'booth');
  const free = await freeCmIn(page, booth);
  ok(free, '前提: 会場区画の中に、何も置いていない所がある');
  const q = await screenOf(page, free.x, free.y);
  await page.mouse.click(q.x, q.y);
  const pick = selPanel(page).locator('[data-testid="offer-select"]');
  await pick.waitFor();
  eq([await pick.innerText(), await selPanel(page).locator('[data-testid="env-size"]').count(), await page.locator('[data-testid="selbar"], [data-testid="offerbar"]').count(), await layerOn(page)],
    ['会場区画を選ぶ', 0, 0, 'パーツ配置'], '会場区画を押したとき: 選ばれない・「選択中」の欄に「会場区画を選ぶ」が出る・画面の下の帯は出ない・層は、そのまま');
  await pick.click();
  await selPanel(page).locator('[data-testid="env-size"]').waitFor();
  eq([await envBox(page), await layerOn(page)], [[booth.x, booth.y, booth.w, booth.h], '周辺環境（雛形）'], '「会場区画を選ぶ」を押したあと');
  // 「周辺環境」の層で、何も選んでいないときに、マウスで、備品を押して、そのまま動かす
  await layerTo(page, '周辺環境（雛形）');              // 選択が外れる（層は、「周辺環境」のまま）
  await showFigure(page);
  const lb = await page.locator('svg.layout-svg tspan', { hasText: /^商談席1$/ }).boundingBox();
  const from = { x: lb.x + lb.width / 2, y: lb.y + lb.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 20, from.y + 10, { steps: 4 });
  await page.mouse.move(from.x + 40, from.y + 20, { steps: 4 });
  await page.mouse.up();
  eq(await until(() => layerOn(page), (x) => x === 'パーツ配置'), 'パーツ配置', 'マウスで備品を動かしたあとの層');
  const after = await until(() => openLayout(page), (x) => JSON.stringify(x.items) !== JSON.stringify(l.items));
  ok(JSON.stringify(after.items) !== JSON.stringify(l.items), '「周辺環境」の層でも、マウスでは、備品を、押してそのまま動かせるはずです');
  eq(JSON.stringify(after.env), JSON.stringify(l.env), '周辺環境は、動いていない');
  await selPanel(page).locator('[data-testid="nudge"]').waitFor();
});

// A・B. 斜めの配置と、会場図（背景の画像）（Version 6.5。iPhone 相当の幅・タッチ。B5 だけ、PC）
//    本番での利用で出た要望: テーブル・区画などを、斜めにも置きたい／施設のフロアマップ・会場図を取り込んで、その上に、ブースを作りたい
//    会場図の画像は、ここで作る架空の模様（市松）だけを使う（実在の施設の図は、使わない・保存しない）
const tid = (page, id) => page.locator(`[data-testid="${id}"]`);
const versionStatus = (page) => tid(page, 'version-state').getAttribute('data-status');
/** パーツの、図の上での大きさ（向き rot を反映） */
const sizeOfItem = (data, it) => { const t = data.partTypes.find((x) => x.id === it.partTypeId); return it.rot === 90 ? { w: t.depthCm, h: t.widthCm } : { w: t.widthCm, h: t.depthCm }; };
/** 開いている案件（サンプルの「ikyu」）の図の、会場図の置き方 */
const bgNow = async (page) => (await openLayout(page)).bg;
/** 位置合わせの帯（画面の下）のボタンを、指で押す */
async function tapBgBar(page, id) {
  const btn = tid(page, 'bgbar').locator(`[data-testid="${id}"]`);
  await btn.evaluate((el) => el.scrollIntoView({ inline: 'center', block: 'nearest' }));
  await sleep(120);
  const b = await btn.boundingBox();
  await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
  await sleep(150);
}
/** 架空の会場図: 1200×800px の市松（1 ます 100px）。紙の色は、図の背景 */
const MAP = { w: 1200, h: 800, cell: 100, a: [230, 60, 60], b: [60, 60, 230], paper: [250, 249, 246] };
const checkerPng = async (page) => Buffer.from(await page.evaluate(({ w, h, cell, a, b }) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const x = c.getContext('2d');
  for (let j = 0; j < h / cell; j++) for (let i = 0; i < w / cell; i++) { x.fillStyle = `rgb(${((i + j) % 2 ? b : a).join(',')})`; x.fillRect(i * cell, j * cell, cell, cell); }
  return c.toDataURL('image/png').split(',')[1];
}, MAP), 'base64');
/** 会場図（架空の画像）を取り込む。敷かれた置き方を返す（layoutOf は、開いている図の取り方） */
async function importMap(page, layoutOf = () => openLayout(page)) {
  await tid(page, 'map-input').setInputFiles({ name: 'floor.png', mimeType: 'image/png', buffer: await checkerPng(page) });
  const bg = await until(async () => (await layoutOf()).bg, (b) => !!b, 8000);
  ok(bg, '画像を選んでも、会場図が敷かれない');
  return bg;
}
/** 固定する（位置合わせの帯）。帯が消えるまで待つ */
async function lockMap(page) {
  await tapBgBar(page, 'bar-bg-lock');
  eq(await until(() => tid(page, 'bgbar').count(), (c) => c === 0), 0, '「固定する」を押したあとの、位置合わせの帯');
}
/** 画像（PNG・JPEG のバイト列）の大きさと、指定した点（px）の色 */
const pixelsOf = (page, buf, type, pts) => page.evaluate(async ({ b64, type, pts }) => {
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('画像を読めません')); img.src = `data:${type};base64,${b64}`; });
  const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0);
  return { w: c.width, h: c.height, px: pts.map(([px, py]) => [...x.getImageData(Math.round(px), Math.round(py), 1, 1).data].slice(0, 3)) };
}, { b64: buf.toString('base64'), type, pts });
/** 図の全体の枠（cm）。拡大中でも、全体 */
const fullBox = (page) => page.evaluate(() => { const s = document.querySelector('svg.layout-svg'); const f = s.getAttribute('data-fullbox'); if (f) return f.split(/\s+/).map(Number); const v = s.viewBox.baseVal; return [v.x, v.y, v.width, v.height]; });
/** 図面上の点（cm）→ 出力した画像の上の点（px）。pad は、画像の余白（図の幅に対する割合。PNG は 0.02・PDF の中の画像は 0） */
const toImage = (vb, imgW, pad) => { const m = Math.round((imgW * pad) / (1 + 2 * pad)), s = (imgW - 2 * m) / vb[2]; return (X, Y) => [m + (X - vb[0]) * s, m + (Y - vb[1]) * s]; };
const exportPng = (page) => withTools(page, async () => {
  const [dl] = await Promise.all([page.waitForEvent('download'), tid(page, 'export-png').click()]);
  const buf = await saved(dl);
  await page.waitForFunction(() => !document.querySelector('.toolbar button.primary')?.disabled);
  await sleep(200);
  return buf;
});
const exportPdf = (page) => withTools(page, async () => {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /PDF ダウンロード/ }).click()]);
  const buf = await saved(dl);
  await page.waitForFunction(() => !document.querySelector('.toolbar button.primary')?.disabled);
  await sleep(200);
  return buf;
});
/** PDF の中の、図の画像（JPEG） */
const jpegOfPdf = (pdf) => { const s = pdf.indexOf('stream\n', pdf.indexOf('/DCTDecode')) + 7; return pdf.subarray(s, pdf.indexOf('\nendstream', s)); };
const colorGap = (p, q) => Math.max(...p.map((v, k) => Math.abs(v - q[k])));
/** 市松の、ます目の中心（図面の座標）と、その色。図面の端に近いもの・図面の外のものは、除く（会場図は、図面の中だけに描く） */
function mapCells(bg, W, H) {
  const o = [];
  const cx = bg.x + bg.w / 2, cy = bg.y + bg.h / 2, t = ((bg.angle ?? 0) * Math.PI) / 180;
  for (let j = 0; j < MAP.h / MAP.cell; j++) for (let i = 0; i < MAP.w / MAP.cell; i++) {
    const dx = (((i + 0.5) * MAP.cell) / MAP.w - 0.5) * bg.w, dy = (((j + 0.5) * MAP.cell) / MAP.h - 0.5) * bg.h;
    const X = cx + dx * Math.cos(t) - dy * Math.sin(t), Y = cy + dx * Math.sin(t) + dy * Math.cos(t);
    if (X > 20 && Y > 20 && X < W - 20 && Y < H - 20) o.push({ X, Y, col: (i + j) % 2 ? MAP.b : MAP.a });
  }
  return o;
}
/**
 * 出力した画像（withBg）に、会場図が、決めた位置・大きさ・傾き・濃さで入っているか。
 * 会場図を敷く前の出力（base）で、何も描かれていなかった所（紙の色）だけで比べる（備品・区画の下は、見えないので）。
 * 返すのは、比べた点の数（free）と、色が合わなかった点（bad）。same を true にすると、「敷く前と同じ色か」を比べる
 */
async function bgInImage(page, withBg, base, type, bg, size, pad, tol, same = false) {
  const vb = await fullBox(page);
  const cs = mapCells(bg, size.w, size.h);
  const at = toImage(vb, (await pixelsOf(page, base, type, [])).w, pad);
  const pts = cs.map((c) => at(c.X, c.Y));
  const p0 = (await pixelsOf(page, base, type, pts)).px, p1 = (await pixelsOf(page, withBg, type, pts)).px;
  const bad = [];
  let free = 0;
  cs.forEach((c, k) => {
    if (colorGap(p0[k], MAP.paper) > (type === 'image/jpeg' ? 6 : 3)) return;
    free++;
    const want = same ? p0[k] : c.col.map((v, j) => Math.round(bg.opacity * v + (1 - bg.opacity) * MAP.paper[j]));
    if (colorGap(p1[k], want) > tol) bad.push({ at: [Math.round(c.X), Math.round(c.Y)], got: p1[k], want });
  });
  return { free, bad };
}
const showBad = (r) => `比べた点 ${r.free}・合わない点 ${r.bad.length}${r.bad.length ? ` 例 ${JSON.stringify(r.bad.slice(0, 2))}` : ''}`;

// ══ Version 6.6: レイアウトの自由度（1 台ごとの大きさ・反転・文字の向きと大きさ・図形とテキスト・画像・案件名と会期・出力の項目と用紙の向き） ══
/** 選んだものの ●（大きさ・線の端を変えるつまみ）の中心（画面上の位置）。ほかのものに隠れていないことも確かめる */
async function gripAt(page) {
  const b = await page.locator('[data-testid="resize-handle"] circle').last().boundingBox();
  const at = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  ok(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('[data-testid="resize-handle"]'), [at.x, at.y]), '前提: ● が、ほかのものに隠れていない');
  return at;
}
const cmPerPx = async (page) => (await vbOf(page))[2] / (await figure(page).boundingBox()).width;
/** 図の中の文字（内容が text のもの）の、紙の上での向き（度。時計回り。0 = 横書き）と、文字の大きさ（図面上の大きさ） */
const textOnPage = (page, text) => page.evaluate((t) => {
  const el = [...document.querySelectorAll('svg.layout-svg text')].filter((e) => e.textContent === t).pop();
  if (!el) return null;
  const m = el.getScreenCTM();
  return { angle: (Math.round((Math.atan2(m.b, m.a) * 180) / Math.PI) + 360) % 360, size: Number(el.getAttribute('font-size') ?? el.querySelector('tspan')?.getAttribute('font-size')) };
}, text);
/** 置いたグループ（items の最後の n 台）の並び: 左上を 0,0 にした [dx, dy, rot]（左上から順） */
const shapeOf = (items) => {
  const x0 = Math.min(...items.map((i) => i.x)), y0 = Math.min(...items.map((i) => i.y));
  return items.map((i) => [i.x - x0, i.y - y0, i.rot]).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
};
const L_SHAPE = [[0, 0, 0], [150, 0, 0], [0, 60, 90]];
const L_MIRROR = [[0, 0, 0], [150, 0, 0], [240, 60, 90]];

add('V1', '置いた備品 1 台だけ、幅・奥行を変えられる（数値と、● をなぞる操作）。パーツマスタ・ほかの備品・備品の数・収支は、変わらない。複製は、変えた大きさを引き継ぐ。「マスタの寸法に戻す」で戻る。再読み込みしても、残る', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const t = await touches(page);
  await tapOn(page, page.locator('[data-testid="quick-part-pt-table"]'));
  await selPanel(page).locator('[data-testid="nudge"]').waitFor();
  eq((await posOf(page)).slice(2), [150, 60], '前提: 足したテーブルの大きさ（パーツマスタの寸法）');
  const d0 = await appData(page), l0 = await openLayout(page);
  const n0 = await countOf(page, 'pt-table'), profit0 = await headProfit(page);
  const id = l0.items[l0.items.length - 1].id;
  const me = async () => (await openLayout(page)).items.find((i) => i.id === id);
  const others = (l) => l.items.filter((i) => i.id !== id);
  // (1) 数値で、幅だけを変える: その 1 台だけが、自分の寸法を持つ（変えた辺だけ）
  await typeNum(page, 'item-w', '177');
  const it1 = await until(me, (i) => i.w === 177);
  eq([it1.w, it1.h], [177, undefined], '変えた辺（幅）だけを、この 1 台に持つ（奥行は、マスタのまま）');
  eq((await posOf(page)).slice(2), [177, 60], '「選択中」の欄の大きさ');
  ok((await tid(page, 'item-dim').innerText()).includes('この 1 台の寸法'), '「この 1 台の寸法」と出ない');
  const d1 = await appData(page);
  ok(same(d1.partTypes, d0.partTypes), 'パーツマスタが、変わってしまった');
  ok(same(others(await openLayout(page)), others(l0)), 'ほかの備品が、変わってしまった');
  eq(await countOf(page, 'pt-table'), n0, '大きさを変えても、備品の数は、変わらない');
  eq(await headProfit(page), profit0, '大きさを変えても、収支は、変わらない');
  // (2) ● を、右下へなぞる: 幅・奥行が、指の動きのぶんだけ変わる（左上は、動かない）
  await showFigure(page);
  await sleep(250);
  const k = await cmPerPx(page), p1 = await posOf(page);
  await t.drag(await gripAt(page), 24, 16);
  const p2 = await until(() => posOf(page), (p) => p && p[2] !== p1[2] && p[3] !== p1[3]);
  eq(p2.slice(0, 2), p1.slice(0, 2), '● をなぞっても、左上の位置は、動かない');
  ok(near(p2[2] - p1[2], 24 * k, 6) && near(p2[3] - p1[3], 16 * k, 6), `大きさの変わった量が、指の動きと合わない（${p2[2] - p1[2]}, ${p2[3] - p1[3]} ／ 期待 ${Math.round(24 * k)}, ${Math.round(16 * k)}）`);
  const it2 = await until(me, (i) => i.w === p2[2] && i.h === p2[3]);
  eq([it2.w, it2.h], [p2[2], p2[3]], '保存してある図にも、入っている');
  ok(same((await appData(page)).partTypes, d0.partTypes), '● をなぞったあと、パーツマスタが、変わってしまった');
  // (3) 複製は、変えた大きさを引き継ぐ（数は、1 つ増える）
  await tapBar(page, 'bar-duplicate');
  const l3 = await until(() => openLayout(page), (l) => l.items.length === l0.items.length + 1);
  const copy = l3.items[l3.items.length - 1];
  eq([copy.partTypeId, copy.w, copy.h], ['pt-table', it2.w, it2.h], '複製した備品は、変えた大きさのまま');
  eq(await countOf(page, 'pt-table'), n0 + 1, '複製で、備品の数は 1 つ増える');
  // (4) 「マスタの寸法に戻す」: 選んでいる 1 台（複製）だけが、マスタの寸法に戻る
  const mine = async (l = null) => (l ?? await openLayout(page)).items.find((i) => i.id === copy.id);
  await tapOn(page, tid(page, 'size-reset'));
  const c4 = await until(mine, (i) => i.w === undefined && i.h === undefined);
  eq([c4.w, c4.h], [undefined, undefined], '「マスタの寸法に戻す」で、自分の寸法を持たなくなる');
  eq((await posOf(page)).slice(2), [150, 60], '戻したあとの大きさ（マスタの寸法）');
  eq(await tid(page, 'size-reset').count(), 0, 'マスタの寸法のものには、「マスタの寸法に戻す」を出さない');
  eq([(await me()).w, (await me()).h], [it2.w, it2.h], '元の 1 台は、変えた大きさのまま');
  // (5) 「元に戻す」1 回で、戻す前の大きさに戻る。再読み込みしても、残る
  await undoTap(page);
  eq((await until(mine, (i) => i.w !== undefined)).w, it2.w, '「元に戻す」で、戻す前の大きさに戻る');
  const before = await openLayout(page);
  await page.reload();
  await openProject(page);
  await sheet(page, 'レイアウト');
  ok(same((await openLayout(page)).items, before.items), '再読み込みで、1 台ごとの大きさが、変わってしまった');
  eq(await countOf(page, 'pt-table'), n0 + 1, '再読み込みしたあとの、備品の数');
}, phone);

add('V2', '「L字（逆）」は、L字を鏡に映した形（L字を回しても、同じ形にはならない）。選んだグループ・備品を、左右・上下に反転できる（下の帯。数・収支は、変わらない）。傾けた 1 台は、向きが反転する', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const l0 = await openLayout(page);
  const last3 = async () => (await openLayout(page)).items.slice(-3);
  // L字と、L字（逆）を足す
  await tapOn(page, page.locator('[data-testid="quick-comp-cp-l-a"]'));
  await until(() => openLayout(page), (l) => l.items.length === l0.items.length + 3);
  eq(shapeOf(await last3()), L_SHAPE, '「L字」の並び');
  await tapOn(page, page.locator('[data-testid="quick-comp-cp-l-b"]'));
  await until(() => openLayout(page), (l) => l.items.length === l0.items.length + 6);
  eq(shapeOf(await last3()), L_MIRROR, '「L字（逆）」の並び（L字を、左右に映した形）');
  ok((await selPanel(page).innerText()).includes('グループ: L字（逆）'), '足した L字（逆）が、グループごと選ばれていない');
  const n0 = await countOf(page, 'pt-table'), profit0 = await headProfit(page);
  const box = (items) => [Math.min(...items.map((i) => i.x)), Math.min(...items.map((i) => i.y))];
  const b0 = box(await last3());
  // 左右反転: L字（逆）が、L字の形になる（外枠の位置は、変わらない）
  await tapBar(page, 'bar-flip-x');
  const f1 = await until(last3, (it) => same(shapeOf(it), L_SHAPE));
  eq(shapeOf(f1), L_SHAPE, '左右反転した L字（逆）は、L字の形になる');
  eq(box(f1), b0, '反転しても、外枠の位置は、変わらない');
  // 上下反転: 横 2 台が下・縦 1 台が上に来る
  await tapBar(page, 'bar-flip-y');
  const f2 = await until(last3, (it) => !same(shapeOf(it), L_SHAPE));
  eq(shapeOf(f2), [[0, 0, 90], [0, 150, 0], [150, 150, 0]], '上下反転した L字の並び');
  eq(box(f2), b0, '上下反転しても、外枠の位置は、変わらない');
  eq(await countOf(page, 'pt-table'), n0, '反転しても、備品の数は、変わらない');
  eq(await headProfit(page), profit0, '反転しても、収支は、変わらない');
  // 「元に戻す」2 回で、L字（逆）の形に戻る
  await undoTap(page);
  await undoTap(page);
  eq(shapeOf(await until(last3, (it) => same(shapeOf(it), L_MIRROR))), L_MIRROR, '「元に戻す」2 回で、反転の前に戻る');
  // 傾けた 1 台: 左右反転で、傾きが反転する（30° → 150°）。文字の向きも、一緒に反転する（20° → 340°）
  await tapOn(page, page.locator('[data-testid="quick-part-pt-banner"]'));
  await selPanel(page).locator('[data-testid="nudge"]').waitFor();
  const id = (await openLayout(page)).items.slice(-1)[0].id;
  const me = async () => (await openLayout(page)).items.find((i) => i.id === id);
  await typeNum(page, 'angle', '30');
  await until(me, (i) => i.angle === 30);
  await typeNum(page, 'text-angle', '20');
  const a0 = await until(me, (i) => i.textAngle === 20);
  await tapBar(page, 'bar-flip-x');
  const a1 = await until(me, (i) => i.angle === 150);
  eq([a1.angle, a1.textAngle, a1.x, a1.y], [150, 340, a0.x, a0.y], '傾けた 1 台の左右反転（傾き・文字の向きが反転。位置は、そのまま）');
  await tapBar(page, 'bar-flip-x');
  eq(await until(me, (i) => i.angle === 30), a0, '2 回反転すると、元に戻る');
}, phone);

add('V3', '文字は、備品の回し方（90° の回転・45° の傾き）に関係なく、横書きのまま・同じ大きさで出る。文字の向き・大きさは、備品ごとに変えられる（備品の向きとは別）。POPパネル（小）にも、名称が出る', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const nameBox = () => selPanel(page).locator('label.panel__row', { hasText: '表示名' }).locator('input');
  // POPパネル（小）: サンプルの図の 2 枚にも、足した 1 枚にも、名称が出る
  const pops = async () => (await figureTexts(page)).filter((x) => x === 'POP小').length;
  const p0 = await pops(), nPop = (await openLayout(page)).items.filter((i) => i.partTypeId === 'pt-pop-s').length;
  ok(nPop > 0 && p0 === nPop, `POPパネル（小）の名称が、図に出ていない（${nPop} 枚に対して ${p0} か所）`);
  await tapOn(page, page.locator('[data-testid="quick-part-pt-pop-s"]'));
  await selPanel(page).locator('[data-testid="nudge"]').waitFor();
  eq(await until(pops, (n) => n === p0 + 1), p0 + 1, '足した POPパネル（小）にも、名称が出る');
  // テーブルを足して、名前を付ける（図の中で、この 1 台の文字を見分けるため）
  await tapOn(page, page.locator('[data-testid="quick-part-pt-table"]'));
  await selPanel(page).locator('[data-testid="nudge"]').waitFor();
  const id = (await openLayout(page)).items.slice(-1)[0].id;
  const me = async () => (await openLayout(page)).items.find((i) => i.id === id);
  await nameBox().fill('試験卓');
  const s0 = await until(() => textOnPage(page, '試験卓'), (x) => !!x);
  eq(s0.angle, 0, '前提: 置いたばかりの備品の文字は、横書き');
  // 90° 回す（下の帯の「回転」）: 文字は、横書きのまま（縦書きに変えない）
  await tapBar(page, 'bar-rotate');
  await until(me, (i) => i.rot === 90);
  const s90 = await textOnPage(page, '試験卓');
  eq(s90.angle, 0, '90° 回した備品の文字は、横書きのまま');
  // 文字の大きさを決めてから、45° 傾ける: 文字は、横書きのまま・同じ大きさ
  await typeNum(page, 'text-size', '24');
  await until(me, (i) => i.textSize === 24);
  const z90 = await textOnPage(page, '試験卓');
  await tapBar(page, 'bar-turn45');
  await until(me, (i) => i.angle === 45);
  const z45 = await textOnPage(page, '試験卓');
  eq([z45.angle, z45.size], [0, z90.size], '45° 傾けても、文字は、横書きのまま・同じ大きさ（回し方で、扱いが変わらない）');
  ok(z90.size > 0 && z90.size !== s90.size, `文字の大きさを変えても、図の文字が変わらない（${s90.size} → ${z90.size}）`);
  // 文字の向きだけを変える（備品の向きは、そのまま）
  await typeNum(page, 'text-angle', '90');
  const it = await until(me, (i) => i.textAngle === 90);
  eq([it.rot, it.angle, it.textAngle, it.textSize], [90, 45, 90, 24], '文字の向きを変えても、備品の向き・傾きは、変わらない');
  eq((await textOnPage(page, '試験卓')).angle, 90, '図の上の文字の向き（紙に対して 90°）');
  // 備品をまっすぐに戻しても、文字の向きは、決めたまま
  await typeNum(page, 'angle', '0');
  await until(me, (i) => i.angle === undefined);
  eq((await textOnPage(page, '試験卓')).angle, 90, '備品の傾きを戻しても、文字の向きは、決めたまま（備品の向きとは別）');
  // 「横書き」（文字の向きを 0° に戻す）
  await tapOn(page, tid(page, 'text-h'));
  eq((await until(me, (i) => i.textAngle === undefined)).textAngle, undefined, '「横書き」で、文字の向きの指定が消える');
  eq((await textOnPage(page, '試験卓')).angle, 0, '「横書き」を押したあとの、図の上の文字の向き');
}, phone);

add('V4', '図形・テキスト（四角形・角丸・円・楕円・三角形・線・矢印・テキスト）を、図に自由に置ける。備品の数・収支には、入らない。名称・色・大きさ・角度・文字の大きさと向きを変えられる。線は、端の ● をなぞって、長さと向きを変えられる。再読み込みしても、残る', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const t = await touches(page);
  const l0 = await openLayout(page);
  const counts = () => page.locator('[data-testid^="count-"]').allInnerTexts();
  const c0 = await counts(), profit0 = await headProfit(page);
  const lastEnv = async () => (await openLayout(page)).env.slice(-1)[0];
  // 8 種類を、1 つずつ足す: 足したものは、選ばれた状態になる
  const KINDS = [['rect', 'rect'], ['round', 'round'], ['circle', 'ellipse'], ['ellipse', 'ellipse'], ['triangle', 'triangle'], ['line', 'line'], ['arrow', 'arrow'], ['label', 'label']];
  for (const [i, [key, kind]] of KINDS.entries()) {
    await tapOn(page, page.locator(`[data-testid="quick-free-${key}"]`));
    const l = await until(() => openLayout(page), (x) => x.env.length === l0.env.length + i + 1);
    eq([l.env.length, l.env.slice(-1)[0].kind], [l0.env.length + i + 1, kind], `「${key}」を足したあとの、図形の数と種類`);
    await until(() => selPanel(page).innerText(), (x) => x.includes('選択中の図形・テキスト'));
  }
  const l1 = await openLayout(page);
  ok(same(l1.items, l0.items), '図形・テキストを足して、備品が変わってしまった');
  eq(await counts(), c0, '図形・テキストは、備品の数に入らない');
  eq(await headProfit(page), profit0, '図形・テキストは、収支に入らない');
  ok(l1.env.slice(-8).every((e) => e.venue !== true), '足した図形・テキストは、この案件のもの（会場雛形には入らない）');
  const circle = l1.env.slice(-6)[0];
  eq(circle.w, circle.h, '「円」は、幅と奥行が同じ');
  // 四角形を足して、名称・色・大きさ・角度・文字を変える
  await tapOn(page, page.locator('[data-testid="quick-free-rect"]'));
  await until(() => openLayout(page), (x) => x.env.length === l0.env.length + 9);
  const id = (await lastEnv()).id;
  const me = async () => (await openLayout(page)).env.find((e) => e.id === id);
  await tid(page, 'env-label').fill('受付｜案内');
  eq((await until(me, (e) => e.label === '受付\n案内')).label, '受付\n案内', '名称（「｜」で改行）');
  ok((await figureTexts(page)).some((x) => x.includes('受付')), '名称が、図に出ない');
  await tapOn(page, tid(page, 'tone-red'));
  eq((await until(me, (e) => e.tone === 'red')).tone, 'red', '色');
  await typeNum(page, 'w', '240');
  await typeNum(page, 'h', '90');
  await typeNum(page, 'angle', '200');
  await typeNum(page, 'text-size', '18');
  await typeNum(page, 'text-angle', '45');
  const e1 = await until(me, (e) => e.textAngle === 45);
  eq([e1.w, e1.h, e1.angle, e1.textSize, e1.textAngle], [240, 90, 200, 18, 45], '大きさ・角度（180° 以上も指定できる）・文字の大きさ・文字の向き');
  await tapOn(page, tid(page, 'free-hollow'));
  eq((await until(me, (e) => e.hollow === true)).hollow, true, '枠線だけ');
  // 線: 端の ● をなぞると、長さと向きが変わる（始点は、動かない）
  await tapOn(page, page.locator('[data-testid="quick-free-line"]'));
  await until(() => openLayout(page), (x) => x.env.length === l0.env.length + 10);
  const line0 = await lastEnv();
  eq(await page.locator('[data-testid="resize-handle"]').getAttribute('data-grip'), 'end', '線の ● は、端（長さと向き）のつまみ');
  await showFigure(page);
  await sleep(250);
  await t.drag(await gripAt(page), 30, 40);
  const line1 = await until(lastEnv, (e) => e.w !== line0.w);
  ok(line1.w > line0.w && line1.angle !== line0.angle, `線の端をなぞっても、長さ・向きが変わらない（${line0.w}・${line0.angle ?? 0}° → ${line1.w}・${line1.angle ?? 0}°）`);
  eq(line1.h, line0.h, '線の太さは、変わらない');
  // 削除（下の帯）→「元に戻す」で、戻る
  await tapBar(page, 'bar-delete');
  await until(() => openLayout(page), (x) => x.env.length === l0.env.length + 9);
  await undoTap(page);
  eq((await until(() => openLayout(page), (x) => x.env.length === l0.env.length + 10)).env.length, l0.env.length + 10, '削除を「元に戻す」と、線が戻る');
  // 再読み込みしても、残る（図形・テキストの項目が、落ちない）
  const before = await openLayout(page);
  await page.reload();
  await openProject(page);
  await sheet(page, 'レイアウト');
  ok(same((await openLayout(page)).env, before.env), '再読み込みで、図形・テキストが、変わってしまった');
  eq(await counts(), c0, '再読み込みしたあとの、備品の数');
}, phone);

add('V5', '画像を、独立したパーツとして置ける（縮めて、案件に保存する）。動かす・大きさを変える・反転する、ができる。PNG・PDF の出力にも入る。消すと、画像のデータも案件から消える（「元に戻す」で、戻る）。備品の数・収支には、入らない', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const pid = (await appData(page)).projects.find((x) => x.name === 'ikyu').id;
  const proj = async () => (await appData(page)).projects.find((x) => x.id === pid);
  const p0 = await proj(), profit0 = await headProfit(page);
  const counts = () => page.locator('[data-testid^="count-"]').allInnerTexts();
  const c0 = await counts();
  eq(Object.keys(p0.images ?? {}).length, 0, '前提: 案件に、画像は無い');
  await tid(page, 'image-input').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: await checkerPng(page) });
  const p1 = await until(proj, (p) => p.layout.env.some((e) => e.kind === 'image'), 8000);
  const el = p1.layout.env.find((e) => e.kind === 'image');
  ok(el && el.img && p1.images?.[el.img], '画像を選んでも、画像のパーツが置かれない');
  const im = p1.images[el.img];
  // 透明な所の無い PNG は、JPEG にして持つ（PNG のままだと、小さくしないと、入らない）
  ok(im.src.startsWith('data:image/jpeg;base64,') && im.src.length <= 80000, `画像が、縮められていない（${im.src.slice(0, 22)}… ${im.src.length} 文字）`);
  ok(near(el.w / el.h, MAP.w / MAP.h, 0.02), `画像のパーツの縦横比が、元の画像と違う（${el.w}×${el.h}）`);
  eq(await figure(page).locator('[data-testid="figure-image"]').count(), 1, '図の上に、画像が出る');
  ok((await selPanel(page).innerText()).includes('選択中の図形・テキスト'), '足した画像が、選ばれていない');
  eq(await counts(), c0, '画像は、備品の数に入らない');
  eq(await headProfit(page), profit0, '画像は、収支に入らない');
  ok(el.venue !== true && same(p1.layout.items, p0.layout.items), '画像は、この案件のもの（備品は、変わらない）');
  // 位置・大きさを、数値で決める（画像は、片方の辺を決めると、縦横比を保って、もう片方も決まる）
  await typeNum(page, 'x', '300');
  await typeNum(page, 'y', '200');
  await typeNum(page, 'w', '300');
  const me = async () => (await proj()).layout.env.find((e) => e.id === el.id);
  const e2 = await until(me, (e) => e.x === 300 && e.y === 200 && e.w === 300);
  eq([e2.x, e2.y, e2.w], [300, 200, 300], '画像の位置と幅');
  ok(near(e2.h, 200, 1), `幅だけを決めたとき、画像の縦横比が保たれない（${e2.w}×${e2.h}）`);
  // PNG・PDF の出力に、画像が入る（画像の中心の色が、紙の色ではない）
  const box = await fullBox(page);
  const widthOf = async (buf, type) => (await pixelsOf(page, buf, type, [[0, 0]])).w;
  const at = [410, 260];                // 画像の中（市松模様の、ます目の中ほど）
  const png = await exportPng(page);
  const pngPx = (await pixelsOf(page, png, 'image/png', [toImage(box, await widthOf(png, 'image/png'), 0.02)(...at)])).px[0];
  ok(colorGap(pngPx, MAP.paper) > 60, `PNG の出力に、画像が入っていない（画像の中の色 ${pngPx}）`);
  const jpg = jpegOfPdf(await exportPdf(page));
  const pdfPx = (await pixelsOf(page, jpg, 'image/jpeg', [toImage(box, await widthOf(jpg, 'image/jpeg'), 0)(...at)])).px[0];
  ok(colorGap(pdfPx, MAP.paper) > 60, `PDF の出力に、画像が入っていない（画像の中の色 ${pdfPx}）`);
  // 図の上の画像を押して、選び直す（出力すると、選択は外れる）→ 左右反転（下の帯）
  await showFigure(page);
  await sleep(250);
  await tapCm(page, ...at);
  await bar(page).waitFor();
  ok((await selPanel(page).innerText()).includes('選択中の図形・テキスト'), '図の上の画像を押しても、選ばれない');
  await tapBar(page, 'bar-flip-x');
  eq((await until(me, (e) => e.flipX === true)).flipX, true, '画像の左右反転');
  // 消すと、画像のデータも、案件から消える。「元に戻す」で、画像ごと戻る
  await tapBar(page, 'bar-delete');
  const p3 = await until(proj, (p) => !p.layout.env.some((e) => e.kind === 'image') && Object.keys(p.images ?? {}).length === 0);
  eq([p3.layout.env.filter((e) => e.kind === 'image').length, Object.keys(p3.images ?? {}).length], [0, 0], '画像のパーツを消すと、画像のデータも、案件から消える');
  await undoTap(page);
  const p4 = await until(proj, (p) => p.layout.env.some((e) => e.kind === 'image') && !!p.images?.[el.img]);
  eq(p4.images[el.img], im, '「元に戻す」で、画像のデータごと戻る');
  eq(await figure(page).locator('[data-testid="figure-image"]').count(), 1, '戻したあと、図の上に、画像が出る');
  // 再読み込みしても、残る
  await page.reload();
  await openProject(page);
  await sheet(page, 'レイアウト');
  eq(await figure(page).locator('[data-testid="figure-image"]').count(), 1, '再読み込みしたあとも、図の上に、画像が出る');
  eq((await proj()).images[el.img], im, '再読み込みしたあとの、画像のデータ');
}, phone);

add('V6', 'レイアウトの画面の見出しの案件名を押して、その場で、案件名・会期を直せる（鉛筆の印。基本情報と同じデータ。二重に持たない）。直すと、図のタイトル・会期・基本情報が、一緒に変わる。未入力・誤りは、見出しの色と、欄の注意で分かる。基本情報で直しても、レイアウトの画面に出る', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await page.waitForSelector('.pv svg.layout-svg');
  await sleep(300);
  const pid = (await appData(page)).projects.find((x) => x.name === 'ikyu').id;
  const proj = async () => (await appData(page)).projects.find((x) => x.id === pid);
  const p0 = await proj();
  const toggle = tid(page, 'meta-toggle'), now = tid(page, 'meta-now'), form = tid(page, 'meta-form'), period = tid(page, 'meta-period');
  const nameNow = async () => (await now.locator('.pv__name').innerText()).trim();
  const missing = (loc) => loc.evaluate((el) => el.classList.contains('is-missing'));
  /** いまの位置のまま、指で押す（見出しは、上に固定されている。画面の中央へ送ってから押す tapOn は、使わない） */
  const tapHere = async (loc) => { const b = await loc.boundingBox(); await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); };
  // 見出しの案件名は、ページを送らなくても、画面の上端にある。指で押せる大きさで、鉛筆の印が付いている（直せることが、見て分かる）
  const tb = await toggle.boundingBox();
  ok(tb.y >= 0 && tb.y + tb.height <= 60 && tb.height >= 40, `案件名のボタンが、画面の上端の見出しに無い・小さい（上端 ${Math.round(tb.y)}・高さ ${Math.round(tb.height)}）`);
  ok(await toggle.locator('.pv__pencil').isVisible(), '案件名に、鉛筆の印が無い');
  eq([await nameNow(), (await period.innerText()).trim(), await toggle.getAttribute('aria-expanded')], ['ikyu', '11/13〜11/17', 'false'], '見出しの案件名・会期（スマホの幅では、月日だけ）・開け閉めの印');
  eq([await missing(now.locator('.pv__name')), await missing(period)], [false, false], '入力が済んでいる間は、色を付けない');
  eq(await page.locator('[data-testid="figmeta"]').count(), 0, '図の下の「案件名・会期を直す」（Version 6.6）は、もう無い（直す場所は、見出しの 1 か所）');
  // 開く: 案件名・開始日・終了日の欄が、見出しのすぐ下に出る。図は、動かない（欄は、図の上に重ねて出す）
  const fig0 = await figure(page).boundingBox();
  await tapHere(toggle);
  await form.waitFor();
  eq(await toggle.getAttribute('aria-expanded'), 'true', '開いたときの印');
  const hb = await page.locator('.pv__head').boundingBox(), fb = await form.boundingBox();
  ok(Math.abs(fb.y - (hb.y + hb.height)) <= 6, `欄が、見出しのすぐ下に出ていない（欄の上端 ${Math.round(fb.y)} ／ 見出しの下端 ${Math.round(hb.y + hb.height)}）`);
  ok(near((await figure(page).boundingBox()).y, fig0.y, 0.5), '欄を開いたら、図が動いた');
  for (const id of ['meta-name', 'meta-start', 'meta-end']) {
    // 文字は 16px 以上（iPhone が、入力時に画面を拡大しない）。キーボードが出ても隠れない高さにある（iPhone のキーボードは、画面の下の半分ほどを覆う。欄は、上から 300px までに収める）
    const fs = await tid(page, id).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    ok(fs >= 16, `入力欄（${id}）の文字が、16px より小さい（${fs}px）`);
    const b = await tid(page, id).boundingBox();
    ok(b.y >= hb.y + hb.height - 6 && b.y + b.height <= 300 && b.height >= 40, `入力欄（${id}）が、画面の上のほうに無い・小さい（${Math.round(b.y)}〜${Math.round(b.y + b.height)}）`);
  }
  eq([await tid(page, 'meta-name').inputValue(), await tid(page, 'meta-start').inputValue(), await tid(page, 'meta-end').inputValue()], [p0.name, p0.startDate, p0.endDate], '欄の値は、基本情報と同じ');
  eq([await tid(page, 'meta-days').innerText(), await tid(page, 'meta-warn').count()], ['11/13(金)〜11/17(火)（5日間）', 0], '欄の中の、会期の確かめ（曜日・日数）。入力が済んでいる間は、注意を出さない');
  // 案件名を直す → 案件のデータ・図のタイトル・見出しが変わる
  await tid(page, 'meta-name').fill('ikyu 秋の回');
  eq((await until(proj, (p) => p.name === 'ikyu 秋の回')).name, 'ikyu 秋の回', '案件名（案件のデータ）');
  ok((await figureTexts(page)).some((x) => x.includes('ikyu 秋の回')), '図のタイトルが、変わらない');
  eq(await nameNow(), 'ikyu 秋の回', '見出しの案件名');
  // 終了日を直す → 案件のデータ・図の会期・見出しが変わる
  await tid(page, 'meta-end').fill('2026-11-18');
  const p1 = await until(proj, (p) => p.endDate === '2026-11-18');
  eq([p1.startDate, p1.endDate], [p0.startDate, '2026-11-18'], '会期（案件のデータ）');
  ok((await figureTexts(page)).some((x) => x.includes('会期') && x.includes('11/18')), `図の会期が、変わらない（${(await figureTexts(page)).filter((x) => x.includes('会期')).join(' / ')}）`);
  eq([(await period.innerText()).trim(), await tid(page, 'meta-days').innerText()], ['11/13〜11/18', '11/13(金)〜11/18(水)（6日間）'], '見出しの会期・欄の中の確かめ');
  ok(same(p1.layout.items, p0.layout.items) && same(p1.layout.env, p0.layout.env), '案件名・会期を直して、図の中身が変わってしまった');
  eq(Object.keys(p1).filter((k) => !(k in p0)).filter((k) => k !== 'updatedAt'), [], '案件に、別の項目を増やさない（基本情報と同じ項目を、書き換える）');
  // 未入力・誤りは、見出しの色と、欄の注意で分かる（レイアウトの画面には、警告の件数のボタンを出さないので）
  await tid(page, 'meta-name').fill('');
  await until(proj, (p) => p.name === '');
  eq([await nameNow(), await missing(now.locator('.pv__name')), (await tid(page, 'meta-warn').innerText()).trim(), await tid(page, 'meta-name').evaluate((el) => el.classList.contains('is-warn'))],
    ['（名称未設定）', true, '⚠ 案件名が未入力です。', true], '案件名を空にしたとき（見出し・色・注意・欄の色）');
  await tid(page, 'meta-name').fill('ikyu 秋の回');
  await tid(page, 'meta-end').fill('2026-11-10');
  await until(proj, (p) => p.endDate === '2026-11-10');
  eq([(await period.innerText()).trim(), await missing(period), (await tid(page, 'meta-warn').innerText()).trim(), await tid(page, 'meta-days').count()],
    ['会期を確認', true, '⚠ 終了日が開始日より前になっています。', 0], '終了日を、開始日より前にしたとき');
  await tid(page, 'meta-end').fill('');
  await until(proj, (p) => p.endDate === '');
  eq([(await period.innerText()).trim(), await missing(period), (await tid(page, 'meta-warn').innerText()).trim()], ['会期未設定', true, '⚠ 期間（開始日・終了日）が未入力です。'], '終了日を空にしたとき');
  await tid(page, 'meta-end').fill('2026-11-18');
  await until(proj, (p) => p.endDate === '2026-11-18');
  eq([await nameNow(), (await period.innerText()).trim(), await missing(now.locator('.pv__name')), await missing(period), await tid(page, 'meta-warn').count()], ['ikyu 秋の回', '11/13〜11/18', false, false, 0], '入れ直したあと');
  // 閉じる: 「閉じる」のボタン・欄の外（図）に触れる・案件名を、もう一度押す
  await tapHere(tid(page, 'meta-close'));
  await form.waitFor({ state: 'detached' });
  await tapHere(toggle);
  await form.waitFor();
  const fg = await figure(page).boundingBox();
  await page.touchscreen.tap(fg.x + fg.width * 0.3, fg.y + fg.height - 12);          // 欄の下に見えている、図の下の端
  await form.waitFor({ state: 'detached' });
  await tapHere(toggle);
  await form.waitFor();
  await tapHere(toggle);
  await form.waitFor({ state: 'detached' });
  eq(await toggle.getAttribute('aria-expanded'), 'false', '閉じたときの印');
  // 基本情報にも、同じ値が出る
  await sheet(page, '基本情報');
  eq([await kv(page, '案件名').inputValue(), await kv(page, '終了日').inputValue()], ['ikyu 秋の回', '2026-11-18'], '基本情報の案件名・終了日');
  // 基本情報で直すと、レイアウトの画面にも出る
  await kv(page, '案件名').fill('ikyu 冬の回');
  await until(proj, (p) => p.name === 'ikyu 冬の回');
  await sheet(page, 'レイアウト');
  eq(await nameNow(), 'ikyu 冬の回', '基本情報で直した案件名が、レイアウトの画面の見出しに出る');
  ok((await figureTexts(page)).some((x) => x.includes('ikyu 冬の回')), '基本情報で直した案件名が、図のタイトルに出ない');
}, phone);

add('X1', 'スマホの幅のレイアウトの画面は、図を作ることに絞った表示（Version 7.2）。アプリの見出し・置き場所の帯・上のタブ・利益・警告の件数・ツールバーを出さず、ページを送らなくても、図の全体が見える。見出しは 1 行で、上に固定（←・案件名・保存の状態・「出力・設定」）。「出力・設定」で、PDF・画像・用紙・吸着・編集する層が出る。ほかのシート・一覧に移ると、元の表示に戻る', async ({ page }) => {
  await setup(page);
  const shown = (q) => page.locator(q).first().isVisible();
  const chrome = async () => [await shown('.app__head'), await shown('.spacebar'), await shown('.app__tabs'), await shown('.pv__profit'), await page.locator('.warnbtn').count()];
  const tapHere = async (loc) => { const b = await loc.boundingBox(); await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); };
  const headBox = () => page.locator('.pv__head').boundingBox();
  eq(await chrome(), [true, true, true, true, 1], '基本情報のシート: アプリの見出し・帯・上のタブ・利益・警告の件数が出ている');
  const profit0 = await headProfit(page);
  await sheet(page, 'レイアウト');
  await page.waitForSelector('.pv svg.layout-svg');
  await sleep(300);
  eq(await chrome(), [false, false, false, false, 0], 'レイアウトのシート: どれも出さない');
  eq([await headProfit(page), await page.locator('.warnlist').count()], [profit0, 0], '利益は、隠しているだけ（値は、同じ）。警告の一覧も、出さない');
  // 見出しは 1 行で、画面の上端。ページを送らなくても、「追加」の欄・拡大縮小・図の全体が、1 画面に入っている。図は、画面の幅いっぱい
  const vw = page.viewportSize().width;
  const head = await headBox(), tabsTop = (await page.locator('.sheettabs').boundingBox()).y;
  eq(await scrollYOf(page), 0, 'レイアウトを開いたときに、ページを送らない（送らなくても、図が見える）');
  ok(Math.round(head.y) === 0 && head.height <= 56, `見出しが、1 行で、画面の上端に無い（上端 ${head.y}・高さ ${head.height}）`);
  for (const id of ['meta-toggle', 'pv-sync', 'tools-toggle']) ok(await onScreen(page, tid(page, id)), `見出しの「${id}」が、画面の中に無い`);
  const bk = page.getByRole('button', { name: '← 案件一覧' });
  eq((await bk.innerText()).trim(), '←', 'スマホの幅の見出しでは、「←」だけを見せる（読み上げの名前は、「← 案件一覧」のまま）');
  const bkb = await bk.boundingBox(), tgb = await tid(page, 'tools-toggle').boundingBox();
  ok(bkb.width >= 40 && bkb.height >= 40 && tgb.height >= 40 && tgb.width >= 40, '見出しのボタンが、指で押すには小さい');
  eq(await overflowX(page), 0, 'ページの横のはみ出し');
  const fb = await figure(page).boundingBox();
  ok(fb.y >= head.y + head.height && fb.y + fb.height <= tabsTop + 0.5, `図の全体が、見出しと下のタブの間に入っていない（図 ${Math.round(fb.y)}〜${Math.round(fb.y + fb.height)} ／ 見出しの下端 ${Math.round(head.y + head.height)}・タブの上端 ${Math.round(tabsTop)}）`);
  ok(fb.width >= vw - 30, `図が、画面の幅いっぱいに出ていない（幅 ${Math.round(fb.width)}）`);
  ok((await onScreen(page, tid(page, 'quickadd'))) && (await onScreen(page, tid(page, 'zoombar'))), '「追加」の欄・拡大縮小が、画面の中に無い');
  // 保存の状態は、アプリの見出しのものと、同じ文。どちらのデータ（共有・この端末だけ）かは、見出しの下の線の色でも分かる
  eq(await tid(page, 'pv-sync').innerText(), await page.locator('.app__head .sync').evaluate((el) => el.textContent), '保存の状態（アプリの見出しと、同じ文）');
  eq(await page.locator('.pv__head--layout.pv__head--local').count(), 1, 'この端末だけのデータの印（見出しの線の色）');
  // 「出力・設定」: 初めは閉じている。開いた欄（ツールバー）は、見出しのすぐ下に、図の上に重ねて出る（図を、押し下げない。ページも、送らない）。PDF・画像（出力）が、先に並ぶ
  const bar = tid(page, 'toolbar'), tools = tid(page, 'tools-toggle'), fab = tid(page, 'undo-fab');
  const figY = async () => (await figure(page).boundingBox()).y;
  const underHead = async (when) => {
    const bb = await bar.boundingBox(), hb = await headBox();
    ok(bb.y >= hb.y + hb.height - 0.5 && bb.y <= hb.y + hb.height + 12, `開いた欄が、見出しのすぐ下に見えていない（${when}。欄の上端 ${Math.round(bb.y)} ／ 見出しの下端 ${Math.round(hb.y + hb.height)}）`);
  };
  eq([await bar.isVisible(), await tools.getAttribute('aria-expanded'), await fab.count()], [false, 'false', 1], '初めは、閉じている（「元に戻す」は、右下に出ている）');
  const fy0 = await figY();
  await tapHere(tools);
  await bar.waitFor();
  await sleep(300);
  await underHead('ページの先頭');
  ok(near(await figY(), fy0, 0.5) && (await scrollYOf(page)) === 0, `「出力・設定」を開いたら、図が動いた・ページが送られた（図の上端 ${Math.round(fy0)} → ${Math.round(await figY())}・送り ${await scrollYOf(page)}）`);
  const pdf = page.getByRole('button', { name: /PDF ダウンロード/ });
  for (const [label, loc] of [['PDF', pdf], ['画像', tid(page, 'export-png')], ['用紙', tid(page, 'paper-select')], ['版', tid(page, 'version-state')], ['吸着', bar.locator('label', { hasText: '吸着' }).locator('select')], ['編集する層', bar.locator('.seg')], ['元に戻す', bar.getByRole('button', { name: /元に戻す/ })]]) {
    ok(await onScreen(page, loc), `「出力・設定」を開いても、${label} が、画面の中に無い`);
  }
  ok((await pdf.boundingBox()).y < (await bar.locator('.seg').boundingBox()).y, '出力（PDF・画像）が、先に並んでいない');
  await until(() => fab.count(), (c) => c === 0);
  eq([await tools.getAttribute('aria-expanded'), await fab.count()], ['true', 0], '開いたときの印。「元に戻す」は、ツールバーの中のものだけ（右下のものは、出さない）');
  // 開いたまま、案件名を押す → 「出力・設定」は閉じて、案件名・会期の欄が出る（2 つを、同時には開かない＝案件名の欄が、出力のボタンを隠さない）。逆も、同じ。図は、動かない
  await tapHere(tid(page, 'meta-toggle'));
  await tid(page, 'meta-form').waitFor();
  eq([await bar.isVisible(), await tools.getAttribute('aria-expanded')], [false, 'false'], '案件名の欄を開いたら、「出力・設定」は閉じる');
  await tapHere(tools);
  await bar.waitFor();
  eq([await tid(page, 'meta-form').count(), await onScreen(page, tid(page, 'export-png')), await tid(page, 'meta-toggle').getAttribute('aria-expanded')], [0, true, 'false'], '「出力・設定」を開いたら、案件名の欄は閉じる（出力のボタンが、隠れない）');
  ok(near(await figY(), fy0, 0.5), `欄を入れ替えたら、図が動いた（${Math.round(fy0)} → ${Math.round(await figY())}）`);
  // 図（欄の外）を押すと、閉じる
  const fb2 = await figure(page).boundingBox();
  await page.touchscreen.tap(fb2.x + fb2.width / 2, fb2.y + fb2.height - 6);
  await until(() => bar.isVisible(), (v) => !v);
  eq([await bar.isVisible(), await tools.getAttribute('aria-expanded'), await fab.count()], [false, 'false', 1], '図（欄の外）を押すと、閉じる（「元に戻す」は、右下に戻る）');
  // ページを下へ送ってから開いても、ページは送られず、開いた欄は、見出しのすぐ下に出る（見ていた所が、動かない）。閉じても、動かない
  // （iPhone の Safari は、上に物が入っても、見ていた位置を保たない。図を押し下げる作りにすると、送ったあとの開け閉めで、図が跳ぶ）
  await page.evaluate(() => window.scrollTo(0, 400));
  await sleep(200);
  eq([Math.round((await headBox()).y), await shown('.app__head')], [0, false], 'ページを送っても、見出しは、画面の上端に残る');
  const canvasTop = () => page.locator('.editor__canvas').evaluate((el) => Math.round(el.getBoundingClientRect().top));
  const c0 = await canvasTop();
  await tapHere(tools);
  await bar.waitFor();
  await sleep(300);
  await underHead('ページを 400px 送ったあと');
  eq([await scrollYOf(page), await canvasTop()], [400, c0], '送ったあとに開いても、ページ・図の欄は、動かない');
  ok((await onScreen(page, pdf)) && (await onScreen(page, tid(page, 'export-png'))), '送ったあとに開いても、PDF・画像のボタンが、画面の中にある');
  await tapHere(tools);
  await until(() => bar.isVisible(), (v) => !v);
  eq([await scrollYOf(page), await canvasTop(), await tools.getAttribute('aria-expanded')], [400, c0, 'false'], 'もう一度押すと、閉じる（ページ・図の欄は、動かない）');
  // ほかのシートへ移ると、元の表示に戻る。レイアウトに戻ると、また、絞った表示になる（「出力・設定」は、閉じている）
  await tapHere(tools);
  await bar.waitFor();
  await sheet(page, '基本情報');
  eq(await chrome(), [true, true, true, true, 1], '基本情報のシートに移ったとき');
  await sheet(page, 'レイアウト');
  await page.waitForSelector('.pv svg.layout-svg');
  eq([...(await chrome()), await bar.isVisible()], [false, false, false, false, 0, false], 'レイアウトのシートに戻ったとき（「出力・設定」は、閉じている）');
  // 「←」で、案件の一覧に戻る（アプリの見出し・帯・上のタブが、戻る）
  await bk.click();
  await page.waitForSelector('[data-testid="project-cards"]');
  eq([await shown('.app__head'), await shown('.spacebar'), await shown('.app__tabs')], [true, true, true], '一覧に戻ったとき');
}, phone);

add('X2', 'PC の幅のレイアウトの画面: アプリの見出し・上のタブ・ツールバーは、これまでどおり出ている（「出力・設定」のボタンは、出ない）。利益・警告の件数・日報の帯は、出さない（ほかのシートでは、出る）。案件名を押して、案件名・会期を直せる。Esc・欄の外を押す・案件名をもう一度押すと、閉じる', async ({ page }) => {
  await setup(page);
  const shown = (q) => page.locator(q).first().isVisible();
  await toJcos(page);                                                                   // 日報の帯が出る案件（JCOS 案件）にする
  const side = async () => [await shown('.pv__profit'), await page.locator('.warnbtn').count(), await shown('[data-testid="report-bar"]'), await page.locator('[data-testid="report-bar"]').count()];
  eq(await side(), [true, 1, true, 1], '基本情報のシート: 粗利・警告の件数・日報の帯が出ている');
  await sheet(page, 'レイアウト');
  await page.waitForSelector('.pv svg.layout-svg');
  eq([await shown('.app__head'), await shown('.spacebar'), await shown('.app__tabs'), await shown('[data-testid="toolbar"]'), await shown('[data-testid="tools-toggle"]'), await shown('[data-testid="pv-sync"]')],
    [true, true, true, true, false, false], 'レイアウトのシート（PC の幅）: アプリの見出し・帯・上のタブ・ツールバーは、出ている。「出力・設定」・保存の状態（見出しの中）は、出さない');
  eq(await side(), [false, 0, false, 1], 'レイアウトのシート: 利益・警告の件数・日報の帯は、出さない（日報の帯は、隠すだけ。外さない）');
  for (const [label, loc] of [['PDF', page.getByRole('button', { name: /PDF ダウンロード/ })], ['画像', tid(page, 'export-png')], ['用紙', tid(page, 'paper-select')], ['編集する層', page.locator('.toolbar .seg')]]) ok(await loc.isVisible(), `PC の幅では、${label} は、いつも出ている`);
  eq((await page.getByRole('button', { name: '← 案件一覧' }).innerText()).trim(), '← 案件一覧', '「← 案件一覧」は、これまでどおり');
  // 案件名を押す → 欄が、見出しのすぐ下に出る（図は、動かない）
  const toggle = tid(page, 'meta-toggle'), form = tid(page, 'meta-form');
  ok(await toggle.locator('.pv__pencil').isVisible(), '案件名に、鉛筆の印が無い');
  eq((await tid(page, 'meta-period').innerText()).trim(), '11/13(金)〜11/17(火)（5日間）', '見出しの会期（広い画面では、曜日・日数も出す）');
  // PC の幅では、案件の見出しは、固定しない。先の操作でページを送っていると、押すときに、見出しの見える所まで戻る。図の位置は、ページの中の位置で比べる
  const figDocY = () => figure(page).evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
  const fig0 = await figDocY();
  await toggle.click();
  await form.waitFor();
  const hb = await page.locator('.pv__head').boundingBox(), fbx = await form.boundingBox();
  ok(fbx.y >= hb.y + hb.height - 1 && fbx.y <= hb.y + hb.height + 10, `欄が、見出しのすぐ下に出ていない（欄の上端 ${Math.round(fbx.y)} ／ 見出しの下端 ${Math.round(hb.y + hb.height)}）`);
  ok(near(await figDocY(), fig0, 0.5), `欄を開いたら、図が、ページの中で動いた（${Math.round(fig0)} → ${Math.round(await figDocY())}）`);
  const pid = (await appData(page)).projects.find((x) => x.name === 'ikyu').id;
  const proj = async () => (await appData(page)).projects.find((x) => x.id === pid);
  await tid(page, 'meta-name').fill('ikyu PC');
  await tid(page, 'meta-start').fill('2026-11-14');
  const p1 = await until(proj, (p) => p.name === 'ikyu PC' && p.startDate === '2026-11-14');
  eq([p1.name, p1.startDate, p1.endDate], ['ikyu PC', '2026-11-14', '2026-11-17'], '案件のデータ');
  eq([(await tid(page, 'meta-now').locator('.pv__name').innerText()).trim(), (await tid(page, 'meta-period').innerText()).trim()], ['ikyu PC', '11/14(土)〜11/17(火)（4日間）'], '見出しの案件名・会期');
  ok((await figureTexts(page)).some((x) => x.includes('ikyu PC')), '図のタイトルが、変わらない');
  // 閉じる: Esc・欄の外を押す・案件名を、もう一度押す。日本語の変換を取り消す Esc（変換中のキー）では、閉じない
  await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true })));
  await sleep(150);
  eq(await form.count(), 1, '変換中の Esc では、欄を閉じない');
  await page.keyboard.press('Escape');
  await form.waitFor({ state: 'detached' });
  await toggle.click();
  await form.waitFor();
  await page.locator('[data-testid="zoombar"]').click({ position: { x: 3, y: 3 } });
  await form.waitFor({ state: 'detached' });
  await toggle.click();
  await form.waitFor();
  await toggle.click();
  await form.waitFor({ state: 'detached' });
  // ほかのシートでは、これまでどおり、利益・警告の件数・日報の帯が出る
  await sheet(page, '試算');
  eq(await side(), [true, 1, true, 1], '試算のシート: 粗利・警告の件数・日報の帯が出る');
});

add('V7', '出力の項目（タイトル・会期・制作表記・作成日・版数・凡例・未確認事項）を、出す・出さないで選べる。出さない項目のぶんの余白は取らず、図面が大きくなる。PDF は、A4 縦・横を選べる（用紙の向きだけを変えても、版数は上がらない）', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const finishOf = async () => (await openLayout(page)).finish;
  if (await tid(page, 'finish-enable').count()) await tid(page, 'finish-enable').click();
  const f0 = await until(finishOf, (f) => !!f);
  ok(f0, '「提出用の体裁を有効にする」を押しても、体裁が付かない');
  const checked = (id) => tid(page, id).isChecked();
  eq([await checked('finish-show-title'), await checked('finish-show-period'), await checked('finish-show-credit'), await checked('finish-show-date'), await checked('finish-show-version'), await checked('finish-legend'), await checked('finish-show-notes')],
    [true, true, true, true, true, false, false], '初めの設定: 凡例・未確認事項は出さない。ほかは出す');
  eq([await figure(page).locator('[data-testid="figure-legend"]').count(), (await figureTexts(page)).filter((x) => x.includes('未確認事項')).length], [0, 0], '初めは、凡例・未確認事項を、図に出さない');
  const notes0 = (await openLayout(page)).notes;
  const W = (await openLayout(page)).width, H = (await openLayout(page)).height;
  const b0 = await fullBox(page);
  eq(await figure(page).locator('[data-testid="figure-title"], [data-testid="figure-period"], [data-testid="figure-credit"]').count(), 3, '前提: 初めは、タイトル・会期・制作表記が、図に出ている');
  // すべて出さない → 図の枠が、図面そのもの（＋寸法の注記の 1 行）まで小さくなる = 用紙の上で、図面が大きくなる
  for (const id of ['finish-show-title', 'finish-show-period', 'finish-show-credit', 'finish-show-date', 'finish-show-version']) await tid(page, id).uncheck();
  const b1 = await until(() => fullBox(page), (b) => b[3] < b0[3]);
  ok(b1[3] < b0[3] && b1[2] <= b0[2], `項目を出さないようにしても、図の枠が小さくならない（${b0} → ${b1}）`);
  ok(b1[2] / W < 1.02 && b1[3] / H < 1.06, `出さない項目のぶんの余白が、残っている（図面 ${W}×${H} に対して、枠 ${b1[2]}×${b1[3]}）`);
  eq(await figure(page).locator('[data-testid="figure-title"], [data-testid="figure-period"], [data-testid="figure-credit"]').count(), 0, 'タイトル・会期・制作表記を、図に出さない');
  ok((await figureTexts(page)).some((x) => x.includes('寸法未確認')), '寸法が未確認のときは、短い注意書きだけを残す');
  eq((await openLayout(page)).notes, notes0, '出さない項目の内容（未確認事項）は、そのまま残る');
  // 凡例を出す → 凡例のぶん、枠が広がる。外すと、元に戻る
  await tid(page, 'finish-legend').check();
  const b2 = await until(() => fullBox(page), (b) => b[3] > b1[3]);
  eq(await figure(page).locator('[data-testid="figure-legend"]').count(), 1, '凡例を出す');
  await tid(page, 'finish-legend').uncheck();
  eq(await until(() => fullBox(page), (b) => b[3] === b1[3]), b1, `凡例を外すと、枠が元に戻る（凡例あり ${b2}）`);
  // PDF: 用紙の向き（自動・A4 横・A4 縦）。図面は、余白の内側いっぱいに置く
  const mediaBox = (pdf) => /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(pdf.toString('latin1')).slice(1).map(Number).map(Math.round);
  const placed = (pdf) => /q ([\d.]+) 0 0 ([\d.]+) ([\d.]+) ([\d.]+) cm \/Im0 Do Q/.exec(pdf.toString('latin1')).slice(1).map(Number);
  const versionNow = async () => (await openLayout(page)).version;
  const v0 = await versionNow();
  const paper = tid(page, 'paper-select');
  eq(await paper.inputValue(), '', '初めは「自動」（図の形に合わせる）');
  eq(mediaBox(await exportPdf(page)), W >= H ? [842, 595] : [595, 842], '「自動」の用紙の向き（横長の図面は、A4 横）');
  const v1 = await versionNow();
  for (const [value, box] of [['portrait', [595, 842]], ['landscape', [842, 595]]]) {
    await paper.selectOption(value);
    await until(async () => (await openLayout(page)).paper, (p) => p === value);
    const pdf = await exportPdf(page);
    eq(mediaBox(pdf), box, `用紙の向き（${value}）`);
    const [w, h, x, y] = placed(pdf);
    ok(x >= 0 && y >= 0 && x + w <= box[0] + 0.5 && y + h <= box[1] + 0.5, `図が、用紙からはみ出している（${value}: ${[w, h, x, y]}）`);
    const mx = Math.min(x, box[0] - x - w), my = Math.min(y, box[1] - y - h);
    ok(near(mx, 0, 40) || near(my, 0, 40), `図面が、用紙いっぱいに置かれていない（${value}: 余白 ${Math.round(mx)}・${Math.round(my)}pt）`);
    ok(near(w / h, b1[2] / b1[3], 0.02), `PDF の図の縦横比が、画面の図と違う（${value}: ${w / h} と ${b1[2] / b1[3]}）`);
  }
  eq(await versionNow(), v1, '用紙の向きだけを変えて出力しても、版数は上がらない');
  ok(v1 >= v0, `版数が、下がっている（${v0} → ${v1}）`);
  // 再読み込みしても、設定が残る
  await page.reload();
  await openProject(page);
  await sheet(page, 'レイアウト');
  eq(await tid(page, 'paper-select').inputValue(), 'landscape', '再読み込みしたあとの、用紙の向き');
  eq([await checked('finish-show-title'), await checked('finish-show-credit'), await checked('finish-legend')], [false, false, false], '再読み込みしたあとの、出す項目');
});

add('A1', '選んだ備品を、斜めに置ける: 下の帯の「45°」と、「選択中」の欄の「傾き」（数値）。位置・備品の数・収支は、変わらない。90° の回転・複製・「元に戻す」・再読み込みでも、傾きが保たれる', async ({ page }) => {
  await setup(page);
  const profit0 = await headProfit(page);
  await sheet(page, 'レイアウト');
  await showFigure(page);
  const d0 = await appData(page), l0 = await openLayout(page);
  const angled = async () => (await openLayout(page)).items.filter((i) => i.angle !== undefined).map((i) => [i.id, i.angle]);
  eq(await angled(), [], '前提: サンプルの図に、傾けたパーツは無い');
  const label = page.locator('svg.layout-svg tspan', { hasText: /^商談席1$/ });
  await tapOn(page, label);
  await bar(page).waitFor();
  // (1) 下の帯の「45°」: 枠の中心を軸に、45° 傾く。位置（左上の角）・向きは、そのまま
  await tapBar(page, 'bar-turn45');
  const a1 = await until(angled, (a) => a.length === 1);
  eq(a1.map((x) => x[1]), [45], '「45°」を 1 回押したあとの傾き');
  const id = a1[0][0], it0 = l0.items.find((i) => i.id === id), s0 = sizeOfItem(d0, it0);
  const cx = it0.x + s0.w / 2, cy = it0.y + s0.h / 2;
  const me = async () => (await openLayout(page)).items.find((i) => i.id === id);
  eq(await me(), { ...it0, angle: 45 }, '傾けても、位置（左上の角）・向きは、変わらない（傾きだけが増える）');
  // 図の上: 枠は、中心を軸に傾く。文字は、横書きのまま（Version 6.6: 文字の向きは、パーツの傾きとは別。枠の中で、逆向きに同じ角度だけ回して、打ち消す）
  const drawn = () => label.evaluate((el) => { const out = []; for (let g = el.closest('g[transform]'); g; g = g.parentElement?.closest('g[transform]') ?? null) out.push(g.getAttribute('transform')); return out; });
  eq(await drawn(), [`rotate(-45 ${cx} ${cy})`, `rotate(45 ${cx} ${cy})`], '図の上でも、枠の中心を軸に、傾く（文字は、横書きのまま）');
  ok((await selPanel(page).innerText()).includes('傾き 45°'), '「選択中」の欄に、傾きが出る');
  eq(await selNum(page, 'angle').inputValue(), '45', '「傾き」の欄の値');
  // (2) 45° を 4 回（180°）で、まっすぐに戻る。戻したパーツは、傾ける前と同じ（傾きの項目を、残さない）
  for (let k = 0; k < 3; k++) await tapBar(page, 'bar-turn45');
  eq(await until(angled, (a) => a.length === 0), [], '「45°」を 4 回押すと、まっすぐに戻る');
  eq((await openLayout(page)).items, l0.items, 'まっすぐに戻したパーツは、傾ける前と同じ');
  // (3) 数値で決める。180 以上は、同じ向きの 0〜179° に直る
  await typeNum(page, 'angle', '30');
  eq(await until(angled, (a) => a.length === 1 && a[0][1] === 30), [[id, 30]], '傾きを、数値（30）で決めたあと');
  await typeNum(page, 'angle', '200');
  eq(await until(angled, (a) => a.length === 1 && a[0][1] === 20), [[id, 20]], '180 以上の値は、同じ向きの 0〜179° に直る（200 → 20）');
  eq(await drawn(), [`rotate(-20 ${cx} ${cy})`, `rotate(20 ${cx} ${cy})`], '数値で決めた傾きが、図に出る（文字は、横書きのまま）');
  // (4) 1 回の変更は、「元に戻す」1 回で戻る
  await undoTap(page);
  eq(await until(angled, (a) => a.length === 1 && a[0][1] === 30), [[id, 30]], '「元に戻す」1 回で、1 つ前の傾き（30°）に戻る');
  // (5) 備品の数・収支は、変わらない
  eq(await countOf(page, it0.partTypeId), l0.items.filter((i) => i.partTypeId === it0.partTypeId).length, '傾けても、備品の数は変わらない');
  eq(await headProfit(page), profit0, '傾けても、収支は変わらない');
  // (6) これまでの 90° の回転も、そのまま使える（向きだけが変わり、傾きは残る。中心は、動かない）。「元に戻す」で、選択は外れているので、選び直す
  await showFigure(page);
  await sleep(250);
  await tapOn(page, label);
  await bar(page).waitFor();
  await tapBar(page, 'bar-rotate');
  const r = await until(me, (i) => i.rot !== it0.rot);
  eq([r.rot, r.angle], [it0.rot === 0 ? 90 : 0, 30], '90° 回しても、傾きは残る（向きだけが変わる）');
  ok(near(r.x + s0.h / 2, cx, 0.05) && near(r.y + s0.w / 2, cy, 0.05), `90° 回しても、中心は動かない（${[r.x, r.y]}）`);
  // (7) 複製したものも、同じ傾き
  await tapBar(page, 'bar-duplicate');
  const l2 = await until(() => openLayout(page), (l) => l.items.length === l0.items.length + 1);
  const copy = l2.items.find((i) => !l0.items.some((o) => o.id === i.id));
  eq([copy.partTypeId, copy.rot, copy.angle], [it0.partTypeId, r.rot, 30], '複製したものも、同じ傾き');
  // (8) 再読み込みしても、残る
  await sleep(1300);
  await page.reload();
  await openProject(page);
  await sheet(page, 'レイアウト');
  eq((await angled()).map((x) => x[1]), [30, 30], '再読み込みしたあとの傾き（元のものと、複製）');
  eq(await page.locator('svg.layout-svg g[transform^="rotate(30 "]').count(), 2, '再読み込みしたあとも、図の上で、傾いている');
}, phone);

add('A2', '周辺環境（店舗など）と、グループ（L 字）も、斜めに置ける。グループは、並びを保ったまま、まとめて傾く。傾きは、PNG・PDF の出力にも入る', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await showFigure(page);
  const d0 = await appData(page), l0 = await openLayout(page);
  // (1) 周辺環境: 枠の位置・大きさは、そのまま。枠の中心を軸に、傾く
  const shop = l0.env.find((e) => e.kind === 'shop' && e.label.includes('DECO'));
  ok(shop, '前提: サンプルの図に、周辺店舗（DECO HOME）がある');
  await tapCm(page, shop.x + shop.w / 2, shop.y + shop.h * 0.7);
  await selPanel(page).locator('[data-testid="env-size"]').waitFor();
  const envNow = async () => (await openLayout(page)).env.find((e) => e.id === shop.id);
  const turned = (a) => page.locator(`svg.layout-svg g[transform="rotate(${a} ${shop.x + shop.w / 2} ${shop.y + shop.h / 2})"]`).count();
  await tapBar(page, 'bar-turn45');
  eq(await until(envNow, (e) => e.angle === 45), { ...shop, angle: 45 }, '周辺環境を「45°」で傾けたあと（位置・大きさは、そのまま）');
  eq(await turned(45), 1, '図の上でも、枠の中心を軸に、傾く');
  ok((await selPanel(page).locator('[data-testid="env-size"]').innerText()).includes('傾き 45°'), '「選択中」の欄に、傾きが出る');
  await typeNum(page, 'angle', '100');
  eq((await until(envNow, (e) => e.angle === 100)).angle, 100, '周辺環境の傾きを、数値（100）で決めたあと');
  eq(await turned(-80), 1, '90° を超える傾きは、文字が逆さまにならない向きで描く（100° → −80°。枠の形は、同じ）');
  await typeNum(page, 'angle', '0');
  eq(await until(envNow, (e) => e.angle === undefined), shop, '0 に戻すと、傾ける前と同じ（傾きの項目を、残さない）');
  const lEnv = await openLayout(page);
  // (2) グループ（L 字）: 並びを保ったまま、まとめて傾く（1 台ずつ、その場で傾くのではない）
  await showFigure(page);
  await sleep(250);
  await tapOn(page, page.locator('svg.layout-svg tspan', { hasText: /^①-1$/ }));
  await bar(page).locator('[data-testid="selbar-name"]', { hasText: 'グループ' }).waitFor();
  const centers = (items) => items.map((i) => { const s = sizeOfItem(d0, i); return [i.x + s.w / 2, i.y + s.h / 2]; });
  const mean = (c) => [c.reduce((n, p) => n + p[0], 0) / c.length, c.reduce((n, p) => n + p[1], 0) / c.length];
  const gaps = (c) => c.flatMap((p, i) => c.slice(i + 1).map((q) => Math.hypot(p[0] - q[0], p[1] - q[1])));
  await tapBar(page, 'bar-turn45');
  const l1 = await until(() => openLayout(page), (l) => l.items.some((i) => i.angle === 45));
  const g1 = l1.items.filter((i) => i.angle === 45);
  eq([g1.length, new Set(g1.map((i) => i.groupId)).size, !!g1[0]?.groupId], [3, 1, true], 'グループの 3 台が、そろって 45° 傾く');
  const g0 = l0.items.filter((i) => g1.some((t) => t.id === i.id));
  const c0 = centers(g0), c1 = centers(g1), m0 = mean(c0), m1 = mean(c1);
  ok(near(m0[0], m1[0], 0.2) && near(m0[1], m1[1], 0.2), `グループを傾けても、全体の中心は動かない（${m0} → ${m1}）`);
  ok(gaps(c0).every((d, k) => near(d, gaps(c1)[k], 0.3)), `グループを傾けても、並び（台どうしの間隔）は変わらない（${gaps(c0).map(Math.round)} → ${gaps(c1).map(Math.round)}）`);
  ok(c0.some((p, k) => !near(p[0], c1[k][0], 1) || !near(p[1], c1[k][1], 1)), '並びごと回る（1 台ずつ、その場で傾くのではない）');
  eq(l1.items.length, l0.items.length, 'グループを傾けても、パーツの数は変わらない');
  await undoTap(page);
  eq((await until(() => openLayout(page), (l) => !l.items.some((i) => i.angle !== undefined))).items, lEnv.items, '「元に戻す」1 回で、グループが、傾ける前の配置に戻る');
  // (3) 出力: 白紙のレイアウトに、テーブル 1 台だけを置いて、傾ける前とあとの画像の色で確かめる
  //     テーブル（150×60）の中心から、右へ 65cm の点 A は、まっすぐなら中・45° なら外。右へ 24.75・下へ 53.03cm の点 B は、まっすぐなら外・45° なら中
  await back(page);
  await tid(page, 'new-layout').click();
  await tid(page, 'new-layout-blank').click();
  await page.waitForSelector('.pv svg.layout-svg');
  const blank = async () => { const d = await appData(page); return d.projects.find((p) => !d0.projects.some((o) => o.id === p.id)).layout; };
  await tapOn(page, tid(page, 'quick-part-pt-table'));
  await selPanel(page).locator('[data-testid="nudge"]').waitFor();
  await typeNum(page, 'x', '600');
  await typeNum(page, 'y', '500');
  const t0 = (await until(blank, (l) => l.items[0]?.x === 600 && l.items[0]?.y === 500)).items[0];
  eq([t0.x, t0.y, t0.rot, t0.angle ?? 0], [600, 500, 0, 0], '前提: 白紙の図に、まっすぐなテーブルを 1 台置いた');
  const C = [600 + 75, 500 + 30], A = [C[0] + 65, C[1]], B = [C[0] + 24.75, C[1] + 53.03];
  const onPaper = async (buf, type, pad) => {
    const at = toImage(await fullBox(page), (await pixelsOf(page, buf, type, [])).w, pad);
    return (await pixelsOf(page, buf, type, [at(...A), at(...B)])).px.map((p) => colorGap(p, MAP.paper) <= 12);
  };
  eq([await onPaper(await exportPng(page), 'image/png', 0.02), await onPaper(jpegOfPdf(await exportPdf(page)), 'image/jpeg', 0)], [[false, true], [false, true]],
    '前提: まっすぐなテーブルの出力（点 A は、テーブルの中・点 B は、外。PNG・PDF の順）');
  // 出力すると、選択は外れる（これまでどおり）。テーブルを選び直してから、傾ける
  await showFigure(page);
  await sleep(250);
  await tapCm(page, C[0] + 40, C[1]);
  await bar(page).waitFor();
  await tapBar(page, 'bar-turn45');
  eq((await until(blank, (l) => l.items[0]?.angle === 45)).items[0].angle, 45, '白紙の図のテーブルを、45° 傾けた');
  eq([await onPaper(await exportPng(page), 'image/png', 0.02), await onPaper(jpegOfPdf(await exportPdf(page)), 'image/jpeg', 0)], [[true, false], [true, false]],
    '45° 傾けたテーブルの出力（点 A は、外・点 B は、中）: PNG・PDF とも、傾きが入る');
}, phone);

add('A3', '90° を超えて傾けた区画（図には、180° 引いた向きで描く）でも、● を指でなぞると、なぞった向きに大きさが変わり、● が指に付いてくる（図の上での左上の角は、動かない）', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const t = await touches(page);
  await tapOn(page, page.locator('[data-testid="quick-env-zone"]'));
  await selPanel(page).locator('[data-testid="env-size"]').waitFor();
  await typeNum(page, 'x', '300');
  await typeNum(page, 'y', '300');
  await typeNum(page, 'angle', '135');
  const zone = async () => (await openLayout(page)).env.filter((e) => e.kind === 'zone').slice(-1)[0];
  const z0 = await until(zone, (e) => e?.angle === 135 && e.x === 300 && e.y === 300);
  eq([z0.w, z0.h], [360, 300], '前提: 足した区画（360×300）を、135° 傾けた（図には、−45° で描く）');
  await showFigure(page);
  await sleep(250);
  /** ● の中心（画面上の位置） */
  const handleAt = async () => { const b = await page.locator('[data-testid="resize-handle"] circle').last().boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  /** 図の上での、左上の角（−45° で描いた枠の、左上）。大きさを変えても、ここは動かない */
  const corner = (z) => { const c = Math.SQRT1_2, s = -Math.SQRT1_2; return [z.x + z.w / 2 - (z.w / 2) * c + (z.h / 2) * s, z.y + z.h / 2 - (z.w / 2) * s - (z.h / 2) * c]; };
  const h0 = await handleAt();
  ok(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('[data-testid="resize-handle"]'), [h0.x, h0.y]), '前提: ● が、ほかのものに隠れていない');
  const k = (await vbOf(page))[2] / (await figure(page).boundingBox()).width;
  // 幅の向き（図の上では、右上）へ、28px ずつなぞる: 幅が伸びる。奥行は、そのまま
  await t.drag(h0, 28, -28);
  const z1 = await until(zone, (e) => e.w !== z0.w || e.h !== z0.h);
  ok(near(z1.w - z0.w, 28 * Math.SQRT2 * k, 8) && z1.h === z0.h, `右上へなぞったときの大きさが、指の動きと合わない（${z0.w}×${z0.h} → ${z1.w}×${z1.h} ／ 期待 幅 +${Math.round(28 * Math.SQRT2 * k)}）`);
  ok(near(corner(z1)[0], corner(z0)[0], 0.2) && near(corner(z1)[1], corner(z0)[1], 0.2), `図の上での左上の角が、動いた（${corner(z0).map(Math.round)} → ${corner(z1).map(Math.round)}）`);
  const h1 = await handleAt();
  ok(near(h1.x - h0.x, 28, 4) && near(h1.y - h0.y, -28, 4), `● が、指に付いてこない（${Math.round(h1.x - h0.x)}・${Math.round(h1.y - h0.y)}px ／ 期待 28・−28）`);
  // 逆（左下）へなぞると、縮む
  await t.drag(h1, -20, 20);
  const z2 = await until(zone, (e) => e.w !== z1.w || e.h !== z1.h);
  ok(z2.w < z1.w && near(z1.w - z2.w, 20 * Math.SQRT2 * k, 8) && z2.h === z1.h, `左下へなぞったときの大きさが、指の動きと合わない（${z1.w}×${z1.h} → ${z2.w}×${z2.h}）`);
  await undoTap(page);
  eq(await until(zone, (e) => e.w === z1.w), z1, '1 回のなぞりは、「元に戻す」1 回で戻る');
}, phone);

add('B1', '会場図（画像）を取り込んで、図の下に敷ける。取り込んだ直後は、位置合わせ（指で動かす・縮小・拡大・90°）で、その間、備品は動かない。「固定する」と、図をなぞっても、会場図は動かず、備品は、これまでどおり選べる。PDF は、取り込まずに、画像にする方法を案内する', async ({ page, dialogs }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await showFigure(page);
  const l0 = await openLayout(page);
  const topOf = (sel) => page.evaluate((s) => { const el = document.querySelector(s); return el ? el.getBoundingClientRect().top + window.scrollY : null; }, sel);
  const venue = async () => (await appData(page)).venues[0];
  // (0) 取り込む前: 図のそばの「追加」の欄に「会場図を取り込む」。「会場図」の欄は、パーツの表より下（会場図を使わない図では、これまでの並びを変えない）
  eq([await tid(page, 'quick-map').innerText(), await tid(page, 'map-status').innerText(), await tid(page, 'figure-bg').count()], ['会場図を取り込む', '未設定', 0], '取り込む前の、「追加」の欄のボタン・「会場図」の欄の状態・図の上の会場図');
  ok((await topOf('[data-testid="map-panel"]')) > (await topOf('.editor__side table')), '会場図を敷いていない図では、「会場図」の欄は、パーツの表より下（これまでの並びを、変えない）');
  // (1) PDF を選んだ: 取り込まずに、画像にする方法を案内する（何も変わらない）
  let n = dialogs.log.length;
  await tid(page, 'map-input').setInputFiles({ name: 'floor.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') });
  const said = await until(() => dialogs.log[n], (d) => !!d);
  ok(said?.type === 'alert' && said.message.includes('PDF は、そのままでは取り込めません') && said.message.includes('スクリーンショット'), `PDF を選んだときの案内: ${said?.message}`);
  eq([(await openLayout(page)).bg ?? null, (await venue()).map ?? null], [null, null], 'PDF を選んでも、何も変わらない');
  // (2) 画像を選ぶ: 図面の中に、縦横比を保って、いっぱいに敷かれる（少し薄く）。画像は、会場に入る。そのまま、位置合わせになる
  n = dialogs.log.length;
  const bg1 = await importMap(page);
  eq(bg1, { x: 0, y: (l0.height - 960) / 2, w: 1440, h: 960, opacity: 0.6 }, '取り込んだ直後の置き方（図面の中に、縦横比を保って、いっぱいに。濃さ 60%）');
  const map = (await venue()).map;
  ok(/^data:image\/jpeg;base64,/.test(map.src) && map.src.length <= 300000 && map.w === MAP.w && map.h === MAP.h, `会場に入る画像（JPEG・30 万字以内・元の大きさ）: ${map.w}×${map.h}・${map.src.length} 字`);
  eq(dialogs.log.length, n, '初めて取り込むときは、確認を出さない');
  await tid(page, 'bgbar').waitFor();
  eq([await tid(page, 'quick-map').innerText(), await tid(page, 'map-status').innerText(), await selPanel(page).locator('.panel__title').innerText()], ['会場図を固定', '位置合わせ中', '会場図の位置合わせ'], '取り込んだ直後は、位置合わせ');
  eq(await tid(page, 'figure-bg').evaluate((el) => [el.getAttribute('opacity'), el.style.cursor]), ['0.6', 'move'], '位置合わせの間の、図の上の会場図（薄く・動かせる）');
  const order = [await topOf('.panel--sel'), await topOf('[data-testid="map-panel"]'), await topOf('.editor__side table')];
  ok(order[0] < order[1] && order[1] < order[2], `会場図を敷いた図では、「会場図」の欄は、「選択中」の欄と、パーツの表の間（${order.map(Math.round)}）`);
  eq(await overflowX(page), 0, '位置合わせの間も、ページは横にはみ出さない');
  await showFigure(page);
  await sleep(300);
  const bb = await tid(page, 'bgbar').boundingBox(), tabs = await page.locator('.sheettabs').boundingBox(), lock = await tid(page, 'bar-bg-lock').boundingBox();
  ok(near(bb.y + bb.height, tabs.y, 1.5) && lock.height >= 44 && lock.x >= 0 && lock.x + lock.width <= page.viewportSize().width, '位置合わせの帯は、下のタブのすぐ上にあり、「固定する」は、横に送らなくても、指で押せる');
  // (3) 指でなぞると、会場図が動く（ページは、送られない）。備品・周辺環境は、動かない
  const t = await touches(page);
  const k = (await vbOf(page))[2] / (await figure(page).boundingBox()).width;
  const y0 = await scrollYOf(page);
  await t.drag(await screenOf(page, l0.width / 2, l0.height / 2), 30, 20);
  const bg2 = await until(() => bgNow(page), (b) => b.x !== bg1.x);
  ok(near(bg2.x - bg1.x, 30 * k, 8) && near(bg2.y - bg1.y, 20 * k, 8) && bg2.w === bg1.w && bg2.h === bg1.h, `指でなぞった分だけ、会場図が動く（${JSON.stringify(bg1)} → ${JSON.stringify(bg2)} ／ 期待 +${Math.round(30 * k)}・+${Math.round(20 * k)}）`);
  eq(await scrollYOf(page), y0, '会場図を動かしている間、ページは送られない');
  const l2 = await openLayout(page);
  eq([l2.items, l2.env], [l0.items, l0.env], '位置合わせの間は、備品・周辺環境は、動かない');
  // (4) 帯の「縮小」「拡大」「⟳ 90°」（中心を保つ・縦横比は、そのまま）
  await tapBgBar(page, 'bar-bg-smaller');
  const bg3 = await until(() => bgNow(page), (b) => b.w !== bg2.w);
  ok(near(bg3.w, bg2.w / 1.1, 0.11) && near(bg3.w / bg3.h, 1.5, 0.002) && near(bg3.x + bg3.w / 2, bg2.x + bg2.w / 2, 0.11) && near(bg3.y + bg3.h / 2, bg2.y + bg2.h / 2, 0.11), `「縮小」: 中心を保って、1.1 分の 1 に（${JSON.stringify(bg3)}）`);
  await tapBgBar(page, 'bar-bg-larger');
  ok(near((await until(() => bgNow(page), (b) => b.w !== bg3.w)).w, bg2.w, 0.2), '「拡大」で、元の大きさに戻る');
  await tapBgBar(page, 'bar-bg-turn');
  const bg4 = await until(() => bgNow(page), (b) => b.angle === 90);
  eq(await tid(page, 'figure-bg').getAttribute('transform'), `rotate(90 ${bg4.x + bg4.w / 2} ${bg4.y + bg4.h / 2})`, '「⟳ 90°」: 中心を軸に、回る');
  // (5) 「元に戻す」は、置き方だけを戻す（位置合わせは、続く）
  await undoTap(page);
  eq((await until(() => bgNow(page), (b) => b.angle === undefined)).angle ?? 0, 0, '「元に戻す」で、回す前に戻る');
  eq(await tid(page, 'bgbar').count(), 1, '「元に戻す」のあとも、位置合わせのまま');
  // (6) 「固定する」: 位置合わせを終える。置き方を、会場の雛形にも保存するかを聞く（OK ＝次にこの会場で作る図にも、同じ置き方で敷く）
  n = dialogs.log.length;
  await lockMap(page);
  ok(dialogs.log[n]?.type === 'confirm' && dialogs.log[n].message.includes('雛形にも保存しますか'), `固定したときの確認: ${dialogs.log[n]?.message}`);
  const fixed = await bgNow(page);
  eq((await venue()).template.bg, fixed, '「OK」で、会場の雛形にも、同じ置き方が入る');
  eq([await tid(page, 'quick-map').innerText(), await tid(page, 'map-status').innerText(), await tid(page, 'figure-bg').evaluate((el) => el.style.pointerEvents)], ['会場図を直す', '固定中', 'none'], '固定したあと（図の上の会場図には、指が当たらない）');
  // (7) 固定中: 会場図の上をなぞっても、動かない（ページが送られる）。備品は、これまでどおり選べて、動かせる
  await showFigure(page);
  await sleep(250);
  const free = await bgPoint(page);
  ok(free, '前提: 図の中に、何も置いていない所がある（固定した会場図は、何もない所と同じに当たる）');
  const y1 = await scrollYOf(page);
  await t.drag(free, 0, -70);
  ok((await scrollYOf(page)) > y1 + 30, `固定中は、会場図の上をなぞると、ページが送られる（${y1} → ${await scrollYOf(page)}）`);
  eq(await bgNow(page), fixed, '固定中は、なぞっても、会場図は動かない');
  await tapOn(page, page.locator('svg.layout-svg tspan', { hasText: /^商談席1$/ }));
  await bar(page).waitFor();
  const p0 = await posOf(page);
  await tapBar(page, 'bar-right');
  eq((await until(() => posOf(page), (p) => p && p[0] !== p0[0]))[0], p0[0] + 5, '会場図を敷いていても、備品は、これまでどおり選べて、動かせる');
  eq(await bgNow(page), fixed, '備品を動かしても、会場図は動かない');
  // (8) 再読み込みしても、会場図は、敷かれたまま（固定中。「会場図」の欄は、閉じている）
  await sleep(1300);
  await page.reload();
  await openProject(page);
  await sheet(page, 'レイアウト');
  eq([await bgNow(page), await tid(page, 'figure-bg').count(), await tid(page, 'map-status').innerText(), await tid(page, 'quick-map').innerText(), await tid(page, 'map-panel').evaluate((el) => el.open)],
    [fixed, 1, '固定中', '会場図を直す', false], '再読み込みしたあと');
}, phone);

add('B2', '会場図の濃さ・表示／非表示・出力に入れるかを、選べる。縮尺を合わせていない会場図を出力に入れると、図に「参考」と入る。実際の長さが分かる 2 点を指すと、縮尺が合う。画面にだけ出す会場図を変えても、出力済みの版は、進まない', async ({ page, dialogs }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const venue = async () => (await appData(page)).venues[0];
  // 固定するときに「キャンセル」: この図だけに使う（会場の雛形には、入れない）。あとから、「会場図」の欄で、雛形にも保存できる
  dialogs.confirm = false;
  const bg1 = await importMap(page);
  await lockMap(page);
  eq((await venue()).template.bg ?? null, null, '固定するときに「キャンセル」なら、会場の雛形には、保存しない');
  dialogs.confirm = true;
  ok(await tid(page, 'map-panel').evaluate((el) => el.open), '取り込んだあと、「会場図」の欄は、開いている');
  await tapOn(page, tid(page, 'map-save-template'));
  eq(await until(async () => (await venue()).template.bg ?? null, (b) => !!b), bg1, '「この置き方を、会場の雛形にも保存」で、雛形に入る');
  await tid(page, 'map-template-hint').waitFor();
  // (1) 縮尺を合わせていない会場図を、出力に入れる: 図に「参考（縮尺は未確認）」と入る
  eq((await tid(page, 'figure-bg-note').textContent()).trim(), '背景の会場図は参考です（縮尺は未確認）', '縮尺を合わせていない会場図の、図の上の注記');
  await exportPng(page);
  eq(await versionStatus(page), 'issued', '出力したあとの版の状態');
  // (2) 濃さ: 出力に入れる会場図を変えると、図が変わるので、次の版（未出力）になる
  const fade = async (name, want) => { await tapOn(page, page.getByRole('button', { name })); return until(() => bgNow(page), (b) => b.opacity === want); };
  await fade('会場図を薄くする', 0.5);
  await fade('会場図を薄くする', 0.4);
  eq([(await bgNow(page)).opacity, await tid(page, 'map-opacity').innerText(), await tid(page, 'figure-bg').getAttribute('opacity')], [0.4, '40%', '0.4'], '「薄く」を 2 回押したあとの濃さ');
  eq(await versionStatus(page), 'draft', '出力に入れる会場図の濃さを変えると、図が変わるので、次の版（未出力）になる');
  // (3) 出力に入れない: 編集用の表示になる（出力のときに、取り除く）。「参考」の注記も、出さない
  await tapOn(page, tid(page, 'map-print'));
  await until(() => bgNow(page), (b) => b.noPrint === true);
  eq([await tid(page, 'figure-bg').count(), await tid(page, 'figure-bg-note').count(), await tid(page, 'figure-bg').getAttribute('data-bg'), await tid(page, 'figure-bg').evaluate((el) => !!el.closest('[data-noexport]'))], [1, 0, null, true],
    '出力に入れない会場図（画面には出る・注記なし・出力の対象外）');
  await exportPng(page);
  eq(await versionStatus(page), 'issued', '出力に入れない状態で、出力したあと');
  // (4) 画面にだけ出す会場図は、濃さ・表示を変えても、版が進まない（出力する図は、同じなので）
  await fade('会場図を濃くする', 0.5);
  await tapOn(page, tid(page, 'map-show'));
  await until(() => bgNow(page), (b) => b.hidden === true);
  eq([await tid(page, 'figure-bg').count(), await tid(page, 'map-status').innerText(), (await bgNow(page)).w], [0, '非表示', bg1.w], '「図に表示する」を外すと、図から消える（置き方は、残る）');
  await tapOn(page, tid(page, 'map-show'));
  await until(() => bgNow(page), (b) => !b.hidden);
  eq([await tid(page, 'figure-bg').count(), await versionStatus(page)], [1, 'issued'], '画面にだけ出す会場図の濃さ・表示を変えても、出力済みのまま');
  await tapOn(page, tid(page, 'map-print'));
  await until(() => bgNow(page), (b) => !b.noPrint);
  eq([await tid(page, 'figure-bg-note').count(), await versionStatus(page)], [1, 'draft'], '出力に入れるように戻すと、注記が出て、次の版（未出力）になる');
  // (5) 縮尺合わせ: 図の上で、実際の長さが分かる 2 点を押して、その長さ（cm）を入れる。1 点目の下の絵は、動かない。合わせると、「参考」の注記が消える
  dialogs.prompt = '1000';
  await tapOn(page, tid(page, 'map-adjust'));
  await tid(page, 'bgbar').waitFor();
  await tapOn(page, tid(page, 'bg-calibrate'));
  await tid(page, 'calib-hint').waitFor();
  eq(await tid(page, 'bgbar-name').innerText(), '縮尺合わせ: 1 点目を押す', '縮尺合わせを始めたときの、下の帯');
  await showFigure(page);
  await sleep(300);
  const before = await bgNow(page);
  await tapCm(page, 300, 400);
  eq(await until(() => tid(page, 'bgbar-name').innerText(), (s) => s.includes('2 点目')), '縮尺合わせ: 2 点目を押す', '1 点目を押したあとの、下の帯');
  eq([await tid(page, 'bg-marks').count(), await bgNow(page)], [1, before], '1 点目に印が出る（まだ、何も変わらない）');
  const n = dialogs.log.length;
  await tapCm(page, 800, 400);
  const after = await until(() => bgNow(page), (b) => !!b.scaled);
  const asked = dialogs.log[n], shown = Number(/いまの図では、(\d+)cm/.exec(asked?.message ?? '')?.[1]);
  ok(asked?.type === 'prompt' && asked.message.includes('実際の長さ') && near(shown, 500, 4), `2 点目を押すと、長さを聞く（いまの図での長さも出す）: ${asked?.message}`);
  ok(near(after.w / before.w, 1000 / shown, 0.01) && near(after.w / after.h, 1.5, 0.002), `入れた長さ（1000cm）に合わせて、会場図が拡大される（${before.w} → ${after.w} ／ 指した長さ ${shown}cm）`);
  eq(after.scaled, (await venue()).map.id, '縮尺を合わせた印には、合わせた画像の要約値が入る（画像を置き換えたら、印が、無いものとして扱われるように）');
  ok(near((300 - before.x) / before.w, (300 - after.x) / after.w, 0.006) && near((400 - before.y) / before.h, (400 - after.y) / after.h, 0.006), '1 点目の下の絵は、動かない');
  eq([await tid(page, 'figure-bg-note').count(), await tid(page, 'calib-hint').count(), await tid(page, 'bgbar-name').innerText()], [0, 0, '会場図'], '縮尺を合わせた会場図には、「参考」の注記を出さない（位置合わせは、続く）');
  // (6) 大きさを変えると、縮尺を合わせた印は外れ、「参考」の注記が戻る（正確な寸法と、受け取られないように）
  await tapBgBar(page, 'bar-bg-smaller');
  eq((await until(() => bgNow(page), (b) => b.w !== after.w)).scaled ?? false, false, '大きさを変えると、縮尺を合わせた印は外れる');
  eq(await tid(page, 'figure-bg-note').count(), 1, '縮尺を合わせた印が外れると、「参考」の注記が戻る');
}, phone);

add('B3', 'PNG・PDF の出力に、会場図が、決めた位置・大きさ・傾き・濃さで入る。「出力に入れる」を外すと、出力は、会場図を敷く前と同じ', async ({ page, dialogs }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  dialogs.confirm = false;                        // 固定するとき、会場の雛形には、保存しない
  const l0 = await openLayout(page), size = { w: l0.width, h: l0.height };
  const png0 = await exportPng(page), jpg0 = jpegOfPdf(await exportPdf(page));
  // (1) 取り込んだままの置き方（図面いっぱい・濃さ 60%）
  const bg1 = await importMap(page);
  await lockMap(page);
  const r1 = await bgInImage(page, await exportPng(page), png0, 'image/png', bg1, size, 0.02, 14);
  ok(r1.free >= 5 && r1.bad.length === 0, `PNG に、会場図が、決めた位置・濃さで入っていない（${showBad(r1)}）`);
  const r2 = await bgInImage(page, jpegOfPdf(await exportPdf(page)), jpg0, 'image/jpeg', bg1, size, 0, 24);
  ok(r2.free >= 5 && r2.bad.length === 0, `PDF に、会場図が、決めた位置・濃さで入っていない（${showBad(r2)}）`);
  // (2) 回して・小さくして・薄くした置き方
  await tapOn(page, tid(page, 'map-adjust'));
  await tid(page, 'bgbar').waitFor();
  await tapBgBar(page, 'bar-bg-turn');
  await until(() => bgNow(page), (b) => b.angle === 90);
  await tapBgBar(page, 'bar-bg-smaller');
  await until(() => bgNow(page), (b) => b.w !== bg1.w);
  await lockMap(page);
  await tapOn(page, page.getByRole('button', { name: '会場図を薄くする' }));
  const bg2 = await until(() => bgNow(page), (b) => b.opacity === 0.5);
  eq([bg2.angle, bg2.opacity, near(bg2.w, bg1.w / 1.1, 0.11)], [90, 0.5, true], '前提: 90° 回して、小さくして、薄くした');
  const r3 = await bgInImage(page, await exportPng(page), png0, 'image/png', bg2, size, 0.02, 14);
  ok(r3.free >= 5 && r3.bad.length === 0, `PNG に、会場図が、決めた傾き・大きさ・濃さで入っていない（${showBad(r3)}）`);
  const r4 = await bgInImage(page, jpegOfPdf(await exportPdf(page)), jpg0, 'image/jpeg', bg2, size, 0, 24);
  ok(r4.free >= 5 && r4.bad.length === 0, `PDF に、会場図が、決めた傾き・大きさ・濃さで入っていない（${showBad(r4)}）`);
  // (3) 「PDF・画像の出力に入れる」を外す: 出力は、会場図を敷く前と同じ（画面には、出たまま）
  await tapOn(page, tid(page, 'map-print'));
  await until(() => bgNow(page), (b) => b.noPrint === true);
  eq(await tid(page, 'figure-bg').count(), 1, '出力に入れなくても、画面には、会場図が出ている');
  const r5 = await bgInImage(page, await exportPng(page), png0, 'image/png', bg2, size, 0.02, 2, true);
  ok(r5.free >= 5 && r5.bad.length === 0, `「出力に入れる」を外したのに、PNG に、会場図が入っている（${showBad(r5)}）`);
  const r6 = await bgInImage(page, jpegOfPdf(await exportPdf(page)), jpg0, 'image/jpeg', bg2, size, 0, 6, true);
  ok(r6.free >= 5 && r6.bad.length === 0, `「出力に入れる」を外したのに、PDF に、会場図が入っている（${showBad(r6)}）`);
}, phone);

add('B4', '会場図は、会場に保存されて、くり返し使える: 同じ会場の新しいレイアウトには、雛形の置き方で敷かれる。レイアウトのファイル・JSON バックアップにも、画像が入り、読み込むと戻る', async ({ page, dialogs }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const bg1 = await importMap(page);
  await tapBgBar(page, 'bar-bg-smaller');
  const placed = await until(() => bgNow(page), (b) => b.w !== bg1.w);
  await lockMap(page);                             // 「OK」: 会場の雛形にも、保存する
  const d1 = await appData(page), map = d1.venues[0].map;
  eq(d1.venues[0].template.bg, placed, '前提: 固定したときに、置き方を、会場の雛形にも保存した');
  // (1) レイアウトのファイル（JSON）に、画像と置き方が入る（会場図を使う図は、新しい形式の 2）
  const [dl] = await Promise.all([page.waitForEvent('download'), tid(page, 'file-export').click()]);
  const file = JSON.parse((await saved(dl)).toString('utf8'));
  eq([file.version, file.map?.src === map.src, file.layout.bg], [2, true, placed], 'レイアウトのファイルの、形式の番号・画像・置き方');
  // (2) 同じ会場の、新しいレイアウト: 雛形の置き方で、会場図が敷かれている（固定中）
  await back(page);
  await tid(page, 'new-layout').click();
  await tid(page, 'new-layout-venue').first().click();
  await tid(page, 'new-layout-from-template').click();   // 何から作るか（Version 7.3）: 会場の周辺環境だけ＝雛形から
  await page.waitForSelector('.pv svg.layout-svg');
  const d2 = await appData(page);
  const made = d2.projects.find((p) => !d1.projects.some((o) => o.id === p.id));
  eq([made.venueId, made.layout.bg], [d1.venues[0].id, placed], '同じ会場の新しいレイアウトには、雛形の置き方で、会場図が敷かれる');
  eq([await tid(page, 'figure-bg').count(), await tid(page, 'map-status').innerText(), await tid(page, 'quick-map').innerText(), await tid(page, 'bgbar').count()], [1, '固定中', '会場図を直す', 0], '新しいレイアウトを開いたとき（会場図は、固定中）');
  // (3) 別の会場（架空）のレイアウトに、ファイルを読み込む: 画像は、その会場に入り、同じ置き方で敷かれる
  await back(page);
  await tab(page, '会場');
  await tid(page, 'venue-add').click();
  const card = tid(page, 'venue-card').last();
  await card.locator('.vcard__name').fill('架空モール');
  await card.locator('[data-testid="venue-new-layout"]').click();
  await page.waitForSelector('.pv svg.layout-svg');
  const d3 = await appData(page);
  const other = d3.projects.find((p) => !d2.projects.some((o) => o.id === p.id));
  const venue2 = () => appData(page).then((d) => d.venues.find((v) => v.id === other.venueId));
  eq([(await venue2()).name, (await venue2()).map ?? null, other.layout.bg ?? null], ['架空モール', null, null], '前提: 足した会場には、会場図が無い');
  const n = dialogs.log.length;
  await tid(page, 'file-input').setInputFiles({ name: 'layout.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  const v4 = await until(venue2, (v) => !!v.map);
  ok(dialogs.log.slice(n).some((d) => d.type === 'confirm' && d.message.includes('会場「架空モール」の会場図として保存します')), `読み込む前の確認に、会場図の保存先が出る: ${dialogs.log.slice(n).map((d) => d.message).join(' ／ ')}`);
  eq([v4.map?.src === map.src, (await appData(page)).projects.find((p) => p.id === other.id).layout.bg, await tid(page, 'figure-bg').count()], [true, placed, 1], 'ファイルを読み込んだあと（画像は、その案件の会場に入り、同じ置き方で敷かれる）');
  // (4) JSON バックアップに、画像が入る。サンプルで上書きしてから復元すると、画像も、置き方も、戻る
  await back(page);
  await tab(page, 'データ');
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'バックアップを保存（JSON）' }).click()]);
  const backup = await saved(dl2), json = JSON.parse(backup.toString('utf8'));
  eq([json.venues.filter((v) => v.map?.src === map.src).length, json.projects.filter((p) => p.layout.bg).length], [2, 3], 'JSON バックアップの中の、会場図のある会場・会場図を敷いた図の数');
  await page.getByRole('button', { name: 'サンプルデータを読み込む' }).click();
  await page.waitForSelector('text=案件一覧');
  eq((await appData(page)).venues.filter((v) => v.map).length, 0, '前提: サンプルで上書きすると、会場図は無くなる');
  await tab(page, 'データ');
  await page.locator('input[type=file]').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: backup });
  await page.waitForSelector('text=案件一覧');
  const d5 = await until(() => appData(page), (d) => d.venues.filter((v) => v.map).length === 2);
  eq([d5.venues.filter((v) => v.map?.src === map.src).length, d5.projects.filter((p) => p.layout.bg).length], [2, 3], 'バックアップを復元したあとの、会場図のある会場・会場図を敷いた図の数');
  await page.locator('[data-testid="recent-layout"]').filter({ has: page.locator('.lcard__name', { hasText: /^ikyu$/ }) }).first().click();
  await page.waitForSelector('.pv svg.layout-svg');
  eq([await tid(page, 'figure-bg').count(), await bgNow(page)], [1, placed], '復元した案件の図に、会場図が出る');
}, phone);

add('B5', 'PC（マウス）でも、会場図を、ドラッグで動かせ、右下の ● で大きさを変えられる（縦横比は、そのまま）。数値でも決められる。固定すると、ドラッグしても動かず、備品は、これまでどおり選べる。備品の「45°」も、「選択中」の欄から使える', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const l0 = await openLayout(page);
  const bg1 = await importMap(page);
  await selPanel(page).locator('[data-testid="bg-lock"]').waitFor();
  eq([await tid(page, 'bgbar').count(), await selPanel(page).locator('.panel__title').innerText()], [0, '会場図の位置合わせ'], 'PC では、下の帯は出さず、「選択中」の欄で、位置合わせをする');
  await showFigure(page);
  await sleep(250);
  const k = (await vbOf(page))[2] / (await figure(page).boundingBox()).width;
  const dragBy = async (from, dx, dy) => { await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 }); await page.mouse.up(); await sleep(150); };
  // (1) 会場図を、ドラッグで動かす
  await dragBy(await screenOf(page, l0.width / 2, l0.height / 2), -40, -20);
  const bg2 = await until(() => bgNow(page), (b) => b.x !== bg1.x);
  ok(near(bg2.x - bg1.x, -40 * k, 6) && near(bg2.y - bg1.y, -20 * k, 6) && bg2.w === bg1.w, `ドラッグした分だけ、会場図が動く（${JSON.stringify(bg1)} → ${JSON.stringify(bg2)}）`);
  eq([(await openLayout(page)).items, (await openLayout(page)).env], [l0.items, l0.env], '位置合わせの間は、備品・周辺環境は、動かない');
  // (2) 右下の ● で、大きさを変える（縦横比は、そのまま。左上の角は、動かない）
  const hb = await page.locator('[data-testid="resize-handle"] circle').last().boundingBox();
  const h = { x: hb.x + hb.width / 2, y: hb.y + hb.height / 2 };
  ok(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('[data-testid="resize-handle"]'), [h.x, h.y]), '前提: ● が、ほかのものに隠れていない');
  await dragBy(h, -60, -40);
  const bg3 = await until(() => bgNow(page), (b) => b.w !== bg2.w);
  ok(bg3.w < bg2.w - 20 && near(bg3.w / bg3.h, 1.5, 0.002) && near(bg3.x, bg2.x, 0.11) && near(bg3.y, bg2.y, 0.11), `● を内側へドラッグすると、縦横比を保って、小さくなる（${JSON.stringify(bg2)} → ${JSON.stringify(bg3)}）`);
  // (3) 数値で決める（幅は、縦横比を保つ。左上の角は、動かない）
  const typeBg = async (id, text) => { await tid(page, id).fill(text); await tid(page, id).press('Enter'); };
  await typeBg('bg-w', '1000');
  const bg4 = await until(() => bgNow(page), (b) => b.w === 1000);
  ok(near(bg4.h, 1000 / 1.5, 0.11) && near(bg4.x, bg3.x, 0.11) && near(bg4.y, bg3.y, 0.11), `幅を数値で決めると、縦横比を保って変わる（${JSON.stringify(bg4)}）`);
  await typeBg('bg-x', '100');
  await typeBg('bg-angle', '15');
  const bg5 = await until(() => bgNow(page), (b) => b.angle === 15);
  eq([bg5.x, bg5.w, bg5.angle], [100, 1000, 15], '位置 X・傾きを、数値で決めたあと');
  // (4) 固定する: ドラッグしても、動かない。備品は、これまでどおり選べる
  await selPanel(page).locator('[data-testid="bg-lock"]').click();
  eq(await until(() => tid(page, 'map-status').innerText(), (s) => s === '固定中'), '固定中', '「固定する」を押したあと');
  eq(await tid(page, 'figure-bg').evaluate((el) => el.style.pointerEvents), 'none', '固定した会場図には、マウスが当たらない');
  await showFigure(page);
  await sleep(250);
  const free = await bgPoint(page);
  ok(free, '前提: 図の中に、何も置いていない所がある');
  await dragBy(free, 50, 30);
  eq([await bgNow(page), (await openLayout(page)).items], [bg5, l0.items], '固定中は、ドラッグしても、会場図も、備品も、動かない');
  // (5) 備品を選んで、「選択中」の欄の「⟳ 45°」
  const label = page.locator('svg.layout-svg tspan', { hasText: /^商談席1$/ });
  await center(label);
  const lb = await label.boundingBox();
  await page.mouse.click(lb.x + lb.width / 2, lb.y + lb.height / 2);
  await selPanel(page).locator('[data-testid="turn-45"]').click();
  eq((await until(() => openLayout(page), (l) => l.items.some((i) => i.angle === 45))).items.filter((i) => i.angle !== undefined).map((i) => i.angle), [45], 'PC でも、選んだ備品を、45° 傾けられる');
});

add('B6', '会場の画像を置き換えると、同じ会場の、ほかのレイアウトでは、会場図が、引き伸ばされずに、枠の中に収まって出る。前の画像で合わせた縮尺の印は、無いものとして扱われ、「参考」の注記が戻る。「会場図を直す」で、いまの画像に合わせ直せる', async ({ page, dialogs }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const venue = async () => (await appData(page)).venues[0];
  /** 縦長（800×1200px）の、架空の画像（市松） */
  const tallPng = async () => Buffer.from(await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 800; c.height = 1200;
    const x = c.getContext('2d');
    for (let j = 0; j < 12; j++) for (let i = 0; i < 8; i++) { x.fillStyle = (i + j) % 2 ? 'rgb(40,150,90)' : 'rgb(240,200,60)'; x.fillRect(i * 100, j * 100, 100, 100); }
    return c.toDataURL('image/png').split(',')[1];
  }), 'base64');
  const shownBg = () => tid(page, 'figure-bg').evaluate((el) => ({ x: +el.getAttribute('x'), y: +el.getAttribute('y'), w: +el.getAttribute('width'), h: +el.getAttribute('height'), out: JSON.parse(el.getAttribute('data-bg') ?? 'null') }));
  // (1) ikyu の図: 会場図（横長 3:2）を敷いて、「縮尺は、合っている」に印を付ける。固定して、会場の雛形にも保存する（OK）
  await importMap(page);
  await tapOn(page, tid(page, 'map-scaled'));
  const map1 = (await venue()).map;
  const first = await until(() => bgNow(page), (b) => !!b.scaled);
  eq(first.scaled, map1.id, '「縮尺は、合っている」の印には、そのときの画像の要約値が入る');
  await lockMap(page);
  eq([(await venue()).template.bg, await tid(page, 'figure-bg-note').count(), await tid(page, 'map-stale').count()], [first, 0, 0], '前提: 縮尺を合わせた置き方を、雛形にも保存した（「参考」の注記は、出ない）');
  // (2) 同じ会場の、新しいレイアウト（雛形の置き方で敷かれる）で、画像を、縦長（2:3）のものに置き換える
  const d1 = await appData(page);
  await back(page);
  await tid(page, 'new-layout').click();
  await tid(page, 'new-layout-venue').first().click();
  await tid(page, 'new-layout-from-template').click();   // 何から作るか（Version 7.3）: 会場の周辺環境だけ＝雛形から
  await page.waitForSelector('.pv svg.layout-svg');
  const made = (await appData(page)).projects.find((p) => !d1.projects.some((o) => o.id === p.id));
  eq([made.layout.bg, await tid(page, 'figure-bg-note').count()], [first, 0], '新しいレイアウトにも、縮尺を合わせた置き方で、敷かれる（同じ画像なので、印は生きている）');
  const n = dialogs.log.length;
  await tid(page, 'map-input').setInputFiles({ name: 'floor2.png', mimeType: 'image/png', buffer: await tallPng() });
  const map2 = (await until(venue, (v) => v.map && v.map.id !== map1.id, 8000)).map;
  ok(dialogs.log.slice(n).some((d) => d.type === 'confirm' && d.message.includes('置き換えます') && d.message.includes('合わせ直してください')), `置き換える前に、確認する（ほかのレイアウトで、合わせ直すことも、伝える）: ${dialogs.log.slice(n).map((d) => d.message).join(' ／ ')}`);
  eq([map2.w, map2.h], [800, 1200], '置き換えたあとの、会場の画像の大きさ');
  const bg2 = (await appData(page)).projects.find((p) => p.id === made.id).layout.bg;
  ok(!bg2.scaled && near(bg2.w / bg2.h, 800 / 1200, 0.002), `置き換えた図では、新しい画像の縦横比で、敷き直される（縮尺の印は、付かない）: ${JSON.stringify(bg2)}`);
  eq(await tid(page, 'figure-bg-note').count(), 1, '置き換えた図には、「参考」の注記が出る');
  dialogs.confirm = false;                         // 固定するときに「キャンセル」: 雛形には、保存しない
  await lockMap(page);
  dialogs.confirm = true;
  // (3) 元のレイアウト（ikyu）: 保存してある置き方は、前の画像のためのもの（横長の枠・縮尺の印）のまま。図には、枠の中に、いまの画像の縦横比で収めて出る
  await back(page);
  await page.locator('[data-testid="recent-layout"]').filter({ has: page.locator('.lcard__name', { hasText: /^ikyu$/ }) }).first().click();
  await page.waitForSelector('.pv svg.layout-svg');
  await tid(page, 'figure-bg').waitFor({ state: 'attached' });
  eq(await bgNow(page), first, '元のレイアウトに保存してある置き方は、変わらない（画像は、会場の行に 1 枚。置き方は、レイアウトごと）');
  const shown = await shownBg();
  ok(near(shown.w / shown.h, 800 / 1200, 0.002) && shown.h === first.h && near(shown.x + shown.w / 2, first.x + first.w / 2, 0.11) && shown.y === first.y,
    `図には、枠の中に、縦横比を保って、中央に収めて出る（引き伸ばさない）: 枠 ${JSON.stringify(first)} → 図 ${JSON.stringify(shown)}`);
  eq([shown.out.x, shown.out.y, shown.out.w, shown.out.h], [shown.x, shown.y, shown.w, shown.h], 'PDF・画像の出力に使う置き方も、収めた形');
  eq([await tid(page, 'figure-bg-note').count(), await tid(page, 'map-scaled').isChecked(), await tid(page, 'map-stale').count()], [1, false, 1],
    '前の画像で合わせた縮尺の印は、無いものとして扱う（「参考」の注記が戻る・印は外れて見える・合わせ直す案内が出る）');
  // (4) 「会場図を直す」: 置き方が、いまの画像のものに直って（枠を収め直す・前の画像の印を外す）、位置合わせが始まる
  await tapOn(page, tid(page, 'quick-map'));
  await tid(page, 'bgbar').waitFor();
  const fixed = await until(() => bgNow(page), (b) => !b.scaled);
  eq([fixed.x, fixed.y, fixed.w, fixed.h, fixed.scaled ?? null, await tid(page, 'map-stale').count()], [shown.x, shown.y, shown.w, shown.h, null, 0], '直し始めると、保存してある置き方が、図に出ていた形になる');
  // (5) 「元に戻す」で、合わせ直す前に戻ると、位置合わせは、終わる（前の画像のための枠を、そのまま動かさない）
  await undoTap(page);
  eq([await until(() => tid(page, 'bgbar').count(), (c) => c === 0), await bgNow(page)], [0, first], '「元に戻す」で、合わせ直す前に戻ったとき');
  // (6) この図で、あらためて「縮尺は、合っている」に印を付けると、いまの画像の印になる（注記が消える）
  await tapOn(page, tid(page, 'map-scaled'));
  const again = await until(() => bgNow(page), (b) => b.scaled === map2.id);
  eq([again.scaled, again.w, again.h, await tid(page, 'figure-bg-note').count(), await tid(page, 'map-stale').count()], [map2.id, shown.w, shown.h, 0, 0], 'いまの画像で、縮尺の印を付け直したとき（枠も、収めた形で保存される）');
}, phone);

add('B7', '最初の画面の「最近のレイアウト」の小さい図にも、会場図が出る（編集画面の図と、同じ画像・置き方・濃さ）。出力に入れない会場図も、出る。「図に表示する」を外した図・会場図を敷いていない図には、出ない', async ({ page, dialogs }) => {
  await loadSample(page);
  const cardOf = (name) => page.locator('[data-testid="recent-layout"]').filter({ has: page.locator('.lcard__name', { hasText: name }) }).first();
  /** 最初の画面の「最近のレイアウト」の、小さい図（カードごと。会場図が無ければ、bg は null） */
  const thumbs = () => page.evaluate(() => [...document.querySelectorAll('[data-testid="recent-layout"]')].map((card) => {
    const im = card.querySelector('[data-testid="figure-bg"]');
    return {
      name: card.querySelector('.lcard__name').textContent,
      bg: im && {
        href: im.getAttribute('href'), box: ['x', 'y', 'width', 'height'].map((k) => Number(im.getAttribute(k))), opacity: Number(im.getAttribute('opacity')),
        printed: im.hasAttribute('data-bg'), note: !!card.querySelector('[data-testid="figure-bg-note"]'),
      },
    };
  }));
  const thumbOf = async (name) => (await thumbs()).find((t) => t.name === name);
  /** ikyu の小さい図の中の、市松の色（赤・青）の画素の割合（会場図が、実際に、描かれているか） */
  const checkerShare = async () => {
    const shot = await cardOf(/^ikyu$/).locator('.lcard__thumb').screenshot();
    return page.evaluate(async (b64) => {
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('画像を読めません')); img.src = `data:image/png;base64,${b64}`; });
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
      const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) { const r = d[i], g = d[i + 1], b = d[i + 2]; if ((r - g > 50 && r - b > 50) || (b - r > 50 && b - g > 50)) n++; }
      return n / (d.length / 4);
    }, shot.toString('base64'));
  };
  /** ikyu のレイアウトを、最初の画面の小さい図から開いて、「会場図」の欄を開く */
  const reopen = async () => {
    await cardOf(/^ikyu$/).click();
    await page.waitForSelector('.pv svg.layout-svg');
    await tapOn(page, tid(page, 'map-panel').locator('summary'));
    await tid(page, 'map-print').waitFor();
  };
  const home = async () => { await back(page); await tid(page, 'recent-layouts').waitFor(); };
  eq((await thumbs()).map((t) => t.bg), [null, null], '前提: 会場図を取り込む前の、小さい図（サンプルの 2 件とも、会場図なし）');
  const share0 = await checkerShare();
  // (1) ikyu の図に、会場図を敷いて、固定する（雛形には、保存しない＝ほかの図には、敷かれない）。最初の画面の小さい図にも、同じ画像が、同じ置き方・濃さで出る
  await openProject(page);
  await sheet(page, 'レイアウト');
  dialogs.confirm = false;
  const bg = await importMap(page);
  await lockMap(page);
  dialogs.confirm = true;
  const map = (await appData(page)).venues.find((v) => v.map).map;
  const inEditor = await tid(page, 'figure-bg').evaluate((el) => ({ href: el.getAttribute('href'), box: ['x', 'y', 'width', 'height'].map((k) => Number(el.getAttribute(k))), opacity: Number(el.getAttribute('opacity')) }));
  await home();
  const t1 = await thumbOf('ikyu');
  eq([t1.bg?.href === map.src, t1.bg?.box, t1.bg?.opacity, t1.bg?.printed, t1.bg?.note], [true, [bg.x, bg.y, bg.w, bg.h], bg.opacity, true, true],
    '最初の画面の小さい図の、会場図（会場の画像・保存してある置き方・濃さ。出力に入れる会場図で、縮尺は未確認なので、「参考」の注記も、図と同じく出る）');
  eq([t1.bg.href === inEditor.href, t1.bg.box, t1.bg.opacity], [true, inEditor.box, inEditor.opacity], '小さい図の会場図は、編集画面の図と同じ');
  eq((await thumbs()).filter((t) => t.name !== 'ikyu').map((t) => t.bg), [null], '会場図を敷いていない図の、小さい図には、出ない');
  const share1 = await checkerShare();
  ok(share1 > share0 + 0.1, `小さい図に、会場図（市松）が、描かれていない（市松の色の画素の割合: 取り込む前 ${share0.toFixed(3)} → 敷いたあと ${share1.toFixed(3)}）`);
  eq(await overflowX(page), 0, '会場図の出た最初の画面は、横にはみ出さない');
  // (2) 出力に入れない会場図（画面にだけ出すもの）: 小さい図にも、出る（編集画面と同じ）。「参考」の注記は、出ない
  await reopen();
  await tapOn(page, tid(page, 'map-print'));
  await until(() => bgNow(page), (b) => b.noPrint === true);
  await home();
  const t2 = await thumbOf('ikyu');
  eq([t2.bg?.href === map.src, t2.bg?.box, t2.bg?.printed, t2.bg?.note], [true, [bg.x, bg.y, bg.w, bg.h], false, false], '出力に入れない会場図の、小さい図（出る。出力の対象ではない・注記なし）');
  // (3) 「図に表示する」を外す: 小さい図からも、消える（取り込む前と、同じ見え方）
  await reopen();
  await tapOn(page, tid(page, 'map-show'));
  await until(() => bgNow(page), (b) => b.hidden === true);
  await home();
  eq((await thumbOf('ikyu')).bg, null, '「図に表示する」を外した図の、小さい図');
  const share3 = await checkerShare();
  ok(Math.abs(share3 - share0) < 0.02, `表示しない会場図が、小さい図に、残っている（市松の色の画素の割合: 取り込む前 ${share0.toFixed(3)} → 外したあと ${share3.toFixed(3)}）`);
}, phone);

// M. 見積書（外部提出用。Version 7・Issue #102） ─────────────────
//    取引先に出す見積書を、作る・直す・PDF にする。書式・項目・計算は、オーナーが使っている見積書に合わせている
//    （内容／軽減税率／数量／単位／単価（税抜）／税率／金額（税抜）。消費税は、税率ごとに、税抜の合計に掛けて、1 円未満を四捨五入）。
//    内部の収支（試算・JCOS の収支）とは、別のもの。
//    取引先・発行者・金額は、ここで作る架空のものだけを使う（実在の取引先・自社の情報・実際の見積書の内訳は、使わない・保存しない）
/** 開いている案件の「見積書」で、新しい見積書を作って、編集の画面を開く */
async function quoteNew(page) {
  await sheet(page, '見積書');
  await tid(page, 'quote-new').click();
  await page.waitForSelector('[data-testid="quote-editor"]');
}
/** 「見積書を作る」の欄の、案件の候補（what は、候補に含まれる文字）のチェック欄 */
const quotePick = (page, what) => page.locator('.qnew__item', { hasText: what }).locator('input');
/** 明細の表の中身（[内容, 数量, 単位, 単価, 金額〔数〕] の並び。見出しの行は、入れない） */
const quoteLines = (page) => page.locator('[data-testid="quote-line"]').evaluateAll((rows) => rows.map((r) => {
  const el = (id) => r.querySelector(`[data-testid="${id}"]`);
  return [el('quote-line-name').value, el('quote-line-qty').value, el('quote-line-unit').value, el('quote-line-price').value, el('quote-line-amount').textContent];
})).then((rows) => rows.map((l) => [l[0], l[1], l[2], l[3], yenNum(l[4])]));
/** 明細の表の、見出しの行（会期と会場） */
const quoteHeads = (page) => page.locator('[data-testid="quote-heading-name"]').evaluateAll((els) => els.map((el) => el.value));
/** 明細の表の、行の並び（見出しの行は、頭に「■」を付ける） */
const quoteOrder = (page) => page.locator('[data-testid="quote-lines"] tbody tr').evaluateAll((rows) => rows.map((r) => {
  const h = r.querySelector('[data-testid="quote-heading-name"]');
  return h ? `■${h.value}` : r.querySelector('[data-testid="quote-line-name"]')?.value ?? '';
}));
/** 合計の欄（[見出し, 金額〔数〕] の並び） */
const quoteTotalsNow = (page) => tid(page, 'quote-totals').evaluate((dl) => [...dl.querySelectorAll('div')].map((d) => [d.querySelector('dt').textContent, d.querySelector('dd').textContent]))
  .then((rows) => rows.map(([k, v]) => [k, yenNum(v)]));
/** 書面の下見の文字（ページごと） */
const quotePages = (page) => page.locator('[data-testid="quote-preview"] svg.quote-page').evaluateAll((svgs) => svgs.map((s) => [...s.querySelectorAll('text')].map((t) => t.textContent)));
/** きょうの日付（端末の時刻。見積日の初めの値） */
const todayLocal = (page) => page.evaluate(() => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; });
/** 翌月の末日（有効期限の初めの値）。実装（domain/quote.ts）を使わずに、暦から出す */
const nextMonthEnd = (ymd) => { const [y, m] = ymd.split('-').map(Number); return new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10); };
const slash = (ymd) => ymd.replace(/-/g, '/');
/** 明細の i 行目（見出しの行は、数えない）の欄 */
const quoteCell = (page, i, id) => page.locator('[data-testid="quote-line"]').nth(i).locator(`[data-testid="quote-line-${id}"]`);
/** 金額の表記（書面・合計の欄） */
const qYen = (n) => `¥${n < 0 ? '-' : ''}${Math.abs(n).toLocaleString('ja-JP')}`;
/** 人件費の明細 1 行（日付ごと。数量 ＝ 請求する人数・単位「名」・単価 30,000 円） */
const qLabor = (ymd, heads = 1) => [`人件費（${slash(ymd)}）`, String(heads), '名', '30000', heads * 30000];
/** 見出しの行（会期：会場）。サンプルの案件は、どちらも、会場「ラソラ札幌」 */
const HEAD_MAIN = '（2026/11/13-2026/11/17）：ラソラ札幌', HEAD_DEMO = '（2026/12/05-2026/12/06）：ラソラ札幌';
/** 保存した PDF の形（ページ数・用紙・画像の大きさ） */
function pdfShape(bytes) {
  const s = bytes.toString('latin1');
  return {
    head: s.slice(0, 5),
    pages: Number(/\/Type \/Pages \/Kids \[[^\]]*\] \/Count (\d+)/.exec(s)?.[1]),
    boxes: [...new Set([...s.matchAll(/\/MediaBox \[([^\]]*)\]/g)].map((m) => m[1]))],
    images: [...new Set([...s.matchAll(/\/Subtype \/Image \/Width (\d+) \/Height (\d+)/g)].map((m) => `${m[1]}x${m[2]}`))],
  };
}
/** 発行者の情報（架空） */
const ISSUER = { name: 'テスト工房', postal: '000-0000', address: '架空県架空市見本町1-2-3', tel: '000-0000-0000', email: 'mitsumori@example.com' };
async function fillIssuer(page) {
  for (const [k, v] of Object.entries(ISSUER)) await tid(page, `quote-issuer-${k}`).fill(v);
}
const issuerNow = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('input[data-testid^="quote-issuer-"]')].map((el) => [el.getAttribute('data-testid').replace('quote-issuer-', ''), el.value])));

add('M1', 'スマホ幅: 最初の画面の「＋ 見積書を作る」から、案件（会場・会期）を選んで、見積書を作れる。会期の日付ごとに、人件費の明細ができる（1 名 × 30,000 円）。見積番号は 7 桁・支払条件は「月末締め翌月末払い」・納期は会期の初日・有効期限は翌月の末日・発行者は「きたきた」。消費税は、外税 10%。入れ忘れ（取引先・単価 0 円の行・発行者の住所）は、案内が出る。画面は、横にはみ出さず、入力欄の文字は 16px 以上', async ({ page }) => {
  await loadSample(page);
  // 最初の画面（案件一覧）に、見積書の入口がある
  eq(await tid(page, 'home-quote-list').innerText(), '見積書の一覧（0 件）', '最初の画面の、見積書の数');
  eq(await overflowX(page), 0, '最初の画面の、横へのはみ出し（px）');
  await tapOn(page, tid(page, 'home-quote-new'));
  await page.waitForSelector('[data-testid="quote-new-panel"]');
  // 案件の候補: 会期の新しいものが上。「会場（会期）・案件名」
  eq(await page.locator('.qnew__item').evaluateAll((els) => els.map((el) => el.textContent.trim())),
    ['ラソラ札幌（2026/12/5(土)〜12/6(日)）・ikyu（デモ）', 'ラソラ札幌（2026/11/13(金)〜11/17(火)）・ikyu'], '案件の候補');
  ok(await tid(page, 'quote-new-from').isDisabled(), '案件を選ぶ前は、「選んだ案件で作る」は押せない');
  eq(await overflowX(page), 0, '「見積書を作る」の欄の、横へのはみ出し（px）');
  await tapOn(page, quotePick(page, '11/13'));
  eq(await tid(page, 'quote-new-from').innerText(), '選んだ案件で作る（1 件）', '選んだ数');
  await tapOn(page, tid(page, 'quote-new-from'));
  await page.waitForSelector('[data-testid="quote-editor"]');
  const today = await todayLocal(page);
  const v = (id) => tid(page, `quote-${id}`).inputValue();
  eq([await v('no'), await v('date'), await v('delivery'), await v('payment'), await v('validUntil'), await v('toName')],
    ['0000001', today, '2026-11-13', '月末締め翌月末払い', nextMonthEnd(today), ''], '初めに入っている内容（番号・見積日・納期・支払条件・有効期限・取引先）');
  // 明細: サンプルの案件（汎用）は、請求の条件を持たない → 材料費は 0 円で入り、人件費は、会期の日ごとに 1 名 × 30,000 円
  eq(await quoteHeads(page), [HEAD_MAIN], '見出しの行（会期：会場）');
  eq(await quoteLines(page), [['材料費（予算分）', '1', '式', '0', 0], ['材料費（予備費）', '1', '式', '0', 0], ...D.map((d) => qLabor(d))], '明細');
  // 小計 ＝ 30,000 × 5 日 ＝ 150,000 ／ 消費税 ＝ 15,000 ／ 合計 ＝ 165,000
  eq(await quoteTotalsNow(page), [['小計（税抜）', 150000], ['消費税（10%対象 ¥150,000）', 15000], ['合計（税込）', 165000]], '合計の欄');
  eq(await tid(page, 'quote-state').innerText(), '未出力', '出力の状態');
  const checks = await tid(page, 'quote-checks').innerText();
  ok(checks.includes('取引先（宛先）が、入っていません') && checks.includes('単価が 0 円の明細があります') && checks.includes('発行者の住所・連絡先が、入っていません'), `入れ忘れの案内: ${checks}`);
  // 発行者: 名前は「きたきた」。住所・連絡先が未入力のあいだ、欄は開いている
  eq([await tid(page, 'quote-issuer').evaluate((d) => d.open), await issuerNow(page)], [true, { name: 'きたきた', postal: '', address: '', tel: '', email: '' }], '発行者の欄');
  eq(await overflowX(page), 0, '編集の画面の、横へのはみ出し（px）');
  const small = await smallInputs(page);
  ok(small.length === 0, `16px 未満の入力欄があります: ${small.slice(0, 5).join('、')}`);
  const shown = await page.locator('[data-testid="quote-editor"]').evaluate((el) => [...el.querySelectorAll('input, select, textarea')].filter((x) => x.getClientRects().length > 0).length);
  ok(shown >= 40, `見えている入力欄が、少なすぎます（${shown}）`);
  // 明細の操作のボタン（見出しの行: ↑ ↓ × ／ 明細の行: ↑ ↓ ± ×）は、指で押せる大きさ
  const ops = await page.locator('.qlines__ops button').evaluateAll((bs) => bs.map((b) => Math.round(b.getBoundingClientRect().height)));
  ok(ops.length === 3 + 4 * 7 && ops.every((h) => h >= 36), `明細の操作のボタン（${ops.length} 個）の高さ: ${ops.join('、')}`);
  // 書面の下見: A4 縦 1 ページ。表題・日付・番号・金額・明細の見出し・合計が、書式のとおりに出ている。紙は、画面の幅に収まっている
  const pages = await quotePages(page);
  eq(pages.length, 1, '書面のページ数');
  for (const s of ['見積書', '見積日', slash(today), '見積番号', '0000001', 'きたきた', '下記の通り、お見積り申し上げます。', 'お見積り金額（税込）', '¥165,000', '納期', '2026/11/13', '支払条件', '月末締め翌月末払い', '有効期限', slash(nextMonthEnd(today)),
    '内容', '軽減税率', '数量', '単位', '単価（税抜）', '税率', '金額（税抜）', HEAD_MAIN, '材料費（予算分）', '材料費（予備費）', '人件費（2026/11/13）', '人件費（2026/11/17）', '名', '¥30,000', '10%',
    '※は軽減税率対象です。', '税率区分', '消費税', '10%対象', '8%対象', '小計', '¥150,000', '¥15,000', '合計', '備考']) ok(pages[0].includes(s), `書面に「${s}」がありません`);
  ok(!pages[0].some((s) => s.includes('御中')) && !pages[0].includes('住所：') && !pages[0].includes('電話：') && !pages[0].includes('メール：'), '取引先・発行者の連絡先が空のあいだは、敬称・見出しを、書面に出さない');
  const paper = await page.locator('svg.quote-page').boundingBox();
  ok(paper.width > 300 && paper.width <= 390 && Math.abs(paper.height / paper.width - 297 / 210) < 0.01, `書面の下見の大きさ: ${Math.round(paper.width)}×${Math.round(paper.height)}`);
  // 一覧に戻ると、作った見積書が出ている
  await tapOn(page, tid(page, 'quote-back'));
  const card = (await tid(page, 'quote-card').innerText()).replace(/\s+/g, ' ');
  ok(card.includes(HEAD_MAIN) && card.includes(`取引先 未入力・No. 0000001・${slash(today)}`) && card.includes('¥165,000（税込）'), `一覧のカード: ${card}`);
  eq(await overflowX(page), 0, '作ったあとの一覧の、横へのはみ出し（px）');
  // 最初の画面の数が増え、元にした案件の「見積書」のシートにも出る
  await tab(page, '案件');
  eq(await tid(page, 'home-quote-list').innerText(), '見積書の一覧（1 件）', '作ったあとの、最初の画面の、見積書の数');
  await openProject(page);
  for (const name of ['基本情報', 'スタッフ配置', 'レイアウト', '試算', '見積書']) {
    ok(await onScreen(page, page.locator('.sheettabs button', { hasText: name })), `下のタブ「${name}」が画面の外にあります`);
  }
  await tapOn(page, page.locator('.sheettabs button', { hasText: '見積書' }));
  await page.waitForSelector('[data-testid="quote-list"]');
  eq([await tid(page, 'quote-card').count(), await tid(page, 'quote-new').innerText()], [1, '＋ この案件の見積書を作る'], '案件の「見積書」のシート');
  eq(await overflowX(page), 0, '案件の「見積書」のシートの、横へのはみ出し（px）');
}, phone);

add('M2', 'スマホ幅: JCOS 案件の明細は、請求の条件から作る — 材料費（予算分）＝ 材料費の日額 × 請求する日数、材料費（予備費）＝ 追加の請求の「予備費」、人件費 ＝ 請求する日ごとに、人件費の日額 ÷ 30,000 円の人数（アルバイトを配置した人数ではない）。請求しない日の行は、作らない。小計は、試算の「請求 計」と同じ。請求する人数・単価を、見積書で直しても、試算（請求・実費・粗利・アルバイトの人数）は変わらない。書面には、実費・粗利・アルバイト代などの、内部の数字が出ない', async ({ page }) => {
  await setup(page);
  await toJcos(page);                                                                          // アルバイトを毎日 1 人
  await kv(page, '請求：人件費').fill('60000');                                                 // 1 日 60,000 円 ＝ 30,000 円 × 2 名
  await kv(page, '請求：材料費').fill('12000');
  await page.getByRole('button', { name: '＋ 請求を追加' }).click();
  const extra = page.locator('h3:has-text("追加の請求") + .grid-wrap');
  await extra.locator('[data-c="name"]').fill('予備費');
  await extra.locator('[data-c="amount"]').fill('18000');
  await sheet(page, '試算');
  await dayRow(page, D[2]).locator('input[type=checkbox]').uncheck();                          // 11/15 は請求しない
  await dayRow(page, D[1]).getByRole('button', { name: /アルバイトを増やす/ }).click();          // 11/14 のアルバイトは 2 人
  await dayRow(page, D[1]).getByRole('button', { name: /アルバイトを増やす/ }).click();          // → 3 人（請求する人数とは、別）
  // 請求 計 ＝（人件費 60,000 ＋ 材料費 12,000）× 請求する 4 日 ＋ 予備費 18,000 ＝ 306,000
  // 実費 計 ＝ アルバイト 15,000 ×（1＋3＋1＋1＋1）人日 ＋ 材料 300 個 × 220 ＋ その他 22,000 ＝ 193,000
  const BILL = (60000 + 12000) * 4 + 18000, COST = PART * 7 + PLANNED * UNIT + OTHER;
  const before = await jcos(page);
  eq([before.billing, before.cost, before.gross], [BILL, COST, BILL - COST], '試算（請求 計・実費 計・粗利）');
  await quoteNew(page);
  eq(await quoteHeads(page), [HEAD_MAIN], '見出しの行（会期：会場）');
  // 11/15（請求しない日）の行は、無い。人数は、どの日も 2 名（11/14 に配置したアルバイト 3 人は、使わない）
  eq(await quoteLines(page), [['材料費（予算分）', '1', '式', '48000', 48000], ['材料費（予備費）', '1', '式', '18000', 18000], qLabor(D[0], 2), qLabor(D[1], 2), qLabor(D[3], 2), qLabor(D[4], 2)], '明細');
  eq(await quoteTotalsNow(page), [['小計（税抜）', BILL], ['消費税（10%対象 ¥306,000）', 30600], ['合計（税込）', 336600]], '合計（小計は、試算の「請求 計」と同じ）');
  // 書面に、内部の数字（実費 計・粗利・アルバイト代・材料の実費・その他費用）と、その言葉が、出ていない
  const all = (await quotePages(page)).flat().join('\n');
  for (const s of ['材料費（予算分）', '材料費（予備費）', '人件費（2026/11/14）', '¥48,000', '¥18,000', '¥60,000', '¥306,000', '¥30,600', '¥336,600']) ok(all.includes(s), `書面に「${s}」がありません`);
  for (const s of ['粗利', '利益', '原価', '実費', 'アルバイト', '支払い', '配置', '人件費（2026/11/15）', qYen(COST), qYen(BILL - COST), '15,000', '105,000', '66,000', '22,000']) ok(!all.includes(s), `書面に、内部の数字・言葉「${s}」が出ています`);
  // 請求する人数・単価を、見積書で直す → 見積書の合計は変わる。試算は、そのまま
  await quoteCell(page, 3, 'qty').fill('3');                                                   // 11/14 を 3 名に
  await quoteCell(page, 2, 'price').fill('32000');                                             // 11/13 の単価を 32,000 円に
  // 小計 ＝ 48,000 ＋ 18,000 ＋ 2×32,000 ＋ 3×30,000 ＋ 2×30,000 ＋ 2×30,000 ＝ 340,000
  await until(() => quoteTotalsNow(page), (t) => t[0][1] === 340000);
  eq(await quoteTotalsNow(page), [['小計（税抜）', 340000], ['消費税（10%対象 ¥340,000）', 34000], ['合計（税込）', 374000]], '直したあとの合計');
  eq((await quoteLines(page)).slice(2, 4), [['人件費（2026/11/13）', '2', '名', '32000', 64000], ['人件費（2026/11/14）', '3', '名', '30000', 90000]], '直した行');
  const after = await jcos(page);
  eq(after, before, '見積書を直したあとの、試算');
  const cards = (await page.locator('.cards').innerText()).replace(/\s+/g, ' ');
  ok(cards.includes('請求 4 日／会期 5 日') && cards.includes('アルバイト 7 人日'), `見積書を直したあとの、日数・人数の表示: ${cards}`);
}, phone);

add('M3', '明細を、足す・直す・並べ替える・消すと、金額と合計が、その場で変わる。数量・単位・単価・税率は、行ごとに変えられる。税率 8% の行には「※」が付き、消費税は、税率ごとに、税抜の合計に掛けて、1 円未満を四捨五入する。値引きは「±」で単価をマイナスにする。見出しの行・ほかの案件（会場・会期）の明細も、足せる。書面の下見も、同じ数字になる', async ({ page }) => {
  await setup(page);
  await quoteNew(page);
  // 材料費に、金額を入れる → 「単価が 0 円」の案内が消える
  await quoteCell(page, 0, 'price').fill('48000');
  await quoteCell(page, 1, 'price').fill('15000');
  // 小計 ＝ 48,000 ＋ 15,000 ＋ 30,000 × 5 ＝ 213,000 ／ 消費税 21,300 ／ 合計 234,300
  await until(() => quoteTotalsNow(page), (t) => t[0][1] === 213000);
  eq(await quoteTotalsNow(page), [['小計（税抜）', 213000], ['消費税（10%対象 ¥213,000）', 21300], ['合計（税込）', 234300]], '材料費を入れたあとの合計');
  ok(!(await tid(page, 'quote-checks').innerText()).includes('単価が 0 円'), '金額を入れたら、「単価が 0 円」の案内は消える');
  // 行を足す: 飲料 7 本 × 149 円・税率 8%（軽減税率）。8% の対象 1,043 円 → 消費税 83.44 → 83 円
  await tid(page, 'quote-line-add').click();
  eq((await quoteLines(page))[7], ['', '1', '', '0', 0], '足したばかりの行（数量 1・単価 0）');
  ok(await quoteCell(page, 7, 'sign').isDisabled(), '単価が 0 のあいだ、「±」は押せない');
  await quoteCell(page, 7, 'name').fill('飲料');
  await quoteCell(page, 7, 'qty').fill('7');
  await quoteCell(page, 7, 'unit').fill('本');
  await quoteCell(page, 7, 'price').fill('149');
  await quoteCell(page, 7, 'tax').selectOption('8');
  await until(() => quoteTotalsNow(page), (t) => t.length === 4);
  eq(await quoteTotalsNow(page), [['小計（税抜）', 214043], ['消費税（10%対象 ¥213,000）', 21300], ['消費税（8%対象 ¥1,043）', 83], ['合計（税込）', 235426]], '税率 8% の行を足したあとの合計');
  let texts = (await quotePages(page)).flat();
  let at = texts.indexOf('飲料');
  eq(texts.slice(at, at + 7), ['飲料', '※', '7', '本', '¥149', '8%', '¥1,043'], '書面の、税率 8% の行（内容・※・数量・単位・単価・税率・金額）');
  at = texts.indexOf('8%対象');
  eq(texts.slice(at - 3, at + 3), ['10%対象', '¥21,300', '¥213,000', '8%対象', '¥83', '¥1,043'], '書面の、税率ごとの消費税と金額');
  // 値引き: 4,995 円を「±」でマイナスにする。10% の対象 208,005 円 → 消費税 20,800.5 → 四捨五入で 20,801 円
  await tid(page, 'quote-line-add').click();
  await quoteCell(page, 8, 'name').fill('出精値引き');
  await quoteCell(page, 8, 'unit').fill('式');
  await quoteCell(page, 8, 'price').fill('4995');
  await quoteCell(page, 8, 'sign').click();
  await until(() => quoteTotalsNow(page), (t) => t[0][1] === 209048);
  eq((await quoteLines(page))[8], ['出精値引き', '1', '式', '-4995', -4995], '値引きの行');
  ok(await quoteCell(page, 8, 'amount').evaluate((el) => el.classList.contains('neg')), 'マイナスの金額は、色を変える');
  eq(await quoteTotalsNow(page), [['小計（税抜）', 209048], ['消費税（10%対象 ¥208,005）', 20801], ['消費税（8%対象 ¥1,043）', 83], ['合計（税込）', 229932]], '値引きを足したあとの合計（1 円未満は、四捨五入）');
  texts = (await quotePages(page)).flat();
  ok(texts.filter((s) => s === '¥-4,995').length === 2 && texts.includes('¥20,801') && texts.includes('¥20,884') && texts.filter((s) => s === '¥229,932').length === 2, '書面の、値引き・消費税・合計（お見積り金額と、合計の欄）');
  // 並べ替え（↑ ↓）。端の行は、それ以上、動かせない
  await page.locator('[data-testid="quote-line"]').nth(8).getByRole('button', { name: '上へ' }).click();
  eq((await quoteOrder(page)).slice(-2), ['出精値引き', '飲料'], '「上へ」のあとの並び');
  ok(await tid(page, 'quote-heading').first().getByRole('button', { name: '上へ' }).isDisabled() && await page.locator('[data-testid="quote-line"]').nth(8).getByRole('button', { name: '下へ' }).isDisabled(), '端の行は、それ以上、動かせない');
  eq((await quotePages(page)).flat().filter((s) => s === '飲料' || s === '出精値引き'), ['出精値引き', '飲料'], '書面の明細の並び');
  // 見出しの行を足す ／ ほかの案件（会場・会期）の明細を足す（1 枚の見積書に、まとめる）
  await tid(page, 'quote-heading-add').click();
  await tid(page, 'quote-heading-name').nth(1).fill('【オプション】');
  await tid(page, 'quote-add-section').selectOption({ label: 'ラソラ札幌（2026/12/5(土)〜12/6(日)）・ikyu（デモ）' });
  await until(() => quoteHeads(page), (h) => h.length === 3);
  eq(await quoteOrder(page), [`■${HEAD_MAIN}`, '材料費（予算分）', '材料費（予備費）', ...D.map((d) => `人件費（${slash(d)}）`), '出精値引き', '飲料', '■【オプション】',
    `■${HEAD_DEMO}`, '材料費（予算分）', '材料費（予備費）', '人件費（2026/12/05）', '人件費（2026/12/06）'], '見出しと、ほかの案件の明細を足したあとの並び');
  eq(await tid(page, 'quote-add-section').inputValue(), '', '足したあと、選ぶ欄は、元に戻る');
  // 10% の対象 ＝ 208,005 ＋ 30,000 × 2 ＝ 268,005 → 消費税 26,800.5 → 26,801 ／ 小計 269,048 ／ 合計 ＝ 269,048 ＋ 26,801 ＋ 83 ＝ 295,932
  eq(await quoteTotalsNow(page), [['小計（税抜）', 269048], ['消費税（10%対象 ¥268,005）', 26801], ['消費税（8%対象 ¥1,043）', 83], ['合計（税込）', 295932]], 'ほかの案件の明細を足したあとの合計');
  const pages = await quotePages(page);
  ok(pages.length === 1 && pages[0].includes('【オプション】') && pages[0].includes(HEAD_DEMO) && pages[0].includes('人件費（2026/12/06）') && pages[0].includes('¥295,932'), `ほかの案件の明細を足したあとの書面（${pages.length} ページ）`);
  // 行を消す。全部消すと、「明細がありません」。入れ忘れの案内にも出る
  await page.locator('[data-testid="quote-line"]').nth(8).locator('[data-testid="quote-line-del"]').click();   // 飲料（税率 8%）を消す → 8% の欄も消える
  await until(() => quoteTotalsNow(page), (t) => t.length === 3);
  eq(await quoteTotalsNow(page), [['小計（税抜）', 268005], ['消費税（10%対象 ¥268,005）', 26801], ['合計（税込）', 294806]], '税率 8% の行を消したあとの合計');
  for (let i = 0; i < 15; i++) await tid(page, 'quote-line-del').first().click();
  eq(await page.locator('[data-testid="quote-lines"] tbody tr').count(), 1, '全部消したあとの行（「明細がありません」の 1 行だけ）');
  ok((await tid(page, 'quote-lines').innerText()).includes('明細がありません') && (await tid(page, 'quote-checks').innerText()).includes('明細が、ありません'), '明細が無いときの案内');
  eq(await quoteTotalsNow(page), [['小計（税抜）', 0], ['消費税（10%対象 ¥0）', 0], ['合計（税込）', 0]], '明細が無いときの合計');
});

add('M4', 'スマホ幅: 「PDF を出力」で、見積書の PDF（A4 縦）を保存できる。保存名は「見積書_取引先_見積番号.pdf」。出力すると「出力済み」になり、あとで直すと「出力のあとで、変更があります」に変わる。保存用の URL は、3 秒たっても破棄されていない。明細が多いと、次のページに続き、PDF も、同じページ数になる。出力のあとで、案件の明細を足すと（入力欄を通らない変更）、「保存しました」の表示は消える。出力済みの、いちばん新しい番号の見積書を消すときは、次の見積書の番号が戻ることを、確認の窓で知らせる', async ({ page, dialogs }) => {
  await setup(page);
  await quoteNew(page);
  await tid(page, 'quote-toName').fill('架空商事株式会社');
  const [dl] = await Promise.all([page.waitForEvent('download'), tapOn(page, tid(page, 'quote-pdf'))]);
  eq(dl.suggestedFilename(), '見積書_架空商事株式会社_0000001.pdf', '保存名');
  const bytes = await saved(dl);
  ok(bytes.length > 50000, `PDF の大きさ（${bytes.length} バイト）`);
  eq(pdfShape(bytes), { head: '%PDF-', pages: 1, boxes: ['0 0 595.28 841.89'], images: ['2100x2970'] }, 'PDF の形（1 ページ・A4 縦）');
  await page.waitForSelector('[data-testid="quote-exported"]');
  ok((await tid(page, 'quote-exported').innerText()).includes('保存しました：見積書_架空商事株式会社_0000001.pdf'), '保存したことの表示');
  ok(/^出力済み（\d+\/\d+ \d+:\d\d）$/.test(await tid(page, 'quote-state').innerText()), `出力の状態: ${await tid(page, 'quote-state').innerText()}`);
  await sleep(3000);
  eq(await alive(page, 'application/pdf'), true, '3 秒後に、保存用の URL を読めるか');
  // 一覧では「出力済み」。直すと「出力のあとで変更あり」
  await tapOn(page, tid(page, 'quote-back'));
  ok((await tid(page, 'quote-card').innerText()).includes('出力済み'), '一覧の「出力済み」の印');
  await tapOn(page, tid(page, 'quote-card').locator('.qcard__open'));
  await tid(page, 'quote-payment').fill('月末締め翌々月10日払い');
  ok((await tid(page, 'quote-state').innerText()).startsWith('出力のあとで、変更があります（前回の出力: '), `直したあとの状態: ${await tid(page, 'quote-state').innerText()}`);
  eq(await tid(page, 'quote-exported').count(), 0, '直したら、「保存しました」の表示は消える（古いファイルを、共有に渡さない）');
  await tapOn(page, tid(page, 'quote-back'));
  ok((await tid(page, 'quote-card').innerText()).includes('出力のあとで変更あり'), '一覧の「出力のあとで変更あり」の印');
  await tapOn(page, tid(page, 'quote-card').locator('.qcard__open'));
  // 表を 40 行（見出し 1 ＋ 明細 39）にする → 書面は 2 ページ。2 ページ目には「見積書（続き）」と見積番号・表の見出し・ページ番号
  for (let i = 0; i < 32; i++) await tid(page, 'quote-line-add').evaluate((b) => b.click());
  eq(await page.locator('[data-testid="quote-lines"] tbody tr').count(), 40, '表の行数');
  await quoteCell(page, 38, 'name').fill('最後の行');
  await quoteCell(page, 38, 'price').fill('1000');
  const pages = await until(() => quotePages(page), (p) => p.flat().includes('最後の行'));
  eq(pages.length, 2, '40 行の書面のページ数');
  ok(pages.every((p, i) => p.includes(`${i + 1} / 2`)) && pages[1].includes('見積書（続き）') && pages[1].includes('見積番号：0000001') && pages[1].includes('内容') && !pages[0].includes('見積書（続き）'), 'ページ番号・続きの頭・表の見出し');
  ok(pages.flat().filter((s) => s === 'お見積り金額（税込）').length === 1 && pages[1].includes('最後の行') && pages[1].includes('合計') && pages[1].includes('備考') && !pages[0].includes('合計'), 'お見積り金額は 1 ページ目だけ。最後の行・合計・備考は、最後のページ');
  // 小計 ＝ 150,000 ＋ 1,000 ＝ 151,000 ／ 消費税 15,100 ／ 合計 166,100（1 ページ目の「お見積り金額」と、最後のページの「合計」が、同じ）
  ok(pages[0].includes('¥166,100') && pages[1].includes('¥166,100') && pages[1].includes('¥15,100'), '2 ページにまたがるときの、お見積り金額と合計');
  ok((await page.locator('.quote h3', { hasText: '書面の下見' }).innerText()).includes('A4 縦・2 ページ'), '下見の見出しのページ数');
  eq(await overflowX(page), 0, '40 行のときの、横へのはみ出し（px）');
  const [dl2] = await Promise.all([page.waitForEvent('download'), tapOn(page, tid(page, 'quote-pdf-bottom'))]);
  const bytes2 = await saved(dl2);
  eq(pdfShape(bytes2), { head: '%PDF-', pages: 2, boxes: ['0 0 595.28 841.89'], images: ['2100x2970'] }, 'PDF の形（下見と同じページ数）');
  ok(/^出力済み（/.test(await tid(page, 'quote-state').innerText()), '出力し直すと、また「出力済み」');
  // 出力のあとで、案件（会場・会期）の明細を足す（入力欄を通らない変更）→「保存しました」の表示は消える（足す前の PDF を、共有に渡さない）
  await page.waitForSelector('[data-testid="quote-exported"]');
  await tid(page, 'quote-add-section').selectOption({ label: 'ラソラ札幌（2026/12/5(土)〜12/6(日)）・ikyu（デモ）' });
  await until(() => page.locator('[data-testid="quote-lines"] tbody tr').count(), (n) => n === 45);
  eq([await page.locator('[data-testid="quote-lines"] tbody tr').count(), await tid(page, 'quote-exported').count(), (await tid(page, 'quote-state').innerText()).startsWith('出力のあとで、変更があります')],
    [45, 0, true], '出力のあとで、案件の明細を足したとき（表の行数・「保存しました」の表示・出力の状態）');
  // 出力済みの、いちばん新しい番号の見積書を消すと、次に作る見積書が、同じ番号になる → 削除の確認の窓で、知らせる
  dialogs.confirm = false;
  await tid(page, 'quote-del').evaluate((b) => b.click());
  const warn = dialogs.log.filter((d) => d.type === 'confirm' && d.message.includes('を削除します')).pop()?.message ?? '';
  ok(warn.includes('PDF を出力済みです') && warn.includes('次に作る見積書の番号が「0000001」に戻り'), `出力済みの見積書の、削除の確認の窓: ${warn.replace(/\n/g, ' ')}`);
  eq(await tid(page, 'quote-editor').count(), 1, '削除を取りやめたあと（編集の画面のまま）');
  dialogs.confirm = true;
}, { ...phone, init: TRACK_BLOBS });

add('M5', '案件を使わずに、見積書を作れる（「見積書」のタブ →「＋ 見積書を作る」→「案件を使わずに作る」）。見積番号は、打った番号の続きになる。取引先・発行者の情報は、次に作る見積書に入る（取引先は、これまでのものから、選んで入れることもできる）。複製は、新しい番号・未出力で作る。削除は、確認してから。読み込み直しても、入れた内容は残る。案件を使わずに作った見積書は、案件の一覧には出ない。続けて作っても・複製しても、見積書の入れ物は、増えない', async ({ page, dialogs }) => {
  await loadSample(page);
  await tab(page, '見積書');
  await page.waitForSelector('[data-testid="quote-list"]');
  ok((await tid(page, 'quote-list').innerText()).includes('見積書は、まだありません。'), '作る前の一覧');
  await tid(page, 'quote-new').click();
  await tid(page, 'quote-new-blank').click();
  await page.waitForSelector('[data-testid="quote-editor"]');
  const today = await todayLocal(page);
  const v = (id) => tid(page, `quote-${id}`).inputValue();
  eq([await v('no'), await v('date'), await v('delivery'), await v('payment'), await v('validUntil'), await v('toName')], ['0000001', today, '', '月末締め翌月末払い', nextMonthEnd(today), ''], '案件を使わない見積書の、初めの内容（納期は、空）');
  ok((await tid(page, 'quote-lines').innerText()).includes('明細がありません'), '案件を使わない見積書の明細は、空');
  eq(await tid(page, 'quote-client').count(), 0, 'ほかに見積書が無いあいだ、「これまでの取引先」の欄は出ない');
  // 番号を、いま使っている続きに直す（初めの 1 回だけ。次からは、続きの番号が入る）
  await tid(page, 'quote-no').fill('0000120');
  await tid(page, 'quote-toName').fill('架空商事株式会社');
  await tid(page, 'quote-line-add').click();
  await quoteCell(page, 0, 'name').fill('ワークショップ運営一式');
  await quoteCell(page, 0, 'unit').fill('式');
  await quoteCell(page, 0, 'price').fill('80000');
  await tid(page, 'quote-note').fill('上記には、設営・撤去の費用を含みます。\n2 行目の備考。');
  await fillIssuer(page);
  await until(() => tid(page, 'quote-checks').count(), (n) => n === 0);
  eq(await tid(page, 'quote-checks').count(), 0, '入れ忘れの案内（すべて入れたあと）');
  let texts = (await quotePages(page)).flat();
  for (const s of ['架空商事株式会社 御中', '0000120', ISSUER.name, `〒${ISSUER.postal}`, '住所：', ISSUER.address, '電話：', ISSUER.tel, 'メール：', ISSUER.email, 'ワークショップ運営一式', '¥88,000', '備考', '上記には、設営・撤去の費用を含みます。', '2 行目の備考。']) ok(texts.includes(s), `書面に「${s}」がありません`);
  // 敬称: 「様」「付けない」
  await page.locator('.quote .seg button', { hasText: '様' }).click();
  ok((await quotePages(page)).flat().includes('架空商事株式会社 様'), '敬称「様」');
  await page.locator('.quote .seg button', { hasText: '付けない' }).click();
  ok((await quotePages(page)).flat().includes('架空商事株式会社'), '敬称を付けない');
  await page.locator('.quote .seg button', { hasText: '御中' }).click();
  // 2 件目（案件から）: 番号は、続きの 0000121。取引先・発行者は、入っている（発行者の欄は、閉じている）。備考は、引き継がない
  await tid(page, 'quote-back').click();
  await tid(page, 'quote-new').click();
  await quotePick(page, '12/5').check();
  await tid(page, 'quote-new-from').click();
  await page.waitForSelector('[data-testid="quote-editor"]');
  eq([await v('no'), await v('toName'), await v('delivery'), await v('note'), await quoteHeads(page)], ['0000121', '架空商事株式会社', '2026-12-05', '', [HEAD_DEMO]], '2 件目（番号・取引先・納期・備考・見出し）');
  ok(await page.locator('.quote .seg button', { hasText: '御中' }).evaluate((b) => b.classList.contains('is-on')), '2 件目の敬称（引き継ぐ）');
  eq(await tid(page, 'quote-issuer').evaluate((d) => d.open), false, '発行者の欄（住所・連絡先が入っていれば、閉じている）');
  ok((await tid(page, 'quote-issuer').locator('summary').innerText()).includes(ISSUER.name), '発行者の欄の見出しに、名前が出る');
  eq(await issuerNow(page), ISSUER, '2 件目の発行者の情報');
  // 取引先は、これまでのものから、選んで入れられる
  eq(await tid(page, 'quote-client').locator('option').allTextContents(), ['選んで入れる…', '架空商事株式会社 御中'], '「これまでの取引先」の候補');
  await tid(page, 'quote-toName').fill('');
  await tid(page, 'quote-client').selectOption({ label: '架空商事株式会社 御中' });
  eq(await v('toName'), '架空商事株式会社', '選んで入れた取引先');
  await tid(page, 'quote-toName').fill('サンプル商事株式会社');
  await page.locator('.quote .seg button', { hasText: '様' }).click();
  // 案件を使わずに作った見積書は、「見積書の入れ物」に入る。案件の一覧には、出ない（保存したデータには、入っている）
  await tab(page, '案件');
  const openable = page.locator('.grid tbody tr').filter({ has: page.getByRole('button', { name: '開く', exact: true }) });
  eq([await openable.count(), (await page.locator('body').innerText()).includes('見積書（案件なし）'), await tid(page, 'home-quote-list').innerText()], [2, false, '見積書の一覧（2 件）'], '案件の一覧（見積書の入れ物は、出ない）');
  const stored = await until(() => appData(page), (d) => d.projects.filter((p) => (p.quotes ?? []).length === 1).length === 2 && d.projects.some((p) => (p.quotes ?? [])[0]?.toName === 'サンプル商事株式会社'));
  eq(stored.projects.map((p) => [p.id.startsWith('kkl-quote-box-') ? '見積書の入れ物' : p.name, (p.quotes ?? []).length]).sort(), [['ikyu', 0], ['ikyu（デモ）', 1], ['見積書の入れ物', 1]], '保存したデータの中の、見積書の置き場所');
  // 読み込み直しても、残っている。一覧は、番号の新しいものが上
  await page.reload();
  await page.waitForSelector('text=案件一覧');
  await tid(page, 'home-quote-list').click();
  await page.waitForSelector('[data-testid="quote-list"]');
  const cardTexts = () => tid(page, 'quote-card').evaluateAll((els) => els.map((el) => [el.querySelector('.qcard__title').textContent, el.querySelector('.qcard__sub').textContent]));
  eq(await cardTexts(), [[HEAD_DEMO, `サンプル商事株式会社 様・No. 0000121・${slash(today)}`], ['ワークショップ運営一式', `架空商事株式会社 御中・No. 0000120・${slash(today)}`]], '読み込み直したあとの一覧');
  await tid(page, 'quote-card').nth(1).locator('.qcard__open').click();
  eq([await v('toName'), await v('note'), await tid(page, 'quote-issuer-address').inputValue()], ['架空商事株式会社', '上記には、設営・撤去の費用を含みます。\n2 行目の備考。', ISSUER.address], '読み込み直したあとの 1 件目');
  eq(await tid(page, 'quote-client').locator('option').allTextContents(), ['選んで入れる…', 'サンプル商事株式会社 様'], '1 件目の「これまでの取引先」の候補（ほかの見積書の取引先）');
  // 複製: 新しい番号・未出力。内容は、同じ。置き場所も、同じ（見積書の入れ物）
  await tid(page, 'quote-dup').click();
  await until(() => v('no'), (no) => no === '0000122');
  eq([await v('no'), await v('toName'), await v('date'), await tid(page, 'quote-state').innerText()], ['0000122', '架空商事株式会社', today, '未出力'], '複製（番号・取引先・見積日・状態）');
  eq(await quoteLines(page), [['ワークショップ運営一式', '1', '式', '80000', 80000]], '複製の明細');
  eq(await tid(page, 'quote-client').locator('option').allTextContents(), ['選んで入れる…', 'サンプル商事株式会社 様', '架空商事株式会社 御中'], '複製の「これまでの取引先」の候補（最後に直したものが先）');
  const boxesNow = (d) => d.projects.filter((p) => p.id.startsWith('kkl-quote-box-')).map((p) => (p.quotes ?? []).length);
  eq(boxesNow(await until(() => appData(page), (d) => boxesNow(d).join() === '2')), [2], '複製のあとの、見積書の入れ物（空きのある入れ物に足す。入れ物は、増えない）');
  // 削除: 取りやめると残る ／ 進めると消えて、一覧に戻る
  dialogs.confirm = false;
  await tid(page, 'quote-del').click();
  eq(await tid(page, 'quote-editor').count(), 1, '削除を取りやめたあと（編集の画面のまま）');
  dialogs.confirm = true;
  await tid(page, 'quote-del').click();
  await page.waitForSelector('[data-testid="quote-list"]');
  eq((await cardTexts()).map((c) => c[1].split('・')[1]), ['No. 0000121', 'No. 0000120'], '削除したあとの一覧');
  const asked = dialogs.log.filter((d) => d.type === 'confirm' && d.message.includes('を削除します'));
  ok(asked.length === 2 && asked[0].message.includes('見積書「ワークショップ運営一式」（0000122）を削除します'), `削除の確認の窓: ${asked.map((d) => d.message.split('\n')[0]).join(' ／ ')}`);
  ok(asked.every((d) => !d.message.includes('出力済みです')), '出力していない見積書の削除では、番号の注意は出さない');
  // 案件の「見積書」のシートには、その案件の見積書だけが出る
  await tab(page, '案件');
  await openProject(page, '12/5');
  await sheet(page, '見積書');
  eq((await cardTexts()).map((c) => c[1].split('・')[1]), ['No. 0000121'], 'デモの案件の「見積書」のシート');
  await back(page);
  await openProject(page);
  await sheet(page, '見積書');
  eq([await tid(page, 'quote-card').count(), (await tid(page, 'quote-list').innerText()).includes('この案件の見積書は、まだありません。')], [0, true], '見積書を作っていない案件の「見積書」のシート');
});

add('M6', '見積書は、収支に入らない・案件の複製には付いていかない。案件の一覧・バックアップの件数に、見積書の入れ物は数えない。JSON バックアップには、案件の見積書も、案件を使わずに作った見積書も入り、復元すると戻る', async ({ page, dialogs }) => {
  await setup(page);
  eq(await headProfit(page), '利益 ¥66,850', '作る前の、利益の表示');
  await quoteNew(page);
  await tid(page, 'quote-toName').fill('架空商事株式会社');
  await quoteCell(page, 0, 'price').fill('987654');
  // 小計 ＝ 987,654 ＋ 30,000 × 5 ＝ 1,137,654 ／ 消費税 113,765.4 → 113,765 ／ 合計 1,251,419
  await until(() => quoteTotalsNow(page), (t) => t[0][1] === 1137654);
  eq(await quoteTotalsNow(page), [['小計（税抜）', 1137654], ['消費税（10%対象 ¥1,137,654）', 113765], ['合計（税込）', 1251419]], '直したあとの合計');
  eq(await headProfit(page), '利益 ¥66,850', '見積書の金額を変えたあとの、利益の表示');
  // 案件を使わない見積書も、1 件作る（見積書の入れ物に入る）
  await back(page);
  await tab(page, '見積書');
  await tid(page, 'quote-new').click();
  await tid(page, 'quote-new-blank').click();
  await page.waitForSelector('[data-testid="quote-editor"]');
  await tid(page, 'quote-line-add').click();
  await quoteCell(page, 0, 'name').fill('オプション一式');
  await quoteCell(page, 0, 'price').fill('12345');
  // 案件の複製: 見積書は、付いていかない
  await tab(page, '案件');
  await page.locator('.grid tbody tr', { hasText: '11/13' }).first().getByRole('button', { name: '複製', exact: true }).click();
  await openProject(page, 'ikyu（コピー）');
  await sheet(page, '見積書');
  eq(await tid(page, 'quote-card').count(), 0, '複製した案件の、見積書の数');
  await back(page);
  const openable = page.locator('.grid tbody tr').filter({ has: page.getByRole('button', { name: '開く', exact: true }) });
  eq([await openable.count(), await tid(page, 'home-quote-list').innerText()], [3, '見積書の一覧（2 件）'], '案件の一覧（案件 3 件。見積書の入れ物は、数えない）');
  // バックアップ → サンプルで上書き → 復元
  await tab(page, 'データ');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'バックアップを保存（JSON）' }).click()]);
  const file = await saved(dl);
  const json = JSON.parse(file.toString('utf8'));
  const own = json.projects.find((p) => p.name === 'ikyu'), box = json.projects.find((p) => p.id.startsWith('kkl-quote-box-'));
  eq([json.projects.length, own?.quotes.length, own?.quotes[0].toName, own?.quotes[0].lines[0].kind, own?.quotes[0].lines[1].unitPrice], [4, 1, '架空商事株式会社', 'heading', 987654], 'バックアップの中の、案件の見積書');
  eq([box?.name, box?.quotes.length, box?.quotes[0].lines[0].name, box?.quotes[0].lines[0].unitPrice], ['見積書（案件なし）', 1, 'オプション一式', 12345], 'バックアップの中の、案件を使わずに作った見積書');
  await page.getByRole('button', { name: 'サンプルデータを読み込む' }).click();
  await page.waitForSelector('text=案件一覧');
  eq(await tid(page, 'home-quote-list').innerText(), '見積書の一覧（0 件）', 'サンプルで上書きしたあとの、見積書の数');
  await tab(page, 'データ');
  await page.locator('input[type=file]').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: file });
  await page.waitForSelector('text=案件一覧');
  ok(dialogs.log.some((d) => d.type === 'confirm' && d.message.includes('バックアップ（案件 3 件）')), `復元の確認の窓（件数に、見積書の入れ物は数えない）: ${dialogs.log.map((d) => d.message.split('\n')[0]).join(' ／ ')}`);
  eq([await openable.count(), await tid(page, 'home-quote-list').innerText()], [3, '見積書の一覧（2 件）'], '復元したあとの、案件の一覧');
  await tid(page, 'home-quote-list').click();
  const cards = await tid(page, 'quote-card').evaluateAll((els) => els.map((el) => el.textContent.replace(/\s+/g, ' ')));
  ok(cards.length === 2 && cards.some((c) => c.includes('オプション一式') && c.includes('¥13,580（税込）')) && cards.some((c) => c.includes(HEAD_MAIN) && c.includes('架空商事株式会社 御中') && c.includes('¥1,251,419（税込）')), `復元したあとの、見積書の一覧: ${cards.join(' ／ ')}`);
  // 元の案件（「（コピー）」の付かないほう）を開く
  await tab(page, '案件');
  await page.locator('.grid tbody tr', { hasText: '11/13' }).filter({ hasNotText: 'コピー' }).getByRole('button', { name: '開く', exact: true }).click();
  await page.waitForSelector('.sheettabs');
  await sheet(page, '見積書');
  const card = (await tid(page, 'quote-card').innerText()).replace(/\s+/g, ' ');
  ok(card.includes('架空商事株式会社 御中') && card.includes('¥1,251,419（税込）'), `復元したあとの、案件の「見積書」のシート: ${card}`);
  eq(await headProfit(page), '利益 ¥66,850', '復元したあとの、利益の表示');
});

add('M7', 'いくつかの案件（会場・会期）を選ぶと、1 枚の見積書にまとめる。明細は、選んだ順に、会期と会場の見出しごとに並ぶ。納期の初めの値は、いちばん早い会期の初日。まとめた見積書は、選んだどの案件の「見積書」のシートにも出て、どちらから直しても、同じ 1 枚。明細が上限（50 行）を超えるときは、入りきらなかった行の数を知らせる。見積書を置いている案件を消すときは、見積書も消えることを、確認の窓で知らせる', async ({ page, dialogs }) => {
  await loadSample(page);
  await tid(page, 'home-quote-new').click();
  await page.waitForSelector('[data-testid="quote-new-panel"]');
  await quotePick(page, '12/5').check();                                                        // 1 つ目に、デモ（12/5〜12/6）
  await quotePick(page, '11/13').check();                                                       // 2 つ目に、ikyu（11/13〜11/17）
  eq(await tid(page, 'quote-new-from').innerText(), '選んだ案件で作る（2 件）', '選んだ数');
  await tid(page, 'quote-new-from').click();
  await page.waitForSelector('[data-testid="quote-editor"]');
  eq(await quoteOrder(page), [`■${HEAD_DEMO}`, '材料費（予算分）', '材料費（予備費）', '人件費（2026/12/05）', '人件費（2026/12/06）',
    `■${HEAD_MAIN}`, '材料費（予算分）', '材料費（予備費）', ...D.map((d) => `人件費（${slash(d)}）`)], '明細の並び（選んだ順に、見出しごと）');
  eq(await tid(page, 'quote-delivery').inputValue(), '2026-11-13', '納期（いちばん早い会期の初日）');
  // 人件費 ＝ 30,000 ×（2 日 ＋ 5 日）＝ 210,000 ／ 消費税 21,000 ／ 合計 231,000
  eq(await quoteTotalsNow(page), [['小計（税抜）', 210000], ['消費税（10%対象 ¥210,000）', 21000], ['合計（税込）', 231000]], '合計の欄');
  const pages = await quotePages(page);
  eq([pages.length, pages[0].filter((s) => s === HEAD_DEMO || s === HEAD_MAIN)], [1, [HEAD_DEMO, HEAD_MAIN]], '書面（1 ページ。見出しは、選んだ順）');
  // 置き場所は、1 つ目に選んだ案件。元にした案件は、2 件とも覚えている。見積書の入れ物は、作らない
  const stored = await until(() => appData(page), (d) => d.projects.some((p) => (p.quotes ?? []).length > 0));
  const holder = stored.projects.find((p) => (p.quotes ?? []).length > 0);
  eq([holder?.name, holder?.quotes[0].projectIds?.length, stored.projects.length], ['ikyu（デモ）', 2, 2], '保存したデータの中の、見積書の置き場所');
  // 一覧の呼び名は、見出しを「／」でつなぐ
  await tid(page, 'quote-back').click();
  eq(await tid(page, 'quote-card').locator('.qcard__title').allInnerTexts(), [`${HEAD_DEMO}／${HEAD_MAIN}`], '一覧の呼び名');
  // どちらの案件の「見積書」のシートにも出る。片方から直すと、もう片方から開いても、直っている
  await tab(page, '案件');
  await openProject(page);
  await sheet(page, '見積書');
  eq(await tid(page, 'quote-card').count(), 1, '2 つ目に選んだ案件の「見積書」のシート');
  await tid(page, 'quote-card').locator('.qcard__open').click();
  await tid(page, 'quote-toName').fill('架空商事株式会社');
  await back(page);
  await openProject(page, '12/5');
  await sheet(page, '見積書');
  eq(await tid(page, 'quote-card').locator('.qcard__sub').allInnerTexts().then((t) => t.map((s) => s.split('・')[0])), ['架空商事株式会社 御中'], '1 つ目に選んだ案件の「見積書」のシート（同じ 1 枚）');
  eq(await tid(page, 'home-quote-list').count(), 0, '案件を開いているあいだ、最初の画面の入口は出ない');
  await back(page);
  eq(await tid(page, 'home-quote-list').innerText(), '見積書の一覧（1 件）', '最初の画面の、見積書の数（まとめた見積書は、1 件）');
  // 明細が、上限（50 行）を超えるときは、黙って落とさずに、入りきらなかった行の数を知らせる
  // （ikyu の会期を、11/13〜1/5 の 54 日にする: 見出し 1 ＋ 材料費 2 ＋ 人件費 54 ＝ 57 行 → 7 行が、入りきらない）
  await openProject(page);
  await sheet(page, '基本情報');
  await kv(page, '終了日').fill('2027-01-05');
  await back(page);
  await tid(page, 'home-quote-new').click();
  await page.waitForSelector('[data-testid="quote-new-panel"]');
  await quotePick(page, '11/13').check();
  let n = dialogs.log.length;
  await tid(page, 'quote-new-from').click();
  await page.waitForSelector('[data-testid="quote-editor"]');
  const dropped = await until(() => dialogs.log[n], (d) => !!d);
  ok(dropped.type === 'alert' && dropped.message.includes('明細は、50 行までです。入りきらなかった 7 行は、入っていません'), `上限を超えたときの知らせ: ${dropped.message.replace(/\n/g, ' ')}`);
  eq(await page.locator('[data-testid="quote-lines"] tbody tr').count(), 50, '上限を超えたときの、表の行数');
  // 見積書を置いている案件を消すとき: 確認の窓で、見積書も消えることを知らせる（取りやめると、残る）
  await tab(page, '案件');
  n = dialogs.log.length;
  dialogs.confirm = false;
  await page.locator('.grid tbody tr', { hasText: '11/13' }).first().locator('button[title="削除"]').click();
  const ask = await until(() => dialogs.log[n], (d) => !!d);
  ok(ask.type === 'confirm' && ask.message.includes('この案件に置いている見積書 1 件も、一緒に消えます'), `見積書を置いている案件の、削除の確認の窓: ${ask.message.replace(/\n/g, ' ')}`);
  eq(await tid(page, 'home-quote-list').innerText(), '見積書の一覧（2 件）', '取りやめたあとの、見積書の数');
  dialogs.confirm = true;
});

// ══ Version 7.1: 販促物の控え（POP・バナーとの紐付け）・長押しでの連続変更 ══
/** 架空の販促物（縦長の紙面。1240×1754px）。実際の販促物は、検査に使わない */
const posterPng = async (page, label, color) => Buffer.from(await page.evaluate(({ label, color }) => {
  const c = document.createElement('canvas'); c.width = 1240; c.height = 1754;
  const x = c.getContext('2d');
  x.fillStyle = color; x.fillRect(0, 0, c.width, c.height);
  x.fillStyle = '#fff'; x.fillRect(80, 80, c.width - 160, 700);
  x.fillStyle = '#222'; x.font = 'bold 150px sans-serif'; x.fillText(label, 140, 480);
  x.font = '70px sans-serif'; for (let i = 0; i < 8; i++) x.fillText(`sample ${i}`, 140, 950 + i * 95);
  return c.toDataURL('image/png').split(',')[1];
}, { label, color }), 'base64');
/** 写真のように、縮みにくい画像（乱数の模様。900×1200px の JPEG）。seed ごとに、違う画像になる */
const noiseJpeg = async (page, seed) => Buffer.from(await page.evaluate((seed) => {
  let a = seed >>> 0;
  const rnd = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const c = document.createElement('canvas'); c.width = 900; c.height = 1200;
  const x = c.getContext('2d');
  const d = x.createImageData(c.width, c.height);
  for (let i = 0; i < d.data.length; i += 4) { d.data[i] = rnd() * 255; d.data[i + 1] = rnd() * 255; d.data[i + 2] = rnd() * 255; d.data[i + 3] = 255; }
  x.putImageData(d, 0, 0);
  return c.toDataURL('image/jpeg', 0.92).split(',')[1];
}, seed), 'base64');
/** 「販促物」の欄で、プレビュー画像を選ぶ（ファイルを選ぶ画面を通す） */
async function pickThumb(page, file) {
  const btn = tid(page, 'promo-pick');
  await center(btn);
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), btn.click()]);
  await fc.setFiles(file);
}
const sizeOfImages = (images) => Object.values(images ?? {}).reduce((n, i) => n + i.src.length, 0);
/** 保存（この端末の保存領域への書き込み）の回数を数え始める */
const countSaves = (page) => page.evaluate(() => {
  window.__saves = 0;
  const orig = Storage.prototype.setItem;
  Storage.prototype.setItem = function setItem(k, v) { if (k === 'kkl_workshop_v1') window.__saves += 1; return orig.call(this, k, v); };
});
const savesOf = (page) => page.evaluate(() => window.__saves);

add('W1', 'POP・バナーに、販促物の控え（名称・版・印刷サイズ・原本の場所・設置メモ・プレビュー画像）を付けられる。画像は、小さくして、案件に保存する。控えを書いても、図・版・備品の数・収支は、変わらない。続けて打った文字は、「元に戻す」1 回で戻る。原本の場所は、http・https のときだけ開ける。再読み込みしても、残る', async ({ page, dialogs }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const pid = (await appData(page)).projects.find((x) => x.name === 'ikyu').id;
  const proj = async () => (await appData(page)).projects.find((x) => x.id === pid);
  const p0 = await proj(), profit0 = await headProfit(page);
  const counts = () => page.locator('[data-testid^="count-"]').allInnerTexts();
  const c0 = await counts();
  const pop = p0.layout.items.find((i) => i.partTypeId === 'pt-pop-l');
  const mine = async () => (await proj()).layout.items.find((i) => i.id === pop.id);
  ok(pop && !pop.promo && !p0.promoImages, '前提: サンプルの POP に、控えは無い');
  // 先に、図を出力しておく（出力済みの版。控えを書いても、次の版に進まないことを見る）
  const png0 = await exportPng(page);
  const v0 = (await proj()).layout.version;
  eq(await versionStatus(page), 'issued', '前提: 出力済みの版');
  const selectPop = async () => { await showFigure(page); await sleep(250); await tapCm(page, pop.x + 10, pop.y + 10); await bar(page).waitFor(); };
  // POP を選ぶ → 下の帯に「販促物」。押すと、図の下の「販促物」の欄へ
  await selectPop();
  eq(await bar(page).locator('[data-testid="bar-promo"]').count(), 1, 'POP を選ぶと、下の帯に「販促物」が出る');
  await tapBar(page, 'bar-promo');
  await sleep(300);
  ok(await tid(page, 'promo').evaluate((el) => el.open), '「販促物」の欄が、開いていない');
  eq(await tid(page, 'promo-now').innerText(), '未設定', '初めは、未設定');
  const top = (await tid(page, 'promo').boundingBox()).y;
  ok(top >= 0 && top < page.viewportSize().height * 0.7, `帯の「販促物」を押しても、欄が、画面に出ない（上端 ${Math.round(top)}）`);
  // プレビュー画像: 小さい JPEG にして、案件の promoImages に入る（図に置く画像 images とは、別）
  await pickThumb(page, { name: 'poster.png', mimeType: 'image/png', buffer: await posterPng(page, 'POP A', '#2f6fb5') });
  const img = (await until(mine, (i) => !!i.promo?.img, 8000)).promo?.img;
  ok(img, 'プレビュー画像を選んでも、控えに入らない');
  const th = (await proj()).promoImages?.[img];
  ok(th && th.src.startsWith('data:image/jpeg;base64,') && th.src.length <= 30000 && Math.max(th.w, th.h) <= 400, `プレビュー画像が、小さくなっていない（${th?.src.slice(0, 22)}… ${th?.src.length} 文字・${th?.w}×${th?.h}）`);
  ok(near(th.w / th.h, 1240 / 1754, 0.02), `プレビュー画像の縦横比が、元の画像と違う（${th.w}×${th.h}）`);
  eq(Object.keys((await proj()).images ?? {}).length, 0, 'プレビュー画像は、図に置く画像（images）には、入らない');
  eq(await tid(page, 'promo-img').getAttribute('src'), th.src, '欄に、プレビュー画像が出る');
  // 文字の項目
  const want = { name: '体験メニュー ポスター', ver: 'v2', size: 'A1', url: 'https://example.com/print/poster-a1.pdf', memo: '入口の右・目線の高さ', img };
  for (const k of ['name', 'ver', 'size', 'url']) await tid(page, `promo-${k}`).fill(want[k]);
  // 設置メモは、1 文字ずつ打つ（続けて打った分は、「元に戻す」の 1 回にまとまる）
  await tid(page, 'promo-memo').pressSequentially(want.memo);
  eq((await until(mine, (i) => i.promo?.memo === want.memo)).promo, want, '控えの内容（保存されたもの）');
  eq(await tid(page, 'promo-now').innerText(), '体験メニュー ポスター（v2）', '欄の見出し（名称と版）');
  await undoTap(page);
  const afterUndo = await until(mine, (i) => i.promo?.memo === undefined);
  eq(afterUndo.promo, { name: want.name, ver: want.ver, size: want.size, url: want.url, img }, '「元に戻す」1 回で、打った設置メモが、まとめて戻る（1 文字ずつでは、ない）');
  await selectPop();
  await tapBar(page, 'bar-promo');
  await sleep(250);
  await tid(page, 'promo-memo').fill(want.memo);
  eq((await until(mine, (i) => i.promo?.memo === want.memo)).promo, want, '設置メモを入れ直したあとの控え');
  // 欄を離れたら、「元に戻す」にまとめるのを、そこで区切る（同じ欄に戻って打ち足した分は、別の 1 回になる）
  const ver = tid(page, 'promo-ver');
  await ver.press('End');
  await ver.pressSequentially('x');
  await until(mine, (i) => i.promo?.ver === 'v2x');
  await ver.blur();
  await ver.press('End');
  await ver.pressSequentially('y');
  eq((await until(mine, (i) => i.promo?.ver === 'v2xy')).promo?.ver, 'v2xy', '前提: 欄を離れてから、同じ欄に、打ち足した');
  await undoTap(page);
  eq((await until(mine, (i) => i.promo?.ver !== 'v2xy')).promo?.ver, 'v2x', '「元に戻す」1 回で、欄を離れてから打ち足した分だけが、戻る');
  await undoTap(page);
  eq((await until(mine, (i) => i.promo?.ver === 'v2')).promo, want, 'もう 1 回で、欄を離れる前に打った分が、戻る');
  await selectPop();
  await tapBar(page, 'bar-promo');
  await sleep(250);
  // 図・版・備品の数・収支は、変わらない
  eq([(await proj()).layout.version, await versionStatus(page)], [v0, 'issued'], '控えを書いても、出力済みの版は、そのまま（次の版に進まない）');
  eq(await counts(), c0, '控えは、備品の数に入らない');
  eq(await headProfit(page), profit0, '控えは、収支に入らない');
  ok(same({ ...(await mine()), promo: undefined }, { ...pop, promo: undefined }), '控えのほかは、そのパーツの何も変わらない（位置・向き・表示名）');
  // 原本の場所: http・https のときだけ、開ける（新しいタブ。開いた先から、この画面を操作できない指定）
  const open = tid(page, 'promo-open');
  eq([await open.getAttribute('href'), await open.getAttribute('target'), await open.getAttribute('rel')], [want.url, '_blank', 'noopener noreferrer'], '「原本を開く」の行き先');
  await tid(page, 'promo-url').fill('javascript:alert(1)');
  await until(mine, (i) => i.promo?.url === 'javascript:alert(1)');
  eq([await open.count(), await tid(page, 'promo-url-warn').count()], [0, 1], 'http・https でない場所は、開けない（案内を出す）');
  await tid(page, 'promo-url').fill(want.url);
  await until(mine, (i) => i.promo?.url === want.url);
  eq(await overflowX(page), 0, '「販促物」の欄を開いても、ページは横にはみ出さない');
  ok((await smallInputs(page)).length === 0, `文字が 16px 未満の入力欄がある（iPhone で、画面が自動で拡大する）: ${(await smallInputs(page)).join(', ')}`);
  // 再読み込みしても、残る。図（PNG）は、控えを書く前と、1 バイトも変わらない（一覧を開いて、図の上に番号を出していても、出力には入らない）
  await page.reload();
  await openProject(page);
  await sheet(page, 'レイアウト');
  eq((await mine()).promo, want, '再読み込みしたあとの控え');
  eq((await proj()).promoImages, { [img]: th }, '再読み込みしたあとの、プレビュー画像');
  await tapOn(page, tid(page, 'promo-list').locator('summary'));
  eq(await until(() => figure(page).locator('[data-badge]').count(), (n) => n === 1), 1, '一覧を開くと、図の上に、番号が出る');
  const png1 = await exportPng(page);
  ok(png1.equals(png0), `図（PNG）が、控えを書く前と違う（${png0.length} → ${png1.length} バイト）`);
  eq([(await proj()).layout.version, await versionStatus(page)], [v0, 'issued'], '出力し直しても、同じ版');
  await selectPop();
  await tapBar(page, 'bar-promo');
  await sleep(250);
  eq([await tid(page, 'promo-img').getAttribute('src'), await tid(page, 'promo-name').inputValue(), await tid(page, 'promo-memo').inputValue()], [th.src, want.name, want.memo], '再読み込みしたあとの、欄の内容');
  ok(await bar(page).locator('[data-testid="bar-promo"] img').count() === 1, '下の帯の「販促物」に、小さい画像が出る');
  // 図を変えて（次の版・未出力）、控えを書き、その版を出力したあとで、「元に戻す」: 控えだけを戻すときは、図が変わらないので、版は、そのまま（次の版に進まない）。
  // 続けて、図の変更（移動）を戻すと、これまでどおり、その図を出力したときの版（初めの版）に戻る
  await tapBar(page, 'bar-right');
  eq((await until(proj, (x) => x.layout.version === v0 + 1)).layout.items.find((i) => i.id === pop.id).x, pop.x + 5, '前提: 図を変えると、次の版になる（未出力）');
  await tid(page, 'promo-memo').fill('出口の左');
  await until(mine, (i) => i.promo?.memo === '出口の左');
  await exportPng(page);
  eq([(await proj()).layout.version, await versionStatus(page)], [v0 + 1, 'issued'], '前提: 次の版を、出力した');
  await undoTap(page);
  eq((await until(mine, (i) => i.promo?.memo === want.memo)).x, pop.x + 5, '出力のあとの「元に戻す」で、控えだけが戻る（位置は、そのまま）');
  eq([(await proj()).layout.version, await versionStatus(page)], [v0 + 1, 'issued'], '控えだけを戻しても、出力済みの版は、そのまま（次の版に進まない）');
  await undoTap(page);
  eq((await until(mine, (i) => i.x === pop.x)).promo, want, '続けて、移動を戻す（控えは、そのまま）');
  eq([(await proj()).layout.version, await versionStatus(page)], [v0, 'issued'], '図を戻したときは、これまでどおり、その図を出力したときの版に戻る');
  ok((await exportPng(page)).equals(png0), '戻した図（PNG）は、初めに出力した図と同じ');
  // レイアウトのファイルには、控えは入らない。読み込むと、パーツが入れ替わって、控えも消えるので、確認の窓で、先に知らせる（取りやめれば、残る）。
  // 読み込んだあとも、「元に戻す」で、控え・プレビュー画像ごと戻る
  const [dl] = await Promise.all([page.waitForEvent('download'), tid(page, 'file-export').click()]);
  const fileText = (await saved(dl)).toString('utf8');
  ok(!/体験メニュー|example\.com|入口の右|promo/.test(fileText), 'レイアウトのファイルに、販促物の控えが入っている');
  const importFile = () => tid(page, 'file-input').setInputFiles({ name: 'layout.json', mimeType: 'application/json', buffer: Buffer.from(fileText) });
  let n = dialogs.log.length;
  dialogs.confirm = false;
  await importFile();
  const ask = await until(() => dialogs.log[n], (d) => !!d);
  ok(ask?.type === 'confirm' && ask.message.includes('いまのパーツに控えた販促物（1 件。プレビュー画像を含む）は、パーツと一緒に消えます'), `読み込む前の確認に、控えが消えることが出ない: ${ask?.message.replace(/\n/g, ' ')}`);
  await sleep(300);
  eq([(await mine()).promo, Object.keys((await proj()).promoImages ?? {})], [want, [img]], '取りやめたときは、控えも、画像も、そのまま');
  dialogs.confirm = true;
  await importFile();
  const gone = await until(proj, (x) => !x.promoImages);
  eq([gone.layout.items.filter((i) => i.promo).length, gone.promoImages], [0, undefined], '読み込んだあとは、控えも、プレビュー画像も、無い（ファイルには、入っていない）');
  await undoTap(page);
  const restored = await until(proj, (x) => !!x.promoImages);
  eq([restored.layout.items.find((i) => i.id === pop.id)?.promo, restored.promoImages], [want, { [img]: th }], '「元に戻す」で、控えも、プレビュー画像も、戻る');
  // 控えの無い図では、確認の窓に、控えのことは出さない
  await selectPop();
  await tapBar(page, 'bar-promo');
  await sleep(250);
  await tid(page, 'promo-clear').click();
  await until(proj, (x) => !x.promoImages);
  n = dialogs.log.length;
  dialogs.confirm = false;
  await importFile();
  const plain = await until(() => dialogs.log[n], (d) => !!d);
  ok(plain?.type === 'confirm' && !plain.message.includes('販促物'), `控えの無い図の、読み込む前の確認: ${plain?.message.replace(/\n/g, ' ')}`);
  dialogs.confirm = true;
}, phone);

add('W2', '販促物の一覧: 控えのあるパーツと、未設定のバナー・POP が並び、行を押すと、図の上で、そのパーツが選ばれる。一覧を開いている間だけ、図の上に、同じ番号が出る。過去の販促物から選んで、写せる（設置メモは、写さない）。パーツの複製・案件の複製に、控えと画像が引き継がれる（複製を直しても、元は変わらない）。使わなくなった画像は、案件から外れ、「元に戻す」で戻る', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const pid = (await appData(page)).projects.find((x) => x.name === 'ikyu').id;
  const proj = async () => (await appData(page)).projects.find((x) => x.id === pid);
  const p0 = await proj();
  const isPromoPart = (i) => ['pt-pop-l', 'pt-pop-s', 'pt-banner'].includes(i.partTypeId);
  const slots = p0.layout.items.filter(isPromoPart);
  eq(slots.length, 7, '前提: サンプルの図の、バナー・POP の数');
  const rows = tid(page, 'promo-row');
  const badges = () => figure(page).locator('[data-badge]').allTextContents();
  const promoOfItem = async (id) => (await proj()).layout.items.find((i) => i.id === id)?.promo;
  eq(await tid(page, 'promo-count').innerText(), '0 件・未設定 7', '初めの、一覧の見出し');
  eq(await figure(page).locator('[data-badge]').count(), 0, '一覧を閉じている間は、図の上に、番号を出さない');
  await tapOn(page, tid(page, 'promo-list').locator('summary'));
  eq(await until(() => rows.count(), (n) => n === 7), 7, '一覧の行の数（未設定のバナー・POP も並ぶ）');
  // 1 行目（POP）を押す → 図が見える所まで戻り、そのパーツが選ばれて、「販促物」の欄が開く
  await tapOn(page, rows.nth(0));
  await bar(page).waitFor();
  await sleep(300);
  const fig = await figure(page).boundingBox();
  ok(fig.y < page.viewportSize().height * 0.6 && fig.y + fig.height > 100, `行を押しても、図が、画面に出ない（図の上端 ${Math.round(fig.y)}）`);
  ok((await selPanel(page).innerText()).includes('選択中のパーツ'), '行を押しても、パーツが選ばれない');
  ok(await tid(page, 'promo').evaluate((el) => el.open), '行を押しても、「販促物」の欄が開かない');
  await pickThumb(page, { name: 'a.png', mimeType: 'image/png', buffer: await posterPng(page, 'POP A', '#2f6fb5') });
  const first = slots[0];
  const img = (await until(() => promoOfItem(first.id), (q) => !!q?.img, 8000))?.img;
  ok(img, '1 行目のパーツに、画像が入らない（行の順は、置いた順のはず）');
  await tid(page, 'promo-name').fill('体験メニュー ポスター');
  await tid(page, 'promo-ver').fill('v2');
  await tid(page, 'promo-size').fill('A1');
  await tid(page, 'promo-memo').fill('入口の右');
  await until(() => promoOfItem(first.id), (q) => q?.memo === '入口の右');
  eq(await until(() => tid(page, 'promo-count').innerText(), (t) => t.startsWith('1 件')), '1 件・未設定 6', '控えを書いたあとの、一覧の見出し');
  eq(await badges(), ['1'], '図の上の番号（一覧と同じ番号）');
  ok((await rows.nth(0).innerText()).replace(/\s+/g, ' ').includes('体験メニュー ポスター（v2）'), `一覧の行に、名称と版が出ない（${(await rows.nth(0).innerText()).replace(/\s+/g, ' ')}）`);
  eq(await rows.nth(0).locator('img').count(), 1, '一覧の行に、プレビュー画像が出る');
  // 過去の販促物から選ぶ（3 行目のパーツへ）: 名称・版・印刷サイズ・画像を写す。設置メモは、写さない
  await tapOn(page, rows.nth(2));
  await sleep(300);
  await tapBar(page, 'bar-promo');
  await sleep(250);
  await tapOn(page, tid(page, 'promo-book-toggle'));
  eq(await until(() => tid(page, 'promo-book-item').count(), (n) => n === 1), 1, '過去の販促物の数（同じ内容は、1 件）');
  await tapOn(page, tid(page, 'promo-book-item').first());
  const third = slots[2];
  eq(await until(() => promoOfItem(third.id), (q) => !!q?.img), { name: '体験メニュー ポスター', ver: 'v2', size: 'A1', img }, '写した控え（設置メモは、写さない）');
  eq(Object.keys((await proj()).promoImages), [img], '同じ画像は、1 枚だけ持つ');
  eq(await tid(page, 'promo-book').count(), 0, '写したら、過去の販促物の欄は、閉じる');
  // パーツの複製: 控えも、引き継ぐ
  const n0 = (await proj()).layout.items.length;
  await tapBar(page, 'bar-duplicate');
  const p2 = await until(proj, (x) => x.layout.items.length === n0 + 1);
  const copy = p2.layout.items.find((i) => !p0.layout.items.some((o) => o.id === i.id));
  eq(copy?.promo, { name: '体験メニュー ポスター', ver: 'v2', size: 'A1', img }, '複製したパーツの控え');
  eq(await until(() => tid(page, 'promo-count').innerText(), (t) => t.startsWith('3 件')), '3 件・未設定 5', '複製したあとの、一覧の見出し');
  eq((await badges()).sort(), ['1', '2', '3'], '図の上の番号（3 つ）');
  await tapOn(page, tid(page, 'promo-list').locator('summary'));
  eq(await until(() => figure(page).locator('[data-badge]').count(), (n) => n === 0), 0, '一覧を閉じると、図の上の番号は、消える');
  // 控えのあるパーツを、すべて消す → 使わなくなった画像は、案件から外れる。「元に戻す」で、画像ごと戻る
  await tapBar(page, 'bar-delete');                                          // 複製（選ばれている）
  await until(proj, (x) => x.layout.items.length === n0);
  await tapOn(page, tid(page, 'promo-list').locator('summary'));
  for (const id of [third.id, first.id]) {
    const k = (await proj()).layout.items.filter((i) => isPromoPart(i) || i.promo).findIndex((i) => i.id === id);
    await tapOn(page, rows.nth(k));
    await bar(page).waitFor();
    await sleep(250);
    await tapBar(page, 'bar-delete');
    await until(proj, (x) => !x.layout.items.some((i) => i.id === id));
  }
  const p3 = await until(proj, (x) => !x.promoImages);
  eq([p3.promoImages, p3.layout.items.length], [undefined, n0 - 2], '控えのあるパーツを消すと、使わなくなった画像は、案件から外れる');
  await undoTap(page);
  const p4 = await until(proj, (x) => x.layout.items.some((i) => i.id === first.id));
  eq([p4.layout.items.find((i) => i.id === first.id).promo?.img, Object.keys(p4.promoImages ?? {})], [img, [img]], '「元に戻す」で、控えも、画像も戻る');
  // 案件の複製: 控えと画像を、引き継ぐ。複製を直しても、元の案件は、変わらない
  await back(page);
  await page.locator('[data-testid="project-card"]', { hasText: '11/13' }).first().getByRole('button', { name: '複製' }).click();
  const copied = await until(async () => (await appData(page)).projects.find((x) => x.name === 'ikyu（コピー）'), (x) => !!x);
  ok(copied, '案件を複製できない');
  eq([copied.layout.items.find((i) => i.id === first.id)?.promo, copied.promoImages], [p4.layout.items.find((i) => i.id === first.id).promo, p4.promoImages], '複製した案件の、控えと画像');
  await openProject(page, 'ikyu（コピー）');
  await sheet(page, 'レイアウト');
  await tapOn(page, tid(page, 'promo-list').locator('summary'));
  await tapOn(page, rows.nth(0));
  await bar(page).waitFor();
  await sleep(250);
  await tapBar(page, 'bar-promo');
  await sleep(250);
  await tid(page, 'promo-ver').fill('v3');
  const after = await until(async () => (await appData(page)).projects, (ps) => ps.find((x) => x.id === copied.id)?.layout.items.find((i) => i.id === first.id)?.promo?.ver === 'v3');
  eq([after.find((x) => x.id === copied.id).layout.items.find((i) => i.id === first.id).promo.ver, after.find((x) => x.id === pid).layout.items.find((i) => i.id === first.id).promo.ver], ['v3', 'v2'], '複製した案件の控えを直しても、元の案件の控えは、変わらない');
}, phone);

add('W3', 'プレビュー画像は、縮みにくい画像（写真）でも、1 枚 30,000 字までに収まる。案件に持てる画像の合計には、上限がある（プレビュー画像だけで 240,000 字・図に置く画像と合わせて 400,000 字）。超えるときは、足さずに、知らせる（プレビュー画像を足すときも、図に画像を置くときも）。使わなくなった画像を外せば、また足せる', async ({ page, dialogs }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const pid = (await appData(page)).projects.find((x) => x.name === 'ikyu').id;
  const proj = async () => (await appData(page)).projects.find((x) => x.id === pid);
  const thumbCount = async () => Object.keys((await proj()).promoImages ?? {}).length;
  const lastDialog = () => dialogs.log[dialogs.log.length - 1]?.message ?? '';
  /** POP を 1 枚足して（足した POP が選ばれる）、プレビュー画像を選ぶ。入れば 'added'、断られたら 'full' */
  const addThumb = async (k) => {
    await tid(page, 'quick-part-pt-pop-s').click();
    await tid(page, 'promo-pick').waitFor();
    const n = dialogs.log.length, before = await thumbCount();
    await pickThumb(page, { name: `p${k}.jpg`, mimeType: 'image/jpeg', buffer: await noiseJpeg(page, 100 + k) });
    return until(async () => (dialogs.log.length > n ? 'full' : (await thumbCount()) > before ? 'added' : null), (v) => !!v, 10000);
  };
  /** 断られるまで、足す。断られたときの番号を返す */
  const fillUp = async (from) => {
    for (let k = from; k < from + 24; k++) {
      const r = await addThumb(k);
      if (r === 'full') return k;
      ok(r === 'added', `プレビュー画像を選んでも、入らない（${k} 枚目）`);
    }
    throw new Error('24 枚足しても、上限に達しない');
  };
  /** 一覧から、画像のある行を選んで、控えを消す（画像は、案件から外れる） */
  const clearOne = async () => {
    const list = tid(page, 'promo-list');
    if (!(await list.evaluate((el) => el.open))) await list.locator('summary').click();
    const had = await thumbCount();
    await tid(page, 'promo-row').filter({ has: page.locator('img') }).first().click();
    await tid(page, 'promo-clear').click();
    eq(await until(thumbCount, (c) => c === had - 1), had - 1, '控えを消すと、その画像は、案件から外れる');
  };
  // 1) プレビュー画像だけの上限（240,000 字）。縮みにくい画像でも、1 枚 30,000 字まで
  const k1 = await fillUp(0);
  let p = await proj();
  let thumbs = Object.values(p.promoImages ?? {});
  ok(thumbs.length >= 8 && thumbs.every((t) => t.src.startsWith('data:image/jpeg;base64,') && t.src.length <= 30000 && Math.max(t.w, t.h) <= 400), `プレビュー画像の大きさ（${thumbs.map((t) => `${t.w}×${t.h}:${t.src.length}`).join(' ')}）`);
  ok(sizeOfImages(p.promoImages) <= 240000 && sizeOfImages(p.promoImages) > 240000 - 30000, `プレビュー画像だけの上限（${sizeOfImages(p.promoImages)} 字・${thumbs.length} 枚）`);
  ok(lastDialog().includes('合計の大きさを超えます'), `断ったときの知らせ: ${lastDialog()}`);
  ok(!p.layout.items[p.layout.items.length - 1].promo, '断ったときは、そのパーツに、控えを作らない');
  eq(p.images, undefined, 'プレビュー画像は、図に置く画像（images）には、入らない');
  // 過去の販促物から選ぶ側: ほかの案件の販促物（この案件に無い画像）を写すと、上限を超えるとき → 画像を除いた内容（名称など）だけを写して、知らせる
  // （ほかの案件に、いま断られたのと同じ画像で、控えを作っておく。同じ画像なので、この案件には、入らない大きさ）
  const refused = { name: `p${k1}.jpg`, mimeType: 'image/jpeg', buffer: await noiseJpeg(page, 100 + k1) };
  await back(page);
  await openProject(page, 'ikyu（デモ）');
  await sheet(page, 'レイアウト');
  const demoId = (await appData(page)).projects.find((x) => x.name === 'ikyu（デモ）').id;
  const demo = async () => (await appData(page)).projects.find((x) => x.id === demoId);
  await tid(page, 'quick-part-pt-pop-s').click();
  await tid(page, 'promo-pick').waitFor();
  await pickThumb(page, refused);
  const far = Object.keys((await until(demo, (x) => Object.keys(x.promoImages ?? {}).length === 1, 10000)).promoImages ?? {})[0];
  ok(far && !(far in p.promoImages), '前提: ほかの案件に、この案件に無い画像の控えを作った');
  await tid(page, 'promo-name').fill('別の案件の販促物');
  await until(demo, (x) => x.layout.items.some((i) => i.promo?.name === '別の案件の販促物'));
  await back(page);
  await openProject(page);
  await sheet(page, 'レイアウト');
  await tid(page, 'quick-part-pt-pop-s').click();
  await tid(page, 'promo-pick').waitFor();
  const target = (await proj()).layout.items.at(-1).id;
  await tid(page, 'promo-book-toggle').click();
  const entry = tid(page, 'promo-book-item').filter({ hasText: '別の案件の販促物' });
  eq(await until(() => entry.count(), (c) => c === 1), 1, '過去の販促物に、ほかの案件の販促物が出る');
  let n = dialogs.log.length;
  await entry.click();
  const told = await until(() => dialogs.log[n], (d) => !!d);
  ok(told?.message.includes('合計の大きさを超えます') && told.message.includes('画像を除いた内容（名称など）だけを、写しました'), `上限を超えるものを写したときの知らせ: ${told?.message.replace(/\n/g, ' ')}`);
  p = await until(proj, (x) => !!x.layout.items.find((i) => i.id === target)?.promo);
  eq([p.layout.items.find((i) => i.id === target).promo, far in p.promoImages, sizeOfImages(p.promoImages) <= 240000], [{ name: '別の案件の販促物' }, false, true], '上限を超えるときは、画像を除いた内容だけを写す（画像は、入れない）');
  await tid(page, 'promo-clear').click();
  await until(proj, (x) => !x.layout.items.find((i) => i.id === target)?.promo);
  // 案件 1 件の大きさ（共有データでは、1 件 1MB まで）
  const bytes = new TextEncoder().encode(JSON.stringify(p)).length;
  ok(bytes < 500000, `プレビュー画像を上限まで足した案件の大きさ（${bytes} バイト）`);
  // 2) 控えを消して、2 枚まで減らす → 図に置く画像（フリーパーツ）を、6 枚置ける
  while ((await thumbCount()) > 2) await clearOne();
  const ENV_IMAGES = 6;
  for (let k = 0; k < ENV_IMAGES; k++) {
    await tid(page, 'image-input').setInputFiles({ name: `photo${k}.jpg`, mimeType: 'image/jpeg', buffer: await noiseJpeg(page, 10 + k) });
    await until(proj, (x) => Object.keys(x.images ?? {}).length === k + 1, 10000);
  }
  const imgs = sizeOfImages((await proj()).images);
  ok(imgs > 170000 && imgs <= 400000 - 60000, `前提: 図に置いた画像 ${ENV_IMAGES} 枚の大きさ（${imgs} 字。プレビュー画像だけの上限より先に、合わせた上限に当たる大きさ）`);
  // 3) 図に置く画像と合わせた上限（400,000 字）: プレビュー画像を足す側
  await fillUp(k1 + 1);
  p = await proj();
  thumbs = Object.values(p.promoImages);
  const total = sizeOfImages(p.promoImages) + imgs;
  ok(total <= 400000 && total > 400000 - 30000 && sizeOfImages(p.promoImages) < 240000 - 30000, `図に置く画像と合わせた上限（プレビュー ${sizeOfImages(p.promoImages)} 字・${thumbs.length} 枚 ＋ 図の画像 ${imgs} 字）`);
  ok(lastDialog().includes('合計の大きさを超えます'), `断ったときの知らせ: ${lastDialog()}`);
  eq(sizeOfImages(p.images), imgs, '図に置いた画像は、そのまま');
  // 4) 同じ上限: 図に画像を置く側（プレビュー画像の分も、数える）
  n = dialogs.log.length;
  await tid(page, 'image-input').setInputFiles({ name: 'more.jpg', mimeType: 'image/jpeg', buffer: await noiseJpeg(page, 77) });
  await until(() => dialogs.log.length, (c) => c > n, 10000);
  ok(lastDialog().includes('この案件に置ける画像の、合計の大きさを超えます'), `図に画像を置く側で、断ったときの知らせ: ${lastDialog()}`);
  eq(Object.keys((await proj()).images).length, ENV_IMAGES, '断ったときは、画像を置かない');
  // 5) 控えを 1 つ消す → また 1 枚足せる（足せたときは、知らせを出さない）
  await clearOne();
  n = dialogs.log.length;
  eq(await addThumb(900), 'added', '外したあとは、また足せる');
  eq(dialogs.log.length, n, '足せたときは、知らせを出さない');
  const end = await proj();
  ok(sizeOfImages(end.promoImages) + sizeOfImages(end.images) <= 400000, `終わりの、画像の合計（${sizeOfImages(end.promoImages) + sizeOfImages(end.images)} 字）`);
});

add('W4', '微調整の矢印（下の帯）を、押したままにすると、続けて動く。動いている間は、保存しない（離したときに、1 回だけ保存する）。「元に戻す」1 回で、押す前に戻る。短く押したときは、これまでどおり、1 回分だけ動く。途中で取り消されても（ページのスクロールに切り替わった など）、そこまでの分は残る', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await showFigure(page);
  const label = page.locator('svg.layout-svg tspan', { hasText: /^商談席1$/ });
  const select = async () => { await showFigure(page); await sleep(250); const lb = await label.boundingBox(); await page.touchscreen.tap(lb.x + lb.width / 2, lb.y + lb.height / 2); await bar(page).waitFor(); await sleep(250); };
  await select();
  await countSaves(page);
  const id = (await openLayout(page)).items.find((i) => i.label === '商談席1' || i.partTypeId === 'pt-nego').id;
  const xNow = async () => (await openLayout(page)).items.find((i) => i.id === id).x;
  const shownX = async () => (await posOf(page))?.[0];
  const x0 = await xNow();
  eq(await shownX(), x0, '前提: 選んだのは、商談席 1（「選択中」の欄の X）');
  const t = await touches(page);
  const at = async () => { const btn = bar(page).locator('[data-testid="bar-right"]'); await btn.evaluate((el) => el.scrollIntoView({ inline: 'center', block: 'nearest' })); await sleep(150); const b = await btn.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  // 短く押す: 1 回分（5cm）・保存も 1 回
  let p = await at();
  await page.touchscreen.tap(p.x, p.y);
  eq(await until(xNow, (x) => x === x0 + 5), x0 + 5, '短く押したとき（1 回分）');
  await sleep(300);
  eq([await xNow(), await savesOf(page)], [x0 + 5, 1], '短く押したあとは、それ以上、動かない（保存は 1 回）');
  // 押したまま: 続けて動く。動いている間は、保存しない。図と、「選択中」の欄の数値は、一緒に動く
  await t.raw('touchStart', [p]);
  await sleep(1100);
  const mid = await shownX();
  eq([await xNow(), await savesOf(page)], [x0 + 5, 1], '押している間は、保存しない');
  ok(mid >= x0 + 5 + 15, `押したままにしても、続けて動かない（「選択中」の欄の X ${x0 + 5} → ${mid}）`);
  await sleep(400);
  await t.raw('touchEnd', []);
  const x2 = await until(xNow, (x) => x > x0 + 5);
  ok(x2 >= mid && x2 > x0 + 5 + 25 && (x2 - x0) % 5 === 0, `離したあとの位置（${x0 + 5} → ${x2}。5cm ずつ）`);
  await sleep(500);
  eq([await xNow(), await savesOf(page), await shownX()], [x2, 2, x2], '離したあとは、動かない（保存は、長押しで 1 回だけ。離したときのクリックで、もう 1 回分は動かない）');
  // 「元に戻す」1 回で、長押しの前に戻る
  await undoTap(page);
  eq(await until(xNow, (x) => x === x0 + 5), x0 + 5, '「元に戻す」1 回で、長押しの前に戻る');
  // 途中で取り消された（指が動いて、ページのスクロールに切り替わった など）: そこまでの分は残り、それ以上は動かない
  await select();
  p = await at();
  await t.raw('touchStart', [p]);
  await sleep(1000);
  await t.raw('touchCancel', []);
  const x3 = await until(xNow, (x) => x > x0 + 5);
  ok(x3 > x0 + 5, `取り消されるまでに動いた分が、残っていない（${x3}）`);
  await sleep(600);
  eq(await xNow(), x3, '取り消されたあとは、動かない');
  // 続けて動いている間に、指が少しずれても（ページを送る向きに 40px ほど）、止まらない。ページも、送られない
  // （ずれた指で、ページを送り始めると、ブラウザが、その押下を取り消して、離していないのに、長押しが止まる）
  await select();
  p = await at();
  const scroll0 = await page.evaluate(() => window.scrollY);
  ok(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight - window.scrollY > 100), '前提: ページは、下へ送れる');
  await t.raw('touchStart', [p]);
  await sleep(900);
  const d1 = await shownX();
  ok(d1 > x3, `前提: 続けて動き始めている（${x3} → ${d1}）`);
  for (let k = 1; k <= 8; k++) { await t.raw('touchMove', [{ x: p.x + k, y: p.y - k * 5 }]); await sleep(30); }
  await sleep(700);
  const d2 = await shownX();
  ok(d2 >= d1 + 20, `指がずれたあとも、続けて動く（${d1} → ${d2}）`);
  eq(await page.evaluate(() => window.scrollY), scroll0, '続けて動いている間は、指がずれても、ページを送らない');
  await t.raw('touchEnd', []);
  const x4 = await until(xNow, (x) => x >= d2);
  ok(x4 >= d2, `ずれたあとに離しても、動いた分は、残る（${x4}）`);
  await sleep(400);
  // 続けて動き始める前（押してすぐ）に、なぞったときは、これまでどおり、ページを送れる（長押しには、ならない）
  p = await at();
  await t.raw('touchStart', [p]);
  for (let k = 1; k <= 8; k++) { await t.raw('touchMove', [{ x: p.x, y: p.y - k * 10 }]); await sleep(16); }
  await t.raw('touchEnd', []);
  await sleep(500);
  ok((await page.evaluate(() => window.scrollY)) !== scroll0, '押してすぐに、なぞったときは、ページを送れる');
  eq(await xNow(), x4, 'なぞって、ページを送ったときは、動かない');
  await select();
  // 図面の端まで行っても、止まるだけ（はみ出さない）
  const W = (await openLayout(page)).width;
  p = await at();
  await t.raw('touchStart', [p]);
  await until(shownX, (x) => x > x4 + 100, 4000);
  await t.raw('touchEnd', []);
  await sleep(400);
  const it = (await openLayout(page)).items.find((i) => i.id === id);
  ok(it.x > x4 + 100 && it.x <= W, `長く押したあとの位置（${it.x}。図面の幅 ${W}）`);
}, phone);

add('W5', 'PC（マウス）でも、周辺環境の大きさの「＋」・微調整の矢印を、押したままにすると、続けて変わる（数値の欄も、一緒に変わる）。離したときに、1 回だけ保存する。Ctrl+Z の 1 回で戻る。押したまま、ボタンの外へ出ると、そこで止まる。押している途中の、キーでの操作は、受けない。キーボードで押したときは、1 回分', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await layerTo(page, '周辺環境（雛形）');
  const shop = (await openLayout(page)).env.find((e) => e.kind === 'shop');
  const q = await screenOf(page, shop.x + shop.w / 2, shop.y + shop.h / 2);
  await page.mouse.click(q.x, q.y);
  await tid(page, 'sizer').waitFor();
  await countSaves(page);
  const me = async () => (await openLayout(page)).env.find((e) => e.id === shop.id);
  const plus = tid(page, 'size-w-plus');
  await plus.scrollIntoViewIfNeeded();
  const b = await plus.boundingBox();
  const c = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  // 短く押す: 1 回分
  await page.mouse.click(c.x, c.y);
  eq((await until(me, (e) => e.w === shop.w + 5)).w, shop.w + 5, '短く押したとき（1 回分）');
  eq(await savesOf(page), 1, '短く押したときの保存（1 回）');
  // 押したまま: 続けて変わる。数値の欄も、一緒に変わる。保存は、離したときに 1 回
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await sleep(1100);
  const field = Number(await selNum(page, 'w').inputValue());
  ok(field >= shop.w + 5 + 15, `押したままにしても、数値の欄が変わらない（幅 ${shop.w + 5} → ${field}）`);
  eq([(await me()).w, await savesOf(page)], [shop.w + 5, 1], '押している間は、保存しない');
  await page.mouse.up();
  const w2 = (await until(me, (e) => e.w > shop.w + 5)).w;
  ok(w2 >= field && (w2 - shop.w) % 5 === 0, `離したあとの幅（${w2}。5cm ずつ）`);
  await sleep(400);
  eq([(await me()).w, (await me()).x, (await me()).y, await savesOf(page)], [w2, shop.x, shop.y, 2], '離したあとは、変わらない（左上は、動かない。保存は、長押しで 1 回だけ）');
  // Ctrl+Z の 1 回で、長押しの前に戻る
  await page.locator('.editor').focus();
  await page.keyboard.press('Control+z');
  eq((await until(me, (e) => e.w === shop.w + 5)).w, shop.w + 5, 'Ctrl+Z の 1 回で、長押しの前に戻る');
  // 押したまま、ボタンの外へ出る → そこで止まる（そこまでの分は、残る）
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(200);
  const q2 = await screenOf(page, shop.x + shop.w / 2, shop.y + shop.h / 2);
  await page.mouse.click(q2.x, q2.y);
  await tid(page, 'sizer').waitFor();
  await plus.scrollIntoViewIfNeeded();
  const b2 = await plus.boundingBox();
  await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 2);
  await page.mouse.down();
  await sleep(900);
  await page.mouse.move(b2.x + b2.width / 2, b2.y - 220, { steps: 4 });
  const w3 = (await until(me, (e) => e.w > shop.w + 5)).w;
  await sleep(500);
  eq((await me()).w, w3, 'ボタンの外へ出たあとは、変わらない');
  await page.mouse.up();
  await sleep(300);
  eq((await me()).w, w3, '外で離しても、変わらない');
  // 微調整の矢印も、押したままで、続けて動く
  const right = selPanel(page).locator('[data-testid="nudge"] button[aria-label="右へ動かす"]');
  await right.scrollIntoViewIfNeeded();
  const rb = await right.boundingBox();
  await page.mouse.move(rb.x + rb.width / 2, rb.y + rb.height / 2);
  const s4 = await savesOf(page);
  await page.mouse.down();
  await sleep(1100);
  // 押している途中の、キーでの操作（Delete）は、受けない（選んでいるものは、消えない。保存も、起きない）
  await page.keyboard.press('Delete');
  await sleep(200);
  const shownX = Number(await selNum(page, 'x').inputValue());
  eq([!!(await me()), (await me())?.x, await savesOf(page)], [true, shop.x, s4], '押している途中に Delete を押しても、消えない・保存しない（続けて動かせる）');
  await page.mouse.up();
  const x4 = (await until(me, (e) => e.x > shop.x)).x;
  ok(shownX >= shop.x + 15 && x4 >= shownX && (x4 - shop.x) % 5 === 0, `矢印を押したままにしたあとの位置（X ${shop.x} → 欄 ${shownX} → ${x4}）`);
  await sleep(300);
  eq(await savesOf(page), s4 + 1, '矢印を押したままにしたときの保存（離したときの 1 回だけ）');
  // キーボード（Enter）で押したときは、1 回分
  await right.focus();
  await page.keyboard.press('Enter');
  eq((await until(me, (e) => e.x === x4 + 5)).x, x4 + 5, 'キーボードで押したとき（1 回分）');
  // 押したままにして、続けて動かしている途中に、ほかの変更（ここでは、レイアウトのファイルの読み込み）が確定したら、長押しの分は、確定せずに捨てる
  // （長押しの分は、押し始めたときの図に重ねたもの。あとから確定すると、読み込んだ図を、古い図で、上書きしてしまう）
  const [dl] = await Promise.all([page.waitForEvent('download'), tid(page, 'file-export').click()]);
  const file = JSON.parse((await saved(dl)).toString('utf8'));
  file.layout.notes = '読み込んだ図';
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(200);
  const now5 = await me(), notes5 = (await openLayout(page)).notes;
  const q5 = await screenOf(page, now5.x + now5.w / 2, now5.y + now5.h / 2);
  await page.mouse.click(q5.x, q5.y);
  await tid(page, 'sizer').waitFor();
  await right.scrollIntoViewIfNeeded();
  const rb5 = await right.boundingBox();
  await page.mouse.move(rb5.x + rb5.width / 2, rb5.y + rb5.height / 2);
  const s5 = await savesOf(page);
  await page.mouse.down();
  await sleep(1000);
  ok(Number(await selNum(page, 'x').inputValue()) >= now5.x + 15, '前提: 押したままで、続けて動いている');
  await tid(page, 'file-input').setInputFiles({ name: 'layout.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) });
  await until(async () => (await openLayout(page)).notes, (v) => v === '読み込んだ図', 8000);
  await sleep(500);
  eq((await openLayout(page)).notes, '読み込んだ図', '押している途中に読み込んだ図が、残っている（長押しの分で、上書きされない）');
  await page.mouse.up();
  await sleep(500);
  const after5 = await openLayout(page);
  eq([after5.notes, after5.env.find((e) => e.kind === 'shop')?.x, await savesOf(page)], ['読み込んだ図', now5.x, s5 + 1],
    '押している途中に、ほかの変更が確定したら、長押しの分は、捨てる（読み込んだ図は、そのまま。離しても、動かない・保存しない）');
  await page.locator('.editor').focus();
  await page.keyboard.press('Control+z');
  eq(await until(async () => (await openLayout(page)).notes, (v) => v !== '読み込んだ図', 8000), notes5, '「元に戻す」1 回で、読み込む前の図に戻る');
  eq((await me())?.x, now5.x, '戻した図の位置は、長押しの前のまま（長押しの分は、どこにも残っていない）');
});

// ── 会場の基本レイアウト・何から作るか（Version 7.3） ────────────────────────
// 会場ごとに「いつもの配置」を 1 件登録して、新しいレイアウトを、そこから始める。写しは、いつも別のもの（案件 ⇄ 基本レイアウトは、互いに変えない）
const newProjectOf = (after, before) => after.projects.find((p) => !before.projects.some((o) => o.id === p.id));
const venueWithoutBase = (v) => { const { base: _base, ...rest } = v; return rest; };
/** 会場を選んで、「何から作るか」の欄を開く（最初の画面から） */
async function openHow(page, nth = 0) {
  await tid(page, 'new-layout').click();
  await tid(page, 'new-layout-venue').nth(nth).click();
  await tid(page, 'new-layout-how').waitFor();
  return tid(page, 'new-layout-how');
}

add('K1', '会場の基本レイアウト（スマホの幅）: 案件のレイアウトの「この配置を会場の基本レイアウトに登録」で、いまの配置の写しが、会場に入る（販促物の控えは、入らない。会場の雛形・会場情報・案件は、変わらない）。新しいレイアウトの「何から作るか」に、サムネイルつきで出て、選ぶと、その配置から始まる新しい案件ができる（案件名・会期・コンテンツ・スタッフ配置は、引き継がない）。作った案件を変えても、基本レイアウト・元の案件は、変わらない', async ({ page, dialogs }) => {
  await loadSample(page);
  // 前提: 元の案件のパーツに、販促物の控えを 1 件、入れておく（基本レイアウトにも、新しい案件にも、入らないことを見る）
  await page.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('kkl_workshop_v1'));
    d.projects.find((p) => p.name === 'ikyu').layout.items[0].promo = { name: '冬の告知 POP', ver: 'V2' };
    localStorage.setItem('kkl_workshop_v1', JSON.stringify(d));
  });
  await page.reload();
  await page.waitForSelector('text=案件一覧');
  await openProject(page);
  await sheet(page, 'レイアウト');
  await page.waitForSelector('.pv svg.layout-svg');
  const d0 = await appData(page);
  const src = d0.projects.find((p) => p.name === 'ikyu');
  eq(src.layout.items[0].promo?.name, '冬の告知 POP', '前提: 元の案件に、販促物の控えがある');
  ok((await tid(page, 'base-hint').innerText()).includes('まだ登録されていません'), `登録の前の案内: ${await tid(page, 'base-hint').innerText()}`);
  ok((await tid(page, 'base-save').boundingBox()).height >= 40, '「この配置を会場の基本レイアウトに登録」が、指で押すには小さすぎます');
  // (1) 登録する（未登録のときは、確かめずに登録する）
  const n0 = dialogs.log.length;
  await tapOn(page, tid(page, 'base-save'));
  const d1 = await until(() => appData(page), (d) => !!d.venues[0].base);
  const base = d1.venues[0].base;
  ok(!!base, '登録しても、会場に、基本レイアウトが入らない');
  eq(dialogs.log.slice(n0).filter((d) => d.type === 'confirm').length, 0, '未登録のときは、確かめずに登録する');
  eq([base.layout.items.length, base.layout.env.length, base.layout.groups.length, base.layout.version], [src.layout.items.length, src.layout.env.length, src.layout.groups.length, 1], '基本レイアウトの中身（いまの配置の写し。版は V1 から）');
  ok(base.layout.items.every((i) => !('promo' in i)), '基本レイアウトに、販促物の控えが入っている');
  ok(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(base.savedAt), `登録した日時: ${base.savedAt}`);
  eq(JSON.stringify(venueWithoutBase(d1.venues[0])), JSON.stringify(d0.venues[0]), '会場の、ほかの項目（雛形・会場情報・会場費・別名・メモ）は、変わらない');
  eq(JSON.stringify(d1.projects), JSON.stringify(d0.projects), '登録しても、案件は、変わらない');
  ok((await until(() => tid(page, 'base-hint').innerText(), (t) => t.includes('登録済みです'))).includes(`パーツ ${src.layout.items.length} 個`), `登録したあとの案内: ${await tid(page, 'base-hint').innerText()}`);
  // (2) 新しいレイアウト → 会場を選ぶ → 何から作るか
  await back(page);
  const how = await openHow(page);
  await sleep(300);
  eq(await overflowX(page), 0, '何から作るかの欄は、横にはみ出さない');
  const fromBase = tid(page, 'new-layout-from-base');
  eq([await fromBase.isDisabled(), await fromBase.locator('svg').count()], [false, 1], '「基本レイアウトから作成」: 押せる・サムネイルが出る');
  ok((await fromBase.innerText()).includes('おすすめ') && (await fromBase.innerText()).includes(`パーツ ${src.layout.items.length} 個`), `「基本レイアウトから作成」の表示: ${(await fromBase.innerText()).replace(/\s+/g, ' ')}`);
  eq(await how.locator('.lsrc__card').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid'))), ['new-layout-from-base', 'new-layout-from-last', 'new-layout-from-template'], '選択肢の並び（基本レイアウト → 前回 → 会場の周辺環境だけ）');
  eq([await tid(page, 'new-layout-from-last').locator('svg').count(), await tid(page, 'new-layout-from-template').locator('svg').count()], [1, 1], '前回・周辺環境だけにも、サムネイルが出る');
  eq([await tid(page, 'new-layout-from-past').innerText(), await tid(page, 'new-layout-empty').innerText()], ['過去のレイアウトから選ぶ（2 件）', '白紙から作成'], '過去から選ぶ・白紙');
  for (const id of ['new-layout-from-base', 'new-layout-from-last', 'new-layout-from-template', 'new-layout-from-past', 'new-layout-empty', 'new-layout-back']) {
    ok((await tid(page, id).boundingBox()).height >= 40, `選択肢（${id}）が、指で押すには小さすぎます`);
  }
  ok((await tid(page, 'new-layout-how-hint').innerText()).includes('引き継ぎません'), '引き継がないものの案内が出る');
  // (3) 基本レイアウトから作成
  await center(fromBase);
  await fromBase.click();
  await page.waitForSelector('.pv svg.layout-svg');
  eq(await sheetOn(page), 'レイアウト', '基本レイアウトから作ったときに開くシート');
  const d2 = await until(() => appData(page), (d) => d.projects.length === d0.projects.length + 1);
  const made = newProjectOf(d2, d1);
  eq([made.name, made.startDate, made.endDate, made.memo, made.status, made.venueId, made.contents.length, made.assignments.length, made.otherCosts.length],
    ['', '', '', '', '計画中', d0.venues[0].id, 0, 0, 0], '新しい案件: 案件名・会期・メモ・コンテンツ・スタッフ配置・その他費用は、空から。会場は、選んだ会場');
  eq(['quotes', 'jcos', 'reportSync', 'actualsManual', 'promoImages'].filter((k) => k in made), [], '新しい案件に、見積書・JCOS の条件・日報の実績・販促物の画像は、無い');
  eq(JSON.stringify(made.layout.items), JSON.stringify(base.layout.items), '新しい案件のパーツは、基本レイアウトのとおり');
  eq([made.layout.env.length, made.layout.version, made.layout.issued.length], [base.layout.env.length, 1, 0], '新しい案件の周辺環境・版');
  ok(made.layout.items.every((i) => !('promo' in i)), '新しい案件に、販促物の控えが入っている');
  const tables = base.layout.items.filter((i) => d1.partTypes.find((t) => t.id === i.partTypeId)?.category === 'table').length;
  const drawn = await page.locator('.pv svg.layout-svg rect[fill="#e8c49c"]').count();
  ok(tables > 0 && drawn >= tables, `図に、基本レイアウトのテーブル（${tables} 台）が描かれている（描かれた数: ${drawn}）`);
  // (4) 作った案件を変えても、基本レイアウト・元の案件は、変わらない
  await tapOn(page, tid(page, 'quick-part-pt-table'));
  const d3 = await until(() => appData(page), (d) => d.projects.find((p) => p.id === made.id)?.layout.items.length === base.layout.items.length + 1);
  eq(d3.projects.find((p) => p.id === made.id).layout.items.length, base.layout.items.length + 1, '作った案件に、テーブルを足せる');
  eq(JSON.stringify(d3.venues[0].base), JSON.stringify(base), '作った案件を変えても、基本レイアウトは、変わらない');
  eq(JSON.stringify(d3.projects.find((p) => p.id === src.id)), JSON.stringify(src), '元の案件（販促物の控えを含む）も、変わらない');
}, phone);

add('K2', '基本レイアウトが登録済みのときは、置き換える前に、確かめる（キャンセルで、変わらない）。置き換えても、作ってある案件は、変わらない。会場の画面に、基本レイアウト（サムネイル・登録の状態）が出て、解除できる（解除しても、案件・雛形は、変わらない）。未登録に戻ると、「基本レイアウトから作成」は、押せない', async ({ page, dialogs }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const d0 = await appData(page);
  await tid(page, 'base-save').click();
  const d1 = await until(() => appData(page), (d) => !!d.venues[0].base);
  const base1 = d1.venues[0].base;
  // 基本レイアウトから、案件を 1 件作る（あとで、置き換えても変わらないことを見る）
  await back(page);
  await openHow(page);
  await tid(page, 'new-layout-from-base').click();
  await page.waitForSelector('.pv svg.layout-svg');
  const d2 = await until(() => appData(page), (d) => d.projects.length === d0.projects.length + 1);
  const made = newProjectOf(d2, d1);
  // 作った案件で、テーブルを 1 台足してから、登録し直す
  await tid(page, 'quick-part-pt-table').click();
  const d3 = await until(() => appData(page), (d) => d.projects.find((p) => p.id === made.id)?.layout.items.length === base1.layout.items.length + 1);
  ok((await tid(page, 'base-hint').innerText()).includes('登録済みです'), `登録済みの案内: ${await tid(page, 'base-hint').innerText()}`);
  // キャンセル: 変わらない
  dialogs.confirm = false;
  let n = dialogs.log.length;
  await tid(page, 'base-save').click();
  await until(() => dialogs.log.length > n);
  await sleep(300);
  const asked = dialogs.log.slice(n).find((d) => d.type === 'confirm')?.message ?? '';
  ok(asked.includes('基本レイアウトが登録済みです') && asked.includes('置き換えますか') && asked.includes(`パーツ ${base1.layout.items.length + 1} 個`), `置き換える前の確認: ${asked}`);
  eq(JSON.stringify((await appData(page)).venues[0].base), JSON.stringify(base1), 'キャンセルすると、基本レイアウトは、変わらない');
  // OK: 置き換わる。作ってある案件（元の案件・作った案件）は、変わらない
  dialogs.confirm = true;
  await tid(page, 'base-save').click();
  const d4 = await until(() => appData(page), (d) => d.venues[0].base.layout.items.length === base1.layout.items.length + 1);
  eq(d4.venues[0].base.layout.items.length, base1.layout.items.length + 1, 'OK で、いまの配置に置き換わる');
  eq(JSON.stringify(d4.projects), JSON.stringify(d3.projects), '基本レイアウトを置き換えても、作ってある案件は、変わらない');
  eq(JSON.stringify(venueWithoutBase(d4.venues[0])), JSON.stringify(d0.venues[0]), '会場の、ほかの項目は、変わらない');
  // 会場の画面: 一覧に「登録済み」、編集の欄に、サムネイルと登録の状態
  await back(page);
  await tab(page, '会場');
  const row = page.locator('.grid tbody tr').first();   // 1 行目＝サンプルの会場（会場名は、入力欄の中なので、文字では探さない）
  ok((await row.innerText()).includes(`登録済み（パーツ ${base1.layout.items.length + 1}）`), `会場の一覧の「基本レイアウト」の列: ${(await row.innerText()).replace(/\s+/g, ' ')}`);
  await row.getByRole('button', { name: '雛形を編集' }).click();
  await tid(page, 'venue-base').waitFor();
  eq([await tid(page, 'venue-base').locator('svg').count(), (await tid(page, 'venue-base-state').innerText()).startsWith('登録済み（')], [1, true], '会場の編集の欄: 基本レイアウトのサムネイルと、登録の状態');
  // 解除: 確かめてから、消す。案件・雛形・会場情報は、変わらない
  n = dialogs.log.length;
  await tid(page, 'venue-base-remove').click();
  const d5 = await until(() => appData(page), (d) => !d.venues[0].base);
  ok(dialogs.log.slice(n).some((d) => d.type === 'confirm' && d.message.includes('登録を、解除します')), '解除の前に、確かめる');
  eq(['base' in d5.venues[0], JSON.stringify(d5.venues[0]), JSON.stringify(d5.projects)], [false, JSON.stringify(d0.venues[0]), JSON.stringify(d4.projects)], '解除したあと: 会場は、登録の前と同じ・案件は、変わらない');
  ok((await tid(page, 'venue-base-state').innerText()).includes('まだ登録されていません'), '解除したあとの、会場の編集の欄');
  // 未登録に戻ると、「基本レイアウトから作成」は、押せない（登録のしかたを、添える）。ほかの選択肢は、使える
  await row.locator('[data-testid="venue-row-new-layout"]').click();
  await tid(page, 'new-layout-how').waitFor();
  eq([await tid(page, 'new-layout-from-base').isDisabled(), await tid(page, 'new-layout-from-base').locator('svg').count()], [true, 0], '未登録のとき: 「基本レイアウトから作成」は、押せない（サムネイルも無い）');
  ok((await tid(page, 'new-layout-from-base').innerText()).includes('まだ登録されていません'), '未登録のときの案内');
  eq(await tid(page, 'new-layout-from-last').isDisabled(), false, '前回のレイアウトからは、作れる');
});

add('K3', '何から作るか（スマホの幅）: 「前回」は、会期の初日がいちばん新しい案件。「過去のレイアウトから選ぶ」で、この会場のレイアウトが、サムネイルつきで並び、選んだ図の写しで、新しい案件ができる（元の案件は、変わらない）。「白紙から作成」は、選んだ会場の、何も置いていない図。「会場を選び直す」で、会場の一覧に戻る。選べるものの無い会場（登録したばかり）は、聞かずに作る', async ({ page, dialogs }) => {
  await loadSample(page);
  const d0 = await appData(page);
  const demo = d0.projects.find((p) => p.name === 'ikyu（デモ）'), ikyu = d0.projects.find((p) => p.name === 'ikyu');
  ok(demo.startDate > ikyu.startDate, '前提: 「ikyu（デモ）」のほうが、会期が新しい');
  await openHow(page);
  ok((await tid(page, 'new-layout-from-last').innerText()).includes('ikyu（デモ）'), `「前回のレイアウトから作成」に出る案件: ${(await tid(page, 'new-layout-from-last').innerText()).replace(/\s+/g, ' ')}`);
  // 過去のレイアウトから選ぶ: 新しい順に、サムネイルつきで並ぶ。もう一度押すと、閉じる
  eq(await tid(page, 'new-layout-past-list').count(), 0, '初めは、過去のレイアウトの一覧は、閉じている');
  await tapOn(page, tid(page, 'new-layout-from-past'));
  await tid(page, 'new-layout-past-list').waitFor();
  eq(await tid(page, 'new-layout-past').locator('.lcard__name').allInnerTexts(), ['ikyu（デモ）', 'ikyu'], '過去のレイアウト（会期の新しい順）');
  eq(await tid(page, 'new-layout-past').evaluateAll((els) => els.map((e) => e.querySelectorAll('svg').length)), [1, 1], '過去のレイアウトの、サムネイル');
  eq(await overflowX(page), 0, '過去のレイアウトの一覧は、横にはみ出さない');
  // 2 件目（ikyu）を選ぶ: 図の写しで、新しい案件ができる
  await center(tid(page, 'new-layout-past').nth(1));
  await tid(page, 'new-layout-past').nth(1).click();
  await page.waitForSelector('.pv svg.layout-svg');
  const d1 = await until(() => appData(page), (d) => d.projects.length === d0.projects.length + 1);
  const made = newProjectOf(d1, d0);
  eq([made.name, made.startDate, made.venueId, made.contents.length, made.layout.version], ['', '', ikyu.venueId, 0, 1], '過去のレイアウトから作った案件（案件名・会期・コンテンツは、空から）');
  eq([JSON.stringify(made.layout.items), JSON.stringify(made.layout.env)], [JSON.stringify(ikyu.layout.items), JSON.stringify(ikyu.layout.env)], '図（パーツ・周辺環境）は、選んだ案件のとおり');
  eq(JSON.stringify(d1.projects.filter((p) => p.id !== made.id)), JSON.stringify(d0.projects), '元の案件は、変わらない');
  await back(page);
  // 白紙から作成: 選んだ会場の、何も置いていない図（会場費は、会場の既定値）
  await openHow(page);
  await tapOn(page, tid(page, 'new-layout-empty'));
  await page.waitForSelector('.pv svg.layout-svg');
  const d2 = await until(() => appData(page), (d) => d.projects.length === d0.projects.length + 2);
  const blank = newProjectOf(d2, d1);
  eq([blank.venueId, blank.layout.env.length, blank.layout.items.length, blank.venueFeePerDay], [d0.venues[0].id, 0, 0, d0.venues[0].feePerDay], '白紙から作った案件: 会場は、選んだ会場・図は、空・会場費は、会場の既定値');
  eq(await page.locator('.pv__venue.is-missing').count(), 0, '会場は、選ばれている（「会場未選択」の印は、出ない）');
  await back(page);
  // 会場を選び直す
  await openHow(page);
  await tapOn(page, tid(page, 'new-layout-back'));
  await tid(page, 'new-layout-pick').waitFor();
  eq(await tid(page, 'new-layout-how').count(), 0, '「会場を選び直す」で、会場の一覧に戻る');
  // 選べるものの無い会場（新しく登録した会場）: 聞かずに、そのまま作る
  dialogs.prompt = '架空ホール';
  await tapOn(page, tid(page, 'new-layout-newvenue'));
  await page.waitForSelector('.pv svg.layout-svg');
  const d3 = await until(() => appData(page), (d) => d.projects.length === d0.projects.length + 3);
  const fresh = newProjectOf(d3, d2), hall = d3.venues.find((v) => v.name === '架空ホール');
  eq([fresh.venueId, fresh.layout.items.length, await tid(page, 'new-layout-how').count()], [hall.id, 0, 0], '新しい会場では、聞かずに、その会場の案件ができる');
}, phone);

add('K4', '会場のファイル 1 つ（配置のあるレイアウトのファイル）を、会場の「雛形を読み込む」で読むと、周辺環境は雛形に、会場情報は会場情報に、配置は基本レイアウトに、まとめて入る（パーツマスタに無いパーツは、単価 0 円で足す。案件・ほかの会場は、変わらない）。基本レイアウトが登録済みの会場では、基本レイアウトは、置き換えない', async ({ page, dialogs }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const d0 = await appData(page);
  const [dl] = await Promise.all([page.waitForEvent('download'), tid(page, 'file-export').click()]);
  const file = JSON.parse((await saved(dl)).toString('utf8'));
  // 会場の一式のファイル（架空）: 会場情報と、パーツマスタに無いパーツ（花台）を足す
  file.name = '架空モール';
  file.facts = [{ label: '面積', value: '約 20㎡', basis: 'official', source: '架空の公式サイト', checkedAt: '2026-12-17' }];
  file.parts.push({ key: 'kx', shortName: '花台', category: 'display', widthCm: 123, depthCm: 45, numbered: false });
  file.layout.items.push({ part: 'kx', x: 100, y: 100, rot: 0 });
  file.layout.env.push({ kind: 'zone', x: 200, y: 200, w: 300, h: 200, label: '制作エリア' });
  const buffer = Buffer.from(JSON.stringify(file));
  const FREE = ['rect', 'round', 'ellipse', 'triangle', 'line', 'arrow', 'label', 'image'];
  const isEvent = (e) => e.kind === 'zone' || e.kind === 'flow' || (FREE.includes(e.kind) && (e.kind === 'image' || e.venue !== true));
  const venueEnv = file.layout.env.filter((e) => !isEvent(e)).length, eventEnv = file.layout.env.length - venueEnv;
  ok(venueEnv > 0 && eventEnv > 0, `前提: ファイルに、会場のもの（${venueEnv}）と、案件ごとのもの（${eventEnv}）の両方がある`);
  await back(page);
  await tab(page, '会場');
  // 新しい会場（架空）を足して、「雛形を編集」→ ファイルを読み込む
  await tid(page, 'venue-add').click();
  const card = tid(page, 'venue-card').last();
  await card.locator('.vcard__name').fill('架空モール');
  await card.locator('[data-testid="venue-edit-template"]').click();
  await tid(page, 'file-input').waitFor({ state: 'attached' });
  ok((await tid(page, 'venue-base-state').innerText()).includes('まだ登録されていません'), '前提: 足した会場には、基本レイアウトが無い');
  let n = dialogs.log.length;
  await tid(page, 'file-input').setInputFiles({ name: 'venue.json', mimeType: 'application/json', buffer });
  const mall = () => appData(page).then((d) => d.venues.find((v) => v.name === '架空モール'));
  const v1 = await until(mall, (v) => !!v?.base, 8000);
  const asked = dialogs.log.slice(n).find((d) => d.type === 'confirm')?.message ?? '';
  ok(asked.includes('「基本レイアウト」として登録します') && asked.includes(`パーツ ${file.layout.items.length} 個`) && asked.includes('パーツマスタに無いパーツ 1 種類') && asked.includes('会場情報 1 件'), `読み込む前の確認: ${asked}`);
  eq([v1.template.env.length, v1.template.items.length], [venueEnv, 0], '雛形には、会場のものだけが入る');
  eq([v1.base.layout.env.length, v1.base.layout.items.length, v1.base.layout.version], [file.layout.env.length, file.layout.items.length, 1], '基本レイアウトには、ファイルの配置が、そのまま入る');
  eq(v1.facts.map((f) => [f.label, f.value, f.basis, f.source, f.checkedAt]), [['面積', '約 20㎡', 'official', '架空の公式サイト', '2026-12-17']], '会場情報（根拠・出典・確認日つき）');
  const d1 = await appData(page);
  const added = d1.partTypes.filter((t) => !d0.partTypes.some((o) => o.id === t.id));
  eq(added.map((t) => [t.shortName, t.category, t.widthCm, t.depthCm, t.unitCost]), [['花台', 'display', 123, 45, 0]], 'パーツマスタに無いパーツは、単価 0 円で足す');
  eq(v1.base.layout.items.filter((i) => i.partTypeId === added[0].id).length, 1, '基本レイアウトの「花台」は、足したパーツを指す');
  ok(v1.base.layout.items.every((i) => d1.partTypes.some((t) => t.id === i.partTypeId)), '基本レイアウトのパーツは、すべて、パーツマスタにある');
  eq([JSON.stringify(d1.projects), JSON.stringify(d1.venues[0])], [JSON.stringify(d0.projects), JSON.stringify(d0.venues[0])], '案件・ほかの会場は、変わらない');
  ok((await until(() => tid(page, 'venue-base-state').innerText(), (t) => t.startsWith('登録済み（'))).includes(`パーツ ${file.layout.items.length} 個`), '会場の編集の欄に、登録の状態が出る');
  eq(await tid(page, 'venue-base').locator('svg').count(), 1, '会場の編集の欄に、基本レイアウトのサムネイルが出る');
  ok((await card.locator('[data-testid="venue-card-sub"]').innerText()).includes('基本レイアウト 登録済み'), '会場のカードにも、登録済みと出る');
  // 同じファイルを、もう一度読み込む（登録済み）: 基本レイアウトは、置き換えない。会場情報・パーツは、増えない
  n = dialogs.log.length;
  await tid(page, 'file-input').setInputFiles({ name: 'venue.json', mimeType: 'application/json', buffer });
  await until(() => dialogs.log.length > n, (x) => x, 8000);
  await sleep(600);
  const asked2 = dialogs.log.slice(n).find((d) => d.type === 'confirm')?.message ?? '';
  ok(asked2.includes('登録済み') && asked2.includes('そのままにします') && !asked2.includes('として登録します'), `登録済みのときの確認: ${asked2}`);
  const d2 = await appData(page), v2 = d2.venues.find((v) => v.name === '架空モール');
  eq([JSON.stringify(v2.base), v2.facts.length, d2.partTypes.length], [JSON.stringify(v1.base), 1, d1.partTypes.length], '登録済みのとき: 基本レイアウトは、そのまま・会場情報とパーツは、増えない');
  // この会場で、基本レイアウトから作る: ファイルの配置から始まる（足したパーツも、図に出る）
  await card.locator('[data-testid="venue-new-layout"]').evaluate((b) => b.scrollIntoView({ block: 'center' }));
  await card.locator('[data-testid="venue-new-layout"]').click();
  await tid(page, 'new-layout-how').waitFor();
  await center(tid(page, 'new-layout-from-base'));
  await tid(page, 'new-layout-from-base').click();
  await page.waitForSelector('.pv svg.layout-svg');
  const d3 = await until(() => appData(page), (d) => d.projects.length === d0.projects.length + 1);
  const made = newProjectOf(d3, d2);
  eq([made.venueId, made.layout.items.length, made.layout.env.length], [v1.id, file.layout.items.length, file.layout.env.length], '基本レイアウトから作った案件: 会場・パーツ・周辺環境');
  ok((await figureTexts(page)).some((t) => t.includes('花台')), '図に、足したパーツ（花台）が出る');
  // パーツマスタ: 基本レイアウトが使っているパーツも、「使用中」に数える（作った案件の 1 箇所＋基本レイアウトの 1 箇所）。消す前に、確かめる
  await back(page);
  await tab(page, 'パーツ');
  const row = await page.locator('[data-c="shortName"]').evaluateAll((els) => els.findIndex((el) => el.value === '花台'));
  ok(row >= 0, 'パーツマスタに、足したパーツ（花台）がある');
  dialogs.confirm = false;                         // 「キャンセル」: 消さない
  n = dialogs.log.length;
  const del = page.locator('.grid').first().locator('tbody tr').nth(row).locator('button[title="この行を削除"]');
  await del.evaluate((b) => b.scrollIntoView({ block: 'center', inline: 'center' }));
  await del.click();
  const asked3 = await until(() => dialogs.log.slice(n).find((d) => d.type === 'confirm')?.message ?? '', (x) => x !== '', 8000);
  dialogs.confirm = true;
  ok(asked3.includes('案件・会場の基本レイアウトで 2 箇所'), `基本レイアウトが使っているパーツを消す前の確認: ${asked3}`);
  eq((await appData(page)).partTypes.length, d1.partTypes.length, '「キャンセル」なら、パーツは消えない');
}, phone);

add('K5', '基本レイアウト（図に置いた画像が多い）のある会場に、合わせると保存できない大きさの会場図（ファイル）は、取り込む前に断る（案件のレイアウトでも、会場の雛形の編集でも。何も変えない）。このアプリで取り込む会場図（小さくしてある）は、入る', async ({ page, dialogs }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  const pid = (await appData(page)).projects.find((x) => x.name === 'ikyu').id;
  const proj = async () => (await appData(page)).projects.find((x) => x.id === pid);
  // 図に、画像を 9 枚置いて、基本レイアウトに登録する（基本レイアウトに、画像も入る）
  const IMAGES = 9;
  for (let k = 0; k < IMAGES; k++) {
    await tid(page, 'image-input').setInputFiles({ name: `photo${k}.jpg`, mimeType: 'image/jpeg', buffer: await noiseJpeg(page, 10 + k) });
    await until(proj, (x) => Object.keys(x.images ?? {}).length === k + 1, 10000);
  }
  await tid(page, 'base-save').click();
  const d1 = await until(() => appData(page), (d) => !!d.venues[0].base);
  const size = sizeOfImages(d1.venues[0].base.images);
  ok(size > 250000 && size <= 400000, `前提: 基本レイアウトに入った画像の大きさ（${size} 字。大きな会場図と合わせると、会場 1 件の上限〔90 万バイト〕を超える）`);
  ok(!d1.venues[0].map, '前提: 会場図は、まだ無い');
  // 会場図の入ったレイアウトのファイル（架空。画像は、読み込める上限いっぱいの大きさ。このアプリで取り込む会場図は、30 万字まで）
  const [dl] = await Promise.all([page.waitForEvent('download'), tid(page, 'file-export').click()]);
  const file = JSON.parse((await saved(dl)).toString('utf8'));
  const withMap = (src) => Buffer.from(JSON.stringify({ ...file, version: Math.max(file.version, 2), map: { src, w: 1200, h: 900 } }));
  const huge = withMap(`data:image/jpeg;base64,${'A'.repeat(699900)}`);
  const refused = async (where) => {
    const n = dialogs.log.length;
    await tid(page, 'file-input').setInputFiles({ name: 'layout.json', mimeType: 'application/json', buffer: huge });
    const told = await until(() => dialogs.log[n], (d) => !!d, 10000);
    await sleep(500);
    eq([told.type, dialogs.log.length - n], ['alert', 1], `${where}: 知らせを 1 回だけ出す（読み込むかどうかは、聞かない）`);
    ok(told.message.includes('会場図（背景の画像）が大きく') && told.message.includes('基本レイアウトと合わせると、保存できる大きさを超える') && told.message.includes('何も変えていません'), `${where}: 断ったときの知らせ: ${told.message.replace(/\n/g, ' ')}`);
    eq(JSON.stringify(await appData(page)), JSON.stringify(d1), `${where}: 断ったときは、何も変えない`);
  };
  await refused('案件のレイアウト');
  // 会場の雛形の編集でも、同じ
  await back(page);
  await tab(page, '会場');
  await page.getByRole('button', { name: '雛形を編集' }).click();
  await tid(page, 'file-input').waitFor({ state: 'attached' });
  await refused('会場の雛形の編集');
  // このアプリで取り込む会場図（小さくしてある）は、基本レイアウトがあっても、入る（基本レイアウトは、変わらない）
  await tid(page, 'map-input').setInputFiles({ name: 'floor.png', mimeType: 'image/png', buffer: await checkerPng(page) });
  const d2 = await until(() => appData(page), (d) => !!d.venues[0].map, 10000);
  eq(JSON.stringify(d2.venues[0].base), JSON.stringify(d1.venues[0].base), '会場図を入れても、基本レイアウトは、変わらない');
  const bytes = new TextEncoder().encode(JSON.stringify(d2.venues[0])).length;
  ok(bytes < 900000, `会場図と基本レイアウトを合わせた、会場 1 件の大きさ（${bytes} バイト）`);
});

// ── 特殊什器・追加アイテム（Version 7.4） ────────────────────────
// 新しいアイテムは、パーツマスタの 1 行。レイアウトの編集画面から登録して、そのまま置く。形・色・絵は、図にも、出力にも出る
const partNamed = (d, name) => d.partTypes.find((t) => t.name === name);
const TABLE_RECT = 'rect[fill="#e8c49c"]';
/** 図の中で、a が、b（複数）より、手前に描かれているか（'front'＝どれよりも後に描く・'back'＝どれよりも先に描く） */
const drawnAgainst = (page, a, b) => page.evaluate(([a, b]) => {
  const svg = document.querySelector('.pv svg.layout-svg');
  const x = svg.querySelector(a), ys = [...svg.querySelectorAll(b)];
  if (!x || ys.length === 0) return 'none';
  const after = ys.filter((y) => y.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING).length;
  return after === ys.length ? 'front' : after === 0 ? 'back' : 'between';
}, [a, b]);
/** 登録の欄を開く（「＋ 備品」の並びの最後） */
async function openItemForm(page, tap) {
  await tap(page, tid(page, 'quick-part-new'));
  await tid(page, 'item-form').waitFor();
}
const clickOn = async (page, locator) => { await center(locator); await locator.click(); };

add('L1', '新しいアイテム（スマホの幅）: レイアウトの「＋ 新しいアイテム」から、候補（雪だるま）を選んで登録すると、パーツに 1 行足されて、図に 1 個置かれる（円・白・雪だるまの絵。名前も出る）。名称が空・同じ名称では、登録しない。登録済みの候補・初めからあるパーツと重なる候補（展示台）は、出ない。卓上のもの（卓上ツリー）は、あとから足したテーブルよりも、手前に描く。「最背面へ」「最前面へ」で、重なり順を変えられる（番号は、変わらない）。単価 0 円で登録するので、収支は、変わらない', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await page.waitForSelector('.pv svg.layout-svg');
  const d0 = await appData(page);
  const lay0 = await openLayout(page);
  const profit0 = await headProfit(page);
  /** 図に出ている、番号つきの名前（テーブル・商談席・POP。グループのテーブルは「①-1」） */
  const numbered = async () => (await figureTexts(page)).map((t) => t.trim()).filter((t) => /^(?:[①-⑳]-\d+|T\d+|商談席\d+|POP\d+)$/.test(t)).sort();
  ok((await numbered()).length > 0, '前提: 図に、番号つきのパーツがある');
  // (1) 登録の欄を開く
  eq(await tid(page, 'quickadd-parts').locator('button').last().getAttribute('data-testid'), 'quick-part-new', '「＋ 新しいアイテム」は、「＋ 備品」の並びの最後');
  eq(await tid(page, 'undo-fab').count(), 1, '前提: スマホの幅では、右下に「元に戻す」が出ている');
  await openItemForm(page, tapOn);
  await sleep(250);
  eq(await tid(page, 'undo-fab').count(), 0, '登録の欄を開いている間は、右下の「元に戻す」を出さない（欄の文字・ボタンに重ならない）');
  eq(await overflowX(page), 0, '登録の欄は、横にはみ出さない');
  eq((await smallInputs(page)).filter((x) => !x.includes('[')), [], '登録の欄の入力欄は、16px 以上（iPhone で、押したときに画面が拡大しない）');
  for (const id of ['item-submit', 'item-cancel', 'item-shape-ellipse', 'item-tone-white', 'item-icon-snowman', 'item-more']) {
    ok((await tid(page, id).boundingBox()).height >= 40, `登録の欄のボタン（${id}）が、指で押すには小さすぎます`);
  }
  const presets = await tid(page, 'item-preset').allInnerTexts();
  eq([presets.length, presets.some((t) => t.includes('展示台')), presets.some((t) => t.includes('雪だるま'))], [12, false, true], '候補（初めからあるパーツ「展示台」と重なるものは、出さない）');
  // 名称が空のままでは、登録しない
  await tapOn(page, tid(page, 'item-submit'));
  ok((await tid(page, 'item-error').innerText()).includes('名称を入れてください'), '名称が空のときの案内');
  eq((await appData(page)).partTypes.length, d0.partTypes.length, '名称が空のままでは、登録しない');
  // 見本の色: 椅子は、席数に数えない椅子（灰色）として登録するので、見本も、その色
  await tid(page, 'item-category').selectOption('chair');
  eq(await tid(page, 'item-look').locator('rect').getAttribute('fill'), '#e6e6e6', '区分「椅子」の見本は、登録後の図と同じ色（灰色）');
  await tid(page, 'item-category').selectOption('other');
  // (2) 候補「雪だるま（大型装飾）」→ 登録して、図に置く
  const white0 = await figure(page).locator('ellipse[fill="#ffffff"]').count();
  // 幅の欄に打ったまま（欄にフォーカスがあるまま）、候補を押す: iPhone では、ボタンを押しても、欄のフォーカスが外れない（ここでは、フォーカスを動かさない押し方で、同じ状態にする）
  await tid(page, 'item-w').fill('80');
  eq(await tid(page, 'item-w').evaluate((el) => el === document.activeElement), true, '前提: 幅の欄に、フォーカスがある');
  await tid(page, 'item-preset').filter({ hasText: '雪だるま' }).evaluate((b) => b.click());
  eq([await tid(page, 'item-name').inputValue(), await tid(page, 'item-w').inputValue(), await tid(page, 'item-d').inputValue(), await tid(page, 'item-shape-ellipse').getAttribute('aria-pressed'), await tid(page, 'item-tone-white').getAttribute('aria-pressed'), await tid(page, 'item-icon-snowman').getAttribute('aria-pressed')],
    ['雪だるま（大型装飾）', '100', '100', 'true', 'true', 'true'], '候補を押すと、名称・寸法・形・色・絵が入る（寸法の欄に、前に打った数字が残らない）');
  eq(await tid(page, 'item-error').count(), 0, '候補を押すと、案内は消える');
  await tapOn(page, tid(page, 'item-submit'));
  const d1 = await until(() => appData(page), (d) => !!partNamed(d, '雪だるま（大型装飾）'));
  const snow = partNamed(d1, '雪だるま（大型装飾）');
  eq([snow.shortName, snow.category, snow.widthCm, snow.depthCm, snow.shape, snow.tone, snow.icon, snow.heightCm, snow.unitCost, snow.stockQty, snow.numbered, 'noTally' in snow],
    ['雪だるま', 'other', 100, 100, 'ellipse', 'white', 'snowman', 150, 0, 0, false, false], 'パーツに足された 1 行（単価 0 円・保有数は管理しない）');
  eq(d1.partTypes.length, d0.partTypes.length + 1, 'パーツは、1 行だけ増える');
  const lay1 = await openLayout(page);
  eq([lay1.items.length, lay1.items.filter((i) => i.partTypeId === snow.id).length], [lay0.items.length + 1, 1], '図に、1 個置かれる');
  eq([await tid(page, 'item-form').count(), await tid(page, 'undo-fab').count()], [0, 1], '登録すると、欄は閉じる（右下の「元に戻す」が、戻る）');
  ok((await selPanel(page).innerText()).includes('雪だるま（大型装飾）'), '置いたものが、選ばれている');
  eq([await figure(page).locator('g[data-icon="snowman"]').count(), await figure(page).locator('ellipse[fill="#ffffff"]').count()], [1, white0 + 1], '図に、白い円と、雪だるまの絵が出る');
  ok((await figureTexts(page)).some((t) => t.trim() === '雪だるま'), '図に、名前（雪だるま）が出る');
  eq(await tid(page, `quick-part-${snow.id}`).count(), 1, '「＋ 備品」の並びに、登録したものが出る（次からは、そのまま置ける）');
  eq(await headProfit(page), profit0, '単価 0 円で登録するので、収支は、変わらない');
  // (3) 同じ名称では、登録しない。登録済みの候補は、出ない
  await openItemForm(page, tapOn);
  eq((await tid(page, 'item-preset').allInnerTexts()).some((t) => t.includes('雪だるま')), false, '登録済みの候補は、出ない');
  await tid(page, 'item-name').fill('雪だるま（大型装飾）');
  await tapOn(page, tid(page, 'item-submit'));
  ok((await tid(page, 'item-error').innerText()).includes('すでにパーツに登録されています'), '同じ名称のときの案内');
  eq((await appData(page)).partTypes.length, d1.partTypes.length, '同じ名称では、登録しない');
  // (4) 卓上のもの（卓上ツリー）: あとから足したテーブルよりも、手前に描く
  await tapOn(page, tid(page, 'item-preset').filter({ hasText: '卓上ツリー' }));
  await tapOn(page, tid(page, 'item-submit'));
  const d2 = await until(() => appData(page), (d) => !!partNamed(d, '卓上ツリー'));
  const tree = partNamed(d2, '卓上ツリー');
  eq([tree.mount, tree.shortName, tree.widthCm, tree.icon], ['table', '', 30, 'tree'], '卓上ツリー: 設置区分は「卓上」・図に、名前は出さない');
  await tapOn(page, tid(page, 'quick-part-pt-table'));
  const lay2 = await until(() => openLayout(page), (l) => l.items.length === lay0.items.length + 3);
  eq(d0.partTypes.find((t) => t.id === lay2.items[lay2.items.length - 1].partTypeId)?.category, 'table', '前提: 最後に足したのは、テーブル');
  eq(await drawnAgainst(page, 'g[data-icon="tree"]', TABLE_RECT), 'front', '卓上のものは、あとから足したテーブルよりも、手前に描く');
  // (5) 重なり順: 雪だるまを選んで、「最背面へ」「最前面へ」
  const snowItem = async () => (await openLayout(page)).items.find((i) => i.partTypeId === snow.id);
  const s0 = await snowItem();
  const labels0 = await numbered();
  await showFigure(page);
  await sleep(250);
  // 足したもの 3 つは、どれも、見えている範囲の中央に置かれる（中心が重なる）。雪だるまの、ほかの 2 つに隠れていない所（上の端の近く）を押す
  await tapCm(page, s0.x + 50, s0.y + 8);
  ok((await until(() => selPanel(page).innerText(), (t) => t.includes('雪だるま（大型装飾）'))).includes('雪だるま（大型装飾）'), '図の上の雪だるまを押すと、選ばれる');
  await tapOn(page, tid(page, 'item-back'));
  const s1 = await until(snowItem, (i) => i.z !== undefined);
  ok(s1.z < 0, `「最背面へ」で、重なり順が、いちばん奥になる（z=${s1.z}）`);
  eq([await drawnAgainst(page, 'g[data-icon="snowman"]', TABLE_RECT), await tid(page, 'item-back').isDisabled()], ['back', true], '「最背面へ」のあと: テーブルよりも奥に描く・もう一度は、押せない');
  await tapOn(page, tid(page, 'item-front'));
  const s2 = await until(snowItem, (i) => i.z > 0);
  eq([await drawnAgainst(page, 'g[data-icon="snowman"]', TABLE_RECT), await drawnAgainst(page, 'g[data-icon="snowman"]', 'g[data-icon="tree"]'), await tid(page, 'item-front').isDisabled()], ['front', 'front', true], `「最前面へ」のあと: テーブル・卓上のものよりも、手前に描く（z=${s2.z}）`);
  const lay3 = await openLayout(page);
  eq(lay3.items.map((i) => i.id), lay2.items.map((i) => i.id), '重なり順を変えても、パーツの並び（番号のもと）は、変わらない');
  eq(await numbered(), labels0, '図の番号（テーブル・商談席・POP）は、変わらない');
  eq(await overflowX(page), 0, '操作のあとも、横にはみ出さない');
}, phone);

add('L2', '新しいアイテムを、自由に登録する（名称・寸法・色・絵・設置区分・高さ・電源・手配元・備品の集計・設置メモ）。備品の集計から外したものは、試算の「備品」に出ない（入れたものは、0 円で出る。費用の合計は、変わらない）。PNG・PDF に、色と絵が出る。図の上で、1 個の大きさを変えても、パーツは、変わらない。会場の基本レイアウトにも、入る。ほかの案件でも、そのまま置ける。「パーツ」の画面で、形・色・絵・設置区分などを直せる（図に出る）', async ({ page }) => {
  await setup(page);
  await sheet(page, 'レイアウト');
  await page.waitForSelector('.pv svg.layout-svg');
  const d0 = await appData(page);
  const lay0 = await openLayout(page);
  const profit0 = await headProfit(page);
  // (1) 自由に登録する（候補を使わない）
  await openItemForm(page, clickOn);
  await tid(page, 'item-name').fill('星のオーナメント');
  await tid(page, 'item-short').fill('星');
  await tid(page, 'item-w').fill('80');
  await tid(page, 'item-d').fill('70');
  await tid(page, 'item-tone-blue').click();
  await tid(page, 'item-icon-star').click();
  eq(await tid(page, 'item-details').count(), 0, '任意の項目は、初めは、たたんである');
  await tid(page, 'item-more').click();
  await tid(page, 'item-mount').selectOption('hang');
  await tid(page, 'item-height').fill('250');
  await tid(page, 'item-source').fill('レンタル');
  await tid(page, 'item-memo').fill('天井のフックから吊る');
  await tid(page, 'item-power').check();
  await tid(page, 'item-tally').uncheck();
  await tid(page, 'item-submit').click();
  const d1 = await until(() => appData(page), (d) => !!partNamed(d, '星のオーナメント'));
  const star = partNamed(d1, '星のオーナメント');
  eq([star.shortName, star.category, star.widthCm, star.depthCm, 'shape' in star, star.tone, star.icon, star.mount, star.heightCm, star.power, star.source, star.noTally, star.memo, star.unitCost],
    ['星', 'other', 80, 70, false, 'blue', 'star', 'hang', 250, true, 'レンタル', true, '天井のフックから吊る', 0], 'パーツに足された 1 行（入れた項目だけを持つ）');
  eq([await figure(page).locator('g[data-icon="star"]').count(), await figure(page).locator('rect[fill="#dbe9f8"][stroke="#6b8fb3"]').count() >= 1], [1, true], '図に、青い四角と、星の絵が出る');
  // 候補から、もう 1 つ（備品の集計に入れるもの）
  await openItemForm(page, clickOn);
  await tid(page, 'item-preset').filter({ hasText: '収納ボックス' }).click();
  await tid(page, 'item-submit').click();
  const d2 = await until(() => appData(page), (d) => !!partNamed(d, '収納ボックス'));
  const box = partNamed(d2, '収納ボックス');
  // (2) 試算: 備品の集計から外したものは、「備品」に出ない。入れたものは、0 円で出る。収支は、変わらない
  eq(await headProfit(page), profit0, '登録して置いても、収支は、変わらない（単価 0 円）');
  await sheet(page, '試算');
  const partsGrid = page.locator('h3', { hasText: '備品（レイアウトの配置個数と連動）' }).locator('xpath=following-sibling::*[1]');
  const names = await partsGrid.locator('tbody tr').allInnerTexts();
  eq([names.some((t) => t.includes('星のオーナメント')), names.some((t) => t.includes('収納ボックス'))], [false, true], '試算の「備品」: 集計から外したものは出ない・入れたものは出る');
  await sheet(page, 'レイアウト');
  await page.waitForSelector('.pv svg.layout-svg');
  // (3) PNG・PDF の出力に、色と絵が出る（星の絵の中心は、黄色）
  const starItem = async () => (await openLayout(page)).items.find((i) => i.partTypeId === star.id);
  const it0 = await starItem();
  await showFigure(page);
  await sleep(200);
  const q = await screenOf(page, it0.x + 40, it0.y + 35);
  await page.mouse.click(q.x, q.y);
  await until(() => selPanel(page).innerText(), (t) => t.includes('星のオーナメント'));
  await typeNum(page, 'x', '300');
  await typeNum(page, 'y', '200');
  await until(starItem, (i) => i.x === 300 && i.y === 200);
  const full = await fullBox(page);
  const widthOf = async (buf, type) => (await pixelsOf(page, buf, type, [[0, 0]])).w;
  const at = [340, 235], YELLOW = [242, 194, 48];           // 星の絵の中心（＝パーツの中心）
  const png = await exportPng(page);
  const pngPx = (await pixelsOf(page, png, 'image/png', [toImage(full, await widthOf(png, 'image/png'), 0.02)(...at)])).px[0];
  ok(colorGap(pngPx.slice(0, 3), YELLOW) <= 24, `PNG の出力に、星の絵が出ていない（中心の色 ${pngPx}）`);
  const jpg = jpegOfPdf(await exportPdf(page));
  const pdfPx = (await pixelsOf(page, jpg, 'image/jpeg', [toImage(full, await widthOf(jpg, 'image/jpeg'), 0)(...at)])).px[0];
  ok(colorGap(pdfPx.slice(0, 3), YELLOW) <= 40, `PDF の出力に、星の絵が出ていない（中心の色 ${pdfPx}）`);
  // (4) 図の上で、1 個の大きさを変えても、パーツ（マスタ）は、変わらない
  await showFigure(page);
  await sleep(200);
  const q2 = await screenOf(page, ...at);
  await page.mouse.click(q2.x, q2.y);
  await until(() => selPanel(page).innerText(), (t) => t.includes('星のオーナメント'));
  await typeNum(page, 'item-w', '120');
  const it1 = await until(starItem, (i) => i.w === 120);
  eq([it1.w, partNamed(await appData(page), '星のオーナメント').widthCm], [120, 80], '1 個の大きさを変えても、パーツの寸法は、変わらない');
  // (5) 会場の基本レイアウトにも、入る
  await tid(page, 'base-save').click();
  const d3 = await until(() => appData(page), (d) => !!d.venues[0].base);
  const baseStar = d3.venues[0].base.layout.items.find((i) => i.partTypeId === star.id);
  eq([d3.venues[0].base.layout.items.length, baseStar?.w], [lay0.items.length + 2, 120], '基本レイアウトに、登録したアイテム（この 1 個の大きさも）が入る');
  // (6) ほかの案件でも、そのまま置ける（ほかの案件の図は、置くまで、変わらない）
  const other0 = d3.projects.find((p) => p.name === 'ikyu（デモ）');
  await back(page);
  await openProject(page, 'ikyu（デモ）');
  await sheet(page, 'レイアウト');
  await page.waitForSelector('.pv svg.layout-svg');
  eq(await figure(page).locator('g[data-icon="star"]').count(), 0, 'ほかの案件の図には、置くまで、出ない');
  await clickOn(page, tid(page, `quick-part-${star.id}`));
  const other1 = await until(async () => (await appData(page)).projects.find((p) => p.id === other0.id), (p) => p.layout.items.length === other0.layout.items.length + 1);
  const placed = other1.layout.items.find((i) => i.partTypeId === star.id);
  eq(['w' in placed, await figure(page).locator('g[data-icon="star"]').count()], [false, 1], 'ほかの案件でも、そのまま置ける（寸法は、パーツのとおり。絵も出る）');
  // (7) 「パーツ」の画面で、色・形を直すと、図に出る。置いてある案件の、置き方は、変わらない
  await back(page);
  await tab(page, 'パーツ');
  const grid = page.locator('.grid').first();
  const row = await page.locator('[data-c="name"]').evaluateAll((els) => els.findIndex((el) => el.value === '星のオーナメント'));
  ok(row >= 0, '「パーツ」に、登録したアイテムがある');
  const cell = (key) => grid.locator('tbody tr').nth(row).locator(`[data-c="${key}"]`);
  eq([await cell('shape').inputValue(), await cell('tone').inputValue(), await cell('icon').inputValue(), await cell('mount').inputValue(), await cell('heightCm').inputValue(), await cell('power').inputValue(), await cell('source').inputValue(), await cell('noTally').inputValue(), await cell('memo').inputValue()],
    ['', 'blue', 'star', 'hang', '250', '1', 'レンタル', '1', '天井のフックから吊る'], '「パーツ」の行に、登録した内容が出る');
  // 決めていない項目は、その名前（四角形・入れる、など）で出る（「（選択）」には、ならない）。初めからあるパーツの行も、同じ
  const shownOf = (c) => c.evaluate((el) => el.options[el.selectedIndex].text);
  const seedRow = (key) => grid.locator('tbody tr').first().locator(`[data-c="${key}"]`);
  eq([await shownOf(cell('shape')), await shownOf(seedRow('shape')), await shownOf(seedRow('tone')), await shownOf(seedRow('icon')), await shownOf(seedRow('mount')), await shownOf(seedRow('power')), await shownOf(seedRow('noTally'))],
    ['四角形', '四角形', '区分の色', 'なし', '床置き', '—', '入れる'], '「パーツ」の、決めていない項目の表示');
  eq(await seedRow('shape').locator('option').allInnerTexts(), ['四角形', '円・楕円'], '「形」の選択肢に、「（選択）」は無い');
  // 高さ: 上限を超える値は、上限に丸める（黙って消さない）
  await cell('heightCm').fill('6000');
  await cell('heightCm').press('Tab');
  await until(() => appData(page), (d) => partNamed(d, '星のオーナメント')?.heightCm === 5000);
  const projectsBefore = JSON.stringify((await appData(page)).projects);
  await cell('tone').selectOption('pink');
  await cell('shape').selectOption('ellipse');
  const d4 = await until(() => appData(page), (d) => partNamed(d, '星のオーナメント')?.tone === 'pink' && partNamed(d, '星のオーナメント')?.shape === 'ellipse');
  eq(JSON.stringify(d4.projects), projectsBefore, '「パーツ」を直しても、案件の置き方は、変わらない');
  await tab(page, '案件');
  await openProject(page, 'ikyu（デモ）');
  await sheet(page, 'レイアウト');
  await page.waitForSelector('.pv svg.layout-svg');
  eq([await figure(page).locator('ellipse[fill="#fde2ea"]').count(), await figure(page).locator('g[data-icon="star"]').count()], [1, 1], '直した色・形（ピンクの円）で、図に出る');
  eq(box.noTally, undefined, '候補から登録したものは、備品の集計に入る');
});

// ── G. 全画面編集・位置のロック・複数選択（Version 7.5） ──────────────
/** 要素の、画面上の四角 [x, y, 幅, 高さ]（px。四捨五入） */
const rectOf = (page, sel) => page.evaluate((s) => { const el = document.querySelector(s); if (!el) return null; const r = el.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; }, sel);
/** 図の欄（全画面編集では、帯を除いた、画面の残り全部） */
const stageOf = (page) => rectOf(page, '.editor__canvas');
const fsCount = (page) => page.locator('.editor.is-full').count();
/** サンプルの案件に置いてある、その名前の備品（置いた順） */
const itemsNamed = (d, lay, name) => lay.items.filter((i) => d.partTypes.find((t) => t.id === i.partTypeId)?.name === name);
/** 備品の中心（cm） */
const midCm = (d, it) => { const s = sizeOfItem(d, it); return [it.x + s.w / 2, it.y + s.h / 2]; };
const itemNow = async (page, id) => (await openLayout(page)).items.find((i) => i.id === id);
const barNameOf = (page) => tid(page, 'selbar-name').innerText();
/** サンプルの案件の、レイアウトを開く */
async function openEditor(page) {
  await setup(page);
  await sheet(page, 'レイアウト');
  await page.waitForSelector('.pv svg.layout-svg');
  return { d0: await appData(page), lay0: await openLayout(page) };
}
/** 全画面編集に入る（「全画面」を押す。how＝指で押す・マウスで押す） */
async function enterFs(page, how = tapOn) {
  await how(page, tid(page, 'fs-enter'));
  await page.waitForSelector('.editor.is-full');
  await sleep(250);
}
/** 全画面編集を終える（「終了」を押す） */
async function leaveFs(page, how = tapOn) {
  await how(page, tid(page, 'fs-exit'));
  await until(async () => (await fsCount(page)) === 0);
  await sleep(250);
}
/** 全画面編集の、下（横向きでは、右）の帯のボタンを、指で押す（帯の中で、送ってから） */
async function tapFs(page, id) {
  const btn = tid(page, 'fs-bottom').locator(`[data-testid="${id}"]`);
  await btn.evaluate((el) => el.scrollIntoView({ inline: 'center', block: 'nearest' }));
  await sleep(120);
  const b = await btn.boundingBox();
  await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
  await sleep(200);
}

add('G1', '全画面編集（スマホ・縦向き）: 「全画面」をひと押しで、図が、画面いっぱいになる（案件の見出し・下のタブ・追加の欄・出力の欄は、出ない）。終了・保存の状態・元に戻す・「＋ 追加」は、いつも押せる。選んだときだけ、操作の帯が出る（図の欄の大きさ・表示は、動かない）。「終了」で、元の画面の、元の位置に戻る（選択も、残る）', async ({ page }) => {
  const { d0, lay0 } = await openEditor(page);
  const vp = page.viewportSize();
  const pop = itemsNamed(d0, lay0, 'POPパネル（大）')[0];
  // 通常の画面: 「全画面」は、図のすぐ上の 1 行（拡大・縮小の並び）にある。その行は、折り返さない（図を、下へ押し下げない）
  const zb = await rectOf(page, '[data-testid="zoombar"]');
  ok(zb[3] <= 60, `拡大・縮小の行は、1 行（高さ ${zb[3]}px）`);
  eq(await overflowX(page), 0, '通常の画面で、横にはみ出さない');
  await center(tid(page, 'fs-enter'));
  await sleep(200);
  const y0 = await scrollYOf(page);
  const scale0 = (await figure(page).boundingBox()).width / (await vbOf(page))[2];   // 図の、画面上の大きさ（px/cm）
  await enterFs(page);
  eq(await rectOf(page, '.editor.is-full'), [0, 0, vp.width, vp.height], '全画面の枠は、画面いっぱい');
  const stage = await stageOf(page), vb = await vbOf(page);
  ok(stage[2] === vp.width && stage[3] >= vp.height * 0.8, `図の欄（${stage}）は、画面の幅いっぱい・高さの 8 割以上`);
  ok(stage[2] / vb[2] >= scale0, `図は、通常の画面より、小さくならない（${scale0.toFixed(3)} → ${(stage[2] / vb[2]).toFixed(3)} px/cm）`);
  // 出ないもの: 案件の見出し・下のタブ・アプリの見出し（全画面の枠が、画面の端まで覆う）。追加の欄・拡大縮小の行・横の欄・出力の欄
  const inFull = (x, y) => page.evaluate(([px, py]) => !!document.elementFromPoint(px, py)?.closest('.editor.is-full'), [x, y]);
  eq([await inFull(vp.width / 2, 3), await inFull(vp.width / 2, vp.height - 3), await inFull(3, vp.height / 2), await inFull(vp.width - 3, vp.height / 2)], [true, true, true, true], '画面の上下左右の端まで、全画面の枠');
  eq([await page.locator('.quickadd').count(), await tid(page, 'zoombar').count(), await page.locator('.editor__side').count(), await tid(page, 'toolbar').isVisible()], [0, 0, 0, false], '追加の欄・拡大縮小の行・横の欄・出力の欄は、出ていない');
  eq(await page.evaluate(() => getComputedStyle(document.documentElement).overflow), 'hidden', '全画面の間は、ページを送れない');
  // いつも押せるもの
  for (const id of ['fs-exit', 'fs-sync', 'fs-undo', 'fs-fit', 'fs-zoom-sel', 'fs-add']) ok(await onScreen(page, tid(page, id)), `「${id}」が、画面の中にある`);
  eq([await tid(page, 'fs-exit').isDisabled(), await tid(page, 'fs-add').isDisabled(), await tid(page, 'fs-undo').isDisabled()], [false, false, true], '終了・追加は、押せる（戻すものは、まだ無い）');
  ok((await tid(page, 'fs-sync').innerText()).length > 0, '保存の状態が出ている');
  // 何も選んでいないとき: 操作の帯は、出ない（選び方・吸着・使い方だけ）
  eq([await bar(page).count(), await tid(page, 'fs-idle').count(), (await tid(page, 'fs-hint').innerText()).includes('2 本の指')], [0, 1, true], '何も選んでいないとき');
  // 備品を押す → 選んだものへの操作が出る。図の欄の大きさ・表示は、動かない
  await tapCm(page, ...midCm(d0, pop));
  await until(() => bar(page).count());
  ok((await barNameOf(page)).includes('POPパネル（大）'), '押した備品が、選ばれる');
  eq([await stageOf(page), await vbOf(page), await tid(page, 'fs-idle').count()], [stage, vb, 0], '選んでも、図の欄の大きさ・表示は、動かない');
  const btns = await bar(page).locator('.selbar__btns button').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)]; }));
  ok(btns.length >= 10 && btns.every(([t, b]) => t >= stage[1] + stage[3] && b <= vp.height), '選んだものへの操作は、下の帯の中（図の欄に、はみ出さない）');
  // ✕ で、選択を外す
  await tapBar(page, 'bar-close');
  eq([await bar(page).count(), await tid(page, 'fs-idle').count(), await stageOf(page), await vbOf(page)], [0, 1, stage, vb], '✕ で、選択を外す（図は、動かない）');
  // 選んだまま、終了 → 通常の画面の、元の位置。選択は、残る
  await tapCm(page, ...midCm(d0, pop));
  await until(() => bar(page).count());
  await leaveFs(page);
  eq([await page.locator('html.kkl-fs').count(), near(await scrollYOf(page), y0, 2), await sheetOn(page)], [0, true, 'レイアウト'], '通常の画面の、元の位置に戻る');
  ok((await barNameOf(page)).includes('POPパネル（大）'), '選択は、残る');
  eq(JSON.stringify(await openLayout(page)), JSON.stringify(lay0), '切り替えただけでは、図は、変わらない');
}, phone);

add('G2', '全画面編集: 備品・区画・図形・新しいアイテムは、「＋ 追加」から呼び出す（足すと、欄は閉じて、足したものが選ばれる）。「数値・名前」の欄は、図に重ねて開く（開け閉めしても、図の欄の大きさ・表示は、動かない）。欄の中で、数値を打てる', async ({ page }) => {
  const { d0, lay0 } = await openEditor(page);
  const vp = page.viewportSize();
  const chair = partNamed(d0, '椅子（制作席）');
  await enterFs(page);
  const stage = await stageOf(page), vb = await vbOf(page);
  const still = async (label) => eq([await stageOf(page), await vbOf(page)], [stage, vb], label);
  // ＋ 追加 → 欄（備品・区画・図形・新しいアイテム）。図に重ねて開く
  await tapOn(page, tid(page, 'fs-add'));
  const add1 = tid(page, 'fs-sheet-add');
  await add1.waitFor();
  eq([await add1.locator(`[data-testid="quick-part-${chair.id}"]`).count(), await add1.locator('[data-testid="quick-env-zone"]').count(), (await add1.locator('[data-testid^="quick-free-"]').count()) > 0, await add1.locator('[data-testid="quick-part-new"]').count()],
    [1, 1, true, 1], '欄に、備品・区画・図形・新しいアイテムが並ぶ');
  const addR = await rectOf(page, '[data-testid="fs-sheet-add"]');
  ok(addR[0] === 0 && addR[2] === vp.width && addR[1] + addR[3] === vp.height && addR[1] >= vp.height * 0.25, `「追加」の欄は、画面の下から開く（${addR}）`);
  await still('「追加」の欄を開いても、図の欄・表示は、動かない');
  eq(await smallInputs(page), [], '全画面の間、16px 未満の入力欄は無い（iPhone で、勝手に拡大しない）');
  await tapOn(page, add1.locator(`[data-testid="quick-part-${chair.id}"]`));
  const lay1 = await until(() => openLayout(page), (l) => l.items.length === lay0.items.length + 1);
  const added = lay1.items.find((i) => !lay0.items.some((o) => o.id === i.id));
  await until(async () => (await tid(page, 'fs-sheet-add').count()) === 0);
  ok((await until(() => barNameOf(page).catch(() => ''), (s) => s.length > 0)).includes('椅子（制作席）'), '足したものが、選ばれる');
  await still('足すと、欄は閉じる（図の欄・表示は、動かない）');
  // 足したものは、いま見えている範囲に出る
  const q = await screenOf(page, ...midCm(d0, added));
  ok(q.x > stage[0] && q.x < stage[0] + stage[2] && q.y > stage[1] && q.y < stage[1] + stage[3], '足したものは、図の欄の中に出る');
  // 「数値・名前」→ 図に重ねて開く。欄の中で、数値を打てる。閉じても、図は、動かない
  await tapBar(page, 'bar-detail');
  await tid(page, 'fs-sheet-detail').waitFor();
  await still('「数値・名前」を開いても、図の欄・表示は、動かない');
  await typeNum(page, 'x', '700');
  await until(() => itemNow(page, added.id), (i) => i.x === 700);
  await tapOn(page, tid(page, 'fs-sheet-close'));
  await until(async () => (await tid(page, 'fs-sheet-detail').count()) === 0);
  await still('欄を閉じても、図の欄・表示は、動かない');
  ok((await barNameOf(page)).includes('椅子（制作席）'), '欄を閉じても、選択は、そのまま');
  // 区画を足す
  await tapOn(page, tid(page, 'fs-add'));
  await tapOn(page, tid(page, 'fs-sheet-add').locator('[data-testid="quick-env-zone"]'));
  await until(() => openLayout(page), (l) => l.env.length === lay0.env.length + 1);
  await until(async () => (await tid(page, 'fs-sheet-add').count()) === 0 && (await bar(page).count()) === 1);
  // 新しいアイテムを登録して、置く（登録の欄も、「追加」の欄の中に出る）
  await tapOn(page, tid(page, 'fs-add'));
  await tapOn(page, tid(page, 'fs-sheet-add').locator('[data-testid="quick-part-new"]'));
  await tid(page, 'fs-sheet-add').locator('[data-testid="item-name"]').waitFor();
  await tid(page, 'item-name').fill('ミニツリー');
  await tapOn(page, tid(page, 'item-submit'));
  const d3 = await until(() => appData(page), (d) => !!partNamed(d, 'ミニツリー'));
  const lay3 = await until(() => openLayout(page), (l) => l.items.some((i) => i.partTypeId === partNamed(d3, 'ミニツリー').id));
  eq([lay3.items.length, await tid(page, 'fs-sheet-add').count()], [lay0.items.length + 2, 0], '登録したアイテムが、図に置かれて、欄は閉じる');
  await still('登録して置いても、図の欄・表示は、動かない');
  // 全画面の「戻す」: 直前の 1 つずつ、取り消す
  await tapOn(page, tid(page, 'fs-undo'));
  await until(() => openLayout(page), (l) => l.items.length === lay0.items.length + 1);
  await tapOn(page, tid(page, 'fs-undo'));
  await until(() => openLayout(page), (l) => l.env.length === lay0.env.length);
  eq(await tid(page, 'fs-undo').isDisabled(), false, 'まだ、戻せる（数値の変更・初めに足した備品）');
}, phone);

add('G3', '全画面編集の、指の操作: 1 本の指で、備品を動かす（表示は、動かない）。2 本の指で、拡大・縮小と、図の移動（備品は、動かない）。「全体」「選択へ」で、表示を切り替える', async ({ page }) => {
  const { d0, lay0 } = await openEditor(page);
  const pop = itemsNamed(d0, lay0, 'POPパネル（大）')[0];
  await enterFs(page);
  const stage = await stageOf(page), vb0 = await vbOf(page);
  const t = await touches(page);
  // 1 本の指で、備品を動かす（左下へ）
  await t.drag(await screenOf(page, ...midCm(d0, pop)), -18, 12);
  const p1 = await until(() => itemNow(page, pop.id), (i) => i.x !== pop.x || i.y !== pop.y);
  ok(p1.x < pop.x && p1.y > pop.y, `なぞった向きに動く（${pop.x},${pop.y} → ${p1.x},${p1.y}）`);
  eq([await vbOf(page), await stageOf(page)], [vb0, stage], '備品を動かしても、表示・図の欄は、動かない');
  ok((await barNameOf(page)).includes('POPパネル（大）'), '動かしたものが、選ばれている');
  const layA = JSON.stringify(await openLayout(page));
  // 2 本の指を広げる → 拡大（縦横の比は、図の欄のまま）
  const mid = { x: stage[0] + stage[2] / 2, y: stage[1] + stage[3] / 3 };
  await t.pinch(mid, 30, 94);
  const vb1 = await until(() => vbOf(page), (v) => v[2] < vb0[2] * 0.6);
  ok(near(vb1[2] / vb1[3], vb0[2] / vb0[3], 0.01), '拡大しても、縦横の比は、図の欄のまま');
  // 2 本の指を、そろえて動かす → 図が動く（大きさは、そのまま）
  const two = (dx, dy) => [{ x: mid.x - 30 + dx, y: mid.y + dy, id: 1 }, { x: mid.x + 30 + dx, y: mid.y + dy, id: 2 }];
  await t.raw('touchStart', two(0, 0));
  for (let i = 1; i <= 8; i++) { await t.raw('touchMove', two(-6 * i, -5 * i)); await sleep(16); }
  await t.raw('touchEnd', []);
  await sleep(200);
  const vb2 = await vbOf(page);
  ok(vb2[0] > vb1[0] + 5 && vb2[1] > vb1[1] + 5 && near(vb2[2], vb1[2], vb1[2] * 0.05), `2 本の指で、図が動く（${vb1.map(Math.round)} → ${vb2.map(Math.round)}）`);
  eq(JSON.stringify(await openLayout(page)), layA, '2 本の指の操作では、備品は、動かない');
  eq(await stageOf(page), stage, '拡大・移動しても、図の欄の大きさは、変わらない');
  // 「全体」で、全体の表示。「選択へ」で、選んだものを拡大
  await tapOn(page, tid(page, 'fs-fit'));
  eq(await until(() => vbOf(page), (v) => same(v, vb0)), vb0, '「全体」で、全体の表示に戻る');
  eq(await tid(page, 'fs-fit').isDisabled(), true, '全体を表示している間、「全体」は、押せない');
  await tapOn(page, tid(page, 'fs-zoom-sel'));
  const vb3 = await until(() => vbOf(page), (v) => v[2] < vb0[2] * 0.9);
  const m1 = midCm(d0, p1);
  ok(m1[0] > vb3[0] && m1[0] < vb3[0] + vb3[2] && m1[1] > vb3[1] && m1[1] < vb3[1] + vb3[3], '「選択へ」で、選んだものが、表示の中に来る');
  // 選択を外すと、「選択へ」は、押せない
  await tapBar(page, 'bar-close');
  eq([await tid(page, 'fs-zoom-sel').isDisabled(), await vbOf(page)], [true, vb3], '選択を外しても、表示は、動かない（「選択へ」は、押せなくなる）');
}, phone);

add('G4', '全画面編集で、画面を回す（縦 ⇄ 横）: 横向きでは、操作のボタンが、左右に並ぶ（図の欄は、その間で、高さいっぱい）。選択・見ている場所・図の大きさは、そのまま（図そのものの向きは、変わらない）。回して戻すと、元の表示。横向きの通常の画面からも、ひと押しで入れる', async ({ page }) => {
  const { d0, lay0 } = await openEditor(page);
  const [popA, popB] = itemsNamed(d0, lay0, 'POPパネル（大）');
  const vp = page.viewportSize(), land = { width: 750, height: 340 };
  const turnTo = async (size) => { await page.setViewportSize(size); await until(async () => (await rectOf(page, '.editor.is-full'))?.[2] === size.width); await sleep(400); };
  await enterFs(page);
  const vb0 = await vbOf(page);
  await tapCm(page, ...midCm(d0, popA));
  await until(() => bar(page).count());
  await tapOn(page, tid(page, 'fs-zoom-sel'));
  const vbP = await until(() => vbOf(page), (v) => v[2] < vb0[2] * 0.9);
  const stageP = await stageOf(page), name = await barNameOf(page);
  const cen = (v) => [v[0] + v[2] / 2, v[1] + v[3] / 2];
  // 横向きにする
  await turnTo(land);
  const top = await rectOf(page, '[data-testid="fs-top"]'), bottom = await rectOf(page, '[data-testid="fs-bottom"]'), stageL = await stageOf(page), vbL = await vbOf(page);
  ok(top[0] === 0 && top[3] === land.height && top[2] <= 90, `終了・戻す・全体は、左の縦の帯（${top}）`);
  ok(bottom[0] + bottom[2] === land.width && bottom[3] === land.height && bottom[2] <= 150, `追加・選んだものへの操作は、右の縦の帯（${bottom}）`);
  ok(stageL[0] === top[2] && stageL[0] + stageL[2] === bottom[0] && stageL[3] === land.height, `図の欄は、その間で、高さいっぱい（${stageL}）`);
  for (const id of ['fs-exit', 'fs-undo', 'fs-fit', 'fs-add']) ok(await onScreen(page, tid(page, id)), `横向きでも、「${id}」が、画面の中にある`);
  eq(await barNameOf(page), name, '回しても、選択は、残る');
  ok(near(stageL[2] / vbL[2], stageP[2] / vbP[2], (stageP[2] / vbP[2]) * 0.02), `回しても、図の大きさ（見かけの縮尺）は、同じ（${(stageP[2] / vbP[2]).toFixed(3)} → ${(stageL[2] / vbL[2]).toFixed(3)} px/cm）`);
  const cP = cen(vbP), cL = cen(vbL);
  ok(near(cL[0], cP[0], vbL[2] * 0.25) && near(cL[1], cP[1], vbL[3] * 0.25), `回しても、見ている場所は、ほぼ同じ（中心 ${cP.map(Math.round)} → ${cL.map(Math.round)}）`);
  // 図そのものの向きは、変わらない（横に並んだ 2 枚は、横に並んだまま。データも、変わらない）
  const a = await screenOf(page, ...midCm(d0, popA)), b = await screenOf(page, ...midCm(d0, popB));
  ok(b.x > a.x + 10 && near(a.y, b.y, 2), '図の向きは、変わらない');
  eq(JSON.stringify(await openLayout(page)), JSON.stringify(lay0), '回しても、図のデータは、変わらない');
  // 右の帯: 選んだものへの操作は、帯の中に並ぶ（図の欄に、はみ出さない）
  const xs = await bar(page).locator('.selbar__btns button').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; }));
  ok(xs.length >= 10 && xs.every(([l, r]) => l >= bottom[0] && r <= land.width), '操作のボタンは、右の帯の中');
  // 「数値・名前」は、右から開く（図の表示は、動かない）
  await tapBar(page, 'bar-detail');
  await tid(page, 'fs-sheet-detail').waitFor();
  const sh = await rectOf(page, '[data-testid="fs-sheet-detail"]');
  ok(sh[0] + sh[2] === land.width && sh[3] === land.height && sh[0] >= land.width * 0.4, `横向きの「数値・名前」は、右から開く（${sh}）`);
  eq([await vbOf(page), await stageOf(page)], [vbL, stageL], '欄を開いても、図の欄・表示は、動かない');
  await tapOn(page, tid(page, 'fs-sheet-close'));
  // 縦向きに戻す → 元の表示
  await turnTo(vp);
  const vbBack = await vbOf(page);
  ok(vbBack.every((v, i) => near(v, vbP[i], 1)), `回して戻すと、元の表示（${vbP.map(Math.round)} → ${vbBack.map(Math.round)}）`);
  eq(await barNameOf(page), name, '回して戻しても、選択は、残る');
  // 横向きのまま、操作できる（右の帯の「→」で、5cm 動く）
  await turnTo(land);
  await tapBar(page, 'bar-right');
  await until(() => itemNow(page, popA.id), (i) => i.x > popA.x);
  // 横向きの通常の画面: 「全画面」は、画面の左下に固定（選んだものへの操作の帯にも、下のタブにも、隠れない）。ひと押しで、入り直せる
  await leaveFs(page);
  const hit = await tid(page, 'fs-enter').evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); });
  ok((await onScreen(page, tid(page, 'fs-enter'))) && hit && (await bar(page).count()) === 1, '横向きの通常の画面でも、「全画面」を、そのまま押せる（帯・下のタブに、隠れない）');
  await enterFs(page);
  eq([await rectOf(page, '.editor.is-full'), await barNameOf(page)], [[0, 0, land.width, land.height], name], '横向きのまま、入り直せる（選択は、そのまま）');
}, phone);

add('G5', '全画面編集の中の変更は、その場で保存される。通常の画面に戻っても、編集内容・「元に戻す」の履歴は、そのまま（全画面の中の変更を、通常の画面で取り消せる。通常の画面の変更を、全画面で取り消せる）。再読み込みしても、残る', async ({ page }) => {
  const { d0, lay0 } = await openEditor(page);
  const pop = itemsNamed(d0, lay0, 'POPパネル（大）')[0];
  // 通常の画面で、1 つ変える（→）
  await showFigure(page);
  await sleep(200);
  await tapCm(page, ...midCm(d0, pop));
  await until(() => bar(page).count());
  await tapBar(page, 'bar-right');
  const p1 = await until(() => itemNow(page, pop.id), (i) => i.x > pop.x);
  // 全画面へ → 選択・履歴は、そのまま。全画面で、もう 1 つ変える（↓）
  await enterFs(page);
  ok((await barNameOf(page)).includes('POPパネル（大）'), '通常の画面で選んだものが、全画面でも、選ばれている');
  eq(await tid(page, 'fs-undo').isDisabled(), false, '通常の画面の変更が、全画面の「戻す」の履歴に入っている');
  await tapBar(page, 'bar-down');
  const p2 = await until(() => itemNow(page, pop.id), (i) => i.y > p1.y);
  // 複製 → 全画面の「戻す」で、直前の 1 つだけを取り消す
  await tapBar(page, 'bar-duplicate');
  await until(() => openLayout(page), (l) => l.items.length === lay0.items.length + 1);
  await tapOn(page, tid(page, 'fs-undo'));
  await until(() => openLayout(page), (l) => l.items.length === lay0.items.length);
  eq(JSON.stringify(await itemNow(page, pop.id)), JSON.stringify(p2), '全画面の「戻す」は、直前の 1 つだけを取り消す');
  // 通常の画面に戻る → 編集内容は、そのまま。「元に戻す」で、全画面の中の変更（↓）を取り消せる
  await leaveFs(page);
  eq(JSON.stringify(await itemNow(page, pop.id)), JSON.stringify(p2), '通常の画面に戻っても、編集内容は、そのまま');
  await undoTap(page);
  await until(() => itemNow(page, pop.id), (i) => i.x === p1.x && i.y === p1.y);
  // もう一度、全画面へ → 全画面の「戻す」で、通常の画面の変更（→）も、取り消せる
  await enterFs(page);
  await tapOn(page, tid(page, 'fs-undo'));
  await until(() => itemNow(page, pop.id), (i) => i.x === pop.x && i.y === pop.y);
  eq([await tid(page, 'fs-undo').isDisabled(), JSON.stringify(await openLayout(page))], [true, JSON.stringify(lay0)], '初めの図に戻る（戻すものが、無くなる）');
  // 全画面の中の変更は、その場で保存されている（再読み込みしても、残る。全画面のままには、ならない）
  await tapCm(page, ...midCm(d0, pop));
  await until(() => bar(page).count());
  await tapBar(page, 'bar-rotate');
  await until(() => itemNow(page, pop.id), (i) => i.rot === 90);
  await page.reload();
  await page.waitForSelector('.app__tabs');
  eq([(await itemNow(page, pop.id)).rot, await page.locator('html.kkl-fs').count(), await fsCount(page)], [90, 0, 0], '再読み込みしても、全画面の中の変更が残る（通常の画面で開く）');
}, phone);

add('G6', '位置のロック（スマホ・全画面）: ロックした備品は、なぞっても動かない（拡大中は、図の表示が動く）。回転・傾き・微調整・反転・削除は、押せない。数値の欄も、打てない。複製は、使える（複製は、ロックされない）。鍵の印が、図に出る。押せば選べて、ロックを外すと、また動かせる。ロックだけの変更も、「戻す」で戻る。グループは、まとまりごと', async ({ page }) => {
  const { d0, lay0 } = await openEditor(page);
  const pop = itemsNamed(d0, lay0, 'POPパネル（大）')[0];
  await enterFs(page);
  const vb0 = await vbOf(page);
  const t = await touches(page);
  await tapCm(page, ...midCm(d0, pop));
  await until(() => bar(page).count());
  await tapBar(page, 'bar-lock');
  const locked = await until(() => itemNow(page, pop.id), (i) => i.lock === true);
  eq([await page.locator(`svg.layout-svg [data-lock="${pop.id}"]`).count(), await tid(page, 'bar-lock').getAttribute('aria-pressed'), (await barNameOf(page)).includes('🔒')], [1, 'true', true], '鍵の印が出る。ボタンは、入った状態');
  const dis = async (ids) => Promise.all(ids.map((id) => tid(page, id).isDisabled()));
  eq(await dis(['bar-rotate', 'bar-turn45', 'bar-delete', 'bar-left', 'bar-up', 'bar-down', 'bar-right', 'bar-flip-x', 'bar-flip-y', 'bar-duplicate', 'bar-detail']),
    [true, true, true, true, true, true, true, true, true, false, false], 'ロック中は、回転・傾き・削除・微調整・反転を押せない（複製・数値の欄は、押せる）');
  // なぞっても、動かない
  await t.drag(await screenOf(page, ...midCm(d0, pop)), 36, 30);
  await sleep(200);
  eq(JSON.stringify(await itemNow(page, pop.id)), JSON.stringify(locked), 'ロックしたものは、なぞっても、動かない');
  // 拡大しているときは、ロックしたものの上をなぞると、図の表示が動く（何もない所と同じ）
  await tapOn(page, tid(page, 'fs-zoom-sel'));
  const vb1 = await until(() => vbOf(page), (v) => v[2] < vb0[2] * 0.9);
  await t.drag(await screenOf(page, ...midCm(d0, pop)), -40, -30);
  const vb2 = await vbOf(page);
  ok(vb2[0] > vb1[0] + 5 && vb2[1] > vb1[1] + 5, `ロックしたものの上をなぞると、図の表示が動く（${vb1.map(Math.round)} → ${vb2.map(Math.round)}）`);
  eq(JSON.stringify(await itemNow(page, pop.id)), JSON.stringify(locked), '表示が動いても、ロックしたものは、動かない');
  await tapOn(page, tid(page, 'fs-fit'));
  await until(() => vbOf(page), (v) => same(v, vb0));
  // 「数値・名前」: 位置・大きさ・傾きの欄は、打てない
  await tapBar(page, 'bar-detail');
  await tid(page, 'fs-sheet-detail').waitFor();
  eq([await selNum(page, 'x').isDisabled(), await selNum(page, 'y').isDisabled(), await selNum(page, 'item-w').isDisabled(), await selNum(page, 'angle').isDisabled(), await tid(page, 'lock-hint').count(), await tid(page, 'sel-lock').innerText()],
    [true, true, true, true, 1, 'ロックを外す'], 'ロック中は、位置・大きさ・傾きの欄は、打てない（外し方を、案内する）');
  await tapOn(page, tid(page, 'fs-sheet-close'));
  // 複製は、ロックされない（元は、ロックのまま）
  await tapBar(page, 'bar-duplicate');
  const lay2 = await until(() => openLayout(page), (l) => l.items.length === lay0.items.length + 1);
  const copy = lay2.items.find((i) => !lay0.items.some((o) => o.id === i.id));
  eq([copy.lock, lay2.items.find((i) => i.id === pop.id).lock], [undefined, true], '複製は、ロックされない（元は、ロックのまま）');
  await tapOn(page, tid(page, 'fs-undo'));
  await until(() => openLayout(page), (l) => l.items.length === lay0.items.length);
  // ロックしたものも、押せば選べる → ロックを外す → また動かせる
  await tapCm(page, ...midCm(d0, pop));
  await until(() => bar(page).count());
  eq(await tid(page, 'bar-lock').getAttribute('aria-pressed'), 'true', 'ロックしたものも、押せば選べる');
  await tapBar(page, 'bar-lock');
  await until(() => itemNow(page, pop.id), (i) => i.lock === undefined);
  eq(await page.locator('svg.layout-svg [data-lock]').count(), 0, 'ロックを外すと、鍵の印が消える');
  await t.drag(await screenOf(page, ...midCm(d0, pop)), -18, 12);
  const p3 = await until(() => itemNow(page, pop.id), (i) => i.x !== pop.x || i.y !== pop.y);
  // ロックだけの変更も、「戻す」で戻る（図は、変わらない）
  await tapBar(page, 'bar-lock');
  await until(() => itemNow(page, pop.id), (i) => i.lock === true);
  await tapOn(page, tid(page, 'fs-undo'));
  eq(JSON.stringify(await until(() => itemNow(page, pop.id), (i) => i.lock === undefined)), JSON.stringify(p3), 'ロックだけの変更を、「戻す」で戻せる（位置は、そのまま）');
  // グループは、まとまりごと、ロックされる（1 台をなぞっても、どれも動かない）
  const tables = lay0.items.filter((i) => i.groupId && i.groupId === lay0.items.find((x) => x.groupId).groupId);
  await tapCm(page, ...midCm(d0, tables[0]));
  await until(() => barNameOf(page).catch(() => ''), (s) => s.includes('グループ'));
  await tapBar(page, 'bar-lock');
  await until(() => openLayout(page), (l) => l.items.some((i) => i.groupId === tables[0].groupId && i.lock));
  await t.drag(await screenOf(page, ...midCm(d0, tables[1])), 30, 24);
  await sleep(200);
  const lay5 = await openLayout(page);
  eq(tables.map((tb) => { const n = lay5.items.find((i) => i.id === tb.id); return [n.x, n.y]; }), tables.map((tb) => [tb.x, tb.y]), 'ロックしたグループは、どの 1 台をなぞっても、動かない');
  ok((await page.locator('svg.layout-svg [data-lock]').count()) >= 1, 'グループにも、鍵の印が出る');
}, phone);

add('G7', '複数選択（スマホ・全画面）: 「複数選択」を入れて、備品を順に押すと、選び足せる（もう一度押すと、外れる。何もない所を押しても、外れない）。選んだものの上をなぞると、まとめて動く。まとめて、そろえる・等間隔・ロック・削除ができる。「同じ種類」「すべて」で、まとめて選べる。✕ で、やめる', async ({ page }) => {
  const { d0, lay0 } = await openEditor(page);
  const desks = itemsNamed(d0, lay0, '商談席テーブル');     // 縦に 3 台（90×130cm）
  eq(desks.map((i) => [i.x, i.y]), [[285, 265], [285, 445], [285, 625]], '前提: 商談席テーブルの位置');
  await enterFs(page);
  const t = await touches(page);
  const stage = await stageOf(page), vb0 = await vbOf(page);
  const now = (l, k) => l.items.find((i) => i.id === desks[k].id);
  const named = (re) => until(() => barNameOf(page).catch(() => ''), (s) => re.test(s));
  // 何も選んでいないときの帯から、複数選択を入れる → 備品を、順に押す
  await tapFs(page, 'bar-multi');
  await tid(page, 'multibar').waitFor();
  await tapCm(page, ...midCm(d0, desks[0]));
  await named(/商談席テーブル/);
  await tapCm(page, ...midCm(d0, desks[1]));
  await named(/2 台を選択中/);
  eq([await stageOf(page), await vbOf(page)], [stage, vb0], '選び足しても、図の欄・表示は、動かない');
  // もう一度押すと、外れる。押し直すと、また入る
  await tapCm(page, ...midCm(d0, desks[1]));
  await named(/^(?!.*2 台)/);
  await tapCm(page, ...midCm(d0, desks[1]));
  await named(/2 台を選択中/);
  // 何もない所（会場区画の上）を押しても、選択は、外れない
  await tapCm(page, 700, 800);
  ok(/2 台を選択中/.test(await barNameOf(page)), '何もない所を押しても、選択は、外れない');
  // 選んだものの上をなぞる → まとめて、同じだけ動く（選んでいないものは、動かない）
  await t.drag(await screenOf(page, ...midCm(d0, desks[0])), -10, 10);
  const lay1 = await until(() => openLayout(page), (l) => now(l, 0).x !== 285 || now(l, 0).y !== 265);
  const dx = now(lay1, 0).x - 285, dy = now(lay1, 0).y - 265;
  ok(dx < 0 && dy > 0, `なぞった向きに動く（${dx}, ${dy}）`);
  eq([now(lay1, 1).x - 285, now(lay1, 1).y - 445, now(lay1, 2).x, now(lay1, 2).y], [dx, dy, 285, 625], 'まとめて、同じだけ動く（選んでいないものは、動かない）');
  ok(/2 台を選択中/.test(await barNameOf(page)), 'まとめて動かしたあとも、選択は、そのまま');
  // 3 台目を足して、そろえる・等間隔
  await tapCm(page, ...midCm(d0, desks[2]));
  await named(/3 台を選択中/);
  await tapBar(page, 'bar-detail');
  await tid(page, 'fs-sheet-detail').waitFor();
  await tapOn(page, tid(page, 'align-left'));
  const lay2 = await until(() => openLayout(page), (l) => now(l, 2).x === 285 + dx);
  eq([now(lay2, 0).x, now(lay2, 1).x, now(lay2, 2).x], [285 + dx, 285 + dx, 285 + dx], '左に、そろう');
  eq(await tid(page, 'align-left').isDisabled(), true, 'そろっている間は、押せない');
  await tapOn(page, tid(page, 'distribute-y'));
  const lay3 = await until(() => openLayout(page), (l) => now(l, 1).y !== now(lay2, 1).y);
  const gaps = [now(lay3, 1).y - now(lay3, 0).y - 130, now(lay3, 2).y - now(lay3, 1).y - 130];
  ok(near(gaps[0], gaps[1], 1) && now(lay3, 0).y === now(lay2, 0).y && now(lay3, 2).y === 625, `縦に、等間隔（両端は、動かない。すき間 ${gaps}）`);
  await tapOn(page, tid(page, 'fs-sheet-close'));
  // まとめてロック → 鍵の印が 3 つ。まとめて、外す
  await tapBar(page, 'bar-lock');
  await until(() => openLayout(page), (l) => desks.every((_, k) => now(l, k).lock === true));
  eq([await page.locator('svg.layout-svg [data-lock]').count(), (await barNameOf(page)).includes('ロックを含む')], [3, true], '3 台に、鍵の印');
  await t.drag(await screenOf(page, now(lay3, 0).x + 45, now(lay3, 0).y + 65), 30, 0);
  await sleep(200);
  eq(JSON.stringify((await openLayout(page)).items), JSON.stringify((await until(() => openLayout(page), (l) => desks.every((_, k) => now(l, k).lock === true))).items), 'ロックを含む間は、まとめて、動かない');
  eq(now(await openLayout(page), 0).x, 285 + dx, 'ロックを含む間は、まとめて、動かない（位置）');
  await tapBar(page, 'bar-lock');
  await until(() => openLayout(page), (l) => desks.every((_, k) => now(l, k).lock === undefined));
  // ✕ で、選択と、複数選択が、終わる
  await tapBar(page, 'bar-close');
  eq([await bar(page).count(), await tid(page, 'multibar').count(), await tid(page, 'fs-idle').count()], [0, 0, 1], '✕ で、選択と、複数選択が、終わる');
  // 1 つ選んでから、帯の「複数選択」→「同じ種類」: 同じ種類の備品が、すべて選ばれる → まとめて削除 → 「戻す」
  const stools = itemsNamed(d0, lay0, '椅子（その他）');
  await tapCm(page, ...midCm(d0, stools[0]));
  await named(/椅子（その他）/);
  await tapBar(page, 'bar-multi');
  await tapBar(page, 'bar-same');
  await named(new RegExp(`${stools.length} 台を選択中`));
  await tapBar(page, 'bar-delete');
  await until(() => openLayout(page), (l) => l.items.length === lay0.items.length - stools.length);
  await tapOn(page, tid(page, 'fs-undo'));
  await until(() => openLayout(page), (l) => l.items.length === lay0.items.length);
  // 「すべて」: 備品が、すべて選ばれる
  await tid(page, 'multibar').waitFor();
  await tapFs(page, 'bar-all');
  await named(new RegExp(`${lay0.items.length} 台を選択中`));
  await tapBar(page, 'bar-close');
  eq([await bar(page).count(), await tid(page, 'fs-idle').count()], [0, 1], '✕ で、やめる');
}, phone);

add('G8', 'PC でも、全画面編集・位置のロック・複数選択を使える: Shift を押しながらクリックで、選び足す（ドラッグ・矢印キーで、まとめて動く）。ロックしたものは、ドラッグ・矢印キー・Delete で、動かない・消えない。ロックだけの変更では、版は、進まない。ロックは、PNG・書き出すファイルには、入らない。「全画面」で、図が、ウィンドウいっぱいになり、「数値・名前」は、右に開く。Esc で、開いた欄 → 全画面の順に、閉じる。周辺環境も、ロックできる', async ({ page }) => {
  const { d0, lay0 } = await openEditor(page);
  const [popA, popB] = itemsNamed(d0, lay0, 'POPパネル（大）');
  const vp = page.viewportSize();
  const get = (l, it) => l.items.find((i) => i.id === it.id);
  const at = (it) => screenOf(page, ...midCm(d0, it));
  const shiftClick = async (q) => { await page.keyboard.down('Shift'); await page.mouse.click(q.x, q.y); await page.keyboard.up('Shift'); };
  const dragBy = async (q, dx, dy) => { await page.mouse.move(q.x, q.y); await page.mouse.down(); await page.mouse.move(q.x + dx, q.y + dy, { steps: 6 }); await page.mouse.up(); await sleep(200); };
  // (1) 通常の画面: Shift を押しながらクリックで、選び足す。ドラッグで、まとめて動く。Ctrl+Z で戻る
  await showFigure(page);
  await sleep(200);
  let q = await at(popA);
  await page.mouse.click(q.x, q.y);
  await until(() => selPanel(page).innerText(), (s) => s.includes('POPパネル（大）'));
  await shiftClick(await at(popB));
  await until(() => selPanel(page).innerText(), (s) => s.includes('2 台を選択中'));
  await dragBy(await at(popA), -24, 30);
  const lay1 = await until(() => openLayout(page), (l) => get(l, popA).x !== popA.x || get(l, popA).y !== popA.y);
  eq([get(lay1, popB).x - popB.x, get(lay1, popB).y - popB.y], [get(lay1, popA).x - popA.x, get(lay1, popA).y - popA.y], 'ドラッグで、まとめて、同じだけ動く');
  await page.keyboard.press('Control+z');
  await until(() => openLayout(page), (l) => get(l, popA).x === popA.x && get(l, popA).y === popA.y && get(l, popB).x === popB.x);
  // (2) PNG を出す（→「出力済み」）。ロックだけの変更では、版は、進まない。PNG も、変わらない（鍵の印は、出力に入らない）
  const png0 = await exportPng(page);
  eq(await versionStatus(page), 'issued', '出力すると、「出力済み」');
  const v0 = (await openLayout(page)).version;
  await showFigure(page);
  await sleep(200);
  q = await at(popA);
  await page.mouse.click(q.x, q.y);
  await until(() => selPanel(page).innerText(), (s) => s.includes('POPパネル（大）'));
  await clickOn(page, selPanel(page).locator('[data-testid="sel-lock"]'));
  const lk = await until(() => openLayout(page), (l) => get(l, popA).lock === true);
  eq([lk.version, await versionStatus(page), await page.locator(`svg.layout-svg [data-lock="${popA.id}"]`).count()], [v0, 'issued', 1], 'ロックだけの変更では、版は、進まない（出力済みのまま。図には、鍵の印）');
  const png1 = await exportPng(page);
  const shot = async (buf) => JSON.stringify(await pixelsOf(page, buf, 'image/png', Array.from({ length: 400 }, (_, k) => [40 + (k % 20) * 60, 40 + Math.floor(k / 20) * 40])));
  eq(await shot(png1), await shot(png0), 'ロックしても、PNG の出力は、変わらない（鍵の印は、出力に入らない）');
  // (3) ロックしたものは、ドラッグ・矢印キー・Delete で、動かない・消えない
  await showFigure(page);
  await sleep(200);
  await dragBy(await at(popA), 40, 40);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Delete');
  await sleep(300);
  eq(JSON.stringify(get(await openLayout(page), popA)), JSON.stringify(get(lk, popA)), 'ロックしたものは、ドラッグ・矢印キー・Delete で、動かない・消えない');
  eq((await openLayout(page)).items.length, lay0.items.length, 'ロックしたものは、消えない');
  // (4) ファイルに書き出しても、ロックは、入らない
  const [dl] = await Promise.all([page.waitForEvent('download'), clickOn(page, tid(page, 'file-export'))]);
  const file = JSON.parse((await saved(dl)).toString('utf8'));
  eq([file.layout.items.length, JSON.stringify(file).includes('"lock"')], [lay0.items.length, false], '書き出したファイルに、ロックは、入らない');
  // (5) 全画面（PC）: 図が、ウィンドウいっぱい。「数値・名前」は、右に開く（図の欄の大きさ・表示は、動かない）
  await enterFs(page, clickOn);
  eq(await rectOf(page, '.editor.is-full'), [0, 0, vp.width, vp.height], '全画面の枠は、ウィンドウいっぱい');
  const stage = await stageOf(page), vb = await vbOf(page);
  ok(stage[2] === vp.width && stage[3] >= vp.height * 0.85, `図の欄（${stage}）は、ウィンドウの幅いっぱい・高さの 85% 以上`);
  ok((await barNameOf(page)).includes('POPパネル（大）'), '全画面でも、選択は、そのまま');
  await tid(page, 'bar-detail').click();
  const sh = await until(() => rectOf(page, '[data-testid="fs-sheet-detail"]'));
  ok(sh[0] + sh[2] === vp.width && sh[2] <= vp.width * 0.4 && sh[1] >= stage[1], `「数値・名前」は、右に開く（${sh}）`);
  eq([await stageOf(page), await vbOf(page)], [stage, vb], '欄を開いても、図の欄・表示は、動かない');
  // Esc: 開いた欄 → 全画面の順に、閉じる
  await page.keyboard.press('Escape');
  await until(async () => (await tid(page, 'fs-sheet-detail').count()) === 0);
  eq(await fsCount(page), 1, 'Esc の 1 回目は、欄だけを閉じる');
  // 全画面の中: ロックを外す（版は、進まない）→ Shift を押しながらクリックで、選び足す → 矢印キーで、まとめて動く（図が変わるので、版が進む）
  await tid(page, 'bar-lock').click();
  eq((await until(() => openLayout(page), (l) => get(l, popA).lock === undefined)).version, v0, 'ロックを外すだけでは、版は、進まない');
  await shiftClick(await at(popB));
  await until(() => barNameOf(page), (s) => /2 台を選択中/.test(s));
  await page.keyboard.press('ArrowDown');
  const lay5 = await until(() => openLayout(page), (l) => get(l, popA).y > popA.y);
  eq([get(lay5, popB).y - popB.y, lay5.version > v0], [get(lay5, popA).y - popA.y, true], '矢印キーで、まとめて動く（図が変わるので、版が進む）');
  await page.keyboard.press('Escape');
  await until(async () => (await fsCount(page)) === 0);
  eq([await page.locator('html.kkl-fs').count(), (await selPanel(page).innerText()).includes('2 台を選択中')], [0, true], 'Esc で、通常の画面に戻る（選択は、そのまま）');
  // (6) 周辺環境も、ロックできる（数値の欄は、打てない。ドラッグしても、動かない）
  await layerTo(page, '周辺環境（雛形）');
  const deco = lay0.env.find((e) => e.label === 'DECO HOME');
  await showFigure(page);
  await sleep(200);
  q = await screenOf(page, deco.x + deco.w / 2, deco.y + deco.h / 2);
  await page.mouse.click(q.x, q.y);
  await selPanel(page).locator('[data-testid="env-size"]').waitFor();
  await clickOn(page, selPanel(page).locator('[data-testid="sel-lock"]'));
  await until(() => openLayout(page), (l) => l.env.find((e) => e.id === deco.id).lock === true);
  eq([await selNum(page, 'x').isDisabled(), await selNum(page, 'w').isDisabled(), await tid(page, 'lock-hint').count(), await page.locator(`svg.layout-svg [data-lock="${deco.id}"]`).count()], [true, true, 1, 1], '周辺環境のロック: 数値の欄は、打てない。鍵の印が出る');
  await showFigure(page);
  await sleep(200);
  await dragBy(await screenOf(page, deco.x + deco.w / 2, deco.y + deco.h / 2), -60, 30);
  const e1 = (await openLayout(page)).env.find((e) => e.id === deco.id);
  eq([e1.x, e1.y, e1.w, e1.h], [deco.x, deco.y, deco.w, deco.h], 'ロックした周辺環境は、ドラッグしても、動かない');
});

add('G9', '会場の雛形の編集でも、全画面編集を使える（スマホ）: 周辺環境・図形を「＋ 追加」から足せる。備品・複数選択は、出ない（雛形には、備品を置かない）。ロックした周辺環境は、なぞっても動かない。「終了」で、会場の画面に戻る', async ({ page }) => {
  await loadSample(page);
  await tab(page, '会場');
  const card = page.locator('[data-testid="venue-card"]').first();
  await tapOn(page, card.locator('[data-testid="venue-edit-template"]'));
  await page.waitForSelector('svg.layout-svg');
  const env0 = (await appData(page)).venues[0].template.env;
  const vp = page.viewportSize();
  await enterFs(page);
  eq(await rectOf(page, '.editor.is-full'), [0, 0, vp.width, vp.height], '雛形の編集でも、全画面の枠は、画面いっぱい');
  eq([await tid(page, 'fs-bottom').locator('[data-testid="bar-multi"]').count(), await tid(page, 'fs-sync').count()], [0, 1], '雛形の編集では、複数選択は、出ない（保存の状態は、出る）');
  await tapOn(page, tid(page, 'fs-add'));
  const add1 = tid(page, 'fs-sheet-add');
  await add1.waitFor();
  eq([await add1.locator('[data-testid^="quick-part-"]').count(), (await add1.locator('[data-testid^="quick-env-"]').count()) > 0, (await add1.locator('[data-testid^="quick-free-"]').count()) > 0], [0, true, true], '「追加」の欄: 周辺環境・図形だけ（備品は、出ない）');
  await tapOn(page, add1.locator('[data-testid="quick-env-shop"]'));
  const env1 = await until(async () => (await appData(page)).venues[0].template.env, (e) => e.length === env0.length + 1);
  const shop = env1.find((e) => !env0.some((o) => o.id === e.id));
  await until(async () => (await tid(page, 'fs-sheet-add').count()) === 0 && (await bar(page).count()) === 1);
  // ロック → なぞっても、動かない
  await tapBar(page, 'bar-lock');
  await until(async () => (await appData(page)).venues[0].template.env.find((e) => e.id === shop.id), (e) => e.lock === true);
  const t = await touches(page);
  await t.drag(await screenOf(page, shop.x + shop.w / 2, shop.y + shop.h / 2), 30, 24);
  await sleep(200);
  const e2 = (await appData(page)).venues[0].template.env.find((e) => e.id === shop.id);
  eq([e2.x, e2.y], [shop.x, shop.y], 'ロックした周辺環境は、なぞっても、動かない');
  await leaveFs(page);
  eq([await page.locator('html.kkl-fs').count(), await card.locator('[data-testid="venue-edit-template"]').innerText()], [0, '雛形を閉じる'], '「終了」で、会場の画面（雛形の編集）に戻る');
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
    // 確認・入力の窓: ふだんは、すべて「OK」（入力は、空）。項目の中で、答えを変えられる（confirm を false にすると「キャンセル」・prompt に、入力する文字）。出た窓は、log に残す
    const dialogs = { prompt: '', confirm: true, log: [] };
    page.on('dialog', (d) => {
      dialogs.log.push({ type: d.type(), message: d.message() });
      if (d.type() === 'prompt') return d.accept(dialogs.prompt);
      return d.type() === 'confirm' && !dialogs.confirm ? d.dismiss() : d.accept();
    });
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.setDefaultTimeout(8000);
    let detail = '';
    try {
      await page.goto(server.base);
      await s.fn({ page, dialogs });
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
