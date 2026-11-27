"""試験のページが作った JPEG を、ブラウザーとは別の道具（Pillow）で確かめる。
使い方: python -I tests/check_outputs.py tests/out
全部よければ終了コード 0。
"""
import sys
from pathlib import Path

from PIL import Image

# 試験のページが作るファイルと、期待すること
#   size: (幅, 高さ)
#   date: EXIF の撮影日時（None なら EXIF が無いこと）
EXPECT = {
    'jpeg_gradient_333x250.jpg': {'size': (333, 250)},
    'export_dated.jpg': {'size': (300, 200), 'date': '2026:11:20 14:30:15', 'offset': '+09:00'},
    'export_nodate.jpg': {'size': (300, 200), 'date': None},
    'export_orient6.jpg': {'size': (200, 300), 'date': None},
}

ALLOWED_IFD0 = {0x0132, 0x8769}        # DateTime, Exif IFD への道しるべ
ALLOWED_EXIF = {0x9003, 0x9011}        # DateTimeOriginal, OffsetTimeOriginal


def check(path: Path, exp: dict) -> list:
    errs = []
    with Image.open(path) as im:
        im.load()  # 最後まで読めるか
        if im.format != 'JPEG':
            errs.append(f'JPEG でない: {im.format}')
        if exp.get('size') and im.size != exp['size']:
            errs.append(f'大きさ {im.size}（期待 {exp["size"]}）')
        if im.mode != 'RGB':
            errs.append(f'色の形式 {im.mode}')
        if 'icc_profile' in im.info:
            errs.append('ICC が入っている（sRGB のはず）')
        exif = im.getexif()
        if 'date' in exp:
            if exp['date'] is None:
                if len(exif) or 'exif' in im.info:
                    errs.append('EXIF が無いはずなのに入っている')
            else:
                ifd0 = set(exif.keys())
                exif_ifd = exif.get_ifd(0x8769)
                if ifd0 - ALLOWED_IFD0:
                    errs.append(f'IFD0 に余計な項目 {sorted(hex(t) for t in ifd0 - ALLOWED_IFD0)}')
                if set(exif_ifd.keys()) - ALLOWED_EXIF:
                    errs.append(f'Exif IFD に余計な項目 {sorted(hex(t) for t in set(exif_ifd) - ALLOWED_EXIF)}')
                if 0x8825 in ifd0 or exif.get_ifd(0x8825):
                    errs.append('GPS が入っている')
                if 0x0112 in ifd0:
                    errs.append('向きの情報が入っている')
                if 0x0110 in ifd0 or 0x010F in ifd0:
                    errs.append('機種の情報が入っている')
                if exif_ifd.get(0x9003) != exp['date']:
                    errs.append(f'DateTimeOriginal {exif_ifd.get(0x9003)!r}（期待 {exp["date"]!r}）')
                if exif.get(0x0132) != exp['date']:
                    errs.append(f'DateTime {exif.get(0x0132)!r}')
                if exp.get('offset') and exif_ifd.get(0x9011) != exp['offset']:
                    errs.append(f'OffsetTimeOriginal {exif_ifd.get(0x9011)!r}')
    return errs


def main() -> int:
    sys.stdout.reconfigure(encoding='utf-8')  # run.ps1 は UTF-8 で受け取る
    out = Path(sys.argv[1] if len(sys.argv) > 1 else 'tests/out')
    bad = 0
    for name, exp in EXPECT.items():
        p = out / name
        if not p.exists():
            continue  # 一部の試験だけ動かしたとき
        errs = check(p, exp)
        if errs:
            bad += 1
            print(f'Pillow NG  {name}: ' + ' / '.join(errs))
        else:
            print(f'Pillow ok  {name}')
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
