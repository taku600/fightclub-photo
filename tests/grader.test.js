import { test, assert, note } from './harness.js';
import { NEUTRAL, FIGHT_CLUB, FIGHT_CLUB_WARM } from '../js/params.js';
import { createGrader } from '../js/grader.js';
import { canvasFromRGBA, patternRGBA, solidRGBA, meanRGB, maxDiff, hsvSat } from './util.js';

function full(w, h) {
  return { fullWidth: w, fullHeight: h, offsetX: 0, offsetY: 0, scale: 1 };
}

function renderOnce(rgba, w, h, params, view = full(w, h)) {
  const g = createGrader(document.createElement('canvas'));
  try {
    g.setSource(canvasFromRGBA(rgba, w, h));
    g.render(params, view);
    return g.readRGBA();
  } finally {
    g.dispose();
  }
}

test('NEUTRAL では色が変わらない', () => {
  // 16×16 の色見本：色相・明るさ・灰色を並べる
  const src = patternRGBA(16, 16, (x, y) => [
    (x * 17) & 255,
    (y * 17) & 255,
    ((x + y) * 9 + (x * y) % 7) & 255,
  ]);
  src[0] = 0; src[1] = 0; src[2] = 0;           // 黒
  src[4] = 255; src[5] = 255; src[6] = 255;     // 白
  const out = renderOnce(src, 16, 16, NEUTRAL);
  assert(out.length === src.length, '大きさ');
  const d = maxDiff(out, src);
  assert(d <= 2, `差が ${d}（±2 以内のはず）`);
});

test('readRGBA は上の行が先', () => {
  // 上半分が赤、下半分が青
  const src = patternRGBA(8, 8, (x, y) => (y < 4 ? [255, 0, 0] : [0, 0, 255]));
  const out = renderOnce(src, 8, 8, NEUTRAL);
  assert(out[0] > 200 && out[2] < 50, '1行目が赤');
  const last = (7 * 8) * 4;
  assert(out[last + 2] > 200 && out[last] < 50, '最後の行が青');
});

const lumOf = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

test('FIGHT_CLUB で明るい灰色(200,200,200)が暗くなり、緑に寄らない黄ばみ（R＞G＞B）になる', () => {
  const out = renderOnce(solidRGBA(16, 16, 200, 200, 200), 16, 16, { ...FIGHT_CLUB, grainAmount: 0 });
  const [r, g, b] = meanRGB(out);
  note(`RGB 平均 (${r.toFixed(1)}, ${g.toFixed(1)}, ${b.toFixed(1)})`);
  assert(lumOf([r, g, b]) < 170, `暗くなる（明るさ ${lumOf([r, g, b]).toFixed(1)}）`);
  assert(r > g && g > b, `R＞G＞B（${r.toFixed(1)}, ${g.toFixed(1)}, ${b.toFixed(1)}）`);
  assert(r - g <= 12, `R−G が 12 以下＝WARM ほど赤くしない（R−G ${(r - g).toFixed(1)}）`);
  assert(r - b >= 10, `R−B が 10 以上（R−B ${(r - b).toFixed(1)}）`);
});

test('FIGHT_CLUB で中間の灰色(128,128,128)が暗くなる', () => {
  const out = renderOnce(solidRGBA(16, 16, 128, 128, 128), 16, 16, { ...FIGHT_CLUB, grainAmount: 0 });
  const c = meanRGB(out);
  note(`RGB 平均 (${c.map((v) => v.toFixed(1)).join(', ')})`);
  assert(lumOf(c) < 100, `暗くなる（明るさ ${lumOf(c).toFixed(1)}）`);
});

test('FIGHT_CLUB_WARM で明るい灰色(200,200,200)が金茶〜クリーム色（R＞G＞B）になる', () => {
  const out = renderOnce(solidRGBA(16, 16, 200, 200, 200), 16, 16, { ...FIGHT_CLUB_WARM, grainAmount: 0 });
  const [r, g, b] = meanRGB(out);
  note(`RGB 平均 (${r.toFixed(1)}, ${g.toFixed(1)}, ${b.toFixed(1)})`);
  assert(lumOf([r, g, b]) < 170, `暗くなる（明るさ ${lumOf([r, g, b]).toFixed(1)}）`);
  assert(r > g && g > b, `R＞G＞B（${r.toFixed(1)}, ${g.toFixed(1)}, ${b.toFixed(1)}）`);
  assert(r - b >= 25, `R−B が 25 以上`);
});

