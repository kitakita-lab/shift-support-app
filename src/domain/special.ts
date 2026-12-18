// 特殊什器・装飾などの「追加アイテム」（Version 7.4）。
//
// 新しい仕組みは、作っていない: 追加アイテムは、パーツマスタの 1 行（PartType）。レイアウトに置く・動かす・複製する・回す・寸法を変える・
// ほかの案件で使う・会場の基本レイアウトに入れる・PDF や画像に出す、は、これまでのパーツと同じ。
// ここにあるのは、パーツに足した任意の項目（形・色・絵・設置区分・控え）の決まりと、レイアウトの編集画面から登録するときの下書き・候補だけ。
// 在庫・発注の管理は、しない（手配元・電源・高さ・メモは、控え。図にも、収支にも、出ない）。
import { PartCategory, PartIcon, PartMount, PartShape, PartType, Tone } from '../types';
import { genId } from './util';

/** パーツに描く絵の一覧（選ぶ欄に出す順）。絵そのものは、components/partIcons.tsx。key は、保存する値（変えない） */
export const PART_ICONS: { key: PartIcon; label: string }[] = [
  { key: 'snowman', label: '雪だるま' },
  { key: 'tree', label: 'ツリー' },
  { key: 'arch', label: 'バルーンアーチ' },
  { key: 'heart', label: 'ハート' },
  { key: 'balloon', label: '風船' },
  { key: 'star', label: '星' },
  { key: 'flower', label: '花' },
  { key: 'gift', label: 'プレゼント' },
  { key: 'sign', label: 'A型看板' },
  { key: 'curtain', label: 'カーテン' },
  { key: 'box', label: '収納ボックス' },
  { key: 'light', label: 'ライト' },
];
const ICON_KEYS = new Set<string>(PART_ICONS.map((i) => i.key));
/** このアプリの知っている絵か（新しい版で足した絵・壊れた値は、描かない） */
export const isPartIcon = (v: unknown): v is PartIcon => typeof v === 'string' && ICON_KEYS.has(v);

/** 区分の一覧（選ぶ欄に出す名前。「パーツ」の画面と、登録の欄で、同じものを使う） */
export const PART_CATEGORIES: { value: PartCategory; label: string }[] = [
  { value: 'table', label: 'テーブル' }, { value: 'chair', label: '椅子' }, { value: 'banner', label: 'バナー' },
  { value: 'pop', label: 'POP' }, { value: 'display', label: '展示' }, { value: 'partition', label: '区画' }, { value: 'other', label: 'その他' },
];

/** パーツの色に選べる色（周辺環境・フリーパーツと同じ色） */
export const PART_TONES: { value: Tone; label: string }[] = [
  { value: 'white', label: '白' }, { value: 'gray', label: 'グレー' }, { value: 'green', label: '緑' }, { value: 'orange', label: '橙/茶' },
  { value: 'blue', label: '青' }, { value: 'pink', label: 'ピンク' }, { value: 'yellow', label: '黄' }, { value: 'purple', label: '紫' },
  { value: 'red', label: '赤' }, { value: 'black', label: '黒' },
];
const TONE_KEYS = new Set<string>(PART_TONES.map((t) => t.value));
export const isPartTone = (v: unknown): v is Tone => typeof v === 'string' && TONE_KEYS.has(v);

export const PART_MOUNTS: { value: '' | PartMount; label: string }[] = [
  { value: '', label: '床置き' }, { value: 'table', label: '卓上' }, { value: 'hang', label: '吊り下げ' },
];
export const isPartMount = (v: unknown): v is PartMount => v === 'table' || v === 'hang';
export const isPartShape = (v: unknown): v is PartShape => v === 'ellipse';

/** 図に出る、パーツの見た目（形・色・絵）と、重なり順を決める設置区分。読めない値は、無いものとして扱う */
export function partLook(pt: Pick<PartType, 'shape' | 'tone' | 'icon' | 'mount'> | undefined): { shape?: PartShape; tone?: Tone; icon?: PartIcon; mount?: PartMount } {
  if (!pt) return {};
  return {
    ...(isPartShape(pt.shape) ? { shape: pt.shape } : {}),
    ...(isPartTone(pt.tone) ? { tone: pt.tone } : {}),
    ...(isPartIcon(pt.icon) ? { icon: pt.icon } : {}),
    ...(isPartMount(pt.mount) ? { mount: pt.mount } : {}),
  };
}

// ── 登録の下書き（レイアウトの編集画面の「＋ 新しいアイテム」） ──

/** 登録の欄の中身。必須は、名称だけ（寸法は、初めから入っている） */
export interface PartDraft {
  name: string;
  /** 図に出す短い名前（空なら、図に名前を出さない） */
  shortName: string;
  category: PartCategory;
  widthCm: number;
  depthCm: number;
  /** 番号を付ける（テーブルなど。T1・T2…） */
  numbered: boolean;
  shape: '' | PartShape;
  tone: '' | Tone;
  icon: '' | PartIcon;
  mount: '' | PartMount;
  heightCm: number;
  power: boolean;
  source: string;
  /** 備品の集計に入れる（外すと、試算の「備品」の明細に出ない） */
  tally: boolean;
  memo: string;
}
export const emptyDraft = (): PartDraft => ({
  name: '', shortName: '', category: 'other', widthCm: 60, depthCm: 60, numbered: false,
  shape: '', tone: '', icon: '', mount: '', heightCm: 0, power: false, source: '', tally: true, memo: '',
});

