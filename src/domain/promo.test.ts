// 販促物の控え（Version 7.1。domain/promo.ts）。
// 守りたいこと:
//   - 控えは、案件の図（パーツ）の中の写し。あとで販促物を作り直しても、過去の案件の控えは、変わらない（別の正本を、指さない）
//   - 図（PDF・画像）・図の指紋・版・個数・レイアウトのファイルには、関係しない（控えを書いても、出力済みの版は、そのまま）
//   - 原本（印刷用のデータ）は、持たない。持つのは、場所（開いてよいのは、http・https だけ）と、小さいプレビュー画像
//   - 保存されていた値は、そのまま信じない（形の違うもの・長すぎるもの・大きすぎる画像は、外す）
//   - 何も変わらない操作では、同じレイアウトを返す（「元に戻す」の履歴・保存を、増やさない）
import { describe, expect, it } from 'vitest';
import { Layout, PartImage, PartType, Project, Promo } from '../types';
import { countParts } from './calc';
import { IMG_TOTAL_MAX, figureModel, fingerprint, imageId } from './figure';
import {
  addPart, bumpIfIssued, duplicateItems, emptyLayout, flipItems, hydrateLayout, moveItems, removeItems, resetItemSize, rotateItem, rotateItems, setItemsText, sizeItem,
  turnItems, undoTo, updateItem,
} from './layout';
import { buildLayoutFile } from './layoutFile';
import {
  PROMO_BOOK_MAX, PROMO_IMG_HARD_MAX, PROMO_IMG_MAX_CHARS, PROMO_IMG_TOTAL_MAX, PROMO_LIMITS, cleanPromo, hydratePromoImages, isPromoCategory, onlyPromoChanged,
  promoBook, promoLink, promoOf, promoRows, promoTitle, setPromo, usedPromoImages,
} from './promo';
import { defaultPartTypes, duplicateProject } from './seed';
import { mkProject } from './testkit';

const parts = defaultPartTypes();
const part = (id: string): PartType => parts.find((p) => p.id === id)!;
/** 架空の画像（中身は、形だけ。番号は、画像から決まる） */
const jpeg = (tail: string): PartImage => ({ src: `data:image/jpeg;base64,/9j/4AAQ${tail}`, w: 283, h: 400 });
const A = jpeg('AAAA'), B = jpeg('BBBB');
const idA = imageId(A.src), idB = imageId(B.src);
/** POP（大）2 枚・バナー 1 本・テーブル 1 台を置いた図 */
function fixture(): { l: Layout; pop1: string; pop2: string; banner: string; table: string } {
  let l = emptyLayout();
  for (const id of ['pt-pop-l', 'pt-pop-l', 'pt-banner', 'pt-table']) l = addPart(l, part(id));
  const [pop1, pop2, banner, table] = l.items.map((i) => i.id);
  return { l, pop1, pop2, banner, table };
}
const item = (l: Layout, id: string) => l.items.find((i) => i.id === id)!;
const CTX = { mode: 'project' as const, projectName: '案件', venueName: '北街モール（中央広場）', startDate: '2027-03-09', endDate: '2027-03-12' };
const fpOf = (l: Layout) => fingerprint(figureModel(l, parts, CTX));

describe('控えの形を整える（cleanPromo・promoOf）', () => {
  it('文字の項目と、画像の番号だけを残す。空白だけの項目・文字でないもの・番号の形でない画像は、外す', () => {
    expect(cleanPromo({ name: '体験メニュー', ver: 'v2', size: 'A1', url: 'https://example.com/a.pdf', memo: '入口の右', img: idA, extra: 1 }))
      .toEqual({ name: '体験メニュー', ver: 'v2', size: 'A1', url: 'https://example.com/a.pdf', memo: '入口の右', img: idA });
    expect(cleanPromo({ name: '   ', ver: 5, size: null, img: 'x' })).toBeUndefined();
    expect(cleanPromo({ name: ' 前後の空白は、そのまま ' })).toEqual({ name: ' 前後の空白は、そのまま ' });
    expect(cleanPromo({ img: 'ABCDEF01234567' })).toBeUndefined();                      // 大文字は、番号の形ではない
    for (const v of [null, undefined, 'x', 5, [], [{ name: 'a' }]]) expect(cleanPromo(v), JSON.stringify(v)).toBeUndefined();
  });
  it('長すぎる文字は、上限で切る。絵文字などの 2 つ組の文字の途中では、切らない', () => {
    const long = cleanPromo({ name: 'あ'.repeat(200), ver: 'v'.repeat(200), size: 's'.repeat(200), url: `https://example.com/${'u'.repeat(900)}`, memo: 'め'.repeat(900) })!;
    expect([long.name!.length, long.ver!.length, long.size!.length, long.url!.length, long.memo!.length])
      .toEqual([PROMO_LIMITS.name, PROMO_LIMITS.ver, PROMO_LIMITS.size, PROMO_LIMITS.url, PROMO_LIMITS.memo]);
    const emoji = cleanPromo({ ver: `${'v'.repeat(PROMO_LIMITS.ver - 1)}😀` })!;
    expect(emoji.ver).toBe('v'.repeat(PROMO_LIMITS.ver - 1));                            // 半分だけ残さない
    expect(encodeURIComponent(emoji.ver!)).toBeTruthy();                                // 壊れた文字が残っていれば、ここで例外になる
  });
  it('パーツの控えは、いつも、整えてから読む（無ければ null）', () => {
    expect(promoOf({})).toBeNull();
    expect(promoOf({ promo: { name: 'a', junk: 1 } as unknown as Promo })).toEqual({ name: 'a' });
    expect(promoOf({ promo: {} })).toBeNull();
  });
});

