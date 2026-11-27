// WebGL で色を当てる部品
import { VERTEX_SHADER, FRAGMENT_SHADER } from './shader.js';
import { clampParams } from './params.js';

// iPhone の Safari で1枚の canvas に使える画素数の上限（4096×4096）
export const MAX_CANVAS_PIXELS = 4096 * 4096;

const LUMA = [0.2126, 0.7152, 0.0722];
const HSL_COLORS = ['Red', 'Orange', 'Yellow', 'Green', 'Cyan', 'Blue'];

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s);
    gl.deleteShader(s);
    throw new Error('シェーダーの組み立てに失敗: ' + log);
  }
  return s;
}

// 色相（度）→ その色の RGB（彩度いっぱい）から平均を引いた「色のずれ」
function hueOffset(hueDeg) {
  const h = (((hueDeg % 360) + 360) % 360) / 60;
  const f = (n) => Math.min(1, Math.max(0, Math.abs(((h + n) % 6) - 3) - 1));
  const rgb = [f(0), f(4), f(2)];
  const mean = (rgb[0] + rgb[1] + rgb[2]) / 3;
  return rgb.map((v) => v - mean);
}

function sourceSize(source) {
  const w = source.naturalWidth || source.videoWidth || source.width || 0;
  const h = source.naturalHeight || source.videoHeight || source.height || 0;
  return [w, h];
}

// パラメーター（画面の単位）→ シェーダーに渡す値
export function toUniformValues(params, view) {
  const p = clampParams(params);
  const t = p.temperature / 100;
  const m = p.tint / 100;
  let wb = [1 + 0.3 * t, 1 - 0.3 * m, 1 - 0.3 * t];
  const wl = wb[0] * LUMA[0] + wb[1] * LUMA[1] + wb[2] * LUMA[2];
  wb = wb.map((v) => v / wl);
  if (p.temperature === 0 && p.tint === 0) wb = [1, 1, 1];

  const c = p.contrast / 100;
  const contrastA = c >= 0 ? 1 + 1.5 * c : 1 + 0.7 * c;
  const b = p.blacks / 100;
  const w = p.whites / 100;

  const sh = hueOffset(p.shadowHue).map((v) => v * (p.shadowAmount / 100) * 0.4);
  const hi = hueOffset(p.highlightHue).map((v) => v * (p.highlightAmount / 100) * 0.4);

  const hsl = [];
  let hslOn = false;
  for (const col of HSL_COLORS) {
    const v = [p[`hsl${col}_hue`], p[`hsl${col}_sat`] / 100, p[`hsl${col}_lum`] / 100];
    if (v[0] !== 0 || v[1] !== 0 || v[2] !== 0) hslOn = true;
    hsl.push(...v);
  }

  // 粒：大きさは元画像の画素で数える。縮小プレビューで1画素より細かくなる分は、
  // 平均されて薄く見える分だけ弱くする（保存した写真を同じ大きさで見たときと同じ見え方）
  const scale = view.scale > 0 ? view.scale : 1;
  const g = p.grainSize;
  const grainCell = Math.max(g, 1 / scale);
  const grainAmp = (p.grainAmount / 100) * 0.12 * Math.min(1, g * scale);

  return {
    exposure: Math.pow(2, p.exposure),
    wb,
    contrastA,
    crush: b < 0 ? -0.15 * b : 0,
    lift: b > 0 ? 0.15 * b : 0,
    boost: w > 0 ? 0.25 * w : 0,
    high: w < 0 ? 1 + 0.25 * w : 1,
    shadowTint: sh,
    highTint: hi,
    sat: p.saturation / 100,
    vib: p.vibrance / 100,
    hslOn,
    hsl,
    vignette: p.vignette,
    grainAmp,
    grainCell,
  };
}