/** 寸法の上限（cm）。レイアウトのファイルの、パーツの寸法の上限と同じ */
export const PART_SIZE_MAX = 5000;
const sizeOk = (v: number) => Number.isFinite(v) && v >= 1 && v <= PART_SIZE_MAX;

/** 下書きの、登録できない理由（無ければ null）。names は、いまのパーツマスタの名称（同じ名称では、登録しない） */
export function draftProblem(d: PartDraft, names: string[]): string | null {
  const name = d.name.trim();
  if (!name) return '名称を入れてください。';
  if (names.some((n) => n.trim() === name)) return `「${name}」は、すでにパーツに登録されています（「＋ 備品」の並びから、そのまま置けます）。`;
  if (!sizeOk(d.widthCm) || !sizeOk(d.depthCm)) return `幅・奥行は、1〜${PART_SIZE_MAX}cm で入れてください。`;
  if (d.heightCm !== 0 && !(Number.isFinite(d.heightCm) && d.heightCm > 0 && d.heightCm <= PART_SIZE_MAX)) return `高さは、${PART_SIZE_MAX}cm までで入れてください（空欄でも登録できます）。`;
  return null;
}

/** 下書きから、パーツマスタの 1 行を作る。任意の項目は、入っているものだけを持つ。単価は 0 円・保有数は「管理しない」（試算の金額を、変えない） */
export function partFromDraft(d: PartDraft): PartType {
  const round1 = (v: number) => Math.round(v * 10) / 10;
  const source = d.source.trim(), memo = d.memo.trim();
  return {
    id: genId(), name: d.name.trim(), shortName: d.shortName.trim(), category: d.category,
    widthCm: round1(d.widthCm), depthCm: round1(d.depthCm), numbered: d.numbered,
    unitCost: 0, costUnit: 'event', stockQty: 0,
    ...(d.category === 'chair' ? { seatRole: 'other' as const } : {}),
    ...(isPartShape(d.shape) ? { shape: d.shape } : {}),
    ...(isPartTone(d.tone) ? { tone: d.tone } : {}),
    ...(isPartIcon(d.icon) ? { icon: d.icon } : {}),
    ...(isPartMount(d.mount) ? { mount: d.mount } : {}),
    ...(d.heightCm > 0 ? { heightCm: round1(d.heightCm) } : {}),
    ...(d.power ? { power: true as const } : {}),
    ...(source ? { source } : {}),
    ...(d.tally ? {} : { noTally: true as const }),
    ...(memo ? { memo } : {}),
  };
}

/**
 * 登録の候補（押すと、登録の欄に入る）。パーツマスタに、初めから入れてはいない（使うものだけを、登録する）。
 * 寸法・高さは、目安（実測ではない。登録の欄で、直してから登録する）。
 * 「アクセサリー展示台」は、初めからあるパーツ「展示台」と重なるので、候補に入れていない
 */
export const ITEM_PRESETS: PartDraft[] = [
  { ...emptyDraft(), name: '雪だるま（大型装飾）', shortName: '雪だるま', widthCm: 100, depthCm: 100, heightCm: 150, shape: 'ellipse', tone: 'white', icon: 'snowman' },
  { ...emptyDraft(), name: 'クリスマスツリー', shortName: 'ツリー', widthCm: 100, depthCm: 100, heightCm: 180, shape: 'ellipse', tone: 'green', icon: 'tree' },
  { ...emptyDraft(), name: '卓上ツリー', shortName: '', widthCm: 30, depthCm: 30, heightCm: 45, shape: 'ellipse', tone: 'green', icon: 'tree', mount: 'table' },
  { ...emptyDraft(), name: 'バルーンアーチ', shortName: 'アーチ', widthCm: 300, depthCm: 60, heightCm: 220, tone: 'pink', icon: 'arch' },
  { ...emptyDraft(), name: 'ハート型フレーム', shortName: 'ハート', widthCm: 120, depthCm: 40, heightCm: 160, tone: 'pink', icon: 'heart' },
  { ...emptyDraft(), name: '丸テーブル', shortName: '丸T', category: 'table', widthCm: 90, depthCm: 90, heightCm: 70, numbered: true, shape: 'ellipse' },
  { ...emptyDraft(), name: 'A型看板', shortName: 'A看板', category: 'pop', widthCm: 60, depthCm: 80, heightCm: 120, icon: 'sign' },
  { ...emptyDraft(), name: 'パーテーション', shortName: 'パーテーション', category: 'partition', widthCm: 120, depthCm: 40, heightCm: 180 },
  { ...emptyDraft(), name: 'カーテン', shortName: 'カーテン', category: 'partition', widthCm: 180, depthCm: 20, heightCm: 200, tone: 'purple', icon: 'curtain', mount: 'hang' },
  { ...emptyDraft(), name: '収納ボックス', shortName: '収納', widthCm: 60, depthCm: 40, heightCm: 40, tone: 'orange', icon: 'box' },
  { ...emptyDraft(), name: 'スポットライト', shortName: 'ライト', widthCm: 30, depthCm: 30, heightCm: 150, shape: 'ellipse', tone: 'yellow', icon: 'light', power: true },
  { ...emptyDraft(), name: 'クリップライト', shortName: '', widthCm: 15, depthCm: 15, shape: 'ellipse', tone: 'yellow', icon: 'light', mount: 'table', power: true },
];
/** まだ登録していない候補（名称が、パーツマスタに無いもの） */
export function presetsLeft(names: string[]): PartDraft[] {
  const have = new Set(names.map((n) => n.trim()));
  return ITEM_PRESETS.filter((p) => !have.has(p.name));
}
