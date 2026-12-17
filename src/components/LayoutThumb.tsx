import { useMemo } from 'react';
import { figureBg, figureModel } from '../domain/figure';
import { Layout, PartImage, PartType, Venue } from '../types';
import LayoutSvg from './LayoutSvg';

interface Props {
  layout: Layout;
  /** 図に置いた画像（フリーパーツの「画像」）。番号 → 画像 */
  images?: Record<string, PartImage>;
  partTypes: PartType[];
  /** この図の会場（会場名と、会場図〔背景の画像〕を使う）。無ければ、会場なし */
  venue?: Pick<Venue, 'name' | 'map'>;
  /** 図のタイトルの材料（案件の図のとき） */
  name?: string;
  startDate?: string;
  endDate?: string;
  /** 斜線（設置不可）の定義の名前。同じ画面に出す図ごとに、変える（同じ名前だと、どの図も、1 つ目の図の定義で塗られる） */
  hatchId: string;
}

/**
 * レイアウトの小さい図（最初の画面の「最近のレイアウト」・新しいレイアウトの作り方の選択肢・会場の基本レイアウト）。編集画面と同じ図を、そのまま小さく描く。
 * 図の上では、何も受け取らない（押すのは、外側のボタン。図が指の操作を受け取ると、図の上からページを送れなくなる。app.css の .lcard__thumb）
 */
export default function LayoutThumb({ layout, images, partTypes, venue, name = '', startDate = '', endDate = '', hatchId }: Props) {
  const venueName = venue?.name ?? '';
  // 会場図（背景の画像。Version 6.5）も、編集画面と同じように出す。画像は、会場の行にある。
  // 図のモデルに渡すのは、画像の要約値と画素数だけ（LayoutEditor と同じ）。画像そのものは、LayoutSvg に渡す
  const map = venue?.map;
  const mapId = map?.id, mapW = map?.w, mapH = map?.h;
  const figMap = useMemo(() => (mapId && mapW && mapH ? { id: mapId, w: mapW, h: mapH } : undefined), [mapId, mapW, mapH]);
  const model = useMemo(
    () => figureModel(layout, partTypes, { mode: 'project', projectName: name, venueName, startDate, endDate, map: figMap }),
    [layout, partTypes, name, venueName, startDate, endDate, figMap],
  );
  // 出力に入れない会場図（画面にだけ出すもの）は、編集画面と同じく、図のモデルの外から渡す
  const backdrop = useMemo(() => (layout.bg?.noPrint ? figureBg(layout.bg, figMap) : undefined), [layout.bg, figMap]);
  return <LayoutSvg model={model} version={layout.version} hatchId={hatchId} bgSrc={map?.src} backdrop={backdrop} images={images} />;
}
