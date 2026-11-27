// 画面の操作をつなぐだけ（計算は持たない）
import { PARAMS, NEUTRAL, BUILTIN_PRESETS, clampParams, isValidTarget } from './params.js';
import { createGrader } from './grader.js';
import { exportFullRes } from './export.js';
import { listPresets, savePreset, deletePreset } from './presets-store.js';
import { createMeter } from './auto-exposure.js';

const PREVIEW_LONG_SIDE = 2048;

// スライダーのグループ（画面のタブ）。HSL は色ごとに切り替える
const HSL_COLORS = [
  ['Red', '赤'], ['Orange', 'オレンジ'], ['Yellow', '黄'],
  ['Green', '緑'], ['Cyan', 'シアン'], ['Blue', '青'],
];
const GROUPS = [
  { id: 'basic', label: '基本', keys: ['exposure', 'contrast', 'blacks', 'whites'] },
  { id: 'color', label: '色', keys: ['temperature', 'tint', 'saturation', 'vibrance'] },
  { id: 'grading', label: 'カラーグレーディング', keys: ['shadowHue', 'shadowAmount', 'highlightHue', 'highlightAmount'] },
  { id: 'hsl', label: 'HSL', keys: HSL_COLORS.flatMap(([c]) => [`hsl${c}_hue`, `hsl${c}_sat`, `hsl${c}_lum`]) },
  { id: 'effects', label: '効果', keys: ['vignette', 'grainAmount', 'grainSize'] },
];
// どのグループにも入っていない key があれば「基本」に入れる（スライダーが無くならないように）
for (const p of PARAMS) {
  if (!GROUPS.some((g) => g.keys.includes(p.key))) GROUPS[0].keys.push(p.key);
}

const el = {
  photo: document.getElementById('photoArea'),
  preview: document.getElementById('preview'),
  splitLine: document.getElementById('splitLine'),
  hint: document.getElementById('hint'),
  placeholder: document.getElementById('placeholder'),
  fileInput: document.getElementById('fileInput'),
  pickLabel: document.getElementById('pickLabel'),
  presets: document.getElementById('presets'),
  autoToggle: document.getElementById('autoToggle'),
  groupTabs: document.getElementById('groupTabs'),
  sliders: document.getElementById('sliders'),
  saveButton: document.getElementById('saveButton'),
  shareButton: document.getElementById('shareButton'),
  status: document.getElementById('status'),
  nameDialog: document.getElementById('nameDialog'),
  presetName: document.getElementById('presetName'),
  nameError: document.getElementById('nameError'),
  deleteDialog: document.getElementById('deleteDialog'),
  deleteText: document.getElementById('deleteText'),
};

const state = {
  grader: null,
  image: null,        // 読み込んだ写真（HTMLImageElement）
  imageUrl: null,
  fileBuffer: null,   // 元のファイルの中身（撮影日時を読むため）
  fileName: '',
  params: { ...NEUTRAL },
  preset: null,       // 選んでいるプリセットの名前（スライダーを動かすと外れる）
  base: null,         // 最後に当てたプリセット { name, params, target? }（スライダーを動かしても外れない。自動補正の切り替えで使う）
  auto: true,         // 明るさの自動補正（初めは入）
  meterOk: false,     // 自動補正のための小さな版を用意できたか
  scale: 1,
  busy: false,        // 読み込み中・保存の準備中
  output: null,       // 保存の準備ができた写真（File）
  renderQueued: false,
  split: 0,           // 比較の線の位置（0〜1。0 は比較なし＝全体が加工後）
  holdOriginal: false, // 長押し中（全体を元の写真に）
};

const LONG_PRESS_MS = 400;   // 長押しとみなす時間
const DRAG_START_PX = 8;     // これより指が動いたら「線を動かす」とみなす
const SPLIT_OFF = 0.03;      // 線を左の端のここまで戻したら比較をやめる

const sliderInputs = new Map();   // key → input

function setStatus(text) {
  el.status.textContent = text;
}

