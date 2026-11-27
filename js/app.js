// 画面の操作をつなぐだけ（計算は持たない）
import { NEUTRAL, FIGHT_CLUB } from './params.js';
import { createGrader } from './grader.js';
import { exportFullRes } from './export.js';

const PREVIEW_LONG_SIDE = 2048;

const el = {
  preview: document.getElementById('preview'),
  placeholder: document.getElementById('placeholder'),
  fileInput: document.getElementById('fileInput'),
  pickLabel: document.getElementById('pickLabel'),
  presetFightClub: document.getElementById('presetFightClub'),
  saveButton: document.getElementById('saveButton'),
  shareButton: document.getElementById('shareButton'),
  status: document.getElementById('status'),
};

const state = {
  grader: null,
  image: null,        // 読み込んだ写真（HTMLImageElement）
  imageUrl: null,
  fileBuffer: null,   // 元のファイルの中身（撮影日時を読むため）
  fileName: '',
  params: { ...NEUTRAL },
  preset: null,
  scale: 1,
  busy: false,        // 読み込み中・保存の準備中
  output: null,       // 保存の準備ができた写真（File）
};

function setStatus(text) {
  el.status.textContent = text;
}

function getGrader() {
  if (!state.grader) state.grader = createGrader(el.preview);
  return state.grader;
}

function renderPreview() {
  if (!state.image) return;
  getGrader().render(state.params, {
    fullWidth: state.image.naturalWidth,
    fullHeight: state.image.naturalHeight,
    offsetX: 0,
    offsetY: 0,
    scale: state.scale,
  });
}

// 処理中は［保存］［写真を選ぶ］［FIGHT CLUB］を押せなくする（二重に走らないため）
function setBusy(busy) {
  state.busy = busy;
  el.saveButton.disabled = busy || !state.image;
  el.fileInput.disabled = busy;
  el.pickLabel.setAttribute('aria-disabled', busy ? 'true' : 'false');
  el.presetFightClub.disabled = busy || !state.image;
}

function clearOutput() {
  state.output = null;
  el.shareButton.hidden = true;
}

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
    const [buffer, img] = await Promise.all([
      file.arrayBuffer(),
      (async () => {
        const im = new Image();
        im.src = url;
        await im.decode();
        return im;
      })(),
    ]);
    const { canvas, scale } = makePreviewSource(img);
    getGrader().setSource(canvas);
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
    clearOutput();
    renderPreview();
    setStatus(`${img.naturalWidth}×${img.naturalHeight}`);
  } catch (e) {
    URL.revokeObjectURL(url);
    setStatus('この写真は読み込めませんでした' + (e && e.message ? `（${e.message}）` : ''));
  } finally {
    setBusy(false);
  }
}

function applyFightClub() {
  if (state.busy || !state.image) return;
  state.params = { ...FIGHT_CLUB };
  state.preset = 'fightclub';
  el.presetFightClub.setAttribute('aria-pressed', 'true');
  clearOutput();   // 色を変えたら、前に準備した保存用の写真は使わない
  renderPreview();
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
    const blob = await exportFullRes(state.image, state.fileBuffer, state.params, (p) => {
      setStatus(`保存の準備中… ${Math.floor(p * 100)}%`);
    });
    state.output = new File([blob], outputName(state.fileName), { type: 'image/jpeg' });
    const sec = ((performance.now() - t0) / 1000).toFixed(1);
    setStatus(`保存の準備ができました（${sec}秒）。［共有］→「画像を保存」で写真に入ります`);
    el.shareButton.hidden = false;
  } catch (e) {
    setStatus('保存できませんでした' + (e && e.message ? `（${e.message}）` : ''));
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

el.fileInput.addEventListener('change', () => {
  const file = el.fileInput.files && el.fileInput.files[0];
  el.fileInput.value = '';   // 同じ写真をもう一度選んでも読み込めるように
  loadFile(file);
});
el.presetFightClub.addEventListener('click', applyFightClub);
el.saveButton.addEventListener('click', save);
el.shareButton.addEventListener('click', share);