describe('控えを書き換える（setPromo）', () => {
  it('そのパーツの、その項目だけが変わる。ほかのパーツ・位置・個数は、変わらない', () => {
    const { l, pop1, pop2 } = fixture();
    const a = setPromo(l, pop1, { name: '体験メニュー', ver: 'v2' });
    expect(item(a, pop1).promo).toEqual({ name: '体験メニュー', ver: 'v2' });
    expect(item(a, pop2)).toBe(item(l, pop2));
    expect({ ...item(a, pop1), promo: undefined }).toEqual({ ...item(l, pop1), promo: undefined });
    expect(countParts(a)).toEqual(countParts(l));
    const b = setPromo(a, pop1, { memo: '入口の右', img: idA });
    expect(item(b, pop1).promo).toEqual({ name: '体験メニュー', ver: 'v2', memo: '入口の右', img: idA });
  });
  it('空の文字・null は、その項目を消す。中身が無くなれば、控えそのものを外す（項目ごと、残さない）', () => {
    const { l, pop1 } = fixture();
    const a = setPromo(l, pop1, { name: '体験メニュー', img: idA });
    const b = setPromo(a, pop1, { img: null });
    expect(item(b, pop1).promo).toEqual({ name: '体験メニュー' });
    const c = setPromo(b, pop1, { name: '' });
    expect('promo' in item(c, pop1)).toBe(false);
    expect(c.items).toEqual(l.items);
  });
  it('変わらないとき・相手が無いときは、同じレイアウトを返す', () => {
    const { l, pop1 } = fixture();
    expect(setPromo(l, pop1, { name: '' })).toBe(l);
    expect(setPromo(l, pop1, {})).toBe(l);
    expect(setPromo(l, 'no-such-item', { name: 'a' })).toBe(l);
    const a = setPromo(l, pop1, { name: '体験メニュー' });
    expect(setPromo(a, pop1, { name: '体験メニュー' })).toBe(a);
    expect(setPromo(a, pop1, { ver: '   ' })).toBe(a);                                   // 空白だけは、無いもの
  });
});

