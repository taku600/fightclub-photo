// 帯を上から順に流し込める JPEG 書き出し（ベースライン、YCbCr 4:2:0）
//
// 使い方：
//   const w = createJpegWriter(width, height, 0.92, app1Bytes);
//   w.writeRows(rgba, rowCount);   // 何回に分けてもよい（16 行単位が速い）
//   const blob = w.finish();
//
// メモリに持つのは、処理中の 16 行分と、出来上がったバイト列だけ。

// 8×8 の並び（左上から右へ）→ ジグザグの順番
const ZIGZAG = new Int32Array([
  0, 1, 5, 6, 14, 15, 27, 28,
  2, 4, 7, 13, 16, 26, 29, 42,
  3, 8, 12, 17, 25, 30, 41, 43,
  9, 11, 18, 24, 31, 40, 44, 53,
  10, 19, 23, 32, 39, 45, 52, 54,
  20, 22, 33, 38, 46, 51, 55, 60,
  21, 34, 37, 47, 50, 56, 59, 61,
  35, 36, 48, 49, 57, 58, 62, 63,
]);

// JPEG 規格の参考の量子化表（明るさ・色）
const STD_LUM_QT = [
  16, 11, 10, 16, 24, 40, 51, 61,
  12, 12, 14, 19, 26, 58, 60, 55,
  14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77,
  24, 35, 55, 64, 81, 104, 113, 92,
  49, 64, 78, 87, 103, 121, 120, 101,
  72, 92, 95, 98, 112, 100, 103, 99,
];
const STD_CHR_QT = [
  17, 18, 24, 47, 99, 99, 99, 99,
  18, 21, 26, 66, 99, 99, 99, 99,
  24, 26, 56, 99, 99, 99, 99, 99,
  47, 66, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
];

// JPEG 規格の参考のハフマン表
const DC_LUM_BITS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const DC_LUM_VALS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const DC_CHR_BITS = [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
const DC_CHR_VALS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const AC_LUM_BITS = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
const AC_LUM_VALS = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07,
  0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0,
  0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
  0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49,
  0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69,
  0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
  0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7,
  0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5,
  0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
  0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
];
const AC_CHR_BITS = [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77];
const AC_CHR_VALS = [
  0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71,
  0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0,
  0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26,
  0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48,
  0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68,
  0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
  0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5,
  0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3,
  0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
  0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
];

// 速い DCT（AAN 方式）の係数
const AASF = [1.0, 1.387039845, 1.306562965, 1.175875602, 1.0, 0.785694958, 0.5411961, 0.275899379];

function scaledTable(base, quality) {
  const q = Math.min(100, Math.max(1, Math.round(quality * 100)));
  const s = q < 50 ? 5000 / q : 200 - 2 * q;
  return base.map((t) => Math.min(255, Math.max(1, Math.floor((t * s + 50) / 100))));
}

function divisors(qt) {
  const d = new Float32Array(64);
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const k = row * 8 + col;
      d[k] = 1 / (qt[k] * AASF[row] * AASF[col] * 8);
    }
  }
  return d;
}

function buildHuffman(bits, vals) {
  let total = 0;
  for (const b of bits) total += b;
  if (total !== vals.length) throw new Error('ハフマン表の数が合いません');
  const codes = new Uint16Array(256);
  const lens = new Uint8Array(256);
  let code = 0;
  let k = 0;
  for (let len = 1; len <= 16; len++) {
    for (let i = 0; i < bits[len - 1]; i++) {
      codes[vals[k]] = code;
      lens[vals[k]] = len;
      code++;
      k++;
    }
    code <<= 1;
  }
  return { codes, lens };
}

const HUFF = {
  dcY: buildHuffman(DC_LUM_BITS, DC_LUM_VALS),
  acY: buildHuffman(AC_LUM_BITS, AC_LUM_VALS),
  dcC: buildHuffman(DC_CHR_BITS, DC_CHR_VALS),
  acC: buildHuffman(AC_CHR_BITS, AC_CHR_VALS),
};

