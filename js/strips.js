// 保存用の帯の分け方：横幅いっぱい、高さは multiple の倍数（最後だけ端数可）で、
// 1本の画素数が maxPixels 以下のいちばん高いもの
import { MAX_CANVAS_PIXELS } from './grader.js';

export function planStrips(width, height, maxPixels = MAX_CANVAS_PIXELS, multiple = 16) {
  if (!(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0)) {
    throw new Error(`大きさが正しくありません（${width}×${height}）`);
  }
  const h = Math.floor(maxPixels / width / multiple) * multiple;
  if (h < multiple) {
    throw new Error(`横幅が大きすぎて分けられません（幅 ${width}）`);
  }
  const strips = [];
  for (let y = 0; y < height; y += h) {
    strips.push({ y, h: Math.min(h, height - y) });
  }
  return strips;
}
