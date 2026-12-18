// マスタ画面（スタッフ／会場／コンテンツ／パーツ）。すべて表計算風グリッドで直接編集する。
import { ReactNode, useEffect, useRef, useState } from 'react';
import { baseLabel, fitBase, mapFits } from '../domain/base';
import { unitMaterialCost } from '../domain/calc';
import { withMap } from '../domain/figure';
import { FACT_BASES, FACT_BASIS_LABEL, mergeFacts } from '../domain/layoutFile';
import { registeredElsewhere, venueKey, venueKeys } from '../domain/report';
import { looseVenueKey } from '../domain/reportImport';
import { newVenue } from '../domain/seed';
import { PART_CATEGORIES, PART_ICONS, PART_MOUNTS, PART_SIZE_MAX, PART_TONES, isPartIcon, isPartMount, isPartTone } from '../domain/special';
import { genId, yen } from '../domain/util';
import { AppData, Composite, CompositeMember, Content, FactBasis, Material, PartType, Staff, Venue, VenueFact } from '../types';
import Grid, { Col, n0 } from './Grid';
import LayoutEditor from './LayoutEditor';
import LayoutThumb from './LayoutThumb';
import { PHONE, stickyBottom, useMediaQuery } from './useMedia';

interface Props {
  data: AppData;
  setMaster: <K extends Exclude<keyof AppData, 'projects'>>(key: K, items: AppData[K]) => void;
  /** 図（会場の雛形）に、ほかの端末の変更が届いた回数（共有データのときだけ。キーは「venues/{会場の ID}」。LayoutEditor の foreign） */
  foreign?: Record<string, number>;
  /** その会場のレイアウトを、新しく作る（会場の一覧から。Version 6.4・Issue #109）。渡されたときだけ、ボタンを出す */
  onCreateLayout?: (venue: Venue) => void;
  /** 共有データの最新の内容を、受け取れていない（オフラインなど）。この間は、会場のファイルの配置を、基本レイアウトに登録しない（ほかの端末の登録を、確かめずに置き換えないように） */
  baseHold?: boolean;
  /** 保存の状態（Version 7.5。雛形の全画面編集の間、上の帯に出す。App.tsx の、見出しの表示と同じ） */
  sync?: { label: string; short: string; tone: 'shared' | 'local' | 'error' };
}

/** 削除で行が減るとき、使用中なら警告して選ばせる（禁止はしない） */
function confirmRemoval<T extends { id: string }>(prev: T[], next: T[], usedBy: (id: string) => number, what: string, where = '案件'): boolean {
  const ids = new Set(next.map((x) => x.id));
  const removed = prev.filter((x) => !ids.has(x.id));
  const used = removed.reduce((s, x) => s + usedBy(x.id), 0);
  if (used === 0) return true;
  return window.confirm(`⚠ 削除しようとしている${what}は、${where}で ${used} 箇所使われています。\n削除すると該当箇所は「未選択／削除済み」と表示され、試算から外れます。\n\n削除しますか？`);
}

export function StaffMaster({ data, setMaster }: Props) {
  const cols: Col<Staff>[] = [
    { key: 'name', title: '氏名', width: 200, get: (s) => s.name, set: (s, v) => ({ ...s, name: v }), warn: (s) => (!s.name.trim() ? '氏名が未入力です' : undefined) },
    { key: 'hourlyRate', title: '時給(円)', width: 100, type: 'number', get: (s) => s.hourlyRate, set: (s, v) => ({ ...s, hourlyRate: n0(v) }), warn: (s) => (s.hourlyRate <= 0 ? '時給が 0 円以下です（人件費が正しく試算されません）' : undefined) },
    { key: 'transportPerDay', title: '交通費/日(円)', width: 110, type: 'number', get: (s) => s.transportPerDay, set: (s, v) => ({ ...s, transportPerDay: n0(v) }) },
    { key: 'memo', title: 'メモ', width: 320, get: (s) => s.memo, set: (s, v) => ({ ...s, memo: v }) },
  ];
  const used = (id: string) => data.projects.reduce((n, p) => n + p.assignments.filter((a) => a.staffId === id).length, 0);
  return (
    <section>
      <h2>スタッフ<small>案件の「スタッフ配置」で選ぶリストです</small></h2>
      <Grid
        rows={data.staff} cols={cols} rowKey={(s) => s.id} deletable
        onChange={(rows) => { if (confirmRemoval(data.staff, rows, used, 'スタッフ')) setMaster('staff', rows); }}
        onAdd={() => setMaster('staff', [...data.staff, { id: genId(), name: '', hourlyRate: 0, transportPerDay: 0, memo: '' }])}
        addLabel="＋ スタッフを追加"
      />
    </section>
  );
}

