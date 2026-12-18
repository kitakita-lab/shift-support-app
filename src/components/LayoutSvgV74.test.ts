// Version 7.4: パーツの形（円・楕円）・色・絵が、図に描かれること。決めていないパーツの描き方が、変わらないこと。
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FigureContext, figureModel } from '../domain/figure';
import { addPart, emptyLayout, updateItem } from '../domain/layout';
import { defaultPartTypes } from '../domain/seed';
import { ITEM_PRESETS, PART_ICONS, partFromDraft } from '../domain/special';
import { PartType } from '../types';
import LayoutSvg, { TONES, itemAutoText } from './LayoutSvg';
import { PartIconArt } from './partIcons';

const seed = defaultPartTypes();
const table = seed.find((p) => p.id === 'pt-table')!;
const CTX: FigureContext = { mode: 'project', projectName: '冬のワークショップ', venueName: '北街モール', startDate: '2027-12-10', endDate: '2027-12-12' };
const preset = (name: string, id: string): PartType => ({ ...partFromDraft({ ...ITEM_PRESETS.find((p) => p.name === name)! }), id });
const snowman = preset('雪だるま（大型装飾）', 'pt-snow');
const round = preset('丸テーブル', 'pt-round');
const parts = [...seed, snowman, round];
const draw = (l: ReturnType<typeof emptyLayout>, pts = parts) => renderToStaticMarkup(createElement(LayoutSvg, { model: figureModel(l, pts, CTX) }));

describe('パーツの形・色・絵（Version 7.4）', () => {
  it('決めていないパーツだけの図には、円・絵が出ない（これまでと同じ描き方）', () => {
    const svg = draw(addPart(emptyLayout(900, 600), table, { x: 300, y: 300 }), seed);
    expect(svg).not.toContain('data-icon');
    expect(svg).not.toContain('<ellipse');
  });
  it('絵のあるパーツ: 絵が、枠の中に描かれ、表示名は、枠の下に出る。色は、決めた色', () => {
    const l = addPart(emptyLayout(900, 600), snowman, { x: 400, y: 300 });
    const svg = draw(l);
    expect(svg.match(/data-icon="snowman"/g)).toHaveLength(1);
    expect(svg).toContain(`<ellipse cx="400" cy="300" rx="50" ry="50" fill="${TONES.white.fill}"`);
    // 表示名は、枠の下（枠の下端 350 より下）
    const y = Number(/<tspan[^>]* y="([\d.]+)"[^>]*>雪だるま</.exec(svg)?.[1]);
    expect(y).toBeGreaterThan(350);
    expect(itemAutoText(figureModel(l, parts, CTX).items[0], 1)).toBe(13);
  });
  it('パーツを傾けても、絵は、図の上で、まっすぐのまま（枠の回転を、打ち消す）', () => {
    let l = addPart(emptyLayout(900, 600), snowman, { x: 400, y: 300 });
    l = updateItem(l, l.items[0].id, { angle: 45 });
    const svg = draw(l);
    expect(svg).toMatch(/data-icon="snowman" transform="rotate\(-45 400 300\) translate/);
  });
  it('円・楕円のテーブル: 円で描かれ、番号が、中に出る', () => {
    const svg = draw(addPart(emptyLayout(900, 600), round, { x: 400, y: 300 }));
    expect(svg).toContain('<ellipse cx="400" cy="300" rx="45" ry="45"');
    expect(svg).toContain('丸T1');
  });
  it('一覧にある絵は、どれも、描ける（中身がある）', () => {
    for (const ic of PART_ICONS) {
      const art = renderToStaticMarkup(createElement('svg', null, createElement(PartIconArt, { icon: ic.key })));
      expect(art.length, ic.key).toBeGreaterThan(40);
    }
  });
});
