// 見積書の画面。Version 7。
//
// 取引先に出す見積書（外部提出用）を、作る・直す・PDF にする。書式・項目・計算は、オーナーが使っている見積書（Excel）に合わせている。
//   - 一覧: すべての見積書（最初の画面の「見積書」）／その案件の見積書（案件の「見積書」シート）。作る・開く・複製・削除
//   - 作る: 案件（会場・会期）を選んで作る（いくつか選ぶと、1 枚にまとめる）／案件を使わずに作る
//   - 編集: 取引先・日付／明細（税率は、行ごと）／合計／備考／発行者の情報／書面の下見（PDF は、下見のまま出る）
// 見積書は、案件の中に持つ（Project.quotes）。案件を使わずに作ったものは、見積書の入れ物（domain/quote.ts の isQuoteBox）に持つ。
// 内部の収支（試算・JCOS の収支）とは、別のもの。ここで入れた金額は、収支の計算には使わない。
// この画面に出すのも、見積書に入っている項目だけ（原価・粗利・実際に配置した人数は、読まない・出さない）。
import { ReactNode, useMemo, useRef, useState } from 'react';
import {
  QUOTE_LIMITS, QuoteClient, QuoteRef, QuoteSource, TO_SUFFIXES, addSection, allQuotes, dateSlash, duplicateQuote, editedAfterIssue, isQuoteBox,
  issuerContactFilled, lineAmount, money, newHeading, newLine, newQuote, nextQuoteNo, pastClients, quoteCap, quoteChecks, quoteFileName, quoteTotals, quotesOfProject,
  sourceLineCount, taxPctOf,
} from '../domain/quote';
import { buildQuoteDoc } from '../domain/quoteDoc';
import { quoteBoxProject } from '../domain/seed';
import { localDate, periodText } from '../domain/util';
import { canShareFile, downloadBlob, shareFile } from '../export/download';
import { svgPagesToPdf } from '../export/pdf';
import { AppData, Project, Quote, QuoteIssuer, QuoteLine } from '../types';
import { n0 } from './Grid';
import NumInput from './NumInput';
import QuotePageSvg from './QuoteSvg';