// エラーの知らせ：このアプリが書いた日本語の文だけを出す（ブラウザーの英語のエラー文は出さない）
function friendly(e, fallback) {
  const msg = e && e.message ? String(e.message) : '';
  return /[぀-ヿ一-鿿]/.test(msg) ? msg : fallback;
}

function getGrader() {
  if (!state.grader) state.grader = createGrader(el.preview);
  return state.grader;
}

let meter = null;
function getMeter() {
  if (!meter) meter = createMeter();
  return meter;
}

// ---- 明るさの自動補正 ----

// 自動補正が効くプリセットか（目標の明るさを持っている。修正1 までに保存した自分のプリセットは持っていない）
function hasTarget(p) {
  return !!p && isValidTarget(p.target);
}

// state.base（最後に当てたプリセット）の露出を基準に、自動で足し引きした露出を state.params に入れる。
// 自動補正が切・目標が無いときは、プリセットの固定の露出にする
function setExposureFromBase() {
  const p = state.base;
  if (!p) return;
  const fixed = clampParams(p.params).exposure;
  state.params.exposure = fixed;
  if (!state.auto || !hasTarget(p) || !state.image) return;
  try {
    if (!state.meterOk) throw new Error('no meter');
    const r = getMeter().solve({ ...state.params, exposure: fixed }, p.target);
    state.params.exposure = r.exposure;
  } catch {
    state.params.exposure = fixed;
    setStatus('明るさの自動補正ができませんでした（プリセットの値のまま当てました）');
  }
}

function renderPreview() {
  if (!state.image) return;
  getGrader().render(state.params, {
    fullWidth: state.image.naturalWidth,
    fullHeight: state.image.naturalHeight,
    offsetX: 0,
    offsetY: 0,
    scale: state.scale,
    split: state.holdOriginal ? 1 : state.split,
  });
}

// ---- ビフォー／アフター（左右の線・長押し）----

function placeSplitLine() {
  if (!state.image || state.split <= 0) {
    el.splitLine.hidden = true;
    return;
  }
  const area = el.photo.getBoundingClientRect();
  const r = el.preview.getBoundingClientRect();
  el.splitLine.hidden = false;
  el.splitLine.style.left = `${r.left - area.left + r.width * state.split - 0.5}px`;
  el.splitLine.style.top = `${r.top - area.top}px`;
  el.splitLine.style.height = `${r.height}px`;
}

function splitAt(clientX) {
  const r = el.preview.getBoundingClientRect();
  return r.width > 0 ? Math.min(1, Math.max(0, (clientX - r.left) / r.width)) : 0;
}

function setHold(on) {
  if (state.holdOriginal === on) return;
  state.holdOriginal = on;
  el.hint.hidden = !on;
  el.splitLine.style.visibility = on ? 'hidden' : '';
  scheduleRender();
}

const touch = { id: null, x0: 0, dragging: false, timer: 0 };

function endTouch() {
  clearTimeout(touch.timer);
  touch.id = null;
  if (touch.dragging && state.split < SPLIT_OFF) {
    state.split = 0;   // 左の端まで戻したら比較をやめる
    placeSplitLine();
    scheduleRender();
  }
  touch.dragging = false;
  setHold(false);
}

el.photo.addEventListener('pointerdown', (e) => {
  if (!state.image || touch.id !== null) return;
  touch.id = e.pointerId;
  touch.x0 = e.clientX;
  touch.dragging = false;
  try { el.photo.setPointerCapture(e.pointerId); } catch { /* 試験の作り物の指では使えない */ }
  clearTimeout(touch.timer);
  touch.timer = setTimeout(() => {
    if (touch.id !== null && !touch.dragging) setHold(true);
  }, LONG_PRESS_MS);
});

el.photo.addEventListener('pointermove', (e) => {
  if (e.pointerId !== touch.id || state.holdOriginal) return;
  if (!touch.dragging) {
    if (Math.abs(e.clientX - touch.x0) < DRAG_START_PX) return;
    touch.dragging = true;   // 線を動かしたら長押しにしない
    clearTimeout(touch.timer);
  }
  state.split = splitAt(e.clientX);
  placeSplitLine();
  scheduleRender();
});

