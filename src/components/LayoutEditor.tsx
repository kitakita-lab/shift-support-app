// ブースレイアウトエディタ。
// - 左の表の ［−］［＋］ で定型パーツを増減（個数はそのまま試算に連動）
// - 置いたパーツ／周辺環境はドラッグで位置調整。矢印キーで微調整、Delete で削除、Ctrl+Z で元に戻す
//   （Delete は選択枠のとおりに消す＝グループを選んでいればグループごと。1 台だけ消すのは左の「削除」ボタン。作業ログ D-17）
// - mode='template' は会場マスタの雛形編集用（周辺環境のみ）
// - 図の拡大表示（Version 6.1）: 図の上の「＋」「−」、2 本の指、Ctrl＋ホイール。拡大している間は、図の何もない所をドラッグすると表示が動く。
//   図の上で起きた操作は、すべて図のもの（パーツの移動・表示の移動・拡大）として扱い、ページのスクロールとは取り合わない。
//   指で、図の何もない所（動かせるもの以外の、図のどこでも）をなぞったときだけ、表示が端まで動いた残り（拡大していなければ全部）を、ページのスクロールに回す。
//   指では、周辺環境は、選んであるものだけを動かす（通路・会場区画は、図のほとんどを覆う。なぞるたびに動くと、ページを送れず、雛形もずれる）
// - 図のそばの「追加」の欄（Version 6.3・Issue #107）: 備品（パーツ）と、会場のもの・区画・動線を、層を切り替えずに、どちらからでも足せる。
//   足したものは、選ばれた状態になる（層は、足したものに合わせて、自動で切り替わる）。選んだものの位置・大きさは、「選択中」の欄で、数値で決められる
// - 層を切り替えずに、図の上のものを直に選ぶ（Version 6.4・Issue #107）: 重なっていない所では、どちらの層でも、押せば選べる。
//   「パーツ配置」: 備品は、押せば選べて、そのまま動かせる（これまでどおり）。周辺環境（動線・柱・壁・店舗など）は、押して離すと選べる（選んでから動かす）。
//     広い範囲を覆うもの（会場区画・通路・区画。isAreaEnv）だけは、何もない所と同じに扱う（その上に備品を置くので。押しそこねた指で、選ばれて、動いてしまわないように）。
//     何も選んでいないときに、その上を押すと、「これを選ぶ」を出す（押せば、「周辺環境（雛形）」に切り替わって、選ばれる。層のボタンまで戻らなくてよい）。
//   「周辺環境（雛形）」: 会場区画・通路・区画も含めて、押して離すと選べる（指では、選んでから動かす。マウスは、これまでどおり、押してそのまま動かせる）。
//     備品も、指では、押して離すと選べる（選ぶと、「パーツ配置」に戻る）。なぞっただけでは、動かない（ページを送るつもりのなぞりで、備品が動かないように）。
//   重なった所は、いまの層を優先する: 「パーツ配置」では、備品（上に柱・動線・設置不可が描かれていても）。「周辺環境（雛形）」では、図で上に見えているもの。
//   ただし、選んである周辺環境（区画など）のすぐ上の備品を押してなぞったときは、その周辺環境を動かす（区画を、中身ごと動かす操作。なぞらずに離せば、備品を選ぶ）。
//   選んだ周辺環境は、右下の ● をドラッグして、大きさを変えられる。狭い画面では、選んだものへの操作（回転・複製・削除・微調整）を、画面の下に固定して出す
//   （作業ログ D-126〜D-128）
// - 傾き（Version 6.5）: 選んだ備品・周辺環境を、45° ずつ、または、数値で、斜めに置ける（90° の回転は、これまでどおり）。
// - 会場図（背景の画像。Version 6.5）: 施設のフロアマップなどの画像を、図の下に敷く。画像は、会場マスタの行に持ち（1 会場に 1 枚）、
//   レイアウトは、置き方（位置・大きさ・傾き・濃さ・表示・出力に入れるか）だけを持つ。
//   会場図は、ふだんは固定（図の上で押しても、選ばれない・動かない）。動かせるのは、「位置を直す」を選んでいる間だけ（sel が bg の間。画面の状態）。
//   その間は、図の上の備品・周辺環境は、押せない（会場図だけを動かす）。「固定する」・図の何もない所を押す、で終える
// - Version 6.6:
//   フリーパーツ（図形・線・矢印・テキスト・画像）を、図のそばの「＋ 図形」から足せる。手前に置いたものは、備品と同じように、押してそのまま動かせる
//   （「備品の下に置く」にしたものは、会場区画・通路と同じ扱い）。個数・収支には、入らない。
//   備品は、1 台ごとに、幅・奥行を変えられる（数値・右下の ●）。備品・グループ・フリーパーツを、左右・上下に反転できる。
//   文字の向き・大きさは、パーツの傾きとは別に決められる。案件名・会期を、この画面から直せる（基本情報と同じデータ）
// - Version 7.1:
//   販促物の控え: POP・バナーなどのパーツに、掲げる販促物（名称・版・印刷サイズ・原本の場所・設置メモ・小さいプレビュー画像）を控えられる（domain/promo.ts）。
//   控えは、「選択中」の欄の「販促物」で直す。「販促物の一覧」で、この図のどこに、何を掲げるかを見渡せる（開いている間は、図の上に番号を出す）。
//   図（PDF・画像）・個数・収支には、出ない。控えだけの変更では、出力済みの版を進めない。プレビュー画像は、案件の promoImages に持つ（図で使っているものだけ）
// - 版の表示と PDF 出力は、図の内容の指紋（domain/figure.ts）で決める。出力後に、エディタの外（案件名・会場名・会期・
//   パーツマスタ）で図が変わった場合は、次の版（未出力）として表示し、次に出力した時点でその版として記録する（作業ログ D-21）
import { CSSProperties, ChangeEvent, KeyboardEvent, MutableRefObject, PointerEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { countParts } from '../domain/calc';
import { FigureContext, Fingerprint, IMG_TOTAL_MAX, SECTION_LABEL, figureBg, figureModel, figureState, fingerprint, imagesSize, issue, pdfFileName, pngFileName } from '../domain/figure';
import {
  BG_MIN_OPACITY, DEFAULT_CAPTION, DIMENSION_LABEL, DIMENSION_STATUSES, FINISH_PARTS, FINISH_PART_LABEL,
  addComposite, addEnv, addPart, addedIn, applyTemplate, bbox, boundsOf, bumpIfIssued, calibrateBg, defaultFinish, dragLineEnd, dragSet, dragSizeBg, dragSizeEnv, dragSizeItem, drawAngle, duplicateEnv, duplicateItems, emptyLayout,
  envAngle, envDrawAngle, fitBg, flipEnv, flipItems, hasOwnSize, isAreaEl, isEventEl, isEventEnv, isFreeKind, isLineKind, isOverEl, itemSize, matchBg, moveBg, moveEnv, moveItems, moveZoneWithContents, nextVersion, normAngle,
  onlyScreenBgChanged, orderEnv, orderItems, pointInBox, removeEnv, removeItems,
  removeLastPart, resetItemSize, resizeEnv, rotateItem, rotateItems, sameBg, scaleBg, setEnvAngle, setEnvFlag, setEnvText, setItemsAngle, setItemsText, setShow, shows, sizeEnv, sizeItem, turnBg, turnEnv, turnItems,
  undoTo, ungroup, updateBg, updateEnv, updateItem, usedImages, venueEnv, withAngle, zoneContents,
  alignItems, distributeItems, lockedIds, onlyLockChanged, selUnits, setEnvLock, setItemsLock, toggleSelected,
} from '../domain/layout';
import type { AlignTo, TextPatch, ZoneContents } from '../domain/layout';
import {
  applyLayoutImport, buildLayoutFile, buildTemplateFile, differentVenueName, factsFromFile, fileSummary, layoutFileName, mapFromFile, mergeFacts, parseLayoutFile,
  planLayoutImport, templateFromFile,
} from '../domain/layoutFile';
import {
  PROMO_IMG_TOTAL_MAX, PROMO_LIMITS, PromoBookEntry, PromoText, isPromoCategory, onlyPromoChanged, promoLink, promoOf, promoRows, promoTitle, setPromo, usedPromoImages,
} from '../domain/promo';
import { localDate } from '../domain/util';
import { MAX_ZOOM, View, carryView, fitTo, padTo, panBy, pinch, viewBoxOf, zoomBy, zoomPercent } from '../domain/view';
import { canShareFile, downloadBlob, readTextFile, shareFile } from '../export/download';
import { fileToImage, fileToMap, fileToThumb } from '../export/image';
import { downloadSvgAsPdf, downloadSvgAsPng } from '../export/pdf';
import { Composite, DimensionStatus, EnvElement, EnvKind, Finish, Layout, LayoutBg, PaperDir, PartImage, PartType, PlacedItem, Tone, VenueBase, VenueFact, VenueMap, Warning } from '../types';
import { baseFromPlan } from '../domain/base';
import Grid, { Col, n0 } from './Grid';
import ItemForm from './ItemForm';
import LayoutSvg, { BG_HANDLE, figureBox, figureScale, freeAutoText, itemAutoText } from './LayoutSvg';
import NumInput from './NumInput';
import { PHONE, stickyBottom, useMediaQuery } from './useMedia';

/** 会場のもの（雛形に保存される） */
const VENUE_KINDS: { kind: EnvKind; label: string }[] = [
  { kind: 'booth', label: '会場区画' },
  { kind: 'passage', label: '通路' },
  { kind: 'shop', label: '周辺店舗' },
  { kind: 'entrance', label: '入口' },
  { kind: 'wall', label: '壁・扉' },
  { kind: 'stairs', label: '階段' },
  { kind: 'text', label: '文字' },
  { kind: 'pillar', label: '柱' },
  { kind: 'power', label: '電源' },
  { kind: 'nogo', label: '設置不可' },
];
/** この案件のもの（雛形には保存されない。雛形を読み込み直しても残る） */
const EVENT_KINDS: { kind: EnvKind; label: string }[] = [
  { kind: 'zone', label: '区画' },
  { kind: 'flow', label: '動線' },
];
/**
 * フリーパーツ（Version 6.6）: 自由に置く図形・線・矢印・テキスト・画像。個数・備品費・収支には、入らない。
 * 案件ごとのもの（「会場のもの」にしたものだけ、雛形に保存される）
 */
const FREE_LABELS: { kind: EnvKind; label: string }[] = [
  { kind: 'rect', label: '四角形' }, { kind: 'round', label: '角丸四角形' }, { kind: 'ellipse', label: '円・楕円' }, { kind: 'triangle', label: '三角形' },
  { kind: 'line', label: '線' }, { kind: 'arrow', label: '矢印' }, { kind: 'label', label: 'テキスト' }, { kind: 'image', label: '画像' },
];
const KIND_LABEL = Object.fromEntries([...VENUE_KINDS, { kind: 'zone', label: '区画（コンテンツ）' }, { kind: 'flow', label: '動線' }, ...FREE_LABELS].map((k) => [k.kind, k.label]));
/** 図のそばの「＋ 図形」の欄に並べるもの。円と楕円は、同じ種別の、初めの大きさ違い。画像は、別のボタン（ファイルを選ぶ） */
const QUICK_FREE: { key: string; kind: EnvKind; label: string; init?: Partial<EnvElement> }[] = [
  { key: 'rect', kind: 'rect', label: '四角形' }, { key: 'round', kind: 'round', label: '角丸' }, { key: 'circle', kind: 'ellipse', label: '円' },
  { key: 'ellipse', kind: 'ellipse', label: '楕円', init: { w: 160, h: 100 } }, { key: 'triangle', kind: 'triangle', label: '三角形' },
  { key: 'line', kind: 'line', label: '線' }, { key: 'arrow', kind: 'arrow', label: '矢印' }, { key: 'label', kind: 'label', label: 'テキスト' },
];
/** フリーパーツの色（押して選ぶ見本の色。図の上の色は、LayoutSvg が決める） */
const FREE_TONES: { value: Tone; label: string; color: string }[] = [
  { value: 'black', label: '黒', color: '#22292e' }, { value: 'gray', label: 'グレー', color: '#a9b4c4' }, { value: 'white', label: '白', color: '#ffffff' },
  { value: 'red', label: '赤', color: '#c62828' }, { value: 'orange', label: '橙', color: '#e07b00' }, { value: 'yellow', label: '黄', color: '#e0b400' },
  { value: 'green', label: '緑', color: '#1f8a5f' }, { value: 'blue', label: '青', color: '#2f6fb5' }, { value: 'purple', label: '紫', color: '#6b4fa0' }, { value: 'pink', label: 'ピンク', color: '#c2416b' },
];
/** 複数選択の「そろえる」（Version 7.5。domain/layout.ts の alignItems） */
const ALIGNS: { to: AlignTo; label: string; name: string }[] = [
  { to: 'left', label: '左', name: '左の端をそろえる' }, { to: 'center', label: '左右中央', name: '左右の中央をそろえる' }, { to: 'right', label: '右', name: '右の端をそろえる' },
  { to: 'top', label: '上', name: '上の端をそろえる' }, { to: 'middle', label: '上下中央', name: '上下の中央をそろえる' }, { to: 'bottom', label: '下', name: '下の端をそろえる' },
];
/** 図形（中を塗るもの。「枠線だけ」にできる） */
const SHAPE_KINDS = new Set<EnvKind>(['rect', 'round', 'ellipse', 'triangle']);
/** 図のそばの「追加」の欄での名前（区画は、短く） */
const QUICK_LABEL = Object.fromEntries([...VENUE_KINDS, ...EVENT_KINDS].map((k) => [k.kind, k.label])) as Record<EnvKind, string>;
/** 読み込めるレイアウトファイルの大きさ（これより大きいものは、読む前に断る。ふつうのファイルは数十 KB。会場図の画像が入ると、数百 KB） */
const MAX_FILE_BYTES = 2 * 1024 * 1024;
/** 会場図が、登録済みの基本レイアウトと合わせて、会場 1 件の大きさを超えるときの知らせ（取り込まない。何も変えない） */
const MAP_TOO_BIG = '会場図（背景の画像）が大きく、この会場に登録済みの基本レイアウトと合わせると、保存できる大きさを超えるため、取り込めません（何も変えていません）。\n\n会場図を、小さい画像にするか、「会場」の画面で、基本レイアウトの登録を解除してから（あとで、登録し直せます）、もう一度お試しください。';
/** 会場図の大きさを、ボタン 1 回で変える倍率・濃さを変える幅 */
const BG_ZOOM = 1.1;
const BG_FADE = 0.1;

/** レイアウトの変更と一緒に、同じ 1 回の更新で入れるもの */
export interface LayoutChangeExtra {
  /** 雛形のファイルにあった会場情報（template モード）。受け取った側が、いまの会場情報に足す */
  addFacts?: VenueFact[];
  /**
   * 会場図の画像（template モード。雛形と同じ、会場マスタの行にある）。入れる・置き換える（画像）・消す（null）。
   * 項目が無ければ、会場図は、そのまま
   */
  map?: VenueMap | null;
  /**
   * 会場の基本レイアウト（template モード。Version 7.3）。配置のあるレイアウトのファイルを、会場に読み込んだとき（基本レイアウトが未登録のときだけ）。
   * 受け取った側が、会場の行の base に入れ、パーツマスタに無いパーツ（newParts）を、パーツマスタに足す
   */
  base?: { base: VenueBase; newParts: PartType[] };
  /**
   * レイアウトに置いた画像（フリーパーツの「画像」。project モード）。この変更のあとで、案件に持つ画像の全部（図で使っているものだけ）。
   * 項目が無ければ、画像は、そのまま。図と、同じ 1 回の更新で入れる（画像だけが先に消える・図だけが先に変わる、ということが無いように）
   */
  images?: Record<string, PartImage>;
  /**
   * 販促物のプレビュー画像（Version 7.1。project モード）。この変更のあとで、案件に持つプレビュー画像の全部（図のパーツの控えが指しているものだけ）。
   * 項目が無ければ、そのまま。図と、同じ 1 回の更新で入れる
   */
  promoImages?: Record<string, PartImage>;
}
const TONE_OPTIONS = [{ value: 'gray', label: 'グレー' }, { value: 'purple', label: '紫' }, { value: 'green', label: '緑' }, { value: 'orange', label: '橙/茶' },
  { value: 'blue', label: '青' }, { value: 'pink', label: 'ピンク' }, { value: 'yellow', label: '黄' }];
/** フリーパーツだけに使える色（会場のもの・区画・動線には、付けない: 更新前の画面を開いたままの端末は、これらの色を描けない） */
const FREE_ONLY_TONES = [{ value: 'white', label: '白' }, { value: 'black', label: '黒' }, { value: 'red', label: '赤' }];
/** 下の表の「色」の選択肢（フリーパーツ用の色を含む） */
const GRID_TONE_OPTIONS = [...TONE_OPTIONS, ...FREE_ONLY_TONES];
const DIR_OPTIONS = [{ value: 'left', label: '←' }, { value: 'right', label: '→' }, { value: 'up', label: '↑' }, { value: 'down', label: '↓' }];
/** 色を選べる種別・補足を書ける種別・矢印の向きを持つ種別 */
const HAS_TONE = new Set<EnvKind>(['shop', 'text', 'zone', 'flow', 'wall']);
const HAS_SUB = new Set<EnvKind>(['shop', 'zone']);
const HAS_DIR = new Set<EnvKind>(['entrance', 'flow']);
/** ボタン 1 回で変える倍率 */
const ZOOM_STEP = 1.5;
/**
 * 指・ペンで触れたときに、「動かした」とみなすまでの遊び（画面の px）。これより小さい動きは、触れただけ（選ぶ・選択を外す）として扱う。
 * （指は、触れただけでも数 px 動く。拡大していない図では、1px が数 cm に当たるので、遊びが無いと、選ぶたびにパーツがずれる）
 */
const TOUCH_SLOP = 8;
/** マウスで、表示の移動を始めるまでの遊び（px） */
const MOUSE_SLOP = 4;
/**
 * 大きさを変えるつまみ: 幅（奥行）を変え始めるのは、指が、その向きに、遊びの分だけ動き、かつ、もう一方の向きの動きの、この割合以上になってから。
 * ほぼ横（縦）にだけなぞったときは、幅（奥行）だけが変わる（指のぶれで、もう一方が変わらない。吸着で、そろえ直されもしない）。斜めになぞれば、両方が変わる
 */
const AXIS_RATIO = 0.25;
/** 図を縦に並べる幅（狭い画面）。この幅では、選んだものへの操作を、画面の下に固定して出す（app.css の並び替えと同じ幅） */
const COMPACT = '(max-width: 900px)';
/** スマホの幅で、図を 1 画面に収めるために狭めるときの、いちばん狭い幅（図の欄の幅に対する割合） */
const FIG_MIN_SHARE = 0.6;
/**
 * 図の欄（「追加」の欄・拡大縮小・図）を、画面の上に固定した見出しの下に合わせるときの、見出しとのすき間（px）。
 * 図の高さを 1 画面に収めるときも、同じ値で数える（Version 7.2。別々の値で数えると、図の下端が、下のタブに 1px 隠れる）
 */
const FIG_TOP_GAP = 4;
/** 指で触れる端末か（大きさを変えるつまみの、触れる範囲を広げる） */
const COARSE = '(pointer: coarse)';
/** 全画面編集（Version 7.5）: 図面のまわりに取る余白（図面の長い辺に対する割合）。図面の端に置いたもの・つまみを、画面の端で押しにくくしないため */
const FS_MARGIN = 0.03;
/** マウスの左ボタン・指・ペン（右クリックなどでは、図の操作を始めない。離した合図が届かずに、操作が残るのを避ける） */
const primaryButton = (ev: PointerEvent) => ev.pointerType !== 'mouse' || ev.button === 0;
/** 長押し: 押してから、続けて変え始めるまでの時間（ミリ秒）。これより短く離せば、これまでどおり、1 回だけ変える */
const HOLD_WAIT = 400;
/** 長押し: 続けて変える間隔（ミリ秒）。初めの 1 回は、待ち時間のあと、この間隔を置いてから */
const HOLD_EVERY = 90;

/**
 * 図のそばの「追加」の欄に並べる、周辺環境の順（Version 6.3・Issue #107）。スマホでは、横に送って選ぶので、よく足すものを先に置く。
 * 案件では、その案件のもの（区画・動線）を先頭に。会場のものは、いくつも足すもの（通路 → 壁・扉 → 柱 → 入口）を先に、会場に 1 つのもの（会場区画）・そのほかを後に
 */
const QUICK_VENUE: EnvKind[] = ['passage', 'wall', 'pillar', 'entrance', 'booth', 'shop', 'stairs', 'text', 'power', 'nogo'];
const QUICK_EVENT: EnvKind[] = ['zone', 'flow'];

/**
 * 「選択中」の欄の数値の入力（位置・大きさ。Version 6.3・Issue #107）。
 * Enter・欄を離れたときに、1 回だけ確定する（打っている途中の値では、図を動かさない。「元に戻す」も、1 回で戻る）。
 * 打った値は、打ち始めたときに選んでいたものに確定する:
 *   - 呼ぶ側で、選んでいるものごとに key を付けて、別の欄として作り直す（前のものへ打った値が、あとから選んだものに入らないように）
 *   - iPhone の Safari は、ボタンを押しても、入力欄からフォーカスが外れない（欄を離れた合図が来ない）。欄の外を押したときに確定できるよう、
 *     確定の関数を pending に預ける（エディタの flushTyped が呼ぶ。押したボタンの処理・図の操作は、確定のあとの図に対して行われる）
 *   - 確定しないまま、欄が消えたとき（ほかの端末の変更で、選んでいたものが消えた、など）は、打ちかけの値を捨てる
 *     （消えたあとで確定すると、消える前の画面が持っている関数で保存することになり、その間の変更を、古い内容で上書きしかねない）
 */
function SelNum({ label, name, value, onCommit, pending, testid, zeroBlank, disabled }: {
  label: string;
  /** 読み上げ用の名前（「位置 X（cm）」など） */
  name: string;
  value: number;
  onCommit: (v: string) => void;
  pending: MutableRefObject<(() => void) | null>;
  testid: string;
  /** 0 が入りうる欄（位置）。触れたときに、0 を空欄で見せる（指で触れると、全選択にならないので、打った数字の前後に 0 が残る。空欄のまま離れれば、何も変わらない） */
  zeroBlank?: boolean;
  /** 打てなくする（Version 7.5。位置をロックしてあるものの、位置・大きさ・傾き） */
  disabled?: boolean;
}) {
  const draft = useRef<string | null>(null);
  const latest = useRef(onCommit);
  latest.current = onCommit;
  const flush = useRef(() => {
    const d = draft.current;
    draft.current = null;
    if (pending.current === flush.current) pending.current = null;
    if (d !== null) latest.current(d);
  });
  useEffect(() => {
    const f = flush.current;
    return () => { draft.current = null; if (pending.current === f) pending.current = null; };
  }, [pending]);
  return (
    <label className="numrow__cell">{label}
      <NumInput
        value={String(Math.round(value * 10) / 10)} aria-label={name} data-selnum="1" data-testid={testid} blankIsZero={zeroBlank} disabled={disabled}
        onValue={(v) => { draft.current = v; pending.current = flush.current; }}
        onBlur={() => flush.current()}
        // Enter で決めたあと、フォーカスは、どこにも置かない（エディタに戻すと、続けて押した Backspace が、「選んでいるものを消す」になる。
        // 数字を直そうとして押すことがあるので、消えないほうを取る。Ctrl+Z・矢印キーは、図か、エディタを押してから）
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) e.currentTarget.blur(); }}
      />
    </label>
  );
}

interface Props {
  mode: 'project' | 'template';
  layout: Layout;
  /**
   * レイアウトの変更。extra があれば、同じ 1 回の更新で一緒に入れる
   * （別々に更新すると、「この端末だけのデータ」では、後の更新が前の更新を消してしまう）。
   */
  onChange: (l: Layout, extra?: LayoutChangeExtra) => void;
  partTypes: PartType[];
  composites: Composite[];
  /** タイトルの材料（project モード） */
  projectName?: string;
  venueName?: string;
  /** 会場の、日報での別名。ファイルを読み込むときに、ファイルの会場名と見比べるためだけに使う（図・ファイルには出さない） */
  venueAliases?: string[];
  /** 会期（project モード）。図のタイトルの下と、PDF のファイル名に入る */
  startDate?: string;
  endDate?: string;
  warnings?: Warning[];
  /** 会場雛形の周辺環境を読み込み直す（project モード） */
  onReloadTemplate?: () => void;
  /** いまの周辺環境を会場雛形として保存する（project モード） */
  onSaveAsTemplate?: () => void;
  /**
   * いまの配置（周辺環境・区画・動線・パーツ）を、会場の基本レイアウトとして登録する（Version 7.3。project モードで、会場が選ばれているとき）。
   * 未指定なら、登録できない（会場の無い案件）
   */
  onSaveAsBase?: () => void;
  /** 会場の基本レイアウトの、いまの登録（「2026-12-17 14:05・パーツ 24 個」。未登録なら、渡さない）。表示するだけ */
  baseNote?: string;
  /** 会場の雛形の編集で、ファイルの配置を、基本レイアウトに登録しない（共有データの最新の内容を、受け取れていない間。ほかの端末の登録を、確かめずに置き換えないように） */
  baseHold?: boolean;
  /**
   * PDF を出力したことの記録（project モード）。「版 version として、指紋 fp の図を、issuedAt に出力した」。
   * 受け取った側は、**その時点の最新のレイアウト**に記録を足す（出力の処理中に届いた変更を消さないため）。
   * 未指定なら、押した時点のレイアウトに記録して onChange で返す。
   */
  onIssue?: (version: number, fp: Fingerprint, issuedAt: string) => void;
  /** レイアウトのファイルを読み込んだときに、パーツマスタに無いパーツを足す（project モード） */
  onAddPartTypes?: (parts: PartType[]) => void;
  /**
   * 会場情報（template モード）。雛形のファイルに入れる。渡されていれば、雛形のファイルを読み込むときに、
   * ファイルの会場情報を onChange の extra.addFacts で返す（いまの会場情報に足すのは、受け取った側）。
   */
  facts?: VenueFact[];
  /**
   * この図が、この画面の操作によらずに入れ替わった回数（共有データのときだけ。store/sharedSession.ts の foreign）。
   * 数えるのは、ほかの端末（ほかの画面）の変更が届いたときと、前回の残り（送る前に閉じられた画面の変更）を引き取った・反映せずに外したとき。
   * 増えたら、入れ替わる前の図をもとにした操作をやめる:「元に戻す」の履歴を捨て、動かしかけの移動を取り消す。
   * 図は、全体で 1 つの項目として保存されるので、前の図に戻す・前の図をもとにした移動を確定すると、届いた変更が丸ごと消える。
   */
  foreign?: number;
  /** 会場図（背景の画像）。会場マスタの行にある（1 会場に 1 枚）。無ければ、会場図なし */
  map?: VenueMap;
  /**
   * 会場図の画像を、会場マスタの行に入れる・置き換える・消す（null）。project モードで、会場が選ばれているときに渡す。
   * template モードでは、使わない（雛形と同じ行なので、onChange の extra.map で、1 回の更新にまとめる）。
   * project モードで未指定なら、会場図を取り込めない（会場の無い案件。画像の置き場所が無い）。
   */
  onSetMap?: (map: VenueMap | null) => void;
  /**
   * この会場図を、会場の行に入れられるか（会場 1 件の大きさに収まるか。基本レイアウトと、同じ行に入るため。domain/base.ts の mapFits）。
   * 収まらないときは、取り込む前に知らせて、何も変えない。未指定なら、確かめない
   */
  mapFits?: (map: VenueMap) => boolean;
  /** 会場の雛形の、図面サイズと、会場図の置き方（project モード）。この図の置き方を、雛形にも保存できるか・保存してあるかを見るのに使う */
  venueTemplate?: Pick<Layout, 'width' | 'height' | 'bg'>;
  /** この図での会場図の置き方を、会場の雛形にも保存する（project モード。次にこの会場で作る図に、同じ置き方で敷かれる） */
  onSaveBgToTemplate?: (bg: LayoutBg) => void;
  /** 会場の無い案件で、会場を登録する（project モード。会場図は、会場ごとに保存するため） */
  onNeedVenue?: () => void;
  /** レイアウトに置いた画像（フリーパーツの「画像」）。案件に持つ（project モード。番号 → 画像） */
  images?: Record<string, PartImage>;
  /**
   * ツールバー（版・用紙・PDF・画像・吸着・編集する層）を、開け閉めするときに渡す（Version 7.2。project モードの、スマホの幅）。true＝開いている・false＝閉じている。
   * 案件の見出しの「出力・設定」で開け閉めする。開いたツールバーは、見出しのすぐ下に、図の上に重ねて出す（図を、押し下げない）。
   * 広い画面・雛形の編集では、渡さない（未指定＝これまでどおり、図の上に、いつも出す）
   */
  toolsOpen?: boolean;
  /** 販促物のプレビュー画像（Version 7.1）。案件に持つ（project モード。番号 → 画像） */
  promoImages?: Record<string, PartImage>;
  /** これまでに使った販促物（Version 7.1。project モード。すべての案件の図の控えから集めたもの。新しいものから）。選ぶと、このパーツの控えに写す */
  promoBook?: PromoBookEntry[];
  /**
   * 保存の状態（Version 7.5。全画面編集の間、上の帯に出す。案件の見出しに出しているものと同じ）。
   * label＝全文・short＝短い文・tone＝色（shared＝共有データ・local＝この端末だけ・error＝確認できない）。渡さなければ、出さない
   */
  sync?: { label: string; short: string; tone: 'shared' | 'local' | 'error' };
}

