import { test, assert, assertEqual, assertClose, note } from './harness.js';
import { readCaptureDate } from '../js/exif.js';
import { PARAMS, BUILTIN_PRESETS } from '../js/params.js';
import { meanRGB, readRegion, loadImage, canvasFromRGBA, photoLikeRGBA } from './util.js';
import { medianLuma } from '../js/auto-exposure.js';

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

// プリセットのボタン（表示名で探す）
function presetButton(doc, name) {
  return [...doc.querySelectorAll('#presets [data-preset]')].find((b) => b.dataset.preset === name) || null;
}

function sliders(doc) {
  return [...doc.querySelectorAll('#sliders input[type="range"]')];
}

const nextFrame = (win) => new Promise((r) => win.requestAnimationFrame(() => r()));

// 写真を読み込んだ状態の画面を開く
async function openWithPhoto(path = 'fixtures/exif_iphone.jpg', size = '300×200') {
  const app = await openApp();
  await pickFile(app.doc, app.win, path, 'IMG_0001.JPG');
  await waitFor(() => app.doc.getElementById('status').textContent === size, '読み込み完了');
  return app;
}

test('画面：GPU の上限より幅が大きい写真（パノラマ）は「大きすぎて扱えません」と知らせて保存しない', async () => {
  const { frame, doc, win } = await openApp();
  try {
    const $ = (id) => doc.getElementById(id);
    const gl = document.createElement('canvas').getContext('webgl2');
    const max = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    const c = document.createElement('canvas');
    c.width = max + 16;
    c.height = 64;
    c.getContext('2d').fillRect(0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.8));
    c.width = 0;
    const dt = new win.DataTransfer();
    dt.items.add(new win.File([blob], 'pano.jpg', { type: 'image/jpeg' }));
    chooseFile(doc, win, dt.files);
    await waitFor(() => $('status').textContent.includes('大きすぎて扱えません'), '知らせ');
    note($('status').textContent);
    assert($('saveButton').disabled, '［保存］を押せる');
    assert(!$('fileInput').disabled, '選び直せない');
  } finally {
    frame.remove();
  }
});

// ---- ビフォー／アフター ----

function pointer(win, target, type, clientX, clientY) {
  target.dispatchEvent(new win.PointerEvent(type, {
    bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX, clientY,
  }));
}

// プレビューの列ごとに、元画像との差（列の平均）を返す
async function columnDiffs(doc, original) {
  const W = 300, H = 200;
  const a = await readRegion(doc.getElementById('preview'), 0, 0, W, H);
  const b = await readRegion(original, 0, 0, W, H);
  const cols = new Float64Array(W);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      cols[x] += (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / (3 * H);
    }
  }
  return cols;
}

test('比較：線の位置 0.3 のとき左 30% が元画像の画素、右が加工後', async () => {
  const { frame, doc, win } = await openWithPhoto();
  try {
    const original = await loadImage('fixtures/exif_iphone.jpg');
    presetButton(doc, 'FIGHT CLUB').click();
    const area = doc.getElementById('photoArea');
    const r = doc.getElementById('preview').getBoundingClientRect();
    const y = r.top + r.height / 2;
    pointer(win, area, 'pointerdown', r.left + r.width * 0.7, y);
    pointer(win, area, 'pointermove', r.left + r.width * 0.5, y);
    pointer(win, area, 'pointermove', r.left + r.width * 0.3, y);
    await sleep(600);   // 長押しの時間を過ぎても、線を動かしたので長押しにならない
    pointer(win, area, 'pointerup', r.left + r.width * 0.3, y);
    await nextFrame(win);
    await nextFrame(win);
    const cols = await columnDiffs(doc, original);
    const left = Math.max(...cols.slice(0, 88));
    const right = Math.min(...cols.slice(92));
    note(`元との差：左 30% の列の最大 ${left.toFixed(2)} / 右の列の最小 ${right.toFixed(2)}`);
    assert(left <= 1, `左 30% が元画像でない（差 ${left.toFixed(2)}）`);
    assert(right > 10, `右が加工後でない（差 ${right.toFixed(2)}）`);
    const line = doc.getElementById('splitLine');
    assert(!line.hidden, '線が出ていない');
    const lr = line.getBoundingClientRect();
    assertClose(lr.left + lr.width / 2, r.left + r.width * 0.3, 2, '線の位置');
    // 左の端まで戻すと比較をやめる（全体が加工後）
    pointer(win, area, 'pointerdown', r.left + r.width * 0.3, y);
    pointer(win, area, 'pointermove', r.left + r.width * 0.15, y);
    pointer(win, area, 'pointermove', r.left - 5, y);
    pointer(win, area, 'pointerup', r.left - 5, y);
    await nextFrame(win);
    await nextFrame(win);
    const cols2 = await columnDiffs(doc, original);
    assert(Math.min(...cols2) > 10, '左の端に戻しても元画像が残る');
    assert(line.hidden, '線が消えない');
  } finally {
    frame.remove();
  }
});