for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  el.photo.addEventListener(type, (e) => {
    if (e.pointerId === touch.id) endTouch();
  });
}
el.photo.addEventListener('contextmenu', (e) => e.preventDefault());
window.addEventListener('resize', placeSplitLine);

// スライダーを続けて動かしても、描き直しは画面の1こまに1回にまとめる
function scheduleRender() {
  if (state.renderQueued) return;
  state.renderQueued = true;
  requestAnimationFrame(() => {
    state.renderQueued = false;
    renderPreview();
  });
}

// ---- スライダー ----

function formatValue(def, v) {
  const decimals = def.step >= 1 ? 0 : def.step >= 0.1 ? 1 : 2;
  let s = Number(v).toFixed(decimals);
  if (def.min < 0 && v > 0) s = '+' + s;
  if (/Hue$|_hue$/.test(def.key)) s += '°';
  return s;
}

function buildSliders() {
  const defs = new Map(PARAMS.map((p) => [p.key, p]));
  for (const g of GROUPS) {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'tab';
    tab.dataset.group = g.id;
    tab.setAttribute('role', 'tab');
    tab.textContent = g.label;
    tab.addEventListener('click', () => showGroup(g.id));
    el.groupTabs.appendChild(tab);

    const box = document.createElement('div');
    box.className = 'group';
    box.dataset.group = g.id;
    box.setAttribute('role', 'tabpanel');

    if (g.id === 'hsl') {
      const colors = document.createElement('div');
      colors.className = 'hsl-colors';
      colors.id = 'hslColors';
      for (const [c, name] of HSL_COLORS) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'chip';
        b.dataset.color = c;
        b.textContent = name;
        b.addEventListener('click', () => showHslColor(c));
        colors.appendChild(b);
      }
      box.appendChild(colors);
    }

    for (const key of g.keys) {
      const def = defs.get(key);
      if (!def) continue;
      const row = document.createElement('div');
      row.className = 'slider';
      row.dataset.key = key;
      const m = /^hsl([A-Za-z]+)_/.exec(key);
      if (m) row.dataset.color = m[1];

      const label = document.createElement('label');
      label.htmlFor = `s-${key}`;
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = def.label;
      const value = document.createElement('span');
      value.className = 'value';
      value.textContent = formatValue(def, def.neutral);
      label.append(name, value);

      const input = document.createElement('input');
      input.type = 'range';
      input.id = `s-${key}`;
      input.dataset.key = key;
      input.min = String(def.min);
      input.max = String(def.max);
      input.step = String(def.step);
      input.value = String(def.neutral);
      input.disabled = true;
      input.addEventListener('input', () => {
        const v = Number(input.value);
        state.params[key] = v;
        value.textContent = formatValue(def, v);
        selectPreset(null);
        clearOutput();   // 色を変えたら、前に準備した保存用の写真は使わない
        scheduleRender();
      });

      row.append(label, input);
      box.appendChild(row);
      sliderInputs.set(key, input);
    }
    el.sliders.appendChild(box);
  }
  showGroup(GROUPS[0].id);
  showHslColor(HSL_COLORS[0][0]);
}

function showGroup(id) {
  for (const t of el.groupTabs.querySelectorAll('[data-group]')) {
    t.setAttribute('aria-selected', t.dataset.group === id ? 'true' : 'false');
  }
  for (const box of el.sliders.querySelectorAll('.group')) box.hidden = box.dataset.group !== id;
}

function showHslColor(c) {
  for (const b of el.sliders.querySelectorAll('#hslColors [data-color]')) {
    b.setAttribute('aria-pressed', b.dataset.color === c ? 'true' : 'false');
  }
  for (const row of el.sliders.querySelectorAll('.slider[data-color]')) row.hidden = row.dataset.color !== c;
}

