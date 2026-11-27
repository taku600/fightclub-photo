import { test, assert, assertEqual } from './harness.js';
import { readCaptureDate, buildDateOnlyApp1 } from '../js/exif.js';
import { createJpegWriter } from '../js/jpeg.js';
import { fetchBuffer, solidRGBA } from './util.js';

// APP1（"Exif\0\0" から）の中のすべての IFD の tag を集める（試験側で独立に読む）
export function listApp1Tags(app1) {
  const v = new DataView(app1.buffer, app1.byteOffset, app1.byteLength);
  // FF E1 長さ(2) "Exif\0\0" TIFF…
  const t = 10;
  const le = v.getUint16(t) === 0x4949;
  const u16 = (o) => v.getUint16(t + o, le);
  const u32 = (o) => v.getUint32(t + o, le);
  const tags = [];
  const seen = new Set();
  const walk = (off) => {
    if (!off || seen.has(off)) return;
    seen.add(off);
    const n = u16(off);
    for (let i = 0; i < n; i++) {
      const e = off + 2 + i * 12;
      const tag = u16(e);
      tags.push(tag);
      if (tag === 0x8769 || tag === 0x8825 || tag === 0xa005) walk(u32(e + 8));
    }
    walk(u32(off + 2 + n * 12));
  };
  walk(u32(4));
  return tags;
}

test('iPhone 形式の EXIF 付き JPEG から日時を読める', async () => {
  const d = readCaptureDate(await fetchBuffer('fixtures/exif_iphone.jpg'));
  assertEqual(d, { dateTimeOriginal: '2026:11:20 14:30:15', offsetTimeOriginal: '+09:00' });
});

test('並びが II（小さい桁が先）の EXIF・時差なしでも読める', async () => {
  const d = readCaptureDate(await fetchBuffer('fixtures/exif_pillow_ii.jpg'));
  assertEqual(d, { dateTimeOriginal: '2025:01:02 03:04:05' });
});

test('EXIF の無い JPEG・PNG は null', async () => {
  assertEqual(readCaptureDate(await fetchBuffer('fixtures/noexif.jpg')), null, 'JPEG');
  assertEqual(readCaptureDate(await fetchBuffer('fixtures/plain.png')), null, 'PNG');
  assertEqual(readCaptureDate(await fetchBuffer('fixtures/orient6_300x200.jpg')), null, '向きだけの EXIF');
});

test('壊れた・途中で切れたファイルでも例外を出さず null', async () => {
  const good = new Uint8Array(await fetchBuffer('fixtures/exif_iphone.jpg'));
  assertEqual(readCaptureDate(new ArrayBuffer(0)), null, '空');
  assertEqual(readCaptureDate(new Uint8Array([0xff, 0xd8]).buffer), null, 'SOI だけ');
  for (const n of [4, 10, 20, 40, 80, 120, 200, 300]) {
    const r = readCaptureDate(good.slice(0, n).buffer);
    assert(r === null || typeof r.dateTimeOriginal === 'string', `${n} バイトで切ったとき`);
  }
  // 中身をでたらめに書き換えても止まらない
  const junk = good.slice(0, 600);
  for (let i = 20; i < 600; i += 7) junk[i] = (i * 31) & 255;
  readCaptureDate(junk.buffer);
  assertEqual(readCaptureDate(null), null, 'null');
});

test('buildDateOnlyApp1 を付けた JPEG を readCaptureDate で読み戻すと同じ日時', async () => {
  for (const date of [
    { dateTimeOriginal: '2026:11:20 14:30:15', offsetTimeOriginal: '+09:00' },
    { dateTimeOriginal: '2024:02:29 23:59:59' },
  ]) {
    const app1 = buildDateOnlyApp1(date);
    const wr = createJpegWriter(16, 16, 0.92, app1);
    wr.writeRows(solidRGBA(16, 16, 50, 60, 70), 16);
    const buf = await wr.finish().arrayBuffer();
    assertEqual(readCaptureDate(buf), date);
    const bm = await createImageBitmap(new Blob([buf], { type: 'image/jpeg' }));
    assertEqual([bm.width, bm.height], [16, 16], 'ブラウザーで読める');
  }
});

test('作った APP1 に GPS（0x8825）・向き（0x0112）・機種（0x0110）が無い', () => {
  const app1 = buildDateOnlyApp1({ dateTimeOriginal: '2026:11:20 14:30:15', offsetTimeOriginal: '+09:00' });
  assertEqual([app1[0], app1[1]], [0xff, 0xe1], 'APP1 の印');
  assertEqual((app1[2] << 8) | app1[3], app1.length - 2, '長さ');
  const tags = listApp1Tags(app1).sort((a, b) => a - b);
  for (const bad of [0x8825, 0x0112, 0x0110, 0x010f]) assert(!tags.includes(bad), `0x${bad.toString(16)} がある`);
  assertEqual(tags, [0x0132, 0x8769, 0x9003, 0x9011], '入っている項目');
  const tags2 = listApp1Tags(buildDateOnlyApp1({ dateTimeOriginal: '2026:11:20 14:30:15' })).sort((a, b) => a - b);
  assertEqual(tags2, [0x0132, 0x8769, 0x9003], '時差なし');
});

test('おかしな日時は APP1 にしない', () => {
  let threw = false;
  try { buildDateOnlyApp1({ dateTimeOriginal: 'きのう' }); } catch { threw = true; }
  assert(threw, '形の違う日時を受け付けた');
});