/** 会場の表の入れ物。スマホの幅では、たたんでおく（開くと、会場費・別名・メモの編集と、会場の削除ができる） */
function VenueTable({ phone, children }: { phone: boolean; children: ReactNode }) {
  if (!phone) return <>{children}</>;
  return (
    <details className="vdetail" data-testid="venue-table">
      <summary>会場費・日報での別名・メモの編集、会場の削除（表を開く）</summary>
      {children}
    </details>
  );
}

export function VenueMaster({ data, setMaster, foreign, onCreateLayout, baseHold, sync }: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const venue = data.venues.find((v) => v.id === editing);
  // スマホの幅では、会場をカードで並べる（会場名と「雛形を編集」「レイアウトを作る」を、1 枚に。表は、右端のボタンまで横に送る必要があった。Version 6.4・Issue #109）
  const phone = useMediaQuery(PHONE);
  // スマホの幅で「雛形を編集」を押したら、開いた欄の先頭（基本レイアウトの見出し。すぐ下に、雛形の編集）を、画面の上端に合わせる（編集の欄は、一覧の下に開く。開いたことが、分かるように）
  const headRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!editing || typeof window.matchMedia !== 'function' || !window.matchMedia(PHONE).matches) return;
    const el = headRef.current;
    if (!el) return;
    window.scrollTo(window.scrollX, el.getBoundingClientRect().top + window.scrollY - stickyBottom() - 6);
  }, [editing]);
  // 同じ会場を、重複して登録していないか（日報の同期は、会場名か別名で照合するので、同じ名前の会場が 2 件あると、どちらの会場か決まらない）
  const nameWarn = (v: Venue): string | undefined => {
    if (!v.name.trim()) return '会場名が未入力です（案件の会場の欄に、名前の無い会場として出ます）';
    const key = venueKey(v.name);
    if (data.venues.some((o) => o.id !== v.id && venueKeys(o).has(key))) return '同じ名前（または別名）の会場が、ほかにも登録されています。重複していないか確認してください';
    const loose = looseVenueKey(v.name);
    if (loose && data.venues.some((o) => o.id !== v.id && [o.name, ...(o.reportNames ?? [])].some((n) => looseVenueKey(n) === loose))) {
      return '記号・空白だけが違う名前の会場が、ほかにも登録されています。同じ会場なら、片方の「日報での会場名（別名）」にまとめてください';
    }
    return undefined;
  };
  // 別名に、ほかの会場の会場名・別名と同じ名前を入れていないか。入れると、別の会場の日報が、この会場の案件の実績に混ざる
  // （同じ日に両方の会場の案件があれば、どちらの実績か決まらなくなる）。禁止はせず、入れた欄に、理由を示す
  const aliasWarn = (v: Venue): string | undefined => {
    for (const n of v.reportNames ?? []) {
      const other = registeredElsewhere(n, v.id, data.venues);
      if (other) return `別名「${n.trim()}」は、別の会場「${other.name.trim() || '（名称未設定の会場）'}」の会場名（または別名）と同じです。別の会場なら、この欄から消してください（別の会場の日報が、この会場の案件の実績に混ざります）`;
    }
    return undefined;
  };
  const cols: Col<Venue>[] = [
    { key: 'name', title: '会場名', width: 220, get: (v) => v.name, set: (v, x) => ({ ...v, name: x }), warn: nameWarn },
    { key: 'feeFixed', title: '会場費 固定(円)', width: 120, type: 'number', get: (v) => v.feeFixed, set: (v, x) => ({ ...v, feeFixed: n0(x) }) },
    { key: 'feePerDay', title: '会場費 日額(円)', width: 120, type: 'number', get: (v) => v.feePerDay, set: (v, x) => ({ ...v, feePerDay: n0(x) }) },
    { key: 'feeRatePct', title: '売上歩合(%)', width: 100, type: 'number', get: (v) => v.feeRatePct, set: (v, x) => ({ ...v, feeRatePct: n0(x) }) },
    { key: 'env', title: '雛形の要素数', width: 100, type: 'readonly', align: 'right', get: (v) => v.template.env.length },
    // 基本レイアウト（Version 7.3）: 登録してあるか（登録・更新は、案件のレイアウトの編集画面から。解除は、「雛形を編集」で開く欄から）
    { key: 'base', title: '基本レイアウト', width: 120, type: 'readonly', get: (v) => (v.base ? `登録済み（パーツ ${v.base.layout.items.length}）` : '—') },
    {
      // 日報の同期で、会場名の書き方が違う回答を、この会場のものとして扱うための別名（明示的な対応づけ。あいまい一致はしない）
      key: 'reportNames', title: '日報での会場名（別名。複数は「｜」で区切る）', width: 300,
      get: (v) => (v.reportNames ?? []).join('｜'),
      set: (v, x) => ({ ...v, reportNames: x === '' ? [] : x.split('｜') }),
      placeholder: () => '会場名と同じなら空欄',
      warn: aliasWarn,
    },
    { key: 'memo', title: 'メモ', width: 280, get: (v) => v.memo, set: (v, x) => ({ ...v, memo: x }) },
  ];
  const used = (id: string) => data.projects.filter((p) => p.venueId === id).length;
  const setVenue = (id: string, fn: (v: Venue) => Venue) => setMaster('venues', data.venues.map((v) => (v.id === id ? fn(v) : v)));
  // 会場情報（内容と、その根拠）。内部の記録で、図には出ない。寸法・設備などを、何で確かめたかと一緒に残す
  const factCols: Col<VenueFact>[] = [
    { key: 'label', title: '項目', width: 150, get: (f) => f.label, set: (f, v) => ({ ...f, label: v }), placeholder: () => '例: 面積、電源、柱の位置' },
    { key: 'value', title: '内容', width: 280, get: (f) => f.value, set: (f, v) => ({ ...f, value: v }) },
    {
      key: 'basis', title: '根拠', width: 130, type: 'select', get: (f) => f.basis,
      options: FACT_BASES.map((b) => ({ value: b, label: FACT_BASIS_LABEL[b] })),
      set: (f, v) => ({ ...f, basis: (FACT_BASES.includes(v as FactBasis) ? v : 'unconfirmed') as FactBasis }),
    },
    { key: 'source', title: '出典・メモ', width: 260, get: (f) => f.source, set: (f, v) => ({ ...f, source: v }), placeholder: () => '例: 公式サイトのスペース案内、12/2 現地で採寸' },
    { key: 'checkedAt', title: '確認日', width: 120, type: 'date', get: (f) => f.checkedAt, set: (f, v) => ({ ...f, checkedAt: v }) },
  ];
  return (
    <section>
      <h2>会場<small>会場費の既定値と、レイアウトの雛形（周辺店舗・入口・通路など）を管理します。日報にある会場は、案件一覧の「日報から案件を作成・更新」で自動で登録されます（ここで登録し直す必要はありません）。日報の同期は、会場名（または別名）と会期で照合します</small></h2>
      {phone && (
        <div className="vlist" data-testid="venue-cards">
          {data.venues.length === 0 && <p className="hint">会場がありません。「＋ 会場を追加」で登録できます（日報にある会場は、案件一覧の「日報から案件を作成・更新」で自動で登録されます）</p>}
          {data.venues.map((v, i) => (
            <div key={v.id} className={`vcard${editing === v.id ? ' is-on' : ''}`} data-testid="venue-card">
              <input
                className="vcard__name" value={v.name} placeholder="会場名を入力" aria-label={`会場名（${i + 1} 件目）`}
                onChange={(e) => setVenue(v.id, (x) => ({ ...x, name: e.target.value }))}
              />
              {nameWarn(v) && <div className="vcard__warn">⚠ {nameWarn(v)}</div>}
              <div className="vcard__sub" data-testid="venue-card-sub">雛形の要素 {v.template.env.length} 個{v.base ? `・基本レイアウト 登録済み（パーツ ${v.base.layout.items.length} 個）` : ''}{used(v.id) > 0 ? `・案件 ${used(v.id)} 件` : ''}</div>
              <div className="vcard__btns">
                {onCreateLayout && <button className="primary" onClick={() => onCreateLayout(v)} data-testid="venue-new-layout">レイアウトを作る</button>}
                <button onClick={() => setEditing(editing === v.id ? null : v.id)} data-testid="venue-edit-template">{editing === v.id ? '雛形を閉じる' : '雛形を編集'}</button>
              </div>
            </div>
          ))}
          <button className="grid__add" onClick={() => setMaster('venues', [...data.venues, newVenue()])} data-testid="venue-add">＋ 会場を追加</button>
        </div>
      )}
      {/* スマホの幅では、表（会場費・別名・メモ・削除）は、たたんでおく。PC の幅では、これまでどおり、表をそのまま出す */}
      <VenueTable phone={phone}>
        <Grid
          rows={data.venues} cols={cols} rowKey={(v) => v.id} deletable selectedKey={editing ?? undefined}
          onChange={(rows) => { if (confirmRemoval(data.venues, rows, used, '会場')) setMaster('venues', rows); }}
          onAdd={() => setMaster('venues', [...data.venues, newVenue()])}
          addLabel="＋ 会場を追加"
          rowActions={(v) => (
            <>
              <button className="cellbtn cellbtn--wide" onClick={() => setEditing(editing === v.id ? null : v.id)}>{editing === v.id ? '閉じる' : '雛形を編集'}</button>
              {onCreateLayout && !phone && <button className="cellbtn cellbtn--wide" title="この会場の雛形から、新しいレイアウト（案件）を作って、編集を開きます" onClick={() => onCreateLayout(v)} data-testid="venue-row-new-layout">図面を作る</button>}
            </>
          )}
        />
      </VenueTable>
      {venue && (
        <>
          {/* 基本レイアウト（Version 7.3）: 会場に登録した、いつもの配置。ここでは、見ることと、登録の解除だけ（登録・更新は、案件のレイアウトの編集画面から） */}
          <h3 ref={headRef}>基本レイアウト：{venue.name || '（名称未設定）'}<small>この会場でレイアウトを作るときに、「基本レイアウトから作成」で使う、いつもの配置です</small></h3>
          <div className="vbase" data-testid="venue-base">
            {venue.base ? (
              <>
                <span className="lcard__thumb vbase__thumb" aria-hidden="true">
                  <LayoutThumb layout={venue.base.layout} images={venue.base.images} partTypes={data.partTypes} venue={venue} hatchId="kkl-hatch-venue-base" />
                </span>
                <div className="vbase__body">
                  <div data-testid="venue-base-state">登録済み（{baseLabel(venue.base)}）</div>
                  <div className="panel__hint">更新するときは、案件のレイアウトの編集画面で、「この配置を会場の基本レイアウトに登録」を押します。登録・解除をしても、これまでに作った案件は、変わりません。</div>
                  <div className="panel__btns">
                    <button
                      data-testid="venue-base-remove"
                      onClick={() => {
                        if (!window.confirm(`会場「${venue.name.trim() || '（名称未設定の会場）'}」の基本レイアウトの登録を、解除します。\nこれまでに作った案件・会場の雛形（周辺環境）は、変わりません。\n\nよろしいですか？`)) return;
                        setVenue(venue.id, (v) => { const { base: _base, ...rest } = v; return rest; });
                      }}
                    >登録を解除</button>
                  </div>
                </div>
              </>
            ) : (
              <div className="panel__hint" data-testid="venue-base-state">まだ登録されていません。案件のレイアウトの編集画面で、「この配置を会場の基本レイアウトに登録」を押すと、その配置（周辺環境・区画・動線・パーツ）が、ここに登録されます。</div>
            )}
          </div>
          <h3>雛形の編集：{venue.name || '（名称未設定）'}<small>ここでの変更は、今後この会場で新しく作る案件に反映されます（既存案件は変わりません）。基本レイアウト・これまでのレイアウトから作る図の周辺環境は、登録・作成した時点のままです（雛形を直したら、基本レイアウトも、登録し直してください）</small></h3>
          {/* key を会場ごとに変える: 「元に戻す」の履歴を会場をまたいで持ち越さない（別の会場の雛形で上書きしてしまうため） */}
          <LayoutEditor
            key={venue.id}
            mode="template" layout={venue.template} partTypes={data.partTypes} composites={data.composites} venueName={venue.name} venueAliases={venue.reportNames}
            // 雛形と、雛形のファイルにあった会場情報・会場図の画像は、1 回の更新で入れる（別々に更新すると、「この端末だけのデータ」では、
            // 後の更新が、前の更新＝取り込んだ雛形を消してしまう）。会場情報は、いまの行に足す（消さない）。
            // 会場図（背景の画像。Version 6.5）は、項目があるときだけ、入れる・置き換える・消す（null）
            // 基本レイアウト（Version 7.3）: 配置のあるファイルを読み込んだとき（未登録のときだけ、届く）。会場の行に、同じ 1 回の更新で入れる。
            // 大きすぎて入らないとき（会場図が、とても大きい）は、基本レイアウトだけを見送って、知らせる（雛形・会場情報は、入れる。パーツも、足さない）
            onChange={(template, extra) => {
              const incoming = extra?.base;
              const withFacts: Venue = { ...venue, template, ...(extra?.addFacts ? { facts: mergeFacts(venue.facts ?? [], extra.addFacts) } : {}) };
              let next = extra?.map !== undefined ? withMap(withFacts, extra.map) : withFacts;
              let note = '';
              if (incoming && !next.base) {
                // ファイルに、会場図の置き方が無いときは、雛形の置き方を使う（会場図を敷いた会場では、基本レイアウトから作った図にも、会場図が敷かれるように）
                const lay = incoming.base.layout;
                const wanted = !lay.bg && template.bg ? { ...incoming.base, layout: { ...lay, bg: structuredClone(template.bg) } } : incoming.base;
                const fit = fitBase(next, wanted);
                if (fit.base) {
                  next = { ...next, base: fit.base };
                  if (incoming.newParts.length > 0) setMaster('partTypes', [...data.partTypes, ...incoming.newParts]);
                  if (fit.dropped) note = 'ファイルの配置を、基本レイアウトに登録しました。図に置いた画像は、大きすぎるため、入れていません（基本レイアウトから作った図では、画像なしの枠になります）。';
                } else {
                  note = '会場図（背景の画像）が大きいため、ファイルの配置を、基本レイアウトに登録できませんでした（雛形・会場情報は、読み込みました）。案件のレイアウトにファイルを読み込んでから、「この配置を会場の基本レイアウトに登録」をお試しください。';
                }
              }
              const out = next;
              setVenue(venue.id, () => out);
              if (note) alert(note);
            }}
            baseNote={venue.base ? baseLabel(venue.base) : undefined}
            baseHold={baseHold}
            sync={sync}
            map={venue.map}
            // 会場図は、基本レイアウトと同じ行に入る。合わせて、会場 1 件の大きさを超えるものは、取り込む前に断る
            mapFits={(m) => mapFits(venue, m)}
            facts={venue.facts ?? []}
            foreign={foreign?.[`venues/${venue.id}`] ?? 0}
          />
          <h3>会場情報：{venue.name || '（名称未設定）'}<small>寸法・設備などを、何で確かめたか（公式情報／自社撮影の写真／実測／推定／未確認）と一緒に残します。内部の記録で、図には出ません</small></h3>
          <div data-testid="venue-facts">
            <Grid
              rows={venue.facts ?? []} cols={factCols} rowKey={(f) => f.id} deletable
              onChange={(facts) => setVenue(venue.id, (v) => ({ ...v, facts }))}
              onAdd={() => setVenue(venue.id, (v) => ({ ...v, facts: [...(v.facts ?? []), { id: genId(), label: '', value: '', basis: 'unconfirmed', source: '', checkedAt: '' }] }))}
              addLabel="＋ 会場情報を追加"
              emptyText="会場情報がありません。面積・寸法・電源・柱などを、根拠と一緒に記録できます"
            />
          </div>
        </>
      )}
    </section>
  );
}

