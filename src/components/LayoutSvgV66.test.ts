// Version 6.6: 文字の大きさ・向きが、回し方（90° の回転・自由な角度）で変わらないこと。
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FigureContext, figureModel } from '../domain/figure';
import { addPart, emptyLayout, updateItem } from '../domain/layout';
import { defaultPartTypes } from '../domain/seed';
import { Layout } from '../types';
import LayoutSvg, { itemAutoText } from './LayoutSvg';

const parts = defaultPartTypes();
const table = parts.find((p) => p.id === 'pt-table')!;
const CTX: FigureContext = { mode: 'project', projectName: '冬のワークショップ', venueName: '北街モール（中央広場）', startDate: '2027-03-09', endDate: '2027-03-12' };

/** テーブルを 2 台置く（同じ長さの表示名になる）。1 台目・2 台目に、それぞれの回し方を付ける */
function pair(first: Record<string, unknown>, second: Record<string, unknown>): Layout {
  let l = addPart(addPart(emptyLayout(900, 600), table, { x: 100, y: 100 }), table, { x: 500, y: 300 });
  l = updateItem(l, l.items[0].id, first);
  return updateItem(l, l.items[1].id, second);
}
const itemsOf = (l: Layout) => figureModel(l, parts, CTX).items;

describe('パーツの文字（Version 6.6）', () => {
  it('90° の回転（rot）と、傾き 90°（angle）は、同じ見た目なので、自動の文字の大きさも同じ', () => {
    const [byRot, byAngle] = itemsOf(pair({ rot: 90 }, { angle: 90 }));
    expect(byRot.label.length).toBe(byAngle.label.length);
    // 図の上での枠は、どちらも、縦長（幅 ＝ マスタの奥行、奥行 ＝ マスタの幅）
    expect([byRot.w, byRot.h]).toEqual([table.depthCm, table.widthCm]);
    expect([byAngle.w, byAngle.h, byAngle.angle]).toEqual([table.widthCm, table.depthCm, 90]);
    expect(itemAutoText(byAngle, 1)).toBeCloseTo(itemAutoText(byRot, 1), 6);
  });

  it('どの回し方でも、文字は、図の上で横書き（文字の向きを決めていないとき）', () => {
    const svg = renderToStaticMarkup(createElement(LayoutSvg, { model: figureModel(pair({ rot: 90 }, { angle: 90 }), parts, CTX) }));
    // 傾き 90° のパーツは、枠を 90° 回し、文字を −90° 戻す（足して 0＝横書き）。90° の回転（rot）のパーツは、何も回さない
    expect(svg.match(/rotate\(90 /g)?.length).toBe(1);
    expect(svg.match(/rotate\(-90 /g)?.length).toBe(1);
  });

  it('斜め（45°）でも、文字は横書きで、枠の中に収まる大きさになる（回す前より、大きくはならない）', () => {
    const [flat, tilted] = itemsOf(pair({}, { angle: 45 }));
    const a = itemAutoText(flat, 1), b = itemAutoText(tilted, 1);
    expect(b).toBeGreaterThanOrEqual(9);
    expect(b).toBeLessThanOrEqual(a);
  });
});