test('比較：長押し中は全体が元画像、指を離すと戻る', async () => {
  const { frame, doc, win } = await openWithPhoto();
  try {
    const original = await loadImage('fixtures/exif_iphone.jpg');
    presetButton(doc, 'FIGHT CLUB WARM').click();
    const area = doc.getElementById('photoArea');
    const r = doc.getElementById('preview').getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    pointer(win, area, 'pointerdown', x, y);
    await sleep(200);
    let cols = await columnDiffs(doc, original);
    assert(Math.min(...cols) > 10, '0.2 秒で元画像に替わった（早すぎる）');
    await sleep(400);
    cols = await columnDiffs(doc, original);
    note(`長押し中の元との差：列の最大 ${Math.max(...cols).toFixed(2)}`);
    assert(Math.max(...cols) <= 1, '長押し中に全体が元画像にならない');
    pointer(win, area, 'pointerup', x, y);
    await nextFrame(win);
    await nextFrame(win);
    cols = await columnDiffs(doc, original);
    assert(Math.min(...cols) > 10, '指を離しても加工後に戻らない');
  } finally {
    frame.remove();
  }
});

// ---- 自分のプリセット（画面）----

test('画面：自分のプリセットを［＋］で保存 → 呼び出し → 開き直しても残る → 長押しで削除', async () => {
  const KEY = 'fcphoto.presets.v1';
  const saved = localStorage.getItem(KEY);
  localStorage.removeItem(KEY);
  let app = null;
  try {
    app = await openWithPhoto();
    let { doc, win } = app;
    const $ = (id) => doc.getElementById(id);
    // 値を変えてから［＋］→ 名前 → 保存
    presetButton(doc, 'FIGHT CLUB WARM').click();
    const ex = sliders(doc).find((x) => x.dataset.key === 'exposure');
    ex.value = '-0.4';
    ex.dispatchEvent(new win.Event('input', { bubbles: true }));
    $('addPreset').click();
    assert(!$('nameDialog').hidden, '名前の入力が出ない');
    $('presetName').value = '';
    $('nameOk').click();
    assert(!$('nameDialog').hidden, '空の名前で閉じた');
    assert($('nameError').textContent.length > 0, '空の名前の知らせが無い');
    $('presetName').value = 'FIGHT CLUB';
    $('nameOk').click();
    assert(!$('nameDialog').hidden, '最初から入っているプリセットと同じ名前で保存できた');
    $('presetName').value = '自分1';
    $('nameOk').click();
    assert($('nameDialog').hidden, '保存しても閉じない');
    const mine = presetButton(doc, '自分1');
    assert(mine, '自分のプリセットのボタンが出ない');
    assertEqual(mine.getAttribute('aria-pressed'), 'true', '保存したプリセットが選ばれている');

    // 別のプリセットに替えてから呼び出す
    presetButton(doc, 'FIGHT CLUB').click();
    presetButton(doc, '自分1').click();
    assertEqual(Number(sliders(doc).find((x) => x.dataset.key === 'exposure').value), -0.4, '呼び出した露出');
    assertEqual(Number(sliders(doc).find((x) => x.dataset.key === 'temperature').value), 30, '呼び出した色温度（WARM の値）');

    // ページを閉じて開き直しても残る
    app.frame.remove();
    app = await openWithPhoto();
    ({ doc, win } = app);
    const again = presetButton(doc, '自分1');
    assert(again, '開き直すと消えている');

    // 最初から入っているプリセットは長押ししても消せない
    const fc = presetButton(doc, 'FIGHT CLUB');
    pointer(win, fc, 'pointerdown', 5, 5);
    await sleep(800);
    pointer(win, fc, 'pointerup', 5, 5);
    assert(doc.getElementById('deleteDialog').hidden, 'FIGHT CLUB に削除の確認が出た');

    // 長押し → 確認 →［やめる］で残る
    pointer(win, again, 'pointerdown', 5, 5);
    await sleep(800);
    pointer(win, again, 'pointerup', 5, 5);
    again.click();   // 指を離したときの「押した」は無視される
    assert(!doc.getElementById('deleteDialog').hidden, '削除の確認が出ない');
    assert(doc.getElementById('deleteText').textContent.includes('自分1'), '確認に名前が出ない');
    doc.getElementById('deleteCancel').click();
    assert(doc.getElementById('deleteDialog').hidden, '［やめる］で閉じない');
    assert(presetButton(doc, '自分1'), '［やめる］なのに消えた');
    // 長押し → ［消す］
    pointer(win, presetButton(doc, '自分1'), 'pointerdown', 5, 5);
    await sleep(800);
    pointer(win, presetButton(doc, '自分1'), 'pointerup', 5, 5);
    doc.getElementById('deleteOk').click();
    assert(!presetButton(doc, '自分1'), '消えない');
    assertEqual(localStorage.getItem(KEY), '[]', '端末の保存からも消える');
  } finally {
    if (app) app.frame.remove();
    if (saved === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, saved);
  }
});

