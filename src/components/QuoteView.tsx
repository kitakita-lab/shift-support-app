// 案件の「見積書」シート。Version 7。
//
// 取引先に出す見積書（外部提出用）を、案件ごとに作る・直す・PDF にする。
//   - 一覧: この案件の見積書（新しいものが上）。作る・開く・複製・削除
//   - 編集: 宛先・件名など／明細／消費税と合計／備考／発行者（自社）の情報／書面の下見（PDF は、下見のまま出る）
// 内部の収支（試算・JCOS の収支）とは、別のもの。ここで入れた金額は、収支の計算には使わない。
// この画面に出すのも、見積書に入っている項目だけ（原価・粗利は、読まない・出さない）。
import { ReactNode, useMemo, useRef, useState } from 'react';
import { isJcos } from '../domain/jcos';
import {
  QUOTE_LIMITS, ROUNDINGS, TAX_MODES, TO_SUFFIXES, dateJa, draftLines, duplicateQuote, editedAfterIssue, issuerFilled, lineAmount, money, newLine, newQuote,
  quoteChecks, quoteFileName, quoteTotals, rateText, taxRate,
} from '../domain/quote';
import { buildQuoteDoc } from '../domain/quoteDoc';
import { localDate } from '../domain/util';
import { canShareFile, downloadBlob, shareFile } from '../export/download';
import { svgPagesToPdf } from '../export/pdf';
import { AppData, Project, Quote, QuoteIssuer, QuoteLine, QuoteRounding, QuoteTaxMode } from '../types';
import { n0 } from './Grid';
import NumInput from './NumInput';
import QuotePageSvg from './QuoteSvg';

interface Props {
  project: Project;
  /** すべての案件（見積番号の連番・発行者の情報の引き継ぎ）と、コンテンツ・会場（下書きの名前） */
  data: AppData;
  onChange: (fn: (p: Project) => Project) => void;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <tr>
      <th className="kv__label">{label}</th>
      <td>{children}</td>
    </tr>
  );
}

/** 単位の候補（自由に打てる。よく使うものを、選べるようにする） */
const UNITS = ['式', '日', '個', '名', '回', '時間', '台', '枚'];