describe('控えは、図・版・個数・ファイルに関係しない', () => {
  const { l, pop1, banner } = fixture();
  const withPromo = setPromo(setPromo(l, pop1, { name: '体験メニュー ポスター', ver: 'v2', size: 'A1', url: 'https://example.com/print/a1.pdf', memo: '入口の右', img: idA }), banner, { name: 'ブランドバナー' });
  it('図の内容（指紋）は、控えを書いても、変わらない（出力済みの版は、そのまま）', () => {
    expect(fpOf(withPromo)).toEqual(fpOf(l));
    expect(JSON.stringify(figureModel(withPromo, parts, CTX))).not.toMatch(/体験メニュー|example\.com|入口の右|ブランドバナー/);
  });
  it('控えだけの変更かどうかを、見分ける（控えだけなら、版を進めない）', () => {
    expect(onlyPromoChanged(l, withPromo)).toBe(true);
    expect(onlyPromoChanged(withPromo, l)).toBe(true);
    expect(onlyPromoChanged(l, l)).toBe(true);
    const moved = moveItems(withPromo, [pop1], 50, 0, parts, 0);
    expect(onlyPromoChanged(l, moved)).toBe(false);                                     // 位置も変わった
    expect(onlyPromoChanged(l, updateItem(l, pop1, { label: 'POP-A' }))).toBe(false);    // 図に出る名前
    expect(onlyPromoChanged(l, removeItems(l, [pop1]))).toBe(false);
    expect(onlyPromoChanged(l, { ...withPromo, notes: 'メモ' })).toBe(false);            // 図のほかの項目
    expect(onlyPromoChanged(l, { ...withPromo, width: l.width + 100 })).toBe(false);
  });
  it('控えだけの変更かどうかは、中身で見分ける（共有データでは、保存のたびに、同じ内容の、別の入れ物になる）', () => {
    /** 保存して、読み直したもの（中身は同じ・入れ物は、すべて別） */
    const reload = (x: Layout): Layout => hydrateLayout(JSON.parse(JSON.stringify(x)) as Layout);
    /** 項目の順番を、逆にしたもの（保存先から届く順番は、決まっていない） */
    const flip = (v: unknown): unknown => (Array.isArray(v) ? v.map(flip)
      : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v as Record<string, unknown>).reverse().map(([k, x]) => [k, flip(x)])) : v);
    const zone = { ...withPromo, env: [...withPromo.env, { id: 'z1', kind: 'zone' as const, x: 10, y: 10, w: 200, h: 100, label: '受付' }] };
    for (const base of [withPromo, zone]) {
      const bare: Layout = { ...base, items: base.items.map(({ promo: _p, ...rest }) => rest) };
      const far = reload(base);
      expect(far).not.toBe(base);
      expect(far.items).not.toBe(base.items);
      expect(far.env).not.toBe(base.env);                                               // 前提: 入れ物は、別
      expect(onlyPromoChanged(bare, far)).toBe(true);
      expect(onlyPromoChanged(far, bare)).toBe(true);
      expect(onlyPromoChanged(flip(bare) as Layout, far)).toBe(true);                    // 項目の順番は、見ない
      expect(onlyPromoChanged({ ...bare, bg: undefined, paper: undefined }, far)).toBe(true);   // 値の無い項目は、無いのと同じ
      // 出力のあとで、控えだけを「元に戻す」とき（components/LayoutEditor.tsx の undo）: 戻る先（控えを書く前）に、いまの版・出力の記録を重ねて、見比べる
      const issued: Layout = reload({ ...base, version: 3, issued: [{ version: 3, issuedAt: '2027-03-01' }] });
      expect(onlyPromoChanged({ ...bare, version: issued.version, issued: issued.issued }, issued)).toBe(true);
      expect(onlyPromoChanged(bare, issued)).toBe(false);                                // 版・出力の記録が違えば、同じ図とは、言わない
      // 中身が違えば、入れ物が別でも、見逃さない
      expect(onlyPromoChanged(bare, reload(moveItems(base, [pop1], 50, 0, parts, 0)))).toBe(false);
      expect(onlyPromoChanged(bare, reload({ ...base, items: [...base.items].reverse() }))).toBe(false);   // 重なりの順
      expect(onlyPromoChanged(bare, reload({ ...base, notes: 'メモ' }))).toBe(false);
    }
    const moved = { ...zone, env: zone.env.map((e) => (e.id === 'z1' ? { ...e, x: 15 } : e)) };
    expect(onlyPromoChanged(zone, reload(moved))).toBe(false);                           // 周辺環境の中の 1 項目
    expect(onlyPromoChanged(reload(zone), reload(zone))).toBe(true);
  });
  it('レイアウトのファイルには、控えを入れない（ファイルは、図に出るものだけ。原本の場所は、内部の情報）', () => {
    const text = JSON.stringify(buildLayoutFile('北街モール（中央広場）', withPromo, parts));
    expect(text).not.toMatch(/promo|体験メニュー|example\.com|入口の右|ブランドバナー/);
    expect(text).toBe(JSON.stringify(buildLayoutFile('北街モール（中央広場）', l, parts)));
  });
  it('パーツの複製・案件の複製には、控えも、プレビュー画像も、引き継ぐ（複製した先を直しても、元は変わらない）', () => {
    const d = duplicateItems(withPromo, [pop1], parts);
    const copy = item(d.layout, d.ids[0]);
    expect(copy.promo).toEqual(item(withPromo, pop1).promo);
    const edited = setPromo(d.layout, copy.id, { ver: 'v3' });
    expect(item(edited, pop1).promo!.ver).toBe('v2');
    const p: Project = mkProject({ layout: withPromo, promoImages: { [idA]: A } });
    const q = duplicateProject(p);
    expect(q.layout.items.map((i) => i.promo)).toEqual(withPromo.items.map((i) => i.promo));
    expect(q.promoImages).toEqual({ [idA]: A });
    expect(q.promoImages).not.toBe(p.promoImages);
    q.layout.items[0].promo!.name = '作り直した版';
    expect(item(p.layout, pop1).promo!.name).toBe('体験メニュー ポスター');
  });
});

