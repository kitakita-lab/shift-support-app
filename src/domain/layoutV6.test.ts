// Version 6 で足した、レイアウトの決まり（提出用の体裁・区画と動線の層・雛形の保存と読み込み直し）。
// 守りたいこと:
//   - それまでに作った案件・雛形・サンプルは、体裁なしのまま（図と版を変えない）
//   - 区画・動線は案件ごとのもの。会場の雛形には入らず、雛形を読み込み直しても消えない
//   - 寸法の確認状況は「未確認」から始まり、読めない値は「未確認」として読む（確かめていないのに確認済みの図を出さない）
import { describe, expect, it } from 'vitest';
import { EnvElement, EnvKind, Layout } from '../types';
import {
  DEFAULT_CAPTION, DEFAULT_CREDIT, addEnv, addPart, applyTemplate, defaultFinish, emptyLayout, finishAfterSwap, hydrateFinish, hydrateLayout,
  isEventEnv, itemSize, markIssued, mergeNotes, templateOf, updateEnv, venueEnv, withFinish,
} from './layout';
import { defaultPartTypes, duplicateProject, layoutFromTemplate, newProject, newVenue, sampleData } from './seed';

const parts = defaultPartTypes();
const kinds = (l: Layout) => l.env.map((e) => e.kind);
const env = (kind: EnvKind, extra: Partial<EnvElement> = {}): EnvElement => ({ id: `e-${kind}-${Math.random()}`, kind, x: 0, y: 0, w: 100, h: 100, label: kind, ...extra });

describe('提出用の体裁（finish）', () => {
  it('初期値は、制作表記あり・寸法は未確認。凡例は、出さない（Version 6.6。それまでは、凡例ありが初期値）', () => {
    expect(defaultFinish()).toEqual({ legend: false, credit: DEFAULT_CREDIT, dimension: 'unconfirmed', dimensionNote: '' });
    expect(DEFAULT_CREDIT).toBe('企画・運営設計：KitaKita Lab');
  });
  it('保存済みのレイアウトを読むときは、体裁を足さない（無いものは無いまま）', () => {
    expect('finish' in hydrateLayout({ width: 1000, height: 800 })).toBe(false);
    expect('finish' in hydrateLayout(undefined)).toBe(false);
    expect('finish' in emptyLayout()).toBe(false);
  });
  it('保存済みの体裁は、そのまま読む', () => {
    const f = { legend: false, credit: '制作：テスト', dimension: 'confirmed' as const, dimensionNote: '区画図で確認' };
    expect(hydrateLayout({ finish: f }).finish).toEqual(f);
  });
  it('形のおかしい体裁は、体裁なしとして読む。寸法の確認状況が読めないときは「未確認」にする', () => {
    for (const bad of [null, 'x', 3, [], true]) expect(hydrateFinish(bad)).toBeUndefined();
    expect(hydrateFinish({ dimension: 'ok' })!.dimension).toBe('unconfirmed');
    expect(hydrateFinish({ dimension: 'CONFIRMED' })!.dimension).toBe('unconfirmed');
    // legend（それまでの「凡例を入れる」）は、保存されていた値を、そのまま持つ（無ければ true＝それまでの初期値）。
    // Version 6.6 からは、図に出すかどうかは、show で決める（legend だけでは、凡例は出ない。下の「図に出す項目」）
    expect(hydrateFinish({})).toEqual({ ...defaultFinish(), legend: true });
    expect(hydrateFinish({ legend: false, credit: 5, dimensionNote: 7 })).toEqual({ legend: false, credit: DEFAULT_CREDIT, dimension: 'unconfirmed', dimensionNote: '' });
    expect(hydrateFinish({ credit: '' })!.credit).toBe('');                         // 空欄（入れない）は、そのまま
    expect(hydrateFinish({ credit: 'あ'.repeat(200), dimensionNote: 'い'.repeat(200) })).toMatchObject({ credit: 'あ'.repeat(80), dimensionNote: 'い'.repeat(80) });
  });
  it('新しく作る案件は、体裁を有効にして始める。タイトル下の注記は空から始める', () => {
    for (const p of [newProject(), newProject(sampleData().venues[0])]) {
      expect(p.layout.finish).toEqual(defaultFinish());
      expect(p.layout.caption).toBe('');
    }
  });
  it('新しい案件の寸法の確認状況は、会場の雛形のものを引き継ぐ（凡例・制作表記は初期値）', () => {
    const v = newVenue();
    v.template = { ...v.template, finish: { legend: false, credit: '', dimension: 'confirmed', dimensionNote: '12/2 区画図' } };
    expect(newProject(v).layout.finish).toEqual({ legend: false, credit: DEFAULT_CREDIT, dimension: 'confirmed', dimensionNote: '12/2 区画図' });
  });
  it('注記を自分で書いていたレイアウトに体裁を付けても、その注記は消さない', () => {
    expect(withFinish({ ...emptyLayout(), caption: '搬入口は北側' }).caption).toBe('搬入口は北側');
    expect(withFinish(emptyLayout()).caption).toBe('');
  });
  it('サンプルの案件・サンプルの雛形・新しい会場の雛形は、体裁なしのまま（サンプルで確かめている図を変えない）', () => {
    const d = sampleData();
    for (const p of d.projects) {
      expect('finish' in p.layout).toBe(false);
      expect(p.layout.caption).toBe(DEFAULT_CAPTION);
    }
    expect('finish' in d.venues[0].template).toBe(false);
    expect('finish' in newVenue().template).toBe(false);
  });
  it('案件を複製すると、体裁の有無と中身も、そのまま複製される', () => {
    const d = sampleData();
    expect('finish' in duplicateProject(d.projects[0]).layout).toBe(false);
    const p = newProject(d.venues[0]);
    p.layout = { ...p.layout, finish: { ...p.layout.finish!, credit: '制作：テスト' } };
    expect(duplicateProject(p).layout.finish).toEqual(p.layout.finish);
  });
});

