// ファイルの保存（PDF・JSON バックアップ）。ブラウザのダウンロードとして渡す。
//
// 保存用の URL（blob:）は、渡してから十分に長く残す。すぐに破棄すると、ブラウザが実際に読み始める前に無くなって、
// 保存に失敗することがある（iPhone の Safari は「ダウンロードしますか？」と確認してから読み始めるので、
// 利用者が答えるまでの間、URL が生きている必要がある）。メモリ上のデータは数 MB なので、長く残しても問題にならない。
const KEEP_MS = 10 * 60 * 1000;

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  a.style.display = 'none';
  // 画面に置いてから押す（置かないと反応しないブラウザがある）。押したあとも、少しの間は残しておく
  document.body.appendChild(a);
  a.click();
  setTimeout(() => a.remove(), 1000);
  setTimeout(() => URL.revokeObjectURL(url), KEEP_MS);
}

/**
 * ファイルを、端末の「共有」に渡せるか（iPhone・iPad・Android。写真に保存・ファイルに保存・メッセージで送る、などを選べる）。
 * 使えない端末（PC のブラウザの多く）では false。そのときは、ダウンロードだけを使う。
 */
export function canShareFile(blob: Blob, fileName: string): boolean {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false;
    return navigator.canShare({ files: [new File([blob], fileName, { type: blob.type })] });
  } catch {
    return false;
  }
}

/** 端末の「共有」を開く。利用者が閉じた（取りやめた）場合は false */
export async function shareFile(blob: Blob, fileName: string): Promise<boolean> {
  try {
    await navigator.share({ files: [new File([blob], fileName, { type: blob.type })] });
    return true;
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return false;     // 利用者が閉じた
    throw e;
  }
}

/** ファイルを選んでもらい、中身の文字列を読む（取りやめたら null） */
export function readTextFile(file: File): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result ?? ''));
    r.onerror = () => rej(new Error('ファイルを読み込めませんでした'));
    r.readAsText(file);
  });
}