describe('図の操作は、控えを落とさない（図を直す関数は、パーツの、ほかの項目を、そのまま残す）', () => {
  it('動かす・回す・傾ける・大きさを変える・反転する・文字を変える・表示名を変える・版を進める・読み直す、のどれでも、控えは、そのまま', () => {
    const { l, pop1, pop2 } = fixture();
    const promo: Promo = { name: '体験メニュー ポスター', ver: 'v2', size: 'A1', url: 'https://example.com/print/a1.pdf', memo: '入口の右', img: idA };
    const start = setPromo(l, pop1, promo);
    const steps: [string, (x: Layout) => Layout][] = [
      ['動かす', (x) => moveItems(x, [pop1], 55, 35, parts, 5)],
      ['90° 回す', (x) => rotateItem(x, pop1, parts)],
      ['まとめて回す', (x) => rotateItems(x, [pop1, pop2], parts)],
      ['45° 傾ける', (x) => turnItems(x, [pop1], 45, parts)],
      ['大きさを変える', (x) => sizeItem(x, pop1, { w: 90, h: 140 }, parts)],
      ['大きさを戻す', (x) => resetItemSize(x, [pop1], parts)],
      ['反転する', (x) => flipItems(x, [pop1, pop2], 'x', parts)],
      ['文字の向き・大きさ', (x) => setItemsText(x, [pop1], { angle: 90, size: 20 })],
      ['表示名', (x) => updateItem(x, pop1, { label: '入口 POP' })],
      ['ほかのパーツを足す', (x) => addPart(x, part('pt-chair'))],
      ['ほかのパーツを消す', (x) => removeItems(x, [pop2])],
      ['版を進める', (x) => bumpIfIssued({ ...x, issued: [{ version: x.version, issuedAt: '2027-03-01' }] })],
      ['保存して読み直す', (x) => hydrateLayout(JSON.parse(JSON.stringify(x)) as Layout)],
    ];
    let cur = start;
    for (const [what, fn] of steps) {
      const next = fn(cur);
      expect(next, what).not.toBe(cur);                                                  // 前提: その操作で、図が変わっている
      expect(promoOf(item(next, pop1)), what).toEqual(promo);
      cur = next;
    }
    // 「元に戻す」で、控えを書く前に戻せる（控えも、図の一部として、履歴に乗る）
    expect(promoOf(item(undoTo(cur, l), pop1))).toBeNull();
    expect(promoOf(item(undoTo(l, start), pop1))).toEqual(promo);
  });
});

describe('プレビュー画像', () => {
  it('図で使っている画像の番号を、重複なく集める（使っていない画像を、案件から外すのに使う）', () => {
    const { l, pop1, pop2, banner } = fixture();
    const a = setPromo(setPromo(setPromo(l, pop1, { img: idA }), pop2, { img: idA }), banner, { img: idB, name: 'バナー' });
    expect(usedPromoImages(a)).toEqual([idA, idB]);
    expect(usedPromoImages(removeItems(a, [banner]))).toEqual([idA]);
    expect(usedPromoImages(l)).toEqual([]);
  });
  it('保存されていた画像は、形の正しいものだけを受け取る（画像でないもの・番号の合わないもの・大きすぎるものは、外す）', () => {
    const big: PartImage = { src: `data:image/jpeg;base64,${'A'.repeat(PROMO_IMG_HARD_MAX)}`, w: 400, h: 400 };
    const raw = { [idA]: A, [idB]: { ...B, w: 0 }, wrong: A, [imageId(big.src)]: big, x: 'not-an-image' };
    expect(hydratePromoImages(raw)).toEqual({ [idA]: A });
    for (const v of [null, undefined, 'x', [], {}, { [idA]: { src: 'http://example.com/a.jpg', w: 1, h: 1 } }]) expect(hydratePromoImages(v), JSON.stringify(v)).toBeUndefined();
  });
  it('大きさの決まり: 1 枚は小さく、合計は、図に置く画像と合わせても、共有データの 1 件の上限（1MB）に、十分な余裕を残す', () => {
    expect(PROMO_IMG_MAX_CHARS).toBeLessThanOrEqual(30_000);
    expect(PROMO_IMG_HARD_MAX).toBeGreaterThan(PROMO_IMG_MAX_CHARS);
    expect(PROMO_IMG_TOTAL_MAX).toBeGreaterThanOrEqual(PROMO_IMG_MAX_CHARS * 8);          // 上限いっぱいの画像でも、8 種類は持てる
    expect(PROMO_IMG_TOTAL_MAX).toBeLessThanOrEqual(IMG_TOTAL_MAX);
    // 前の版のアプリが、図に置く画像だけを上限まで足した場合でも（プレビュー画像の分を、勘定に入れない）、合わせて 700KB を超えない
    expect(PROMO_IMG_TOTAL_MAX + IMG_TOTAL_MAX).toBeLessThanOrEqual(700_000);
  });
});