describe('区画・動線は案件ごと、それ以外は会場のもの', () => {
  it('案件ごとなのは、区画と動線だけ', () => {
    const all: EnvKind[] = ['booth', 'passage', 'shop', 'wall', 'entrance', 'stairs', 'text', 'zone', 'flow', 'pillar', 'power', 'nogo'];
    expect(all.filter(isEventEnv)).toEqual(['zone', 'flow']);
    expect(venueEnv(all.map((k) => env(k))).map((e) => e.kind)).toEqual(['booth', 'passage', 'shop', 'wall', 'entrance', 'stairs', 'text', 'pillar', 'power', 'nogo']);
  });
  it('区画は、会場区画・通路のすぐ後ろに入る（文字・店舗・入口より奥に描かれる）。2 つ目の区画は 1 つ目の後ろ', () => {
    let l: Layout = { ...emptyLayout(), env: [env('passage'), env('booth'), env('shop'), env('text')] };
    l = addEnv(l, 'zone');
    expect(kinds(l)).toEqual(['passage', 'booth', 'zone', 'shop', 'text']);
    const first = l.env[2].id;
    l = addEnv(l, 'zone');
    expect(kinds(l)).toEqual(['passage', 'booth', 'zone', 'zone', 'shop', 'text']);
    expect(l.env[2].id).toBe(first);
    // 区画以外は、これまでどおり末尾に足す
    for (const k of ['flow', 'pillar', 'power', 'nogo', 'text', 'shop'] as EnvKind[]) {
      const next = addEnv(l, k);
      expect(next.env[next.env.length - 1].kind).toBe(k);
    }
  });
  it('会場区画も通路も無いレイアウトでは、区画は先頭に入る', () => {
    const l = addEnv({ ...emptyLayout(), env: [env('shop'), env('text')] }, 'zone');
    expect(kinds(l)).toEqual(['zone', 'shop', 'text']);
  });
  it('新しい区画・柱・電源・設置不可は、会場区画の中に出る。図面の外には出ない', () => {
    const base: Layout = { ...emptyLayout(1000, 800), env: [env('booth', { x: 300, y: 200, w: 600, h: 500 })] };
    for (const k of ['zone', 'flow', 'pillar', 'power', 'nogo'] as EnvKind[]) {
      const l = addEnv(base, k);
      const e = l.env.find((x) => x.kind === k)!;
      expect(e.x).toBeGreaterThanOrEqual(300);
      expect(e.y).toBeGreaterThanOrEqual(200);
      expect(e.x + e.w).toBeLessThanOrEqual(1000);
      expect(e.y + e.h).toBeLessThanOrEqual(800);
    }
    const small = addEnv({ ...emptyLayout(300, 200), env: [] }, 'zone').env[0];
    expect([small.x, small.y]).toEqual([0, 0]);                                    // 図面より大きい区画は、左上に寄せる
  });
  it('新しい要素の初期値: 区画は紫・動線は右向きの橙・電源と設置不可は名前つき', () => {
    const get = (k: EnvKind) => addEnv(emptyLayout(), k).env[0];
    expect(get('zone')).toMatchObject({ label: '区画名', tone: 'purple', w: 360, h: 300 });
    expect(get('flow')).toMatchObject({ dir: 'right', tone: 'orange', label: '' });
    expect(get('pillar')).toMatchObject({ w: 60, h: 60, label: '' });
    expect(get('power')).toMatchObject({ label: '電源' });
    expect(get('nogo')).toMatchObject({ label: '設置不可' });
  });
});

