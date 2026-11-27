import { test, assert, assertEqual, note } from './harness.js';
import { createJpegWriter } from '../js/jpeg.js';
import { patternRGBA, solidRGBA, readRegion, addArtifact, realNow } from './util.js';

async function blobBytes(blob) {
  return new Uint8Array(await blob.arrayBuffer());
}

function pattern(w, y0, h, fullW) {
  return patternRGBA(w, h, (x, yy) => {
    const y = y0 + yy;
    return [(x * 255 / fullW) | 0, ((y * 7) ^ (x * 3)) & 255, (x + y) & 1 ? 230 : 20];
  });
}

test('4031×3023 の模様を書き出し、createImageBitmap で読むと 4031×3023', async () => {
  const W = 4031, H = 3023;
  const t0 = await realNow();
  const wr = createJpegWriter(W, H, 0.92);
  for (let y = 0; y < H; y += 512) {
    const h = Math.min(512, H - y);
    wr.writeRows(pattern(W, y, h, W), h);
  }
  const blob = wr.finish();
  const t1 = await realNow();
  assertEqual(blob.type, 'image/jpeg');
  const bm = await createImageBitmap(blob);
  assertEqual([bm.width, bm.height], [W, H]);
  // 右端・下端まで描かれている（端の画素が模様どおり）
  const corner = await readRegion(bm, W - 2, H - 2, 2, 2);
  const want = pattern(W, H - 2, 2, W);
  const r = corner[3 * 4];
  const wr0 = want[(1 * W + (W - 1)) * 4];
  assert(Math.abs(r - wr0) <= 12, `右下の画素の R：期待 ${wr0} 実際 ${r}`);
  bm.close();
  note(`${(blob.size / 1e6).toFixed(1)} MB、書き出し ${((t1 - t0) / 1000).toFixed(1)} 秒（PC）`);
});

test('単色(200,100,50)を書き出して読み戻すと各色 ±4 以内', async () => {
  const wr = createJpegWriter(64, 64, 0.92);
  wr.writeRows(solidRGBA(64, 64, 200, 100, 50), 64);
  const bm = await createImageBitmap(wr.finish());
  const px = await readRegion(bm, 0, 0, 64, 64);
  let worst = 0;
  for (let i = 0; i < px.length; i += 4) {
    worst = Math.max(worst, Math.abs(px[i] - 200), Math.abs(px[i + 1] - 100), Math.abs(px[i + 2] - 50));
  }
  assert(worst <= 4, `いちばん大きい差 ${worst}`);
  note(`いちばん大きい差 ${worst}`);
});

test('帯 5 本に分けて書いても1回で書いても同じバイト列', async () => {
  const W = 100, H = 90;
  const all = pattern(W, 0, H, W);
  const one = createJpegWriter(W, H, 0.92);
  one.writeRows(all, H);
  const a = await blobBytes(one.finish());

  const five = createJpegWriter(W, H, 0.92);
  let y = 0;
  for (const h of [16, 32, 16, 16, 10]) {
    five.writeRows(all.slice(y * W * 4, (y + h) * W * 4), h);
    y += h;
  }
  const b = await blobBytes(five.finish());
  assertEqual(a.length, b.length, 'バイト数');
  assertEqual(a.every((v, i) => v === b[i]), true, '中身');

  // 16 行単位でない途中の帯でも同じになる
  const odd = createJpegWriter(W, H, 0.92);
  y = 0;
  for (const h of [7, 30, 25, 28]) {
    odd.writeRows(all.slice(y * W * 4, (y + h) * W * 4), h);
    y += h;
  }
  const c = await blobBytes(odd.finish());
  assertEqual(a.every((v, i) => v === c[i]) && a.length === c.length, true, '端数の帯');
});

test('なめらかな模様の画質（平均の差が小さい）と、Pillow でも読める', async () => {
  const W = 333, H = 250;
  const src = patternRGBA(W, H, (x, y) => [x * 255 / W, y * 255 / H, 128 + 100 * Math.sin(x / 20)]);
  const wr = createJpegWriter(W, H, 0.92);
  wr.writeRows(src, H);
  const blob = wr.finish();
  const bytes = await blobBytes(blob);
  assertEqual([bytes[0], bytes[1], bytes[bytes.length - 2], bytes[bytes.length - 1]], [0xff, 0xd8, 0xff, 0xd9], 'SOI/EOI');
  const bm = await createImageBitmap(blob);
  const px = await readRegion(bm, 0, 0, W, H);
  let sum = 0;
  for (let i = 0; i < px.length; i++) if ((i & 3) !== 3) sum += Math.abs(px[i] - src[i]);
  const mae = sum / (W * H * 3);
  assert(mae < 1.5, `平均の差 ${mae.toFixed(2)}`);
  note(`平均の差 ${mae.toFixed(2)}`);
  addArtifact('jpeg_gradient_333x250.jpg', bytes);
});

test('APP1 を渡すと SOI の直後に入る', async () => {
  const app1 = new Uint8Array([0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00]);
  const wr = createJpegWriter(8, 8, 0.92, app1);
  wr.writeRows(solidRGBA(8, 8, 10, 20, 30), 8);
  const b = await blobBytes(wr.finish());
  assertEqual(Array.from(b.subarray(0, 12)), [0xff, 0xd8, ...app1], '先頭');
});

test('行が足りない・多すぎるときは知らせる', () => {
  const wr = createJpegWriter(8, 8, 0.92);
  let threw = false;
  try { wr.finish(); } catch { threw = true; }
  assert(threw, '行が足りないのに finish できた');
  const wr2 = createJpegWriter(8, 8, 0.92);
  threw = false;
  try { wr2.writeRows(solidRGBA(8, 9, 0, 0, 0), 9); } catch { threw = true; }
  assert(threw, '高さより多い行を受け付けた');
});