// 8×8 の DCT（その場で書き換え）
function fdct(d, o) {
  for (let i = 0; i < 64; i += 8) {
    const p = o + i;
    const d0 = d[p], d1 = d[p + 1], d2 = d[p + 2], d3 = d[p + 3];
    const d4 = d[p + 4], d5 = d[p + 5], d6 = d[p + 6], d7 = d[p + 7];
    const t0 = d0 + d7, t7 = d0 - d7, t1 = d1 + d6, t6 = d1 - d6;
    const t2 = d2 + d5, t5 = d2 - d5, t3 = d3 + d4, t4 = d3 - d4;
    let t10 = t0 + t3;
    const t13 = t0 - t3;
    let t11 = t1 + t2;
    let t12 = t1 - t2;
    d[p] = t10 + t11;
    d[p + 4] = t10 - t11;
    const z1 = (t12 + t13) * 0.707106781;
    d[p + 2] = t13 + z1;
    d[p + 6] = t13 - z1;
    t10 = t4 + t5;
    t11 = t5 + t6;
    t12 = t6 + t7;
    const z5 = (t10 - t12) * 0.382683433;
    const z2 = 0.5411961 * t10 + z5;
    const z4 = 1.306562965 * t12 + z5;
    const z3 = t11 * 0.707106781;
    const z11 = t7 + z3;
    const z13 = t7 - z3;
    d[p + 5] = z13 + z2;
    d[p + 3] = z13 - z2;
    d[p + 1] = z11 + z4;
    d[p + 7] = z11 - z4;
  }
  for (let i = 0; i < 8; i++) {
    const p = o + i;
    const d0 = d[p], d1 = d[p + 8], d2 = d[p + 16], d3 = d[p + 24];
    const d4 = d[p + 32], d5 = d[p + 40], d6 = d[p + 48], d7 = d[p + 56];
    const t0 = d0 + d7, t7 = d0 - d7, t1 = d1 + d6, t6 = d1 - d6;
    const t2 = d2 + d5, t5 = d2 - d5, t3 = d3 + d4, t4 = d3 - d4;
    let t10 = t0 + t3;
    const t13 = t0 - t3;
    let t11 = t1 + t2;
    let t12 = t1 - t2;
    d[p] = t10 + t11;
    d[p + 32] = t10 - t11;
    const z1 = (t12 + t13) * 0.707106781;
    d[p + 16] = t13 + z1;
    d[p + 48] = t13 - z1;
    t10 = t4 + t5;
    t11 = t5 + t6;
    t12 = t6 + t7;
    const z5 = (t10 - t12) * 0.382683433;
    const z2 = 0.5411961 * t10 + z5;
    const z4 = 1.306562965 * t12 + z5;
    const z3 = t11 * 0.707106781;
    const z11 = t7 + z3;
    const z13 = t7 - z3;
    d[p + 40] = z13 + z2;
    d[p + 24] = z13 - z2;
    d[p + 8] = z11 + z4;
    d[p + 56] = z11 - z4;
  }
}

// 出来上がったバイト列（1MB ずつの塊で持つ）
function createByteSink() {
  const CHUNK = 1 << 20;
  const chunks = [];
  let buf = new Uint8Array(CHUNK);
  let pos = 0;
  return {
    byte(b) {
      if (pos === CHUNK) { chunks.push(buf); buf = new Uint8Array(CHUNK); pos = 0; }
      buf[pos++] = b;
    },
    bytes(arr) {
      for (let i = 0; i < arr.length; i++) this.byte(arr[i]);
    },
    word(w) { this.byte((w >> 8) & 255); this.byte(w & 255); },
    toBlob() {
      const parts = chunks.slice();
      parts.push(buf.subarray(0, pos));
      return new Blob(parts, { type: 'image/jpeg' });
    },
  };
}

