// 画面の操作をつなぐだけ（計算は持たない）
import { NEUTRAL, FIGHT_CLUB } from './params.js';
import { createGrader } from './grader.js';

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
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, pw, ph);
  return { canvas: c, scale: pw / w };
}

async function loadFile(file) {
  if (!file) return;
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
    el.presetFightClub.disabled = false;
    renderPreview();
    setStatus(`${img.naturalWidth}×${img.naturalHeight}`);
  } catch (e) {
    URL.revokeObjectURL(url);
    setStatus('この写真は読み込めませんでした' + (e && e.message ? `（${e.message}）` : ''));
  }
}

function applyFightClub() {
  state.params = { ...FIGHT_CLUB };
  state.preset = 'fightclub';
  el.presetFightClub.setAttribute('aria-pressed', 'true');
  renderPreview();
}

el.fileInput.addEventListener('change', () => {
  const file = el.fileInput.files && el.fileInput.files[0];
  el.fileInput.value = '';   // 同じ写真をもう一度選んでも読み込めるように
  loadFile(file);
});

el.presetFightClub.addEventListener('click', applyFightClub);