test('スライダー：PARAMS の数だけスライダーができる', async () => {
  const { frame, doc } = await openApp();
  try {
    const list = sliders(doc);
    assertEqual(list.length, PARAMS.length, 'スライダーの数');
    assertEqual(list.map((s) => s.dataset.key).sort(), PARAMS.map((p) => p.key).sort(), 'スライダーの key（1つずつ）');
    for (const s of list) {
      const def = PARAMS.find((p) => p.key === s.dataset.key);
      assertEqual([Number(s.min), Number(s.max), Number(s.step), Number(s.value)],
        [def.min, def.max, def.step, def.neutral], `範囲と初期値：${def.key}`);
      // 表示名が画面に出ている
      assert(s.closest('.slider').textContent.includes(def.label), `表示名：${def.key}`);
    }
    // グループのタブ
    const tabs = [...doc.querySelectorAll('#groupTabs [data-group]')].map((b) => b.textContent.trim());
    assertEqual(tabs, ['基本', '色', 'カラーグレーディング', 'HSL', '効果'], 'グループ');
  } finally {
    frame.remove();
  }
});

test('スライダー：FIGHT CLUB・FIGHT CLUB WARM を押すと各スライダーの値がそれぞれのプリセットと同じ（露出は自動の足し引き込み・切ると同じ）', async () => {
  const { frame, doc, win } = await openWithPhoto();
  try {
    const toggle = doc.getElementById('autoToggle');
    assert(toggle.checked, '自動補正が初めから入になっていない');
    for (const auto of [true, false]) {
      if (toggle.checked !== auto) {
        toggle.checked = auto;
        toggle.dispatchEvent(new win.Event('change', { bubbles: true }));
      }
      for (const p of BUILTIN_PRESETS) {
        const btn = presetButton(doc, p.name);
        assert(btn, `ボタンが無い：${p.name}`);
        btn.click();
        assertEqual(btn.getAttribute('aria-pressed'), 'true', `選択の表示：${p.name}`);
        for (const s of sliders(doc)) {
          const want = p.params[s.dataset.key];
          if (auto && s.dataset.key === 'exposure') {
            assert(Math.abs(Number(s.value) - want) <= 1.5 + 1e-9, `${p.name} の露出が ±1.5 段の外：${s.value}`);
          } else {
            assertClose(Number(s.value), want, 1e-9, `${p.name} の ${s.dataset.key}（自動補正 ${auto ? '入' : '切'}）`);
          }
        }
      }
    }
  } finally {
    frame.remove();
  }
});

