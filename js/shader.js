// 色の処理をする GPU の小さなプログラム（GLSL ES 3.0 / WebGL2）
// 段の順：露出 → 色温度・色かぶり → トーンカーブ → シャドウ／ハイライトの色付け
//        → 彩度・自然な彩度 → HSL → ビネット → グレイン

export const VERTEX_SHADER = `#version 300 es
void main() {
  // 画面全体を覆う大きな三角形1枚
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp int;

uniform sampler2D uSrc;
uniform ivec2 uOutSize;     // 描画先の大きさ（画素）
uniform vec2 uFull;         // 元画像の大きさ
uniform vec2 uOffset;       // 描画先の左上が元画像のどこか
uniform float uScale;       // 描画先の1画素 = 元画像の 1/uScale 画素
uniform float uSplit;       // 比較用：描画先の左からこの画素数までは元画像のまま（0 で全体を加工）

uniform float uExposure;    // 明るさの倍率（直線の光の量に掛ける）
uniform vec3 uWB;           // 色温度・色かぶりの倍率
uniform float uContrastA;   // S 字カーブの強さ（1 で変化なし）
uniform float uCrush;       // 黒を沈める量
uniform float uBoost;       // 白を飛ばす量
uniform float uLift;        // 黒を浮かせる量（スライダー「黒」を右へ）
uniform float uHigh;        // 白の上限
uniform vec3 uShadowTint;   // シャドウの色付け（強さ込みのずれ）
uniform vec3 uHighTint;     // ハイライトの色付け（強さ込みのずれ）
uniform float uSat;         // 彩度（0 で変化なし）
uniform float uVib;         // 自然な彩度（0 で変化なし）
uniform bool uHslOn;
uniform vec3 uHsl[6];       // 赤・オレンジ・黄・緑・シアン・青：（色相の度, 彩度, 明るさ）
uniform float uVignette;
uniform float uGrainAmp;    // 粒の強さ（縮小の分を割り引いた値）
uniform float uGrainCell;   // 粒1つの大きさ（元画像の画素）

out vec4 outColor;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

float toLin(float c) { return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4); }
float toSrgb(float c) { return c <= 0.0031308 ? c * 12.92 : 1.055 * pow(c, 1.0 / 2.4) - 0.055; }

vec3 tone(vec3 x) {
  x = clamp(x, 0.0, 1.0);
  if (uContrastA != 1.0) {
    vec3 a = pow(x, vec3(uContrastA));
    vec3 b = pow(1.0 - x, vec3(uContrastA));
    x = a / (a + b);
  }
  x = clamp((x - uCrush) / (1.0 - uCrush - uBoost), 0.0, 1.0);
  return uLift + x * (uHigh - uLift);
}

vec3 rgb2hsl(vec3 c) {
  float mx = max(c.r, max(c.g, c.b));
  float mn = min(c.r, min(c.g, c.b));
  float l = (mx + mn) * 0.5;
  float d = mx - mn;
  float h = 0.0;
  float s = 0.0;
  if (d > 1e-6) {
    s = clamp(d / (1.0 - abs(2.0 * l - 1.0)), 0.0, 1.0);
    if (mx == c.r) h = mod((c.g - c.b) / d, 6.0);
    else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
    else h = (c.r - c.g) / d + 4.0;
    h *= 60.0;
  }
  return vec3(h, s, l);
}

vec3 hsl2rgb(vec3 hsl) {
  vec3 k = clamp(abs(mod(hsl.x / 60.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
  float c = (1.0 - abs(2.0 * hsl.z - 1.0)) * hsl.y;
  return hsl.z + c * (k - 0.5);
}

// 色相の位置で、となり合う2色の調整を滑らかに混ぜる
vec3 hslAdjustFor(float h) {
  float centers[7] = float[7](0.0, 30.0, 60.0, 120.0, 180.0, 240.0, 360.0);
  for (int i = 0; i < 6; i++) {
    if (h < centers[i + 1]) {
      float t = smoothstep(0.0, 1.0, (h - centers[i]) / (centers[i + 1] - centers[i]));
      vec3 a = uHsl[i];
      vec3 b = uHsl[i == 5 ? 0 : i + 1];
      return mix(a, b, t);
    }
  }
  return uHsl[0];
}

uint pcg(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

void main() {
  ivec2 pix = ivec2(gl_FragCoord.xy);
  pix.y = uOutSize.y - 1 - pix.y;   // 画面の canvas は下の行が先なので、上下を合わせる
  vec3 c = texelFetch(uSrc, pix, 0).rgb;

  // ビフォー／アフターの比較：線より左は元画像のまま
  if (float(pix.x) < uSplit) {
    outColor = vec4(c, 1.0);
    return;
  }

  // 1〜2. 露出・色温度・色かぶり（光の量の直線の値で掛ける）
  if (uExposure != 1.0 || uWB != vec3(1.0)) {
    vec3 lin = vec3(toLin(c.r), toLin(c.g), toLin(c.b)) * (uExposure * uWB);
    lin = clamp(lin, 0.0, 1.0);
    c = vec3(toSrgb(lin.r), toSrgb(lin.g), toSrgb(lin.b));
  }

  // 3. トーンカーブ
  c = tone(c);

  // 4. シャドウ／ハイライトの色付け
  float L = dot(c, LUMA);
  c = clamp(c + uShadowTint * ((1.0 - L) * (1.0 - L)) + uHighTint * (L * L), 0.0, 1.0);

  // 5. 彩度・自然な彩度
  L = dot(c, LUMA);
  float spread = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  float k = (1.0 + uSat) * (1.0 + uVib * (1.0 - spread));
  c = clamp(L + (c - L) * k, 0.0, 1.0);

  // 6. HSL（色ごと）
  if (uHslOn) {
    vec3 hsl = rgb2hsl(c);
    vec3 adj = hslAdjustFor(hsl.x);
    float colored = smoothstep(0.0, 0.15, hsl.y);   // 灰色に近いほど効かない
    hsl.x = mod(hsl.x + adj.x * colored + 360.0, 360.0);
    hsl.y = clamp(hsl.y * (1.0 + adj.y), 0.0, 1.0);
    hsl.z = clamp(hsl.z * (1.0 + 0.5 * adj.z * smoothstep(0.0, 0.3, hsl.y) * colored), 0.0, 1.0);
    c = clamp(hsl2rgb(hsl), 0.0, 1.0);
  }

  // 元画像の上での位置（ビネット・グレインはここから決める。帯の分け方に関係しない）
  vec2 orig = uOffset + (vec2(pix) + 0.5) / uScale;

  // 7. ビネット（元画像の中心からの距離）
  if (uVignette > 0.0) {
    vec2 q = (orig - 0.5 * uFull) / (0.5 * uFull);
    float r = length(q) * 0.70710678;
    c *= 1.0 - uVignette * smoothstep(0.2, 1.0, r);
  }

  // 8. グレイン（元画像の画素の位置から決まる乱数）
  if (uGrainAmp > 0.0) {
    uvec2 cell = uvec2(floor(orig / uGrainCell));
    uint h1 = pcg(cell.x + pcg(cell.y));
    uint h2 = pcg(h1 ^ 0x9e3779b9u);
    float n = (float(h1 >> 8u) + float(h2 >> 8u)) * (1.0 / 16777216.0) - 1.0;   // -1〜1（真ん中が多い）
    L = dot(c, LUMA);
    float w = 0.35 + 2.6 * L * (1.0 - L);          // 中間の明るさで強く
    c += n * uGrainAmp * w;
  }

  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;