// スライダーの位置と値の表示を state.params に合わせる
function syncSliders() {
  const defs = new Map(PARAMS.map((p) => [p.key, p]));
  for (const [key, input] of sliderInputs) {
    input.value = String(state.params[key]);
    input.closest('.slider').querySelector('.value').textContent = formatValue(defs.get(key), state.params[key]);
  }
}

// ---- プリセット ----

const PRESET_LONG_PRESS_MS = 600;   // 自分のプリセットを長押しで削除の確認

function allPresets() {
  return [
    ...BUILTIN_PRESETS.map((p) => ({ ...p, builtin: true })),
    ...listPresets().map((p) => ({ ...p, builtin: false })),
  ];
}

// 自分のプリセットのボタン：長押しで削除の確認。長押しのあとの「押した」は無視する
function attachLongPress(button, preset) {
  let timer = 0;
  let fired = false;
  const cancel = () => clearTimeout(timer);
  button.addEventListener('pointerdown', () => {
    fired = false;
    cancel();
    timer = setTimeout(() => {
      fired = true;
      openDeleteDialog(preset.name);
    }, PRESET_LONG_PRESS_MS);
  });
  for (const type of ['pointerup', 'pointerleave', 'pointercancel']) button.addEventListener(type, cancel);
  button.addEventListener('click', (e) => {
    if (fired) {
      fired = false;
      e.stopImmediatePropagation();
    }
  }, true);
  button.addEventListener('contextmenu', (e) => e.preventDefault());
}

function renderPresets() {
  el.presets.textContent = '';
  for (const p of allPresets()) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'preset' + (p.builtin ? ' builtin' : ' mine');
    b.dataset.preset = p.name;
    b.textContent = p.name;
    b.setAttribute('aria-pressed', state.preset === p.name ? 'true' : 'false');
    if (!p.builtin) attachLongPress(b, p);
    b.addEventListener('click', () => applyPreset(p));
    el.presets.appendChild(b);
  }
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'preset add';
  add.id = 'addPreset';
  add.textContent = '＋';
  add.setAttribute('aria-label', 'いまの調整をプリセットとして保存');
  add.addEventListener('click', openNameDialog);
  el.presets.appendChild(add);
  updateEnabled();
  // 選んでいるプリセットが列の外に隠れていたら見える所まで動かす
  const selected = el.presets.querySelector('[aria-pressed="true"]');
  if (selected) {
    const r = selected.getBoundingClientRect();
    const box = el.presets.getBoundingClientRect();
    if (r.right > box.right) el.presets.scrollLeft += r.right - box.right;
    else if (r.left < box.left) el.presets.scrollLeft -= box.left - r.left;
  }
}

// ---- 自分のプリセット：名前を付けて保存・削除 ----

function openNameDialog() {
  if (state.busy || !state.image) return;
  el.nameError.textContent = '';
  el.presetName.value = '';
  el.nameDialog.hidden = false;
  el.presetName.focus();
}

function closeNameDialog() {
  el.nameDialog.hidden = true;
}

function confirmName() {
  const name = el.presetName.value.trim();
  if (BUILTIN_PRESETS.some((p) => p.name === name)) {
    el.nameError.textContent = '最初から入っているプリセットと同じ名前は使えません';
    return;
  }
  try {
    const overwrite = listPresets().some((p) => p.name === name);
    // いまの写真に当てた結果の明るさの中央値を、自動補正の目標として一緒に保存する
    let target;
    try {
      if (state.meterOk) target = getMeter().median(state.params);
    } catch { target = undefined; /* 測れなくても値は保存する（自動補正は効かない） */ }
    savePreset(name, state.params, target);
    closeNameDialog();
    state.preset = name;
    state.base = listPresets().find((p) => p.name === name) || null;
    renderPresets();
    setStatus(overwrite ? `「${name}」を上書きしました` : `「${name}」を保存しました`);
  } catch (e) {
    el.nameError.textContent = friendly(e, '保存できませんでした');
  }
}

let deleteTarget = null;

function openDeleteDialog(name) {
  if (state.busy) return;
  deleteTarget = name;
  el.deleteText.textContent = `プリセット「${name}」を消しますか？`;
  el.deleteDialog.hidden = false;
}

