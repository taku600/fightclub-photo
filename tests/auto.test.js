import { test, assert, assertEqual, assertClose, note } from './harness.js';
import { medianLuma, solveExposure, createMeter, AUTO_RANGE } from '../js/auto-exposure.js';
import { PARAMS, FIGHT_CLUB, FIGHT_CLUB_WARM, BUILTIN_PRESETS } from '../js/params.js';
import { canvasFromRGBA, photoLikeRGBA } from './util.js';

const EXPOSURE = PARAMS.find((p) => p.key === 'exposure');

test('自動補正：明るさの中央値（L＝0.2126R＋0.7152G＋0.0722B、真ん中2つは平均）', () => {
  const gray = (vs) => {
    const a = new Uint8Array(vs.length * 4);
    vs.forEach((v, i) => { a.set([v, v, v, 255], i * 4); });
    return a;
  };
  assertClose(medianLuma(gray([10, 40, 20, 30])), 25, 1e-4, '4画素');
  assertClose(medianLuma(gray([200, 5, 90])), 90, 1e-4, '3画素');
  assertClose(medianLuma(new Uint8Array([255, 0, 0, 255])), 0.2126 * 255, 1e-3, '赤1画素');
  assert(Number.isNaN(medianLuma(new Uint8Array(0))), '空なら NaN');
});

test('自動補正：露出の探し方（目標に近づく・±1.5 段で止まる・スライダーの範囲を出ない）', () => {
  const f = (e) => Math.min(255, Math.max(0, 100 + 40 * e));   // 露出を上げると明るくなる作り物
  let r = solveExposure(f, -1, 95);
  note(`base −1 → 目標 95：露出 ${r.exposure}・足し引き ${r.offset}・中央値 ${r.median.toFixed(1)}`);
  assertClose(r.exposure, -0.125, 0.006, '目標に届く露出');
  assertClose(r.median, 95, 0.5, '届いた中央値');
  assert(!r.atLimit, '端ではない');
  // 目標との差が 0.5 以内なら動かさない（同じ写真で当て直しても値が変わらない）
  r = solveExposure(f, 0, 100.4);
  assertEqual([r.exposure, r.offset], [0, 0], '差が小さいときは動かさない');
  // 届かないときは +1.5 段・−1.5 段の端
  r = solveExposure(f, 0, 250);
  assertEqual([r.exposure, r.offset, r.atLimit], [1.5, 1.5, true], '明るくする側の端');
  r = solveExposure((e) => Math.max(10, f(e)), FIGHT_CLUB.exposure, 5);
  assertClose(r.offset, -AUTO_RANGE, 1e-9, '暗くする側の端');
  assert(r.atLimit, '暗くする側で端の印');
  assert(r.exposure >= EXPOSURE.min, `スライダーの範囲の中（${r.exposure}）`);
  // 露出のスライダーの範囲を出ない
  r = solveExposure(f, 1.5, 250);
  assertEqual([r.exposure, r.offset], [EXPOSURE.max, EXPOSURE.max - 1.5], 'スライダーの右の端で止まる');
  // 目標が無いときは何もしない
  r = solveExposure(f, -1, NaN);
  assertEqual([r.exposure, r.offset], [-1, 0], '目標なし');
});

test('自動補正：露出のスライダーの範囲に、2つのプリセットの ±1.5 段が入る', () => {
  for (const p of BUILTIN_PRESETS) {
    assert(p.params.exposure - AUTO_RANGE >= EXPOSURE.min, `${p.name} の −1.5 段がスライダーの外`);
    assert(p.params.exposure + AUTO_RANGE <= EXPOSURE.max, `${p.name} の +1.5 段がスライダーの外`);
  }
  assertEqual(BUILTIN_PRESETS.map((p) => p.target), [95, 100], '目標（FIGHT CLUB 95・WARM 100）');
});

test('自動補正（GPU）：暗い写真は露出が上がり、明るい写真は下がって、加工後の中央値が目標に近づく', () => {
  const W = 600, H = 400;
  const meter = createMeter();
  try {
    const results = [];
    for (const [k, name] of [[1, '元'], [0.4, '0.4 倍'], [2.5, '2.5 倍']]) {
      const src = canvasFromRGBA(photoLikeRGBA(W, H, k), W, H);
      meter.setSource(src, W * 4, H * 4);   // 元の写真が4倍の大きさのつもり（プレビューは縮小版）
      src.width = 0;
      for (const p of BUILTIN_PRESETS) {
        const before = meter.median(p.params);
        const r = meter.solve(p.params, p.target);
        results.push(`${name} ${p.name}：${before.toFixed(1)}→${r.median.toFixed(1)}（${r.offset >= 0 ? '+' : ''}${r.offset} 段${r.atLimit ? '・端' : ''}）`);
        assert(Math.abs(r.offset) <= AUTO_RANGE + 1e-9, '±1.5 段を超えた');
        assertClose(meter.median({ ...p.params, exposure: r.exposure }), r.median, 1e-6, '同じ露出なら同じ中央値');
        assert(r.atLimit || Math.abs(r.median - p.target) <= 3, `${name} ${p.name} が目標に近づかない（${r.median}）`);
        if (k === 0.4) assert(r.offset > 0, `暗い写真で露出が上がらない（${r.offset}）`);
        if (k === 2.5) assert(r.offset < 0, `明るい写真で露出が下がらない（${r.offset}）`);
      }
    }
    note(results.join(' / '));
  } finally {
    meter.dispose();
  }
});

test('自動補正（GPU）：大きいプレビュー（2048×1536）でも測れる・写真を渡す前に測ると日本語で知らせる', () => {
  const meter = createMeter();
  try {
    const src = canvasFromRGBA(photoLikeRGBA(2048, 1536, 1), 2048, 1536);
    meter.setSource(src, 8064, 6048);
    src.width = 0;
    const m = meter.median(FIGHT_CLUB_WARM);
    assert(m > 0 && m < 255, `中央値 ${m}`);
    assert(meter.ready, '用意ができていない');
  } finally {
    meter.dispose();
  }
  let msg = '';
  try { createMeter().median(FIGHT_CLUB); } catch (e) { msg = e.message; }
  assert(/[぀-ヿ一-鿿]/.test(msg), '写真を渡す前に測ると日本語で知らせる');
});