test('粒は 24MP の写真を画面いっぱい（約 1/5）に縮めて見ても見える', () => {
  // 一様な灰色に、プリセットの粒だけを当てて元の大きさで描く → 5×5 ずつ平均（＝ 5712 画素の幅を
  // iPhone の画面の 1179 画素に縮めて見るのに近い）→ 明るさのばらつき（標準偏差）を測る
  const DEMO = { grainAmount: 25, grainSize: 1.5 };   // 参考：デモ版の粒（見えなかったもの）
  for (const [name, preset] of [['デモ版（参考）', DEMO], ['FIGHT CLUB', FIGHT_CLUB], ['FIGHT CLUB WARM', FIGHT_CLUB_WARM]]) {
    const params = { ...NEUTRAL, grainAmount: preset.grainAmount, grainSize: preset.grainSize };
    const W = 320, s = 5, w = W / s;
    const big = renderOnce(solidRGBA(W, W, 128, 128, 128), W, W, params);
    const down = new Float64Array(w * w);
    for (let y = 0; y < W; y++) {
      for (let x = 0; x < W; x++) down[Math.floor(y / s) * w + Math.floor(x / s)] += big[(y * W + x) * 4 + 1] / (s * s);
    }
    let m = 0;
    for (const v of down) m += v;
    m /= down.length;
    let sd = 0;
    for (const v of down) sd += (v - m) ** 2;
    sd = Math.sqrt(sd / down.length);
    note(`${name}：1/5 に縮めたときのばらつき ${sd.toFixed(2)}`);
    if (preset !== DEMO) assert(sd >= 3,`${name}：縮めると粒が見えない（ばらつき ${sd.toFixed(2)}、3 以上のはず）`);
  }
});

test('FIGHT_CLUB で肌色(220,170,140)の彩度が下がる', () => {
  const out = renderOnce(solidRGBA(16, 16, 220, 170, 140), 16, 16, FIGHT_CLUB);
  const before = hsvSat([220, 170, 140]);
  const after = hsvSat(meanRGB(out));
  note(`RGB 平均 (${meanRGB(out).map((v) => v.toFixed(1)).join(', ')}) 彩度 ${before.toFixed(3)} → ${after.toFixed(3)}`);
  assert(after < before, `彩度 ${before.toFixed(3)} → ${after.toFixed(3)}`);
});

test('帯を2本に分けて描いた結果と1回で描いた結果が全画素 ±1 以内', () => {
  const W = 64, H = 64;
  const src = patternRGBA(W, H, (x, y) => [
    (x * 4) & 255, (y * 4) & 255, ((x * 7 + y * 3) * 2) & 255,
  ]);
  const params = { ...FIGHT_CLUB, vignette: 0.3, grainAmount: 60, grainSize: 1.5 };
  const whole = renderOnce(src, W, H, params, full(W, H));
  const top = renderOnce(src.slice(0, W * 32 * 4), W, 32, params,
    { fullWidth: W, fullHeight: H, offsetX: 0, offsetY: 0, scale: 1 });
  const bottom = renderOnce(src.slice(W * 32 * 4), W, 32, params,
    { fullWidth: W, fullHeight: H, offsetX: 0, offsetY: 32, scale: 1 });
  const joined = new Uint8Array(W * H * 4);
  joined.set(top, 0);
  joined.set(bottom, W * 32 * 4);
  const d = maxDiff(joined, whole);
  assert(d <= 1, `差が ${d}（±1 以内のはず）`);
  // ビネット・グレインが本当に効いているか（効いていないと試験の意味がない）
  const plain = renderOnce(src, W, H, { ...params, vignette: 0, grainAmount: 0 });
  assert(maxDiff(plain, whole) > 10, 'ビネット・グレインが効いていない');
});

test('プレビュー（縮小）と保存（元の大きさ）で粒の見え方がそろう', () => {
  // 一様な灰色にグレインだけ。元の大きさで描いて 4×4 ずつ平均したものと、
  // 1/4 の縮小で描いたものの、明るさのばらつき（標準偏差）を比べる
  const params = { ...NEUTRAL, grainAmount: 100, grainSize: 1.5 };
  const W = 256, s = 4, w = W / s;
  const big = renderOnce(solidRGBA(W, W, 128, 128, 128), W, W, params);
  const down = new Float64Array(w * w);
  for (let y = 0; y < W; y++) {
    for (let x = 0; x < W; x++) down[(y >> 2) * w + (x >> 2)] += big[(y * W + x) * 4 + 1] / (s * s);
  }
  const small = renderOnce(solidRGBA(w, w, 128, 128, 128), w, w, params,
    { fullWidth: W, fullHeight: W, offsetX: 0, offsetY: 0, scale: 1 / s });
  const std = (arr, get) => {
    let m = 0; const n = arr.length;
    for (let i = 0; i < n; i++) m += get(i);
    m /= n;
    let v = 0;
    for (let i = 0; i < n; i++) v += (get(i) - m) ** 2;
    return Math.sqrt(v / n);
  };
  const sdDown = std(down, (i) => down[i]);
  const sdSmall = std({ length: w * w }, (i) => small[i * 4 + 1]);
  const ratio = sdSmall / sdDown;
  note(`ばらつき 縮小 ${sdSmall.toFixed(2)} / 元を平均 ${sdDown.toFixed(2)} 比 ${ratio.toFixed(2)}`);
  assert(sdDown > 1, `元の大きさで粒が出ていない（${sdDown.toFixed(2)}）`);
  assert(ratio > 0.7 && ratio < 1.4, `ばらつきの比 ${ratio.toFixed(2)}（縮小 ${sdSmall.toFixed(2)} / 元 ${sdDown.toFixed(2)}）`);
});

test('上限（4096×4096 画素）を超える元は受け付けない', () => {
  const g = createGrader(document.createElement('canvas'));
  try {
    let threw = false;
    try { g.setSource({ width: 5000, height: 4000 }); } catch { threw = true; }
    assert(threw, '例外が出ない');
  } finally {
    g.dispose();
  }
});
