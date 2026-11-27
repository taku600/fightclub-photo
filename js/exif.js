// 撮影日時の読み取りと、日時だけの EXIF（APP1）の作成
// 場所（GPS）・機種・向きなど、日時以外の情報は読まないし書かない。

const DATE_RE = /^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}$/;
const OFFSET_RE = /^[+-]\d{2}:\d{2}$/;

function isValidDate(s) {
  return typeof s === 'string' && DATE_RE.test(s) && !s.startsWith('0000');
}

function toDataView(input) {
  if (input instanceof ArrayBuffer) return new DataView(input);
  if (ArrayBuffer.isView(input)) return new DataView(input.buffer, input.byteOffset, input.byteLength);
  return null;
}

// TIFF（EXIF の中身）から日時を探す。start：TIFF の先頭、end：APP1 の終わり
function parseTiff(v, start, end) {
  if (start + 8 > end) return null;
  const order = v.getUint16(start);
  if (order !== 0x4949 && order !== 0x4d4d) return null;
  const le = order === 0x4949;
  const u16 = (o) => { if (start + o + 2 > end) throw new RangeError(); return v.getUint16(start + o, le); };
  const u32 = (o) => { if (start + o + 4 > end) throw new RangeError(); return v.getUint32(start + o, le); };
  if (u16(2) !== 42) return null;

  // IFD を読んで { tag: 文字列 or 数 } にする（日時の項目と Exif IFD への道しるべだけ）
  const WANT = new Set([0x0132, 0x8769, 0x9003, 0x9004, 0x9010, 0x9011, 0x9012]);
  function readIfd(off) {
    const out = {};
    const n = u16(off);
    if (n > 1000) return out;
    for (let i = 0; i < n; i++) {
      const e = off + 2 + i * 12;
      const tag = u16(e);
      if (!WANT.has(tag)) continue;
      const type = u16(e + 2);
      const count = u32(e + 4);
      if (tag === 0x8769) {
        if (type === 4 || type === 13) out[tag] = u32(e + 8);
        continue;
      }
      if (type !== 2 || count === 0 || count > 64) continue;
      const at = count <= 4 ? e + 8 : u32(e + 8);
      if (start + at + count > end) continue;
      let s = '';
      for (let k = 0; k < count; k++) {
        const c = v.getUint8(start + at + k);
        if (c === 0) break;
        s += String.fromCharCode(c);
      }
      out[tag] = s.trim();
    }
    return out;
  }

  const ifd0 = readIfd(u32(4));
  let exif = {};
  if (typeof ifd0[0x8769] === 'number' && ifd0[0x8769] > 0) {
    try { exif = readIfd(ifd0[0x8769]); } catch { exif = {}; }
  }
  // 撮影日時 → デジタル化の日時 → 更新日時 の順に探す（時差はそれぞれ対になる項目）
  const candidates = [
    [exif[0x9003], exif[0x9011]],
    [exif[0x9004], exif[0x9012]],
    [ifd0[0x0132], exif[0x9010]],
  ];
  for (const [date, offset] of candidates) {
    if (isValidDate(date)) {
      const r = { dateTimeOriginal: date };
      if (typeof offset === 'string' && OFFSET_RE.test(offset)) r.offsetTimeOriginal = offset;
      return r;
    }
  }
  return null;
}

// JPEG の APP1 の EXIF から撮影日時を読む。JPEG でない・EXIF が無い・壊れているときは null
export function readCaptureDate(arrayBuffer) {
  try {
    const v = toDataView(arrayBuffer);
    if (!v) return null;
    const len = v.byteLength;
    if (len < 4 || v.getUint16(0) !== 0xffd8) return null;
    let pos = 2;
    while (pos + 4 <= len) {
      if (v.getUint8(pos) !== 0xff) return null;
      const marker = v.getUint8(pos + 1);
      if (marker === 0xff) { pos++; continue; }
      if (marker === 0xd9 || marker === 0xda) break;          // 画像の中身に入ったら終わり
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { pos += 2; continue; }
      const segLen = v.getUint16(pos + 2);
      if (segLen < 2) return null;
      const segStart = pos + 4;
      const segEnd = pos + 2 + segLen;
      if (segEnd > len) return null;
      if (marker === 0xe1 && segEnd - segStart >= 14
        && v.getUint32(segStart) === 0x45786966 && v.getUint16(segStart + 4) === 0) {   // "Exif\0\0"
        let r = null;
        try { r = parseTiff(v, segStart + 6, segEnd); } catch { r = null; }
        if (r) return r;
      }
      pos = segEnd;
    }
    return null;
  } catch {
    return null;
  }
}

// IFD0 に DateTime、Exif IFD に DateTimeOriginal（と OffsetTimeOriginal）だけを持つ APP1
export function buildDateOnlyApp1(date) {
  const dto = date && date.dateTimeOriginal;
  if (!isValidDate(dto)) throw new Error('撮影日時の形が正しくありません');
  const offset = date.offsetTimeOriginal && OFFSET_RE.test(date.offsetTimeOriginal)
    ? date.offsetTimeOriginal : null;

  const ascii = (s) => { const a = new Uint8Array(s.length + 1); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; };
  const dateBytes = ascii(dto);                 // 20 バイト
  const offBytes = offset ? ascii(offset) : null; // 7 バイト

  // 並び（小さい桁が先 = II）
  const ifd0At = 8;
  const ifd0Size = 2 + 2 * 12 + 4;
  const dateAt = ifd0At + ifd0Size;             // 38
  const exifAt = dateAt + dateBytes.length;     // 58
  const exifCount = offBytes ? 2 : 1;
  const exifSize = 2 + exifCount * 12 + 4;
  const dtoAt = exifAt + exifSize;
  const offAt = dtoAt + dateBytes.length;
  let tiffLen = offAt + (offBytes ? offBytes.length : 0);
  if (tiffLen % 2) tiffLen++;

  const tiff = new Uint8Array(tiffLen);
  const v = new DataView(tiff.buffer);
  tiff[0] = 0x49; tiff[1] = 0x49;
  v.setUint16(2, 42, true);
  v.setUint32(4, ifd0At, true);
  const entry = (at, tag, type, count, value) => {
    v.setUint16(at, tag, true);
    v.setUint16(at + 2, type, true);
    v.setUint32(at + 4, count, true);
    v.setUint32(at + 8, value, true);
  };
  // IFD0
  v.setUint16(ifd0At, 2, true);
  entry(ifd0At + 2, 0x0132, 2, dateBytes.length, dateAt);     // DateTime
  entry(ifd0At + 14, 0x8769, 4, 1, exifAt);                   // Exif IFD
  v.setUint32(ifd0At + 26, 0, true);
  tiff.set(dateBytes, dateAt);
  // Exif IFD
  v.setUint16(exifAt, exifCount, true);
  entry(exifAt + 2, 0x9003, 2, dateBytes.length, dtoAt);       // DateTimeOriginal
  if (offBytes) entry(exifAt + 14, 0x9011, 2, offBytes.length, offAt); // OffsetTimeOriginal
  v.setUint32(exifAt + 2 + exifCount * 12, 0, true);
  tiff.set(dateBytes, dtoAt);
  if (offBytes) tiff.set(offBytes, offAt);

  const segLen = 2 + 6 + tiff.length;
  const app1 = new Uint8Array(2 + segLen);
  app1[0] = 0xff; app1[1] = 0xe1;
  app1[2] = (segLen >> 8) & 255; app1[3] = segLen & 255;
  app1.set([0x45, 0x78, 0x69, 0x66, 0, 0], 4);   // "Exif\0\0"
  app1.set(tiff, 10);
  return app1;
}
