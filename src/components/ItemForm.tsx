// 新しいアイテム（特殊什器・装飾など）を、レイアウトの編集画面から登録する欄（Version 7.4）。
//
// 登録したものは、パーツマスタの 1 行になる（domain/special.ts）。必須は、名称だけ。候補を押すと、形・色・絵・寸法の目安が入る。
// 登録と同時に、図に 1 個置く（呼ぶ側）。単価・保有数は、ここでは決めない（0 円・管理しない。あとで「パーツ」で直せる＝試算の金額を、黙って変えない）。
import { useState } from 'react';
import { PART_CATEGORIES, PART_ICONS, PART_MOUNTS, PART_TONES, PartDraft, draftProblem, emptyDraft, partFromDraft, presetsLeft } from '../domain/special';
import { PartCategory, PartIcon, PartMount, PartType, Tone } from '../types';
import { CHAIR_OTHER_FILL, PART_FILL, TONES } from './LayoutSvg';
import NumInput from './NumInput';
import { PartIconArt } from './partIcons';

const Icon = ({ icon }: { icon: PartIcon }) => <svg viewBox="0 0 24 24" aria-hidden="true"><PartIconArt icon={icon} /></svg>;
const numOf = (v: string) => (v === '' ? 0 : Number(v));

export default function ItemForm({ names, onSubmit, onClose }: {
  /** いまのパーツマスタの名称（同じ名称では、登録しない。登録済みの候補は、出さない） */
  names: string[];
  onSubmit: (pt: PartType) => void;
  onClose: () => void;
}) {
  const [d, setD] = useState<PartDraft>(emptyDraft);
  const [more, setMore] = useState(false);
  const [tried, setTried] = useState(false);
  // 候補を押した回数。寸法の欄を、作り直すのに使う（数値の欄は、フォーカスがある間、打った文字を見せ続ける。
  // iPhone では、ボタンを押しても、欄のフォーカスが外れないので、候補の寸法が入っても、前に打った数字のままに見えてしまう）
  const [seq, setSeq] = useState(0);
  const set = (patch: Partial<PartDraft>) => setD((v) => ({ ...v, ...patch }));
  const presets = presetsLeft(names);
  const problem = draftProblem(d, names);
  const submit = () => {
    setTried(true);
    if (!problem) onSubmit(partFromDraft(d));
  };
  // 見本（登録すると、図に、この形・色・絵で出る）。椅子は、席数に数えない椅子（灰色）として登録する（domain/special.ts の partFromDraft）
  const look = d.tone ? TONES[d.tone] : d.category === 'chair' ? CHAIR_OTHER_FILL : PART_FILL[d.category];
  return (
    <div className="itemform" data-testid="item-form" role="group" aria-label="新しいアイテムを登録">
      <div className="itemform__head">
        <svg className="itemform__look" viewBox="0 0 48 48" aria-hidden="true" data-testid="item-look">
          {d.shape === 'ellipse'
            ? <ellipse cx={24} cy={24} rx={21} ry={21} fill={look.fill} stroke={look.stroke} strokeWidth={2} />
            : <rect x={3} y={3} width={42} height={42} rx={5} fill={look.fill} stroke={look.stroke} strokeWidth={2} />}
          {d.icon && <g transform="translate(6 6) scale(1.5)"><PartIconArt icon={d.icon} /></g>}
        </svg>
        <div className="itemform__title"><b>新しいアイテムを登録</b><span>パーツに登録され、ほかの案件・会場の基本レイアウトでも使えます</span></div>
        <button className="itemform__close" onClick={onClose} aria-label="登録の欄を閉じる" data-testid="item-form-close">×</button>
      </div>
      {presets.length > 0 && (
        <div className="itemform__row">
          <span className="itemform__label">候補</span>
          <div className="itemform__chips" data-testid="item-presets">
            {presets.map((p) => (
              <button key={p.name} className={d.name === p.name ? 'is-on' : undefined} onClick={() => { setD({ ...p }); setTried(false); setSeq((n) => n + 1); }} data-testid="item-preset">
                {p.icon && <Icon icon={p.icon} />}{p.name}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="itemform__grid">
        <label className="itemform__wide">名称（必須）
          <input value={d.name} onChange={(e) => set({ name: e.target.value })} placeholder="例: 雪だるま（大型装飾）" maxLength={60} data-testid="item-name" />
        </label>
        <label>図に出す名前
          <input value={d.shortName} onChange={(e) => set({ shortName: e.target.value })} placeholder="空欄＝出さない" maxLength={20} data-testid="item-short" />
        </label>
        <label>区分
          <select value={d.category} onChange={(e) => set({ category: e.target.value as PartCategory })} data-testid="item-category">
            {PART_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </label>
        <label>幅(cm)
          <NumInput key={`w${seq}`} value={d.widthCm ? String(d.widthCm) : ''} onValue={(v) => set({ widthCm: numOf(v) })} data-testid="item-w" aria-label="幅（cm）" />
        </label>
        <label>奥行(cm)
          <NumInput key={`d${seq}`} value={d.depthCm ? String(d.depthCm) : ''} onValue={(v) => set({ depthCm: numOf(v) })} data-testid="item-d" aria-label="奥行（cm）" />
        </label>
      </div>
      <div className="itemform__row">
        <span className="itemform__label">形</span>
        <div className="itemform__chips" role="group" aria-label="形">
          <button className={d.shape === '' ? 'is-on' : undefined} aria-pressed={d.shape === ''} onClick={() => set({ shape: '' })} data-testid="item-shape-rect">四角形</button>
          <button className={d.shape === 'ellipse' ? 'is-on' : undefined} aria-pressed={d.shape === 'ellipse'} onClick={() => set({ shape: 'ellipse' })} data-testid="item-shape-ellipse">円・楕円</button>
        </div>
      </div>
      <div className="itemform__row">
        <span className="itemform__label">色</span>
        <div className="itemform__chips" role="group" aria-label="色">
          <button className={d.tone === '' ? 'is-on' : undefined} aria-pressed={d.tone === ''} onClick={() => set({ tone: '' })} data-testid="item-tone-auto">区分の色</button>
          {PART_TONES.map((t) => (
            <button
              key={t.value} className={`itemform__tone${d.tone === t.value ? ' is-on' : ''}`} aria-pressed={d.tone === t.value} aria-label={t.label} title={t.label}
              onClick={() => set({ tone: t.value as Tone })} data-testid={`item-tone-${t.value}`}
            ><i style={{ background: TONES[t.value].fill, borderColor: TONES[t.value].stroke }} /></button>
          ))}
        </div>
      </div>
      <div className="itemform__row">
        <span className="itemform__label">絵</span>
        <div className="itemform__chips" role="group" aria-label="図に描く絵">
          <button className={d.icon === '' ? 'is-on' : undefined} aria-pressed={d.icon === ''} onClick={() => set({ icon: '' })} data-testid="item-icon-none">なし</button>
          {PART_ICONS.map((ic) => (
            <button
              key={ic.key} className={`itemform__icon${d.icon === ic.key ? ' is-on' : ''}`} aria-pressed={d.icon === ic.key} aria-label={ic.label} title={ic.label}
              onClick={() => set({ icon: ic.key })} data-testid={`item-icon-${ic.key}`}
            ><Icon icon={ic.key} /></button>
          ))}
        </div>
      </div>
      <button className="itemform__more" onClick={() => setMore((v) => !v)} aria-expanded={more} data-testid="item-more">
        {more ? '▾' : '▸'} くわしく（設置区分・高さ・電源・手配元・備品の集計・メモ。どれも任意）
      </button>
      {more && (
        <div className="itemform__grid" data-testid="item-details">
          <label>設置区分
            <select value={d.mount} onChange={(e) => set({ mount: e.target.value as '' | PartMount })} data-testid="item-mount">
              {PART_MOUNTS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </label>
          <label>高さ(cm)
            <NumInput key={`h${seq}`} value={d.heightCm ? String(d.heightCm) : ''} onValue={(v) => set({ heightCm: numOf(v) })} data-testid="item-height" aria-label="高さ（cm）" />
          </label>
          <label>手配元
            <input value={d.source} onChange={(e) => set({ source: e.target.value })} placeholder="例: 自社・レンタル" maxLength={40} data-testid="item-source" />
          </label>
          <label className="itemform__wide">設置メモ
            <input value={d.memo} onChange={(e) => set({ memo: e.target.value })} placeholder="例: 入口の右。電源は延長コードで" maxLength={120} data-testid="item-memo" />
          </label>
          <label className="itemform__check"><input type="checkbox" checked={d.power} onChange={(e) => set({ power: e.target.checked })} data-testid="item-power" />電源が要る</label>
          <label className="itemform__check"><input type="checkbox" checked={d.numbered} onChange={(e) => set({ numbered: e.target.checked })} data-testid="item-numbered" />番号を付ける（例: 丸T1・丸T2）</label>
          <label className="itemform__check"><input type="checkbox" checked={d.tally} onChange={(e) => set({ tally: e.target.checked })} data-testid="item-tally" />備品の集計に入れる（試算の「備品」の明細に出す）</label>
        </div>
      )}
      {tried && problem && <div className="itemform__error" role="alert" data-testid="item-error">{problem}</div>}
      <div className="itemform__btns">
        <button className="primary" onClick={submit} data-testid="item-submit">登録して、図に置く</button>
        <button onClick={onClose} data-testid="item-cancel">やめる</button>
        <span className="itemform__note">寸法は、あとで、図の上でも、「パーツ」でも直せます。単価は 0 円で登録します</span>
      </div>
    </div>
  );
}