export function createGrader(canvas) {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    premultipliedAlpha: false,
    preserveDrawingBuffer: true,
    antialias: false,
    depth: false,
    stencil: false,
  });
  if (!gl) throw new Error('この端末では WebGL2 が使えません');

  const prog = gl.createProgram();
  const vs = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error('シェーダーのつなぎに失敗: ' + gl.getProgramInfoLog(prog));
  }
  gl.deleteShader(vs);
  gl.deleteShader(fs);

  const U = {};
  for (const name of ['uSrc', 'uOutSize', 'uFull', 'uOffset', 'uScale', 'uExposure', 'uWB',
    'uContrastA', 'uCrush', 'uBoost', 'uLift', 'uHigh', 'uShadowTint', 'uHighTint', 'uSat', 'uVib',
    'uHslOn', 'uHsl', 'uVignette', 'uGrainAmp', 'uGrainCell', 'uSplit']) {
    U[name] = gl.getUniformLocation(prog, name);
  }

  const vao = gl.createVertexArray();
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  let width = 0;
  let height = 0;
  let disposed = false;

  function checkAlive() {
    if (disposed) throw new Error('片付け済みの部品です');
    if (gl.isContextLost()) throw new Error('GPU の準備が外れました。ページを開き直してください');
  }

  return {
    get width() { return width; },
    get height() { return height; },
    // この端末の GPU が扱える幅・高さの上限（画素）
    get maxSize() { return maxTex; },

    // 色を当てる元の画像（描画先の大きさは元と同じになる）
    setSource(source) {
      checkAlive();
      const [w, h] = sourceSize(source);
      if (!(w > 0 && h > 0)) throw new Error('画像の大きさが分かりません');
      if (w * h > MAX_CANVAS_PIXELS) {
        throw new Error(`画像が大きすぎます（${w}×${h}。上限 ${MAX_CANVAS_PIXELS} 画素）`);
      }
      if (w > maxTex || h > maxTex) {
        throw new Error(`この端末では幅・高さ ${maxTex} 画素までしか扱えません（${w}×${h}）`);
      }
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      if (gl.drawingBufferWidth !== w || gl.drawingBufferHeight !== h) {
        throw new Error('描画先を必要な大きさにできませんでした');
      }
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
      width = w;
      height = h;
    },

    // view = { fullWidth, fullHeight, offsetX, offsetY, scale, split? }
    //   split（0〜1、プレビューの比較用）：描画先の左からこの割合までは元画像のまま。保存では使わない
    render(params, view) {
      checkAlive();
      if (!width) throw new Error('先に setSource を呼んでください');
      const v = view || { fullWidth: width, fullHeight: height, offsetX: 0, offsetY: 0, scale: 1 };
      const u = toUniformValues(params, v);
      gl.useProgram(prog);
      gl.bindVertexArray(vao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(U.uSrc, 0);
      gl.uniform2i(U.uOutSize, width, height);
      gl.uniform2f(U.uFull, v.fullWidth, v.fullHeight);
      gl.uniform2f(U.uOffset, v.offsetX || 0, v.offsetY || 0);
      gl.uniform1f(U.uScale, v.scale > 0 ? v.scale : 1);
      gl.uniform1f(U.uExposure, u.exposure);
      gl.uniform3fv(U.uWB, u.wb);
      gl.uniform1f(U.uContrastA, u.contrastA);
      gl.uniform1f(U.uCrush, u.crush);
      gl.uniform1f(U.uBoost, u.boost);
      gl.uniform1f(U.uLift, u.lift);
      gl.uniform1f(U.uHigh, u.high);
      gl.uniform3fv(U.uShadowTint, u.shadowTint);
      gl.uniform3fv(U.uHighTint, u.highTint);
      gl.uniform1f(U.uSat, u.sat);
      gl.uniform1f(U.uVib, u.vib);
      gl.uniform1i(U.uHslOn, u.hslOn ? 1 : 0);
      gl.uniform3fv(U.uHsl, u.hsl);
      gl.uniform1f(U.uVignette, u.vignette);
      gl.uniform1f(U.uGrainAmp, u.grainAmp);
      gl.uniform1f(U.uGrainCell, u.grainCell);
      const split = Number(v.split) > 0 ? Math.min(1, Number(v.split)) : 0;
      gl.uniform1f(U.uSplit, split * width);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },

    // 描いた結果を RGBA で返す（上の行が先）
    readRGBA() {
      checkAlive();
      const stride = width * 4;
      const out = new Uint8Array(stride * height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, out);
      // GPU は下の行が先なので、上下を入れ替える
      const tmp = new Uint8Array(stride);
      for (let top = 0, bottom = height - 1; top < bottom; top++, bottom--) {
        const a = top * stride;
        const b = bottom * stride;
        tmp.set(out.subarray(a, a + stride));
        out.copyWithin(a, b, b + stride);
        out.set(tmp, b);
      }
      return out;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      try {
        gl.deleteTexture(tex);
        gl.deleteVertexArray(vao);
        gl.deleteProgram(prog);
        const lose = gl.getExtension('WEBGL_lose_context');
        if (lose) lose.loseContext();
      } catch { /* 片付けの失敗は無視 */ }
      canvas.width = 0;
      canvas.height = 0;
      width = 0;
      height = 0;
    },
  };
}