// ---- 明るさの自動補正（画面）----

// 写真に似た模様の JPEG を作る（k で明るさを変える）
async function photoFile(win, k, name = 'IMG_0002.JPG') {
  const c = canvasFromRGBA(photoLikeRGBA(300, 200, k), 300, 200);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.95));
  c.width = 0;
  const dt = new win.DataTransfer();
  dt.items.add(new win.File([blob], name, { type: 'image/jpeg' }));
  return dt.files;
}

async function previewMedian(doc) {
  return medianLuma(await readRegion(doc.getElementById('preview'), 0, 0, 300, 200));
}

function exposureSlider(doc) {
  return sliders(doc).find((x) => x.dataset.key === 'exposure');
}

function setToggle(doc, win, on) {
  const t = doc.getElementById('autoToggle');
  t.checked = on;
  t.dispatchEvent(new win.Event('change', { bubbles: true }));
}

test('自動補正（画面）：暗い写真は露出が上がり、明るい写真は下がる。露出のスライダーに出て動かせる。保存も同じ明るさ', async () => {
  const { frame, doc, win } = await openApp();
  try {
    const $ = (id) => doc.getElementById(id);
    const fc = BUILTIN_PRESETS[0];
    const lines = [];
    for (const k of [0.4, 2.5]) {
      chooseFile(doc, win, await photoFile(win, k));
      await waitFor(() => $('status').textContent === '300×200' && !$('saveButton').disabled, '読み込み完了');
      // 切：固定の値
      setToggle(doc, win, false);
      presetButton(doc, fc.name).click();
      await nextFrame(win);
      const fixedMedian = await previewMedian(doc);
      assertEqual(Number(exposureSlider(doc).value), fc.params.exposure, '切のときの露出');
      // 入：自動の足し引き
      setToggle(doc, win, true);
      await nextFrame(win);
      await nextFrame(win);
      const ex = Number(exposureSlider(doc).value);
      const m = await previewMedian(doc);
      const offset = Math.round((ex - fc.params.exposure) * 100) / 100;
      lines.push(`${k} 倍：中央値 ${fixedMedian.toFixed(1)}→${m.toFixed(1)}、露出 ${ex}（${offset >= 0 ? '+' : ''}${offset} 段）`);
      if (k < 1) assert(offset > 0, `暗い写真で露出が上がらない（${offset}）`);
      else assert(offset < 0, `明るい写真で露出が下がらない（${offset}）`);
      assert(Math.abs(offset) <= 1.5 + 1e-9, '±1.5 段を超えた');
      assert(Math.abs(offset) >= 1.5 - 1e-9 || Math.abs(m - fc.target) <= 15, `中央値 ${m} が 95±15 の外で、端でもない`);
      // 値の表示も自動の値
      const shown = exposureSlider(doc).closest('.slider').querySelector('.value').textContent;
      assertEqual(shown, (ex > 0 ? '+' : '') + ex.toFixed(2), '露出の値の表示');
      // 切ると固定の値に戻る
      setToggle(doc, win, false);
      assertEqual(Number(exposureSlider(doc).value), fc.params.exposure, '切ると固定の露出に戻る');
      setToggle(doc, win, true);
      assertEqual(Number(exposureSlider(doc).value), ex, '入に戻すと同じ自動の値');
    }
    note(lines.join(' / '));

    // 露出のスライダーを手で動かせる → プレビューが変わる
    const s = exposureSlider(doc);
    const m0 = await previewMedian(doc);
    s.value = String(Number(s.value) + 0.5);
    s.dispatchEvent(new win.Event('input', { bubbles: true }));
    await nextFrame(win);
    await nextFrame(win);
    const m1 = await previewMedian(doc);
    assert(m1 > m0 + 3, `露出を手で上げても明るくならない（${m0.toFixed(1)}→${m1.toFixed(1)}）`);

    // 保存（元の大きさ）にも同じ露出：保存した写真の中央値がプレビューとほぼ同じ
    win.navigator.canShare = () => false;
    let downloaded = null;
    win.HTMLAnchorElement.prototype.click = function () { downloaded = { href: this.href }; };
    $('saveButton').click();
    await waitFor(() => !$('shareButton').hidden, '［共有］が出る');
    $('shareButton').click();
    await waitFor(() => downloaded, 'ダウンロード');
    const bm = await createImageBitmap(await (await fetch(downloaded.href)).blob());
    const saved = medianLuma(await readRegion(bm, 0, 0, 300, 200));
    note(`保存した写真の中央値 ${saved.toFixed(1)} / プレビュー ${m1.toFixed(1)}`);
    assertClose(saved, m1, 3, '保存とプレビューの明るさ');
  } finally {
    frame.remove();
  }
});

