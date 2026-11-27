"""試験用の画像を tests/fixtures/ に作る（無いものだけ）。
使い方: python -I tests/make_fixtures.py   （--force で作り直す）

  exif_iphone.jpg        300×200。iPhone と同じ並び（MM＝大きい桁が先）の EXIF：
                          機種・向き(1)・撮影日時・時差・GPS 付き
  exif_pillow_ii.jpg     300×200。小さい桁が先（II）の並びの EXIF：撮影日時だけ（時差なし）
  noexif.jpg             300×200。EXIF なし
  plain.png              64×48 の PNG
  orient6_300x200.jpg    保存された画素は 300×200、向き 6（見た目は 200×300）。
                          保存された画素の左上 1/4 が赤、右上が緑、左下が青、右下が白
  big_8064x6048.jpg      8064×6048 のなめらかな模様＋撮影日時（大きいので Git には入れない）
"""
import struct
import sys
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent / 'fixtures'

ASCII, SHORT, LONG, RATIONAL = 2, 3, 4, 5


def ascii_value(s: str) -> bytes:
    return s.encode('ascii') + bytes([0])


def build_ifd(entries, start, endian):
    """entries: [(tag, type, count, value_bytes)]。start: この IFD の TIFF 内の位置。
    戻り値: (IFD のバイト列＋値の領域, 中の位置を書き戻すための辞書)"""
    n = len(entries)
    ifd_size = 2 + 12 * n + 4
    data_pos = start + ifd_size
    head = struct.pack(endian + 'H', n)
    data = b''
    for tag, typ, count, value in sorted(entries, key=lambda e: e[0]):
        if len(value) <= 4:
            field = value + bytes(4 - len(value))
        else:
            field = struct.pack(endian + 'I', data_pos + len(data))
            data += value
            if len(data) % 2:
                data += bytes(1)
        head += struct.pack(endian + 'HHI', tag, typ, count) + field
    head += struct.pack(endian + 'I', 0)
    return head + data


def iphone_style_exif() -> bytes:
    e = '>'
    date = '2026:11:20 14:30:15'

    def rat(*pairs):
        return b''.join(struct.pack(e + 'II', a, b) for a, b in pairs)

    def short(v):
        return struct.pack(e + 'H', v)

    def long_(v):
        return struct.pack(e + 'I', v)

    # 位置を決めるため、先に大きさを測ってから作る（2回組み立てる）
    def assemble(exif_pos, gps_pos):
        ifd0 = [
            (0x010F, ASCII, 6, ascii_value('Apple')),
            (0x0110, ASCII, 10, ascii_value('iPhone 16')),
            (0x0112, SHORT, 1, short(1)),
            (0x0132, ASCII, 20, ascii_value(date)),
            (0x8769, LONG, 1, long_(exif_pos)),
            (0x8825, LONG, 1, long_(gps_pos)),
        ]
        b0 = build_ifd(ifd0, 8, e)
        exif_entries = [
            (0x9003, ASCII, 20, ascii_value(date)),
            (0x9004, ASCII, 20, ascii_value(date)),
            (0x9010, ASCII, 7, ascii_value('+09:00')),
            (0x9011, ASCII, 7, ascii_value('+09:00')),
        ]
        b1 = build_ifd(exif_entries, 8 + len(b0), e)
        gps_entries = [
            (0x0001, ASCII, 2, ascii_value('N')),
            (0x0002, RATIONAL, 3, rat((35, 1), (40, 1), (1234, 100))),
            (0x0003, ASCII, 2, ascii_value('E')),
            (0x0004, RATIONAL, 3, rat((139, 1), (45, 1), (5678, 100))),
        ]
        b2 = build_ifd(gps_entries, 8 + len(b0) + len(b1), e)
        return b0, b1, b2

    b0, b1, b2 = assemble(0, 0)
    b0, b1, b2 = assemble(8 + len(b0), 8 + len(b0) + len(b1))
    tiff = b'MM' + struct.pack(e + 'HI', 42, 8) + b0 + b1 + b2
    return b'Exif' + bytes(2) + tiff


