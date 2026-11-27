import { test, assert, assertEqual, note } from './harness.js';
import { NEUTRAL, FIGHT_CLUB } from '../js/params.js';
import { planStrips } from '../js/strips.js';
import { exportFullRes } from '../js/export.js';
import { readCaptureDate } from '../js/exif.js';
import { listApp1Tags } from './exif.test.js';
import { fetchBuffer, loadImage, readRegion, watchCanvasSizes, addArtifact, realNow } from './util.js';

const LIMIT = 4096 * 4096;

function checkPlan(plan, width, height, multiple = 16, maxPixels = LIMIT) {
  let y = 0;
  plan.forEach((s, i) => {
    assertEqual(s.y, y, `帯 ${i} の上端`);
    assert(s.h > 0, `帯 ${i} の高さが 0`);
    assert(width * s.h <= maxPixels, `帯 ${i} が上限を超える（${width}×${s.h}）`);
    if (i < plan.length - 1) assertEqual(s.h % multiple, 0, `帯 ${i} の高さが ${multiple} の倍数でない`);
    y += s.h;
  });
  assertEqual(y, height, 'h の合計');
}

test('planStrips(8064, 6048) の帯がすべて上限以内で、h の合計が 6048', () => {
  const plan = planStrips(8064, 6048);
  checkPlan(plan, 8064, 6048);
  // 上限以内でいちばん高い帯（16 の倍数）になっている
  assertEqual(plan[0].h, Math.floor(LIMIT / 8064 / 16) * 16, '帯の高さ');
  note(`帯 ${plan.length} 本：` + plan.map((s) => `${s.y}+${s.h}`).join(', '));
});

test('planStrips(4031, 3023) の最後の帯が端数', () => {
  const plan = planStrips(4031, 3023);
  checkPlan(plan, 4031, 3023);
  assert(plan[plan.length - 1].h % 16 !== 0, '最後の帯が端数でない');
  // 上限を小さくして何本にも分けたときも同じ決まり
  const small = planStrips(4031, 3023, 4031 * 100);
  checkPlan(small, 4031, 3023, 16, 4031 * 100);
  assert(small.length > 30, '何本にも分かれていない');
  assertEqual(small[small.length - 1].h, 3023 % 96, '最後の帯');
  // 小さい画像は1本
  assertEqual(planStrips(10, 7), [{ y: 0, h: 7 }]);
  let threw = false;
  try { planStrips(0, 10); } catch { threw = true; }
  assert(threw, '大きさ 0 を受け付けた');
});

// 帯の境目の行の前後の差（全画素・全色の平均）
async function rowJump(bitmap, y) {
  const px = await readRegion(bitmap, 0, y - 1, bitmap.width, 2);
  const stride = bitmap.width * 4;
  let sum = 0;
  for (let i = 0; i < stride; i++) if ((i & 3) !== 3) sum += Math.abs(px[i] - px[i + stride]);
  return sum / (bitmap.width * 3);
}

let bigCache = null;
async function bigImage() {
  if (!bigCache) {
    bigCache = {
      img: await loadImage('fixtures/big_8064x6048.jpg'),
      buf: await fetchBuffer('fixtures/big_8064x6048.jpg'),
    };
  }
  return bigCache;
}

const bigResults = {};

test('8064×6048 の画像を exportFullRes すると 8064×6048 の JPEG（4096×4096 を超える canvas を作らない）', async () => {
  const { img, buf } = await bigImage();
  assertEqual([img.naturalWidth, img.naturalHeight], [8064, 6048], '試験用の画像');
  const watch = watchCanvasSizes();
  const progress = [];
  let blob;
  const t0 = await realNow();
  try {
    blob = await exportFullRes(img, buf, FIGHT_CLUB, (p) => progress.push(p));
  } finally {
    watch.stop();
  }
  const sec = ((await realNow()) - t0) / 1000;
  assert(watch.maxPixels > 0, 'canvas の見張りが働いていない');
  assert(watch.maxPixels <= LIMIT, `上限を超える canvas：${watch.maxW}×${watch.maxH}`);
  const bm = await createImageBitmap(blob);
  assertEqual([bm.width, bm.height], [8064, 6048], '保存した JPEG の大きさ');
  assert(progress.length >= 3 && progress[progress.length - 1] === 1, '進み具合が 1 で終わらない');
  assert(progress.every((p, i) => i === 0 || p >= progress[i - 1]), '進み具合が戻った');
  const d = readCaptureDate(await blob.arrayBuffer());
  assertEqual(d, { dateTimeOriginal: '2026:11:21 09:08:07' }, '撮影日時');
  bigResults.fc = bm;
  note(`いちばん大きい canvas ${watch.maxW}×${watch.maxH}、${(blob.size / 1e6).toFixed(1)} MB、PC で ${sec.toFixed(1)} 秒`);
  // 内訳の目安：JPEG 書き出しだけの時間（同じ大きさ・同じ画素を流し込む）
  const { createJpegWriter } = await import('../js/jpeg.js');
  const rows = await readRegion(bm, 0, 0, 8064, 2080);
  const j0 = await realNow();
  const wr = createJpegWriter(8064, 6048, 0.92);
  for (const s of planStrips(8064, 6048)) wr.writeRows(rows, s.h);
  wr.finish();
  note(`うち JPEG 書き出しだけなら ${(((await realNow()) - j0) / 1000).toFixed(1)} 秒（残りは GPU の代わりの CPU 処理＝swiftshader と画像の読み書き）`);
});