/** 選んでいるもの。bg は、会場図（位置を直している間だけ） */
type Sel = { type: 'item'; ids: string[]; primary: string } | { type: 'env'; id: string } | { type: 'bg' } | null;

export default function LayoutEditor({
  mode, layout, onChange, partTypes, composites, projectName = '', venueName = '', venueAliases, startDate = '', endDate = '', warnings = [],
  onReloadTemplate, onSaveAsTemplate, onSaveAsBase, baseNote, baseHold, onIssue, onAddPartTypes, facts, foreign = 0, map, onSetMap, mapFits, venueTemplate, onSaveBgToTemplate, onNeedVenue, images, toolsOpen,
  promoImages, promoBook, sync,
}: Props) {
  const [layer, setLayer] = useState<'parts' | 'env'>(mode === 'template' ? 'env' : 'parts');
  const [grid, setGrid] = useState(5);
  const [sel, setSel] = useState<Sel>(null);
  // 「パーツ配置」で、会場区画・通路・区画の上を押したときに出す、「これを選ぶ」の案内（その要素の ID。Version 6.4）。
  // 選択・層が変わったら、消す（選び直した・層を切り替えたあとに、前の案内が、また出ないように）
  const [offer, setOffer] = useState<string | null>(null);
  useEffect(() => { setOffer(null); }, [sel, layer]);
  const [draft, setDraft] = useState<Layout | null>(null);
  const [busy, setBusy] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  // 図の拡大表示（null＝全体）。画面の表示だけのもので、保存しない
  const [view, setView] = useState<View | null>(null);
  // ── 全画面編集（Version 7.5） ──
  // 同じ編集画面を、そのまま、画面いっぱいに広げる（別の画面にしない。図・選択・「元に戻す」の履歴は、切り替えても、そのまま）。
  // 図のまわりの欄（案件の見出し・タブ・「追加」の欄・表）を隠して、図を、画面の残り全部に描く。操作は、上下（横向きでは、左右）の帯から呼び出す
  const [fs, setFs] = useState(false);
  const fsRef = useRef(fs); fsRef.current = fs;
  /** 全画面の間に、図に重ねて開いている欄（add＝「＋ 追加」・detail＝「選択中」の欄）。図の表示（位置・倍率）は、開け閉めしても、動かない */
  const [fsSheet, setFsSheet] = useState<'add' | 'detail' | null>(null);
  /**
   * 全画面の間の、図の欄の大きさ（px。画面の回転・ブラウザの帯の出入りで、変わる）。状態は、「幅x高さ」の文字で持つ（値で比べられるように。
   * 測り直しの合図は、優先度の違うもの（画面の大きさの変化・図の欄の大きさの監視）が、続けて届く。React が、先に届いた合図を後回しにすると、
   * あとの合図を、描き直しのたびに計算し直す。そのたびに、新しい入れ物（オブジェクト）を返すと、「変わった」と見なされて、描き直しが止まらなくなる）
   */
  const [stageKey, setStageKey] = useState<string | null>(null);
  const stage = useMemo(() => {
    if (!stageKey) return null;
    const [w, h] = stageKey.split('x').map(Number);
    return { w, h };
  }, [stageKey]);
  /** 全画面にする前の、ページの位置（戻ったときに、同じ所へ） */
  const fsScroll = useRef<number | null>(null);
  // ── 複数選択（Version 7.5。備品だけ） ──
  // 入れている間は、備品を押すたびに、選択に足す・外す（何もない所を押しても、選択は、そのまま）。PC では、Shift を押しながらのクリックでも、同じ
  const [multi, setMulti] = useState(false);
  // 上部のツールバーが画面に見えているか。見えていない間は、図の近く（画面の右下）に「元に戻す」を固定で出す
  // （図は縦に長く、スマホでは、図を操作するたびにツールバーまで戻らないと元に戻せなかったため。Issue #87）
  const barRef = useRef<HTMLDivElement>(null);
  const [barVisible, setBarVisible] = useState(true);
  useEffect(() => {
    const el = barRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    // 上から 90px（画面上部に固定している見出しと帯の高さ）の下に隠れている間も「見えていない」とみなす
    const io = new IntersectionObserver(([e]) => setBarVisible(e.isIntersecting), { rootMargin: '-90px 0px 0px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  // スマホの幅の、案件のレイアウトの画面: 開いたツールバーを、案件の見出しのすぐ下に重ねる位置（見出しの下端。Version 7.2）。
  // 開いたときに測る（文字を大きくしている端末では、見出しが高くなる。決め打ちにすると、ツールバーの上の端が、見出しの裏に入る）
  const [toolsTop, setToolsTop] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (!toolsOpen) return undefined;
    const fit = () => setToolsTop(stickyBottom());
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [toolsOpen]);
  const drag = useRef<{
    /** 押している指（ポインタ）。ほかの指・ボタンの動きでは、動かさない */
    id: number;
    /** 押した位置（画面上） */
    cx: number; cy: number;
    /** 押した位置を図面座標に直したもの・動かす元のレイアウト。どちらも最初に動いた時点で確定する */
    origin: { x: number; y: number } | null; base: Layout | null;
    moved: boolean;
    /** 指・ペンで押した（少し動くまでは、動かさない） */
    coarse: boolean;
    /** 押す前の選択。2 本目の指が来て、拡大・縮小に切り替えたときに、戻す */
    prevSel: Sel;
    /** 動かす（move）か、右下のつまみで大きさを変える（resize。周辺環境だけ）か */
    kind: 'move' | 'resize';
    /** つまみで、幅・奥行を、変え始めたか（resize だけ。指が、その向きに動いてから変える。AXIS_RATIO） */
    ax: boolean; ay: boolean;
    /** 動かさずに離したとき（タップ）に、選ぶもの（選んである周辺環境の上の備品に触れたとき・複数選択。to が null なら、選択を外す）。なければ null */
    tap: { to: Sel } | null;
    /** 押している間、動かさない（Version 7.5。ロックしてあるものを含む選択）。動かさずに離したとき（タップ）の扱いは、tap のとおり */
    still: boolean;
  } | null>(null);
  const history = useRef<Layout[]>([]);
  /** 長押しで、続けて変えている途中のもの（下の startHold。Version 7.1） */
  const hold = useRef<{
    /** 押している指（ポインタ）と、押したボタン */
    pointer: number; el: Element;
    /** 1 回分の変更（押したときに選んでいたもの・量で作ったもの） */
    apply: (l: Layout) => Layout;
    /** 区画の移動か（確定のときに、区画の中身の控えを残す） */
    keepZone: boolean;
    wait: number; tick: number | null;
    /** 続けて変えた結果（まだ、変えていなければ null） */
    cur: Layout | null;
  } | null>(null);
  /**
   * いまの押下（指・マウス）で、長押しによる変更があったか。離したときにブラウザが出すクリックを、1 回だけ、受け流すのに使う
   * （押し始めるたびに、false に戻す。ほかの端末の変更で、長押しを取り消したあとに離したときも、受け流す）
   */
  const heldPress = useRef(false);

  const shown = draft ?? layout;
  const counts = useMemo(() => countParts(shown), [shown]);
  // ── 位置のロック・複数選択（Version 7.5） ──
  /** ロックしてあるものの ID（パーツは、グループの 1 台でもロックしてあれば、まとまりの全部。周辺環境は、その要素） */
  const locked = useMemo(() => lockedIds(layout), [layout]);
  const lockList = useMemo(() => [...locked], [locked]);
  /** 選んでいるものに、ロックしてあるものが入っている（その間は、動かす・大きさ・傾き・反転・削除を、受けない） */
  const selLocked = sel?.type === 'item' ? sel.ids.some((id) => locked.has(id)) : sel?.type === 'env' ? locked.has(sel.id) : false;
  /** 選んでいるパーツの、まとまりの数（グループは 1 つ。2 つ以上なら、複数選択） */
  const selUnitCount = useMemo(() => (sel?.type === 'item' ? selUnits(layout, sel.ids).length : 0), [layout, sel]);
  const selMany = selUnitCount > 1;
  // 「周辺環境」の層に切り替わったら、複数選択をやめる（選べるのは、備品だけ）
  useEffect(() => { if (layer !== 'parts') setMulti(false); }, [layer]);

  // ── 図に描く内容と、版の状態 ──
  // 版の状態は、確定している内容（ドラッグ中の仮の位置ではなく）の指紋で決める
  const mapId = map?.id, mapW = map?.w, mapH = map?.h;
  /** 図に渡す、会場図の画像（要約値と、画素数。画像そのものは、渡さない） */
  const figMap = useMemo(() => (mapId && mapW && mapH ? { id: mapId, w: mapW, h: mapH } : undefined), [mapId, mapW, mapH]);
  const ctx: FigureContext = useMemo(
    () => ({ mode, projectName, venueName, startDate, endDate, map: figMap }), [mode, projectName, venueName, startDate, endDate, figMap],
  );
  const committed = useMemo(() => figureModel(layout, partTypes, ctx), [layout, partTypes, ctx]);
  const model = useMemo(() => (draft ? figureModel(draft, partTypes, ctx) : committed), [draft, committed, partTypes, ctx]);
  const fp = useMemo(() => fingerprint(committed), [committed]);
  const state = useMemo(() => figureState(layout, fp), [layout, fp]);
  // ── 会場図（背景の画像） ──
  /** 会場図を取り込めるか（雛形の編集・会場が選ばれている案件）。画像は、会場マスタの行に入れるので、会場の無い案件では、取り込めない */
  const canMap = mode === 'template' || !!onSetMap;
  /** 画面にだけ出す会場図（出力に入れない設定のとき）。図のモデル（出力・指紋）には入れずに、編集用の表示として描く */
  const backdrop = useMemo(() => (shown.bg?.noPrint ? figureBg(shown.bg, figMap) : undefined), [shown.bg, figMap]);
  /** 会場図の位置を直している（この間だけ、図の上で、会場図を動かせる。備品・周辺環境は、押せない） */
  const adjusting = sel?.type === 'bg';
  /** 縮尺合わせで、図の上に指した点（null は、縮尺合わせをしていない。位置を直している間だけ） */
  const [calib, setCalib] = useState<{ x: number; y: number }[] | null>(null);
  useEffect(() => { if (!adjusting) setCalib(null); }, [adjusting]);
  const [importing, setImporting] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  // 図の全体の枠と、いま見えている範囲。拡大していなければ、見えている範囲＝全体
  // 全画面編集（Version 7.5）の間は、「全体」を、図面（幅×奥行）と、まわりの少しの余白にする（タイトル・凡例・未確認事項は、見せない。出力は、変わらない）。
  // 枠の縦横比は、図の欄に合わせる（図を、欄いっぱいに描く。押した位置・2 本の指の計算は、図の要素の大きさ＝欄の大きさで行う）。
  // 欄が余る向きの余白は、下（横に余るときは、右）に寄せる＝図を、上・左に置く（下から・右から、図に重ねて開く欄に、図が隠れにくい）
  const figFull = useMemo(() => figureBox(model), [model]);
  const full = useMemo(() => {
    if (!fs || !stage) return figFull;
    const m = Math.max(shown.width, shown.height) * FS_MARGIN;
    const padded = padTo({ x: -m, y: -m, w: shown.width + m * 2, h: shown.height + m * 2 }, stage.w / stage.h);
    return { ...padded, x: -m, y: -m };
  }, [fs, stage, figFull, shown.width, shown.height]);
  const vb = useMemo(() => viewBoxOf(full, view), [full, view]);
  const fullRef = useRef(full); fullRef.current = full;
  const viewRef = useRef(view); viewRef.current = view;
  /** 表示を変える。続けて届く合図（ホイール・指の動き）が、描き直しを待たずに、直前の結果から続けられるよう、控えもその場で書き換える */
  const applyView = (v: View | null) => { viewRef.current = v; setView(v); };
  // ── 全画面編集（Version 7.5）: 図の欄の大きさ・表示の引き継ぎ・ページの固定 ──
  // 図の欄を測る（全画面の間だけ。画面の回転・ブラウザの帯の出入りで、変わる）
  useLayoutEffect(() => {
    if (!fs) { setStageKey(null); return undefined; }
    const el = canvasRef.current;
    if (!el) return undefined;
    const measure = () => {
      const w = Math.round(el.clientWidth), h = Math.round(el.clientHeight);
      if (w > 0 && h > 0) setStageKey(`${w}x${h}`);
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener('resize', measure);
    return () => { ro?.disconnect(); window.removeEventListener('resize', measure); };
  }, [fs]);
  // 通常の画面 ⇄ 全画面・画面の回転で、「全体」の枠と、図の幅（px）が変わる。拡大しているときは、見ている所（中心）と、見かけの大きさを、引き継ぐ
  // （全体を見ているときは、全体のまま）。図の向きは、変えない
  const geom = useRef<{ key: string; full: { x: number; y: number; w: number; h: number }; px: number } | null>(null);
  useLayoutEffect(() => {
    if (fs && !stage) return;                                           // 全画面に切り替えた直後（図の欄を、まだ測っていない）
    const px = fs && stage ? stage.w : svgRef.current?.getBoundingClientRect().width ?? 0;
    const key = fs && stage ? `f:${stage.w}x${stage.h}` : 'n';
    const prev = geom.current;
    geom.current = { key, full, px };
    if (prev && prev.key !== key && viewRef.current) applyView(carryView({ full: prev.full, view: viewRef.current, px: prev.px }, { full, px }));
  });
  // 全画面の間は、ページを送らせない（図の上の指の動きは、すべて、図の操作にする）。戻ったら、全画面にする前の、ページの位置に戻す
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (fs) { root.classList.add('kkl-fs'); return () => { root.classList.remove('kkl-fs'); }; }
    if (fsScroll.current !== null) { window.scrollTo(window.scrollX, fsScroll.current); fsScroll.current = null; }
    return undefined;
  }, [fs]);
  // 全画面の間: 文字のキーボードが、画面の下を隠している高さを、図に重ねて開く欄に伝える（数値・名前の入力欄が、キーボードに隠れないように。
  // iPhone の Safari は、キーボードを出しても、画面の大きさを変えない＝画面に固定したものは、キーボードの下に入る）。図・帯は、動かさない
  useEffect(() => {
    const vv = window.visualViewport, el = canvasRef.current?.closest<HTMLElement>('.editor');
    if (!fs || !vv || !el) return undefined;
    const on = () => {
      // ページそのものを、指で広げている間は、見えている範囲が狭いだけなので、数えない
      const hidden = vv.scale > 1.01 ? 0 : el.getBoundingClientRect().bottom - (vv.offsetTop + vv.height);
      el.style.setProperty('--fs-kb', `${hidden > 80 ? Math.round(hidden) : 0}px`);
      el.style.setProperty('--fs-vh', `${Math.round(vv.height)}px`);
    };
    on();
    vv.addEventListener('resize', on);
    vv.addEventListener('scroll', on);
    return () => {
      vv.removeEventListener('resize', on);
      vv.removeEventListener('scroll', on);
      el.style.removeProperty('--fs-kb');
      el.style.removeProperty('--fs-vh');
    };
  }, [fs]);
  /** 新しく置くものの位置。拡大している間は、見えている範囲の中心（置いたものが、画面の外に出ないように） */
  const spawnAt = view ? { x: vb.x + vb.w / 2, y: vb.y + vb.h / 2, spread: Math.min(vb.w, vb.h) / 4 } : undefined;
  // ── 狭い画面・指で触れる端末（Version 6.4・Issue #107） ──
  const compact = useMediaQuery(COMPACT);
  const coarse = useMediaQuery(COARSE);
  // 大きさを変えるつまみの大きさ（cm）。画面上で、いつも同じ大きさ（指: 見た目 18px・触れる範囲 44px。マウス: 12px・24px）になるよう、いまの表示の倍率から決める。
  // 図の幅は、描いたあとで分かるので、初めの描画では出さない（つまみは、何かを選んだとき＝描いたあとにだけ出る）
  const svgWidth = svgRef.current?.getBoundingClientRect().width ?? 0;
  const handle = useMemo(() => {
    if (svgWidth <= 0) return undefined;
    const px = vb.w / svgWidth;                                       // 画面の 1px が、図面の何 cm か
    const hit = (coarse ? 22 : 12) * px;
    return { r: (coarse ? 9 : 6) * px, hit, off: hit / Math.SQRT2 };
  }, [vb.w, svgWidth, coarse]);
  // スマホの幅: 「追加」の欄・拡大縮小・図の全体を、1 画面に収める（Version 6.6）。「追加」の欄に図形の行を足したぶん・縦に長い図（A4 縦など）でも、
  // 図の下端が、下のタブに隠れないように、図の幅を狭めて、高さを収める（図そのものを小さくするので、押した位置と図面の位置は、ずれない）。狭めすぎない（幅の 6 割まで）
  const [figW, setFigW] = useState<number | null>(null);
  const figRatio = vb.w / vb.h;
  useLayoutEffect(() => {
    const fit = () => {
      const svg = svgRef.current, el = canvasRef.current;
      let next: number | null = null;
      if (!fs && compact && svg && el && figRatio > 0) {
        const above = svg.getBoundingClientRect().top - el.getBoundingClientRect().top;      // 図の上にあるもの（「追加」の欄・拡大縮小）の高さ
        const tabs = document.querySelector('.sheettabs')?.getBoundingClientRect();
        const below = tabs && tabs.top > window.innerHeight / 2 ? window.innerHeight - tabs.top : 0;   // 画面の下に固定されたタブ
        const room = window.innerHeight - stickyBottom() - FIG_TOP_GAP - above - below;      // 図の欄の上端を、見出しの下（FIG_TOP_GAP）に合わせたときに、図の下端が、下のタブの上端までに収まる高さ
        const w = Math.floor(Math.max(el.clientWidth * FIG_MIN_SHARE, room * figRatio));
        if (w < el.clientWidth) next = w;
      }
      setFigW(next);
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  });
  // スマホの幅で、案件のレイアウトを開いたら、図（の上の「追加」の欄）を、画面の上端に合わせる（図を、すぐに見える所に。
  // それまでは、案件の見出し・ツールバーの下にあって、開くたびに、図まで送る必要があった）。上に固定している見出し・帯の下に合わせる。
  // 開く前の画面（案件の一覧・基本情報）を、下まで送っていた場合も、同じ位置に合わせる（送った位置が残って、図が、画面の上に隠れないように）
  useEffect(() => {
    if (mode !== 'project' || typeof window.matchMedia !== 'function' || !window.matchMedia(PHONE).matches) return;
    const el = canvasRef.current;
    if (!el) return;
    window.scrollTo(window.scrollX, Math.max(0, el.getBoundingClientRect().top + window.scrollY - stickyBottom() - FIG_TOP_GAP));
    // 開いたときに、1 回だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 図に入れる作成日。開いたまま日付が変わっても追従する（図に描いた日付と、出力の記録の日付を、必ず同じ値にする）
  const [today, setToday] = useState(() => localDate());
  useEffect(() => {
    const t = setInterval(() => setToday(localDate()), 30000);
    return () => clearInterval(t);
  }, []);
  /** 図の右上に入れる日付。出力済みで図が変わっていない版は、最初に出力した日（同じ版の PDF は日付まで同じになる） */
  const stampDate = state.status === 'issued' && state.issuedAt ? state.issuedAt : today;

  // 待ったあと（ファイルを読む間など）で使う値・関数は、いちばん新しい描画のものを使う。
  // 古い描画の関数は、その時点の一覧（会場・パーツマスタ）から次の一覧を作るので、待つ間に届いた変更（共有データ）を、古い一覧で上書きしてしまう
  // 「＋ 新しいアイテム」の登録の欄（Version 7.4）を、開いているか
  const [itemForm, setItemForm] = useState(false);
  const live = useRef({ layout, partTypes, facts, busy, onChange, onAddPartTypes, map, onSetMap, mapFits, images, promoImages, baseNote, baseHold });
  live.current = { layout, partTypes, facts, busy, onChange, onAddPartTypes, map, onSetMap, mapFits, images, promoImages, baseNote, baseHold };

  // ── レイアウトに置いた画像（フリーパーツの「画像」。Version 6.6） ──
  // 画像は、案件に持つ（図とは別の項目）。案件に残すのは、図で使っているものだけ（画像のパーツを消したら、画像も外す）。
  // この画面で見た画像は、開いている間、控えておく（「元に戻す」で、消した画像のパーツが戻ったときに、画像も戻せるように）
  const imgCache = useRef<Record<string, PartImage>>({});
  for (const [id, im] of Object.entries(images ?? {})) imgCache.current[id] = im;
  /** その図にしたあとで、案件に持つ画像（いまと変わらなければ undefined＝画像は、そのまま） */
  const imagesFor = (l: Layout): Record<string, PartImage> | undefined => {
    if (mode !== 'project') return undefined;
    const have = live.current.images ?? {};
    const next: Record<string, PartImage> = {};
    for (const id of usedImages(l)) { const im = imgCache.current[id]; if (im) next[id] = im; }
    const a = Object.keys(have), b = Object.keys(next);
    return a.length === b.length && b.every((k) => k in have) ? undefined : next;
  };
  // ── 販促物のプレビュー画像（Version 7.1） ──
  // 決まりは、上の画像と同じ（案件に残すのは、図のパーツの控えが指しているものだけ。開いている間は、控えておく）。案件の、別の項目（promoImages）に持つ
  const promoCache = useRef<Record<string, PartImage>>({});
  for (const [id, im] of Object.entries(promoImages ?? {})) promoCache.current[id] = im;
  const promoImagesFor = (l: Layout): Record<string, PartImage> | undefined => {
    if (mode !== 'project') return undefined;
    const have = live.current.promoImages ?? {};
    const next: Record<string, PartImage> = {};
    for (const id of usedPromoImages(l)) { const im = promoCache.current[id]; if (im) next[id] = im; }
    const a = Object.keys(have), b = Object.keys(next);
    return a.length === b.length && b.every((k) => k in have) ? undefined : next;
  };
  /** その図にするときに、図と一緒に入れるもの（画像・プレビュー画像の、入れ替え）を足す */
  const withImages = (l: Layout, extra?: LayoutChangeExtra): LayoutChangeExtra | undefined => {
    const imgs = imagesFor(l), thumbs = promoImagesFor(l);
    return imgs || thumbs ? { ...extra, ...(imgs ? { images: imgs } : {}), ...(thumbs ? { promoImages: thumbs } : {}) } : extra;
  };
  /**
   * 続けて打った文字を、「元に戻す」の 1 回にまとめるための印（販促物の控えの入力。Version 7.1）。
   * 同じ印の変更が続く間は、履歴を足さない（1 文字ごとに履歴を使うと、長い文を打っただけで、それまでの配置の履歴が、押し出されてしまう）
   */
  const typing = useRef<string | null>(null);

  /**
   * 確定した変更。発行済みの版なら次の版へ繰り上げ、Undo 履歴に積む。
   * base は、変更する前のレイアウト（ふつうは、いま表示しているもの。ファイルの読み込みのように、待ったあとで確定するときは、
   * 待ち終えた時点の最新のものを渡す）。
   */
  // 区画を、中身ごと続けて動かす間は、初めに中にあったものだけを動かす（下の moveEnvSel）。その中身の控え。
  // 区画の移動を確定する間は、持ち続ける。ほかの変更の確定・「元に戻す」・ほかの端末から届いた変更・選択の変更があったら、捨てる（次に動かすときに、決め直す）。
  // （控えが、いまのレイアウトに当てはまるかを、レイアウトそのものを見比べて見分ける方法は、共有データでは使えない。
  //   保存のたびに、同じ内容の、別の入れ物に作り直されるので、続けて動かしていても、毎回、決め直してしまう）
  const zoneKeep = useRef<{ id: string; contents: ZoneContents } | null>(null);
  if (zoneKeep.current && !(sel?.type === 'env' && sel.id === zoneKeep.current.id)) zoneKeep.current = null;
  /**
   * keepZone は、区画の移動のとき（区画の中身の控えを、残す）。
   */
  const commit = (next: Layout, extra?: LayoutChangeExtra, base: Layout = layout, keepZone = false, tag: string | null = null) => {
    // PDF 出力の処理中は編集を受け付けない（出力した図と「出力済み」の記録がずれないようにする）
    if (busy || next === base) return;
    // 長押しで、続けて変えている途中（Version 7.1）に、ほかの変更が確定した: 長押しの分は、確定せずに捨てる
    // （長押しの分は、押し始めたときの図に重ねたもの。離したときに確定すると、いま確定する変更を、消してしまう。長押し自身の確定は、控えを空けてから、ここへ来る）
    if (hold.current?.cur) endHoldRef.current(false);
    // 出力済みの版は、図が変わるので、次の版にする。画面にだけ出す会場図（出力に入れない・表示しない）の置き方だけの変更では、版を進めない。
    // 販促物の控え（Version 7.1）だけの変更でも、進めない（控えは、図に出ない）
    // 位置のロック（Version 7.5）だけの変更でも、進めない（ロックは、編集のための印。図に出ない）
    const out = mode === 'project' && !onlyScreenBgChanged(base, next) && !onlyPromoChanged(base, next) && !onlyLockChanged(base, next) ? bumpIfIssued(next) : next;
    if (!keepZone) zoneKeep.current = null;
    // tag は、続けて打った文字を、「元に戻す」の 1 回にまとめる印（同じ印が続く間は、初めの 1 回だけ、履歴に積む）
    if (!(tag !== null && typing.current === tag)) history.current = [...history.current.slice(-49), base];
    typing.current = tag;
    live.current.onChange(out, withImages(out, extra));
  };
  /** いちばん新しい描画の commit（長押しの確定のように、押したあとで、時間をおいて確定するときに使う） */
  const commitRef = useRef(commit);
  commitRef.current = commit;

  // ── 長押しで、続けて変える（Version 7.1。Issue #107 の「長押しでの連続変更」） ──
  // 相手は、微調整の矢印（← ↑ ↓ →。「選択中」の欄・画面の下の帯）と、周辺環境の大きさの「−／＋」。
  // 短く押したときは、これまでどおり、1 回だけ変える（クリック）。押したままにすると、少し待ってから、続けて変える。
  // 変えている間は、仮の図（ドラッグと同じ draft）に重ね、離したときに、1 回だけ確定する
  // （1 回ごとに確定すると、1 回の長押しが、「元に戻す」の履歴と、保存〔共有データでは通信〕を、押している間ずっと積み上げる）。
  // やめる合図は、指・マウスを離した／ボタンの外へ出た／取り消された（ページのスクロールに切り替わった など）／ほかの所を押した／ほかの画面へ移った。
  // それまでに変えた分は、確定する。ほかの端末から変更が届いたときだけ、確定せずに取り消す（ドラッグと同じ。上の foreign）
  /** 長押しを終える。keep が false なら、変えた分を、確定せずに捨てる */
  const endHold = (keep = true) => {
    const h = hold.current;
    if (!h) return;
    hold.current = null;
    window.clearTimeout(h.wait);
    if (h.tick !== null) window.clearInterval(h.tick);
    if (!h.cur) return;
    // 確定は、いちばん新しい図に対して行う（「元に戻す」で戻る先は、いまの図。ドラッグを離したときと同じ）
    if (keep) commitRef.current(h.cur, undefined, live.current.layout, h.keepZone);
    setDraft(null);
  };
  const endHoldRef = useRef(endHold);
  endHoldRef.current = endHold;
  const startHold = (ev: PointerEvent, apply: (l: Layout) => Layout, keepZone: boolean) => {
    endHold();
    heldPress.current = false;
    if (!primaryButton(ev) || busy) return;
    const h: NonNullable<typeof hold.current> = { pointer: ev.pointerId, el: ev.currentTarget as Element, apply, keepZone, wait: 0, tick: null, cur: null };
    const turn = () => {
      if (hold.current !== h) return;
      // ボタンが消えた（選んでいたものが消えた など）・出力の処理が始まった: そこまでで終える
      if (!h.el.isConnected || live.current.busy) { endHoldRef.current(); return; }
      const from = h.cur ?? live.current.layout;
      const next = h.apply(from);
      if (next === from) return;                     // 図面の端に着いた など（これ以上は、変わらない）: そのまま、離すのを待つ
      h.cur = next;
      heldPress.current = true;
      setDraft(next);
    };
    h.wait = window.setTimeout(() => {
      if (hold.current !== h) return;
      // 数値を打ちかけていたら、先に確定する（続けて変える元の図は、確定のあとの図。初めの 1 回は、間隔を置いてからなので、その間に、確定後の図が届く）
      flushTyped();
      h.tick = window.setInterval(turn, HOLD_EVERY);
    }, HOLD_WAIT);
    hold.current = h;
  };
  /**
   * 指で触れる端末: 続けて変えている間は、指が少しずれても、ページ・帯を送らせない。
   * 送り始めると、ブラウザが、その押下を取り消し（pointercancel）、長押しが、離していないのに、そこで止まる。
   * 続けて変え始める前（押してから HOLD_WAIT まで）は、止めない（ボタンの上からなぞって、これまでどおり、ページ・帯を送れる）。
   * 指の動きの合図は、「止めることがある」と、先に伝えて受けないと、止められない（React の onTouchMove では、伝えられない）ので、ボタンが出たときに、じかに付ける
   * （付けたものは、ボタンと一緒に消える。同じものを、重ねて付けても、1 つのまま）
   */
  const holdTouch = useRef((ev: globalThis.TouchEvent) => {
    const h = hold.current;
    if (h && h.tick !== null && ev.cancelable) ev.preventDefault();
  }).current;
  const armHold = useRef((el: HTMLButtonElement | null) => { el?.addEventListener('touchmove', holdTouch, { passive: false }); }).current;
  /**
   * 長押しで続けて変えられるボタンに付けるもの。apply は、1 回分の変更。
   * クリック（短く押した・キーボードで押した）は、1 回だけ変える。長押しで変えた押下の、離したときのクリックは、受け流す（もう 1 回分、動かない）。
   * キーボードで押したとき（detail が 0）は、受け流さない
   */
  const holdBtn = (apply: (l: Layout) => Layout, keepZone = false) => ({
    ref: armHold,
    onPointerDown: (ev: PointerEvent) => startHold(ev, apply, keepZone),
    onPointerLeave: () => endHold(),
    onContextMenu: (ev: { preventDefault: () => void }) => ev.preventDefault(),
    onClick: (ev: { detail: number }) => {
      const held = heldPress.current;
      heldPress.current = false;
      if (held && ev.detail !== 0) return;
      commit(apply(layout), undefined, layout, keepZone);
    },
  });
  // 離した・取り消された・ほかの所を押した・ほかの画面へ移った、の合図は、ページ全体で受ける（ボタンが、押している間に消えても、終えられるように）
  useEffect(() => {
    const up = (ev: globalThis.PointerEvent) => { if (hold.current?.pointer === ev.pointerId) endHoldRef.current(); };
    const down = () => endHoldRef.current();          // 押し始めの合図は、ボタンより先に、ここに届く（前の長押しが残っていれば、終える）
    const away = () => endHoldRef.current();
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('blur', away);
    document.addEventListener('visibilitychange', away);
    return () => {
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('blur', away);
      document.removeEventListener('visibilitychange', away);
      // 画面を離れるとき: 残っている時計を止める（確定は、しない）
      const h = hold.current;
      hold.current = null;
      if (h) { window.clearTimeout(h.wait); if (h.tick !== null) window.clearInterval(h.tick); }
    };
  }, []);
  const undo = () => {
    if (busy) return;
    const prev = history.current.pop();
    if (!prev) return;
    zoneKeep.current = null;
    // 図面の内容だけを戻す。出力の記録は消さず、版番号は undoTo が決める（同じ版番号で違う図を出さないため）。
    // 販促物の控えだけを戻すとき（Version 7.1。図は、変わらない）は、版を、いまのままにする（控えを書いたあとに出力し、そのあとで戻しても、次の版に進めない）
    const now = { issued: layout.issued, version: layout.version };
    // 位置のロック（Version 7.5）だけを戻すときも、同じ（図は、変わらない）
    const same = { ...prev, ...now };
    const back = mode !== 'project' ? prev : onlyPromoChanged(same, layout) || onlyLockChanged(same, layout) ? same : undoTo(layout, prev);
    typing.current = null;
    onChange(back, withImages(back));
    // 会場図の位置合わせの途中は、戻したあとも、そのまま続けられるようにする（会場図が、図から消えたときは、下の「消えたら外す」で外れる）
    if (sel?.type !== 'bg') setSel(null);
  };

  // ── 打ちかけの数値（「選択中」の欄の、位置・大きさ）の確定（Version 6.3・Issue #107） ──
  /** 打ちかけの数値を、確定する関数（打っている欄があるときだけ。SelNum が預ける） */
  const pendingNum = useRef<(() => void) | null>(null);
  /**
   * 打ちかけの数値があれば、確定して、その欄からフォーカスを外す（欄に、確定後の値が出る。iPhone では、キーボードが閉じる）。
   * 呼ぶのは、欄の外を「押した」とき（下の、ページ全体のクリック）と、図の上で、ものを選ぶ・動かし始めるとき（startDrag・onUp）。
   * なぞっただけ（ページのスクロール・図の何もない所からの、表示の移動・2 本の指での拡大）では、呼ばない
   * （キーボードで図が隠れるので、打っている途中で、図を見るために、ページを送ることがある。そこで確定すると、「1200」の途中の「12」が、図に入ってしまう）。
   * 動かせるもの（パーツ・選んである周辺環境）の上に指を置いたときは、置いた時点で確定する（そのまま動かし始めるかもしれない。動かす元の図は、
   * 確定のあとの図でなければならない。最初に動いた時点で確定すると、動かした結果が、打った値を上書きする）。
   */
  const flushTyped = () => {
    if (!pendingNum.current) return;
    const a = document.activeElement;
    if (a instanceof HTMLElement && a.dataset.selnum) a.blur();          // 欄を離れた合図で、確定する（SelNum の onBlur）
    pendingNum.current?.();                                              // フォーカスが、もう欄に無かったとき
  };
  // ── 押した所を、指の下に保つ（Version 6.3・Issue #107） ──
  // スマホの幅では、パーツの表・注記・下の表は、「選択中」の欄より下にある。そこのボタンを押して、上の欄の高さが変わると
  // （表の「−」で、選んでいたパーツが消えて、「選択中」の欄が縮む、など）、押したボタンが、指の下から動く（続けて押すと、別の行のボタンに当たる）。
  // 押した所の位置を覚えておき（クリックのとき）、描き直しのあとで、同じ位置に戻るよう、ページを送る（押してから 1 秒まで。次に、ほかの所に触れるまで）。
  // ブラウザが、自分で合わせる欄（スクロール位置の基準＝overflow-anchor が効いている。PC の幅の Chrome など）では、何もしない（二重に送らない）
  const tapAnchor = useRef<{ el: Element; box: Element; top: number; scrollY: number; at: number } | null>(null);
  const noteTap = (t: Element | null) => {
    const box = t?.closest('.editor__side > *, .editor__envgrid') ?? null;
    const native: string | undefined = box ? getComputedStyle(box).overflowAnchor : undefined;
    tapAnchor.current = t && box && (native === undefined || native === '' || native === 'none')
      ? { el: t, box, top: t.getBoundingClientRect().top, scrollY: window.scrollY, at: performance.now() } : null;
  };
  useLayoutEffect(() => {
    const a = tapAnchor.current;
    if (!a) return;
    // 押してから 1 秒まで・その間に、ページが送られていないときだけ（あとから届いた変更・利用者のスクロールとは、取り合わない）
    if (!a.el.isConnected || performance.now() - a.at > 1000 || Math.abs(window.scrollY - a.scrollY) > 1) { tapAnchor.current = null; return; }
    const d = a.el.getBoundingClientRect().top - a.top;
    if (Math.abs(d) >= 1) { window.scrollBy(0, d); a.scrollY = window.scrollY; }
  });
  // ページのどこかを押した（クリック）: いちばん初めに受ける（押したボタンの処理は、このあとで、確定後の図に対して行われる）。
  // エディタの外（下のシートタブ・上のタブ・会場の一覧）を押したときも、同じ。flushTyped・noteTap は、ref だけを見るので、初めの描画のものを使ってよい
  useEffect(() => {
    const onClick = (ev: MouseEvent) => {
      const t = ev.target instanceof Element ? ev.target : null;
      noteTap(t);
      // 数値の欄そのもの・その見出しを押したときは、確定しない（ほかの数値の欄へ移ったときは、欄を離れた合図で確定する）
      if (!t?.closest('.numrow')) flushTyped();
    };
    // 次に、ほかの所（図・「追加」の欄・ほかの欄）に触れたら、覚えた位置は捨てる。図の上で選ぶのは、押した・離した時点で、クリックより前。
    // 表のボタンを押した直後に、図の上のパーツに触れると、「選択中」の欄が伸びた分だけ、ページを送ってしまい、図が、指の下から動く
    const onDown = (ev: globalThis.PointerEvent) => {
      const a = tapAnchor.current;
      if (a && !(ev.target instanceof Node && a.box.contains(ev.target))) tapAnchor.current = null;
    };
    document.addEventListener('click', onClick, true);
    document.addEventListener('pointerdown', onDown, true);
    return () => { document.removeEventListener('click', onClick, true); document.removeEventListener('pointerdown', onDown, true); };
  }, []);

  // ── ほかの端末（ほかの画面）の変更で、この図が入れ替わった（共有データ） ──
  // 入れ替わる前の図をもとにした操作を、やめる。確定すると、届いた変更が消えるもの:
  //   - 「元に戻す」: 履歴にあるのは、変更の前の図の全体。届く前の図に戻すと、届いた変更も戻ってしまう → 履歴を捨てる（届いた変更より前には、戻せない）
  //   - 動かしている途中の移動: 動かし始めたときの図をもとに、離したときに確定する → 取り消す（パーツは、元の位置に戻る。もう一度動かせば、届いた図に重ねて確定する）
  // 何をやめたかを、図のそばに出す（やめたものが無ければ、何も出さない）
  const [foreignNote, setForeignNote] = useState<{ history: boolean; drag: boolean } | null>(null);
  const seenForeign = useRef(foreign);
  useLayoutEffect(() => {
    if (foreign === seenForeign.current) return;
    seenForeign.current = foreign;
    const hadHistory = history.current.length > 0;
    // 長押しで、続けて変えている途中（Version 7.1）も、ドラッグと同じに、取り消す
    const holding = !!hold.current?.cur;
    const moving = !!drag.current?.moved || holding;
    history.current = [];
    typing.current = null;
    zoneKeep.current = null;
    endHoldRef.current(false);
    if (moving) { drag.current = null; setDraft(null); }
    if (hadHistory || moving) setForeignNote((n) => ({ history: hadHistory || !!n?.history, drag: moving || !!n?.drag }));
  }, [foreign]);

  /**
   * 会場図の位置を直せる状態か: 図に出ていて（画像がある・置き方がある・表示している）、置き方が、いまの画像のもの
   * （画像を置き換えたあとの、前の画像のための置き方は、合わせ直してから直す。startAdjust）
   */
  const bgAdjustable = !!(figMap && layout.bg && !layout.bg.hidden && matchBg(layout.bg, figMap) === layout.bg);
  // 選択中のものが消えたら選択を外す
  useEffect(() => {
    if (sel?.type === 'item' && !layout.items.some((i) => i.id === sel.primary)) setSel(null);
    if (sel?.type === 'env' && !layout.env.some((e) => e.id === sel.id)) setSel(null);
    // 会場図の位置合わせは、直せる状態の間だけ（画像が消えた・表示しない設定にした・ほかの端末で外された・
    // ほかの端末で、画像が置き換わった・「元に戻す」で、合わせ直す前に戻った、ときは、やめる）
    if (sel?.type === 'bg' && !bgAdjustable) setSel(null);
  }, [layout, sel, bgAdjustable]);
  // 複製したものに、選択を移す。複製がレイアウトに入ってから選ぶ（入る前に選ぶと、すぐ上の「消えたら外す」で外れてしまう）
  const wantSel = useRef<Sel>(null);
  useEffect(() => {
    const w = wantSel.current;
    if (!w) return;
    const there = w.type === 'item' ? layout.items.some((i) => i.id === w.primary)
      : w.type === 'env' ? layout.env.some((e) => e.id === w.id)
      : bgAdjustable;                                        // 置き方と、画像が、そろってから（画像の置き換えでは、どちらかが、先に届くことがある）
    if (there) { wantSel.current = null; setSel(w); }
  }, [layout, bgAdjustable]);

  // 区画を動かすときに、中のパーツ・動線も一緒に動かすか（寸法が分かって、区画の位置を直すときのため）。画面の表示だけの設定で、保存しない
  const [withContents, setWithContents] = useState(true);
  /**
   * 周辺環境を動かす。区画は、設定に応じて、中身ごと動かす（ドラッグ・矢印キー・微調整のボタンで、同じ決まり）。
   * 中身は、その区画を動かし始めたときに中にあったもの。続けて動かす間は、決め直さない（少しずつ動かしていく途中で、通り道にあるものを巻き込まない）。
   */
  const moveEnvSel = (base: Layout, id: string, dx: number, dy: number, g: number): Layout => {
    if (!withContents || base.env.find((e) => e.id === id)?.kind !== 'zone') return moveEnv(base, id, dx, dy, g);
    const k = zoneKeep.current;
    const keep = k && k.id === id ? k : { id, contents: zoneContents(base, id, partTypes) };
    zoneKeep.current = keep;
    return moveZoneWithContents(base, id, dx, dy, partTypes, g, keep.contents);
  };

  // ── ドラッグ ──
  /** 画面上の点を、いまの図の位置・縮尺で図面座標（cm）に直す */
  const toSvg = (clientX: number, clientY: number) => {
    const m = svgRef.current?.getScreenCTM();
    if (!m) return { x: 0, y: 0 };
    const p = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  };
  // 図に触れている指（ポインタ）。2 本になったら、拡大・縮小に切り替える。数えるのは 2 本まで
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ view: View | null; dist: number; mid: { x: number; y: number } } | null>(null);
  /**
   * 図の何もない所（動かせるもの以外）を押してからの、表示の移動。動かさずに離したとき（タップ）は、tap を選ぶ（null は、選択の解除）。
   * coarse は、指・ペン（残りを、ページのスクロールに回す）。scrolled は、このなぞりで、ページを送ったか。
   */
  const panRef = useRef<{ id: number; cx: number; cy: number; view: View | null; scrollY: number; moved: boolean; scrolled: boolean; coarse: boolean; tap: Sel } | null>(null);
  /** 画面上の点を、図の左上を (0, 0)・右下を (1, 1) とした割合にする */
  const fracOf = (clientX: number, clientY: number) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r || r.width <= 0 || r.height <= 0) return { x: 0.5, y: 0.5 };
    return { x: (clientX - r.left) / r.width, y: (clientY - r.top) / r.height };
  };
  const twoFingers = () => {
    const [a, b] = [...pointers.current.values()];
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: fracOf((a.x + b.x) / 2, (a.y + b.y) / 2) };
  };
  /** 動かしかけのもの（パーツの移動・表示の移動）を、確定せずにやめる */
  const endGesture = () => {
    drag.current = null;
    panRef.current = null;
    setDraft(null);
  };
  /** 図の上で押した瞬間（パーツ・周辺環境・背景の、どの処理よりも先に呼ばれる） */
  const onCanvasDown = (ev: PointerEvent) => {
    if (!(ev.target instanceof Element) || !svgRef.current?.contains(ev.target) || !primaryButton(ev)) return;
    // 1 本目の指（マウス）なら、前の操作の残りは無いはず。離した合図を取りこぼしていても、ここで仕切り直す。「これを選ぶ」の案内も、図に触れたら消す
    if (ev.isPrimary) { pointers.current.clear(); pinchRef.current = null; endGesture(); setOffer(null); }
    // 全画面編集（Version 7.5）: 図に触れたら、「＋ 追加」の欄を閉じる（新しいアイテムを打っている途中は、閉じない。打った内容を、消さないように）
    if (fs && fsSheet === 'add' && !itemForm) setFsSheet(null);
    // 3 本目からは、数えない（拡大・縮小は、初めの 2 本だけで行う。途中で指が入れ替わって、表示が飛ばないように）
    if (pointers.current.size >= 2) return;
    pointers.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    // 図の外で指を離しても、離した合図が届くようにする
    ev.target.setPointerCapture?.(ev.pointerId);
    if (pointers.current.size === 2) {
      // 2 本目の指: パーツの移動・表示の移動をやめて、拡大・縮小に切り替える（動かしかけたパーツは、元の位置に戻る）。
      // 1 本目の指がパーツに乗って、選択が変わっていたら、それも戻す（拡大のために置いた指で、選択を変えない。
      // 指で押した時点で選択が変わるのは、「パーツ配置」の備品だけ。層は、変わらない）
      if (drag.current) setSel(drag.current.prevSel);
      endGesture();
      pinchRef.current = { view: viewRef.current, ...twoFingers() };
    }
  };
  /** 始めたら true（2 本目の指・右クリックなどで、始めなかったら false） */
  const startDrag = (ev: PointerEvent, s: Sel, kind: 'move' | 'resize' = 'move', tap: { to: Sel } | null = null, still = false): boolean => {
    ev.stopPropagation();
    // 2 本目の指がパーツの上に乗っただけ（拡大・縮小の途中）・右クリックなどでは、始めない
    if (!primaryButton(ev) || pointers.current.size >= 2 || pinchRef.current) return false;
    (ev.currentTarget as Element).setPointerCapture?.(ev.pointerId);
    // 数値を打ちかけていたら、先に確定する（このあと、選択が変わる・動かし始める。打った値は、打ち始めたときに選んでいたものに入れる）
    flushTyped();
    // ここでは押した位置だけを覚える。図面上の起点と、動かす元のレイアウトは、最初に動いた時点で決める（onMove）。
    // 押した瞬間に決めてしまうと、押したことで起きる変化を取りこぼす:
    //   - 狭い画面では、パーツを選ぶと図の上の「選択中のパーツ」欄が伸びて図が下へ押され、その分だけパーツが飛ぶ
    //   - 図面サイズを打ちかけのまま図を押すと、その入力が確定する前のレイアウトを動かしてしまい、サイズの変更が消える
    drag.current = { id: ev.pointerId, cx: ev.clientX, cy: ev.clientY, origin: null, base: null, moved: false, coarse: ev.pointerType !== 'mouse', prevSel: sel, kind, ax: false, ay: false, tap, still };
    setSel(s);
    return true;
  };
  /**
   * 動かせるもの以外を押した: 動かせば、表示の移動（指では、残りをページのスクロールに回す）。動かさずに離せば、tap を選ぶ（null は、選択の解除）。
   * マウスで、拡大していないときは、動かす表示が無いので、押した時点で選ぶ・外す（これまでと同じ）。
   */
  const startPan = (ev: PointerEvent, tap: Sel) => {
    if (!primaryButton(ev) || pointers.current.size >= 2 || pinchRef.current) return;
    const coarse = ev.pointerType !== 'mouse';
    if (!coarse && !viewRef.current) { tapSelect(ev, tap); return; }
    panRef.current = { id: ev.pointerId, cx: ev.clientX, cy: ev.clientY, view: viewRef.current, scrollY: window.scrollY, moved: false, scrolled: false, coarse, tap };
  };
  /**
   * 動かさずに離した（タップ）・マウスで押した: tap を選ぶ（null は、選択を外す）。備品を選んだら、「パーツ配置」に戻す。
   * 「パーツ配置」で、何も選んでいないときに、会場区画・通路・区画の上（何もない所として扱っている）を押したら、その場では選ばずに、「これを選ぶ」を出す
   * （何かを選んでいるときの 1 回目は、選択を外すだけ。押しそこねた指・選択を外すための指で、区画が選ばれて、次のなぞりで動いてしまわないように）
   */
  const tapSelect = (at: { clientX: number; clientY: number; shiftKey?: boolean }, tap: Sel) => {
    flushTyped();
    // 縮尺合わせの間は、押した所を、点として覚える（選択は、変えない）
    if (calib) { addCalibPoint(at); return; }
    // 複数選択の間（Version 7.5。備品を選んでいて、Shift を押しながら押したときも）: 備品のほかを押しても、選択は、変えない
    // （押しそこねた指で、選んだものを、まとめて外さないように。外すのは、帯の「✕」）
    if ((multi || (at.shiftKey && sel?.type === 'item')) && layer === 'parts' && tap?.type !== 'item') return;
    setSel(tap);
    if (tap?.type === 'item') setLayer('parts');
    setOffer(!tap && !sel && layer === 'parts' ? areaAt(at) : null);
  };
  // ── 図の上のものを、層を切り替えずに、直に選ぶ（Version 6.4・Issue #107） ──
  // 重なっていない所では、どちらの層でも、触れたものを選べる。重なっている所は、いまの層のものを優先する:
  //   「パーツ配置」… 備品が優先（上に、柱・動線・設置不可が描かれていても、備品をつかめる。これまで、この層でできた備品の操作は、すべて、そのままできる）
  //   「周辺環境」  … 上に見えているものが優先。ただし、選んである周辺環境は、上に備品があっても、なぞれば動く（これまでどおり。区画を、中の備品ごと動かす）
  // 傾けてあるものは、傾けた形で見る
  const inBox = (p: { x: number; y: number }, b: { x: number; y: number; w: number; h: number; angle?: number }) => pointInBox(p, b, b.angle);
  /** 押した所にある備品（いちばん上に描かれているもの） */
  const itemAt = (ev: PointerEvent): string | null => {
    const p = toSvg(ev.clientX, ev.clientY);
    for (let i = model.items.length - 1; i >= 0; i--) if (inBox(p, model.items[i])) return model.items[i].id;
    return null;
  };
  /** 押した所の、備品のすぐ下に描かれている周辺環境（重なっているうち、いちばん上のもの）。備品より上に描くもの（柱・電源・動線・設置不可）は、数えない */
  const envBelowItems = (ev: PointerEvent): string | null => {
    const p = toSvg(ev.clientX, ev.clientY);
    // 図に描く順（LayoutSvg）: 会場のもの・区画 → 備品の下に置いたフリーパーツ → 備品。上にあるものから、見る
    const below = [...model.env.filter((e) => !isFreeKind(e.kind) && !isOverEl(e)), ...model.env.filter((e) => isFreeKind(e.kind) && !isOverEl(e))];
    for (let i = below.length - 1; i >= 0; i--) if (inBox(p, below[i])) return below[i].id;
    return null;
  };
  /** 押した所にある、会場区画・通路・区画（重なっているうち、いちばん上に描かれているもの） */
  const areaAt = (at: { clientX: number; clientY: number }): string | null => {
    const p = toSvg(at.clientX, at.clientY);
    // 備品の下に置いたフリーパーツは、会場区画・通路・区画より、上に描かれる
    const areas = [...model.env.filter((e) => !isFreeKind(e.kind) && isAreaEl(e)), ...model.env.filter((e) => isFreeKind(e.kind) && isAreaEl(e))];
    for (let i = areas.length - 1; i >= 0; i--) if (inBox(p, areas[i])) return areas[i].id;
    return null;
  };
  /**
   * 備品（パーツ）を押した。「パーツ配置」では、押した時点で選び、そのまま動かせる（これまでどおり）。
   * 「周辺環境」の層では、指・ペンは、押して離すと選ぶ（選ぶと、「パーツ配置」に戻る。会場区画・通路・区画を、また触れなくする）。
   * なぞっただけでは、動かさない（周辺環境を直している間に、ページを送るつもりで、備品の並んだ所をなぞっても、備品が動かない・層も変わらない）。
   * マウスは、押した時点で選び、そのまま動かせる（「パーツ配置」に戻る）
   */
  const onItemDown = (ev: PointerEvent, id: string) => {
    const unit = dragSet(layout, id);
    const item: Sel = { type: 'item', ids: unit, primary: id };
    if (layer === 'env') {
      // 選んである周辺環境の、すぐ上にある備品に触れた: なぞれば、これまでどおり、選んである周辺環境が動く
      // （区画を、中の備品ごと動かす。足した直後の通路を、備品の上を通って運ぶ）。動かさずに離せば（タップ）、触れた備品を選ぶ。
      // ロックしてある周辺環境（Version 7.5）は、なぞっても、動かさない
      if (sel?.type === 'env' && envBelowItems(ev) === sel.id) { startDrag(ev, sel, 'move', { to: item }, selLocked); return; }
      if (ev.pointerType !== 'mouse') { ev.stopPropagation(); startPan(ev, item); return; }
    }
    // ── 複数選択（Version 7.5。「パーツ配置」の層。モードを入れている間・Shift を押しながら） ──
    const cur = sel?.type === 'item' ? sel : null;
    const inSel = !!cur && cur.ids.includes(id);
    if (layer === 'parts' && (multi || ev.shiftKey)) {
      if (cur && inSel) {
        // 選んであるものを押した: なぞれば、選んでいる全部を動かす。動かさずに離せば（タップ）、そのまとまりを、選択から外す
        const rest = toggleSelected(layout, cur.ids, id);
        const to: Sel = rest.length > 0 ? { type: 'item', ids: rest, primary: rest.includes(cur.primary) ? cur.primary : rest[rest.length - 1] } : null;
        startDrag(ev, cur, 'move', { to }, selLocked);
        return;
      }
      // 選んでいないものを押した: 動かさずに離したとき（タップ）に、選択に足す（なぞれば、表示の移動。選択は、変えない。マウスは、押した時点で足す）
      ev.stopPropagation();
      startPan(ev, { type: 'item', ids: toggleSelected(layout, cur?.ids ?? [], id), primary: id });
      return;
    }
    // 複数を選んでいる: 選んであるものを押してなぞれば、全部を動かす。動かさずに離せば、押したものだけを選ぶ
    if (cur && inSel && selMany) { startDrag(ev, cur, 'move', { to: item }, selLocked); return; }
    // ロックしてあるもの（Version 7.5）: 動かさない。なぞれば、何もない所と同じ（表示の移動・ページのスクロール）。動かさずに離せば、選ぶ（ロックを外せるように）
    if (unit.some((x) => locked.has(x))) { ev.stopPropagation(); startPan(ev, item); return; }
    if (startDrag(ev, item) && layer !== 'parts') setLayer('parts');
  };
  const onEnvDown = (ev: PointerEvent, id: string) => {
    // 複数選択の間（Version 7.5）は、備品だけを選ぶ: 上に重なった図形・柱などの下に、備品があれば、その備品。無ければ、何もない所と同じ
    if (multi && layer === 'parts') {
      const below = itemAt(ev);
      if (below) onItemDown(ev, below);
      else { ev.stopPropagation(); startPan(ev, null); }
      return;
    }
    // ロックしてあるもの（Version 7.5）: 動かさない。なぞれば、何もない所と同じ（表示の移動・ページのスクロール）。動かさずに離せば、選ぶ
    const pinned = locked.has(id);
    if (sel?.type === 'env' && sel.id === id && pinned) { ev.stopPropagation(); startPan(ev, sel); return; }
    if (!(sel?.type === 'env' && sel.id === id)) {
      // 手前に置いたフリーパーツ（「パーツ配置」の層）: 備品と同じように、押した時点で選び、そのまま動かせる（図で、いちばん上に見えているもの）
      const el = layout.env.find((e) => e.id === id);
      if (el && isFreeKind(el.kind) && isOverEl(el) && layer === 'parts') {
        if (pinned) { ev.stopPropagation(); startPan(ev, { type: 'env', id }); } else startDrag(ev, { type: 'env', id });
        return;
      }
      // 「パーツ配置」の層では、選んでいない周辺環境の下（上に描かれる柱・動線・設置不可の下）に備品があれば、備品を優先する
      const under = layer === 'parts' ? itemAt(ev) : null;
      if (under) { onItemDown(ev, under); return; }
      if (pinned) { ev.stopPropagation(); startPan(ev, { type: 'env', id }); return; }
      // 選んでいない周辺環境は、何もない所と同じに扱い（表示の移動・ページのスクロール）、動かさずに離したときに、その要素を選ぶ。
      // 指・ペンでは、いつも（区画・通路は、広い。なぞるたびに動くと、ページを送れず、図もずれる）。
      // マウスでも、「パーツ配置」の層では、同じ（備品を置いている間に、区画を、うっかり引きずらないように）。「周辺環境」の層のマウスは、これまでどおり、押してすぐ動かせる
      if (ev.pointerType !== 'mouse' || layer !== 'env') {
        ev.stopPropagation();
        startPan(ev, { type: 'env', id });
        return;
      }
    }
    startDrag(ev, { type: 'env', id });
  };
  /**
   * 選んだ周辺環境・会場図・パーツ（1 台）の、右下のつまみを押した: 大きさを変える（離したときに、1 回で確定する。「元に戻す」も 1 回）。
   * 線・矢印のつまみは、終わりの端にあり、長さと向きを変える
   */
  const onHandleDown = (ev: PointerEvent, id: string) => {
    // ロックしてあるもの（Version 7.5）は、大きさも変えない（つまみは、出さない。念のため）
    if (id !== BG_HANDLE && selLocked) return;
    if (id === BG_HANDLE) startDrag(ev, { type: 'bg' }, 'resize');
    else if (sel?.type === 'item' && sel.primary === id) startDrag(ev, sel, 'resize');
    else startDrag(ev, { type: 'env', id }, 'resize');
  };
  /** 位置を直している会場図を押した: 動かす */
  const onBgDown = (ev: PointerEvent) => { startDrag(ev, { type: 'bg' }); };
  /** 図の、動かせるもの以外の所を押した（背景・タイトル・凡例・未確認事項など。図の中で、ほかの処理が受け取らなかったもの） */
  const onBackgroundDown = (ev: PointerEvent) => startPan(ev, null);
  const onMove = (ev: PointerEvent) => {
    const known = pointers.current.has(ev.pointerId);
    if (known) pointers.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    // 2 本の指: 拡大・縮小と、表示の移動
    const pin = pinchRef.current;
    if (pin) {
      if (known && pointers.current.size >= 2) applyView(pinch(fullRef.current, pin, twoFingers()));
      return;
    }
    // ボタンを押していないマウス（ペン）の動き: 離した合図を取りこぼしている（図の外でメニューが開いた、など）。押していないのに動かさない。
    // 見るのは、その操作を始めたポインタだけ（指で動かしている途中の、別のマウスの動きでは、やめない）
    const going = drag.current ?? panRef.current;
    if (going && going.id === ev.pointerId && ev.pointerType !== 'touch' && ev.buttons === 0) { endGesture(); return; }
    const pan = panRef.current;
    if (pan) {
      if (ev.pointerId !== pan.id) return;
      const dxPx = ev.clientX - pan.cx, dyPx = ev.clientY - pan.cy;
      if (!pan.moved && Math.hypot(dxPx, dyPx) < (pan.coarse ? TOUCH_SLOP : MOUSE_SLOP)) return;
      pan.moved = true;
      let rest = dyPx;                                  // 表示を動かしきれなかった分（画面の px）。ページのスクロールに回す
      const r = svgRef.current?.getBoundingClientRect();
      if (pan.view && r && r.width > 0) {
        const scale = fullRef.current.w / pan.view.z / r.width;          // 画面の 1px が、図面の何 cm か
        const next = panBy(fullRef.current, pan.view, -dxPx * scale, -dyPx * scale);
        applyView(next.view);
        rest = dyPx + next.moved.y / scale;
      }
      // 指でなぞったときだけ、残りをページのスクロールに回す（図の上をなぞっても、ページを送れるように）。マウスでは、ページを動かさない。
      // いちどページを送ったあとは、残りが 0 に戻ったときも、なぞり始めの位置へ戻す（送った分が残ると、図が、指からずれる）
      // 全画面編集（Version 7.5）の間は、ページを送らない（送る先が無い。図の欄は、画面に固定している）
      if (pan.coarse && !fsRef.current && (pan.scrolled || Math.abs(rest) >= 1)) {
        pan.scrolled = true;
        window.scrollTo(window.scrollX, pan.scrollY - rest);
      }
      return;
    }
    const d = drag.current;
    if (!d || !sel || ev.pointerId !== d.id) return;
    // ロックしてあるものを含む選択（Version 7.5）: 動かさない。少し動いたら、タップでは、なくなる（離しても、選択を変えない）
    if (d.still) { if (Math.hypot(ev.clientX - d.cx, ev.clientY - d.cy) >= (d.coarse ? TOUCH_SLOP : MOUSE_SLOP)) d.moved = true; return; }
    // 指では、少し動くまでは、動かさない（選ぶために触れただけで、位置がずれないように）
    if (!d.moved && d.coarse && Math.hypot(ev.clientX - d.cx, ev.clientY - d.cy) < TOUCH_SLOP) return;
    // 起点＝「押した位置」を、表示が落ち着いたいまの図の位置で図面座標に直したもの。
    // 以後は図面座標どうしの差で移動量を出すので、ドラッグ中にページをスクロールしてもパーツはカーソルに付いてくる
    d.origin ??= toSvg(d.cx, d.cy);
    const p = toSvg(ev.clientX, ev.clientY);
    const dx = p.x - d.origin.x, dy = p.y - d.origin.y;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    if (!d.moved) { d.moved = true; d.base = layout; }
    const base = d.base ?? layout;
    if (d.kind === 'resize') {
      // 幅・奥行は、それぞれ、指が、その向きに動いてから、変え始める（いちど変え始めたら、離すまで、指に付いてくる）
      const px = Math.abs(ev.clientX - d.cx), py = Math.abs(ev.clientY - d.cy), slop = d.coarse ? TOUCH_SLOP : MOUSE_SLOP;
      d.ax ||= px >= slop && px >= py * AXIS_RATIO;
      d.ay ||= py >= slop && py >= px * AXIS_RATIO;
    }
    if (sel.type === 'bg') {
      // 会場図: 吸着しない（下絵に合わせて、細かく置く）。大きさは、縦横比を保つ
      setDraft(d.kind === 'resize' ? dragSizeBg(base, dx, dy) : moveBg(base, dx, dy));
      return;
    }
    // 傾けたものの大きさは、指の動きを、その傾きに合わせて読む（幅・奥行の向きが、画面の縦横と違うので、向きごとの遊びは、使わない）
    if (sel.type === 'item') {
      if (d.kind !== 'resize') { setDraft(moveItems(base, sel.ids, dx, dy, partTypes, grid)); return; }
      const turned = drawAngle(base.items.find((i) => i.id === sel.primary)?.angle) !== 0;
      setDraft(dragSizeItem(base, sel.primary, turned || d.ax ? dx : 0, turned || d.ay ? dy : 0, partTypes, grid));
      return;
    }
    const env = base.env.find((e) => e.id === sel.id);
    if (d.kind !== 'resize') { setDraft(moveEnvSel(base, sel.id, dx, dy, grid)); return; }
    // 線・矢印: 終わりの端を、指の位置へ（長さと、向きが変わる）
    if (env && isLineKind(env.kind)) { setDraft(dragLineEnd(base, sel.id, dx, dy, grid)); return; }
    const turned = !!env && envDrawAngle(env) !== 0;
    setDraft(dragSizeEnv(base, sel.id, turned || d.ax ? dx : 0, turned || d.ay ? dy : 0, grid));
  };
  const onUp = (ev: PointerEvent) => {
    // 図に触れていない指・ボタン（拡大の帯のボタンを押した・3 本目の指 など）の合図では、何もしない（ほかの指で動かしている途中のものを、確定しない）
    if (!pointers.current.delete(ev.pointerId)) return;
    if (pinchRef.current) {
      // 拡大・縮小の途中で 1 本離した: 残った指では、何も動かさない（離すまで待つ）
      if (pointers.current.size === 0) pinchRef.current = null;
      endGesture();
      return;
    }
    const pan = panRef.current;
    if (pan) {
      panRef.current = null;
      // 動かさずに離した（タップ）: 選ぶ・選択を外す。途中で取り消された（pointercancel）ときは、何もしない
      if (!pan.moved && ev.type !== 'pointercancel') tapSelect(ev, pan.tap);
      return;
    }
    // 区画の中身の控えを残すのは、区画を動かしたときだけ（大きさを変えたら、中身が変わるので、決め直す）
    const d = drag.current;
    if (d?.moved && draft) commit(draft, undefined, layout, sel?.type === 'env' && d.kind === 'move');
    // 選んである周辺環境の上の備品を、動かさずに離した（タップ）: 触れた備品を選ぶ。途中で取り消された（pointercancel）ときは、何もしない
    // 複数選択（Version 7.5）: 選んであるものを、動かさずに離した → 選択から外す（複数選択の間）・押したものだけを選ぶ（それ以外）
    else if (d && !d.moved && d.tap && ev.type !== 'pointercancel') { setSel(d.tap.to); if (d.tap.to?.type === 'item') setLayer('parts'); }
    drag.current = null;
    setDraft(null);
  };

  // ── 拡大・縮小（ボタン・Ctrl＋ホイール） ──
  /**
   * ボタン・ホイールで、表示を変える。表示の移動（なぞっている途中）は、やめる
   * （移動の起点が、変える前の表示なので、続けると、変えた表示が、次の動きで打ち消される）。
   */
  const changeView = (v: View | null) => { panRef.current = null; applyView(v); };
  const changeViewRef = useRef(changeView); changeViewRef.current = changeView;
  const zoom = (factor: number) => changeView(zoomBy(full, viewRef.current, factor));
  // 全体表示の間に届いた、小さなホイールの動きをためる（1 回分が小さいと、全体表示に丸められて、いつまでも拡大が始まらない。
  // トラックパッドの 2 本指・細かいホイールは、1 回の量が小さい）
  const wheelZ = useRef(1);
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return undefined;
    const onWheel = (e: WheelEvent) => {
      // そのままのホイールは、ページのスクロール。Ctrl（Mac は ⌘）を押しながらのときだけ、カーソルの位置を中心に拡大・縮小する
      // （トラックパッドの 2 本指のピンチも、Ctrl＋ホイールとして届く）
      if (!(e.ctrlKey || e.metaKey) || !(e.target instanceof Element) || !svgRef.current?.contains(e.target)) return;
      e.preventDefault();
      const cur = viewRef.current;
      const b = viewBoxOf(fullRef.current, cur);
      const f = fracOf(e.clientX, e.clientY);
      let factor = Math.exp(-e.deltaY * 0.0015);
      if (!cur) { wheelZ.current = Math.max(1, wheelZ.current * factor); factor = wheelZ.current; }
      const next = zoomBy(fullRef.current, cur, factor, { x: b.x + f.x * b.w, y: b.y + f.y * b.h });
      if (next) wheelZ.current = 1;
      changeViewRef.current(next);
    };
    // iPhone の Safari: 図の上の 2 本指で、ページ全体が拡大されるのを止める（図の拡大だけにする）
    const stop = (e: Event) => { if (e.target instanceof Element && svgRef.current?.contains(e.target)) e.preventDefault(); };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', stop);
    return () => { el.removeEventListener('wheel', onWheel); el.removeEventListener('gesturestart', stop); };
  }, []);

  const onKey = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input,textarea,select')) return;
    // 長押しで、続けて変えている途中（Version 7.1）は、キーでの操作を受けない（離したときの確定が、キーで行った変更を、消してしまうため）
    if (hold.current?.cur) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
    // 全画面編集（Version 7.5）: Esc で、開いている欄を閉じる。欄が無ければ、全画面を終える
    if (e.key === 'Escape' && fs) { e.preventDefault(); if (fsSheet) closeSheet(); else leaveFs(); return; }
    if (!sel) return;
    // ロックしてあるものを含む選択（Version 7.5）は、キーでも、動かさない・消さない
    if (selLocked) return;
    const step = e.shiftKey ? 50 : Math.max(grid, 1);
    const delta: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step],
    };
    if (delta[e.key]) {
      e.preventDefault();
      const [dx, dy] = delta[e.key];
      if (sel.type === 'item') commit(moveItems(layout, sel.ids, dx, dy, partTypes, 0));
      else if (sel.type === 'bg') commit(moveBg(layout, dx, dy));
      else commit(moveEnvSel(layout, sel.id, dx, dy, 0), undefined, layout, true);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      // 会場図は、キーでは消さない（消すのは、「会場図」の欄から。この会場の、ほかのレイアウトにも関わるので）
      if (sel.type === 'bg') return;
      // 選択枠のとおりに消す（グループを選んでいれば、グループごと）
      commit(sel.type === 'item' ? removeItems(layout, sel.ids) : removeEnv(layout, sel.id));
    }
  };

  // ── 全画面編集（Version 7.5）: 切り替え ──
  /** 図に重ねて開いている欄を、閉じる（新しいアイテムの登録の欄も、閉じる） */
  const closeSheet = () => { setFsSheet(null); setItemForm(false); };
  const enterFs = () => {
    if (busy || fs) return;
    // 打ちかけの数値・図面サイズは、先に確定する（欄は、全画面の間は、出さない。iPhone では、ボタンを押しても、欄を離れた合図が来ない）
    flushTyped();
    if (document.activeElement instanceof HTMLElement && document.activeElement.closest('.editor__side')) document.activeElement.blur();
    endGesture();
    fsScroll.current = window.scrollY;
    setFsSheet(null);
    setFs(true);
  };
  const leaveFs = () => {
    flushTyped();
    endGesture();
    closeSheet();
    setFs(false);
  };
  // 選択が無くなったら、「選択中」の欄を閉じる（ほかの端末の変更で、選んでいたものが消えたときも）
  useEffect(() => { if (!sel) setFsSheet((s) => (s === 'detail' ? null : s)); }, [sel]);
  // 広い画面の、通常の表示には、複数選択の切り替えを置いていない（Shift を押しながら選ぶ）。入れたまま、広い画面に変わったら、やめる
  useEffect(() => { if (!compact && !fs) setMulti(false); }, [compact, fs]);

  // ── PDF・画像の出力 ──
  /** 直前に出力したファイル（端末の「共有」に渡すために、少しの間だけ持つ）。図に手を入れたら消す */
  const [exported, setExported] = useState<{ name: string; blob: Blob; shareable: boolean } | null>(null);
  // 指紋は、出力の記録を足しただけでは変わらない（図が同じなら同じ値）。値で比べる（作り直されるたびに消さないため）
  const fpKey = useMemo(() => JSON.stringify(fp), [fp]);
  useEffect(() => { setExported(null); }, [fpKey]);
  const exportFigure = async (kind: 'pdf' | 'png') => {
    if (!svgRef.current) return;
    setBusy(true);
    setSel(null);
    // 押した時点で図に描かれている版・内容（指紋）・日付を覚えておき、出力が終わったら、そのとおりに記録する
    const printed = { version: state.version, fp, date: stampDate };
    try {
      // 選択枠・補助グリッドは、出力の処理が取り除く（export/pdf.ts。画面の描き直しを待たない）
      const name = kind === 'pdf' ? pdfFileName(ctx, printed.version) : pngFileName(ctx, printed.version);
      const blob = kind === 'pdf' ? await downloadSvgAsPdf(svgRef.current, name, layout.paper) : await downloadSvgAsPng(svgRef.current, name);
      // 図に表示していた版を、図の内容の指紋つきで「出力済み」にする。以後、図が変われば次の版になる（PDF でも画像でも同じ）
      if (mode === 'project') {
        if (onIssue) onIssue(printed.version, printed.fp, printed.date);
        else onChange(issue(layout, printed.fp, printed.date));
      }
      setExported({ name, blob, shareable: canShareFile(blob, name) });
    } catch (err) {
      alert(err instanceof Error ? err.message : `${kind === 'pdf' ? 'PDF' : '画像'}の出力に失敗しました`);
    } finally {
      setBusy(false);
    }
  };
  const exportPdf = () => exportFigure('pdf');
  const share = async () => {
    if (!exported) return;
    try { await shareFile(exported.blob, exported.name); } catch { alert('共有を開けませんでした。ダウンロードしたファイルを使ってください。'); }
  };

  // ── 提出用の体裁（凡例・制作表記・寸法の確認状況） ──
  const finish = layout.finish;
  const setFinish = (patch: Partial<Finish>) => { if (finish) commit({ ...layout, finish: { ...finish, ...patch } }); };
  /** 体裁を有効にする。体裁なしの頃の決まり文句の注記（「縮尺なし…」）は、寸法の確認状況と重なるので外す */
  const enableFinish = () => commit({ ...layout, caption: layout.caption === DEFAULT_CAPTION ? '' : layout.caption, finish: defaultFinish() });
  /** PDF の用紙の向き（A4 縦・横。空は、図の形に合わせる）。図は変わらないので、版は進めない */
  const setPaper = (v: string) => {
    const { paper: _p, ...rest } = layout;
    commit(v === 'portrait' || v === 'landscape' ? { ...rest, paper: v as PaperDir } : rest);
  };

  // ── ファイルでの受け渡し（雛形・レイアウト） ──
  const fileRef = useRef<HTMLInputElement>(null);
  const exportFile = () => {
    const file = mode === 'template'
      ? buildTemplateFile({ name: venueName, template: layout, facts, map })
      : buildLayoutFile(venueName, layout, partTypes, map, images);
    downloadBlob(new Blob([JSON.stringify(file, null, 1)], { type: 'application/json' }), layoutFileName(file.kind, mode === 'template' ? venueName : [projectName, venueName].filter(Boolean).join('_')));
  };
  const importFile = async (ev: ChangeEvent<HTMLInputElement>) => {
    const picked = ev.target.files?.[0];
    ev.target.value = '';                                   // 同じファイルを続けて選べるようにする
    if (!picked || busy) return;
    if (picked.size > MAX_FILE_BYTES) { alert('ファイルが大きすぎます（2MB まで）。このアプリで書き出したレイアウトファイルを選んでください。'); return; }
    let text: string;
    try { text = await readTextFile(picked); } catch { alert('ファイルを読み込めませんでした。'); return; }
    const res = parseLayoutFile(text);
    if (!res.ok) { alert(res.message); return; }
    // ここから下は、ファイルを読み終えた時点の最新の内容に対して行う（読む間に届いた変更を、消さない）
    const now = live.current;
    if (now.busy) return;
    const cur = now.layout;
    const n = fileSummary(res.file);
    // ファイルの会場名が、読み込み先の会場（の名前・別名）と違うときは、先頭で知らせる（別の会場のファイルを、取り違えて読み込まないように）
    const from = `${differentVenueName(res.file.name, { name: venueName, reportNames: venueAliases })
      ? `⚠ ファイルの会場名は「${res.file.name}」で、読み込み先の会場「${venueName}」と違います。別の会場のファイルではないか、確かめてください。\n\n` : ''}${res.file.name ? `「${res.file.name}」の` : ''}`;
    // ファイルの会場図（背景の画像）: 会場マスタの行に入れる（会場の無い案件には、入れられない）。同じ画像が、もう入っていれば、置き方だけを写す
    const fileMap = mapFromFile(res.file);
    const takeMap = !!fileMap && (mode === 'template' || !!now.onSetMap);
    const newMap = takeMap && fileMap.id !== now.map?.id ? fileMap : null;
    if (newMap && now.mapFits && !now.mapFits(newMap)) { alert(`ファイルの${MAP_TOO_BIG}`); return; }
    const mapNote = !fileMap ? ''
      : !takeMap ? '\n\nファイルの会場図（背景の画像）は、取り込みません（この案件に、会場が選ばれていないため。会場図は、会場ごとに保存します）。'
      : !newMap ? ''
      : `\n\nファイルの会場図（背景の画像）を、会場「${venueName || '（名称未設定）'}」の会場図として保存します${now.map ? '（いまの会場図は、置き換わります）' : ''}。この会場の、ほかのレイアウトの背景も、この画像になります。画像は「元に戻す」では戻りません。`;
    if (mode === 'template') {
      // 会場情報は、いまの行に足す（同じ内容の行は足さない。いまの行は、消さない）
      const incoming = now.facts ? factsFromFile(res.file) : [];
      const added = now.facts ? mergeFacts(now.facts, incoming).length - now.facts.length : 0;
      // 配置（パーツ・区画・動線・図形）のあるファイル: 配置ごと、この会場の基本レイアウトとして登録する（Version 7.3。会場の一式を、ファイル 1 つで入れる）。
      // 登録済みの基本レイアウトは、置き換えない（置き換えるのは、案件の編集画面の「この配置を会場の基本レイアウトに登録」から。確かめてから置き換える）
      const arranged = n.zones + n.items;
      const plan = arranged > 0 && !now.baseNote && !now.baseHold ? planLayoutImport(res.file, now.partTypes, takeMap) : null;
      const extra = [
        arranged === 0 ? ''
          : plan ? `ファイルにある配置（区画・動線・図形 ${n.zones} 個・パーツ ${n.items} 個）は、雛形には入れず、この会場の「基本レイアウト」として登録します（この会場でレイアウトを作るときに、「基本レイアウトから作成」で使えます。「元に戻す」では戻りません。不要なら、上の「登録を解除」で消せます）。${
            plan.newParts.length > 0 ? `\nパーツマスタに無いパーツ ${plan.newParts.length} 種類（${plan.newParts.slice(0, 4).map((x) => x.name).join('、')}${plan.newParts.length > 4 ? ' ほか' : ''}）を、単価 0 円で足します。` : ''}`
            : now.baseNote ? `ファイルにある区画・動線・パーツ・案件ごとの図形（${arranged} 個）は、雛形には入れません。この会場の基本レイアウトは、登録済み（${now.baseNote}）のため、そのままにします（ファイルの配置で置き換えるときは、案件のレイアウトに読み込んでから、「この配置を会場の基本レイアウトに登録」を押してください）。`
            : `ファイルにある区画・動線・パーツ・案件ごとの図形（${arranged} 個）は、雛形には入れません。共有データの最新の内容を確認できていないため、基本レイアウトへの登録は、いまは行いません（接続を確かめてから、もう一度このファイルを読み込むと、登録できます）。`,
        added > 0 ? `ファイルの会場情報 ${added} 件を、いまの会場情報に足します（いまの行は消しません）。足した会場情報は「元に戻す」では戻りません。不要なら、下の「会場情報」の表で消してください。` : '',
      ].filter(Boolean).join('\n');
      if (!window.confirm(`${from}ファイルを、会場「${venueName || '（名称未設定）'}」の雛形として読み込みます。\nいまの雛形（周辺環境・図面サイズ・未確認事項・寸法の確認状況）は、ファイルの内容に置き換わります。会場名・会場費・別名は変わりません。${extra ? `\n\n${extra}` : ''}${mapNote}\n\nよろしいですか？（雛形は「元に戻す」で戻せます）`)) return;
      // 雛形と会場情報（と、会場図の画像）を、1 回の更新で入れる
      const more: LayoutChangeExtra = {
        ...(added > 0 ? { addFacts: incoming } : {}), ...(newMap ? { map: newMap } : {}),
        ...(plan ? { base: { base: baseFromPlan(plan), newParts: plan.newParts } } : {}),
      };
      commit(templateFromFile(res.file, cur, takeMap), Object.keys(more).length > 0 ? more : undefined, cur);
      setSel(null);
      return;
    }
    if (res.file.kind === 'venue-template') {
      // 会場の雛形のファイルを、案件に読み込む:「会場雛形を読み込み直す」と同じ扱いにする
      // （会場のものだけを置き換える。パーツ・区画・動線・未確認事項は残す。レイアウトとして読み込むと、パーツがすべて消えてしまう）
      const tpl = templateFromFile(res.file, emptyLayout(), takeMap);
      if (!window.confirm(`${from}会場の雛形のファイルを、この案件に読み込みます。\n周辺環境のうち会場のもの（いま ${venueEnv(cur.env).length} 個）・図面サイズ・寸法の確認状況が、ファイルの内容（周辺環境 ${n.venueEnv} 個）に置き換わります。\nパーツ（${cur.items.length} 個）と、この案件の区画・動線・図形（${cur.env.filter((e) => isEventEl(e)).length} 個）は、そのまま残ります。未確認事項は、ファイルにあって、この案件に無い行だけを足します。${mapNote}\n\nよろしいですか？（「元に戻す」で戻せます）`)) return;
      if (newMap) now.onSetMap?.(newMap);
      commit(applyTemplate(cur, tpl), undefined, cur);
      setSel(null);
      return;
    }
    const plan = planLayoutImport(res.file, now.partTypes, takeMap);
    const parts = plan.newParts.length > 0
      ? `\n\nパーツマスタに無いパーツ ${plan.newParts.length} 種類（${plan.newParts.slice(0, 4).map((x) => x.name).join('、')}${plan.newParts.length > 4 ? ' ほか' : ''}）を、単価 0 円で足します（名称は、表示名と寸法から付けます。パーツマスタで直せます）。`
      : '';
    // 販促物の控え（Version 7.1）は、パーツに持ち、レイアウトのファイルには入らない。パーツが入れ替わると、控えも消えるので、先に知らせる（「元に戻す」で、配置と一緒に戻る）
    const promos = cur.items.filter((i) => promoOf(i)).length;
    const promoNote = promos > 0
      ? `\n\nいまのパーツに控えた販促物（${promos} 件。プレビュー画像を含む）は、パーツと一緒に消えます（レイアウトのファイルには、販促物の控えは入りません）。`
      : '';
    if (!window.confirm(`${from}ファイルを、この案件のレイアウトとして読み込みます。\nいまの配置（周辺環境 ${cur.env.length} 個・パーツ ${cur.items.length} 個）は、ファイルの内容（周辺環境 ${n.venueEnv + n.zones} 個・パーツ ${n.items} 個）に置き換わります。\n図面サイズ・タイトル下の注記・未確認事項・提出用の体裁（寸法の確認状況を含む）も、ファイルの内容になります。${parts}${promoNote}${mapNote}\n\nよろしいですか？（配置は「元に戻す」で戻せます。足したパーツは、パーツマスタに残ります）`)) return;
    if (newMap) now.onSetMap?.(newMap);
    if (plan.newParts.length > 0) now.onAddPartTypes?.(plan.newParts);
    // ファイルの画像（フリーパーツ）は、図と同じ 1 回の更新で、案件に入る（commit が、図で使っている画像を、控えから案件へ入れる）
    for (const [id, im] of Object.entries(plan.images ?? {})) imgCache.current[id] = im;
    commit(applyLayoutImport(cur, plan), undefined, cur);
    setSel(null);
  };

  // ── 会場図（背景の画像）の取り込み・置き方（Version 6.5） ──
  const mapFileRef = useRef<HTMLInputElement>(null);
  const venueLabel = `会場「${venueName || '（名称未設定）'}」`;
  /**
   * 会場図の画像を、会場マスタの行に入れる・消す（null）。置き方（next）と、同じ 1 回の操作で入れる。
   * 雛形の編集では、雛形と画像が同じ行にあるので、1 回の更新にまとめる（別々に更新すると、「この端末だけのデータ」では、後の更新が、前の更新を消す）
   */
  const putMap = (m: VenueMap | null, next: Layout, base: Layout) => {
    const now = live.current;
    if (now.busy) return;
    if (mode === 'template') {
      if (next === base) now.onChange(base, { map: m });
      else commit(next, { map: m }, base);
      return;
    }
    now.onSetMap?.(m);
    commit(next, undefined, base);
  };
  const pickMap = () => { if (!busy && !importing) mapFileRef.current?.click(); };
  /**
   * 狭い画面で、会場図の位置合わせを始めるときに、図を、画面に出す（図が、半分も見えていないときだけ。図の上端を、固定の見出しの下に合わせる）。
   * 「会場図」の欄は、図の下にある。そこから始めると、敷いた会場図も、位置合わせの案内も、画面の外で、何が起きたかが分からない。
   * 図のそばの「追加」の欄から始めたときは、図が見えているので、送らない（押した所が、指の下から動かないように）
   */
  const toFigure = () => {
    const el = canvasRef.current, svg = svgRef.current;
    if (!compact || !el || !svg) return;
    const r = svg.getBoundingClientRect(), top = stickyBottom();
    const seen = Math.min(r.bottom, window.innerHeight) - Math.max(r.top, top);
    if (r.height > 0 && seen >= r.height / 2) return;
    tapAnchor.current = null;                                // 押した所を指の下に保つ処理（noteTap）とは、取り合わない
    window.scrollTo(window.scrollX, Math.max(0, el.getBoundingClientRect().top + window.scrollY - stickyBottom() - FIG_TOP_GAP));
  };
  /** 写真・画像を選んだ: 保存できる大きさの画像にして、会場図として取り込む。図面の中に、いっぱいに置き、位置を直せる状態にする */
  const importMap = async (ev: ChangeEvent<HTMLInputElement>) => {
    const picked = ev.target.files?.[0];
    ev.target.value = '';                                   // 同じファイルを続けて選べるようにする
    if (!picked || busy || importing) return;
    setImporting(true);
    let m: VenueMap;
    try { m = await fileToMap(picked); } catch (err) { alert(err instanceof Error ? err.message : '画像を取り込めませんでした。'); return; } finally { setImporting(false); }
    // ここから下は、画像を読み終えた時点の最新の内容に対して行う（読む間に届いた変更を、消さない）
    const now = live.current;
    if (now.busy || !(mode === 'template' || now.onSetMap)) return;
    if (now.mapFits && !now.mapFits(m)) { alert(MAP_TOO_BIG); return; }
    const cur = now.layout;
    if (now.map && now.map.id !== m.id
      && !window.confirm(`${venueLabel}の会場図を、選んだ画像に置き換えます。\nこの会場の、ほかのレイアウトの背景も、この画像になります（位置・大きさは、それぞれのレイアウトで、合わせ直してください）。置き換えた画像は「元に戻す」では戻りません。\n\nよろしいですか？`)) return;
    // 画像を読む間に、図の上で始めた操作（なぞっている途中のもの）は、やめる（離したときに、読む前の内容で確定して、いま敷く会場図を、消さないように）
    endGesture();
    wantSel.current = { type: 'bg' };
    setSel(null);
    setMapOpen(true);
    putMap(m, { ...cur, bg: fitBg(cur, m, cur.bg) }, cur);
    toFigure();
  };
  /** 会場にある会場図を、この図に敷く（図面の中に、いっぱいに置く） */
  const placeMap = () => {
    if (!map || busy) return;
    wantSel.current = { type: 'bg' };
    commit({ ...layout, bg: fitBg(layout, map, layout.bg) });
    toFigure();
  };
  /** 会場図を、会場から消す（この図の置き方も、外す） */
  const removeMap = () => {
    if (!map || busy) return;
    if (!window.confirm(`${venueLabel}の会場図（画像）を削除します。\nこの会場の、ほかのレイアウトの背景からも、消えます。削除した画像は「元に戻す」では戻りません。\n\nよろしいですか？`)) return;
    const cur = live.current.layout;
    const { bg: _bg, ...rest } = cur;
    setSel(null);
    putMap(null, cur.bg ? rest : cur, cur);
  };
  const bg = layout.bg;
  /**
   * いまの画像のものに直した置き方。画像を置き換えたあとの、同じ会場の、ほかのレイアウトでは、保存してある置き方が、前の画像のもののまま
   * （枠の縦横比・縮尺を合わせた印）。図には、直した形で出る（domain/layout.ts の matchBg）。この図の置き方を変えるときは、先に、その形に直してから変える
   */
  const bgFit = bg && map ? matchBg(bg, map) : bg;
  /** 保存してある置き方が、前の画像のもののままか（合わせ直すように、案内する） */
  const mapStale = !!bg && bgFit !== bg;
  const fitted = (l: Layout): Layout => (l.bg && bgFit && l.bg === bg && bgFit !== bg ? { ...l, bg: bgFit } : l);
  const setBg = (patch: Partial<LayoutBg>) => commit(updateBg(fitted(layout), patch));
  /** 会場図の位置を直す（図に出ていなければ、先に、出す） */
  const startAdjust = () => {
    if (!map || !bg || busy) return;
    setMapOpen(true);
    toFigure();
    // 置き方が、前の画像のもののままのとき（画像を置き換えたあとの、ほかのレイアウト）は、いまの画像のものに直してから、位置を合わせる
    if (bg.hidden || bgFit !== bg) { wantSel.current = { type: 'bg' }; commit(updateBg(fitted(layout), { hidden: false })); return; }
    setSel({ type: 'bg' });
  };
  /** この図の置き方を、会場の雛形にも保存できるか（案件。図面サイズが、雛形と同じ・置き方が、雛形のものと違う） */
  const sameSizeAsTemplate = !!venueTemplate && venueTemplate.width === layout.width && venueTemplate.height === layout.height;
  const canSaveBg = mode === 'project' && !!onSaveBgToTemplate && !!map && !!bg && sameSizeAsTemplate && !sameBg(bg, venueTemplate?.bg);
  /** 位置合わせを終える（固定する）。案件では、置き方が、会場の雛形のものと違えば、雛形にも保存するかを聞く（次にこの会場で作る図に、同じ置き方で敷けるように） */
  const lockBg = () => {
    setSel(null);
    if (canSaveBg && bg && window.confirm(`会場図を固定しました。\n\nこの置き方（位置・大きさ・濃さ）を、${venueLabel}の雛形にも保存しますか？\n「OK」: 次にこの会場で作る図にも、同じ置き方で敷かれます。\n「キャンセル」: この図だけに使います（あとで、「会場図」の欄から保存できます）。`)) onSaveBgToTemplate?.(bg);
  };
  /** 会場図の位置・幅・傾きを、数値で決める（確定は、いちばん新しい図に対して行う。typePos と同じ） */
  const typeBg = (key: 'x' | 'y' | 'w' | 'angle', v: string) => {
    const n = typedNum(v);
    const cur = live.current.layout;
    if (n === null || !cur.bg) return;
    const next = key === 'x' ? moveBg(cur, n - cur.bg.x, 0)
      : key === 'y' ? moveBg(cur, 0, n - cur.bg.y)
      : key === 'w' ? (n > 0 ? scaleBg(cur, n / cur.bg.w, 'corner') : cur)
      : updateBg(cur, { angle: normAngle(n, 360) });
    commit(next, undefined, cur);
  };
  // ── 縮尺合わせ: 図の上で、実際の長さが分かる 2 点を指して、その長さを入れる ──
  const addCalibPoint = (at: { clientX: number; clientY: number }) => {
    const p = toSvg(at.clientX, at.clientY);
    if (!calib || calib.length !== 1) { setCalib([p]); return; }
    const pts = [calib[0], p];
    setCalib(pts);
    // 2 点目の印を描いてから、長さを聞く
    window.setTimeout(() => askCalibLength(pts), 80);
  };
  const askCalibLength = (pts: { x: number; y: number }[]) => {
    const again = (message: string) => { alert(message); setCalib([]); };
    const shown = Math.round(Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
    const v = window.prompt(`指した 2 点の間の、実際の長さを、cm で入力してください（例: 5m なら 500）。\nいまの図では、${shown}cm です。`);
    if (v === null) { setCalib([]); return; }             // 取りやめ: もう一度、指せる
    const real = Number(v.normalize('NFKC').replace(/[,\s]/g, '').replace(/cm$/i, ''));
    if (!Number.isFinite(real) || real <= 0) { again('長さを、数字で入力してください（cm）。もう一度、2 点を指してください。'); return; }
    const cur = live.current.layout;
    const next = map ? calibrateBg(cur, pts[0], pts[1], real, map.id) : cur;
    if (next === cur) { again('縮尺を合わせられませんでした（2 点が近すぎるか、会場図が、極端な大きさになります）。離れた 2 点を指して、もう一度お試しください。'); return; }
    commit(next, undefined, cur);
    setCalib(null);
  };

  /** 版の状態の説明（ツールバー） */
  const versionNote = (): string => {
    if (state.status === 'issued') return `（出力済み・編集すると V${nextVersion(layout)} になります）`;
    if (state.status === 'draft') return '（未出力）';
    const s = state.since!;
    return s.changed
      ? `（未出力：V${s.version} の出力後に「${s.changed.map((x) => SECTION_LABEL[x]).join('」「')}」が変わりました）`
      : `（未出力：V${s.version} は以前の版のアプリで出力したため、次は V${state.version} として出力します）`;
  };

  /** 図面サイズの確定（最小 100cm）。空欄は取り消し扱い。値が変わらなければ何もしない（履歴や版を無駄に進めない） */
  const setSize = (key: 'width' | 'height', v: string) => {
    if (v.trim() === '') return;
    const n = Math.max(100, n0(v));
    if (Number.isFinite(n) && n !== layout[key]) commit({ ...layout, [key]: n });
  };

  const selItem = sel?.type === 'item' ? layout.items.find((i) => i.id === sel.primary) : undefined;
  const selGroup = selItem?.groupId ? layout.groups.find((g) => g.id === selItem.groupId) : undefined;
  const partWarn = (id: string) => warnings.find((w) => w.target === `part:${id}`)?.message;
  const layoutWarnings = warnings.filter((w) => /^(part|item|layout):/.test(w.target));

  // ── 選択中のもの（パーツ・周辺環境）への操作: 微調整・回転・複製・大きさ（スマホで、数値を打たずに済むように） ──
  const selEnv = sel?.type === 'env' ? layout.env.find((e) => e.id === sel.id) : undefined;
  /** 周辺環境の呼び名（種別と、表示名） */
  const envName = (e: EnvElement) => `${KIND_LABEL[e.kind]}${e.label ? `「${e.label.replace(/\n/g, ' ')}」` : ''}`;
  /** 「これを選ぶ」の案内を出す相手（「パーツ配置」で、何も選んでいない間だけ。消えた要素・区画などでなくなった要素には、出さない） */
  const offerEnv = offer && !sel && layer === 'parts' ? layout.env.find((e) => e.id === offer && isAreaEl(e)) : undefined;
  /** 「これを選ぶ」: 「周辺環境（雛形）」に切り替えて、選ぶ（そのまま、動かす・● で大きさを変える・帯で複製や削除ができる） */
  const takeOffer = () => {
    if (!offerEnv || busy) return;
    setLayer('env');
    setSel({ type: 'env', id: offerEnv.id });
  };
  /** 1 回で動かす量（cm）＝吸着の設定。吸着なしのときは 1cm */
  const step = Math.max(grid, 1);
  /** 選んでいるものを、(dx, dy) の向きに、1 回分 動かした図（選んでいなければ、そのまま） */
  const nudged = (l: Layout, dx: number, dy: number): Layout => (
    !sel || selLocked ? l
      : sel.type === 'item' ? moveItems(l, sel.ids, dx * step, dy * step, partTypes, 0)
      : sel.type === 'bg' ? moveBg(l, dx * step, dy * step)
      : moveEnvSel(l, sel.id, dx * step, dy * step, 0)
  );
  /** 微調整の矢印に付けるもの（押すと 1 回分。押したままで、続けて動く。区画は、中身の控えを残す） */
  const nudgeBtn = (dx: number, dy: number) => holdBtn((l) => nudged(l, dx, dy), sel?.type === 'env');
  // ── 位置・大きさを、数値で決める（Version 6.3・Issue #107。「＋」を連打せずに済むように） ──
  /** 打った文字を、数にする。空欄・数として読めないものは、null（何もしない） */
  const typedNum = (v: string): number | null => {
    if (v.trim() === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  /**
   * 位置（左上。cm）を、数値で決める。相手は、打ち始めたときに選んでいたもの。確定は、いちばん新しい図（live）に対して行う
   * （打っている間に、ほかの端末から届いた変更を、古い図で上書きしない。相手が消えていれば、何もしない）。
   * パーツは、一緒に動くもの（グループ）ごと動かす。区画は、設定に応じて、中身ごと動かす（微調整のボタンと同じ決まり）。図面の外には出さない。
   */
  const typePos = (target: { type: 'item' | 'env'; id: string }, axis: 'x' | 'y', v: string) => {
    const n = typedNum(v);
    if (n === null) return;
    const cur = live.current.layout;
    if (target.type === 'item') {
      const it = cur.items.find((i) => i.id === target.id);
      if (!it) return;
      const d = n - it[axis];
      commit(moveItems(cur, dragSet(cur, it.id), axis === 'x' ? d : 0, axis === 'y' ? d : 0, live.current.partTypes, 0), undefined, cur);
    } else {
      const e = cur.env.find((x) => x.id === target.id);
      if (!e) return;
      const d = n - e[axis];
      commit(moveEnvSel(cur, e.id, axis === 'x' ? d : 0, axis === 'y' ? d : 0, 0), undefined, cur, true);
    }
  };
  /** 周辺環境の大きさ（幅・奥行。cm）を、数値で決める。左上は、動かさない。図面の端までに収める（domain/layout.ts の sizeEnv） */
  const typeSize = (id: string, side: 'w' | 'h', v: string) => {
    const n = typedNum(v);
    if (n === null) return;
    const cur = live.current.layout;
    commit(sizeEnv(cur, id, side === 'w' ? { w: n } : { h: n }), undefined, cur);
  };
  // ── 傾き（Version 6.5）: 45° ずつ・数値で。枠の中心が軸。パーツは、選択枠のとおり（グループを選んでいれば、並びを保って、まとめて回す） ──
  const turn45 = () => {
    if (!sel || sel.type === 'bg' || selLocked) return;
    commit(sel.type === 'item' ? turnItems(layout, sel.ids, 45, partTypes) : turnEnv(layout, sel.id, 45));
  };
  /** 傾きを、数値で決める（度。0 以上 180 未満にそろえる）。相手・確定の決まりは、typePos と同じ */
  const typeAngle = (target: { type: 'item' | 'env'; id: string }, v: string) => {
    const n = typedNum(v);
    if (n === null) return;
    const cur = live.current.layout;
    if (target.type === 'item') commit(setItemsAngle(cur, dragSet(cur, target.id), target.id, n, live.current.partTypes), undefined, cur);
    else commit(setEnvAngle(cur, target.id, n), undefined, cur);
  };
  // ── Version 6.6: 1 台ごとの大きさ・反転・文字の向きと大きさ ──
  /** パーツ 1 台の大きさ（幅・奥行。cm）を、数値で決める。その 1 台だけの寸法になる（パーツマスタ・ほかの案件は、変わらない） */
  const typeItemSize = (id: string, side: 'w' | 'h', v: string) => {
    const n = typedNum(v);
    if (n === null) return;
    const cur = live.current.layout;
    commit(sizeItem(cur, id, side === 'w' ? { w: n } : { h: n }, live.current.partTypes), undefined, cur);
  };
  /** 文字の向き（度）・大きさを、数値で決める。パーツは、選択枠のとおり（グループなら、その全部）。相手・確定の決まりは、typePos と同じ */
  const typeText = (target: { type: 'item' | 'env'; id: string }, key: 'angle' | 'size', v: string) => {
    const n = typedNum(v);
    if (n === null) return;
    const cur = live.current.layout;
    const patch: TextPatch = key === 'angle' ? { angle: n } : { size: n };
    commit(target.type === 'item' ? setItemsText(cur, dragSet(cur, target.id), patch) : setEnvText(cur, target.id, patch), undefined, cur);
  };
  /** 選んでいるものの、文字の向き・大きさを決める（ボタン） */
  const setText = (patch: TextPatch) => {
    if (!sel || sel.type === 'bg') return;
    commit(sel.type === 'item' ? setItemsText(layout, sel.ids, patch) : setEnvText(layout, sel.id, patch));
  };
  /** 選んでいるもの（パーツ・グループ・フリーパーツ）を、左右・上下に反転する */
  const flip = (axis: 'x' | 'y') => {
    if (!sel || sel.type === 'bg' || selLocked) return;
    commit(sel.type === 'item' ? flipItems(layout, sel.ids, axis, partTypes) : flipEnv(layout, sel.id, axis));
  };
  /** パーツの向き（幅の辺の向き。90° の回転・傾きを合わせたもの）にそろえた、文字の向き（逆さまにならない向き） */
  const alongItem = (it: PlacedItem) => (drawAngle((it.angle ?? 0) + (it.rot === 90 ? 90 : 0)) + 360) % 360;
  // ── レイアウトに置く画像（フリーパーツ。案件に持つ） ──
  const imgFileRef = useRef<HTMLInputElement>(null);
  const addImage = async (ev: ChangeEvent<HTMLInputElement>) => {
    const picked = ev.target.files?.[0];
    ev.target.value = '';                                   // 同じファイルを続けて選べるようにする
    if (!picked || busy || importing || mode !== 'project') return;
    setImporting(true);
    let got: Awaited<ReturnType<typeof fileToImage>>;
    try { got = await fileToImage(picked); } catch (err) { alert(err instanceof Error ? err.message : '画像を取り込めませんでした。'); return; } finally { setImporting(false); }
    // ここから下は、画像を読み終えた時点の最新の内容に対して行う（読む間に届いた変更を、消さない）
    const now = live.current;
    if (now.busy) return;
    const cur = now.layout, have = now.images ?? {};
    // 合計は、販促物のプレビュー画像（Version 7.1）と合わせて数える（案件 1 件の大きさの上限を、これまでと同じに保つ）
    if (!(got.id in have) && imagesSize(have) + imagesSize(now.promoImages) + got.image.src.length > IMG_TOTAL_MAX) {
      alert('この案件に置ける画像の、合計の大きさを超えます。使っていない画像を削除してから、もう一度お試しください。');
      return;
    }
    imgCache.current[got.id] = got.image;
    endGesture();
    // 図面の幅の 1/4 ほどで置く（縦横比は、画像のまま。置いたあとで、● で大きさを変えられる）。縦に長い画像は、図面の奥行の半分までに収める
    const ratio = got.image.h / got.image.w;
    let w = Math.max(20, Math.round(Math.min(cur.width * 0.25, 320)));
    let h = Math.max(5, Math.round(w * ratio));
    const maxH = Math.max(20, Math.round(cur.height * 0.5));
    if (h > maxH) { h = maxH; w = Math.max(5, Math.round(h / ratio)); }
    const next = addEnv(cur, 'image', spawnAt, { img: got.id, w, h });
    const a = addedIn(cur, next);
    if (a.envId) wantSel.current = { type: 'env', id: a.envId };
    setSel(null);
    commit(next, undefined, cur);
    setFsSheet(null);                                       // 全画面編集（Version 7.5）: 置いたら、「＋ 追加」の欄を閉じる
  };

  // ── 販促物の控え（Version 7.1。パーツに、掲げる販促物を控える。domain/promo.ts） ──
  /** 「販促物」の欄を、開いているか（パーツごとに、開け閉めを覚える。覚えていないパーツは、控えがある・バナーや POP なら、開く） */
  const [promoOpen, setPromoOpen] = useState<{ id: string; open: boolean } | null>(null);
  /** 「販促物の一覧」を開いているか（開いている間は、図の上に、番号を出す） */
  const [promoListOpen, setPromoListOpen] = useState(false);
  /** 「過去の販促物から選ぶ」の欄を、開いているか（選ぶパーツを変えたら、閉じる） */
  const [bookOpen, setBookOpen] = useState(false);
  const selItemId = sel?.type === 'item' ? sel.primary : null;
  useEffect(() => { setBookOpen(false); typing.current = null; }, [selItemId]);
  const [thumbBusy, setThumbBusy] = useState(false);
  const promoFileRef = useRef<HTMLInputElement>(null);
  /** プレビュー画像を選んでいる相手（パーツ）。ファイルを選ぶ画面を開いている間・画像を読んでいる間に、選択が変わっても、押したときのパーツに入れる */
  const promoTarget = useRef<string | null>(null);
  /**
   * その図にしたときに、案件に持つ画像が、上限を超えるか。プレビュー画像の合計と、図に置く画像（フリーパーツ）と合わせた合計の、両方で見る
   * （案件 1 件の大きさの上限を、これまでと同じに保つ）
   */
  const thumbsOver = (next: Layout): boolean => {
    const thumbs = usedPromoImages(next).reduce((n, id) => n + (promoCache.current[id]?.src.length ?? 0), 0);
    return thumbs > PROMO_IMG_TOTAL_MAX || thumbs + imagesSize(live.current.images) > IMG_TOTAL_MAX;
  };
  const THUMB_FULL = 'この案件に持てる画像の、合計の大きさを超えます。使っていない画像（図に置いた画像・ほかのパーツのプレビュー画像）を外してから、もう一度お試しください。';
  const pickPromoImage = (itemId: string) => {
    if (busy || thumbBusy || mode !== 'project') return;
    promoTarget.current = itemId;
    promoFileRef.current?.click();
  };
  const addPromoImage = async (ev: ChangeEvent<HTMLInputElement>) => {
    const picked = ev.target.files?.[0];
    ev.target.value = '';                                   // 同じファイルを続けて選べるようにする
    const itemId = promoTarget.current;
    promoTarget.current = null;
    if (!picked || !itemId || busy || thumbBusy || mode !== 'project') return;
    setThumbBusy(true);
    let got: Awaited<ReturnType<typeof fileToThumb>>;
    try { got = await fileToThumb(picked); } catch (err) { alert(err instanceof Error ? err.message : '画像を取り込めませんでした。'); return; } finally { setThumbBusy(false); }
    // ここから下は、画像を読み終えた時点の最新の内容に対して行う（読む間に届いた変更を、消さない。相手のパーツが消えていれば、何もしない）
    const now = live.current;
    if (now.busy) return;
    const cur = now.layout;
    if (!cur.items.some((i) => i.id === itemId)) return;
    promoCache.current[got.id] = got.image;
    const next = setPromo(cur, itemId, { img: got.id });
    if (thumbsOver(next)) { alert(THUMB_FULL); return; }
    // 画像を読む間に、図の上で始めた操作（なぞっている途中のもの）は、やめる（離したときに、読む前の内容で確定して、いま入れる画像を、消さないように）
    endGesture();
    commit(next, undefined, cur);
  };
  /** これまでに使った販促物を、このパーツの控えに写す（名称・版・印刷サイズ・原本の場所・画像。設置メモは、その場所のものなので、いまのものを残す） */
  const applyBook = (itemId: string, e: PromoBookEntry) => {
    if (busy) return;
    const { name, ver, size, url, img } = e.promo;
    const text = { name: name ?? null, ver: ver ?? null, size: size ?? null, url: url ?? null };
    const withImg = img && e.image ? img : null;
    if (withImg && e.image) promoCache.current[withImg] = e.image;
    let next = setPromo(layout, itemId, { ...text, img: withImg });
    if (withImg && thumbsOver(next)) {
      alert(`${THUMB_FULL}\n\n画像を除いた内容（名称など）だけを、写しました。`);
      next = setPromo(layout, itemId, { ...text, img: null });
    }
    commit(next);
    setBookOpen(false);
  };
  /** 販促物の一覧（控えのあるパーツと、控えの無いバナー・POP）。確定している図から作る（動かしている途中の、仮の位置は、関係しない） */
  const promoList = useMemo(() => (mode === 'project' ? promoRows(layout, partTypes) : []), [mode, layout, partTypes]);
  const promoCount = promoList.filter((r) => r.promo).length;
  /** 図の上に出す番号（一覧を開いている間だけ。編集用の表示。出力には入らない） */
  const promoBadges = useMemo(
    () => (promoListOpen ? promoList.filter((r) => r.no > 0).map((r) => ({ id: r.itemId, text: String(r.no) })) : undefined), [promoListOpen, promoList],
  );
  /** 一覧の行を押した: 図の上で、そのパーツを選ぶ（狭い画面では、図の見える所まで、ページを戻す）。「販促物」の欄は、開く */
  const pickPromoRow = (itemId: string) => {
    if (busy) return;
    flushTyped();
    setLayer('parts');
    // 図の上で押したときと、同じ選び方（グループのパーツは、グループごと。選んだ 1 台は、そのパーツ）
    setSel({ type: 'item', ids: dragSet(layout, itemId), primary: itemId });
    setPromoOpen({ id: itemId, open: true });
    const el = canvasRef.current;
    if (compact && el) window.scrollTo(window.scrollX, Math.max(0, el.getBoundingClientRect().top + window.scrollY - stickyBottom() - FIG_TOP_GAP));
  };

  // ── 図のそばの「追加」の欄（Version 6.3・Issue #107） ──
  /**
   * 足して、足したものを選ぶ。層は、足したものに合わせて切り替える（備品を足せば「パーツ配置」、会場のもの・区画・動線を足せば「周辺環境」）。
   * 足した直後に、位置・大きさを決められるように（層を切り替える・図の上で選び直す、の手間を無くす）。
   */
  const addAndSelect = (next: Layout) => {
    if (busy || next === layout) return;
    const a = addedIn(layout, next);
    if (a.itemIds.length > 0) { wantSel.current = { type: 'item', ids: a.itemIds, primary: a.itemIds[0] }; setLayer('parts'); }
    else if (a.envId) {
      wantSel.current = { type: 'env', id: a.envId };
      // フリーパーツは、層を切り替えない（備品と同じように、そのまま置いて、動かせる）
      if (!isFreeKind(next.env.find((e) => e.id === a.envId)?.kind ?? 'text')) setLayer('env');
    }
    setSel(null);
    commit(next);
    // 全画面編集（Version 7.5）: 置いたら、「＋ 追加」の欄を閉じる（置いたものを、すぐ動かせるように）。複数選択も、やめる（選ぶのは、いま置いたものだけ）
    setFsSheet(null);
    setMulti(false);
  };
  /** 拡大の説明（PC では、拡大縮小の欄の中。スマホの幅では、図の下） */
  const zoomHint = view ? '何もない所をなぞると、表示が動きます（2 本の指でも動かせます）' : '2 本の指でも拡大できます';
  const quickKinds = mode === 'project' ? [...QUICK_EVENT, ...QUICK_VENUE] : QUICK_VENUE;
  /** 「会場図」の欄へ送る（開いて、画面の上に合わせる） */
  const toMapPanel = () => {
    setMapOpen(true);
    const el = canvasRef.current?.parentElement?.querySelector('.panel--map');
    if (el) window.scrollTo(window.scrollX, el.getBoundingClientRect().top + window.scrollY - stickyBottom() - 6);
  };
  const quickMapLabel = importing ? '取り込み中…' : !canMap || !map ? '会場図を取り込む' : !bg ? '会場図を敷く' : adjusting ? '会場図を固定' : '会場図を直す';
  const quickMap = () => {
    // 全画面編集（Version 7.5）の間に、会場の無い案件で押した: 通常の画面に戻ってから、「会場図」の欄へ送る（わけは、その欄で伝える）
    if (!canMap) { if (fs) { leaveFs(); requestAnimationFrame(toMapPanel); } else toMapPanel(); }
    else if (!map) pickMap();
    else if (!bg) placeMap();
    else if (adjusting) lockBg();
    else startAdjust();
    setFsSheet(null);
  };
  /** 新しいアイテムを、パーツに登録して、図に 1 個置く（Version 7.4）。置いたものは、選んだ状態にする（すぐ、位置・大きさを決められる） */
  const registerItem = (pt: PartType) => {
    if (busy || !onAddPartTypes) return;
    onAddPartTypes([pt]);
    addAndSelect(addPart(layout, pt, spawnAt));
    setItemForm(false);
  };
  const quickAdd = (
    <div className="quickadd" data-testid="quickadd">
      {mode === 'project' && (
        <div className="quickadd__row" role="group" aria-label="備品を追加">
          <span className="quickadd__label">＋ 備品</span>
          <div className="quickadd__chips" data-testid="quickadd-parts">
            {partTypes.map((pt) => (
              <button key={pt.id} onClick={() => addAndSelect(addPart(layout, pt, spawnAt))} aria-label={`${pt.name}を追加`} data-testid={`quick-part-${pt.id}`}>{pt.name}</button>
            ))}
            {composites.map((cp) => (
              <button key={cp.id} onClick={() => addAndSelect(addComposite(layout, cp, partTypes, spawnAt))} aria-label={`${cp.name}（${cp.members.length}台）を追加`} data-testid={`quick-comp-${cp.id}`}>{cp.name}（{cp.members.length}台）</button>
            ))}
            {/* 特殊什器・装飾など（Version 7.4）: この並びに無いものを、ここから登録して、そのまま置く（パーツに登録され、ほかの案件でも使える） */}
            {onAddPartTypes && (
              <button className="quickadd__new quickadd__sep" onClick={() => setItemForm((v) => !v)} aria-expanded={itemForm} data-testid="quick-part-new" aria-label="新しいアイテムを登録して追加">＋ 新しいアイテム</button>
            )}
          </div>
        </div>
      )}
      <div className="quickadd__row" role="group" aria-label={mode === 'project' ? 'この案件の区画・動線と、会場のものを追加' : '会場のものを追加'}>
        <span className="quickadd__label">{mode === 'project' ? '＋ 区画・会場' : '＋ 会場'}</span>
        <div className="quickadd__chips" data-testid="quickadd-env">
          {quickKinds.map((kind) => (
            // この案件のもの（区画・動線）は、色を変えて、会場のものと見分ける。境目に、仕切りを入れる
            <button
              key={kind} onClick={() => addAndSelect(addEnv(layout, kind, spawnAt))} aria-label={`${QUICK_LABEL[kind]}を追加`} data-testid={`quick-env-${kind}`}
              className={[isEventEnv(kind) ? 'quickadd__event' : '', mode === 'project' && kind === QUICK_VENUE[0] ? 'quickadd__sep' : ''].join(' ').trim() || undefined}
            >{QUICK_LABEL[kind]}</button>
          ))}
          {/* 会場図（背景の画像）: 無ければ取り込む・あれば、位置を直す（位置を直している間は、固定する）。会場の無い案件では、「会場図」の欄で、わけを伝える */}
          <button onClick={quickMap} disabled={importing} className="quickadd__map quickadd__sep" data-testid="quick-map" aria-label={quickMapLabel}>{quickMapLabel}</button>
        </div>
      </div>
      {/* フリーパーツ（Version 6.6）: 図形・線・矢印・テキスト・画像。個数・収支には、入らない。雛形の編集で足したものは、会場のもの（雛形に保存される） */}
      <div className="quickadd__row" role="group" aria-label="図形・線・テキスト・画像を追加">
        <span className="quickadd__label">＋ 図形</span>
        <div className="quickadd__chips" data-testid="quickadd-free">
          {QUICK_FREE.map((f) => (
            <button
              key={f.key} className="quickadd__free" data-testid={`quick-free-${f.key}`} aria-label={`${f.label}を追加`}
              onClick={() => addAndSelect(addEnv(layout, f.kind, spawnAt, { ...f.init, ...(mode === 'template' ? { venue: true as const } : {}) }))}
            >{f.label}</button>
          ))}
          {mode === 'project' && (
            <button className="quickadd__free" onClick={() => { if (!busy && !importing) imgFileRef.current?.click(); }} disabled={importing} data-testid="quick-free-image" aria-label="画像を追加">{importing ? '取り込み中…' : '画像'}</button>
          )}
        </div>
        <input ref={imgFileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={addImage} data-testid="image-input" />
      </div>
    </div>
  );

  /** 選んだ区画の中にあるもの（パーツ・動線など）。「一緒に動かす」の欄に、数を出す。続けて動かしている間は、初めに中にあったもの */
  const inZone = selEnv?.kind === 'zone'
    ? (zoneKeep.current?.id === selEnv.id ? zoneKeep.current.contents : zoneContents(layout, selEnv.id, partTypes)) : null;
  // ── 位置のロック・複数選択（Version 7.5）: 帯・「選択中」の欄から使うもの ──
  /** 選択を外す（複数選択も、やめる） */
  const clearSel = () => { setSel(null); setMulti(false); };
  /** 選んでいるものの、位置のロックを、付ける・外す（ロックしてあるものが 1 つでも入っていれば、外す）。グループは、まとまりごと */
  const toggleLock = () => {
    if (!sel || sel.type === 'bg' || busy) return;
    commit(sel.type === 'item' ? setItemsLock(layout, sel.ids, !selLocked) : setEnvLock(layout, sel.id, !selLocked));
  };
  const toggleMulti = () => {
    flushTyped();
    // 入れるとき: 「パーツ配置」に戻す。周辺環境を選んでいたら、外す（選べるのは、備品だけ）
    if (!multi) { setLayer('parts'); if (sel && sel.type !== 'item') setSel(null); }
    setMulti(!multi);
  };
  /** 備品を、まとめて選ぶ。same＝選んでいるものと、同じ種類のもの。ロックしてあるものは、選ばない（まとめて動かせるように）。グループは、まとまりごと */
  const selectAll = (same: boolean) => {
    const types = same && sel?.type === 'item' ? new Set(layout.items.filter((i) => sel.ids.includes(i.id)).map((i) => i.partTypeId)) : null;
    const ids = [...new Set(layout.items.filter((i) => !types || types.has(i.partTypeId)).flatMap((i) => dragSet(layout, i.id)))].filter((id) => !locked.has(id));
    if (ids.length === 0) return;
    flushTyped();
    setLayer('parts');
    setSel({ type: 'item', ids, primary: sel?.type === 'item' && ids.includes(sel.primary) ? sel.primary : ids[0] });
  };
  const duplicate = () => {
    if (!sel || busy || sel.type === 'bg') return;
    if (sel.type === 'item') {
      const r = duplicateItems(layout, sel.ids, partTypes);
      if (r.ids.length === 0) return;
      // 複製は、元のパーツと同じ並び順で返る。元の「選んでいた 1 台」に当たる複製を、選んでいる 1 台にする（表示名・1 台の回転・削除の対象が、ずれないように）
      const k = layout.items.filter((i) => sel.ids.includes(i.id)).findIndex((i) => i.id === sel.primary);
      wantSel.current = { type: 'item', ids: r.ids, primary: r.ids[k >= 0 ? k : 0] };
      commit(r.layout);
    } else {
      const r = duplicateEnv(layout, sel.id);
      if (!r.id) return;
      wantSel.current = { type: 'env', id: r.id };
      commit(r.layout);
    }
  };
  /** 選択中のものの範囲（「選択を拡大」に使う） */
  const selBox = sel?.type === 'item'
    ? (() => { const its = layout.items.filter((i) => sel.ids.includes(i.id)); return its.length > 0 ? bbox(its, partTypes) : null; })()
    : selEnv ? boundsOf(selEnv, selEnv.angle)
    : adjusting && bg ? boundsOf(bg, bg.angle, 360) : null;
  /** グループを回せるか（回した形が、図面に入らないときは、回さない＝同じレイアウトが返る） */
  const canRotateGroup = (!!selGroup || selMany) && sel?.type === 'item' && rotateItems(layout, sel.ids, partTypes) !== layout;
  const nudgePad = (
    <div className="nudge" data-testid="nudge">
      <span className="nudge__label">微調整（{step}cm ずつ。吸着の設定と同じ。押したままで、続けて動きます）</span>
      <button {...nudgeBtn(-1, 0)} disabled={selLocked} aria-label="左へ動かす">←</button>
      <button {...nudgeBtn(0, -1)} disabled={selLocked} aria-label="上へ動かす">↑</button>
      <button {...nudgeBtn(0, 1)} disabled={selLocked} aria-label="下へ動かす">↓</button>
      <button {...nudgeBtn(1, 0)} disabled={selLocked} aria-label="右へ動かす">→</button>
    </div>
  );
  // ── 会場図の位置合わせ（「選択中」の欄に出す。図のすぐ下） ──
  const bgAdjust = adjusting && bg ? (calib ? (
    <>
      <div className="panel__hint panel__hint--strong" data-testid="calib-hint">
        縮尺合わせ: 図の上で、実際の長さが分かる 2 点（区画の端から端・柱から柱 など）を、順に押してください（{Math.min(calib.length, 2)}/2）。図を拡大してから押すと、正確に指せます。
      </div>
      <div className="panel__btns"><button onClick={() => setCalib(null)} data-testid="calib-cancel">縮尺合わせをやめる</button></div>
    </>
  ) : (
    <>
      <div className="panel__row">会場図（背景の画像）
        <span className="panel__dim" data-testid="bg-size">位置 X {Math.round(bg.x)} / Y {Math.round(bg.y)}・{Math.round(bg.w)}×{Math.round(bg.h)}cm{bg.angle ? `・傾き ${bg.angle}°` : ''}</span>
      </div>
      <div className="numrow" data-testid="bg-pos">
        <span className="numrow__label">位置(cm)</span>
        <SelNum key="bg:x" label="X" name="会場図の位置 X（cm）" value={bg.x} pending={pendingNum} testid="bg-x" zeroBlank onCommit={(v) => typeBg('x', v)} />
        <SelNum key="bg:y" label="Y" name="会場図の位置 Y（cm）" value={bg.y} pending={pendingNum} testid="bg-y" zeroBlank onCommit={(v) => typeBg('y', v)} />
      </div>
      <div className="numrow" data-testid="bg-dim">
        <span className="numrow__label">幅(cm)・傾き(°)</span>
        <SelNum key="bg:w" label="幅" name="会場図の幅（cm）" value={bg.w} pending={pendingNum} testid="bg-w" onCommit={(v) => typeBg('w', v)} />
        <SelNum key="bg:a" label="傾き" name="会場図の傾き（度）" value={bg.angle ?? 0} pending={pendingNum} testid="bg-angle" zeroBlank onCommit={(v) => typeBg('angle', v)} />
      </div>
      {nudgePad}
      <div className="nudge" data-testid="bg-sizer">
        <span className="nudge__label">大きさ・向き</span>
        <button onClick={() => commit(scaleBg(layout, 1 / BG_ZOOM))} aria-label="会場図を小さくする">縮小</button>
        <button onClick={() => commit(scaleBg(layout, BG_ZOOM))} aria-label="会場図を大きくする">拡大</button>
        <button onClick={() => commit(turnBg(layout, 90))} aria-label="会場図を 90° 回す">⟳ 90°</button>
      </div>
      <div className="panel__btns">
        <button className="primary" onClick={lockBg} data-testid="bg-lock">固定する</button>
        <button onClick={() => setCalib([])} data-testid="bg-calibrate">縮尺を合わせる（2 点を指す）</button>
        {map && <button onClick={() => commit({ ...layout, bg: fitBg(layout, map, bg) })} data-testid="bg-fit">図面に合わせる</button>}
      </div>
      <div className="panel__hint" data-testid="bg-adjust-hint">図の上で、会場図をドラッグすると動きます。右下の ● で、大きさを変えられます（縦横比は、そのまま）。位置を直している間は、備品・周辺環境は、動きません。合わせ終えたら、「固定する」を押してください。</div>
    </>
  )) : null;
  // ── 「会場図（背景の画像）」の欄 ──
  const mapStatus = !canMap ? '会場が未選択' : !map ? '未設定' : !bg ? 'この図には未使用' : adjusting ? '位置合わせ中' : bg.hidden ? '非表示' : '固定中';
  const fade = (d: number) => { if (bg) setBg({ opacity: Math.round(Math.min(1, Math.max(BG_MIN_OPACITY, bg.opacity + d)) * 10) / 10 }); };
  const mapPanel = (
    <details className={`panel panel--map${bg ? ' is-laid' : ''}`} data-testid="map-panel" open={mapOpen || adjusting} onToggle={(e) => setMapOpen(e.currentTarget.open)}>
      <summary className="panel__title">会場図（背景の画像）<span className="tag" data-testid="map-status">{mapStatus}</span></summary>
      {!canMap ? (
        <>
          <div className="panel__hint" data-testid="map-need-venue-hint">会場図は、会場ごとに保存して、その会場のレイアウトで、くり返し使います。先に、「基本情報」で会場を選ぶか、会場を登録してください。</div>
          {onNeedVenue && <div className="panel__btns"><button onClick={onNeedVenue} data-testid="map-need-venue">会場を登録する</button></div>}
        </>
      ) : !map ? (
        <>
          <div className="panel__btns"><button className="primary" onClick={pickMap} disabled={busy || importing} data-testid="map-import">{importing ? '取り込み中…' : '写真・画像を取り込む'}</button></div>
          <div className="panel__hint">施設のフロアマップ・会場図の画像を、図の下に敷いて、その上に、ブースを作れます。画像は、{venueLabel}に保存され、この会場のレイアウトで、くり返し使えます。PDF は、画面に表示して、スクリーンショット（画像）にしてから、取り込んでください。</div>
        </>
      ) : !bg ? (
        <>
          <div className="panel__hint">{venueLabel}には、会場図があります（この図には、まだ敷いていません）。</div>
          <div className="panel__btns">
            <button className="primary" onClick={placeMap} disabled={busy} data-testid="map-place">この図に敷く</button>
            <button onClick={pickMap} disabled={busy || importing} data-testid="map-replace">{importing ? '取り込み中…' : '画像を置き換える'}</button>
            <button onClick={removeMap} disabled={busy} data-testid="map-remove">会場図を削除</button>
          </div>
        </>
      ) : (
        <>
          <div className="panel__btns">
            {adjusting
              ? <button className="primary" onClick={lockBg} data-testid="map-lock">固定する</button>
              : <button onClick={startAdjust} disabled={busy} data-testid="map-adjust">位置・大きさを直す</button>}
          </div>
          {mapStale && !adjusting && <div className="panel__hint" data-testid="map-stale">会場の画像が、置き換わっています。この図での位置・大きさは、前の画像に合わせたままです。「位置・大きさを直す」で、合わせ直してください。</div>}
          <label className="panel__row panel__row--check">
            <input type="checkbox" checked={!bg.hidden} data-testid="map-show" onChange={(e) => setBg({ hidden: !e.target.checked })} />図に表示する
          </label>
          <div className="nudge" data-testid="map-fade">
            <span className="nudge__label">濃さ <b data-testid="map-opacity">{Math.round(bg.opacity * 100)}%</b></span>
            <button onClick={() => fade(-BG_FADE)} disabled={bg.opacity <= BG_MIN_OPACITY} aria-label="会場図を薄くする">薄く</button>
            <button onClick={() => fade(BG_FADE)} disabled={bg.opacity >= 1} aria-label="会場図を濃くする">濃く</button>
          </div>
          <label className="panel__row panel__row--check">
            <input type="checkbox" checked={!bg.noPrint} data-testid="map-print" onChange={(e) => setBg({ noPrint: !e.target.checked })} />PDF・画像の出力に入れる
          </label>
          <label className="panel__row panel__row--check">
            <input type="checkbox" checked={!!bgFit?.scaled} data-testid="map-scaled" onChange={(e) => setBg({ scaled: e.target.checked ? map?.id : undefined })} />縮尺は、合っている（実際の寸法どおり）
          </label>
          <div className="panel__hint" data-testid="map-scale-hint">
            {bgFit?.scaled
              ? '縮尺を合わせた会場図として扱います（大きさを変えると、この印は外れます）。'
              : `縮尺を合わせていない会場図は、配置イメージとして扱います${bg.noPrint ? '' : '（出力する図に「背景の会場図は参考です（縮尺は未確認）」と入ります）'}。実際の長さが分かる所があれば、「位置・大きさを直す」→「縮尺を合わせる」で、合わせられます。`}
          </div>
          {mode === 'project' && (
            canSaveBg
              ? <div className="panel__btns"><button onClick={() => bgFit && onSaveBgToTemplate?.(bgFit)} data-testid="map-save-template">この置き方を、会場の雛形にも保存</button></div>
              : onSaveBgToTemplate && (
                <div className="panel__hint" data-testid="map-template-hint">
                  {sameSizeAsTemplate
                    ? '会場の雛形にも、同じ置き方で保存してあります（次にこの会場で作る図にも、同じ置き方で敷かれます）。'
                    : '図面サイズが、会場の雛形と違います。この置き方を雛形にも保存するには、「周辺環境（雛形）」の「この周辺環境を会場雛形として保存」を使ってください。'}
                </div>
              )
          )}
          <div className="panel__btns">
            <button onClick={pickMap} disabled={busy || importing} data-testid="map-replace">{importing ? '取り込み中…' : '画像を置き換える'}</button>
            <button onClick={removeMap} disabled={busy} data-testid="map-remove">会場図を削除</button>
          </div>
          <div className="panel__hint">画像は、{venueLabel}に保存しています（1 会場に 1 枚。置き換え・削除は、この会場の、ほかのレイアウトにも反映されます）。置き方・濃さ・表示は、レイアウトごとです。</div>
        </>
      )}
    </details>
  );
  // ── Version 6.6: 選んでいるものの、大きさ・文字（「選択中」の欄に出す値） ──
  const figK = figureScale(model);
  const selSize = selItem ? itemSize(selItem, partTypes.find((t) => t.id === selItem.partTypeId)) : null;
  const selItemFig = selItem ? model.items.find((i) => i.id === selItem.id) : undefined;
  /** 文字の大きさを決めていないときに、自動で決まっている大きさ（欄に出す） */
  const autoText = (v: number) => Math.round((v / figK) * 10) / 10;
  // 「選択中」の欄に出す、位置・大きさの数値は、仮の図（ドラッグ・長押しの途中。Version 7.1）があれば、そこから取る（数値が、図と一緒に変わる）。
  // 操作の相手・確定は、確定している図（selItem・selEnv）のまま
  const selItemNow = (draft && selItem ? draft.items.find((i) => i.id === selItem.id) : undefined) ?? selItem;
  const selEnvNow = (draft && selEnv ? draft.env.find((e) => e.id === selEnv.id) : undefined) ?? selEnv;
  const selFree = !!selEnv && isFreeKind(selEnv.kind);
  const selEnvFig = selFree && selEnv ? model.env.find((e) => e.id === selEnv.id) : undefined;
  const selLine = !!selEnv && isLineKind(selEnv.kind);
  /** 反転できるか（反転しても同じ形になるもの＝傾きの無い 1 台 などは、押せなくする） */
  const canFlip = (axis: 'x' | 'y') => !!sel && sel.type !== 'bg' && !selLocked
    && (sel.type === 'item' ? flipItems(layout, sel.ids, axis, partTypes) : flipEnv(layout, sel.id, axis)) !== layout;
  // ── 販促物の控え（Version 7.1）: 「選択中」の欄の中の「販促物」と、「販促物の一覧」 ──
  const book = promoBook ?? [];
  const promoSection = (it: PlacedItem) => {
    const pr = promoOf(it);
    const open = promoOpen?.id === it.id ? promoOpen.open : !!pr || isPromoCategory(partTypes.find((t) => t.id === it.partTypeId)?.category);
    const thumb = pr?.img ? promoCache.current[pr.img] : undefined;
    const link = promoLink(pr?.url);
    // 1 文字ごとに、控えに入れる（表示名と同じ）。続けて打った分は、「元に戻す」の 1 回にまとめる（欄を離れたら、まとめるのを、そこで区切る。
    // 同じ欄に戻って打ち足した分は、別の 1 回になる）
    const field = (key: PromoText, label: string, placeholder: string, type = 'text') => (
      <label className="panel__row">{label}
        <input
          type={type} value={pr?.[key] ?? ''} maxLength={PROMO_LIMITS[key]} placeholder={placeholder} data-testid={`promo-${key}`}
          {...(type === 'url' ? { inputMode: 'url' as const, autoCapitalize: 'off', autoCorrect: 'off', spellCheck: false } : {})}
          onChange={(e) => commit(setPromo(layout, it.id, { [key]: e.target.value }), undefined, layout, false, `promo:${it.id}:${key}`)}
          onBlur={() => { typing.current = null; }}
        />
      </label>
    );
    return (
      <details className="promo" data-testid="promo" open={open} onToggle={(e) => setPromoOpen({ id: it.id, open: e.currentTarget.open })}>
        <summary className="promo__head">
          <span className="promo__title">販促物</span>
          {thumb && <img className="promo__mini" src={thumb.src} alt="" />}
          <span className="promo__now" data-testid="promo-now">{pr ? promoTitle(pr) : '未設定'}</span>
        </summary>
        {thumb
          ? <img className="promo__img" src={thumb.src} width={thumb.w} height={thumb.h} alt={`${pr ? promoTitle(pr) : '販促物'}のプレビュー画像`} data-testid="promo-img" />
          : pr?.img ? <div className="panel__hint" data-testid="promo-img-missing">プレビュー画像が、見つかりません（画像を、選び直してください）。</div> : null}
        <div className="panel__btns">
          <button onClick={() => pickPromoImage(it.id)} disabled={busy || thumbBusy} data-testid="promo-pick">{thumbBusy ? '取り込み中…' : pr?.img ? '画像を置き換える' : 'プレビュー画像を選ぶ'}</button>
          {pr?.img && <button onClick={() => commit(setPromo(layout, it.id, { img: null }))} data-testid="promo-img-clear">画像を外す</button>}
          {book.length > 0 && <button onClick={() => setBookOpen((v) => !v)} aria-expanded={bookOpen} data-testid="promo-book-toggle">{bookOpen ? '過去の販促物を閉じる' : '過去の販促物から選ぶ'}</button>}
        </div>
        {bookOpen && book.length > 0 && (
          <ul className="promobook" data-testid="promo-book" aria-label="これまでに使った販促物">
            {book.map((e) => (
              <li key={e.key}>
                <button onClick={() => applyBook(it.id, e)} data-testid="promo-book-item" aria-label={`${promoTitle(e.promo)}を、このパーツに写す`}>
                  {e.image ? <img src={e.image.src} alt="" /> : <span className="promo__noimg" aria-hidden="true">画像なし</span>}
                  <span className="promo__text"><b>{promoTitle(e.promo)}</b><small>{[e.promo.size, e.where].filter(Boolean).join('・')}</small></span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {field('name', '名称', '例: 体験メニュー ポスター')}
        {field('ver', '版', '例: v2・2026 冬')}
        {field('size', '印刷サイズ', '例: A1・W600×H1800mm')}
        {field('url', '原本の場所', 'https://…（印刷用の原本）', 'url')}
        {link
          ? <div className="panel__btns"><a className="promo__link" href={link} target="_blank" rel="noopener noreferrer" data-testid="promo-open">原本を開く ↗</a></div>
          : pr?.url ? <div className="panel__hint" data-testid="promo-url-warn">「https://」で始まる場所を入れると、ここから開けます。</div> : null}
        {field('memo', '設置メモ', '例: 入口の右・目線の高さ')}
        {pr && (
          <div className="panel__btns">
            <button onClick={() => commit(setPromo(layout, it.id, { name: null, ver: null, size: null, url: null, memo: null, img: null }))} data-testid="promo-clear">販促物の控えを消す</button>
          </div>
        )}
        <div className="panel__hint" data-testid="promo-hint">この案件の記録として残ります（あとで販促物を作り直しても、変わりません）。図（PDF・画像）・個数・収支には、出ません。印刷用の原本は、アプリに入れず、場所だけを控えます（画像は、見分けるための、小さい画像）。</div>
      </details>
    );
  };
  const promoPanel = mode === 'project' && promoList.length > 0 ? (
    <details className={`panel panel--promos${promoCount > 0 ? ' is-on' : ''}`} data-testid="promo-list" open={promoListOpen} onToggle={(e) => setPromoListOpen(e.currentTarget.open)}>
      <summary className="panel__title">販促物の一覧<span className="tag" data-testid="promo-count">{promoCount} 件{promoList.length > promoCount ? `・未設定 ${promoList.length - promoCount}` : ''}</span></summary>
      <ul className="promolist">
        {promoList.map((r) => {
          const thumb = r.promo?.img ? promoCache.current[r.promo.img] : undefined;
          const link = promoLink(r.promo?.url);
          const sub = [r.promo?.size, r.promo?.memo].filter(Boolean).join('・');
          return (
            <li key={r.itemId} className={selItem?.id === r.itemId ? 'is-sel' : undefined}>
              <button className="promolist__row" onClick={() => pickPromoRow(r.itemId)} data-testid="promo-row" aria-label={`${r.label}（${r.promo ? promoTitle(r.promo) : '未設定'}）を、図の上で選ぶ`}>
                <span className={`promolist__no${r.no ? '' : ' is-none'}`}>{r.no || '−'}</span>
                {thumb ? <img src={thumb.src} alt="" /> : <span className="promo__noimg" aria-hidden="true">{r.promo ? '画像なし' : ''}</span>}
                <span className="promo__text"><b>{r.label}</b><span>{r.promo ? promoTitle(r.promo) : '未設定'}</span>{sub && <small>{sub}</small>}</span>
              </button>
              {link && <a className="promo__link" href={link} target="_blank" rel="noopener noreferrer" data-testid="promo-row-open" aria-label={`${r.label}の原本を開く`}>原本 ↗</a>}
            </li>
          );
        })}
      </ul>
      <div className="panel__hint" data-testid="promo-list-hint">行を押すと、図の上で、そのパーツを選びます（内容は、「選択中」の欄の「販促物」で直せます）。この一覧を開いている間は、図の上に、同じ番号を出します（PDF・画像には、出ません）。</div>
    </details>
  ) : null;
  const selPanel = (
    <div className="panel panel--sel">
      <div className="panel__title">{selItem ? (selMany ? '選択中のパーツ（複数）' : '選択中のパーツ') : selEnv ? (selFree ? '選択中の図形・テキスト' : '選択中の周辺環境') : adjusting ? '会場図の位置合わせ' : layer === 'parts' ? '選択中のパーツ' : '選択中の周辺環境'}</div>
      {adjusting && bg ? bgAdjust : selItem && sel?.type === 'item' && selMany ? (
        <>
          {/* 複数選択（Version 7.5）: まとめて、そろえる・等間隔・回す・動かす・複製・ロック・消す。名前・数値・販促物は、1 つだけを選んで直す */}
          <div className="panel__row">パーツ {sel.ids.length} 台を選択中
            <span className="panel__dim" data-testid="multi-dim">{selUnitCount} まとまり{selLocked ? '・ロックしたものを含む' : ''}</span>
          </div>
          <div className="nudge" data-testid="align">
            <span className="nudge__label">そろえる（選んだもの全体の、端・中央に合わせます）</span>
            {ALIGNS.map((a) => (
              <button key={a.to} onClick={() => commit(alignItems(layout, sel.ids, a.to, partTypes))} disabled={selLocked || alignItems(layout, sel.ids, a.to, partTypes) === layout} data-testid={`align-${a.to}`} aria-label={a.name}>{a.label}</button>
            ))}
          </div>
          <div className="nudge" data-testid="distribute">
            <span className="nudge__label">等間隔（両端は動かさず、間のすき間を、同じにします。3 つ以上）</span>
            <button onClick={() => commit(distributeItems(layout, sel.ids, 'x', partTypes))} disabled={selLocked || distributeItems(layout, sel.ids, 'x', partTypes) === layout} data-testid="distribute-x" aria-label="横に、等間隔に並べる">横に等間隔</button>
            <button onClick={() => commit(distributeItems(layout, sel.ids, 'y', partTypes))} disabled={selLocked || distributeItems(layout, sel.ids, 'y', partTypes) === layout} data-testid="distribute-y" aria-label="縦に、等間隔に並べる">縦に等間隔</button>
          </div>
          {nudgePad}
          <div className="panel__btns">
            <button onClick={() => commit(rotateItems(layout, sel.ids, partTypes))} disabled={selLocked || !canRotateGroup} data-testid="rotate-group">⟳ まとめて 90°回転</button>
            <button onClick={turn45} disabled={selLocked} data-testid="turn-45" aria-label="選んだものを、まとめて 45° 傾ける">⟳ 45°</button>
            <button onClick={() => flip('x')} disabled={!canFlip('x')} data-testid="flip-x" aria-label="選んだものを、まとめて左右に反転する">⇋ 左右反転</button>
            <button onClick={() => flip('y')} disabled={!canFlip('y')} data-testid="flip-y" aria-label="選んだものを、まとめて上下に反転する">⇅ 上下反転</button>
            <button onClick={duplicate} data-testid="duplicate">まとめて複製</button>
            <button onClick={toggleLock} aria-pressed={selLocked} data-testid="sel-lock">{selLocked ? 'ロックを外す' : '位置をロック'}</button>
            <button onClick={() => commit(removeItems(layout, sel.ids))} disabled={selLocked} data-testid="multi-delete">まとめて削除</button>
            <button onClick={clearSel} data-testid="deselect">選択を外す</button>
          </div>
          <div className="panel__hint" data-testid="multi-hint">
            選んだものの上をなぞると、まとめて動きます（グループは、形を保ったまま）。選び足す・外すときは、{compact || fs ? '「複数選択」を入れて、備品を押します' : 'Shift を押しながら、備品をクリックします'}。
            {selLocked ? 'ロックしたものが入っている間は、動かす・回す・消す操作は、できません（「ロックを外す」で、外せます）。' : ''}
          </div>
        </>
      ) : selItem && selSize && sel?.type === 'item' ? (
        <>
          <div className="panel__row">{partTypes.find((t) => t.id === selItem.partTypeId)?.name ?? '（削除済みの種別）'}
            {selGroup && <span className="tag">グループ: {selGroup.name}</span>}
            <span className="panel__dim" data-testid="item-dim">
              位置 X {Math.round((selItemNow ?? selItem).x)} / Y {Math.round((selItemNow ?? selItem).y)}・
              {`${selSize.w}×${selSize.h}cm`}{hasOwnSize(selItem) ? '（この 1 台の寸法）' : ''}
              {selItem.angle ? `・傾き ${selItem.angle}°` : ''}
            </span>
          </div>
          <label className="panel__row">表示名
            <input
              value={(selItem.label ?? '').replace(/\n/g, '｜')} placeholder="空欄＝自動（番号）"
              onChange={(e) => commit(updateItem(layout, selItem.id, { label: e.target.value.replace(/｜/g, '\n') || undefined }))}
            />
          </label>
          {mode === 'project' && promoSection(selItem)}
          <div className="numrow" data-testid="sel-pos">
            <span className="numrow__label">位置(cm)</span>
            <SelNum key={`x:${selItem.id}`} label="X" name="位置 X（cm）" value={(selItemNow ?? selItem).x} pending={pendingNum} testid="sel-x" zeroBlank disabled={selLocked} onCommit={(v) => typePos({ type: 'item', id: selItem.id }, 'x', v)} />
            <SelNum key={`y:${selItem.id}`} label="Y" name="位置 Y（cm）" value={(selItemNow ?? selItem).y} pending={pendingNum} testid="sel-y" zeroBlank disabled={selLocked} onCommit={(v) => typePos({ type: 'item', id: selItem.id }, 'y', v)} />
          </div>
          <div className="numrow" data-testid="sel-item-size">
            <span className="numrow__label">大きさ(cm)</span>
            <SelNum key={`iw:${selItem.id}`} label="幅" name="幅（cm）" value={selSize.w} pending={pendingNum} testid="sel-item-w" disabled={selLocked} onCommit={(v) => typeItemSize(selItem.id, 'w', v)} />
            <SelNum key={`ih:${selItem.id}`} label="奥行" name="奥行（cm）" value={selSize.h} pending={pendingNum} testid="sel-item-h" disabled={selLocked} onCommit={(v) => typeItemSize(selItem.id, 'h', v)} />
          </div>
          <div className="numrow numrow--one" data-testid="sel-angle-row">
            <span className="numrow__label">傾き(°)</span>
            <SelNum key={`a:${selItem.id}`} label="角度" name="傾き（度）" value={selItem.angle ?? 0} pending={pendingNum} testid="sel-angle" zeroBlank disabled={selLocked} onCommit={(v) => typeAngle({ type: 'item', id: selItem.id }, v)} />
          </div>
          <div className="numrow" data-testid="sel-text-row">
            <span className="numrow__label">文字</span>
            <SelNum key={`ta:${selItem.id}`} label="向き°" name="文字の向き（度）" value={selItem.textAngle ?? 0} pending={pendingNum} testid="sel-text-angle" zeroBlank onCommit={(v) => typeText({ type: 'item', id: selItem.id }, 'angle', v)} />
            <SelNum key={`ts:${selItem.id}`} label="大きさ" name="文字の大きさ" value={selItem.textSize ?? (selItemFig ? autoText(itemAutoText(selItemFig, figK)) : 0)} pending={pendingNum} testid="sel-text-size" onCommit={(v) => typeText({ type: 'item', id: selItem.id }, 'size', v)} />
          </div>
          <div className="nudge" data-testid="text-quick">
            <span className="nudge__label">文字の向き・大きさ（大きさは、{selItem.textSize === undefined ? '自動' : '指定中'}）</span>
            <button onClick={() => setText({ angle: 0 })} data-testid="text-h" aria-label="文字を横書き（0°）にする">横 0°</button>
            <button onClick={() => setText({ angle: 90 })} data-testid="text-v" aria-label="文字を 90° にする">90°</button>
            <button onClick={() => setText({ angle: alongItem(selItem) })} data-testid="text-along" aria-label="文字を、パーツの向きに合わせる">パーツに合わせる</button>
            <button onClick={() => setText({ size: null })} disabled={selItem.textSize === undefined} data-testid="text-auto" aria-label="文字の大きさを、自動に戻す">自動の大きさ</button>
          </div>
          {nudgePad}
          <div className="panel__btns">
            <button onClick={() => commit(rotateItem(layout, selItem.id, partTypes))} disabled={selLocked}>⟳ 90°回転</button>
            <button onClick={turn45} disabled={selLocked} data-testid="turn-45" aria-label={selGroup ? '選んだグループを 45° 傾ける' : '選んだパーツを 45° 傾ける'}>⟳ 45°</button>
            {selGroup && <button onClick={() => commit(rotateItems(layout, sel.ids, partTypes))} disabled={selLocked || !canRotateGroup} data-testid="rotate-group">⟳ グループを回転</button>}
            <button onClick={() => flip('x')} disabled={!canFlip('x')} data-testid="flip-x" aria-label={selGroup ? '選んだグループを、左右に反転する' : '選んだパーツを、左右に反転する'}>⇋ 左右反転</button>
            <button onClick={() => flip('y')} disabled={!canFlip('y')} data-testid="flip-y" aria-label={selGroup ? '選んだグループを、上下に反転する' : '選んだパーツを、上下に反転する'}>⇅ 上下反転</button>
            {hasOwnSize(selItem) && <button onClick={() => commit(resetItemSize(layout, [selItem.id], partTypes))} disabled={selLocked} data-testid="size-reset">マスタの寸法に戻す</button>}
            <button onClick={duplicate} data-testid="duplicate">{selGroup ? 'グループを複製' : '複製'}</button>
            {/* 位置のロック（Version 7.5）: なぞっても動かない・回せない・消せないようにする（名前・文字・販促物・重なり順は、直せる）。図・個数・収支には、関係しない */}
            <button onClick={toggleLock} aria-pressed={selLocked} data-testid="sel-lock">{selLocked ? 'ロックを外す' : '位置をロック'}</button>
            {/* 重なり順（Version 7.4）: パーツどうしの、手前・奥。番号（T1・T2…）は、変わらない */}
            <button onClick={() => commit(orderItems(layout, sel.ids, 'front', partTypes))} disabled={orderItems(layout, sel.ids, 'front', partTypes) === layout} data-testid="item-front" aria-label="パーツの中で、いちばん手前にする">最前面へ</button>
            <button onClick={() => commit(orderItems(layout, sel.ids, 'back', partTypes))} disabled={orderItems(layout, sel.ids, 'back', partTypes) === layout} data-testid="item-back" aria-label="パーツの中で、いちばん奥にする">最背面へ</button>
            {selGroup && <button onClick={() => { commit(ungroup(layout, selGroup.id)); setSel(null); }}>グループ解除</button>}
            <button onClick={() => commit(removeItems(layout, [selItem.id]))} disabled={selLocked}>{selGroup ? 'この 1 台を削除' : '削除'}</button>
            {selGroup && <button onClick={() => commit(removeItems(layout, layout.items.filter((i) => i.groupId === selGroup.id).map((i) => i.id)))} disabled={selLocked}>グループごと削除</button>}
            <button onClick={clearSel} data-testid="deselect">選択を外す</button>
          </div>
          {selLocked && <div className="panel__hint panel__hint--strong" data-testid="lock-hint">位置をロックしています。動かす・大きさ・傾き・反転・削除は、「ロックを外す」を押してから行えます。</div>}
          {selGroup && !canRotateGroup && <div className="panel__hint" data-testid="rotate-group-hint">グループを回した形が、図面に入らないため、回転できません。</div>}
          {selGroup && <div className="panel__hint">Delete キーは、選択枠のとおりグループごと削除します（Ctrl+Z で戻せます）。</div>}
          <div className="panel__hint" data-testid="item-size-hint">数値は、「完了」（Enter）か、欄の外を押すと決まります。大きさは、この 1 台だけに効きます（初めは、パーツマスタの寸法。マスタ・ほかの案件は、変わりません。複製には、引き継がれます）。1 台だけを選ぶと、右下の ● をドラッグしても、変えられます。傾きは、枠の中心を軸に、時計回りの角度です（0〜179°）。文字の向きは、図の上での角度です（0 で横書き。パーツを回しても、変わりません）。</div>
        </>
      ) : selEnv ? (
        <>
          <div className="panel__row">{KIND_LABEL[selEnv.kind]}
            <span className="panel__dim" data-testid="env-size">位置 X {Math.round((selEnvNow ?? selEnv).x)} / Y {Math.round((selEnvNow ?? selEnv).y)}・{(selEnvNow ?? selEnv).w}×{(selEnvNow ?? selEnv).h}cm{selEnv.angle ? `・傾き ${selEnv.angle}°` : ''}</span>
          </div>
          <label className="panel__row">{selEnv.kind === 'image' ? '名称（図には出ません）' : selFree ? '文字（表示名）' : '表示名'}
            <input
              value={selEnv.label.replace(/\n/g, '｜')} data-testid="env-label" placeholder={selFree && selEnv.kind !== 'image' ? '改行は「｜」' : undefined}
              onChange={(e) => commit(updateEnv(layout, selEnv.id, { label: e.target.value.replace(/｜/g, '\n') }))}
            />
          </label>
          <div className="numrow" data-testid="sel-pos">
            <span className="numrow__label">位置(cm)</span>
            <SelNum key={`x:${selEnv.id}`} label="X" name="位置 X（cm）" value={(selEnvNow ?? selEnv).x} pending={pendingNum} testid="sel-x" zeroBlank disabled={selLocked} onCommit={(v) => typePos({ type: 'env', id: selEnv.id }, 'x', v)} />
            <SelNum key={`y:${selEnv.id}`} label="Y" name="位置 Y（cm）" value={(selEnvNow ?? selEnv).y} pending={pendingNum} testid="sel-y" zeroBlank disabled={selLocked} onCommit={(v) => typePos({ type: 'env', id: selEnv.id }, 'y', v)} />
          </div>
          <div className="numrow" data-testid="sel-size">
            <span className="numrow__label">大きさ(cm)</span>
            <SelNum key={`w:${selEnv.id}`} label={selLine ? '長さ' : '幅'} name={selLine ? '長さ（cm）' : '幅（cm）'} value={(selEnvNow ?? selEnv).w} pending={pendingNum} testid="sel-w" disabled={selLocked} onCommit={(v) => typeSize(selEnv.id, 'w', v)} />
            <SelNum key={`h:${selEnv.id}`} label={selLine ? '太さ' : '奥行'} name={selLine ? '太さ（cm）' : '奥行（cm）'} value={(selEnvNow ?? selEnv).h} pending={pendingNum} testid="sel-h" disabled={selLocked} onCommit={(v) => typeSize(selEnv.id, 'h', v)} />
          </div>
          <div className="numrow numrow--one" data-testid="sel-angle-row">
            <span className="numrow__label">傾き(°)</span>
            <SelNum key={`a:${selEnv.id}`} label="角度" name="傾き（度）" value={envAngle(selEnv)} pending={pendingNum} testid="sel-angle" zeroBlank disabled={selLocked} onCommit={(v) => typeAngle({ type: 'env', id: selEnv.id }, v)} />
          </div>
          {selFree && selEnv.kind !== 'image' && (
            <>
              <div className={`numrow${selEnv.kind === 'label' ? ' numrow--one' : ''}`} data-testid="sel-text-row">
                <span className="numrow__label">文字</span>
                {selEnv.kind !== 'label' && (
                  <SelNum key={`ta:${selEnv.id}`} label="向き°" name="文字の向き（度）" value={selEnv.textAngle ?? 0} pending={pendingNum} testid="sel-text-angle" zeroBlank onCommit={(v) => typeText({ type: 'env', id: selEnv.id }, 'angle', v)} />
                )}
                <SelNum key={`ts:${selEnv.id}`} label="大きさ" name="文字の大きさ" value={selEnv.textSize ?? (selEnvFig ? autoText(freeAutoText(selEnvFig, figK)) : 0)} pending={pendingNum} testid="sel-text-size" onCommit={(v) => typeText({ type: 'env', id: selEnv.id }, 'size', v)} />
              </div>
              <div className="nudge" data-testid="text-quick">
                <span className="nudge__label">文字の{selEnv.kind === 'label' ? '' : '向き・'}大きさ（大きさは、{selEnv.textSize === undefined ? (selEnv.kind === 'label' ? '自動＝枠に合わせる' : '自動') : '指定中'}）</span>
                {selEnv.kind !== 'label' && (
                  <>
                    <button onClick={() => setText({ angle: 0 })} data-testid="text-h" aria-label="文字を横書き（0°）にする">横 0°</button>
                    <button onClick={() => setText({ angle: 90 })} data-testid="text-v" aria-label="文字を 90° にする">90°</button>
                    <button onClick={() => setText({ angle: (drawAngle(envAngle(selEnv)) + 360) % 360 })} data-testid="text-along" aria-label="文字を、図形の向きに合わせる">図形に合わせる</button>
                  </>
                )}
                <button onClick={() => setText({ size: null })} disabled={selEnv.textSize === undefined} data-testid="text-auto" aria-label="文字の大きさを、自動に戻す">自動の大きさ</button>
              </div>
            </>
          )}
          <div className="panel__hint" data-testid="sel-num-hint">数値は、「完了」（Enter）か、欄の外を押すと決まります。位置は、左上の角です（図面 {layout.width}×{layout.height}cm の中に収めます）。傾きは、枠の中心を軸に、時計回りの角度です（{selFree ? '0〜359°' : '0〜179°'}）。{selLine ? '図の上では、端の ● をドラッグすると、長さと向きを変えられます。' : '図の上では、右下の ● をドラッグしても、大きさを変えられます。'}{selEnv.kind === 'image' ? '画像は、縦横比を保ちます。' : ''}</div>
          {inZone && (
            <label className="panel__row panel__row--check">
              <input type="checkbox" checked={withContents} data-testid="zone-with-contents" onChange={(e) => { zoneKeep.current = null; setWithContents(e.target.checked); }} />
              中のパーツ・動線も一緒に動かす（いま {inZone.itemIds.length + inZone.envIds.length} 個）
            </label>
          )}
          {nudgePad}
          <div className="nudge" data-testid="sizer">
            <span className="nudge__label">大きさ（{step}cm ずつ。押したままで、続けて変わります）</span>
            <button {...holdBtn((l) => (selLocked ? l : resizeEnv(l, selEnv.id, -step, 0)))} disabled={selLocked} data-testid="size-w-minus" aria-label="幅を狭くする">幅 −</button>
            <button {...holdBtn((l) => (selLocked ? l : resizeEnv(l, selEnv.id, step, 0)))} disabled={selLocked} data-testid="size-w-plus" aria-label="幅を広くする">幅 ＋</button>
            <button {...holdBtn((l) => (selLocked ? l : resizeEnv(l, selEnv.id, 0, -step)))} disabled={selLocked} data-testid="size-h-minus" aria-label="奥行を短くする">奥行 −</button>
            <button {...holdBtn((l) => (selLocked ? l : resizeEnv(l, selEnv.id, 0, step)))} disabled={selLocked} data-testid="size-h-plus" aria-label="奥行を長くする">奥行 ＋</button>
          </div>
          <div className="panel__btns">
            <button onClick={turn45} disabled={selLocked} data-testid="turn-45" aria-label="選んだ周辺環境を 45° 傾ける">⟳ 45°</button>
            {selFree && (
              <>
                <button onClick={() => flip('x')} disabled={!canFlip('x')} data-testid="flip-x" aria-label="左右に反転する">⇋ 左右反転</button>
                <button onClick={() => flip('y')} disabled={!canFlip('y')} data-testid="flip-y" aria-label="上下に反転する">⇅ 上下反転</button>
                <button onClick={() => commit(orderEnv(layout, selEnv.id, 'front'))} disabled={orderEnv(layout, selEnv.id, 'front') === layout} data-testid="order-front" aria-label="図形・テキストの中で、いちばん手前にする">最前面へ</button>
                <button onClick={() => commit(orderEnv(layout, selEnv.id, 'back'))} disabled={orderEnv(layout, selEnv.id, 'back') === layout} data-testid="order-back" aria-label="図形・テキストの中で、いちばん奥にする">最背面へ</button>
              </>
            )}
            <button onClick={duplicate} data-testid="duplicate">複製</button>
            <button onClick={toggleLock} aria-pressed={selLocked} data-testid="sel-lock">{selLocked ? 'ロックを外す' : '位置をロック'}</button>
            <button onClick={() => commit(removeEnv(layout, selEnv.id))} disabled={selLocked}>削除</button>
            <button onClick={clearSel} data-testid="deselect">選択を外す</button>
          </div>
          {selLocked && <div className="panel__hint panel__hint--strong" data-testid="lock-hint">位置をロックしています。動かす・大きさ・傾き・反転・削除は、「ロックを外す」を押してから行えます。</div>}
          {selFree && selEnv.kind !== 'image' && (
            <div className="swatches" role="group" aria-label="色" data-testid="free-tones">
              <span className="swatches__label">色</span>
              {FREE_TONES.map((t) => (
                <button
                  key={t.value} className={`swatches__chip${(selEnv.tone ?? 'gray') === t.value ? ' is-on' : ''}`} style={{ background: t.color }}
                  onClick={() => commit(updateEnv(layout, selEnv.id, { tone: t.value }))} aria-label={`色を${t.label}にする`} aria-pressed={(selEnv.tone ?? 'gray') === t.value} data-testid={`tone-${t.value}`}
                />
              ))}
            </div>
          )}
          {selFree && SHAPE_KINDS.has(selEnv.kind) && (
            <label className="panel__row panel__row--check">
              <input type="checkbox" checked={selEnv.hollow === true} data-testid="free-hollow" onChange={(e) => commit(setEnvFlag(layout, selEnv.id, 'hollow', e.target.checked))} />枠線だけ（中を塗らない）
            </label>
          )}
          {selFree && (
            <label className="panel__row panel__row--check">
              <input type="checkbox" checked={selEnv.back === true} data-testid="free-back" onChange={(e) => commit(setEnvFlag(layout, selEnv.id, 'back', e.target.checked))} />備品の下に置く（下敷き。選んでいない間は、押しても動きません）
            </label>
          )}
          {selFree && mode === 'project' && selEnv.kind !== 'image' && (
            <label className="panel__row panel__row--check">
              <input type="checkbox" checked={selEnv.venue === true} data-testid="free-venue" onChange={(e) => commit(setEnvFlag(layout, selEnv.id, 'venue', e.target.checked))} />会場のもの（会場雛形に保存できるようにする）
            </label>
          )}
          {HAS_SUB.has(selEnv.kind) && (
            <label className="panel__row">補足
              <input value={selEnv.sublabel ?? ''} data-testid="env-sublabel" onChange={(e) => commit(updateEnv(layout, selEnv.id, { sublabel: e.target.value }))} />
            </label>
          )}
          {HAS_TONE.has(selEnv.kind) && (
            <label className="panel__row">色
              <select value={selEnv.tone ?? ''} data-testid="env-tone" onChange={(e) => commit(updateEnv(layout, selEnv.id, { tone: (e.target.value || undefined) as EnvElement['tone'] }))}>
                <option value="">（選択）</option>
                {TONE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
          )}
          {HAS_DIR.has(selEnv.kind) && (
            <label className="panel__row">矢印
              <select value={selEnv.dir ?? (selEnv.kind === 'flow' ? 'right' : 'left')} data-testid="env-dir" onChange={(e) => commit(updateEnv(layout, selEnv.id, { dir: e.target.value as EnvElement['dir'] }))}>
                {DIR_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
          )}
          {mode === 'project' && (
            <div className="panel__hint" data-testid="env-scope-hint">
              {selFree ? '図形・線・テキスト・画像は、個数・収支には入りません。' : ''}
              {isEventEl(selEnv)
                ? 'この案件だけのものです（会場雛形には保存されず、雛形を読み込み直しても残ります）。'
                : '会場のものです。ここで変えても、変わるのは、この案件の図だけです（会場マスタは、「この周辺環境を会場雛形として保存」を押すまで変わりません。「会場雛形を読み込み直す」と、会場マスタの内容に戻ります）。'}
            </div>
          )}
        </>
      ) : (
        <>
          {/* 広い画面では、「これを選ぶ」を、この欄に出す（狭い画面では、画面の下の帯に出す） */}
          {offerEnv && !compact && (
            <div className="panel__btns"><button onClick={takeOffer} data-testid="offer-select">{envName(offerEnv)}を選ぶ</button></div>
          )}
          <div className="panel__hint">
            {mode === 'template'
              ? '図の上のものを押すと選べます（指では、選んでから動かします）。右下の ● をドラッグすると、大きさを変えられます。'
              : layer === 'parts'
                ? '図の上のものを押すと選べます（備品・図形・テキストは、そのままドラッグで移動）。会場区画・通路・区画は、何も選んでいないときに押すと、「選ぶ」ボタンが出ます（「周辺環境（雛形）」でも選べます）。図形・線・テキスト・画像は、図の上の「＋ 図形」から足せます。表示名の改行は「｜」。'
                : '図の上のものを押すと選べます（会場区画・通路・区画・備品も）。指では、選んでから動かします。右下の ● で、大きさを変えられます。'}
          </div>
        </>
      )}
    </div>
  );

  // ── 選んだものへの操作を、画面の下に固定して出す（狭い画面。Version 6.4・Issue #107） ──
  // 図を見たまま、回転・複製・削除・微調整ができるように（「選択中」の欄は、図の下にあり、iPhone では、図と同時に見えない）。
  // 置くのは、ボタンだけ（入力欄は、置かない。iPhone では、画面に固定した入力欄は、キーボードに隠れる）。数値・名前は、「数値・名前」で、図の下の「選択中」の欄へ送る
  const barName = selItem
    ? selMany && sel?.type === 'item' ? `パーツ ${sel.ids.length} 台を選択中${selLocked ? '（ロックを含む）' : ''}`
    : `${selLocked ? '🔒 ' : ''}` + (selGroup ? `グループ: ${selGroup.name}` : partTypes.find((t) => t.id === selItem.partTypeId)?.name ?? '（削除済みの種別）')
    : selEnv ? `${selLocked ? '🔒 ' : ''}${envName(selEnv)}` : '';
  const toSelPanel = () => {
    // 全画面編集（Version 7.5）: 「選択中」の欄を、図に重ねて開く（図の表示は、動かさない）
    if (fs) { setFsSheet('detail'); return; }
    const el = canvasRef.current?.parentElement?.querySelector('.panel--sel');
    if (!el) return;
    window.scrollTo(window.scrollX, el.getBoundingClientRect().top + window.scrollY - stickyBottom() - 6);
  };
  /** 帯に出す「販促物」のボタン（案件の図で、控えのあるパーツ・バナーや POP を選んでいるとき） */
  const barPromo = (() => {
    if (mode !== 'project' || !selItem) return null;
    const promo = promoOf(selItem);
    if (!promo && !isPromoCategory(partTypes.find((t) => t.id === selItem.partTypeId)?.category)) return null;
    return { promo, thumb: promo?.img ? promoCache.current[promo.img] : undefined };
  })();
  const toPromo = () => {
    if (!selItem) return;
    setPromoOpen({ id: selItem.id, open: true });
    toSelPanel();
  };
  const canLock = !!sel && sel.type !== 'bg';
  const lockBtn = (
    <button onClick={toggleLock} disabled={!canLock} className={`selbar__pick${selLocked ? ' is-on' : ''}`} aria-pressed={selLocked} data-testid="bar-lock" aria-label={selLocked ? '位置のロックを外す' : '位置をロックする（なぞっても、動かないようにする）'}>{selLocked ? <>ロック<wbr />解除</> : 'ロック'}</button>
  );
  const multiBtn = mode === 'project' ? (
    <button onClick={toggleMulti} className={`selbar__pick${multi ? ' is-on' : ''}`} aria-pressed={multi} data-testid="bar-multi" aria-label={multi ? '複数選択をやめる' : '複数選択（備品を、続けて選ぶ）'}>複数選択</button>
  ) : null;
  const pickBtns = multi ? (
    <>
      {selItem && <button className="selbar__pick" onClick={() => selectAll(true)} data-testid="bar-same" aria-label="選んでいるものと、同じ種類の備品を、すべて選ぶ">同じ種類</button>}
      <button className="selbar__pick" onClick={() => selectAll(false)} data-testid="bar-all" aria-label="備品を、すべて選ぶ（ロックしたものは、除く）">すべて</button>
    </>
  ) : null;
  // 全画面編集（Version 7.5）の間は、下（横向きでは、右）の帯の中に出す（図の欄の大きさは、選ぶ・外すで、変わらない）
  const selBar = (compact || fs) && sel && (selItem || selEnv) ? (
    <div className="selbar" data-testid="selbar" role="toolbar" aria-label="選んだものへの操作">
      <span className="selbar__name" data-testid="selbar-name">{barName}</span>
      <div className="selbar__btns">
        {/* 販促物（Version 7.1）: 控えのあるパーツ・バナーや POP を選んだとき。画像があれば、小さく見せる。押すと、図の下の「販促物」の欄へ送る（内容・大きい画像・原本の場所） */}
        {barPromo && !selMany && (
          <button onClick={toPromo} className={barPromo.thumb ? 'selbar__promo' : undefined} data-testid="bar-promo" aria-label={barPromo.promo ? `販促物「${promoTitle(barPromo.promo)}」の欄へ` : '販促物の欄へ（未設定）'}>
            {barPromo.thumb && <img src={barPromo.thumb.src} alt="" />}販促物
          </button>
        )}
        {selItem && sel.type === 'item' && (
          selGroup || selMany
            ? <button onClick={() => commit(rotateItems(layout, sel.ids, partTypes))} disabled={selLocked || !canRotateGroup} data-testid="bar-rotate" aria-label={selMany ? '選んだものを、まとめて 90° 回す' : '選んだグループを 90° 回す'}>⟳ 回転</button>
            : <button onClick={() => commit(rotateItem(layout, selItem.id, partTypes))} disabled={selLocked} data-testid="bar-rotate" aria-label="選んだパーツを 90° 回す">⟳ 回転</button>
        )}
        <button onClick={turn45} disabled={selLocked} data-testid="bar-turn45" aria-label="選んだものを 45° 傾ける">45°</button>
        <button onClick={duplicate} data-testid="bar-duplicate" aria-label="選んだものを、もう 1 つ作る">複製</button>
        {/* 選択枠のとおりに消す（グループを選んでいれば、グループごと。Delete キーと同じ。1 台だけ消すのは、「選択中」の欄の「この 1 台を削除」） */}
        <button onClick={() => { if (sel.type !== 'bg') commit(sel.type === 'item' ? removeItems(layout, sel.ids) : removeEnv(layout, sel.id)); }} disabled={selLocked} data-testid="bar-delete" aria-label={selMany ? '選んだものを、まとめて消す' : selGroup ? '選んだグループを消す' : '選んだものを消す'}>{selMany ? <>まとめて<wbr />削除</> : selGroup ? <>グループ<wbr />削除</> : '削除'}</button>
        <span className="selbar__sep" aria-hidden="true" />
        <button {...nudgeBtn(-1, 0)} disabled={selLocked} data-testid="bar-left" aria-label={`${step}cm 左へ`}>←</button>
        <button {...nudgeBtn(0, -1)} disabled={selLocked} data-testid="bar-up" aria-label={`${step}cm 上へ`}>↑</button>
        <button {...nudgeBtn(0, 1)} disabled={selLocked} data-testid="bar-down" aria-label={`${step}cm 下へ`}>↓</button>
        <button {...nudgeBtn(1, 0)} disabled={selLocked} data-testid="bar-right" aria-label={`${step}cm 右へ`}>→</button>
        {/* 位置のロック・複数選択（Version 7.5） */}
        <span className="selbar__sep selbar__pick" aria-hidden="true" />
        {lockBtn}
        {selItem && multiBtn}
        {pickBtns}
        {/* 反転（Version 6.6）: 回転・複製・削除・微調整より、使う回数が少ないので、その後ろ（帯を、横に送った先）に置く。回転・複製・削除は、送らなくても押せるまま */}
        {(selItem || selFree) && (
          <>
            <span className="selbar__sep" aria-hidden="true" />
            <button className="selbar__late" onClick={() => flip('x')} disabled={!canFlip('x')} data-testid="bar-flip-x" aria-label="選んだものを、左右に反転する">左右反転</button>
            <button className="selbar__late" onClick={() => flip('y')} disabled={!canFlip('y')} data-testid="bar-flip-y" aria-label="選んだものを、上下に反転する">上下反転</button>
          </>
        )}
        <span className="selbar__sep" aria-hidden="true" />
        <button onClick={toSelPanel} data-testid="bar-detail" aria-label={selMany ? 'そろえる・等間隔の欄へ' : '数値・名前の欄へ'}>{selMany ? '整列' : <>数値・<wbr />名前</>}</button>
        <button onClick={clearSel} data-testid="bar-close" aria-label="選ぶのをやめる">✕</button>
      </div>
    </div>
  ) : null;
  // 複数選択を入れていて、まだ何も選んでいない間の帯（選び方を伝える。やめられる）
  const multiBar = (compact || fs) && multi && !sel ? (
    <div className="selbar selbar--offer" data-testid="multibar" role="group" aria-label="複数選択">
      <span className="selbar__name" data-testid="multibar-name">複数選択: 選ぶ備品を、順に押してください</span>
      <div className="selbar__btns">
        <button onClick={() => selectAll(false)} data-testid="bar-all" aria-label="備品を、すべて選ぶ（ロックしたものは、除く）">すべて</button>
        <button onClick={() => setMulti(false)} data-testid="bar-multi" aria-pressed="true" aria-label="複数選択をやめる">やめる</button>
      </div>
    </div>
  ) : null;
  // 会場図の位置合わせの帯（狭い画面）。図を見たまま、固定する・大きさ・向き・微調整ができるように。縮尺合わせの間は、次に押すものを伝える
  const bgBar = (compact || fs) && adjusting && bg ? (calib ? (
    <div className="selbar selbar--offer" data-testid="bgbar" role="group" aria-label="会場図の縮尺合わせ">
      <span className="selbar__name" data-testid="bgbar-name">{calib.length === 0 ? '縮尺合わせ: 1 点目を押す' : calib.length === 1 ? '縮尺合わせ: 2 点目を押す' : '縮尺合わせ: 長さを入力'}</span>
      <div className="selbar__btns">
        <button onClick={() => setCalib(null)} data-testid="bar-calib-cancel" aria-label="縮尺合わせをやめる">やめる</button>
      </div>
    </div>
  ) : (
    <div className="selbar" data-testid="bgbar" role="toolbar" aria-label="会場図の位置合わせ">
      <span className="selbar__name" data-testid="bgbar-name">会場図</span>
      <div className="selbar__btns">
        <button className="primary" onClick={lockBg} data-testid="bar-bg-lock" aria-label="会場図を固定する（位置合わせを終える）">固定する</button>
        <button onClick={() => commit(scaleBg(layout, 1 / BG_ZOOM))} data-testid="bar-bg-smaller" aria-label="会場図を小さくする">縮小</button>
        <button onClick={() => commit(scaleBg(layout, BG_ZOOM))} data-testid="bar-bg-larger" aria-label="会場図を大きくする">拡大</button>
        <button onClick={() => commit(turnBg(layout, 90))} data-testid="bar-bg-turn" aria-label="会場図を 90° 回す">⟳ 90°</button>
        <span className="selbar__sep" aria-hidden="true" />
        <button {...nudgeBtn(-1, 0)} data-testid="bar-left" aria-label={`${step}cm 左へ`}>←</button>
        <button {...nudgeBtn(0, -1)} data-testid="bar-up" aria-label={`${step}cm 上へ`}>↑</button>
        <button {...nudgeBtn(0, 1)} data-testid="bar-down" aria-label={`${step}cm 下へ`}>↓</button>
        <button {...nudgeBtn(1, 0)} data-testid="bar-right" aria-label={`${step}cm 右へ`}>→</button>
        <span className="selbar__sep" aria-hidden="true" />
        <button onClick={toSelPanel} data-testid="bar-bg-detail" aria-label="数値・縮尺合わせの欄へ">数値・縮尺</button>
      </div>
    </div>
  )) : null;
  // 「これを選ぶ」の帯（狭い画面。何も選んでいないときに、会場区画・通路・区画の上を押した）。選んだものへの操作の帯と、同じ場所に出す
  const offerBar = (compact || fs) && !selBar && !bgBar && offerEnv ? (
    <div className="selbar selbar--offer" data-testid="offerbar" role="group" aria-label="押した所にあるもの">
      <span className="selbar__name" data-testid="offerbar-name">{envName(offerEnv)}</span>
      <div className="selbar__btns">
        <button className="primary" onClick={takeOffer} data-testid="offer-select" aria-label={`${envName(offerEnv)}を選ぶ（動かす・大きさを変える）`}>これを選ぶ</button>
        <button onClick={() => setOffer(null)} data-testid="offer-close" aria-label="選ばずに閉じる">✕</button>
      </div>
    </div>
  ) : null;

  const envCols: Col<EnvElement>[] = [
    { key: 'kind', title: '種別', width: 80, get: (e) => KIND_LABEL[e.kind] },
    { key: 'label', title: '表示名', width: 150, get: (e) => e.label.replace(/\n/g, '｜'), set: (e, v) => ({ ...e, label: v.replace(/｜/g, '\n') }) },
    { key: 'sublabel', title: '補足', width: 150, get: (e) => e.sublabel ?? '', set: (e, v) => ({ ...e, sublabel: v }) },
    { key: 'x', title: 'X', width: 64, type: 'number', get: (e) => e.x, set: (e, v) => ({ ...e, x: n0(v) }) },
    { key: 'y', title: 'Y', width: 64, type: 'number', get: (e) => e.y, set: (e, v) => ({ ...e, y: n0(v) }) },
    { key: 'w', title: '幅', width: 64, type: 'number', get: (e) => e.w, set: (e, v) => ({ ...e, w: n0(v) }), warn: (e) => (e.w <= 0 ? '幅が 0 以下です' : undefined) },
    { key: 'h', title: '奥行', width: 64, type: 'number', get: (e) => e.h, set: (e, v) => ({ ...e, h: n0(v) }), warn: (e) => (e.h <= 0 ? '奥行が 0 以下です' : undefined) },
    // フリーパーツの傾きは、1 回転（0〜359°）。それ以外は、半回転（0〜179°）
    { key: 'angle', title: '傾き°', width: 56, type: 'number', get: (e) => envAngle(e), set: (e, v) => withAngle(e, n0(v), isFreeKind(e.kind) ? 360 : 180) },
    {
      key: 'tone', title: '色', width: 76, type: 'select', get: (e) => e.tone ?? '',
      options: GRID_TONE_OPTIONS,
      // 白・黒・赤は、フリーパーツだけ（それ以外の行で選んでも、変えない）
      set: (e, v) => (!isFreeKind(e.kind) && FREE_ONLY_TONES.some((t) => t.value === v) ? e : { ...e, tone: (v || undefined) as EnvElement['tone'] }),
    },
    {
      key: 'dir', title: '矢印', width: 64, type: 'select', get: (e) => (e.kind === 'entrance' ? e.dir ?? 'left' : e.kind === 'flow' ? e.dir ?? 'right' : ''),
      options: [{ value: 'left', label: '←' }, { value: 'right', label: '→' }, { value: 'up', label: '↑' }, { value: 'down', label: '↓' }],
      set: (e, v) => ({ ...e, dir: (v || undefined) as EnvElement['dir'] }),
    },
  ];

  // ── 全画面編集（Version 7.5）: 上の帯（横向きでは、左）・下の帯（横向きでは、右）・図に重ねて開く欄 ──
  // 上の帯: 終了・保存の状態・元に戻す・全体・選択へ（いつも押せる）。下の帯: 左端に「＋ 追加」（いつも押せる）。その右は、選んだものへの操作
  // （通常の画面の帯と、同じもの）。何も選んでいなければ、複数選択・吸着・使い方。帯の大きさは、いつも同じ（図の欄の大きさ＝図の表示が、選ぶ・外すで、動かない）
  const fsCtx = selBar ?? bgBar ?? offerBar ?? multiBar;
  const fsTop = fs ? (
    <div className="fsbar fsbar--top" data-testid="fs-top" role="toolbar" aria-label="全画面編集">
      <button onClick={leaveFs} data-testid="fs-exit" aria-label="全画面編集を終了する（通常の画面に戻る）">✕ 終了</button>
      {sync && <span className={`fsbar__sync fsbar__sync--${sync.tone}`} title={sync.label} data-testid="fs-sync">{sync.short}</span>}
      <span className="fsbar__spacer" />
      <button onClick={undo} disabled={busy || history.current.length === 0} data-testid="fs-undo" aria-label="元に戻す（直前の配置の変更を取り消す）">↩ 戻す</button>
      <button onClick={() => changeView(null)} disabled={!view} data-testid="fs-fit" aria-label="図面の全体を表示する">全体</button>
      <button onClick={() => selBox && changeView(fitTo(full, selBox))} disabled={!selBox} data-testid="fs-zoom-sel" aria-label="選んでいるものを、拡大して表示する">選択へ</button>
    </div>
  ) : null;
  const fsBottom = fs ? (
    <div className={`fsbar fsbar--bottom${fsCtx ? ' fsbar--ctx' : ''}`} data-testid="fs-bottom">
      <button className="primary fsbar__add" onClick={() => { setItemForm(false); setFsSheet(fsSheet === 'add' ? null : 'add'); }} aria-expanded={fsSheet === 'add'} data-testid="fs-add" aria-label="備品・区画・図形・新しいアイテムを追加">＋<span className="fsbar__addtext"> 追加</span></button>
      {fsCtx ?? (
        <div className="fsbar__idle" data-testid="fs-idle" role="toolbar" aria-label="選び方・吸着">
          {multiBtn}
          <label className="fsbar__snap">吸着
            <select value={grid} onChange={(e) => setGrid(Number(e.target.value))} data-testid="fs-snap" aria-label="吸着（動かすときの刻み）">
              <option value={0}>なし</option><option value={5}>5cm</option><option value={10}>10cm</option><option value={50}>50cm</option>
            </select>
          </label>
          <span className="fsbar__hint" data-testid="fs-hint">2 本の指で、拡大・移動</span>
        </div>
      )}
    </div>
  ) : null;
  const fsSheets = fs && fsSheet ? (
    <div className={`fssheet fssheet--${fsSheet}`} data-testid={`fs-sheet-${fsSheet}`} role="dialog" aria-label={fsSheet === 'add' ? '追加するものを選ぶ' : '選んでいるものの数値・名前'}>
      <div className="fssheet__head">
        <b>{fsSheet === 'add' ? (itemForm ? '新しいアイテムを登録して追加' : '追加するものを選ぶ') : '数値・名前・並べ方'}</b>
        <button onClick={closeSheet} data-testid="fs-sheet-close" aria-label="この欄を閉じる（図は、そのまま）">閉じる</button>
      </div>
      <div className="fssheet__body">
        {fsSheet === 'detail' ? selPanel
          : mode === 'project' && itemForm && onAddPartTypes
            ? <ItemForm names={partTypes.map((t) => t.name)} onSubmit={registerItem} onClose={() => setItemForm(false)} />
            : quickAdd}
      </div>
    </div>
  ) : null;

  return (
    <div className={`editor${fs ? ' is-full' : ''}${!fs && (selBar || bgBar || offerBar || multiBar) ? ' editor--bar' : ''}`} tabIndex={0} onKeyDown={onKey} data-fs={fs ? '1' : undefined}>
      {/* スマホの幅の、案件のレイアウトの画面では、閉じておける（案件の見出しの「出力・設定」で開け閉めする。Version 7.2）。
          開いたときは、見出しのすぐ下に、図の上に重ねて出す（.toolwrap＝高さ 0 の入れ物を、見出しの下に固定して、中身を下へはみ出させる。図を、押し下げない）。
          2 つのまとまり（編集の設定・出力）は、広い画面では、これまでどおり 1 行に並ぶ（まとまりの箱は、並びに関わらない）。スマホの幅では、出力を先に、1 まとまりずつ並べる */}
      <div className="toolwrap" style={toolsOpen && toolsTop !== undefined ? { top: toolsTop } : undefined}>
      <div className={`toolbar${toolsOpen === false ? ' is-closed' : ''}`} ref={barRef} data-testid="toolbar">
        <div className="toolbar__group">
          {mode === 'project' && (
            <div className="seg">
              <button className={layer === 'parts' ? 'is-on' : ''} onClick={() => { setLayer('parts'); setSel(null); }}>パーツ配置</button>
              <button className={layer === 'env' ? 'is-on' : ''} onClick={() => { setLayer('env'); setSel(null); }}>周辺環境（雛形）</button>
            </div>
          )}
          <label className="toolbar__item">吸着
            <select value={grid} onChange={(e) => setGrid(Number(e.target.value))}>
              <option value={0}>なし</option><option value={5}>5cm</option><option value={10}>10cm</option><option value={50}>50cm</option>
            </select>
          </label>
          <button onClick={undo} disabled={history.current.length === 0} title="Ctrl+Z">↩ 元に戻す</button>
        </div>
        <span className="toolbar__spacer" />
        {mode === 'project' && (
          <div className="toolbar__group toolbar__group--out">
            <span className="toolbar__ver" data-testid="version-state" data-status={state.status}>
              現在の版 <b>V{state.version}</b>{versionNote()}
            </span>
            <label className="toolbar__item">用紙
              <select value={layout.paper ?? ''} onChange={(e) => setPaper(e.target.value)} disabled={busy} data-testid="paper-select" aria-label="PDF の用紙の向き">
                <option value="">自動</option><option value="landscape">A4 横</option><option value="portrait">A4 縦</option>
              </select>
            </label>
            <button className="primary" onClick={exportPdf} disabled={busy}>{busy ? '出力中…' : `PDF ダウンロード（V${state.version}）`}</button>
            <button onClick={() => exportFigure('png')} disabled={busy} data-testid="export-png">画像（PNG）</button>
          </div>
        )}
      </div>
      {exported && (
        <div className="exported" data-testid="exported">
          <span>保存しました：{exported.name}</span>
          {exported.shareable && <button onClick={share} data-testid="export-share">共有…（写真・ファイルに保存、送信）</button>}
        </div>
      )}
      </div>

      {fsTop}
      <div className="editor__body">
        {/* 全画面編集（Version 7.5）の間は、表・欄を出さない（「選択中」の欄は、図に重ねて開く）。図の欄は、同じ要素のまま（選択・表示・履歴を、持ち越す） */}
        {!fs && (
        <aside className="editor__side">
          {layer === 'parts' ? (
            <>
              <table className="grid">
                <thead><tr><th className="grid__corner" /><th>定型パーツ</th><th style={{ width: 74 }}>サイズ(cm)</th><th style={{ width: 96 }}>個数</th></tr></thead>
                <tbody>
                  {partTypes.map((pt, i) => {
                    const c = counts.get(pt.id) ?? 0;
                    const warn = partWarn(pt.id);
                    return (
                      <tr key={pt.id}>
                        <th className="grid__rownum">{i + 1}</th>
                        <td className="is-ro"><div className="grid__ro">{pt.name}</div></td>
                        <td className="is-ro"><div className="grid__ro" style={{ textAlign: 'right' }}>{pt.widthCm}×{pt.depthCm}</div></td>
                        <td className={warn ? 'is-warn' : ''} title={warn}>
                          <div className="stepper">
                            <button onClick={() => commit(removeLastPart(layout, pt.id))} disabled={c === 0} aria-label={`${pt.name}を減らす`}>−</button>
                            <span data-testid={`count-${pt.id}`}>{c}</span>
                            <button onClick={() => commit(addPart(layout, pt, spawnAt))} aria-label={`${pt.name}を増やす`}>＋</button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <table className="grid" style={{ marginTop: 10 }}>
                <thead><tr><th className="grid__corner" /><th>組み合わせ配置</th><th style={{ width: 74 }}>構成</th><th style={{ width: 96 }} /></tr></thead>
                <tbody>
                  {composites.map((cp, i) => (
                    <tr key={cp.id}>
                      <th className="grid__rownum">{i + 1}</th>
                      <td className="is-ro"><div className="grid__ro">{cp.name}</div></td>
                      <td className="is-ro"><div className="grid__ro" style={{ textAlign: 'right' }}>{cp.members.length}台</div></td>
                      <td><button className="cellbtn cellbtn--wide" onClick={() => commit(addComposite(layout, cp, partTypes, spawnAt))}>＋ 配置</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {/* 販促物の一覧（Version 7.1）: 広い画面では、「選択中」の欄の上（行を押して、「選択中」の欄が伸びても、一覧と図が、動かないように）。
                  狭い画面では、「選択中」の欄の下（図のすぐ下は、「選択中」の欄のまま） */}
              {!compact && promoPanel}
              {selPanel}
              {mapPanel}
              {compact && promoPanel}
            </>
          ) : (
            <>
            <div className="panel">
              <div className="panel__title">周辺環境を追加</div>
              <div className="panel__btns">
                {VENUE_KINDS.map((k) => <button key={k.kind} onClick={() => commit(addEnv(layout, k.kind, spawnAt))}>＋ {k.label}</button>)}
              </div>
              {mode === 'project' && (
                <>
                  <div className="panel__title" style={{ marginTop: 8 }}>この案件の区画・動線を追加</div>
                  <div className="panel__btns">
                    {EVENT_KINDS.map((k) => <button key={k.kind} onClick={() => commit(addEnv(layout, k.kind, spawnAt))} data-testid={`add-${k.kind}`}>＋ {k.label}</button>)}
                  </div>
                  <div className="panel__hint">区画・動線は、この案件だけのものです（会場雛形には保存されず、雛形を読み込み直しても残ります）。</div>
                </>
              )}
              {/* 1 文字ごとに反映すると途中の値（1→12→120…）で図面が作り直されて打てないため、Enter か欄を離れた時に確定する */}
              <label className="panel__row">図面サイズ(cm) 幅
                <NumInput value={String(layout.width)} commitOnBlur onValue={(v) => setSize('width', v)} />
              </label>
              <label className="panel__row">図面サイズ(cm) 高さ
                <NumInput value={String(layout.height)} commitOnBlur onValue={(v) => setSize('height', v)} />
              </label>
              {mode === 'project' && (
                <div className="panel__btns">
                  {onReloadTemplate && <button onClick={onReloadTemplate}>会場雛形を読み込み直す</button>}
                  {onSaveAsTemplate && <button onClick={onSaveAsTemplate}>この周辺環境を会場雛形として保存</button>}
                </div>
              )}
              <div className="panel__hint">下の表で名称・位置・サイズを編集できます。図面上でドラッグしても動かせます。上にある行ほど奥に描かれます。</div>
            </div>
            {selPanel}
            {mapPanel}
            </>
          )}

          <div className="panel panel--notes">
            {mode === 'project' && (
              <>
                <div className="panel__title">タイトル下の注記</div>
                <input className="full" value={layout.caption} onChange={(e) => commit({ ...layout, caption: e.target.value })} />
              </>
            )}
            <div className="panel__title" style={mode === 'project' ? { marginTop: 8 } : undefined}>
              {mode === 'project' ? '未確認事項（1行に1項目）' : 'この会場の未確認事項（1行に1項目。新しい案件に引き継がれます）'}
            </div>
            <textarea
              className="full" rows={4} value={layout.notes} placeholder="例: 通路幅の実寸"
              onChange={(e) => commit({ ...layout, notes: e.target.value })}
            />
            <div className="panel__hint" data-testid="notes-hint">
              {mode === 'project' && finish && !shows(finish, 'notes')
                ? '未確認事項は、いまは、図（PDF・画像）に出しません（内部の記録として残ります。出すときは、下の「図に出す項目」で選びます）。タイトル下の注記は、図にそのまま印字されます。'
                : '注記と未確認事項は、図（PDF・画像）にそのまま印字されます。社内だけのメモは書かないでください。'}
            </div>

            <div className="panel__title" style={{ marginTop: 10 }}>{mode === 'project' ? '提出用の体裁' : '寸法の確認状況'}</div>
            {finish ? (
              <div data-testid="finish-panel">
                <label className="panel__row">寸法の確認状況
                  <select value={finish.dimension} data-testid="finish-dimension" onChange={(e) => setFinish({ dimension: e.target.value as DimensionStatus })}>
                    {DIMENSION_STATUSES.map((d) => <option key={d} value={d}>{DIMENSION_LABEL[d]}</option>)}
                  </select>
                </label>
                {finish.dimension !== 'unconfirmed' && (
                  <label className="panel__row">確認の根拠
                    <input value={finish.dimensionNote} maxLength={80} placeholder="例: 12/2 区画図で確認" data-testid="finish-note" onChange={(e) => setFinish({ dimensionNote: e.target.value })} />
                  </label>
                )}
                <div className="panel__hint">
                  {finish.dimension === 'confirmed'
                    ? '確認済みの図には、縮尺（スケールバー）が入ります。区画・什器の寸法が、確認した値になっていることを確かめてください。'
                    : '確認済みにするまで、図の下に、短い注意書き（「※ 配置イメージ（寸法未確認）」など）だけが入り、縮尺は入りません。'}
                </div>
                {mode === 'project' && (
                  <>
                    <div className="checks" role="group" aria-label="図に出す項目" data-testid="finish-show">
                      <span className="checks__label">図に出す項目</span>
                      {FINISH_PARTS.map((part) => (
                        <label key={part} className="checks__item">
                          <input
                            type="checkbox" checked={shows(finish, part)} data-testid={part === 'legend' ? 'finish-legend' : `finish-show-${part}`}
                            onChange={(e) => commit({ ...layout, finish: setShow(finish, part, e.target.checked) })}
                          />{FINISH_PART_LABEL[part]}
                        </label>
                      ))}
                    </div>
                    <div className="panel__hint" data-testid="finish-show-hint">出さない項目のぶんの余白は取らず、図面を、そのぶん大きく出します。凡例・未確認事項は、初めは出しません（内容は、そのまま残ります）。</div>
                    <label className="panel__row">制作表記
                      <input value={finish.credit} maxLength={80} placeholder="空欄＝入れない" data-testid="finish-credit" onChange={(e) => setFinish({ credit: e.target.value })} />
                    </label>
                  </>
                )}
              </div>
            ) : (
              <>
                <div className="panel__btns"><button onClick={enableFinish} data-testid="finish-enable">{mode === 'project' ? '提出用の体裁を有効にする' : '寸法の確認状況を記録する'}</button></div>
                <div className="panel__hint">
                  {mode === 'project'
                    ? '制作表記・寸法の確認状況を図に入れ、図に出す項目（タイトル・会期・作成日・版番号・凡例・未確認事項）を選べるようにします。図が変わるので、出力済みの版は次の版になります。'
                    : '記録すると、この会場で新しく作る案件の図に、寸法の確認状況が引き継がれます。'}
                </div>
              </>
            )}

            {mode === 'project' && (
              <>
                {/* 会場の基本レイアウト（Version 7.3）: この図を、次にこの会場で作る図の「いつもの配置」として、会場に登録する */}
                <div className="panel__title" style={{ marginTop: 10 }}>会場の基本レイアウト</div>
                <div className="panel__btns panel__btns--base">
                  <button onClick={onSaveAsBase} disabled={!onSaveAsBase} data-testid="base-save">この配置を会場の基本レイアウトに登録</button>
                </div>
                <div className="panel__hint" data-testid="base-hint">
                  {!onSaveAsBase
                    ? '会場を選ぶと、登録できます（「基本情報」の「会場」）。'
                    : baseNote
                      ? `登録済みです（${baseNote}）。押すと、いまの配置で置き換えます（置き換える前に、確かめます）。これまでに作った案件は、変わりません。`
                      : 'まだ登録されていません。登録すると、次にこの会場でレイアウトを作るときに、この配置（周辺環境・区画・動線・パーツ）から始められます。案件名・会期・販促物の控えは、入りません。'}
                </div>
              </>
            )}

            <div className="panel__title" style={{ marginTop: 10 }}>ファイルでの受け渡し</div>
            <div className="panel__btns">
              <button onClick={exportFile} data-testid="file-export">{mode === 'project' ? 'レイアウトを書き出す' : '雛形を書き出す'}</button>
              <button onClick={() => fileRef.current?.click()} disabled={busy} data-testid="file-import">{mode === 'project' ? 'レイアウトを読み込む' : '雛形を読み込む'}</button>
              <input ref={fileRef} type="file" accept="application/json,.json" style={{ display: 'none' }} onChange={importFile} data-testid="file-input" />
            </div>
            <div className="panel__hint" data-testid="file-hint">
              {mode === 'project'
                ? 'ファイルには、図に出るもの（配置・表示名・注記・未確認事項・体裁）と、パーツの寸法・区分だけが入ります。この図に会場図（背景の画像）を敷いているときは、その画像と置き方も入ります。パーツマスタの名称・単価・保有数、案件名・会期、会場費・会場のメモ・別名、販促物の控え（名称・版・画像・原本の場所・メモ）は入りません（販促物の控えごと使い回すときは、案件の一覧の「複製」か、「過去の販促物から選ぶ」を使います）。'
                : 'ファイルには、雛形（周辺環境・図面サイズ・未確認事項・寸法の確認状況）と、下の「会場情報」（項目・内容・根拠・出典・確認日）、会場図（背景の画像。あれば）が入ります。会場費・会場のメモ・別名・基本レイアウトは入りません。会場情報の「出典・メモ」も入るので、人に渡すときは、内容を確かめてください。配置（パーツ・区画・動線）のあるレイアウトのファイルを読み込むと、周辺環境は雛形に、配置は、この会場の基本レイアウトに入ります（基本レイアウトが未登録のときだけ）。'}
            </div>
            {mode === 'project' && layout.issued.length > 0 && (
              <div className="panel__hint">出力履歴: {layout.issued.map((v) => `V${v.version}（${v.issuedAt}）`).join('、')}</div>
            )}
          </div>
        </aside>
        )}

        <div className="editor__canvas" ref={canvasRef} style={figW ? ({ '--fig-w': `${figW}px` } as CSSProperties) : undefined} onPointerDownCapture={onCanvasDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          {!fs && layoutWarnings.length > 0 && (
            <ul className="warnlist">{layoutWarnings.map((w, i) => <li key={i} className={`warnlist__${w.severity}`}>⚠ {w.message}</li>)}</ul>
          )}
          {!fs && quickAdd}
          {!fs && mode === 'project' && itemForm && onAddPartTypes && (
            <ItemForm names={partTypes.map((t) => t.name)} onSubmit={registerItem} onClose={() => setItemForm(false)} />
          )}
          {!fs && (
          <div className="zoombar" data-testid="zoombar">
            <button onClick={() => zoom(1 / ZOOM_STEP)} disabled={!view} aria-label="図を縮小">−</button>
            <span className="zoombar__pct" data-testid="zoom-pct">{zoomPercent(view)}%</span>
            <button onClick={() => zoom(ZOOM_STEP)} disabled={(view?.z ?? 1) >= MAX_ZOOM} aria-label="図を拡大">＋</button>
            <button onClick={() => changeView(null)} disabled={!view} data-testid="zoom-reset">全体</button>
            <button onClick={() => selBox && changeView(fitTo(full, selBox))} disabled={!selBox} data-testid="zoom-fit"><span className="zoombar__long">選択を拡大</span><span className="zoombar__short">選択へ</span></button>
            {/* 全画面編集（Version 7.5）: 図を、画面いっぱいに広げて編集する（ワンタップで切り替え。編集内容・選択・「元に戻す」は、そのまま） */}
            <button className="primary zoombar__fs" onClick={enterFs} disabled={busy} data-testid="fs-enter" aria-label="全画面で編集する（図を、画面いっぱいに広げる）">全画面</button>
            <span className="zoombar__hint">{zoomHint}</span>
          </div>
          )}
          <LayoutSvg
            ref={svgRef} model={model} version={state.version}
            stamp={mode === 'project' && (!finish || shows(finish, 'date')) ? `作成日 ${stampDate}` : undefined}
            selectedItemIds={sel?.type === 'item' ? sel.ids : []}
            selectedEnvId={sel?.type === 'env' ? sel.id : null}
            // 1 台だけを選んでいるパーツには、大きさを変えるつまみを出す（その 1 台だけの寸法になる）
            resizeItemId={sel?.type === 'item' && sel.ids.length === 1 && !selLocked ? sel.primary : null}
            images={imgCache.current}
            // 会場図の位置を直している間は、備品・周辺環境を、押せなくする（会場図だけを動かす。縮尺合わせの間は、会場図も押せなくして、押した所を、点として受ける）
            onItemDown={adjusting ? undefined : onItemDown} onEnvDown={adjusting ? undefined : onEnvDown} onBackgroundDown={onBackgroundDown}
            areaLocked={layer === 'parts'} handle={handle} onHandleDown={onHandleDown}
            bgSrc={map?.src} backdrop={backdrop} bgSelected={adjusting && !calib} onBgDown={adjusting && !calib ? onBgDown : undefined} marks={calib ?? undefined}
            gridCm={grid >= 50 ? grid : 0}
            // 全画面編集（Version 7.5）の間は、いつも、見せる範囲を渡す（図面と余白だけを、図の欄いっぱいに描く。出力は、全体の枠を使うので、変わらない）
            view={fs || view ? vb : undefined} bare={fs}
            // 位置をロックしたものに、鍵の印を出す（編集用の表示。出力には入らない）。選んでいるものがロックしてあれば、大きさを変えるつまみは、出さない
            locks={lockList} lockR={svgWidth > 0 ? (vb.w / svgWidth) * (coarse ? 10 : 8) : undefined} noGrip={selLocked}
            // 販促物の一覧を開いている間は、控えのあるパーツに、一覧と同じ番号を出す（編集用の表示。出力には入らない）
            badges={promoBadges} badgeR={svgWidth > 0 ? (vb.w / svgWidth) * 11 : undefined}
          />
          {mode === 'project' && <input ref={promoFileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={addPromoImage} data-testid="promo-input" />}
          {/* 会場図の画像を選ぶ欄（「会場図」の欄・図のそばの「会場図を取り込む」から開く。全画面編集の間も、使えるように、ここに置く） */}
          <input ref={mapFileRef} type="file" accept="image/*,application/pdf,.pdf" style={{ display: 'none' }} onChange={importMap} data-testid="map-input" />
          {/* スマホの幅では、拡大の説明を、図の下に出す（図の上の欄を 1 行にして、「追加」の欄・拡大縮小・図が、1 画面に収まるように。Issue #107） */}
          {!fs && <div className="zoomhint" data-testid="zoom-hint-below">{zoomHint}</div>}
        </div>
      </div>

      {foreignNote && (
        <div className="foreignnote" role="status" data-testid="foreign-note">
          <span>
            ほかの端末（ほかの画面）の変更が届きました。
            {foreignNote.drag && '動かしている途中だった操作を取り消しました（もう一度、動かしてください）。'}
            {foreignNote.history && '届いた変更を消さないよう、「元に戻す」の履歴を消しました（これより前には、戻せません）。'}
          </span>
          <button onClick={() => setForeignNote(null)} data-testid="foreign-note-close">閉じる</button>
        </div>
      )}

      {!fs && selBar}
      {!fs && bgBar}
      {!fs && offerBar}
      {!fs && multiBar}
      {fsBottom}
      {fsSheets}

      {/* ツールバーを閉じている間（スマホの幅の、案件のレイアウトの画面）は、いつも出す（「元に戻す」は、ここだけになる。見えているかの判定を、待たない）。
          新しいアイテムの登録の欄を開いている間は、出さない（欄の入力は、「元に戻す」の対象でなく、欄の文字・ボタンに重なるため） */}
      {!fs && (toolsOpen === false || !barVisible) && !itemForm && (
        <div className="undofab" data-testid="undo-fab">
          <button onClick={undo} disabled={busy || history.current.length === 0} aria-label="元に戻す（直前の配置の変更を取り消す）">↩ 元に戻す</button>
        </div>
      )}

      {layer === 'env' && !fs && (
        <div className="editor__envgrid">
          <Grid
            rows={layout.env} cols={envCols} rowKey={(e) => e.id} deletable
            onChange={(rows) => commit({ ...layout, env: rows })}
            selectedKey={sel?.type === 'env' ? sel.id : undefined}
            onSelect={(e) => setSel({ type: 'env', id: e.id })}
            emptyText="周辺環境がありません。上の「＋」ボタンで追加してください"
          />
        </div>
      )}
    </div>
  );
}