describe('原本の場所（開いてよいのは、http・https だけ）', () => {
  it('http・https の場所は、開ける。前後の空白は、除く', () => {
    expect(promoLink('https://example.com/print/a1.pdf')).toBe('https://example.com/print/a1.pdf');
    expect(promoLink('  http://example.com/x  ')).toBe('http://example.com/x');
    expect(promoLink('HTTPS://Example.com/A')).toBe('https://example.com/A');
  });
  it('ほかの種類（スクリプト・端末の中のファイル など）・場所として読めないものは、開かない', () => {
    for (const v of ['javascript:alert(1)', ' javascript:alert(1)', 'data:text/html,<b>x</b>', 'file:///etc/passwd', 'example.com/a.pdf', '/print/a1.pdf', 'https://', 'http:// bad host/', '', '   ', undefined]) {
      expect(promoLink(v), String(v)).toBeNull();
    }
  });
});

describe('販促物の一覧（promoRows・promoTitle）', () => {
  it('控えのあるパーツと、控えの無いバナー・POP（未設定）を、置いた順に並べる。番号は、控えのあるものにだけ付く', () => {
    const { l, pop1, pop2, banner, table } = fixture();
    expect(promoRows(l, parts).map((r) => [r.itemId, r.no, r.promo])).toEqual([[pop1, 0, null], [pop2, 0, null], [banner, 0, null]]);
    const a = setPromo(setPromo(l, pop2, { name: '体験メニュー' }), table, { name: '卓上の案内', memo: 'テーブルの中央' });
    const rows = promoRows(a, parts);
    expect(rows.map((r) => [r.itemId, r.no])).toEqual([[pop1, 0], [pop2, 1], [banner, 0], [table, 2]]);
    expect(rows[3].promo).toEqual({ name: '卓上の案内', memo: 'テーブルの中央' });
    // パーツを動かしても、番号は変わらない
    expect(promoRows(moveItems(a, [pop2], 300, 200, parts, 0), parts).map((r) => r.no)).toEqual([0, 1, 0, 2]);
  });
  it('行の名前は、図の上の表示名（改行は、空白に）。図に名前の出ないパーツは、種類の名前', () => {
    const { l, pop1, table } = fixture();
    const a = setPromo(updateItem(setPromo(l, table, { name: '卓上の案内' }), pop1, { label: '入口\nPOP' }), pop1, { name: '体験メニュー' });
    const rows = promoRows(a, parts);
    expect(rows.find((r) => r.itemId === pop1)!.label).toBe('入口 POP');
    expect(rows.find((r) => r.itemId === table)!.label.length).toBeGreaterThan(0);
    // 種別が消えたパーツ（パーツマスタから消した）でも、控えがあれば、一覧に出る
    expect(promoRows(a, parts.filter((p) => p.id !== 'pt-table')).find((r) => r.itemId === table)!.label).toBe('パーツ');
  });
  it('バナー・POP の区分だけを、「未設定」として出す', () => {
    expect(['pop', 'banner', 'table', 'chair', 'display', 'partition', 'other', undefined].map((c) => isPromoCategory(c as PartType['category'])))
      .toEqual([true, true, false, false, false, false, false, false]);
  });
  it('1 行の文は、名称（版）。名称が無ければ「（名称なし）」', () => {
    expect(promoTitle({ name: '体験メニュー', ver: 'v2' })).toBe('体験メニュー（v2）');
    expect(promoTitle({ name: '体験メニュー' })).toBe('体験メニュー');
    expect(promoTitle({ ver: 'v2', img: idA })).toBe('（名称なし）（v2）');
  });
});

