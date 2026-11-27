import { test, assert, assertEqual } from './harness.js';
import { PARAMS, NEUTRAL, FIGHT_CLUB, FIGHT_CLUB_WARM, BUILTIN_PRESETS, clampParams } from '../js/params.js';

const REQUIRED = [
  'exposure', 'temperature', 'tint', 'contrast', 'blacks', 'whites',
  'shadowHue', 'shadowAmount', 'highlightHue', 'highlightAmount',
  'saturation', 'vibrance', 'vignette', 'grainAmount', 'grainSize',
];
for (const c of ['Red', 'Orange', 'Yellow', 'Green', 'Cyan', 'Blue']) {
  for (const s of ['hue', 'sat', 'lum']) REQUIRED.push(`hsl${c}_${s}`);
}

test('PARAMS に必要な key がそろい、範囲と初期値が正しい', () => {
  const keys = PARAMS.map((p) => p.key);
  for (const k of REQUIRED) assert(keys.includes(k), `key が無い: ${k}`);
  assertEqual(new Set(keys).size, keys.length, 'key の重複');
  for (const p of PARAMS) {
    assert(typeof p.label === 'string' && p.label.length > 0, `表示名が無い: ${p.key}`);
    assert(p.min < p.max, `min<max でない: ${p.key}`);
    assert(p.step > 0, `step が正でない: ${p.key}`);
    assert(p.neutral >= p.min && p.neutral <= p.max, `neutral が範囲外: ${p.key}`);
    assertEqual(NEUTRAL[p.key], p.neutral, `NEUTRAL: ${p.key}`);
  }
});

// 見比べで決めた方向（設計書 2026-11-27。修正1：手本を測り直した目安＝中〜明は R＞G＞B で R−G 3〜10・R−B 15〜25）
test('FIGHT_CLUB の向き', () => {
  const f = FIGHT_CLUB;
  assert(f.exposure < 0, 'exposure<0（全体を暗く）');
  assert(f.contrast > 0, 'contrast>0');
  assert(f.blacks <= 0, 'blacks<=0（黒を沈める）');
  assert(f.whites < 0, 'whites<0');
  assert(f.temperature > 0, 'temperature>0（青みを抜いて黄ばませる）');
  assert(f.tint <= 0 && f.tint >= -10, 'tint が 0〜−10（緑に寄せすぎない）');
  assert(f.hslYellow_hue <= 0, 'hslYellow_hue<=0（黄を緑の側へ回さない）');
  assert(f.saturation < 0, 'saturation<0（彩度は低め）');
  assert(f.hslRed_sat < 0, 'hslRed_sat<0');
  assert(f.hslOrange_sat < 0, 'hslOrange_sat<0');
  assert(f.shadowAmount <= 20, 'shadowAmount が小さい（影はほぼ無色）');
  assert(f.highlightHue >= 35 && f.highlightHue <= 60, 'highlightHue が黄の 35〜60°（黄緑にしない）');
  assert(f.highlightAmount > 0, 'highlightAmount>0');
  assert(f.grainAmount > 0, 'grainAmount>0');
  assert(f.vignette > 0 && f.vignette <= 0.3, '0<vignette<=0.3');
  // すべての値が範囲内で、全 key がある
  assertEqual(JSON.stringify(clampParams(f)), JSON.stringify(f), 'FIGHT_CLUB は範囲内で全 key あり');
});

test('黒のスライダーの表示名は「黒」（右で浮く・左で沈む）', () => {
  const def = PARAMS.find((p) => p.key === 'blacks');
  assertEqual(def.label, '黒');
});

test('FIGHT_CLUB_WARM の向き', () => {
  const f = FIGHT_CLUB_WARM;
  assert(f.exposure < 0, 'exposure<0（全体を暗く）');
  assert(f.contrast > 0, 'contrast>0');
  assert(f.blacks <= 0, 'blacks<=0（黒を沈める）');
  assert(f.temperature > 0, 'temperature>0（暖色）');
  assert(f.shadowHue >= 20 && f.shadowHue <= 60, 'shadowHue が 20〜60°');
  assert(f.highlightHue >= 20 && f.highlightHue <= 60, 'highlightHue が 20〜60°');
  assert(f.shadowAmount > 0 && f.highlightAmount > 0, '影・明るい部分に色を付ける');
  assert(f.hslRed_sat >= 0, '赤は残す（hslRed_sat を下げない）');
  assert(f.grainAmount > 0, 'grainAmount>0');
  assertEqual(JSON.stringify(clampParams(f)), JSON.stringify(f), 'FIGHT_CLUB_WARM は範囲内で全 key あり');
});

test('BUILTIN_PRESETS は FIGHT CLUB と FIGHT CLUB WARM の2つ', () => {
  assertEqual(BUILTIN_PRESETS.map((p) => p.name), ['FIGHT CLUB', 'FIGHT CLUB WARM']);
  assert(BUILTIN_PRESETS[0].params === FIGHT_CLUB, '1つめは FIGHT_CLUB');
  assert(BUILTIN_PRESETS[1].params === FIGHT_CLUB_WARM, '2つめは FIGHT_CLUB_WARM');
});

test('clampParams が範囲外を直し欠けを埋める', () => {
  const ex = PARAMS.find((p) => p.key === 'exposure');
  const sat = PARAMS.find((p) => p.key === 'saturation');
  const out = clampParams({ exposure: ex.max + 100, saturation: sat.min - 100, unknownKey: 5 });
  assertEqual(out.exposure, ex.max);
  assertEqual(out.saturation, sat.min);
  assertEqual(out.contrast, NEUTRAL.contrast, '欠けた key は neutral');
  assert(!('unknownKey' in out), '知らない key は捨てる');
  assertEqual(Object.keys(out).length, PARAMS.length);
  // 数でない値・NaN は neutral
  const bad = clampParams({ exposure: 'abc', contrast: NaN, blacks: null });
  assertEqual(bad.exposure, NEUTRAL.exposure);
  assertEqual(bad.contrast, NEUTRAL.contrast);
  assertEqual(bad.blacks, NEUTRAL.blacks);
  // 数の文字列は数として扱う
  assertEqual(clampParams({ contrast: '12' }).contrast, 12);
  // 引数なし・null でも動く
  assertEqual(JSON.stringify(clampParams()), JSON.stringify(NEUTRAL));
  assertEqual(JSON.stringify(clampParams(null)), JSON.stringify(NEUTRAL));
});