def date_exif(endian: str, date: str) -> bytes:
    """IFD0 に DateTime、Exif IFD に DateTimeOriginal だけ（時差なし）"""
    e = endian
    b0 = build_ifd([(0x0132, ASCII, 20, ascii_value(date)), (0x8769, LONG, 1, struct.pack(e + 'I', 0))], 8, e)
    b0 = build_ifd([(0x0132, ASCII, 20, ascii_value(date)),
                    (0x8769, LONG, 1, struct.pack(e + 'I', 8 + len(b0)))], 8, e)
    b1 = build_ifd([(0x9003, ASCII, 20, ascii_value(date))], 8 + len(b0), e)
    order = b'II' if e == '<' else b'MM'
    return b'Exif' + bytes(2) + order + struct.pack(e + 'HI', 42, 8) + b0 + b1


def orientation6_exif() -> bytes:
    e = '<'
    ifd0 = [(0x0112, SHORT, 1, struct.pack(e + 'H', 6))]
    tiff = b'II' + struct.pack(e + 'HI', 42, 8) + build_ifd(ifd0, 8, e)
    return b'Exif' + bytes(2) + tiff


def gradient(w, h):
    im = Image.new('RGB', (w, h))
    px = []
    for y in range(h):
        for x in range(w):
            px.append((x * 255 // max(1, w - 1), y * 255 // max(1, h - 1), 128))
    im.putdata(px)
    return im


def big_image(w, h):
    # なめらかな模様（帯のつなぎ目の段差が見えやすい）。大きいので縮小版を引き伸ばして作る
    small = Image.new('RGB', (252, 189))
    sw, sh = small.size
    px = []
    for y in range(sh):
        for x in range(sw):
            px.append((40 + x * 180 // sw, 60 + y * 150 // sh, 200 - (x + y) * 150 // (sw + sh)))
    small.putdata(px)
    return small.resize((w, h), Image.BICUBIC)


def main() -> int:
    sys.stdout.reconfigure(encoding='utf-8')  # run.ps1 は UTF-8 で受け取る
    force = '--force' in sys.argv
    HERE.mkdir(parents=True, exist_ok=True)

    def need(name):
        p = HERE / name
        return force or not p.exists(), p

    todo, p = need('exif_iphone.jpg')
    if todo:
        gradient(300, 200).save(p, 'JPEG', quality=90, exif=iphone_style_exif())

    todo, p = need('exif_pillow_ii.jpg')
    if todo:
        gradient(300, 200).save(p, 'JPEG', quality=90, exif=date_exif('<', '2025:01:02 03:04:05'))

    todo, p = need('noexif.jpg')
    if todo:
        gradient(300, 200).save(p, 'JPEG', quality=90)

    todo, p = need('plain.png')
    if todo:
        gradient(64, 48).save(p, 'PNG')

    todo, p = need('orient6_300x200.jpg')
    if todo:
        im = Image.new('RGB', (300, 200))
        im.paste((255, 0, 0), (0, 0, 150, 100))
        im.paste((0, 255, 0), (150, 0, 300, 100))
        im.paste((0, 0, 255), (0, 100, 150, 200))
        im.paste((255, 255, 255), (150, 100, 300, 200))
        im.save(p, 'JPEG', quality=95, exif=orientation6_exif())

    todo, p = need('big_8064x6048.jpg')
    if todo:
        print('8064×6048 の試験用画像を作っています…')
        big_image(8064, 6048).save(p, 'JPEG', quality=90, exif=date_exif('<', '2026:11:21 09:08:07'))

    # できたものを読み戻して確かめる
    with Image.open(HERE / 'exif_iphone.jpg') as im:
        ex = im.getexif()
        assert ex.get(0x0110) == 'iPhone 16', ex.get(0x0110)
        assert ex.get_ifd(0x8769).get(0x9003) == '2026:11:20 14:30:15'
        assert ex.get_ifd(0x8769).get(0x9011) == '+09:00'
        assert ex.get_ifd(0x8825).get(1) == 'N'
    with Image.open(HERE / 'exif_pillow_ii.jpg') as im:
        assert im.info['exif'][6:8] == b'II'
        assert im.getexif().get_ifd(0x8769).get(0x9003) == '2025:01:02 03:04:05'
    with Image.open(HERE / 'big_8064x6048.jpg') as im:
        assert im.size == (8064, 6048)
        assert im.getexif().get_ifd(0x8769).get(0x9003) == '2026:11:21 09:08:07'
    with Image.open(HERE / 'orient6_300x200.jpg') as im:
        assert im.size == (300, 200) and im.getexif().get(0x0112) == 6
    return 0


if __name__ == '__main__':
    sys.exit(main())