describe('これまでに使った販促物（案件の控えから、その場で集める。正本は、作らない）', () => {
  const mk = (name: string, startDate: string, promos: (Promo | undefined)[], promoImages?: Record<string, PartImage>): Project => {
    let l = emptyLayout();
    for (const _ of promos) l = addPart(l, part('pt-pop-l'));
    const ids = l.items.map((i) => i.id);
    promos.forEach((p, k) => { if (p) l = setPromo(l, ids[k], p); });
    return mkProject({ id: name, name, startDate, endDate: startDate, layout: l, ...(promoImages ? { promoImages } : {}) });
  };
  it('新しい案件のものから並ぶ。同じ内容は、1 件にまとめる。設置メモは、写さない（その場所のものなので）', () => {
    const old = mk('春の催事', '2027-03-09', [{ name: '体験メニュー', ver: 'v1', img: idA, memo: '入口の右' }, { name: 'ブランドバナー' }], { [idA]: A });
    const now = mk('夏の催事', '2027-07-20', [{ name: '体験メニュー', ver: 'v2', img: idB, memo: '通路側' }, { name: 'ブランドバナー', memo: '奥' }, undefined], { [idB]: B });
    const book = promoBook([old, now]);
    expect(book.map((e) => [promoTitle(e.promo), e.where])).toEqual([
      ['体験メニュー（v2）', '夏の催事（2027-07）'], ['ブランドバナー', '夏の催事（2027-07）'], ['体験メニュー（v1）', '春の催事（2027-03）'],
    ]);
    expect(book.every((e) => !('memo' in e.promo))).toBe(true);
    expect([book[0].image, book[1].image, book[2].image]).toEqual([B, undefined, A]);
    expect(new Set(book.map((e) => e.key)).size).toBe(book.length);
  });
  it('新しい案件に画像が残っていなければ、同じ内容の、古い案件の画像を使う。メモだけの控えは、出さない', () => {
    const old = mk('春の催事', '2027-03-09', [{ name: '体験メニュー', img: idA }], { [idA]: A });
    const now = mk('夏の催事', '2027-07-20', [{ name: '体験メニュー', img: idA }, { memo: 'メモだけ' }]);
    const book = promoBook([now, old]);
    expect(book).toHaveLength(1);
    expect(book[0]).toMatchObject({ promo: { name: '体験メニュー', img: idA }, image: A, where: '夏の催事（2027-07）' });
  });
  it('数が多いときは、新しいものから、決めた数まで。図の無い案件・控えの無い案件があっても、落ちない', () => {
    const many = mk('大きな催事', '2027-05-01', Array.from({ length: PROMO_BOOK_MAX + 5 }, (_, k) => ({ name: `販促物 ${k}` })));
    const noLayout = { ...mkProject({ id: 'x', name: '図なし' }), layout: undefined } as unknown as Project;
    const book = promoBook([noLayout, mkProject({ id: 'y' }), many]);
    expect(book).toHaveLength(PROMO_BOOK_MAX);
    expect(book[0].promo.name).toBe('販促物 0');
    expect(promoBook([])).toEqual([]);
  });
  it('一覧の 1 件・写した控えは、元の案件の控えとは、別の入れ物（元の案件を、あとで直しても、変わらない）', () => {
    const old = mk('春の催事', '2027-03-09', [{ name: '体験メニュー', ver: 'v1', img: idA, memo: '入口の右' }], { [idA]: A });
    const src = old.layout.items[0];
    const entry = promoBook([old])[0];
    const { l, pop1 } = fixture();
    const copied = setPromo(l, pop1, entry.promo);
    expect(entry.promo).not.toBe(src.promo);
    expect(item(copied, pop1).promo).not.toBe(entry.promo);
    expect(item(copied, pop1).promo).not.toBe(src.promo);
    // 元の案件の控えを、その場で書き換える（同じ入れ物を指していれば、一緒に変わってしまう）
    src.promo!.name = '作り直した版';
    src.promo!.ver = 'v9';
    expect(entry.promo).toEqual({ name: '体験メニュー', ver: 'v1', img: idA });
    expect(item(copied, pop1).promo).toEqual({ name: '体験メニュー', ver: 'v1', img: idA });
    // 一覧は、開くたびに、案件の控えから作り直す（正本を、持たない）: 直したあとの一覧には、直した内容が出る
    expect(promoBook([old]).map((e) => promoTitle(e.promo))).toEqual(['作り直した版（v9）']);
  });
});