interface Props {
  /** すべてのデータ（見積書の入れ物を含む。見積番号の続き・発行者と取引先の引き継ぎ・案件の一覧に使う） */
  data: AppData;
  /** 案件の「見積書」シートのとき、その案件（その案件の見積書だけを並べる）。無ければ、すべての見積書 */
  projectId?: string;
  addProject: (p: Project) => void;
  updateProject: (id: string, fn: (p: Project) => Project) => void;
  /** 開いたときに、「見積書を作る」の欄を開いておく（最初の画面の「＋ 見積書を作る」から来たとき） */
  startNew?: boolean;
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
const UNITS = ['式', '名', '日', '個', '回', '時間', '台', '枚'];

const stamp = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** 一覧での、見積書の呼び名（見出しの行＝会期と会場。無ければ、初めの明細） */
function quoteLabel(q: Quote): string {
  const heads = q.lines.filter((l) => l.kind === 'heading' && l.name.trim() !== '').map((l) => l.name.trim());
  if (heads.length > 0) return heads.join('／');
  return q.lines.find((l) => l.name.trim() !== '')?.name.trim() ?? '（明細なし）';
}

export default function QuoteView({ data, projectId, addProject, updateProject, startNew }: Props) {
  const [open, setOpen] = useState<{ holderId: string; id: string } | null>(null);
  const [creating, setCreating] = useState(!!startNew && !projectId);
  /** 「案件を選んで作る」で選んだ案件（押した順） */
  const [picked, setPicked] = useState<string[]>([]);

  const refs = useMemo(() => allQuotes(data.projects), [data.projects]);
  const shown = projectId ? quotesOfProject(refs, projectId) : refs;
  const cur = open ? refs.find((r) => r.holderId === open.holderId && r.quote.id === open.id) ?? null : null;
  // 案件の候補（見積書の入れ物は、出さない）。会期の新しいものが上（会期の無いものは、下）
  const projects = useMemo(
    () => data.projects.filter((p) => !isQuoteBox(p)).sort((a, b) => (b.startDate || '').localeCompare(a.startDate || '')),
    [data.projects],
  );
  const venueName = (p: Project) => data.venues.find((v) => v.id === p.venueId)?.name ?? '';
  const source = (p: Project): QuoteSource => ({ project: p, venueName: venueName(p) });
  const projectLabel = (p: Project) => `${venueName(p) || '会場未選択'}（${periodText(p.startDate, p.endDate) || '会期未入力'}）${p.name ? `・${p.name}` : ''}`;
  const ctx = () => ({ today: localDate(), now: Date.now(), quotes: refs.map((r) => r.quote) });

  /**
   * 見積書を、置き場所に足して、開く。holderId ＝ 置く案件の ID。null ＝ 案件を使わない（見積書の入れ物に置く）。足せたら true。
   *   - 案件: いっぱい（quoteCap）なら、足さない
   *   - 見積書の入れ物: 空きのある入れ物に足す。無ければ、新しい入れ物を作る。入れ物の ID は、入れ物ごとに別なので、
   *     入れ物がまだ届いていない端末（圏外・つないだ直後）で作っても、ほかの端末で作った入れ物を、上書きしない
   */
  const put = (holderId: string | null, q: Quote): boolean => {
    const add = (id: string) => updateProject(id, (p) => ({ ...p, quotes: [...(p.quotes ?? []), q] }));
    let at: string;
    if (holderId === null) {
      const box = data.projects.find((p) => isQuoteBox(p) && (p.quotes ?? []).length < quoteCap(p.id));
      if (box) {
        at = box.id;
        add(at);
      } else {
        const fresh = { ...quoteBoxProject(), quotes: [q] };
        at = fresh.id;
        addProject(fresh);
      }
    } else {
      const holder = data.projects.find((p) => p.id === holderId);
      if (!holder) return false;
      const cap = quoteCap(holderId);
      if ((holder.quotes ?? []).length >= cap) {
        window.alert(`見積書は、1 つの案件に ${cap} 件までです。使わないものを削除してから、もう一度お試しください。`);
        return false;
      }
      at = holderId;
      add(at);
    }
    setOpen({ holderId: at, id: q.id });
    setCreating(false);
    setPicked([]);
    return true;
  };
  /** 選んだ案件から作る（1 件目の案件に置く）。選ばなければ、案件を使わない、空の見積書 */
  const create = (ids: string[]) => {
    const src = ids.map((id) => projects.find((p) => p.id === id)).filter((p): p is Project => !!p).map(source);
    // 明細は、上限（QUOTE_LIMITS.lines）まで。入りきらなかった行があれば、黙って落とさずに、知らせる
    const dropped = sourceLineCount(src) - QUOTE_LIMITS.lines;
    if (put(src[0]?.project.id ?? null, newQuote(ctx(), src)) && dropped > 0) {
      window.alert(`明細は、${QUOTE_LIMITS.lines} 行までです。入りきらなかった ${dropped} 行は、入っていません。\n会場・会期を分けて、別の見積書にしてください（入った分は、そのまま使えます）。`);
    }
  };
  // 複製は、元と同じ置き場所に置く（案件を使わない見積書は、空きのある入れ物に）
  const dup = (r: QuoteRef) => put(isQuoteBox({ id: r.holderId }) ? null : r.holderId, duplicateQuote(r.quote, ctx()));
  const del = (r: QuoteRef) => {
    // 見積番号は、残っている見積書の、いちばん大きい番号の続き。出力済みで、いちばん大きい番号の見積書を消すと、次に作る見積書が、同じ番号になる
    const rest = nextQuoteNo(refs.filter((x) => x.quote.id !== r.quote.id).map((x) => x.quote));
    const reuse = r.quote.issuedAt !== undefined && rest !== nextQuoteNo(refs.map((x) => x.quote))
      ? `\n\n※ この見積書は、PDF を出力済みです。削除すると、次に作る見積書の番号が「${rest}」に戻り、出力済みの番号と重なることがあります（番号は、見積書ごとに直せます）。`
      : '';
    if (!window.confirm(`見積書「${quoteLabel(r.quote)}」${r.quote.no ? `（${r.quote.no}）` : ''}を削除します。よろしいですか？\n（出力済みの PDF は、消えません）${reuse}`)) return;
    updateProject(r.holderId, (p) => ({ ...p, quotes: (p.quotes ?? []).filter((x) => x.id !== r.quote.id) }));
    setOpen(null);
  };
  const patch = (r: QuoteRef, fn: (q: Quote) => Quote, touch: boolean) =>
    updateProject(r.holderId, (p) => ({ ...p, quotes: (p.quotes ?? []).map((x) => (x.id === r.quote.id ? (touch ? { ...fn(x), updatedAt: Date.now() } : fn(x)) : x)) }));

  if (cur) {
    return (
      <QuoteEditor
        key={cur.quote.id} quote={cur.quote}
        clients={pastClients(refs.filter((r) => r.quote.id !== cur.quote.id).map((r) => r.quote))}
        sections={projects.map((p) => ({ id: p.id, label: projectLabel(p) }))}
        onAddSection={(id) => {
          const p = projects.find((x) => x.id === id);
          if (!p) return;
          const r = addSection(cur.quote, source(p));
          if (r.added === 0) { window.alert(`明細は、${QUOTE_LIMITS.lines} 行までです。使わない行を削除してから、もう一度お試しください。`); return; }
          patch(cur, () => r.quote, true);
          if (r.dropped > 0) window.alert(`明細は、${QUOTE_LIMITS.lines} 行までです。入りきらなかった ${r.dropped} 行は、足していません。`);
        }}
        onPatch={(fn, touch) => patch(cur, fn, touch)}
        onBack={() => setOpen(null)} onDuplicate={() => dup(cur)} onDelete={() => del(cur)}
      />
    );
  }

  return (
    <div className="quote" data-testid="quote-list">
      <p className="hint">
        取引先に出す見積書を作ります。案件を選ぶと、会場・会期と、請求の条件（材料費・人件費）から、明細を作ります（自由に直せます）。
        原価・粗利・アルバイトへの支払いは、見積書には入りません。ここで作った見積書は、試算・収支の数字には、影響しません。
      </p>
      <div className="quote__new">
        {projectId ? (
          <button className="primary" onClick={() => create([projectId])} data-testid="quote-new">＋ この案件の見積書を作る</button>
        ) : (
          <button className="primary" onClick={() => setCreating((v) => !v)} aria-expanded={creating} data-testid="quote-new">＋ 見積書を作る</button>
        )}
      </div>
      {creating && !projectId && (
        <div className="panel qnew" data-testid="quote-new-panel">
          <div className="panel__title">どの案件（会場・会期）の見積書を作りますか？</div>
          {projects.length === 0 ? <p className="hint">案件が、まだありません（案件を使わずに、作れます）。</p> : (
            <ul className="qnew__list">
              {projects.map((p) => (
                <li key={p.id}>
                  <label className="qnew__item">
                    <input
                      type="checkbox" checked={picked.includes(p.id)} data-testid="quote-pick"
                      onChange={(e) => setPicked((ids) => (e.target.checked ? [...ids.filter((x) => x !== p.id), p.id] : ids.filter((x) => x !== p.id)))}
                    />
                    <span>{projectLabel(p)}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <div className="qnew__ops">
            <button className="primary" onClick={() => create(picked)} disabled={picked.length === 0} data-testid="quote-new-from">選んだ案件で作る（{picked.length} 件）</button>
            <button onClick={() => create([])} data-testid="quote-new-blank">案件を使わずに作る</button>
          </div>
          <div className="panel__hint">
            いくつか選ぶと、会場・会期ごとの明細を、1 枚の見積書にまとめます（選んだ順に並びます）。あとから、別の案件の明細を足すこともできます。
          </div>
        </div>
      )}
      {shown.length === 0 ? <p className="hint">{projectId ? 'この案件の見積書は、まだありません。' : '見積書は、まだありません。'}</p> : (
        <ul className="qlist">
          {shown.map((r) => {
            const x = r.quote;
            const t = quoteTotals(x);
            return (
              <li key={`${r.holderId}/${x.id}`} className="qcard" data-testid="quote-card">
                <button className="qcard__open" onClick={() => setOpen({ holderId: r.holderId, id: x.id })}>
                  <span className="qcard__title">{quoteLabel(x)}</span>
                  <span className="qcard__sub">{[x.toName ? `${x.toName}${x.toSuffix ? ` ${x.toSuffix}` : ''}` : '取引先 未入力', x.no ? `No. ${x.no}` : '', dateSlash(x.date)].filter((s) => s !== '').join('・')}</span>
                  <span className="qcard__total">
                    {money(t.total)}（税込）
                    {x.issuedAt != null && <span className={`tag${editedAfterIssue(x) ? '' : ' tag--on'}`}>{editedAfterIssue(x) ? '出力のあとで変更あり' : '出力済み'}</span>}
                  </span>
                </button>
                <div className="qcard__actions">
                  <button onClick={() => setOpen({ holderId: r.holderId, id: x.id })}>開く</button>
                  <button onClick={() => dup(r)}>複製</button>
                  <button onClick={() => del(r)}>削除</button>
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
  /** これまでの見積書の取引先（選んで入れられる） */
  clients: QuoteClient[];
  /** 明細を足せる案件（会場・会期） */
  sections: { id: string; label: string }[];
  onAddSection: (projectId: string) => void;
  /** 見積書を書き換える。touch＝内容を直した（最後に直した日時を、いまにする）。出力の記録だけのときは false */
  onPatch: (fn: (q: Quote) => Quote, touch: boolean) => void;
  onBack: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

function QuoteEditor({ quote: q, clients, sections, onAddSection, onPatch, onBack, onDuplicate, onDelete }: EditorProps) {
  const [busy, setBusy] = useState(false);
  /** 直前に出力したファイル（端末の「共有」に渡すために持つ）。stamp は、出力した内容の「最後に直した日時」 */
  const [exportedFile, setExported] = useState<{ name: string; blob: Blob; shareable: boolean; stamp: number } | null>(null);
  // 出力のあとで内容が変わっていたら、出さない（古い PDF を、共有に渡さない）。この画面の入力（edit）のほかに、
  // 案件の明細を足す・ほかの端末での変更のように、edit を通らない変更でも、「最後に直した日時」が動くので、ここで外れる
  const exported = exportedFile && exportedFile.stamp === q.updatedAt ? exportedFile : null;
  const [issuerOpen, setIssuerOpen] = useState(() => !issuerContactFilled(q.issuer));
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
  const addLine = (make: () => QuoteLine) => edit((x) => (x.lines.length >= QUOTE_LIMITS.lines ? x : { ...x, lines: [...x.lines, make()] }));
  const full = q.lines.length >= QUOTE_LIMITS.lines;

  /** いまの「最後に直した日時」（PDF を作っている間に、内容を直したかを、見分ける） */
  const latest = useRef(q.updatedAt);
  latest.current = q.updatedAt;

  const exportPdf = async () => {
    const svgs = Array.from(previewRef.current?.querySelectorAll<SVGSVGElement>('svg.quote-page') ?? []);
    if (busy || svgs.length === 0) return;
    setBusy(true);
    const stamp = q.updatedAt;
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
      // PDF を作っている間に内容を直したときは、直す前のファイルを「共有」に出さない（ダウンロードは、押した時点の内容で、済んでいる）
      if (latest.current === stamp) setExported({ name, blob, shareable: canShareFile(blob, name), stamp });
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

  const text = (key: 'toName' | 'no' | 'payment', max: number, placeholder = '') => (
    <input value={q[key]} maxLength={max} placeholder={placeholder} onChange={(e) => set({ [key]: e.target.value })} data-testid={`quote-${key}`} />
  );
  const date = (key: 'date' | 'delivery' | 'validUntil') => (
    <input type="date" value={q[key]} onChange={(e) => set({ [key]: e.target.value })} data-testid={`quote-${key}`} />
  );
  const issuerText = (key: keyof QuoteIssuer, max: number, placeholder = '') => (
    <input value={q.issuer[key]} maxLength={max} placeholder={placeholder} onChange={(e) => setIssuer({ [key]: e.target.value })} data-testid={`quote-issuer-${key}`} />
  );
  const pdfButton = (testid: string) => (
    <button className="primary" onClick={exportPdf} disabled={busy} data-testid={testid}>{busy ? 'PDF を作っています…' : 'PDF を出力'}</button>
  );
  const lineOps = (l: QuoteLine, i: number) => (
    <div className="qlines__ops">
      <button onClick={() => moveLine(i, -1)} disabled={i === 0} aria-label="上へ">↑</button>
      <button onClick={() => moveLine(i, 1)} disabled={i === q.lines.length - 1} aria-label="下へ">↓</button>
      {l.kind !== 'heading' && (
        <button
          onClick={() => {
            // iPhone の Safari は、ボタンを押しても、入力欄のフォーカスを外さない。単価の欄に入ったまま押すと、
            // 欄には、打っている途中の数字（符号を変える前）が残って見えるので、先に、入力を確定させる
            if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
            edit((x) => ({ ...x, lines: x.lines.map((y) => (y.id === l.id ? { ...y, unitPrice: -y.unitPrice } : y)) }));
          }}
          disabled={l.unitPrice === 0}
          aria-label="単価の、プラスとマイナスを切り替える（値引き）"
          title="単価の、プラスとマイナスを切り替える（値引き）"
          data-testid="quote-line-sign"
        >±</button>
      )}
      <button onClick={() => edit((x) => ({ ...x, lines: x.lines.filter((y) => y.id !== l.id) }))} aria-label="この行を削除" data-testid="quote-line-del">×</button>
    </div>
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

      <h3>取引先・日付</h3>
      <table className="grid kv">
        <tbody>
          <Row label="取引先（宛先）">{text('toName', QUOTE_LIMITS.toName, '例: 株式会社サンプル')}</Row>
          {clients.length > 0 && (
            <Row label="これまでの取引先">
              <select
                value="" data-testid="quote-client"
                onChange={(e) => { const c = clients[Number(e.target.value)]; if (c) set({ toName: c.toName, toSuffix: c.toSuffix }); }}
              >
                <option value="">選んで入れる…</option>
                {clients.map((c, i) => <option key={c.toName} value={i}>{c.toName}{c.toSuffix ? ` ${c.toSuffix}` : ''}</option>)}
              </select>
            </Row>
          )}
          <Row label="敬称">
            <div className="seg seg--fill">
              {TO_SUFFIXES.map((s) => <button key={s} className={q.toSuffix === s ? 'is-on' : ''} onClick={() => set({ toSuffix: s })}>{s === '' ? '付けない' : s}</button>)}
            </div>
          </Row>
          <Row label="見積日">{date('date')}</Row>
          <Row label="見積番号">{text('no', QUOTE_LIMITS.no, '例: 0000001')}</Row>
          <Row label="納期">{date('delivery')}</Row>
          <Row label="支払条件">{text('payment', QUOTE_LIMITS.info, '例: 月末締め翌月末払い')}</Row>
          <Row label="有効期限">{date('validUntil')}</Row>
        </tbody>
      </table>

      <h3>明細<small>金額（税抜）＝ 数量 × 単価。税率は、行ごと。値引きは、単価をマイナスにします（「±」で切り替え）</small></h3>
      <table className="grid qlines" data-testid="quote-lines">
        <thead>
          <tr><th className="grid__corner" /><th>内容</th><th>数量</th><th>単位</th><th>単価（税抜）</th><th>税率</th><th>金額（税抜）</th><th>操作</th></tr>
        </thead>
        <tbody>
          {q.lines.length === 0 && <tr><td className="grid__empty" colSpan={8}>明細がありません。「＋ 行を追加」「＋ 案件（会場・会期）の明細を追加」で足せます。</td></tr>}
          {q.lines.map((l, i) => (l.kind === 'heading' ? (
            <tr key={l.id} className="qlines__heading" data-testid="quote-heading">
              <th className="grid__rownum">{i + 1}</th>
              <td data-label="見出し" colSpan={6}>
                <input value={l.name} maxLength={QUOTE_LIMITS.name} placeholder="例: （2026/01/10-2026/01/12）：会場名" onChange={(e) => setLine(l.id, { name: e.target.value })} data-testid="quote-heading-name" />
              </td>
              <td data-label="操作">{lineOps(l, i)}</td>
            </tr>
          ) : (
            <tr key={l.id} data-testid="quote-line">
              <th className="grid__rownum">{i + 1}</th>
              <td data-label="内容"><input value={l.name} maxLength={QUOTE_LIMITS.name} onChange={(e) => setLine(l.id, { name: e.target.value })} data-testid="quote-line-name" /></td>
              <td data-label="数量"><NumInput value={String(l.qty)} onValue={(v) => setLine(l.id, { qty: n0(v) })} style={{ textAlign: 'right' }} data-testid="quote-line-qty" /></td>
              <td data-label="単位"><input value={l.unit} maxLength={QUOTE_LIMITS.unit} list="quote-units" onChange={(e) => setLine(l.id, { unit: e.target.value })} data-testid="quote-line-unit" /></td>
              <td data-label="単価"><NumInput value={String(l.unitPrice)} blankIsZero onValue={(v) => setLine(l.id, { unitPrice: n0(v) })} style={{ textAlign: 'right' }} data-testid="quote-line-price" /></td>
              <td data-label="税率">
                <select value={taxPctOf(l)} onChange={(e) => setLine(l.id, { taxPct: Number(e.target.value) === 8 ? 8 : 10 })} data-testid="quote-line-tax">
                  <option value={10}>10%</option>
                  <option value={8}>8%（軽減）</option>
                </select>
              </td>
              <td data-label="金額" className="is-ro"><div className={`grid__ro num${lineAmount(l) < 0 ? ' neg' : ''}`} data-testid="quote-line-amount">{money(lineAmount(l))}</div></td>
              <td data-label="操作">{lineOps(l, i)}</td>
            </tr>
          )))}
        </tbody>
      </table>
      <datalist id="quote-units">{UNITS.map((u) => <option key={u} value={u} />)}</datalist>
      <div className="quote__lineops">
        <button className="grid__add" onClick={() => addLine(newLine)} disabled={full} data-testid="quote-line-add">＋ 行を追加</button>
        <button className="grid__add" onClick={() => addLine(newHeading)} disabled={full} data-testid="quote-heading-add">＋ 見出しを追加</button>
        {sections.length > 0 && (
          <select className="quote__addsection" value="" disabled={full} onChange={(e) => { if (e.target.value) onAddSection(e.target.value); }} data-testid="quote-add-section">
            <option value="">＋ 案件（会場・会期）の明細を追加…</option>
            {sections.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        )}
      </div>
      <p className="hint">
        案件の明細は、「見出し（会期：会場）／材料費（予算分）／材料費（予備費）／人件費（日付ごと。数量は、請求する人数）」の並びで入ります。
        請求する人数・単価は、ここで直します（実際に配置したアルバイトの人数とは、別に持ちます。直しても、収支は変わりません）。
      </p>

      <h3>合計<small>消費税は、税率ごとに、税抜の合計に掛けて、1 円未満を四捨五入します</small></h3>
      <dl className="qtotal" data-testid="quote-totals">
        <div><dt>小計（税抜）</dt><dd data-testid="quote-subtotal">{money(t.subtotal)}</dd></div>
        {t.buckets.filter((b) => b.pct === 10 || b.base !== 0).map((b) => (
          <div key={b.pct}><dt>消費税（{b.pct}%対象 {money(b.base)}）</dt><dd data-testid={`quote-tax-${b.pct}`}>{money(b.tax)}</dd></div>
        ))}
        <div className="qtotal__main"><dt>合計（税込）</dt><dd data-testid="quote-total">{money(t.total)}</dd></div>
      </dl>

      <h3>備考</h3>
      <textarea
        className="quote__note" rows={4} value={q.note} maxLength={QUOTE_LIMITS.note} onChange={(e) => set({ note: e.target.value })}
        placeholder="例: 上記には、設営・撤去の費用を含みます。" data-testid="quote-note"
      />

      <details className="panel panel--map quote__issuer" open={issuerOpen} onToggle={(e) => setIssuerOpen(e.currentTarget.open)} data-testid="quote-issuer">
        <summary>発行者の情報<small>{q.issuer.name || '名前 未入力'}{issuerContactFilled(q.issuer) ? '' : '（住所・連絡先 未入力）'}</small></summary>
        <table className="grid kv">
          <tbody>
            <Row label="名前（屋号・社名）">{issuerText('name', QUOTE_LIMITS.issuer)}</Row>
            <Row label="郵便番号">{issuerText('postal', QUOTE_LIMITS.issuer, '例: 000-0000')}</Row>
            <Row label="住所">{issuerText('address', QUOTE_LIMITS.address)}</Row>
            <Row label="電話">{issuerText('tel', QUOTE_LIMITS.issuer)}</Row>
            <Row label="メール">{issuerText('email', QUOTE_LIMITS.issuer)}</Row>
          </tbody>
        </table>
        <p className="hint">一度入れると、次に作る見積書にも、同じ内容が入ります（見積書ごとに直せます）。空の項目は、書面に出しません。</p>
      </details>

      <h3>書面の下見<small>A4 縦・{doc.pages.length} ページ。PDF は、この見た目のまま出ます</small></h3>
      <div className="quote__preview" ref={previewRef} data-testid="quote-preview">
        {doc.pages.map((page, i) => <QuotePageSvg key={i} page={page} label={`見積書（${i + 1} / ${doc.pages.length} ページ）`} />)}
      </div>
      <div className="quote__foot">{pdfButton('quote-pdf-bottom')}</div>
    </div>
  );
}
