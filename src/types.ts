// ============================================================
// KitaKita Lab ワークショップ運営プランナー データモデル
// 設計の根拠は docs/02_新アプリ設計書.md を参照。
// 金額は「円」、長さは「cm」、時刻は "HH:MM"、日付は "YYYY-MM-DD"。
// ============================================================

// ── マスタ ──────────────────────────────────────────────────

export interface Staff {
  id: string;
  name: string;
  /** 時給（円） */
  hourlyRate: number;
  /** 1勤務日あたりの交通費（円） */
  transportPerDay: number;
  memo: string;
}

/** コンテンツ1個（参加者1人分）を作るのに必要な材料 */
export interface Material {
  id: string;
  name: string;
  /** 材料1単位の原価（円） */
  unitCost: number;
  /** コンテンツ1個あたりの使用数 */
  qtyPerUnit: number;
}

/** 実施コンテンツ（フラワーボトル等） */
export interface Content {
  id: string;
  name: string;
  /** 参加費（1個あたり・円）。無料イベントは 0 */
  price: number;
  materials: Material[];
  memo: string;
}

export type PartCategory = 'table' | 'chair' | 'banner' | 'pop' | 'display' | 'partition' | 'other';
export type CostUnit = 'event' | 'day';

/** レイアウトに置ける定型パーツ（サイズ固定） */
export interface PartType {
  id: string;
  name: string;
  /** 図面上の短い表示名（番号の前に付く）。空なら name */
  shortName: string;
  category: PartCategory;
  widthCm: number;
  depthCm: number;
  /** true なら図面上で番号を自動採番する（テーブル等） */
  numbered: boolean;
  /** 1個あたりの費用（円）。自前備品は 0 */
  unitCost: number;
  /** 費用の単位。event=1案件あたり / day=1日あたり */
  costUnit: CostUnit;
  /** 保有数。0 は「管理しない」。超過すると警告のみ（禁止しない） */
  stockQty: number;
  /**
   * 椅子の役割（区分が「椅子」のときだけ意味がある）。work＝制作席（参加者が座って作る席）／other＝それ以外（商談席・待合など）。
   * 未設定は work として読む（この項目が無かった頃のデータの席数が、黙って変わらないようにするため）。
   */
  seatRole?: SeatRole;
  // ── 以下は Version 7.4 で追加（特殊什器・装飾など。どれも任意。無ければ、これまでと同じ） ──
  /** 形。無ければ、四角形（角の丸みは、区分で決まる）。ellipse＝円・楕円（幅と奥行が同じなら、円） */
  shape?: PartShape;
  /** 色。無ければ、区分の色 */
  tone?: Tone;
  /** 図に描く絵（アプリに入っている、軽い絵。components/partIcons.tsx）。無ければ、描かない */
  icon?: PartIcon;
  /** 高さ（cm。控え。図には出ない） */
  heightCm?: number;
  /** 設置区分。無ければ、床置き。卓上・吊り下げのものは、床置きのものより手前に描き、重なりの警告に数えない */
  mount?: PartMount;
  /** 電源が要る（控え） */
  power?: true;
  /** 手配元（控え。例: 自社・レンタル・会場） */
  source?: string;
  /** 備品の集計（試算の「備品」の明細）に入れない。無ければ、入れる（これまでと同じ）。単価のあるパーツを外すと、そのぶんの備品費も、入らなくなる */
  noTally?: true;
  /** 設置メモ（控え。図には出ない） */
  memo?: string;
}
export type SeatRole = 'work' | 'other';
export type PartShape = 'ellipse';
/** 設置区分（Version 7.4）: table＝卓上（テーブルの上に置く）／hang＝吊り下げ。床置きは、項目を持たない */
export type PartMount = 'table' | 'hang';
/** パーツに描く絵（Version 7.4）。値は、保存するので、変えない（足すだけ） */
export type PartIcon = 'snowman' | 'tree' | 'arch' | 'heart' | 'balloon' | 'star' | 'flower' | 'gift' | 'sign' | 'curtain' | 'box' | 'light';

/** 複数パーツの組み合わせ（L字など）。置くと1グループとして扱う */
export interface CompositeMember {
  partTypeId: string;
  dx: number;
  dy: number;
  rot: Rot;
}
export interface Composite {
  id: string;
  name: string;
  members: CompositeMember[];
}

// ── レイアウト ──────────────────────────────────────────────

export type Rot = 0 | 90;

