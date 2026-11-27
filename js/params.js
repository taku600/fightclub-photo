// パラメーターの一覧（名前・表示名・最小・最大・刻み・何も変えない値）と、最初から入っている2つのプリセットの値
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
  // 露出の左の端は −3（明るさの自動補正で、プリセットの −1.15 から −1.5 段まで下げられるように）
  { key: 'exposure', label: '露出', min: -3, max: 2, step: 0.01, neutral: 0 },
  { key: 'temperature', label: '色温度', min: -100, max: 100, step: 1, neutral: 0 },
  { key: 'tint', label: '色かぶり', min: -100, max: 100, step: 1, neutral: 0 },
  { key: 'contrast', label: 'コントラスト', min: -100, max: 100, step: 1, neutral: 0 },
  { key: 'blacks', label: '黒', min: -100, max: 100, step: 1, neutral: 0 },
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

// 粒：24MP の写真を画面いっぱいに縮めて見ても見える強さ・大きさ（2つのプリセットで共通）
const GRAIN = { grainAmount: 60, grainSize: 2.5 };

// 「FIGHT CLUB」：本編の夜の場面に合わせる。
// 全体を暗く、黒をほぼ真っ黒まで沈める。影はほぼ無色。中間〜明るい部分はくすんだ黄色に黄ばませる
// （手本を測った値：中〜明は R がわずかに G より高く、B は低い。緑には寄せない）。彩度は低め
export const FIGHT_CLUB = Object.freeze({
  ...NEUTRAL,
  exposure: -1.15,       // 全体を暗く
  temperature: 40,       // 青みを抜いて黄ばませる
  tint: -5,              // ほんの少しだけ緑寄り（強くすると緑が勝つ）
  contrast: 45,          // 強め
  blacks: -60,           // 黒を沈める
  whites: -12,           // 白を少し抑える
  shadowHue: 215,        // 影に入る暖色を打ち消す程度（ほぼ無色）
  shadowAmount: 20,
  highlightHue: 45,      // 明るい部分をくすんだ黄色に
  highlightAmount: 80,
  saturation: -40,       // 全体に低め
  vibrance: -10,
  hslRed_sat: -40,       // 赤・オレンジ（肌）をくすませる
  hslOrange_sat: -35,
  hslCyan_sat: -50,      // 青・水色を灰色に近づける
  hslBlue_sat: -85,
  hslBlue_lum: -20,
  vignette: 0.25,        // 弱め
  ...GRAIN,
});

// 「FIGHT CLUB WARM」：宣伝写真に合わせる。
// 暗さと黒の深さは FIGHT CLUB と同じ。影は暗い茶色、肌と中間は金茶色、明るい部分はクリーム色。赤は残す
export const FIGHT_CLUB_WARM = Object.freeze({
  ...NEUTRAL,
  exposure: -1.05,       // 全体を暗く
  temperature: 30,       // 暖色へ
  tint: 2,
  contrast: 40,          // 強め
  blacks: -60,           // 黒を沈める
  whites: -10,
  shadowHue: 30,         // 影は暗い茶色
  shadowAmount: 15,
  highlightHue: 40,      // 明るい部分は金〜クリーム色
  highlightAmount: 40,
  saturation: -15,       // 少しだけ抑える（赤は残す）
  vibrance: 5,
  hslCyan_sat: -70,      // 青・水色を抑えて、全体を茶色の側にまとめる
  hslBlue_sat: -85,
  hslBlue_lum: -20,
  vignette: 0.25,
  ...GRAIN,
});

// 最初から入っているプリセット（画面の並び順）
//   target：明るさの自動補正の目標（加工後の明るさの中央値、0〜255）。
//   修正1 の値を、iPhone で OK をもらった写真に当てたときの中央値（FIGHT CLUB 94、WARM 101）に近い値
export const BUILTIN_PRESETS = Object.freeze([
  Object.freeze({ name: 'FIGHT CLUB', params: FIGHT_CLUB, target: 95 }),
  Object.freeze({ name: 'FIGHT CLUB WARM', params: FIGHT_CLUB_WARM, target: 100 }),
]);

// 自動補正の目標として使える値か（0〜255 の数）
export function isValidTarget(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 255;
}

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