test('自動補正（画面）：別のプリセットを押すと、手で動かした露出は捨てて「そのプリセットの値＋自動」になる', async () => {
  const { frame, doc, win } = await openApp();
  try {
    const $ = (id) => doc.getElementById(id);
    chooseFile(doc, win, await photoFile(win, 0.4));
    await waitFor(() => $('status').textContent === '300×200' && !$('saveButton').disabled, '読み込み完了');
    presetButton(doc, 'FIGHT CLUB WARM').click();
    const warmAuto = Number(exposureSlider(doc).value);
    presetButton(doc, 'FIGHT CLUB').click();
    const fcAuto = Number(exposureSlider(doc).value);
    // 手で動かす → 別のプリセット
    const s = exposureSlider(doc);
    s.value = '1.7';
    s.dispatchEvent(new win.Event('input', { bubbles: true }));
    presetButton(doc, 'FIGHT CLUB WARM').click();
    assertEqual(Number(exposureSlider(doc).value), warmAuto, 'WARM の自動の値');
    // 手で動かしてから自動補正を切る → そのプリセット（WARM）の固定の露出
    s.value = '1.7';
    s.dispatchEvent(new win.Event('input', { bubbles: true }));
    const contrast = sliders(doc).find((x) => x.dataset.key === 'contrast');
    contrast.value = '10';
    contrast.dispatchEvent(new win.Event('input', { bubbles: true }));
    setToggle(doc, win, false);
    assertEqual(Number(exposureSlider(doc).value), BUILTIN_PRESETS[1].params.exposure, 'WARM の固定の露出に戻る');
    assertEqual(Number(contrast.value), 10, '露出のほかのスライダーはそのまま');
    setToggle(doc, win, true);
    presetButton(doc, 'FIGHT CLUB').click();
    assertEqual(Number(exposureSlider(doc).value), fcAuto, 'FIGHT CLUB の自動の値');
    note(`暗い写真：FIGHT CLUB ${fcAuto}・WARM ${warmAuto}`);
  } finally {
    frame.remove();
  }
});

test('自動補正（画面）：入のとき写真を選び直すと新しい写真で測り直す（手で動かした露出は捨てる）。切のときは測り直さない', async () => {
  const { frame, doc, win } = await openApp();
  try {
    const $ = (id) => doc.getElementById(id);
    const load = async (k, name) => {
      chooseFile(doc, win, await photoFile(win, k, name));
      await waitFor(() => $('status').textContent === '300×200' && !$('saveButton').disabled, `読み込み ${name}`);
      await nextFrame(win);
      await nextFrame(win);
    };
    // 暗い写真で FIGHT CLUB を押したときの自動の値（くらべる基準）
    await load(0.4, 'A.JPG');
    presetButton(doc, 'FIGHT CLUB').click();
    const darkAuto = Number(exposureSlider(doc).value);
    // 明るい写真に替える → 測り直す
    await load(2.5, 'B.JPG');
    presetButton(doc, 'FIGHT CLUB').click();
    const brightAuto = Number(exposureSlider(doc).value);
    // 手で露出・コントラストを動かしてから、暗い写真を選び直す
    const s = exposureSlider(doc);
    s.value = '1.7';
    s.dispatchEvent(new win.Event('input', { bubbles: true }));
    const contrast = sliders(doc).find((x) => x.dataset.key === 'contrast');
    contrast.value = '10';
    contrast.dispatchEvent(new win.Event('input', { bubbles: true }));
    await load(0.4, 'C.JPG');
    note(`暗い写真 ${darkAuto}・明るい写真 ${brightAuto}・選び直し後 ${exposureSlider(doc).value}`);
    assert(darkAuto !== brightAuto, '暗い写真と明るい写真で露出が同じ');
    // コントラストを変えたので、同じ写真でも自動の値は少し違うことがある → プリセットを押し直した値と同じかで見る
    const afterReload = Number(exposureSlider(doc).value);
    assert(afterReload !== 1.7, '手で動かした露出が残った');
    assertEqual(Number(contrast.value), 10, '露出のほかのスライダーはそのまま');
    const m = await previewMedian(doc);
    assert(Math.abs(afterReload - BUILTIN_PRESETS[0].params.exposure) >= 1.5 - 1e-9 || Math.abs(m - 95) <= 15,
      `選び直した写真で目標に近づかない（中央値 ${m.toFixed(1)}・露出 ${afterReload}）`);
    // コントラストを戻して選び直すと、プリセットを押したときと同じ値
    contrast.value = String(BUILTIN_PRESETS[0].params.contrast);
    contrast.dispatchEvent(new win.Event('input', { bubbles: true }));
    await load(0.4, 'D.JPG');
    assertEqual(Number(exposureSlider(doc).value), darkAuto, '選び直しの値＝プリセットを押したときの値');
    // 切のときは測り直さない（手で動かした露出のまま）
    setToggle(doc, win, false);
    s.value = '0.5';
    s.dispatchEvent(new win.Event('input', { bubbles: true }));
    await load(2.5, 'E.JPG');
    assertEqual(Number(exposureSlider(doc).value), 0.5, '切なのに測り直した');
  } finally {
    frame.remove();
  }
});