/** 周辺環境（雛形）の要素種別 */
export type EnvKind =
  | 'booth'     // 会場（ブース）区画
  | 'passage'   // 通路
  | 'shop'      // 周辺店舗・施設
  | 'wall'      // 壁
  | 'entrance'  // 入口（帯＋矢印＋ラベル）
  | 'stairs'    // 階段
  | 'text'      // 注記テキスト
  // ── ここから下は Version 6 で追加 ──
  | 'zone'      // コンテンツの区画（案件ごと。会場の雛形には保存しない）
  | 'flow'      // 参加者の動線（矢印。案件ごと。会場の雛形には保存しない）
  | 'pillar'    // 柱（会場のもの）
  | 'power'     // 電源（会場のもの）
  | 'nogo'      // 設置不可範囲（会場のもの）
  // ── ここから下は Version 6.6 で追加（フリーパーツ。自由に置く図形・線・文字・画像。個数・備品費・収支には、入らない） ──
  | 'rect'      // 四角形
  | 'round'     // 角丸四角形
  | 'ellipse'   // 円・楕円
  | 'triangle'  // 三角形（二等辺。傾きが 0 のとき、頂点が上）
  | 'line'      // 線（幅＝長さ、奥行＝太さ）
  | 'arrow'     // 矢印（傾きが 0 のとき、右向き）
  | 'label'     // テキスト（文字だけ）
  | 'image';    // 画像（画像そのものは、案件の images に持つ）

/** 色。white・black・red は、Version 6.6 で追加（フリーパーツだけに使う。それまでの種別には、出さない） */
export type Tone = 'gray' | 'purple' | 'green' | 'orange' | 'blue' | 'pink' | 'yellow' | 'white' | 'black' | 'red';
export type Dir = 'up' | 'down' | 'left' | 'right';

export interface EnvElement {
  id: string;
  kind: EnvKind;
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  sublabel?: string;
  tone?: Tone;
  /** entrance の矢印の向き（人が入ってくる方向）。flow では、動線の進む向き */
  dir?: Dir;
  /**
   * 傾き（度。時計回り。枠の中心を軸に回す）。Version 6.5 で追加。0 以上 180 未満（0 のときは、項目そのものを持たない）。
   * 180° 回した形は、枠としては同じなので、半回転の範囲だけを持つ（矢印の向きは dir で決める。文字が、逆さまにならない）。
   * フリーパーツ（Version 6.6）は、0 以上 360 未満（三角形・矢印・画像は、180° 回すと、別の形になるため）
   */
  angle?: number;
  // ── 以下は Version 6.6 で追加（フリーパーツだけが使う。どれも任意。それまでの種別には、付けない） ──
  /** 文字の向き（度。時計回り。図の上での向き。パーツの傾きとは、別に決める）。0 のときは、項目を持たない */
  textAngle?: number;
  /** 文字の大きさ（図の文字の基準での大きさ。無ければ、枠に合わせて自動） */
  textSize?: number;
  /** 枠線だけ（塗らない） */
  hollow?: true;
  /** 備品の下に描く（無ければ、備品の上に描く） */
  back?: true;
  /** 会場のもの（会場の雛形に保存する）。無ければ、案件ごとのもの（雛形には保存せず、雛形を読み込み直しても残す） */
  venue?: true;
  /** 画像の番号（案件の images の見出し）。image だけ */
  img?: string;
  /** 左右・上下の反転（image だけ。ほかの図形は、傾きで表す） */
  flipX?: true;
  flipY?: true;
  /**
   * 位置のロック（Version 7.5。任意。無ければ、ロックしていない）。ロックしたものは、図の上でなぞっても動かず、大きさ・傾き・反転・削除も、解除するまでできない。
   * 図（PDF・画像）・版・個数・収支には、関係しない（編集のための印）。レイアウトのファイルには、入れない
   */
  lock?: true;
}

/** レイアウトに置く画像 1 枚。取り込むときに、小さくして（長辺・容量に上限）、JPEG にしたもの */
export interface PartImage {
  /** 画像（data:image/jpeg;base64,… か png） */
  src: string;
  /** 画像の画素数（縦横比を出すのに使う） */
  w: number;
  h: number;
}