function closeDeleteDialog() {
  deleteTarget = null;
  el.deleteDialog.hidden = true;
}

function confirmDelete() {
  const name = deleteTarget;
  closeDeleteDialog();
  if (!name) return;
  try {
    deletePreset(name);
    if (state.preset === name) state.preset = null;
    renderPresets();
    setStatus(`「${name}」を消しました`);
  } catch (e) {
    setStatus(friendly(e, '消せませんでした'));
  }
}

function selectPreset(name) {
  state.preset = name;
  for (const b of el.presets.querySelectorAll('[data-preset]')) {
    b.setAttribute('aria-pressed', b.dataset.preset === name ? 'true' : 'false');
  }
}

// プリセットを当てる：手で動かした値は捨てて「そのプリセットの値＋自動の足し引き（露出）」にする
function applyPreset(p) {
  if (state.busy || !state.image) return;
  state.base = p;
  state.params = { ...NEUTRAL, ...p.params };
  setExposureFromBase();
  syncSliders();
  selectPreset(p.name);
  clearOutput();
  renderPreview();
}

// ---- 押せる・押せない ----

// 処理中は［保存］［写真を選ぶ］・プリセット・スライダーを押せなくする（二重に走らないため）
function updateEnabled() {
  const off = state.busy || !state.image;
  el.saveButton.disabled = off;
  el.fileInput.disabled = state.busy;
  el.pickLabel.setAttribute('aria-disabled', state.busy ? 'true' : 'false');
  for (const b of el.presets.querySelectorAll('button')) b.disabled = off;
  for (const input of sliderInputs.values()) input.disabled = off;
  el.autoToggle.disabled = state.busy;
}

// 自動補正の入・切：入にすると「プリセットの露出＋自動の足し引き」、切るとプリセットの固定の露出に戻す。
// 露出のほかのスライダーはそのまま。プリセットを当てる前・目標の無いプリセットでは値を変えない
function onAutoToggle() {
  state.auto = el.autoToggle.checked;
  if (state.busy || !state.image || !hasTarget(state.base)) return;
  setExposureFromBase();
  syncSliders();
  clearOutput();
  scheduleRender();
}

function setBusy(busy) {
  state.busy = busy;
  updateEnabled();
}

function clearOutput() {
  state.output = null;
  el.shareButton.hidden = true;
}

// ---- 写真の読み込み ----

// 長い辺を 2048 画素ほどに縮めた画像を作る（これを色付けして見せる）
function makePreviewSource(img) {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const scale = Math.min(1, PREVIEW_LONG_SIDE / Math.max(w, h));
  const pw = Math.max(1, Math.round(w * scale));
  const ph = Math.max(1, Math.round(h * scale));
  const c = document.createElement('canvas');
  c.width = pw;
  c.height = ph;
  const ctx = c.getContext('2d', { alpha: false });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, pw, ph);
  return { canvas: c, scale: pw / w };
}

