#!/usr/bin/env python3
"""Draw the widget picker previews (simple shapes, no text, transparent background).

    python3 -I scripts/make_widget_previews.py
"""

import os

from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "widgets", "now-playing")
SS = 2
SIZE = 1024 * SS
GOLD = (200, 164, 98, 255)

THEMES = {
    "light": {"card": (255, 255, 255, 255), "shape": (226, 226, 230, 255), "strong": (196, 196, 202, 255), "shadow": 60},
    "dark": {"card": (40, 40, 46, 255), "shape": (70, 70, 78, 255), "strong": (98, 98, 108, 255), "shadow": 140},
}


def s(v):
    return int(v * SS)


def render(name, t):
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    card = (s(112), s(232), s(912), s(792))

    shadow = Image.new("RGBA", img.size, (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle(
        (card[0], card[1] + s(16), card[2], card[3] + s(16)), radius=s(56), fill=(0, 0, 0, t["shadow"]))
    img.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(s(28))))

    d = ImageDraw.Draw(img)
    d.rounded_rectangle(card, radius=s(56), fill=t["card"])
    # cover
    d.rounded_rectangle((s(168), s(288), s(368), s(488)), radius=s(32), fill=t["strong"])
    # title / artist / album bars
    d.rounded_rectangle((s(408), s(318), s(800), s(358)), radius=s(20), fill=t["strong"])
    d.rounded_rectangle((s(408), s(380), s(700), s(412)), radius=s(16), fill=t["shape"])
    d.rounded_rectangle((s(408), s(432), s(620), s(460)), radius=s(14), fill=t["shape"])
    # prev / play / next
    d.ellipse((s(452), s(526), s(572), s(646)), outline=GOLD, width=s(12))
    d.polygon([(s(500), s(560)), (s(500), s(612)), (s(540), s(586))], fill=t["strong"])
    for cx, flip in ((s(380), -1), (s(644), 1)):
        tip = cx + flip * s(22)
        d.polygon([(cx - flip * s(18), s(566)), (cx - flip * s(18), s(606)), (tip, s(586))], fill=t["shape"])
    # volume slider
    d.rounded_rectangle((s(168), s(700), s(856), s(716)), radius=s(8), fill=t["shape"])
    d.rounded_rectangle((s(168), s(700), s(480), s(716)), radius=s(8), fill=GOLD)
    d.ellipse((s(458), s(686), s(502), s(730)), fill=GOLD)

    out = img.resize((1024, 1024), Image.LANCZOS)
    path = os.path.join(OUT, f"preview-{name}.png")
    out.save(path, optimize=True)
    print("wrote", os.path.relpath(path, ROOT))


if __name__ == "__main__":
    for theme_name, theme in THEMES.items():
        render(theme_name, theme)