test('自動補正（画面）：自分のプリセットは目標の明るさも保存し、別の写真で効く。目標の無い古いプリセットは固定の値のまま', async () => {
  const KEY = 'fcphoto.presets.v1';
  const saved = localStorage.getItem(KEY);
  // 修正1 までの形（target が無い）の古いプリセット
  localStorage.setItem(KEY, JSON.stringify([{ name: '古い', params: { ...BUILTIN_PRESETS[0].params, exposure: -0.8 } }]));
  let app = null;
  try {
    app = await openApp();
    const { doc, win } = app;
    const $ = (id) => doc.getElementById(id);
    chooseFile(doc, win, await photoFile(win, 1));
    await waitFor(() => $('status').textContent === '300×200' && !$('saveButton').disabled, '読み込み完了');
    // 古いプリセット：自動補正が入でも保存した値のまま
    presetButton(doc, '古い').click();
    assertEqual(Number(exposureSlider(doc).value), -0.8, '古いプリセットの露出');
    // 切・入を切り替えても変わらない
    setToggle(doc, win, false);
    setToggle(doc, win, true);
    assertEqual(Number(exposureSlider(doc).value), -0.8, '切り替えても古いプリセットの露出のまま');

    // 新しく保存：目標（いまの写真の加工後の中央値）が入る
    presetButton(doc, 'FIGHT CLUB').click();
    const s = exposureSlider(doc);
    s.value = '-0.6';
    s.dispatchEvent(new win.Event('input', { bubbles: true }));
    await nextFrame(win);
    await nextFrame(win);
    const m = await previewMedian(doc);
    $('addPreset').click();
    $('presetName').value = '自分2';
    $('nameOk').click();
    const rows = JSON.parse(localStorage.getItem(KEY));
    const mine = rows.find((r) => r.name === '自分2');
    assert(mine && typeof mine.target === 'number', '目標が保存されていない');
    assertClose(mine.target, m, 4, '目標＝保存したときの加工後の中央値');
    assert(!('target' in rows.find((r) => r.name === '古い')), '古いプリセットに目標が足された');
    // 同じ写真で当て直すと露出は動かない
    presetButton(doc, 'FIGHT CLUB').click();
    presetButton(doc, '自分2').click();
    assertEqual(Number(exposureSlider(doc).value), -0.6, '同じ写真では保存した露出のまま');
    // 暗い写真では露出が上がる
    chooseFile(doc, win, await photoFile(win, 0.4, 'IMG_0003.JPG'));
    await waitFor(() => $('status').textContent === '300×200' && !$('saveButton').disabled, '暗い写真の読み込み');
    presetButton(doc, '自分2').click();
    const ex = Number(exposureSlider(doc).value);
    note(`自分2：目標 ${mine.target}、暗い写真の露出 ${ex}`);
    assert(ex > -0.6, `暗い写真で自分のプリセットの露出が上がらない（${ex}）`);
    // 古いプリセットを同じ名前で保存し直すと目標が入る
    presetButton(doc, '古い').click();
    $('addPreset').click();
    $('presetName').value = '古い';
    $('nameOk').click();
    const again = JSON.parse(localStorage.getItem(KEY)).find((r) => r.name === '古い');
    assert(typeof again.target === 'number', '保存し直しても目標が入らない');
  } finally {
    if (app) app.frame.remove();
    if (saved === null) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, saved);
  }
});