export function ContentMaster({ data, setMaster }: Props) {
  const [sel, setSel] = useState<string | null>(data.contents[0]?.id ?? null);
  const content = data.contents.find((c) => c.id === sel);
  const cols: Col<Content>[] = [
    { key: 'name', title: 'コンテンツ名', width: 220, get: (c) => c.name, set: (c, v) => ({ ...c, name: v }), warn: (c) => (!c.name.trim() ? '名称が未入力です' : undefined) },
    { key: 'price', title: '参加費/個(円)', width: 110, type: 'number', get: (c) => c.price, set: (c, v) => ({ ...c, price: n0(v) }) },
    { key: 'unit', title: '材料原価/個', width: 110, type: 'readonly', align: 'right', get: (c) => yen(unitMaterialCost(c)), warn: (c) => (c.materials.length === 0 ? '材料が未登録です（材料費 0 円で試算されます）' : undefined) },
    { key: 'memo', title: 'メモ', width: 320, get: (c) => c.memo, set: (c, v) => ({ ...c, memo: v }) },
  ];
  const matCols: Col<Material>[] = [
    { key: 'name', title: '材料名', width: 220, get: (m) => m.name, set: (m, v) => ({ ...m, name: v }) },
    { key: 'unitCost', title: '単価(円)', width: 100, type: 'number', get: (m) => m.unitCost, set: (m, v) => ({ ...m, unitCost: n0(v) }) },
    { key: 'qtyPerUnit', title: '1個あたり使用数', width: 130, type: 'number', get: (m) => m.qtyPerUnit, set: (m, v) => ({ ...m, qtyPerUnit: n0(v) }) },
    { key: 'sub', title: '小計', width: 100, type: 'readonly', align: 'right', get: (m) => yen(m.unitCost * m.qtyPerUnit) },
  ];
  const used = (id: string) => data.projects.reduce((n, p) => n + p.contents.filter((c) => c.contentId === id).length, 0);
  const setMaterials = (materials: Material[]) =>
    setMaster('contents', data.contents.map((c) => (c.id === sel ? { ...c, materials } : c)));
  return (
    <section>
      <h2>コンテンツ<small>行をクリックすると、下でそのコンテンツの材料を編集できます</small></h2>
      <Grid
        rows={data.contents} cols={cols} rowKey={(c) => c.id} deletable selectedKey={sel ?? undefined} onSelect={(c) => setSel(c.id)}
        onChange={(rows) => { if (confirmRemoval(data.contents, rows, used, 'コンテンツ')) setMaster('contents', rows); }}
        onAdd={() => { const id = genId(); setMaster('contents', [...data.contents, { id, name: '', price: 0, materials: [], memo: '' }]); setSel(id); }}
        addLabel="＋ コンテンツを追加"
      />
      {content && (
        <>
          <h3>材料：{content.name || '（名称未設定）'}<small>1個（参加者1人分）を作るのに必要な材料</small></h3>
          <Grid
            rows={content.materials} cols={matCols} rowKey={(m) => m.id} deletable onChange={setMaterials}
            onAdd={() => setMaterials([...content.materials, { id: genId(), name: '', unitCost: 0, qtyPerUnit: 1 }])}
            addLabel="＋ 材料を追加"
            footer={[null, null, null, yen(unitMaterialCost(content))]}
          />
        </>
      )}
    </section>
  );
}

