"""Draws the toolbar icons (needs Pillow). Grey 192 is AutoCAD's see-through colour in toolbar bitmaps."""
import math, os
from PIL import Image, ImageDraw
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "ReviewTools.bundle", "Contents", "Icons")
R, K, Y, G, B = (210, 30, 30), (40, 40, 40), (255, 210, 40), (20, 140, 60), (30, 90, 200)

def icon(name, n):
    im = Image.new("RGB", (n, n), (192, 192, 192)); d = ImageDraw.Draw(im); s = n / 16; w = max(1, round(s))
    P = lambda *a: [(x * s, y * s) for x, y in zip(a[::2], a[1::2])]
    line = lambda c, *a: d.line(P(*a), fill=c, width=w, joint="curve")
    def cloud(x0, y0, x1, y1, c=R):
        r = 1.6
        for i in range(3):
            x = x0 + (x1 - x0) * (i + .5) / 3; y = y0 + (y1 - y0) * (i + .5) / 3
            for a, b, t in ((x, y0, 180), (x, y1, 0), (x0, y, 90), (x1, y, 270)):
                d.arc([(a - r) * s, (b - r) * s, (a + r) * s, (b + r) * s], t, t + 180, fill=c, width=w)
    def balloon(k):
        if k == "box": d.rectangle([7 * s, 1 * s, 14.5 * s, 6 * s], outline=R, fill="white", width=w)
        elif k == "cir": d.ellipse([7 * s, 1 * s, 14.5 * s, 7 * s], outline=R, fill="white", width=w)
        else: d.polygon(P(10.7, .5, 14.7, 7, 6.7, 7), outline=R, fill="white")
    if name in ("box", "cir", "tri"): line(R, 8, 6, 2, 13); line(R, 2, 9, 2, 13, 6, 13); balloon(name)
    elif name in ("cbox", "ccir", "ctri"): line(R, 9, 6, 7, 9); cloud(2.5, 10, 7.5, 13); balloon(name[1:])
    elif name in ("pbox", "pcir", "ptri"): line(R, 9, 6, 7, 9); line(R, 1, 13, 3, 8, 8, 10, 7, 14.5, 1, 13); balloon(name[1:])
    elif name in ("issue", "pissue"):
        cloud(3, 6, 10, 13) if name == "issue" else line(R, 1, 13, 3, 5, 9, 7, 10, 14, 1, 13)
        d.ellipse([9 * s, 1 * s, 15 * s, 7 * s], fill=(234, 88, 12)); line((255, 255, 255), 12, 2.5, 12, 5.5)
    elif name == "cloud": cloud(3, 4, 13, 12)
    elif name == "note": d.rectangle([2 * s, 3 * s, 14 * s, 13 * s], fill="white", outline=R, width=w); [line(K, 4, y, 12, y) for y in (6, 8, 10)]
    elif name == "hl": d.rectangle([2 * s, 4 * s, 14 * s, 12 * s], fill=Y)
    elif name == "hlp": d.line(P(2, 12, 7, 6, 14, 5), fill=Y, width=round(4 * s)); line(K, 2, 12, 7, 6, 14, 5)
    elif name == "len": line(B, 2, 9, 14, 9); line(B, 2, 6, 2, 12); line(B, 14, 6, 14, 12)
    elif name == "per": line(B, 2, 13, 5, 4, 10, 10, 14, 3)
    elif name == "area": d.polygon(P(2, 13, 4, 4, 14, 3, 12, 13), fill=(170, 200, 250), outline=B)
    elif name == "ang": line(B, 13, 3, 2, 13, 14, 13); d.arc([-5 * s, 6 * s, 9 * s, 20 * s], 318, 360, fill=B, width=w)
    elif name == "dimq": line(R, 2, 12, 14, 12); line(R, 2, 10, 2, 14); line(R, 14, 10, 14, 14); line(R, 6, 4, 7, 2, 9, 2, 10, 4, 8, 6, 8, 7); line(R, 8, 9, 8, 10)
    elif name == "tick": d.line(P(3, 8, 6, 12, 13, 3), fill=G, width=round(2 * s))
    elif name == "cross": d.line(P(3, 3, 13, 13), fill=R, width=round(2 * s)); d.line(P(13, 3, 3, 13), fill=R, width=round(2 * s))
    elif name == "rev": line(R, 8, 2, 14, 13, 2, 13, 8, 2); line(K, 8, 7, 8, 11)
    elif name == "count": d.ellipse([2 * s, 2 * s, 14 * s, 14 * s], outline=R, width=w); line(K, 6, 5, 6, 11); line(K, 10, 5, 10, 11); line(K, 4.5, 6.7, 11.5, 6.7); line(K, 4.5, 9.3, 11.5, 9.3)
    elif name == "del": d.rectangle([2 * s, 3 * s, 14 * s, 13 * s], outline=R, width=w); line(R, 2, 3, 14, 13); line(R, 14, 3, 2, 13)
    elif name == "move": d.rectangle([1 * s, 2 * s, 6 * s, 6 * s], outline=R, width=w); d.rectangle([9 * s, 10 * s, 14 * s, 14 * s], outline=R, width=w); line(R, 6, 6, 9, 10); line(R, 9, 7, 9, 10, 6, 10)
    elif name == "stamp": d.rectangle([1 * s, 5 * s, 15 * s, 12 * s], outline=G, width=w); line(G, 3, 8.5, 5, 10, 8, 7); line(G, 9, 8.5, 13, 8.5)
    elif name == "list": [(d.rectangle([2 * s, (y - 1) * s, 4 * s, (y + 1) * s], fill=R), line(K, 6, y, 14, y)) for y in (4, 8, 12)]
    else: raise SystemExit("no icon " + name)
    return im

names = "box cir tri cbox ccir ctri pbox pcir ptri issue pissue cloud note hl hlp len per area ang dimq tick cross rev count del move stamp list".split()
if __name__ == "__main__":
    for m in names:
        for n in (16, 32): icon(m, n).save(os.path.join(OUT, f"rv_{m}_{n}.bmp"))