export interface PlacedItem {
  id: string;
  partTypeId: string;
  /** 左上座標（cm） */
  x: number;
  y: number;
  rot: Rot;
  /**
   * 傾き（度。時計回り。rot を反映した枠の、中心を軸に回す）。Version 6.5 で追加。0 以上 180 未満（0 のときは、項目そのものを持たない）。
   * 個数・備品費・席数には、関係しない（図の上の向きだけ）
   */
  angle?: number;
  /** 組み合わせ配置のグループ。同じ groupId は一緒に動く */
  groupId?: string;
  /** 手入力ラベル。空なら自動採番ラベル */
  label?: string;
  // ── 以下は Version 6.6 で追加（どれも任意。無ければ、これまでと同じ） ──
  /**
   * この 1 台だけの寸法（cm。rot を反映する前の、幅・奥行）。無ければ、パーツマスタの寸法（マスタの寸法を直せば、一緒に変わる）。
   * ここで変えても、パーツマスタ・ほかの案件には、影響しない。個数・備品費・席数にも、関係しない
   */
  w?: number;
  h?: number;
  /** 文字の向き（度。時計回り。図の上での向き。パーツの傾きとは、別に決める）。無ければ 0＝横書き */
  textAngle?: number;
  /** 文字の大きさ（図の文字の基準での大きさ。無ければ、枠に合わせて自動） */
  textSize?: number;
  // ── 以下は Version 7.1 で追加（任意。無ければ、これまでと同じ） ──
  /**
   * このパーツ（POP・バナーなど）に掲げる販促物の控え。個数・備品費・席数には、関係しない。図（PDF・画像）にも、出さない。
   * 案件の図の中に、写しとして持つ（販促物の一覧のような、別の正本は持たない）。あとで販促物を作り直しても、この案件の記録は変わらない
   */
  promo?: Promo;
  // ── 以下は Version 7.4 で追加（任意。無ければ、これまでと同じ） ──
  /**
   * 重なり順（大きいものが、手前）。「最前面へ・最背面へ」で決めたものだけが持つ。無ければ、設置区分で決まる（床置き 0・卓上 1・吊り下げ 2）。
   * 同じ値どうしは、並び順（後ろのものが、手前）。番号（T1・T2…）・個数・備品費・席数には、関係しない（番号は、並び順のまま）
   */
  z?: number;
  // ── 以下は Version 7.5 で追加（任意。無ければ、これまでと同じ） ──
  /**
   * 位置のロック（周辺環境の lock と同じ）。グループは、まとまりごとにロックする（1 台でもロックしてあれば、まとまりごと動かない）。
   * 図（PDF・画像）・版・番号・個数・備品費・席数には、関係しない。レイアウトのファイルには、入れない。複製したものは、ロックなしで始まる
   */
  lock?: true;
}

/**
 * 販促物の控え（Version 7.1）。どの項目も、無ければ持たない。原本（印刷用のデータ）は、アプリに入れず、場所（url）だけを持つ
 */
export interface Promo {
  /** 名称（例: 体験メニュー A1 ポスター） */
  name?: string;
  /** 版（例: v2・2026 冬） */
  ver?: string;
  /** 印刷サイズ（例: A1・W600×H1800mm） */
  size?: string;
  /** 印刷用の原本の場所（https:// で始まる場所）。開くための場所だけを持つ（原本そのものは、入れない） */
  url?: string;
  /** 設置メモ（例: 入口の右・目線の高さ） */
  memo?: string;
  /** プレビュー画像（小さくしたもの）の番号。案件の promoImages の見出し */
  img?: string;
}

export interface LayoutGroup {
  id: string;
  /** 表示名（例: L字）。図面では「L字①」のように番号が付く */
  name: string;
}

/** 版の発行記録（PDF出力時に追加） */
export interface IssuedVersion {
  version: number;
  issuedAt: string;
  /**
   * 出力したときの「図に描かれる内容」の指紋（区分ごと。domain/figure.ts）。
   * いまの図の指紋と比べて、出力後に図が変わったかどうか・何が変わったかを判定する。
   * この項目が無い記録は、指紋を記録する前の版（Version 2 まで）で出力したもの。
   */
  fp?: Record<string, string>;
}

export interface Layout {
  /** 図面全体のサイズ（cm） */
  width: number;
  height: number;
  env: EnvElement[];
  items: PlacedItem[];
  groups: LayoutGroup[];
  /** 現在の作業版。PDF出力済みの版を編集すると自動で +1 される */
  version: number;
  issued: IssuedVersion[];
  /** タイトル直下の一行注記（例: 配置確認用・縮尺なし） */
  caption: string;
  /** 未確認事項（1行1項目） */
  notes: string;
  /**
   * 提出用の体裁（凡例・制作表記・寸法の確認状況）。Version 6 で追加。
   * この項目が無いレイアウト（それまでに作った案件）は、従来の図のまま描く＝既存の図と版を変えない。
   */
  finish?: Finish;
  /**
   * 会場図（背景に敷く画像）の、このレイアウトでの置き方。Version 6.5 で追加。
   * 画像そのものは、会場マスタの行（Venue.map）に 1 枚だけ持つ（レイアウトには入れない。図は、全体で 1 つの項目として保存・送信するので、
   * 画像を入れると、配置を 1 つ動かすたびに、画像ごと送ることになる）。この項目が無いレイアウトには、会場図を出さない。
   */
  bg?: LayoutBg;
  /**
   * PDF の用紙の向き（A4）。Version 6.6 で追加。無ければ、図の縦横から自動で決める（それまでと同じ）。
   * 図そのものは変わらないので、図の指紋・版には、関係しない
   */
  paper?: PaperDir;
}