test('保存結果の帯の境目の行の前後で、画素の差が NEUTRAL のときと同程度', async () => {
  const { img, buf } = await bigImage();
  if (!bigResults.fc) bigResults.fc = await createImageBitmap(await exportFullRes(img, buf, FIGHT_CLUB, () => {}));
  const neutral = await createImageBitmap(await exportFullRes(img, buf, NEUTRAL, () => {}));
  const plan = planStrips(8064, 6048);
  const seams = plan.slice(1).map((s) => s.y);
  assert(seams.length >= 2, '境目が無い');
  const report = [];
  for (const [name, bm] of [['FIGHT_CLUB', bigResults.fc], ['NEUTRAL', neutral]]) {
    for (const y of seams) {
      const at = await rowJump(bm, y);
      // 比べる相手：同じ画像の、境目でない JPEG の区切り（16 行ごと）の行
      const others = [];
      for (const dy of [-48, -32, -16, 16, 32, 48]) others.push(await rowJump(bm, y + dy));
      const ref = Math.max(...others);
      report.push(`${name} y=${y}: 境目 ${at.toFixed(2)} / ほかの区切り 最大 ${ref.toFixed(2)}`);
      assert(at <= ref * 1.5 + 0.5, `${name} の y=${y} で段差（境目 ${at.toFixed(2)}、ほか ${ref.toFixed(2)}）`);
    }
  }
  // 拡大して目で見る用：境目（y=2080）の前後を切り出して PNG で残す（tests/out/）
  const crop = document.createElement('canvas');
  crop.width = 400;
  crop.height = 120;
  const cctx = crop.getContext('2d');
  cctx.imageSmoothingEnabled = false;
  cctx.drawImage(bigResults.fc, 7900, seams[0] - 30, 100, 60, 0, 0, 400, 120);   // 4 倍に拡大
  const png = await new Promise((r) => crop.toBlob(r, 'image/png'));
  addArtifact(`seam_crop_y${seams[0]}_x4.png`, new Uint8Array(await png.arrayBuffer()));
  crop.width = 0;
  neutral.close();
  bigResults.fc.close();
  note(report.join(' / '));
});

test('向き 6 の EXIF 付き 300×200 の JPEG を保存すると 200×300', async () => {
  const img = await loadImage('fixtures/orient6_300x200.jpg');
  assertEqual([img.naturalWidth, img.naturalHeight], [200, 300], 'ブラウザーの見た目の縦横');
  const blob = await exportFullRes(img, await fetchBuffer('fixtures/orient6_300x200.jpg'), NEUTRAL, () => {});
  const bytes = new Uint8Array(await blob.arrayBuffer());
  addArtifact('export_orient6.jpg', bytes);
  const bm = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  assertEqual([bm.width, bm.height], [200, 300], '保存した JPEG の縦横');
  // 中身も見た目どおり（元の写真をブラウザーが描いたものとほぼ同じ）
  const want = await readRegion(img, 0, 0, 200, 300);
  const got = await readRegion(bm, 0, 0, 200, 300);
  let sum = 0;
  for (let i = 0; i < want.length; i++) if ((i & 3) !== 3) sum += Math.abs(want[i] - got[i]);
  const mae = sum / (200 * 300 * 3);
  assert(mae < 4, `見た目と違う（平均の差 ${mae.toFixed(2)}）`);
  // 向きの情報（EXIF）は付けない
  assert(!(bytes[2] === 0xff && bytes[3] === 0xe1), 'EXIF が付いている');
  note(`平均の差 ${mae.toFixed(2)}`);
});

test('日時付きの写真を保存すると同じ日時が入り、日時の無い写真では APP1 が無い', async () => {
  const dated = await exportFullRes(await loadImage('fixtures/exif_iphone.jpg'),
    await fetchBuffer('fixtures/exif_iphone.jpg'), FIGHT_CLUB, () => {});
  const db = new Uint8Array(await dated.arrayBuffer());
  assertEqual(readCaptureDate(db.buffer), { dateTimeOriginal: '2026:11:20 14:30:15', offsetTimeOriginal: '+09:00' });
  assertEqual([db[2], db[3]], [0xff, 0xe1], 'SOI の直後が APP1');
  const len = (db[4] << 8) | db[5];
  const tags = listApp1Tags(db.subarray(2, 4 + len)).sort((a, b) => a - b);
  assertEqual(tags, [0x0132, 0x8769, 0x9003, 0x9011], 'EXIF の項目（GPS・機種・向きなし）');
  addArtifact('export_dated.jpg', db);

  for (const name of ['noexif.jpg', 'plain.png']) {
    const out = await exportFullRes(await loadImage('fixtures/' + name),
      await fetchBuffer('fixtures/' + name), FIGHT_CLUB, () => {});
    const b = new Uint8Array(await out.arrayBuffer());
    let hasApp1 = false;
    // SOS までの区切りに APP1 が無いか
    for (let p = 2; p + 4 <= b.length && b[p] === 0xff && b[p + 1] !== 0xda;) {
      if (b[p + 1] === 0xe1) hasApp1 = true;
      p += 2 + ((b[p + 2] << 8) | b[p + 3]);
    }
    assert(!hasApp1, `${name} に APP1 がある`);
    if (name === 'noexif.jpg') addArtifact('export_nodate.jpg', b);
  }
});