async function loadFile(file) {
  if (!file || state.busy) return;
  setBusy(true);
  setStatus('写真を読み込み中…');
  const url = URL.createObjectURL(file);
  try {
    let img;
    let buffer;
    try {
      [buffer, img] = await Promise.all([
        file.arrayBuffer(),
        (async () => {
          const im = new Image();
          im.src = url;
          await im.decode();
          return im;
        })(),
      ]);
    } catch {
      throw new Error('この写真は読み込めませんでした。別の写真を選んでください');
    }
    // とても横長・縦長の写真（パノラマなど）は、この端末の GPU で扱えないので対象外
    const max = getGrader().maxSize;
    if (img.naturalWidth > max || img.naturalHeight > max) {
      throw new Error(`この写真は大きすぎて扱えません（${img.naturalWidth}×${img.naturalHeight}。この端末では幅・高さ ${max} 画素まで）`);
    }
    const { canvas, scale } = makePreviewSource(img);
    getGrader().setSource(canvas);
    // 自動補正で明るさを測るための小さな版（用意できなくても、写真はふつうに使える）
    try {
      getMeter().setSource(canvas, img.naturalWidth, img.naturalHeight);
      state.meterOk = true;
    } catch {
      state.meterOk = false;
    }
    canvas.width = 0;
    canvas.height = 0;

    if (state.imageUrl) URL.revokeObjectURL(state.imageUrl);
    state.image = img;
    state.imageUrl = url;
    state.fileBuffer = buffer;
    state.fileName = file.name || 'photo';
    state.scale = scale;

    el.preview.hidden = false;
    el.placeholder.hidden = true;
    state.split = 0;   // 新しい写真は比較なしで見せる
    placeSplitLine();
    clearOutput();
    setStatus(`${img.naturalWidth}×${img.naturalHeight}`);
    // 自動補正が入なら、新しい写真で測り直す（手で動かした露出は捨てて「プリセットの値＋自動」に）
    if (state.auto && hasTarget(state.base)) {
      setExposureFromBase();
      syncSliders();
    }
    renderPreview();
  } catch (e) {
    URL.revokeObjectURL(url);
    setStatus(friendly(e, 'この写真は読み込めませんでした。別の写真を選んでください'));
  } finally {
    setBusy(false);
  }
}

// ---- 保存（［保存］で準備 → ［共有］で写真アプリへ）----

function outputName(original) {
  const base = String(original || 'photo').replace(/\.[^.]*$/, '').replace(/[\\/:*?"<>|]/g, '_') || 'photo';
  return `${base}_FC.jpg`;
}

async function save() {
  if (state.busy || !state.image) return;
  setBusy(true);
  clearOutput();
  const t0 = performance.now();
  try {
    setStatus('保存の準備中… 0%');
    // 保存中に値が変わらないよう、写しを渡す
    const params = Object.freeze({ ...state.params });
    const blob = await exportFullRes(state.image, state.fileBuffer, params, (p) => {
      setStatus(`保存の準備中… ${Math.floor(p * 100)}%`);
    });
    state.output = new File([blob], outputName(state.fileName), { type: 'image/jpeg' });
    const sec = ((performance.now() - t0) / 1000).toFixed(1);
    setStatus(`保存の準備ができました（${sec}秒）。［共有］→「画像を保存」で写真に入ります`);
    el.shareButton.hidden = false;
  } catch (e) {
    setStatus(friendly(e, '保存できませんでした。もう一度［保存］を押してください'));
  } finally {
    setBusy(false);
  }
}

function download(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

async function share() {
  const file = state.output;
  if (!file || state.busy) return;
  const data = { files: [file] };
  if (navigator.canShare && navigator.share && navigator.canShare(data)) {
    try {
      await navigator.share(data);
    } catch (e) {
      if (e && e.name === 'AbortError') return;   // 共有の画面を閉じただけ
      setStatus('共有の画面を開けなかったので、ダウンロードします');
      download(file);
    }
  } else {
    download(file);
  }
}

// ---- 起動 ----

buildSliders();
renderPresets();

el.fileInput.addEventListener('change', () => {
  const file = el.fileInput.files && el.fileInput.files[0];
  el.fileInput.value = '';   // 同じ写真をもう一度選んでも読み込めるように
  loadFile(file);
});
el.autoToggle.checked = state.auto;
el.autoToggle.addEventListener('change', onAutoToggle);
el.saveButton.addEventListener('click', save);
el.shareButton.addEventListener('click', share);
document.getElementById('nameOk').addEventListener('click', confirmName);
document.getElementById('nameCancel').addEventListener('click', closeNameDialog);
el.presetName.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.isComposing) {   // 日本語の変換中の Enter は除く
    e.preventDefault();
    confirmName();
  }
});
document.getElementById('deleteOk').addEventListener('click', confirmDelete);
document.getElementById('deleteCancel').addEventListener('click', closeDeleteDialog);

// 電波が無くても開けるように、アプリのファイルを端末に保存する仕組み（sw.js）を登録する
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => { /* 登録できなくても、ふつうに使える */ });
}