/** PDF の用紙の向き（A4 縦・A4 横） */
export type PaperDir = 'portrait' | 'landscape';

/**
 * 会場図（背景）の置き方。位置・大きさは、図面の座標（cm）。回転は、枠の中心が軸。
 * 画像の縦横比は、保つ（w・h は、画像の縦横比のまま、拡大・縮小したもの）。
 */
export interface LayoutBg {
  x: number;
  y: number;
  w: number;
  h: number;
  /** 傾き（度。時計回り。0 以上 360 未満。0 のときは、項目を持たない） */
  angle?: number;
  /** 濃さ（0.1〜1。1 が、そのまま） */
  opacity: number;
  /** 表示しない（置き方は残す。出力にも入れない） */
  hidden?: boolean;
  /**
   * 縮尺を合わせた印（実際の長さが分かる 2 点で合わせた・利用者が、合っていると決めた）。値は、合わせたときの画像の要約値（VenueMap.id）。
   * 会場の画像が、別の画像に置き換わると（要約値が変わると）、この印は、無いものとして扱う（前の画像で合わせた縮尺を、次の画像のものと、受け取らないように）。
   * 合わせていない間は、配置イメージとして扱い、出力する図に「縮尺は未確認」と入れる
   */
  scaled?: string;
  /** PDF・画像の出力に、会場図を入れない（画面にだけ出す） */
  noPrint?: boolean;
}

/**
 * 会場図の画像（会場マスタの行に 1 枚）。取り込むときに、小さくして（長辺・容量に上限）、JPEG にしたもの。
 * 共有データでは、会場の 1 件のドキュメントの中に入る（新しい入れ物は作らない。Firestore の 1 件の上限 1MiB に、十分収まる大きさにする）。
 */
export interface VenueMap {
  /** 画像の要約値（図の指紋に入れる。画像そのものは、指紋・図のモデルに入れない） */
  id: string;
  /** 画像（data:image/jpeg;base64,…） */
  src: string;
  /** 画像の画素数（縦横比を出すのに使う） */
  w: number;
  h: number;
}

/** 寸法の確認状況。unconfirmed＝未確認（配置イメージ）／partial＝一部だけ確認／confirmed＝確認済み */
export type DimensionStatus = 'unconfirmed' | 'partial' | 'confirmed';

/** 提出用の体裁（図に出る。内部情報は入れない） */
export interface Finish {
  /** 凡例を入れる */
  legend: boolean;
  /** 制作表記（空なら出さない） */
  credit: string;
  /** 寸法の確認状況。確認済みのときだけ、縮尺（スケールバー）を出す */
  dimension: DimensionStatus;
  /** 確認の根拠（例: 2026-12-02 区画図で確認）。一部確認・確認済みのときに、図に出す */
  dimensionNote: string;
  /**
   * 図に出す・出さない（Version 6.6）。無い項目は、初期設定（タイトル・会期・制作表記・作成日・版番号は出す／凡例・未確認事項は出さない）。
   * 出さないものも、内容は消さない（未確認事項は、内部の記録として残る）。凡例は、ここで決める（上の legend は、古い版のアプリのために、同じ値を書いておく）
   */
  show?: Partial<Record<FinishPart, boolean>>;
}

/** 図に出す・出さないを選べるもの */
export type FinishPart = 'title' | 'period' | 'legend' | 'notes' | 'credit' | 'date' | 'version';

/** 会場情報の根拠。official＝公式情報／photo＝自社で撮った写真／measured＝実測／estimated＝推定／unconfirmed＝未確認 */
export type FactBasis = 'official' | 'photo' | 'measured' | 'estimated' | 'unconfirmed';

/** 会場情報の 1 行（内部の記録。図には出ない） */
export interface VenueFact {
  id: string;
  /** 項目（例: 面積、電源、柱の位置） */
  label: string;
  /** 内容 */
  value: string;
  basis: FactBasis;
  /** 出典・メモ（例: 公式サイトのスペース案内、現地で撮影） */
  source: string;
  /** 確認した日（YYYY-MM-DD。空でもよい） */
  checkedAt: string;
}

