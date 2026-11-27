// 試験で使う小道具

// RGBA の配列から 2D canvas を作る
export function canvasFromRGBA(rgba, w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer.slice(0)), w, h), 0, 0);
  return c;
}

// (x, y) から色が決まる模様
export function patternRGBA(w, h, fn) {
  const a = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = fn(x, y);
      const i = (y * w + x) * 4;
      a[i] = r; a[i + 1] = g; a[i + 2] = b; a[i + 3] = 255;
    }
  }
  return a;
}

// 写真に似た模様（明るさの段階＋色の帯）。k で全体の明るさを変える（0.4 倍・2.5 倍の試験画像と同じ作り方）
export function photoLikeRGBA(w, h, k) {
  return patternRGBA(w, h, (x, y) => {
    const t = (x / (w - 1)) * 0.7 + (y / (h - 1)) * 0.3;     // 0〜1
    const v = 40 + 190 * t;                                    // 40〜230（中央値は 135 ほど）
    const band = Math.min(3, Math.floor(y / (h / 4)));
    const tint = [[1.08, 0.98, 0.9], [0.95, 1.0, 1.05], [1.15, 0.9, 0.8], [1, 1, 1]][band];
    return tint.map((m) => Math.min(255, Math.round(v * m * k)));
  });
}

export function solidRGBA(w, h, r, g, b) {
  return patternRGBA(w, h, () => [r, g, b]);
}

// RGB の平均
export function meanRGB(rgba) {
  let r = 0, g = 0, b = 0;
  const n = rgba.length / 4;
  for (let i = 0; i < rgba.length; i += 4) { r += rgba[i]; g += rgba[i + 1]; b += rgba[i + 2]; }
  return [r / n, g / n, b / n];
}

// 2つの RGBA の、画素ごと・色ごとの差のいちばん大きいもの
export function maxDiff(a, b) {
  let m = 0;
  for (let i = 0; i < a.length; i++) {
    if ((i & 3) === 3) continue;
    const d = Math.abs(a[i] - b[i]);
    if (d > m) m = d;
  }
  return m;
}

// HSV の彩度（0〜1）
export function hsvSat([r, g, b]) {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  return mx === 0 ? 0 : (mx - mn) / mx;
}

// 画像の指定の範囲の RGBA を返す（大きい canvas を作らない）
export async function readRegion(source, sx, sy, sw, sh) {
  const c = document.createElement('canvas');
  c.width = sw;
  c.height = sh;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
  const data = new Uint8Array(ctx.getImageData(0, 0, sw, sh).data.buffer);
  c.width = 0;
  c.height = 0;
  return data;
}

export async function fetchBuffer(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`読めない: ${path}`);
  return r.arrayBuffer();
}

export async function loadImage(path) {
  const img = new Image();
  img.src = path;
  await img.decode();
  return img;
}

// canvas の大きさを見張る：作られた canvas のいちばん大きい画素数を記録する
export function watchCanvasSizes() {
  const proto = HTMLCanvasElement.prototype;
  const wDesc = Object.getOwnPropertyDescriptor(proto, 'width');
  const hDesc = Object.getOwnPropertyDescriptor(proto, 'height');
  const state = { maxPixels: 0, maxW: 0, maxH: 0, count: 0 };
  const note = (c) => {
    const w = wDesc.get.call(c);
    const h = hDesc.get.call(c);
    if (w * h > state.maxPixels) { state.maxPixels = w * h; state.maxW = w; state.maxH = h; }
  };
  Object.defineProperty(proto, 'width', {
    configurable: true,
    get() { return wDesc.get.call(this); },
    set(v) { wDesc.set.call(this, v); state.count++; note(this); },
  });
  Object.defineProperty(proto, 'height', {
    configurable: true,
    get() { return hDesc.get.call(this); },
    set(v) { hDesc.set.call(this, v); state.count++; note(this); },
  });
  const OrigOffscreen = window.OffscreenCanvas;
  if (OrigOffscreen) {
    window.OffscreenCanvas = function (w, h) {
      if (w * h > state.maxPixels) { state.maxPixels = w * h; state.maxW = w; state.maxH = h; }
      return new OrigOffscreen(w, h);
    };
  }
  state.stop = () => {
    Object.defineProperty(proto, 'width', wDesc);
    Object.defineProperty(proto, 'height', hDesc);
    if (OrigOffscreen) window.OffscreenCanvas = OrigOffscreen;
  };
  return state;
}

// Uint8Array を base64 に（試験の成果物を run.ps1 に渡すため）
export function toBase64(bytes) {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  }
  return btoa(s);
}

export function addArtifact(name, bytes) {
  const el = document.getElementById('artifacts');
  if (!el) return;
  el.textContent += `${name} ${toBase64(bytes)}\n`;
}

// 本当の時刻（ミリ秒）。試験は画面なしの Edge の「仮の時計」で動くため、
// サーバーの応答の Date（1秒単位）から読む
export async function realNow() {
  const r = await fetch('/tests/test.html?now=' + Math.random(), { method: 'HEAD', cache: 'no-store' });
  const d = r.headers.get('Date');
  return d ? Date.parse(d) : NaN;
}