test('スライダー：動かすとプレビューがすぐ変わり、プリセットの選択が外れる', async () => {
  const { frame, doc, win } = await openWithPhoto();
  try {
    presetButton(doc, 'FIGHT CLUB').click();
    await nextFrame(win);
    const before = meanRGB(await readRegion(doc.getElementById('preview'), 0, 0, 300, 200));
    const s = sliders(doc).find((x) => x.dataset.key === 'exposure');
    s.value = '-2';
    s.dispatchEvent(new win.Event('input', { bubbles: true }));
    await nextFrame(win);
    await nextFrame(win);
    const after = meanRGB(await readRegion(doc.getElementById('preview'), 0, 0, 300, 200));
    const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    note(`露出 −2：明るさ ${lum(before).toFixed(1)} → ${lum(after).toFixed(1)}`);
    assert(lum(after) < lum(before) - 3, 'プレビューが暗くならない');
    assertEqual(presetButton(doc, 'FIGHT CLUB').getAttribute('aria-pressed'), 'false', '選択が外れない');
    // 値の表示も変わる
    assert(s.closest('.slider').querySelector('.value').textContent.includes('-2'), '値の表示');
    // HSL は色ごとに切り替える：最初は赤の3本だけが見える
    doc.querySelector('#groupTabs [data-group="hsl"]').click();
    const visible = sliders(doc).filter((x) => !x.closest('.slider').hidden && !x.closest('.group').hidden);
    assertEqual(visible.map((x) => x.dataset.key), ['hslRed_hue', 'hslRed_sat', 'hslRed_lum'], 'HSL の最初の表示');
    doc.querySelector('#hslColors [data-color="Blue"]').click();
    const visible2 = sliders(doc).filter((x) => !x.closest('.slider').hidden && !x.closest('.group').hidden);
    assertEqual(visible2.map((x) => x.dataset.key), ['hslBlue_hue', 'hslBlue_sat', 'hslBlue_lum'], 'HSL の青');
  } finally {
    frame.remove();
  }
});

test('画面：写真を選ぶ → FIGHT CLUB → 保存（処理中は押せない）→ 共有で JPEG', async () => {
  const { frame, doc, win } = await openApp();
  try {
    const $ = (id) => doc.getElementById(id);
    assert($('saveButton').disabled, '写真が無いのに［保存］を押せる');
    assert(presetButton(doc, 'FIGHT CLUB').disabled, '写真が無いのに［FIGHT CLUB］を押せる');
    assert($('shareButton').hidden, '最初から［共有］が出ている');

    await pickFile(doc, win, 'fixtures/exif_iphone.jpg', 'IMG_0001.JPG');
    await waitFor(() => $('status').textContent === '300×200', '読み込み完了');
    assert(!$('preview').hidden, 'プレビューが出ない');
    assert(!$('saveButton').disabled, '［保存］を押せない');

    const before = meanRGB(await readRegion($('preview'), 0, 0, 300, 200));
    presetButton(doc, 'FIGHT CLUB').click();
    assertEqual(presetButton(doc, 'FIGHT CLUB').getAttribute('aria-pressed'), 'true', 'ボタンの選択の表示');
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
    presetButton(doc, 'FIGHT CLUB').click();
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
    // 知らせに英語（ブラウザーのエラー文）が混ざらない（検査記録 No.1）
    assert(!/[A-Za-z]/.test($('status').textContent), `英語が混ざる：${$('status').textContent}`);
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