export interface Venue {
  id: string;
  name: string;
  /** 会場費の既定値（案件作成時にコピー） */
  feeFixed: number;
  feePerDay: number;
  feeRatePct: number;
  memo: string;
  /** 会場レイアウトの雛形（周辺環境のみ。items は空） */
  template: Layout;
  /**
   * 日報での会場名（別名）。日報の同期で、会場名の表記が違う回答をこの会場のものとして扱うための、明示的な対応づけ。
   * 未設定なら、会場名（name）と一致する回答だけを対象にする。
   */
  reportNames?: string[];
  /** 会場情報（内容と根拠の記録。図には出ない）。Version 6 で追加 */
  facts?: VenueFact[];
  /**
   * 会場図（背景に敷く画像）。Version 6.5 で追加。雛形（template）の外に持つ（雛形は、図として、全体で 1 つの項目で保存・送信するため）。
   * この会場の雛形・この会場の案件のレイアウトで、共通に使う。置き方（位置・大きさ・角度・濃さ）は、レイアウトごと（Layout.bg）
   */
  map?: VenueMap;
  /**
   * 基本レイアウト（Version 7.3 で追加。任意。1 会場に 1 件）。この会場で、いつも使う配置の写し。
   * 雛形（template。会場のものだけ）とは別に持つ: 雛形は、これまでどおり「周辺環境だけ」から作るときに使う
   */
  base?: VenueBase;
}

/**
 * 会場の基本レイアウト（Version 7.3）。案件のレイアウトから「登録」したときの写し（周辺環境・区画・動線・パーツ・注記・体裁）。
 * 登録したあとは、案件とは別のもの: 案件を変えても、これは変わらない。これを登録し直しても、作ってある案件は変わらない。
 * 入れないもの: 案件名・会期・見積書・収支・日報・スタッフ配置・メモ（案件のもの）、販促物の控え（パーツの promo）、版と出力の記録（いつも V1・出力なし）
 */
export interface VenueBase {
  layout: Layout;
  /** 図に置いた画像（フリーパーツの「画像」。番号 → 画像）。図で使っているものだけ */
  images?: Record<string, PartImage>;
  /** 登録した日時（端末の時刻。「2026-12-17 14:05」の形。表示するだけ） */
  savedAt: string;
}

// ── 案件 ────────────────────────────────────────────────────

export type ProjectStatus = '計画中' | '確定' | '実施済' | '中止';

export interface ProjectContent {
  id: string;
  contentId: string;
  /** 期間合計の予定個数（=予定参加人数） */
  plannedCount: number;
  /** 参加費の案件別上書き。null ならコンテンツマスタの値 */
  priceOverride: number | null;
  /** 材料の予備率（%）。材料費 = 個数 × (1+予備率) × 1個原価 */
  sparePct: number;
  /**
   * 上限回転数（制作席 1 席が 1 日に受けられる回数）。任意。空欄（null・未設定・0 以下）なら、席数の過不足を警告しない。
   */
  maxTurns?: number | null;
}

export interface Assignment {
  id: string;
  staffId: string;
  date: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  /** null ならスタッフマスタの時給 */
  rateOverride: number | null;
  /** null ならスタッフマスタの交通費 */
  transportOverride: number | null;
  memo: string;
}

export interface OtherCost {
  id: string;
  name: string;
  amount: number;
}

// ── JCOS 案件の収支（請求と実費を分けて持つ）・日報の同期 ─────────────────
// 計算は domain/jcos.ts、日報の照合と集計は domain/report.ts。設計は docs/02_新アプリ設計書.md「6. Version 4」。

/** JCOS 案件の、日ごとの設定。無い日は「請求する・アルバイト 0 人（未配置）」 */
export interface JcosDay {
  /** false なら、その日は JCOS への請求の対象にしない */
  billed?: boolean;
  /**
   * その日に配置した（稼働した）アルバイトの人数。未設定は 0 人＝未配置（アルバイト代を計上しない）。
   * Version 5.1 より前は、未設定を 1 人として計算していた（オーナーの判断 2026-11-15: 配置した日・人数だけ計上する）。
   */
  partTimers?: number;
  /**
   * 開催していない日（Version 5）。日報に合わせて会期を広げた・離れた開催を 1 つの案件にまとめたときに、回答の無かった日に付く。
   * 請求しない・アルバイト 0 人・予定個数を割り振らない。あとから、その日の回答が日報に入ったら、同期のときに外す。
   * 利用者が、その日の請求・アルバイトの人数を変えたときも、外す（開催した日として扱う）。
   */
  notHeld?: boolean;
}

/**
 * JCOS 案件の収支の条件。金額はすべて「編集できる初期値」で、案件ごとに変えられる。
 * enabled が true の案件だけ、JCOS の収支計算（請求 − 実費 ＝ 粗利）を使う。false・未設定なら従来の汎用の試算。
 */
