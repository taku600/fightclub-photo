// 元の大きさで保存用の JPEG を作る流れ
//   元画像を横長の帯に分け、帯ごとに：2D canvas に描く → GPU で色を当てる → 読み出す → JPEG に流し込む
//   帯の canvas は毎回すぐ片付ける（iPhone の canvas のメモリの上限で止まらないため）
import { createGrader } from './grader.js';
import { planStrips } from './strips.js';
import { createJpegWriter } from './jpeg.js';
import { readCaptureDate, buildDateOnlyApp1 } from './exif.js';

export const JPEG_QUALITY = 0.92;
const ROWS_PER_STEP = 256;   // この行数ごとに画面へ進み具合を返す

const nextTick = () => new Promise((r) => setTimeout(r, 0));

// imageEl：読み込んだ写真（naturalWidth/Height は向きの情報どおりに回した見た目の縦横）
// fileBuffer：元のファイルの中身（撮影日時を読む）。onProgress：0〜1
export async function exportFullRes(imageEl, fileBuffer, params, onProgress) {
  const report = typeof onProgress === 'function' ? onProgress : () => {};
  const W = imageEl.naturalWidth;
  const H = imageEl.naturalHeight;
  if (!(W > 0 && H > 0)) throw new Error('写真の大きさが分かりません');

  const date = readCaptureDate(fileBuffer);
  const writer = createJpegWriter(W, H, JPEG_QUALITY, date ? buildDateOnlyApp1(date) : undefined);
  const strips = planStrips(W, H);

  const glCanvas = document.createElement('canvas');
  const grader = createGrader(glCanvas);
  try {
    report(0);
    let done = 0;
    for (const s of strips) {
      // 1. 元画像の該当部分を帯の大きさの canvas に描く
      let strip = document.createElement('canvas');
      strip.width = W;
      strip.height = s.h;
      const ctx = strip.getContext('2d', { alpha: false });
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(imageEl, 0, s.y, W, s.h, 0, 0, W, s.h);
      // 2. GPU に渡したら帯の canvas はすぐ片付ける
      grader.setSource(strip);
      strip.width = 0;
      strip.height = 0;
      strip = null;
      // 3. 色を当てて読み出す（ビネット・グレインは元画像の位置で計算）
      grader.render(params, { fullWidth: W, fullHeight: H, offsetX: 0, offsetY: s.y, scale: 1 });
      const rgba = grader.readRGBA();
      // 4. JPEG に上から流し込む
      const stride = W * 4;
      for (let r = 0; r < s.h; r += ROWS_PER_STEP) {
        const n = Math.min(ROWS_PER_STEP, s.h - r);
        writer.writeRows(rgba.subarray(r * stride, (r + n) * stride), n);
        done += n;
        report(Math.min(0.99, done / H));
        await nextTick();
      }
    }
    const blob = writer.finish();
    report(1);
    return blob;
  } finally {
    grader.dispose();
  }
}