describe('会場雛形として保存（templateOf）', () => {
  const project = (): Layout => {
    let l: Layout = withFinish({ ...emptyLayout(1200, 900), env: [env('passage'), env('booth'), env('pillar'), env('power'), env('nogo'), env('text')] });
    l = addEnv(addEnv(l, 'zone'), 'flow');
    l = addPart(l, parts[0]);
    return { ...l, notes: '案件のメモ（搬入は前日）', caption: '案件の注記', finish: { ...l.finish!, dimension: 'partial', dimensionNote: '間口のみ確認', credit: '制作：案件' } };
  };
  it('会場のものだけを写す。区画・動線・パーツ・案件の注記と未確認事項は入れない', () => {
    const prev: Layout = { ...emptyLayout(), notes: '会場の未確認事項' };
    const t = templateOf(project(), prev);
    expect(kinds(t)).toEqual(['passage', 'booth', 'pillar', 'power', 'nogo', 'text']);
    expect(t.items).toEqual([]);
    expect([t.width, t.height]).toEqual([1200, 900]);
    expect(t.notes).toBe('会場の未確認事項');                                       // 雛形の未確認事項は、雛形のものを残す
    expect(prev.caption).toBe(DEFAULT_CAPTION);
    expect(t.caption).toBe('');                                                   // 体裁の付いた雛形に、体裁なしの頃の決まり文句（「縮尺なし…」）を残さない
    expect(templateOf(project(), { ...prev, caption: '雛形の注記' }).caption).toBe('雛形の注記');   // 自分で書いた注記は残す
  });
  it('寸法の確認状況は引き継ぐ。凡例・制作表記は、雛形には持ち込まない', () => {
    expect(templateOf(project(), emptyLayout()).finish).toEqual({ ...defaultFinish(), dimension: 'partial', dimensionNote: '間口のみ確認' });
  });
  it('体裁なしの案件から保存したときは、雛形の寸法の確認状況を「未確認」に戻す（確認状況の分からない寸法に入れ替わるため）', () => {
    const { finish: _f, ...legacy } = project();
    const prev: Layout = { ...emptyLayout(), finish: { ...defaultFinish(), dimension: 'confirmed', dimensionNote: '実測' } };
    expect(templateOf(legacy, prev).finish).toEqual({ ...defaultFinish(), dimension: 'unconfirmed', dimensionNote: '' });
    // 雛形に体裁が無ければ、無いまま（体裁なしの決まり文句の注記も、そのまま）
    const plain = templateOf(legacy, emptyLayout());
    expect('finish' in plain).toBe(false);
    expect(plain.caption).toBe(DEFAULT_CAPTION);
  });
  it('写した要素には新しい ID を振る（案件と雛形で、同じ要素を指さない）', () => {
    const p = project();
    const ids = new Set(p.env.map((e) => e.id));
    expect(templateOf(p, emptyLayout()).env.every((e) => !ids.has(e.id))).toBe(true);
  });
});