export interface JcosTerms {
  enabled: boolean;
  /** JCOS への請求（売上）: 人件費 1 日あたり（円） */
  billLaborPerDay: number;
  /** JCOS への請求（売上）: 材料費 1 日あたり（円） */
  billMaterialPerDay: number;
  /** 追加の請求（予備費など。案件によって付く） */
  extraBillings: OtherCost[];
  /** こちらの支払い: アルバイト代 1 人・1 稼働日あたり（円） */
  partTimerPerDay: number;
  /**
   * こちらの支払い: 材料原価 制作物 1 個あたり（円）。この案件の標準（初期値 220 円＝フラワーボトルの初期値）。
   * 内容ごとの原価（unitCosts）を決めていない内容と、内容の分からない個数（手入力の実績など）に使う。
   */
  unitCost: number;
  /**
   * 内容（日報の「イベント内容」・実施コンテンツの名前）ごとの材料原価（円／個。Version 5.1）。キーは、表記をそろえた名前（report.ts の contentKey）。
   * 指定の無い内容は、unitCost（案件の標準）を使う。案件ごとに持つ（あとで原価が変わっても、過去の案件の粗利は変わらない）。
   */
  unitCosts?: Record<string, number>;
  /** 日ごとの例外（日付 "YYYY-MM-DD" → 設定） */
  days: Record<string, JcosDay>;
}

/** 日報（Google フォームの回答が入るスプレッドシート）の場所 */
export interface ReportSource {
  spreadsheetId: string;
  /** タブの ID（URL の gid）。分かっていれば、タブ名より優先して使う */
  gid?: number | null;
}

/** 日報から取り込んだ 1 日分の実績 */
export interface ReportDay {
  date: string;
  /** キットの使用数の合計（＝制作物の実績個数） */
  count: number;
  /** 合計のもとになった回答の数 */
  rows: number;
  /**
   * 合計のもとになった回答の会場名（照合用にそろえた形）。同期のあとで、同じ会場名・重なる会期の案件が増えた・
   * 「この案件の実績にする」の決定が変わった、という場合に、この実績をいまも使ってよいかを確かめ直すために持つ。
   * この項目が無い実績（以前の版で同期したもの）は、案件の会場名すべてを使って確かめる。
   */
  keys?: string[];
  // ── 以下は Version 5 で追加（すべて任意。以前の版で同期した結果には無い） ──
  /** 参加組数の合計（入力のあった回答だけを足したもの）。どの回答も未入力なら、この項目は無い（0 組とはみなさない） */
  groups?: number;
  /** 参加組数が未入力（空欄）だった回答の数（無ければ 0 件） */
  groupsBlank?: number;
  /** 参加人数の合計（入力のあった回答だけ）。どの回答も未入力なら、この項目は無い */
  people?: number;
  /** 参加人数が未入力（空欄）だった回答の数 */
  peopleBlank?: number;
  // ── 以下は Version 5.1 で追加（任意） ──
  /**
   * 「イベント内容」ごとの個数（内容の記載があった回答だけ。内容の名前の順）。内容ごとの材料原価の計算に使う。
   * 記載の無い回答の個数は、ここに入らない（count との差が、内容の分からない個数）。どの回答にも記載が無い日・以前の版で同期した日には、この項目は無い。
   */
  contents?: ReportDayContent[];
}

/** 1 日分の、「イベント内容」1 種類の個数 */
export interface ReportDayContent {
  /** 日報に書かれていた内容（前後の空白を除いたもの。同じ内容の、最初に出てきた書き方） */
  label: string;
  count: number;
}

/** 取り込んだ回答の「イベント内容」ごとの件数と個数（会期の合計。表示用。内容ごとの原価の計算には、日別の ReportDay.contents を使う） */
export interface ReportContentLine {
  /** 日報に書かれていた内容（前後の空白を除いたもの） */
  label: string;
  rows: number;
  count: number;
}

/** 会期のすぐ外にある、この会場の回答（取り込んでいない。会期を広げれば取り込める） */
export interface ReportOutside {
  date: string;
  rows: number;
  /** キットの使用数の合計（読み取れた回答だけ） */
  count: number;
}

/**
 * 取り込まなかった回答の理由。
 * いまの同期が記録するのは 'other-project' だけ。読み取れない回答（開催日・キットの使用数・会場名）があるときは、
 * 一部だけを取り込まずに同期の全体を止めるので、同期の結果には残らない（report.ts の planReportSync）。
 * 'bad-date'・'bad-count'・'no-venue' は、止める方式にする前の版が保存した結果を読むために残している。
 */
