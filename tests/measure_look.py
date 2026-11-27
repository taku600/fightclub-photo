"""写真の「雰囲気」を数値で測る道具（Python + Pillow）

使い方：
    python -I tests/measure_look.py <画像> [<画像> ...] [--target fightclub|warm]

測り方（設計書の「数値の目安」の決まりどおり）：
  - 長い辺を 400 画素に縮めて測る（縮め方は BOX＝画素の平均）
  - 明るさ L = 0.2126R + 0.7152G + 0.0722B（0〜255 の値のまま）
  - 影 L<60、中 60〜160、明 L>=160
出す項目：
  1. 暗い方から 2% の明るさ
  2. 明るさの中央値
  3. 影の色（R・G・B の平均）
  4. 中〜明の色（R・G・B の平均。参考に中・明それぞれも出す）
  5. 全体の彩度（HSV の S の平均、0〜1）
--target を付けると、各項目が設計書の目安の範囲に入っているかを「目安内／目安外」で添える。
写真の向きの情報は使わない（色の数値には関係しないため）。ICC（色の範囲の情報）も使わない。
"""
import sys

from PIL import Image

LONG_SIDE = 400


def load_small(path):
    im = Image.open(path)
    im = im.convert('RGB')
    w, h = im.size
    s = LONG_SIDE / max(w, h)
    if s < 1:
        im = im.resize((max(1, round(w * s)), max(1, round(h * s))), Image.BOX)
    return im


def measure(path):
    im = load_small(path)
    px = list(im.getdata())
    lum = [0.2126 * r + 0.7152 * g + 0.0722 * b for r, g, b in px]
    order = sorted(lum)
    n = len(order)

    def pct(p):
        # 0〜100 の位置（直線で補う）
        k = (n - 1) * p / 100
        lo = int(k)
        hi = min(n - 1, lo + 1)
        return order[lo] + (order[hi] - order[lo]) * (k - lo)

    def mean_rgb(sel):
        if not sel:
            return None
        return tuple(sum(c[i] for c in sel) / len(sel) for i in range(3))

    shadow = [c for c, l in zip(px, lum) if l < 60]
    mid = [c for c, l in zip(px, lum) if 60 <= l < 160]
    high = [c for c, l in zip(px, lum) if l >= 160]
    sats = [(max(c) - min(c)) / max(c) if max(c) > 0 else 0.0 for c in px]
    return {
        'size': im.size,
        'p2': pct(2),
        'median': pct(50),
        'shadow': mean_rgb(shadow), 'shadow_share': len(shadow) / n,
        'midhigh': mean_rgb(mid + high), 'midhigh_share': (len(mid) + len(high)) / n,
        'mid': mean_rgb(mid), 'high': mean_rgb(high),
        'sat': sum(sats) / n,
    }


def judge(m, target):
    """設計書の目安の範囲に入っているか（項目ごと）。target は fightclub / warm"""
    out = {}
    out['median'] = m['median'] <= 120
    s = m['shadow']
    mh = m['midhigh']
    if target == 'fightclub':
        # 2026-11-27 修正1：手本（本編の夜）を同じ方法で測って直した目安
        out['p2'] = m['p2'] <= 20
        out['shadow'] = s is not None and max(abs(s[0] - s[1]), abs(s[1] - s[2]), abs(s[0] - s[2])) <= 6
        out['midhigh'] = mh is not None and 3 <= mh[0] - mh[1] <= 10 and 15 <= mh[0] - mh[2] <= 25
        out['sat'] = 0.10 <= m['sat'] <= 0.25
    else:
        out['p2'] = m['p2'] <= 6
        out['shadow'] = s is not None and s[0] > s[1] > s[2]
        out['midhigh'] = mh is not None and mh[0] > mh[1] > mh[2] and mh[0] - mh[2] >= 25
        out['sat'] = 0.20 <= m['sat'] <= 0.45
    return out


def fmt_rgb(c):
    return '（無し）' if c is None else 'R%.1f G%.1f B%.1f' % c


def main(argv):
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:
        pass
    target = None
    paths = []
    i = 0
    while i < len(argv):
        if argv[i] == '--target' and i + 1 < len(argv):
            target = argv[i + 1].lower()
            i += 2
            continue
        paths.append(argv[i])
        i += 1
    if not paths or target not in (None, 'fightclub', 'warm'):
        print('使い方: python -I tests/measure_look.py <画像> [...] [--target fightclub|warm]')
        return 2
    all_in = True
    for p in paths:
        try:
            m = measure(p)
        except Exception as e:  # 読めない画像
            print('%s: 読めませんでした（%s）' % (p, type(e).__name__))
            all_in = False
            continue
        j = judge(m, target) if target else None
        mark = (lambda k: '  ' + ('目安内' if j[k] else '目安外')) if j else (lambda k: '')
        print('== %s（測った大きさ %d×%d）' % (p, m['size'][0], m['size'][1]))
        print('  暗い方から 2%% の明るさ : %.1f%s' % (m['p2'], mark('p2')))
        print('  明るさの中央値         : %.1f%s' % (m['median'], mark('median')))
        print('  影の色（L<60, %4.1f%%）  : %s%s' % (m['shadow_share'] * 100, fmt_rgb(m['shadow']), mark('shadow')))
        print('  中〜明の色（%4.1f%%）    : %s%s' % (m['midhigh_share'] * 100, fmt_rgb(m['midhigh']), mark('midhigh')))
        print('     （中 %s ／ 明 %s）' % (fmt_rgb(m['mid']), fmt_rgb(m['high'])))
        print('  全体の彩度（S の平均）  : %.3f%s' % (m['sat'], mark('sat')))
        if j and not all(j.values()):
            all_in = False
    return 0 if all_in else 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