const CATEGORIES = PART_CATEGORIES;

/** パーツの任意の項目を、入れる・外す（外すときは、項目そのものを持たない＝決めていないパーツの形を、これまでと同じに保つ） */
function opt<K extends keyof PartType>(p: PartType, key: K, value: PartType[K] | undefined): PartType {
  const { [key]: _old, ...rest } = p;
  return (value === undefined ? rest : { ...rest, [key]: value }) as PartType;
}

export function PartMaster({ data, setMaster }: Props) {
  const [sel, setSel] = useState<string | null>(null);
  const comp = data.composites.find((c) => c.id === sel);
  const cols: Col<PartType>[] = [
    { key: 'name', title: 'パーツ名', width: 230, get: (p) => p.name, set: (p, v) => ({ ...p, name: v }) },
    { key: 'shortName', title: '図面上の表示名(空=非表示)', width: 170, get: (p) => p.shortName, set: (p, v) => ({ ...p, shortName: v }) },
    { key: 'category', title: '区分', width: 90, type: 'select', options: CATEGORIES, get: (p) => p.category, set: (p, v) => ({ ...p, category: (v || 'other') as PartType['category'] }) },
    {
      // 椅子だけに意味がある。制作席＝参加者が座って作る席（試算の席数に数える）／その他＝商談席・待合など（数えない。図では灰色）
      key: 'seatRole', title: '椅子の役割', width: 96, type: 'select', options: [{ value: 'work', label: '制作席' }, { value: 'other', label: 'その他' }],
      get: (p) => (p.category === 'chair' ? p.seatRole ?? 'work' : '—'),
      set: (p, v) => (p.category === 'chair' ? { ...p, seatRole: v === 'other' ? 'other' : 'work' } : p),
      editable: (p) => p.category === 'chair',
    },
    { key: 'widthCm', title: '幅(cm)', width: 76, type: 'number', get: (p) => p.widthCm, set: (p, v) => ({ ...p, widthCm: n0(v) }), warn: (p) => (p.widthCm <= 0 ? '幅が 0 以下です' : undefined) },
    { key: 'depthCm', title: '奥行(cm)', width: 76, type: 'number', get: (p) => p.depthCm, set: (p, v) => ({ ...p, depthCm: n0(v) }), warn: (p) => (p.depthCm <= 0 ? '奥行が 0 以下です' : undefined) },
    { key: 'numbered', title: '番号', width: 70, type: 'select', options: [{ value: '1', label: '付ける' }, { value: '0', label: 'なし' }], get: (p) => (p.numbered ? '1' : '0'), set: (p, v) => ({ ...p, numbered: v === '1' }) },
    { key: 'unitCost', title: '単価(円)', width: 90, type: 'number', get: (p) => p.unitCost, set: (p, v) => ({ ...p, unitCost: n0(v) }) },
    { key: 'costUnit', title: '単価の単位', width: 100, type: 'select', options: [{ value: 'event', label: '1案件' }, { value: 'day', label: '1日' }], get: (p) => p.costUnit, set: (p, v) => ({ ...p, costUnit: v === 'day' ? 'day' : 'event' }) },
    { key: 'stockQty', title: '保有数(0=管理なし)', width: 130, type: 'number', get: (p) => p.stockQty, set: (p, v) => ({ ...p, stockQty: n0(v) }) },
    // ── 以下は Version 7.4（特殊什器・装飾など。どれも任意。決めていないパーツは、これまでどおり、区分の形・色で出る） ──
    { key: 'shape', title: '形', width: 96, type: 'select', options: [{ value: '', label: '四角形' }, { value: 'ellipse', label: '円・楕円' }], get: (p) => p.shape ?? '', set: (p, v) => opt(p, 'shape', v === 'ellipse' ? 'ellipse' : undefined) },
    { key: 'tone', title: '色', width: 96, type: 'select', options: [{ value: '', label: '区分の色' }, ...PART_TONES], get: (p) => p.tone ?? '', set: (p, v) => opt(p, 'tone', isPartTone(v) ? v : undefined) },
    { key: 'icon', title: '絵', width: 120, type: 'select', options: [{ value: '', label: 'なし' }, ...PART_ICONS.map((i) => ({ value: i.key, label: i.label }))], get: (p) => p.icon ?? '', set: (p, v) => opt(p, 'icon', isPartIcon(v) ? v : undefined) },
    { key: 'mount', title: '設置区分', width: 96, type: 'select', options: PART_MOUNTS, get: (p) => p.mount ?? '', set: (p, v) => opt(p, 'mount', isPartMount(v) ? v : undefined) },
    {
      key: 'heightCm', title: '高さ(cm)', width: 80, type: 'number', get: (p) => p.heightCm ?? '',
      // 空欄・0 は、未入力に戻す。上限を超える値は、上限に丸める（黙って消さない）
      set: (p, v) => { const h = n0(v); return opt(p, 'heightCm', Number.isFinite(h) && h > 0 ? Math.min(h, PART_SIZE_MAX) : undefined); },
    },
    { key: 'power', title: '電源', width: 76, type: 'select', options: [{ value: '', label: '—' }, { value: '1', label: '要る' }], get: (p) => (p.power ? '1' : ''), set: (p, v) => opt(p, 'power', v === '1' ? true : undefined) },
    { key: 'source', title: '手配元', width: 120, get: (p) => p.source ?? '', set: (p, v) => opt(p, 'source', v.trim() ? v : undefined) },
    { key: 'noTally', title: '備品の集計', width: 100, type: 'select', options: [{ value: '', label: '入れる' }, { value: '1', label: '入れない' }], get: (p) => (p.noTally ? '1' : ''), set: (p, v) => opt(p, 'noTally', v === '1' ? true : undefined) },
    { key: 'memo', title: '設置メモ', width: 200, get: (p) => p.memo ?? '', set: (p, v) => opt(p, 'memo', v.trim() ? v : undefined) },
  ];
  // 使っている箇所: 案件の図と、会場の基本レイアウト（Version 7.3。基本レイアウトだけが使うパーツを、警告なしで消さないように）
  const used = (id: string) => data.projects.reduce((n, p) => n + p.layout.items.filter((i) => i.partTypeId === id).length, 0)
    + data.venues.reduce((n, v) => n + (v.base?.layout.items.filter((i) => i.partTypeId === id).length ?? 0), 0);
  const partOptions = data.partTypes.map((p) => ({ value: p.id, label: p.name }));
  const memCols: Col<CompositeMember & { _i: number }>[] = [
    { key: 'partTypeId', title: 'パーツ', width: 230, type: 'select', options: partOptions, get: (m) => m.partTypeId, set: (m, v) => ({ ...m, partTypeId: v }) },
    { key: 'dx', title: '横位置(cm)', width: 100, type: 'number', get: (m) => m.dx, set: (m, v) => ({ ...m, dx: n0(v) }) },
    { key: 'dy', title: '縦位置(cm)', width: 100, type: 'number', get: (m) => m.dy, set: (m, v) => ({ ...m, dy: n0(v) }) },
    { key: 'rot', title: '向き', width: 90, type: 'select', options: [{ value: '0', label: '横' }, { value: '90', label: '縦(90°)' }], get: (m) => String(m.rot), set: (m, v) => ({ ...m, rot: v === '90' ? 90 : 0 }) },
  ];
  const setMembers = (rows: (CompositeMember & { _i: number })[]) =>
    setMaster('composites', data.composites.map((c) => (c.id === sel ? { ...c, members: rows.map(({ _i, ...m }) => m) } : c)));
  return (
    <section>
      <h2>定型パーツ<small>サイズが決まった部品。レイアウトの ［−］［＋］ で増減でき、個数×単価が試算の「備品費」に入ります。区分が「椅子」のものは、役割（制作席／その他）を選べます。形・色・絵・設置区分は、図の上の見た目（装飾・特殊什器など。レイアウトの編集画面の「＋ 新しいアイテム」からも登録できます）。高さ・電源・手配元・設置メモは、控えです（図・試算には出ません）</small></h2>
      <Grid
        rows={data.partTypes} cols={cols} rowKey={(p) => p.id} deletable
        onChange={(rows) => { if (confirmRemoval(data.partTypes, rows, used, 'パーツ', '案件・会場の基本レイアウト')) setMaster('partTypes', rows); }}
        onAdd={() => setMaster('partTypes', [...data.partTypes, { id: genId(), name: '', shortName: '', category: 'other', widthCm: 60, depthCm: 60, numbered: false, unitCost: 0, costUnit: 'event', stockQty: 0 }])}
        addLabel="＋ パーツを追加"
      />
      <h3>組み合わせ配置（L字など）<small>複数台をひとまとまりの部品として登録。行をクリックすると構成を編集できます</small></h3>
      <Grid<Composite>
        rows={data.composites} rowKey={(c) => c.id} deletable selectedKey={sel ?? undefined} onSelect={(c) => setSel(c.id)}
        cols={[
          { key: 'name', title: '名称（図面では「名称①」と表示）', width: 260, get: (c) => c.name, set: (c, v) => ({ ...c, name: v }) },
          { key: 'n', title: '構成数', width: 80, type: 'readonly', align: 'right', get: (c) => c.members.length },
        ]}
        onChange={(rows) => setMaster('composites', rows)}
        onAdd={() => { const id = genId(); setMaster('composites', [...data.composites, { id, name: '', members: [] }]); setSel(id); }}
        addLabel="＋ 組み合わせを追加"
      />
      {comp && (
        <>
          <h3>構成：{comp.name || '（名称未設定）'}<small>位置は組み合わせの左上を (0, 0) とした各パーツの左上座標</small></h3>
          <Grid
            rows={comp.members.map((m, i) => ({ ...m, _i: i }))} cols={memCols} rowKey={(m) => String(m._i)} deletable onChange={setMembers}
            onAdd={() => setMembers([...comp.members.map((m, i) => ({ ...m, _i: i })), { partTypeId: data.partTypes[0]?.id ?? '', dx: 0, dy: 0, rot: 0, _i: comp.members.length }])}
            addLabel="＋ パーツを追加"
          />
        </>
      )}
    </section>
  );
}