export type ReportSkipReason =
  | 'bad-date'        // （以前の版）会場は一致するが、開催日を読み取れない
  | 'bad-count'       // （以前の版）会場と開催日は一致するが、キットの使用数を読み取れない（空欄を含む）
  | 'no-venue'        // （以前の版）開催日は会期内だが、会場名が空欄
  | 'other-project';  // 会場と開催日は一致するが、会期が重なる別の案件の実績として割り当て済み

export interface ReportSkip {
  reason: ReportSkipReason;
  rows: number;
  /** 対象の開催日（読み取れたものだけ。重複なし・日付順） */
  dates: string[];
}

/** 会期が重なる別の案件があり、どちらの実績か決められないため、取り込みを保留した日 */
export interface ReportHeld {
  date: string;
  count: number;
  rows: number;
  /** 重なっている案件の名前 */
  others: string[];
}

/** 開催日は会期内だが、会場名が一致しなかった回答（別名を登録する候補） */
export interface ReportUnmatched {
  /** 日報に書かれていた会場名（前後の空白を除いたもの） */
  venue: string;
  rows: number;
  count: number;
  dates: string[];
}

/**
 * 最後に成功した同期の結果。同期のたびに丸ごと置き換える（足し込まない）ので、何度同期しても二重計上にならず、
 * 日報の修正・削除もそのまま反映される。失敗した同期では書き換えない。
 */
export interface ReportSync {
  /** 同期した日時（ISO 8601） */
  at: string;
  /** 同期したときの会場と会期（あとで会場・会期を変えた場合に、古い実績を使わないための控え） */
  venueId: string;
  startDate: string;
  endDate: string;
  days: ReportDay[];
  /** 日報から読んだ回答の数（見出しを除く） */
  rowsRead: number;
  /** この案件の実績として取り込んだ回答の数 */
  rowsUsed: number;
  /** テスト回答として除いた数 */
  tests: number;
  skipped: ReportSkip[];
  held: ReportHeld[];
  unmatched: ReportUnmatched[];
  // ── 以下は Version 5 で追加（すべて任意） ──
  /** 取り込んだ回答の「イベント内容」ごとの件数と個数 */
  contents?: ReportContentLine[];
  /** 会期のすぐ外にある、この会場の回答（取り込んでいない） */
  outside?: ReportOutside[];
}

// ── 見積書（外部提出用。Version 7） ─────────────────────────────────────
// 内部の収支（汎用の試算・JCOS の収支）とは、別のもの。相手に出す金額だけを持ち、原価・粗利・内部のメモは、持たない。
// 書式・項目・計算は、オーナーが使っている見積書（Excel）に合わせている（オーナーの指示 2026-12-03）。
// 計算は domain/quote.ts、書面の割り付けは domain/quoteDoc.ts。設計は docs/02_新アプリ設計書.md「3.8」。
// コードの上の名前は Quote（calc.ts の Estimate は、内部の試算。取り違えないように、別の名前にしている）。

/** 見積書の明細 1 行。金額（税抜）＝ 数量 × 単価（円未満は四捨五入） */
export interface QuoteLine {
  id: string;
  /** heading ＝ 見出しの行（会期と会場など。数量・単価・金額は、持たない・出さない）。無ければ、ふつうの明細 */
  kind?: 'heading';
  /** 内容 */
  name: string;
  /** 数量（小数も可） */
  qty: number;
  /** 単位（式・名・日・個 など。空でもよい） */
  unit: string;
  /** 単価（税抜・円）。値引きは、マイナスで入れる */
  unitPrice: number;
  /** 税率（%）。10 か 8（8 ＝ 軽減税率。書面の「軽減税率」の欄に「※」が付く） */
  taxPct: number;
}

/**
 * 発行者（自社）の情報。見積書ごとに持つ（出した見積書の内容が、あとから変わらないように）。
 * 新しい見積書には、最後に直した見積書のものを、引き継ぐ（domain/quote.ts の latestIssuer）。アプリ全体の設定の入れ物は、作らない
 */
export interface QuoteIssuer {
  /** 屋号・社名 */
  name: string;
  /** 郵便番号 */
  postal: string;
  /** 住所 */
  address: string;
  tel: string;
  email: string;
}

export interface Quote {
  id: string;
  /** 見積番号（7 桁の通し番号。直せる） */
  no: string;
  /** 見積日（YYYY-MM-DD） */
  date: string;
  /** 取引先（宛先）の名前 */
  toName: string;
  /** 敬称（御中・様。空なら、付けない） */
  toSuffix: string;
  /** 納期（YYYY-MM-DD。空なら、書面の欄は空） */
  delivery: string;
  /** 支払条件 */
  payment: string;
  /** 有効期限（YYYY-MM-DD。空なら、書面の欄は空） */
  validUntil: string;
  lines: QuoteLine[];
  /** 備考（改行できる） */
  note: string;
  issuer: QuoteIssuer;
  /** 最後に直した日時（ミリ秒）。発行者・取引先を引き継ぐ元を決めるのと、「出力のあとで直した」の判定に使う */
  updatedAt: number;
  /** 最後に PDF を出力した日時（ミリ秒。出力していなければ、無い） */
  issuedAt?: number;
  /** 明細の元にした案件（作ったとき・あとから足したとき）。その案件の「見積書」に並べるために持つ。案件を使わずに作ったものには、無い */
  projectIds?: string[];
}

