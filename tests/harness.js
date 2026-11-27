// 小さな試験のしくみ：test(name, fn)・assertEqual・assertClose。fn は async でもよい
const tests = [];
let notes = [];

// 試験の中で、結果の行に添える数値などを書く
export function note(msg) { notes.push(String(msg)); }

export function test(name, fn) {
  tests.push({ name, fn });
}

function show(v) {
  if (v instanceof Uint8Array || Array.isArray(v)) {
    const arr = Array.from(v);
    return '[' + arr.slice(0, 16).join(',') + (arr.length > 16 ? ',…' : '') + ']';
  }
  try { return JSON.stringify(v); } catch { return String(v); }
}

export function assert(cond, message = '条件が成り立たない') {
  if (!cond) throw new Error(message);
}

export function assertEqual(actual, expected, message = '') {
  const plain = (v) => (ArrayBuffer.isView(v) ? Array.from(v) : v);
  const same = (typeof actual === 'object' && actual !== null)
    ? JSON.stringify(plain(actual)) === JSON.stringify(plain(expected))
    : Object.is(actual, expected);
  if (!same) {
    throw new Error(`${message ? message + '：' : ''}期待 ${show(expected)} / 実際 ${show(actual)}`);
  }
}

export function assertClose(actual, expected, tol, message = '') {
  if (!(Math.abs(actual - expected) <= tol)) {
    throw new Error(`${message ? message + '：' : ''}期待 ${expected}±${tol} / 実際 ${actual}`);
  }
}

// 全部の試験を順に動かし、結果をページに書く（run.ps1 がこれを読む）
export async function runAll(outEl) {
  const params = new URLSearchParams(location.search);
  const only = params.get('only');
  let pass = 0;
  let fail = 0;
  const lines = [];
  const failed = [];
  for (const t of tests) {
    if (only && !t.name.includes(only)) continue;
    const t0 = performance.now();
    notes = [];
    try {
      await t.fn();
      pass++;
      lines.push(`ok   ${t.name} (${Math.round(performance.now() - t0)}ms)` + (notes.length ? `\n     ${notes.join(' / ')}` : ''));
    } catch (e) {
      fail++;
      failed.push(t.name);
      lines.push(`NG   ${t.name} (${Math.round(performance.now() - t0)}ms)\n     ${e && e.message ? e.message : e}`);
    }
    outEl.textContent = lines.join('\n') + '\n(実行中…)';
  }
  const summary = `PASS ${pass} / FAIL ${fail}`;
  outEl.textContent = lines.join('\n') + '\n' + summary +
    (failed.length ? '\n失敗: ' + failed.join(' | ') : '');
  outEl.dataset.done = '1';
  return { pass, fail, failed };
}
