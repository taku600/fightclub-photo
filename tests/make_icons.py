"""ホーム画面用のアイコン（icons/icon-180.png・icon-192.png・icon-512.png）を作る

使い方：python -I tests/make_icons.py
図柄：黒の地に、くすんだ灰緑の細い枠と「FC」の細い文字。
文字は Windows の細いフォント（Segoe UI Light）を使う。無ければ枠だけにする。
"""
import os
import sys

from PIL import Image, ImageDraw, ImageFont

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(REPO, 'icons')
FONT = r'C:\Windows\Fonts\segoeuil.ttf'

BG = (0, 0, 0)
LINE = (150, 158, 138)    # くすんだ灰緑
TEXT = (216, 216, 210)    # 画面の文字と同じ色


def draw(size):
    s = 4  # 大きく描いてから縮める（線をなめらかに）
    n = size * s
    im = Image.new('RGB', (n, n), BG)
    d = ImageDraw.Draw(im)
    m = round(n * 0.17)
    d.rectangle([m, m, n - 1 - m, n - 1 - m], outline=LINE, width=max(1, round(n * 0.012)))
    if os.path.exists(FONT):
        font = ImageFont.truetype(FONT, round(n * 0.30))
        text = 'FC'
        box = d.textbbox((0, 0), text, font=font)
        w, h = box[2] - box[0], box[3] - box[1]
        d.text(((n - w) / 2 - box[0], (n - h) / 2 - box[1]), text, font=font, fill=TEXT)
    return im.resize((size, size), Image.LANCZOS)


def main():
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:
        pass
    os.makedirs(OUT, exist_ok=True)
    for size in (180, 192, 512):
        path = os.path.join(OUT, f'icon-{size}.png')
        draw(size).save(path, optimize=True)
        print('作った:', os.path.relpath(path, REPO))
    return 0


if __name__ == '__main__':
    sys.exit(main())