export interface Project {
  id: string;
  /** タイトル先頭に入る名称（例: ikyu） */
  name: string;
  venueId: string;
  startDate: string;
  endDate: string;
  /** スタッフ配置の既定時間 */
  openTime: string;
  closeTime: string;
  status: ProjectStatus;
  memo: string;
  contents: ProjectContent[];
  assignments: Assignment[];
  /** 固定の売上（受託料・出店料収入など） */
  fixedRevenue: number;
  venueFeeFixed: number;
  venueFeePerDay: number;
  /** 売上歩合（%）。対象は参加費売上 */
  venueFeeRatePct: number;
  otherCosts: OtherCost[];
  layout: Layout;
  /**
   * Version 6.6 で追加（任意）。
   * レイアウトに置いた画像（フリーパーツの「画像」）。見出しは、画像の要約値（EnvElement.img が指す）。
   * レイアウト（layout）の外に持つ: レイアウトは、全体で 1 つの項目として保存・送信するので、中に入れると、配置を 1 つ動かすたびに、画像ごと送ることになる。
   * レイアウトで使っていない画像は、レイアウトを変えたときに、ここから外す
   */
  images?: Record<string, PartImage>;
  /**
   * Version 7.1 で追加（任意）。
   * 販促物のプレビュー画像（小さくしたもの。見出しは、画像の要約値。パーツの promo.img が指す）。
   * 図に置く画像（images）とは、別の項目にする: 更新前の画面を開いたままの端末は、図を変えると、images を「図に置いた画像だけ」に整え直すので、
   * 同じ項目に入れると、プレビュー画像が消えてしまう。図で使っていないものは、図を変えたときに、ここから外す
   */
  promoImages?: Record<string, PartImage>;
  updatedAt: number;
  // ── 以下は Version 4 で追加（すべて任意。無ければ従来どおりの汎用の試算） ──
  /** JCOS 案件の収支の条件 */
  jcos?: JcosTerms;
  /** 手入力の実績個数（日付 → 個数）。同じ日に日報の実績があれば、日報を優先する */
  actualsManual?: Record<string, number>;
  /** 日報の場所。同期に成功したときに、使った場所を記録する */
  reportSource?: ReportSource;
  /** 最後に成功した日報の同期の結果 */
  reportSync?: ReportSync;
  /** 会期が重なる別の案件があるときに、「この案件の実績として取り込む」と利用者が決めた日付 */
  reportClaims?: string[];
  // ── 以下は Version 5 で追加（任意） ──
  /**
   * 日報から自動で決めた会期の控え（日報から作った案件・日報に合わせて会期を広げた案件）。
   * いまの会期がこれと同じ間は、日報に連続する日が増えたら、同期のときに会期を自動で伸ばす。
   * 利用者が会期を手で変えると、これと違う値になるので、自動では変えなくなる。
   */
  reportPeriod?: { startDate: string; endDate: string };
  // ── 以下は Version 7 で追加（任意） ──
  /**
   * 見積書（外部提出用）。案件の中に持つ（新しい保存先は、作らない。共有データでは、案件の 1 件のドキュメントの、1 つの項目として送る）。
   * いくつかの案件（会場・会期）をまとめた見積書は、初めに選んだ案件に持つ。案件を使わずに作った見積書は、
   * 見積書の入れ物（domain/quote.ts の isQuoteBox。案件一覧には出さない、特別な案件。ID は、決まった頭 ＋ 乱数）に持つ。
   * 収支の計算（試算・JCOS の収支）には、使わない。この項目が無い案件には、足さない。
   */
  quotes?: Quote[];
}

// ── アプリ全体 ──────────────────────────────────────────────

export interface AppData {
  staff: Staff[];
  venues: Venue[];
  contents: Content[];
  partTypes: PartType[];
  composites: Composite[];
  projects: Project[];
}

export type Severity = 'warn' | 'info';

/** 入力チェック結果。入力は禁止せず、警告として表示する */
export interface Warning {
  severity: Severity;
  /** 対象の場所（例: 'assign:<id>:endTime', 'project:endDate', 'part:<partTypeId>'） */
  target: string;
  message: string;
}