export function createJpegWriter(width, height, quality = 0.92, app1Bytes) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
    || width > 65535 || height > 65535) {
    throw new Error(`JPEG にできない大きさです（${width}×${height}）`);
  }
  const qY = scaledTable(STD_LUM_QT, quality);
  const qC = scaledTable(STD_CHR_QT, quality);
  const fdY = divisors(qY);
  const fdC = divisors(qC);

  const out = createByteSink();

  // ---- 見出し ----
  out.word(0xffd8); // SOI
  if (app1Bytes && app1Bytes.length) {
    out.bytes(app1Bytes);
  } else {
    // JFIF
    out.bytes([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00,
      0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);
  }
  // DQT（ジグザグの順で書く）
  out.word(0xffdb);
  out.word(2 + 65 * 2);
  for (const [id, qt] of [[0, qY], [1, qC]]) {
    out.byte(id);
    const zz = new Uint8Array(64);
    for (let k = 0; k < 64; k++) zz[ZIGZAG[k]] = qt[k];
    out.bytes(zz);
  }
  // SOF0
  out.word(0xffc0);
  out.word(17);
  out.byte(8);
  out.word(height);
  out.word(width);
  out.byte(3);
  out.bytes([1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  // DHT
  const tables = [
    [0x00, DC_LUM_BITS, DC_LUM_VALS], [0x10, AC_LUM_BITS, AC_LUM_VALS],
    [0x01, DC_CHR_BITS, DC_CHR_VALS], [0x11, AC_CHR_BITS, AC_CHR_VALS],
  ];
  let dhtLen = 2;
  for (const [, , vals] of tables) dhtLen += 17 + vals.length;
  out.word(0xffc4);
  out.word(dhtLen);
  for (const [cls, bits, vals] of tables) {
    out.byte(cls);
    out.bytes(bits);
    out.bytes(vals);
  }
  // SOS
  out.word(0xffda);
  out.word(12);
  out.byte(3);
  out.bytes([1, 0x00, 2, 0x11, 3, 0x11]);
  out.bytes([0, 63, 0]);

  // ---- 中身 ----
  let bitBuf = 0;
  let bitCnt = 0;
  function putBits(code, len) {
    bitBuf = (bitBuf << len) | code;
    bitCnt += len;
    while (bitCnt >= 8) {
      const b = (bitBuf >>> (bitCnt - 8)) & 255;
      out.byte(b);
      if (b === 255) out.byte(0);
      bitCnt -= 8;
    }
    bitBuf &= (1 << bitCnt) - 1;
  }

  const DU = new Int32Array(64);
  function encodeBlock(data, off, fdtbl, dcPrev, dc, ac) {
    fdct(data, off);
    for (let i = 0; i < 64; i++) {
      const v = data[off + i] * fdtbl[i];
      DU[ZIGZAG[i]] = v > 0 ? (v + 0.5) | 0 : (v - 0.5) | 0;
    }
    const diff = DU[0] - dcPrev;
    if (diff === 0) {
      putBits(dc.codes[0], dc.lens[0]);
    } else {
      const a = diff < 0 ? -diff : diff;
      const nb = 32 - Math.clz32(a);
      putBits(dc.codes[nb], dc.lens[nb]);
      putBits(diff < 0 ? diff + (1 << nb) - 1 : diff, nb);
    }
    let end = 63;
    while (end > 0 && DU[end] === 0) end--;
    if (end === 0) {
      putBits(ac.codes[0], ac.lens[0]);
      return DU[0];
    }
    let i = 1;
    while (i <= end) {
      const start = i;
      while (DU[i] === 0 && i <= end) i++;
      let zeros = i - start;
      if (zeros >= 16) {
        const n = zeros >> 4;
        for (let k = 0; k < n; k++) putBits(ac.codes[0xf0], ac.lens[0xf0]);
        zeros &= 15;
      }
      const v = DU[i];
      const a = v < 0 ? -v : v;
      const nb = 32 - Math.clz32(a);
      const sym = (zeros << 4) + nb;
      putBits(ac.codes[sym], ac.lens[sym]);
      putBits(v < 0 ? v + (1 << nb) - 1 : v, nb);
      i++;
    }
    if (end !== 63) putBits(ac.codes[0], ac.lens[0]);
    return DU[0];
  }

  const stride = width * 4;
  const mcuCols = Math.ceil(width / 16);
  const Y = new Float32Array(256);   // 8×8 が4つ（左上・右上・左下・右下）
  const CB = new Float32Array(64);
  const CR = new Float32Array(64);
  const xoff = new Int32Array(16);
  let dcY = 0;
  let dcCb = 0;
  let dcCr = 0;

  // 16 行分（validRows 行より下は最後の行を繰り返す）を書き出す
  function encodeMcuRow(src, base, validRows) {
    for (let mx = 0; mx < mcuCols; mx++) {
      const x0 = mx * 16;
      for (let i = 0; i < 16; i++) xoff[i] = Math.min(x0 + i, width - 1) * 4;
      CB.fill(0);
      CR.fill(0);
      for (let yy = 0; yy < 16; yy++) {
        const row = base + Math.min(yy, validRows - 1) * stride;
        const yBlockBase = (yy >> 3) * 128 + (yy & 7) * 8;
        const cRow = (yy >> 1) * 8;
        for (let xx = 0; xx < 16; xx++) {
          const p = row + xoff[xx];
          const r = src[p], g = src[p + 1], b = src[p + 2];
          Y[yBlockBase + (xx >> 3) * 64 + (xx & 7)] = 0.299 * r + 0.587 * g + 0.114 * b - 128;
          const c = cRow + (xx >> 1);
          CB[c] += -0.168736 * r - 0.331264 * g + 0.5 * b;
          CR[c] += 0.5 * r - 0.418688 * g - 0.081312 * b;
        }
      }
      for (let i = 0; i < 64; i++) { CB[i] *= 0.25; CR[i] *= 0.25; }
      dcY = encodeBlock(Y, 0, fdY, dcY, HUFF.dcY, HUFF.acY);
      dcY = encodeBlock(Y, 64, fdY, dcY, HUFF.dcY, HUFF.acY);
      dcY = encodeBlock(Y, 128, fdY, dcY, HUFF.dcY, HUFF.acY);
      dcY = encodeBlock(Y, 192, fdY, dcY, HUFF.dcY, HUFF.acY);
      dcCb = encodeBlock(CB, 0, fdC, dcCb, HUFF.dcC, HUFF.acC);
      dcCr = encodeBlock(CR, 0, fdC, dcCr, HUFF.dcC, HUFF.acC);
    }
  }

  const pending = new Uint8Array(stride * 16);
  let pendingRows = 0;
  let received = 0;
  let finished = false;

  return {
    // rgba：上の行が先の RGBA（rowCount 行分）
    writeRows(rgba, rowCount) {
      if (finished) throw new Error('書き出しは終わっています');
      if (!Number.isInteger(rowCount) || rowCount < 0) throw new Error('行数が正しくありません');
      if (rgba.length < rowCount * stride) throw new Error('行の数に対して画素が足りません');
      if (received + rowCount > height) throw new Error('画像の高さより多くの行が来ました');
      let r = 0;
      while (r < rowCount) {
        if (pendingRows === 0 && rowCount - r >= 16) {
          encodeMcuRow(rgba, r * stride, 16);
          r += 16;
          continue;
        }
        const n = Math.min(16 - pendingRows, rowCount - r);
        pending.set(rgba.subarray(r * stride, (r + n) * stride), pendingRows * stride);
        pendingRows += n;
        r += n;
        if (pendingRows === 16) {
          encodeMcuRow(pending, 0, 16);
          pendingRows = 0;
        }
      }
      received += rowCount;
    },

    finish() {
      if (finished) throw new Error('書き出しは終わっています');
      if (received !== height) throw new Error(`行が足りません（${received} / ${height}）`);
      if (pendingRows > 0) encodeMcuRow(pending, 0, pendingRows);
      pendingRows = 0;
      // 残りのビットを 1 で埋める
      if (bitCnt > 0) putBits((1 << (8 - bitCnt)) - 1, 8 - bitCnt);
      out.word(0xffd9); // EOI
      finished = true;
      return out.toBlob();
    },
  };
}
