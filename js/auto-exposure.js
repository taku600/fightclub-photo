// 明るさの自動補正
//   プリセットを当てたとき、元の写真（縮小版）に色を当てた結果の「明るさの中央値」を測り、
//   それが目標に近づくように「露出」を足し引きする。足し引きの幅は ±1.5 段まで。
//   測るのは長い辺 400 画素ほどの小さな版（色の雰囲気の測り方 tests/measure_look.py と同じ大きさ）。
import { createGrader } from './grader.js';
import { PARAMS } from './params.js';

export const AUTO_RANGE = 1.5;         // 足し引きの幅（段）
export const MEASURE_LONG_SIDE = 400;  // 測るときの長い辺（画素）
const DEADBAND = 0.5;                  // 目標との差がこれ以内なら足し引きしない（同じ写真で当て直しても値が動かない）
const ITERATIONS = 14;                 // 半分ずつ絞る回数（幅 3 段 → 0.0002 段まで）

const EXPOSURE = PARAMS.find((p) => p.key === 'exposure');

// 明るさ L = 0.2126R + 0.7152G + 0.0722B（0〜255）の中央値。RGBA の配列から
export function medianLuma(rgba) {
  const n = rgba.length >> 2;
  if (n === 0) return NaN;
  const lum = new Float32Array(n);
  for (let i = 0, j = 0; j < n; i += 4, j++) {
    lum[j] = 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
  }
  lum.sort();
  const k = (n - 1) / 2;
  const lo = Math.floor(k);
  const hi = Math.min(n - 1, lo + 1);
  return lum[lo] + (lum[hi] - lum[lo]) * (k - lo);
}

const round2 = (v) => Math.round(v * 100) / 100;   // スライダーの刻み（0.01 段）に合わせる

// 目標の明るさの中央値になる露出を探す。
//   medianAt(exposure) -> 中央値（露出を上げるほど明るくなる前提）
//   base：プリセットの露出。結果は base ± range の中で、露出のスライダーの範囲（min〜max）の内側
// 返す値：{ exposure, offset, median, atLimit }（atLimit：幅の端まで動かしても目標に届かない）
export function solveExposure(medianAt, base, target, opts = {}) {
  const range = opts.range ?? AUTO_RANGE;
  const min = opts.min ?? EXPOSURE.min;
  const max = opts.max ?? EXPOSURE.max;
  const b = Math.min(max, Math.max(min, base));
  if (!Number.isFinite(target)) return { exposure: b, offset: 0, median: NaN, atLimit: false };

  const m0 = medianAt(b);
  if (Math.abs(m0 - target) <= DEADBAND) return { exposure: b, offset: 0, median: m0, atLimit: false };

  const lo = Math.max(min, b - range);
  const hi = Math.min(max, b + range);
  let exposure;
  let atLimit = false;
  if (m0 < target) {
    // 明るくする側
    const mHi = medianAt(hi);
    if (mHi <= target) {
      exposure = hi;
      atLimit = true;
    } else {
      let a = b, z = hi;
      for (let i = 0; i < ITERATIONS; i++) {
        const mid = (a + z) / 2;
        if (medianAt(mid) < target) a = mid; else z = mid;
      }
      exposure = (a + z) / 2;
    }
  } else {
    // 暗くする側
    const mLo = medianAt(lo);
    if (mLo >= target) {
      exposure = lo;
      atLimit = true;
    } else {
      let a = lo, z = b;
      for (let i = 0; i < ITERATIONS; i++) {
        const mid = (a + z) / 2;
        if (medianAt(mid) < target) a = mid; else z = mid;
      }
      exposure = (a + z) / 2;
    }
  }
  exposure = Math.min(hi, Math.max(lo, round2(exposure)));
  return { exposure, offset: round2(exposure - b), median: medianAt(exposure), atLimit };
}

// 写真の小さな版を持ち、色を当てた結果の明るさを測る部品（画面には出さない）
export function createMeter() {
  const canvas = document.createElement('canvas');
  let grader = null;
  let view = null;

  return {
    get ready() { return view !== null; },

    // source：プレビュー用に縮めた写真（canvas）。fullWidth/Height：元の写真の大きさ
    setSource(source, fullWidth, fullHeight) {
      view = null;
      const sw = source.width;
      const sh = source.height;
      const s = Math.min(1, MEASURE_LONG_SIDE / Math.max(sw, sh));
      const w = Math.max(1, Math.round(sw * s));
      const h = Math.max(1, Math.round(sh * s));
      let small = document.createElement('canvas');
      small.width = w;
      small.height = h;
      const ctx = small.getContext('2d', { alpha: false });
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(source, 0, 0, w, h);
      if (!grader) grader = createGrader(canvas);
      grader.setSource(small);
      small.width = 0;
      small.height = 0;
      small = null;
      view = { fullWidth, fullHeight, offsetX: 0, offsetY: 0, scale: w / fullWidth };
    },

    // params を当てた結果の明るさの中央値
    median(params) {
      if (!view) throw new Error('先に写真を渡してください');
      grader.render(params, view);
      return medianLuma(grader.readRGBA());
    },

    // params の露出を base として、目標の中央値に近づける
    solve(params, target, opts) {
      return solveExposure((e) => this.median({ ...params, exposure: e }), params.exposure, target, opts);
    },

    dispose() {
      view = null;
      if (grader) grader.dispose();
      grader = null;
    },
  };
}
