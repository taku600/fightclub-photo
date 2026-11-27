import { test, assert, assertEqual, note } from './harness.js';
import { readCaptureDate } from '../js/exif.js';
import { meanRGB, readRegion } from './util.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, what, timeoutMs = 30000) {
  const t0 = performance.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (performance.now() - t0 > timeoutMs) throw new Error(`待っても ${what} にならない`);
    await sleep(20);
  }
}

async function openApp() {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'width:393px;height:852px;border:0;position:absolute;left:-2000px';
  frame.src = '../index.html';
  document.body.appendChild(frame);
  await new Promise((r) => frame.addEventListener('load', r, { once: true }));
  const doc = frame.contentDocument;
  await sleep(200);   // 画面の部品（ES modules）が動き出すのを待つ
  return { frame, doc, win: frame.contentWindow };
}

// ファイルを選んだことにする（prepareFile で先に用意し、chooseFile ですぐ選ぶ）
async function prepareFile(win, path, name) {
  const blob = await (await fetch(path)).blob();
  const dt = new win.DataTransfer();
  dt.items.add(new win.File([blob], name, { type: blob.type }));
  return dt.files;
}

function chooseFile(doc, win, files) {
  const input = doc.getElementById('fileInput');
  input.files = files;
  input.dispatchEvent(new win.Event('change'));
}

async function pickFile(doc, win, path, name) {
  chooseFile(doc, win, await prepareFile(win, path, name));
}

test('画面：写真を選ぶ → FIGHT CLUB → 保存（処理中は押せない）→ 共有で JPEG', async () => {
  const { frame, doc, win } = await openApp();
  try {
    const $ = (id) => doc.getElementById(id);
    assert($('saveButton').disabled, '写真が無いのに［保存］を押せる');
    assert($('presetFightClub').disabled, '写真が無いのに［FIGHT CLUB］を押せる');
    assert($('shareButton').hidden, '最初から［共有］が出ている');

    await pickFile(doc, win, 'fixtures/exif_iphone.jpg', 'IMG_0001.JPG');
    await waitFor(() => $('status').textContent === '300×200', '読み込み完了');
    assert(!$('preview').hidden, 'プレビューが出ない');
    assert(!$('saveButton').disabled, '［保存］を押せない');

    const before = meanRGB(await readRegion($('preview'), 0, 0, 300, 200));
    $('presetFightClub').click();
    assertEqual($('presetFightClub').getAttribute('aria-pressed'), 'true', 'ボタンの選択の表示');
    const after = meanRGB(await readRegion($('preview'), 0, 0, 300, 200));
    const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    assert(lum(after) < lum(before), 'プレビューが暗くならない');
    assert(after[1] - after[0] > before[1] - before[0], 'プレビューが緑寄りにならない');
    note(`プレビューの RGB 平均 (${before.map((v) => v.toFixed(0))}) → (${after.map((v) => v.toFixed(0))})`);

    // 共有の画面の代わりに、ダウンロードの動きを見張る
    win.navigator.canShare = () => false;
    let downloaded = null;
    win.HTMLAnchorElement.prototype.click = function () { downloaded = { href: this.href, name: this.download }; };

    const other = await prepareFile(win, 'fixtures/noexif.jpg', 'other.jpg');
    $('saveButton').click();
    assert($('saveButton').disabled, '処理中に［保存］を押せる');
    assert($('fileInput').disabled, '処理中に［写真を選ぶ］を押せる');
    assertEqual($('pickLabel').getAttribute('aria-disabled'), 'true', '［写真を選ぶ］の見た目');
    assert($('status').textContent.startsWith('保存の準備中'), `進み具合の表示：${$('status').textContent}`);
    // 処理中にもう一度［保存］・別の写真を選ぶ → 無視される
    $('saveButton').click();
    chooseFile(doc, win, other);

    await waitFor(() => !$('shareButton').hidden, '［共有］が出る');
    assert($('status').textContent.includes('準備ができました'), `表示：${$('status').textContent}`);
    assert(!$('saveButton').disabled && !$('fileInput').disabled, '終わっても押せないまま');

    $('shareButton').click();
    await waitFor(() => downloaded, 'ダウンロード');
    assertEqual(downloaded.name, 'IMG_0001_FC.jpg', 'ファイル名');
    const buf = await (await fetch(downloaded.href)).arrayBuffer();
    const bm = await createImageBitmap(new Blob([buf]));
    assertEqual([bm.width, bm.height], [300, 200], '保存した大きさ（別の写真に替わっていない）');
    assertEqual(readCaptureDate(buf), { dateTimeOriginal: '2026:11:20 14:30:15', offsetTimeOriginal: '+09:00' });

    // 外への通信が無い：ページが読んだものはすべて同じ場所（ページ自体のファイル）
    const urls = win.performance.getEntriesByType('resource').map((e) => e.name);
    const outside = urls.filter((u) => !u.startsWith(win.location.origin + '/'));
    assertEqual(outside, [], '外への通信');
    note(`ページが読んだファイル：${urls.map((u) => u.replace(win.location.origin, '')).join(', ')}`);

    // 色を変えたら、前の保存用の写真は消える
    $('presetFightClub').click();
    assert($('shareButton').hidden, '色を変えても前の［共有］が残る');
  } finally {
    frame.remove();
  }
});

test('画面：読めないファイルを選ぶと知らせて、また選べる', async () => {
  const { frame, doc, win } = await openApp();
  try {
    const $ = (id) => doc.getElementById(id);
    const dt = new win.DataTransfer();
    dt.items.add(new win.File([new Uint8Array([1, 2, 3])], 'broken.jpg', { type: 'image/jpeg' }));
    $('fileInput').files = dt.files;
    $('fileInput').dispatchEvent(new win.Event('change'));
    await waitFor(() => $('status').textContent.startsWith('この写真は読み込めませんでした'), 'エラーの表示');
    assert(!$('fileInput').disabled, '選び直せない');
    assert($('saveButton').disabled, '写真が無いのに［保存］を押せる');
    await pickFile(doc, win, 'fixtures/plain.png', 'shot.png');
    await waitFor(() => $('status').textContent === '64×48', 'PNG の読み込み');
    // 大きい写真でも、プレビューは長い辺 2048 画素に縮める
    await pickFile(doc, win, 'fixtures/big_8064x6048.jpg', 'big.jpg');
    await waitFor(() => $('status').textContent === '8064×6048', '大きい写真の読み込み');
    assertEqual([$('preview').width, $('preview').height], [2048, 1536], 'プレビューの大きさ');
  } finally {
    frame.remove();
  }
});