describe('会場雛形を読み込み直す・会場を変える（applyTemplate）', () => {
  const template: Layout = {
    ...emptyLayout(1500, 1000), notes: '会場の未確認事項',
    env: [env('passage', { label: '新・通路' }), env('booth', { label: '新・区画' }), env('pillar'), env('text', { label: '新・文字' })],
    finish: { ...defaultFinish(), dimension: 'confirmed', dimensionNote: '区画図' },
  };
  const start = (): Layout => {
    let l: Layout = withFinish({ ...emptyLayout(1200, 900), env: [env('passage', { label: '旧・通路' }), env('booth'), env('shop', { label: '旧・店舗' })] });
    l = addEnv(addEnv(addEnv(l, 'zone'), 'zone'), 'flow');
    l = addPart(addPart(l, parts[0]), parts[1]);
    return { ...l, notes: '案件の未確認事項', caption: '案件の注記' };
  };
  it('会場のものは雛形で置き換え、区画・動線・パーツ・注記は残す。未確認事項は、案件の行を残して、会場の行（案件に無いもの）を足す', () => {
    const before = start();
    const after = applyTemplate(before, template);
    expect(after.env.filter((e) => !isEventEnv(e.kind)).map((e) => e.label)).toEqual(['新・通路', '新・区画', 'pillar', '新・文字']);
    expect(after.env.filter((e) => isEventEnv(e.kind)).map((e) => e.id).sort()).toEqual(before.env.filter((e) => isEventEnv(e.kind)).map((e) => e.id).sort());
    expect(after.items).toEqual(before.items);
    expect([after.notes, after.caption]).toEqual(['案件の未確認事項\n会場の未確認事項', '案件の注記']);
    expect([after.width, after.height]).toEqual([1500, 1000]);
  });
  it('残した区画は、新しい会場区画のすぐ後ろ（文字より奥）。動線は末尾', () => {
    expect(kinds(applyTemplate(start(), template))).toEqual(['passage', 'booth', 'zone', 'zone', 'pillar', 'text', 'flow']);
  });
  it('寸法の確認状況は会場のものなので、雛形に合わせる。凡例・制作表記は案件のものを残す', () => {
    const before = { ...start(), finish: { legend: false, credit: '制作：案件', dimension: 'unconfirmed' as const, dimensionNote: '' } };
    expect(applyTemplate(before, template).finish).toEqual({ legend: false, credit: '制作：案件', dimension: 'confirmed', dimensionNote: '区画図' });
  });
  it('体裁を有効にしていない案件は、読み込み直しても体裁なしのまま', () => {
    const { finish: _f, ...legacy } = start();
    expect('finish' in applyTemplate(legacy, template)).toBe(false);
  });
  it('雛形に寸法の確認状況が無ければ、案件の確認状況を「未確認」に戻す（前の会場の「確認済み」とスケールバーを、別の会場の図に残さない）', () => {
    const { finish: _t, ...plain } = template;
    const confirmed = { ...start(), finish: { legend: false, credit: '制作：案件', dimension: 'confirmed' as const, dimensionNote: '前の会場で実測' } };
    expect(applyTemplate(confirmed, plain).finish).toEqual({ legend: false, credit: '制作：案件', dimension: 'unconfirmed', dimensionNote: '' });
    // 入れ替えたあとの体裁の決まり（3 通り）
    const mine = { legend: false, credit: 'c', dimension: 'confirmed' as const, dimensionNote: 'n' };
    expect(finishAfterSwap(undefined, defaultFinish())).toBeUndefined();
    expect(finishAfterSwap(mine, { ...defaultFinish(), dimension: 'partial', dimensionNote: '間口' })).toEqual({ legend: false, credit: 'c', dimension: 'partial', dimensionNote: '間口' });
    expect(finishAfterSwap(mine, undefined)).toEqual({ legend: false, credit: 'c', dimension: 'unconfirmed', dimensionNote: '' });
  });
  it('雛形に区画・動線が紛れていても、案件には持ち込まない', () => {
    const dirty: Layout = { ...template, env: [...template.env, env('zone', { label: '雛形に紛れた区画' }), env('flow')] };
    const after = applyTemplate(start(), dirty);
    expect(after.env.some((e) => e.label === '雛形に紛れた区画')).toBe(false);
    expect(layoutFromTemplate(dirty).env.some((e) => isEventEnv(e.kind))).toBe(false);
  });
  it('出力済みの版で読み込み直すと、図が変わるので次の版になる', () => {
    const issued = markIssued(start(), '2026-12-01');
    expect(applyTemplate(issued, template).version).toBe(issued.version + 1);
  });
  it('会場の未確認事項（雛形に書いたもの）は、新しい案件に引き継ぐ。あとから会場を選んだ・読み込み直したときは、案件の行を残して足す', () => {
    expect(layoutFromTemplate(template).notes).toBe('会場の未確認事項');
    expect(newProject({ ...newVenue(), template }).layout.notes).toBe('会場の未確認事項');
    // 会場を選ばずに作った案件（会場が 2 件以上あるとき）に、あとから会場を選ぶ
    const blank = newProject();
    expect(blank.layout.notes).toBe('');
    expect(applyTemplate(blank.layout, template).notes).toBe('会場の未確認事項');
    // 案件の行は消さない・並べ替えない。同じ行は重ねない（読み込み直しを繰り返しても増えない）
    const once = applyTemplate(start(), template);
    expect(once.notes).toBe('案件の未確認事項\n会場の未確認事項');
    expect(applyTemplate(once, template).notes).toBe(once.notes);
  });
  it('未確認事項を足す決まり（mergeNotes）', () => {
    expect(mergeNotes('', 'a\nb')).toBe('a\nb');
    expect(mergeNotes('a', 'a\nb')).toBe('a\nb');
    expect(mergeNotes('x\n\n', ' y ')).toBe('x\ny');                              // 末尾の空行は詰める。足す行は前後の空白を除く
    expect(mergeNotes(' a \nz', 'a')).toBe(' a \nz');                             // 空白だけが違う行は、同じ行（足さない・案件の書き方を変えない）
    expect(mergeNotes('a\nb', '')).toBe('a\nb');
    expect(mergeNotes('', '')).toBe('');
  });
});

