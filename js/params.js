// パラメーターの一覧（名前・表示名・最小・最大・刻み・何も変えない値）と「FIGHT CLUB」の値
//
// 単位の目安
//   exposure        露出（段。+1 で 2 倍の明るさ）
//   temperature     色温度（－で青＝寒色、＋で黄＝暖色）
//   tint            色かぶり（－で緑、＋でマゼンタ）
//   contrast        コントラスト（S 字のトーンカーブ）
//   blacks          黒（＋で持ち上げる＝潰さない、－で沈める）
//   whites          白（－で抑える、＋で飛ばす）
//   shadow/highlightHue    色付けの色相（度、0＝赤 60＝黄 120＝緑 180＝シアン 240＝青）
//   shadow/highlightAmount 色付けの強さ
//   saturation / vibrance  彩度／自然な彩度（色の薄いところほど強く効く）
//   hsl<色>_hue/_sat/_lum  色ごとの色相（度）・彩度・明るさ
//   vignette        周辺を暗くする強さ（0〜1）
//   grainAmount     粒の強さ
//   grainSize       粒の大きさ（元画像の画素で数える）

const COLORS = [
  ['Red', '赤'], ['Orange', 'オレンジ'], ['Yellow', '黄'],
  ['Green', '緑'], ['Cyan', 'シアン'], ['Blue', '青'],
];

const list = [
  { key: 'exposure', label: '露出', min: -2, max: 2, step: 0.01, neutral: 0 },
  { key: 'temperature', label: '色温度', min: -100, max: 100, step: 1, neutral: 0 },
  { key: 'tint', label: '色かぶり', min: -100, max: 100, step: 1, neutral: 0 },
  { key: 'contrast', label: 'コントラスト', min: -100, max: 100, step: 1, neutral: 0 },
  { key: 'blacks', label: '黒の持ち上げ', min: -100, max: 100, step: 1, neutral: 0 },
  { key: 'whites', label: '白', min: -100, max: 100, step: 1, neutral: 0 },
  { key: 'shadowHue', label: 'シャドウの色', min: 0, max: 360, step: 1, neutral: 0 },
  { key: 'shadowAmount', label: 'シャドウの色の強さ', min: 0, max: 100, step: 1, neutral: 0 },
  { key: 'highlightHue', label: 'ハイライトの色', min: 0, max: 360, step: 1, neutral: 0 },
  { key: 'highlightAmount', label: 'ハイライトの色の強さ', min: 0, max: 100, step: 1, neutral: 0 },
  { key: 'saturation', label: '彩度', min: -100, max: 100, step: 1, neutral: 0 },
  { key: 'vibrance', label: '自然な彩度', min: -100, max: 100, step: 1, neutral: 0 },
];
for (const [c, name] of COLORS) {
  list.push({ key: `hsl${c}_hue`, label: `${name}の色相`, min: -30, max: 30, step: 1, neutral: 0 });
  list.push({ key: `hsl${c}_sat`, label: `${name}の彩度`, min: -100, max: 100, step: 1, neutral: 0 });
  list.push({ key: `hsl${c}_lum`, label: `${name}の明るさ`, min: -100, max: 100, step: 1, neutral: 0 });
}
list.push(
  { key: 'vignette', label: 'ビネット', min: 0, max: 1, step: 0.01, neutral: 0 },
  { key: 'grainAmount', label: 'グレインの強さ', min: 0, max: 100, step: 1, neutral: 0 },
  { key: 'grainSize', label: 'グレインの大きさ', min: 1, max: 4, step: 0.1, neutral: 1 },
);

export const PARAMS = Object.freeze(list.map((p) => Object.freeze(p)));

export const NEUTRAL = Object.freeze(Object.fromEntries(PARAMS.map((p) => [p.key, p.neutral])));

// 設計書の方向（暗め・黄緑〜シアン寄り・低い彩度・強いコントラスト・細かい粒）から決めた初期値。
// デモ版を本人の iPhone で見て調整する。
export const FIGHT_CLUB = Object.freeze({
  ...NEUTRAL,
  exposure: -0.25,       // やや暗く
  temperature: -18,      // 暖色を抑える
  tint: -12,             // 緑寄り
  contrast: 35,          // 強め
  blacks: 6,             // 黒は深いが完全には潰さない
  whites: -12,           // 白を少し抑える
  shadowHue: 165,        // シャドウは青緑
  shadowAmount: 35,
  highlightHue: 55,      // ハイライトはわずかに黄色
  highlightAmount: 15,
  saturation: -30,       // 全体に低め
  vibrance: -10,
  hslRed_sat: -35,       // とくに赤・オレンジを抑える
  hslOrange_sat: -25,
  hslOrange_lum: -8,     // 肌を少しくすませる
  hslYellow_hue: 8,      // 黄を緑の側へ
  hslYellow_sat: -15,
  hslBlue_sat: -15,
  vignette: 0.2,         // 弱め
  grainAmount: 25,       // 細かめの粒
  grainSize: 1.5,
});

// 範囲外を範囲内に、足りない key・数でない値を neutral で埋める。知らない key は捨てる
export function clampParams(p) {
  const src = (p && typeof p === 'object') ? p : {};
  const out = {};
  for (const def of PARAMS) {
    let v = src[def.key];
    if (typeof v === 'string' && v.trim() !== '') v = Number(v);
    if (typeof v !== 'number' || !Number.isFinite(v)) v = def.neutral;
    out[def.key] = Math.min(def.max, Math.max(def.min, v));
  }
  return out;
}