const stamp = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export default function QuoteView({ project: p, data, onChange }: Props) {
  const [openId, setOpenId] = useState<string | null>(null);
  const quotes = p.quotes ?? [];
  const q = quotes.find((x) => x.id === openId) ?? null;
  const full = quotes.length >= QUOTE_LIMITS.quotes;
  const ctx = () => ({ today: localDate(), now: Date.now(), projects: data.projects });
  const setQuotes = (fn: (qs: Quote[]) => Quote[]) => onChange((x) => ({ ...x, quotes: fn(x.quotes ?? []) }));

  const create = () => {
    if (full) return;
    const made = newQuote(p, { ...ctx(), contents: data.contents, venueName: data.venues.find((v) => v.id === p.venueId)?.name ?? '' });
    setQuotes((qs) => [...qs, made]);
    setOpenId(made.id);
  };
  const dup = (src: Quote) => {
    if (full) { window.alert(`見積書は、1 つの案件に ${QUOTE_LIMITS.quotes} 件までです。使わないものを削除してから、もう一度お試しください。`); return; }
    const made = duplicateQuote(src, ctx());
    setQuotes((qs) => [...qs, made]);
    setOpenId(made.id);
  };
  const del = (src: Quote) => {
    if (!window.confirm(`見積書「${src.title || '（件名なし）'}」${src.no ? `（${src.no}）` : ''}を削除します。よろしいですか？\n（出力済みの PDF は、消えません）`)) return;
    setQuotes((qs) => qs.filter((x) => x.id !== src.id));
    setOpenId(null);
  };

  if (q) {
    return (
      <QuoteEditor
        key={q.id} quote={q} draftHint={isJcos(p) ? '請求の条件（人件費・材料費・追加の請求）' : '実施コンテンツ（予定個数 × 参加費）と、固定売上'}
        onPatch={(fn, touch) => setQuotes((qs) => qs.map((x) => (x.id === q.id ? (touch ? { ...fn(x), updatedAt: Date.now() } : fn(x)) : x)))}
        onRedraft={() => draftLines(p, data.contents)}
        onBack={() => setOpenId(null)} onDuplicate={() => dup(q)} onDelete={() => del(q)}
      />
    );
  }

  return (
    <div className="quote" data-testid="quote-list">
      <p className="hint">
        取引先に出す見積書を作ります。初めの明細は、案件の{isJcos(p) ? '請求の条件' : '実施コンテンツ・固定売上'}から作り、自由に直せます。
        原価・粗利は、見積書には入りません。ここで作った見積書は、試算・収支の数字には、影響しません。
      </p>
      <div className="quote__new">
        <button className="primary" onClick={create} disabled={full} data-testid="quote-new">＋ 見積書を作る</button>
        {full && <span className="hint">（1 つの案件に {QUOTE_LIMITS.quotes} 件まで）</span>}
      </div>
      {quotes.length === 0 ? <p className="hint">この案件の見積書は、まだありません。</p> : (
        <ul className="qlist">
          {[...quotes].reverse().map((x) => {
            const t = quoteTotals(x);
            return (
              <li key={x.id} className="qcard" data-testid="quote-card">
                <button className="qcard__open" onClick={() => setOpenId(x.id)}>
                  <span className="qcard__title">{x.title || '（件名なし）'}</span>
                  <span className="qcard__sub">{[x.toName ? `${x.toName}${x.toSuffix ? ` ${x.toSuffix}` : ''}` : '宛先 未入力', x.no, dateJa(x.date)].filter((s) => s !== '').join('・')}</span>
                  <span className="qcard__total">
                    {money(t.total)}{t.mode === 'none' ? '' : '（税込）'}
                    {x.issuedAt != null && <span className={`tag${editedAfterIssue(x) ? '' : ' tag--on'}`}>{editedAfterIssue(x) ? '出力のあとで変更あり' : '出力済み'}</span>}
                  </span>
                </button>
                <div className="qcard__actions">
                  <button onClick={() => setOpenId(x.id)}>開く</button>
                  <button onClick={() => dup(x)}>複製</button>
                  <button onClick={() => del(x)}>削除</button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

interface EditorProps {
  quote: Quote;
  /** 下書きの元（「作り直す」の説明に出す） */
  draftHint: string;
  /** 見積書を書き換える。touch＝内容を直した（最後に直した日時を、いまにする）。出力の記録だけのときは false */
  onPatch: (fn: (q: Quote) => Quote, touch: boolean) => void;
  /** 案件の内容から作った、明細の下書き */
  onRedraft: () => QuoteLine[];
  onBack: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

function QuoteEditor({ quote: q, draftHint, onPatch, onRedraft, onBack, onDuplicate, onDelete }: EditorProps) {
  const [busy, setBusy] = useState(false);
  /** 直前に出力したファイル（端末の「共有」に渡すために持つ）。内容を直したら消す */
  const [exported, setExported] = useState<{ name: string; blob: Blob; shareable: boolean } | null>(null);
  const [issuerOpen, setIssuerOpen] = useState(() => !issuerFilled(q.issuer));
  const previewRef = useRef<HTMLDivElement>(null);

  const t = useMemo(() => quoteTotals(q), [q]);
  const doc = useMemo(() => buildQuoteDoc(q), [q]);
  const checks = useMemo(() => quoteChecks(q), [q]);

  const edit = (fn: (x: Quote) => Quote) => { setExported(null); onPatch(fn, true); };
  const set = (patch: Partial<Quote>) => edit((x) => ({ ...x, ...patch }));
  const setIssuer = (patch: Partial<QuoteIssuer>) => edit((x) => ({ ...x, issuer: { ...x.issuer, ...patch } }));
  const setLine = (id: string, patch: Partial<QuoteLine>) => edit((x) => ({ ...x, lines: x.lines.map((l) => (l.id === id ? { ...l, ...patch } : l)) }));
  const moveLine = (i: number, d: -1 | 1) => edit((x) => {
    const j = i + d;
    if (j < 0 || j >= x.lines.length) return x;
    const lines = [...x.lines];
    [lines[i], lines[j]] = [lines[j], lines[i]];
    return { ...x, lines };
  });
  const redraft = () => {
    const lines = onRedraft();
    if (lines.length === 0) { window.alert(`案件に、見積書に出せる金額が、まだ入っていません（${draftHint}）。`); return; }
    if (q.lines.length > 0 && !window.confirm(`明細を、案件の内容（${draftHint}）から作り直します。いまの明細（${q.lines.length} 行）は、消えます。よろしいですか？`)) return;
    set({ lines });
  };

  const exportPdf = async () => {
    const svgs = Array.from(previewRef.current?.querySelectorAll<SVGSVGElement>('svg.quote-page') ?? []);
    if (busy || svgs.length === 0) return;
    setBusy(true);
    // 出力するのは、押した時点の内容（書面は、svgPagesToPdf が、初めに写し取る）。出力の日時も、押した時点にする
    // （PDF を作っている間に直した分は、「出力のあとで、変更があります」になる）。
    // 「最後に直した日時」が、この端末の時計より先（時計の進んだ、ほかの端末で直した）でも、出力の直後は「出力済み」になるよう、大きいほうを取る
    const at = Math.max(Date.now(), q.updatedAt);
    try {
      const blob = await svgPagesToPdf(svgs);
      const name = quoteFileName(q);
      downloadBlob(blob, name);
      // 出力した日時を覚える（内容は変えない＝「最後に直した日時」は、動かさない）
      onPatch((x) => ({ ...x, issuedAt: at }), false);
      setExported({ name, blob, shareable: canShareFile(blob, name) });
    } catch (err) {
      window.alert(err instanceof Error && err.message !== '配置図の画像化に失敗しました' ? err.message : 'PDF の出力に失敗しました。もう一度お試しください。');
    } finally {
      setBusy(false);
    }
  };
  const share = async () => {
    if (!exported) return;
    try { await shareFile(exported.blob, exported.name); } catch { window.alert('共有を開けませんでした。ダウンロードしたファイルを使ってください。'); }
  };

  const text = (key: 'toName' | 'title' | 'no' | 'period' | 'place' | 'validUntil' | 'payment', max: number, placeholder = '') => (
    <input value={q[key]} maxLength={max} placeholder={placeholder} onChange={(e) => set({ [key]: e.target.value })} data-testid={`quote-${key}`} />
  );
  const issuerText = (key: Exclude<keyof QuoteIssuer, 'address'>, placeholder = '') => (
    <input value={q.issuer[key]} maxLength={QUOTE_LIMITS.issuer} placeholder={placeholder} onChange={(e) => setIssuer({ [key]: e.target.value })} data-testid={`quote-issuer-${key}`} />
  );
  const pdfButton = (testid: string) => (
    <button className="primary" onClick={exportPdf} disabled={busy} data-testid={testid}>{busy ? 'PDF を作っています…' : 'PDF を出力'}</button>
  );

  return (
    <div className="quote" data-testid="quote-editor">
      <div className="toolbar quote__bar">
        <button onClick={onBack} data-testid="quote-back">← 見積書の一覧</button>
        {pdfButton('quote-pdf')}
        <button onClick={onDuplicate} data-testid="quote-dup">複製</button>
        <button onClick={onDelete} data-testid="quote-del">削除</button>
        <span className="quote__state" data-testid="quote-state">
          {q.issuedAt == null ? '未出力' : editedAfterIssue(q) ? `出力のあとで、変更があります（前回の出力: ${stamp(q.issuedAt)}）` : `出力済み（${stamp(q.issuedAt)}）`}
        </span>
      </div>
      {exported && (
        <div className="exported" data-testid="quote-exported">
          <span>保存しました：{exported.name}</span>
          {exported.shareable && <button onClick={share} data-testid="quote-share">共有…（ファイルに保存、送信）</button>}
        </div>
      )}
      {checks.length > 0 && (
        <ul className="warnlist" data-testid="quote-checks">
          {checks.map((c) => <li key={c} className="warnlist__info">ℹ {c}</li>)}
        </ul>
      )}

      <h3>宛先・件名</h3>
      <table className="grid kv">
        <tbody>
          <Row label="宛先">{text('toName', QUOTE_LIMITS.toName, '例: 株式会社サンプル')}</Row>
          <Row label="敬称">
            <div className="seg seg--fill">
              {TO_SUFFIXES.map((s) => <button key={s} className={q.toSuffix === s ? 'is-on' : ''} onClick={() => set({ toSuffix: s })}>{s === '' ? '付けない' : s}</button>)}
            </div>
          </Row>
          <Row label="件名">{text('title', QUOTE_LIMITS.info)}</Row>
          <Row label="見積日"><input type="date" value={q.date} onChange={(e) => set({ date: e.target.value })} data-testid="quote-date" /></Row>
          <Row label="見積番号">{text('no', QUOTE_LIMITS.no)}</Row>
          <Row label="実施期間">{text('period', QUOTE_LIMITS.info)}</Row>
          <Row label="実施場所">{text('place', QUOTE_LIMITS.info)}</Row>
          <Row label="有効期限">{text('validUntil', QUOTE_LIMITS.info, '例: 発行日より1か月')}</Row>
          <Row label="お支払条件">{text('payment', QUOTE_LIMITS.info, '例: 月末締め翌月末払い')}</Row>
        </tbody>
      </table>
      <p className="hint">空の項目は、書面に出しません。</p>

      <h3>明細<small>金額 ＝ 数量 × 単価。値引きは、単価をマイナスにします（「±」で切り替え）</small></h3>
      <table className="grid qlines" data-testid="quote-lines">
        <thead>
          <tr><th className="grid__corner" /><th>品名</th><th>数量</th><th>単位</th><th>単価</th><th>金額</th><th>操作</th></tr>
        </thead>
        <tbody>
          {q.lines.length === 0 && <tr><td className="grid__empty" colSpan={7}>明細がありません。「＋ 行を追加」で足せます。</td></tr>}
          {q.lines.map((l, i) => (
            <tr key={l.id} data-testid="quote-line">
              <th className="grid__rownum">{i + 1}</th>
              <td data-label="品名"><input value={l.name} maxLength={QUOTE_LIMITS.name} onChange={(e) => setLine(l.id, { name: e.target.value })} data-testid="quote-line-name" /></td>
              <td data-label="数量"><NumInput value={String(l.qty)} onValue={(v) => setLine(l.id, { qty: n0(v) })} style={{ textAlign: 'right' }} data-testid="quote-line-qty" /></td>
              <td data-label="単位"><input value={l.unit} maxLength={QUOTE_LIMITS.unit} list="quote-units" onChange={(e) => setLine(l.id, { unit: e.target.value })} data-testid="quote-line-unit" /></td>
              <td data-label="単価"><NumInput value={String(l.unitPrice)} blankIsZero onValue={(v) => setLine(l.id, { unitPrice: n0(v) })} style={{ textAlign: 'right' }} data-testid="quote-line-price" /></td>
              <td data-label="金額" className="is-ro"><div className={`grid__ro num${lineAmount(l) < 0 ? ' neg' : ''}`} data-testid="quote-line-amount">{money(lineAmount(l))}</div></td>
              <td data-label="操作">
                <div className="qlines__ops">
                  <button onClick={() => moveLine(i, -1)} disabled={i === 0} aria-label="上へ">↑</button>
                  <button onClick={() => moveLine(i, 1)} disabled={i === q.lines.length - 1} aria-label="下へ">↓</button>
                  <button onClick={() => setLine(l.id, { unitPrice: -l.unitPrice })} disabled={l.unitPrice === 0} aria-label="単価の、プラスとマイナスを切り替える（値引き）" title="単価の、プラスとマイナスを切り替える（値引き）" data-testid="quote-line-sign">±</button>
                  <button onClick={() => edit((x) => ({ ...x, lines: x.lines.filter((y) => y.id !== l.id) }))} aria-label="この行を削除" data-testid="quote-line-del">×</button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <datalist id="quote-units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>
      <div className="quote__lineops">
        <button className="grid__add" onClick={() => edit((x) => (x.lines.length >= QUOTE_LIMITS.lines ? x : { ...x, lines: [...x.lines, newLine()] }))} disabled={q.lines.length >= QUOTE_LIMITS.lines} data-testid="quote-line-add">＋ 行を追加</button>
        <button className="grid__add" onClick={redraft} data-testid="quote-redraft">案件の内容で、明細を作り直す</button>
      </div>
      <p className="hint">数量も単価も 0 の行は、品名だけを書面に出します（見出し・注記に使えます）。</p>

      <h3>消費税・合計</h3>
      <table className="grid kv">
        <tbody>
          <Row label="消費税">
            <select value={q.taxMode} onChange={(e) => set({ taxMode: e.target.value as QuoteTaxMode })} data-testid="quote-taxmode">
              {TAX_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </Row>
          {q.taxMode !== 'none' && (
            <>
              <Row label="税率（%）"><NumInput value={String(q.taxRatePct)} onValue={(v) => set({ taxRatePct: taxRate(n0(v)) })} style={{ textAlign: 'right' }} data-testid="quote-taxrate" /></Row>
              <Row label="消費税の 1 円未満">
                <select value={q.rounding} onChange={(e) => set({ rounding: e.target.value as QuoteRounding })} data-testid="quote-rounding">
                  {ROUNDINGS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                </select>
              </Row>
            </>
          )}
        </tbody>
      </table>
      <dl className="qtotal" data-testid="quote-totals">
        {t.mode === 'exclusive' && (
          <>
            <div><dt>小計</dt><dd data-testid="quote-subtotal">{money(t.subtotal)}</dd></div>
            <div><dt>消費税（{rateText(t.ratePct)}）</dt><dd data-testid="quote-tax">{money(t.tax)}</dd></div>
          </>
        )}
        <div className="qtotal__main"><dt>{t.mode === 'none' ? '合計' : '合計（税込）'}</dt><dd data-testid="quote-total">{money(t.total)}</dd></div>
        {t.mode === 'inclusive' && <div><dt>うち消費税（{rateText(t.ratePct)}）</dt><dd data-testid="quote-tax">{money(t.tax)}</dd></div>}
      </dl>

      <h3>備考</h3>
      <textarea
        className="quote__note" rows={4} value={q.note} maxLength={QUOTE_LIMITS.note} onChange={(e) => set({ note: e.target.value })}
        placeholder="例: 上記には、設営・撤去の費用を含みます。" data-testid="quote-note"
      />

      <details className="panel panel--map quote__issuer" open={issuerOpen} onToggle={(e) => setIssuerOpen(e.currentTarget.open)} data-testid="quote-issuer">
        <summary>発行者（自社）の情報<small>{issuerFilled(q.issuer) ? (q.issuer.name || '入力済み') : '未入力'}</small></summary>
        <table className="grid kv">
          <tbody>
            <Row label="社名・屋号">{issuerText('name')}</Row>
            <Row label="郵便番号">{issuerText('postal', '例: 000-0000')}</Row>
            <Row label="住所">
              <textarea rows={2} value={q.issuer.address} maxLength={QUOTE_LIMITS.address} onChange={(e) => setIssuer({ address: e.target.value })} data-testid="quote-issuer-address" />
            </Row>
            <Row label="電話番号">{issuerText('tel')}</Row>
            <Row label="メール">{issuerText('email')}</Row>
            <Row label="登録番号（インボイス）">{issuerText('regNo', '例: T0000000000000')}</Row>
            <Row label="担当者">{issuerText('person')}</Row>
          </tbody>
        </table>
        <p className="hint">一度入れると、次に作る見積書にも、同じ内容が入ります（見積書ごとに直せます）。空の項目は、書面に出しません。</p>
      </details>

      <h3>書面の下見<small>A4 縦・{doc.pages.length} ページ。PDF は、この見た目のまま出ます</small></h3>
      <div className="quote__preview" ref={previewRef} data-testid="quote-preview">
        {doc.pages.map((page, i) => <QuotePageSvg key={i} page={page} label={`御見積書（${i + 1} / ${doc.pages.length} ページ）`} />)}
      </div>
      <div className="quote__foot">{pdfButton('quote-pdf-bottom')}</div>
    </div>
  );
}