describe('仮の寸法から、確かめた寸法に直す（什器の実寸は変えない）', () => {
  // 仮の寸法の会場区画に、区画・テーブル・椅子を置いた案件
  const start = (): Layout => {
    let l: Layout = withFinish({
      ...emptyLayout(1500, 1100),
      env: [env('passage', { x: 0, y: 0, w: 1500, h: 150 }), env('booth', { x: 200, y: 200, w: 1000, h: 700, label: 'イベントスペース' })],
    });
    l = addEnv(l, 'zone');
    return addPart(addPart(addPart(l, parts[0]), parts[1]), parts[0]);
  };
  /** パーツの種別・位置・実寸（cm） */
  const placed = (l: Layout) => l.items.map((i) => { const s = itemSize(i, parts.find((p) => p.id === i.partTypeId)); return [i.partTypeId, i.x, i.y, s.w, s.h]; });
  it('会場区画の寸法・図面サイズを直しても、パーツの大きさと位置は変わらない（図に合わせて伸び縮みしない）', () => {
    const before = start();
    const booth = before.env.find((e) => e.kind === 'booth')!;
    const resized: Layout = { ...updateEnv(before, booth.id, { x: 150, y: 180, w: 820, h: 560 }), width: 1300, height: 950 };
    expect(placed(resized)).toEqual(placed(before));
    expect(placed(before).map((p) => [p[3], p[4]])).toEqual([[150, 60], [40, 40], [150, 60]]);         // マスタの寸法のまま
  });
  it('寸法を確かめた雛形に入れ替えても、パーツ・区画は、そのままの大きさと位置で残る。寸法の確認状況は、雛形のものになる', () => {
    const before = start();
    const template: Layout = {
      ...emptyLayout(1300, 950), env: [env('booth', { x: 150, y: 180, w: 820, h: 560, label: 'イベントスペース' })],
      finish: { ...defaultFinish(), dimension: 'confirmed', dimensionNote: '区画図' },
    };
    const after = applyTemplate(before, template);
    expect(placed(after)).toEqual(placed(before));
    expect(after.env.filter((e) => e.kind === 'zone')).toEqual(before.env.filter((e) => e.kind === 'zone'));
    expect([after.width, after.height]).toEqual([1300, 950]);
    expect(after.env.find((e) => e.kind === 'booth')).toMatchObject({ x: 150, y: 180, w: 820, h: 560 });
    expect(after.finish).toMatchObject({ dimension: 'confirmed', dimensionNote: '区画図' });
  });
});
