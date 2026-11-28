#!/usr/bin/env python3
"""Render the app and driver images (original illustration of a slim black AV receiver).

    python3 scripts/make_images.py
"""

import os

from PIL import Image, ImageDraw, ImageFilter

_orig_rr = ImageDraw.ImageDraw.rounded_rectangle


def _safe_rounded_rectangle(self, xy, radius=0, *args, **kwargs):
    """Round coordinates and clamp the corner radius so tiny shapes at small sizes don't fail."""
    x0, y0, x1, y1 = (int(round(v)) for v in xy)
    r = max(0, min(int(radius), (x1 - x0) // 2 - 1, (y1 - y0) // 2 - 1))
    return _orig_rr(self, (x0, y0, x1, y1), r, *args, **kwargs)


ImageDraw.ImageDraw.rounded_rectangle = _safe_rounded_rectangle

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SS = 4  # supersampling factor

BG_TOP = (38, 40, 46)
BG_BOTTOM = (18, 19, 22)
BODY_TOP = (44, 45, 50)
BODY_BOTTOM = (16, 16, 19)
EDGE = (92, 94, 102)
GOLD = (196, 160, 98)
DISPLAY = (8, 9, 12)
DISPLAY_GLOW = (110, 170, 255)
KNOB_TOP = (120, 122, 130)
KNOB_BOTTOM = (40, 41, 46)


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(len(a)))


def vgrad(w, h, top, bottom):
    g = Image.new("RGB", (1, h))
    for y in range(h):
        g.putpixel((0, y), lerp(top, bottom, y / max(1, h - 1)))
    return g.resize((w, h))


def mask(size, draw_fn):
    m = Image.new("L", size, 0)
    draw_fn(ImageDraw.Draw(m))
    return m


def receiver(img, cx, cy, width):
    """Draw the receiver centred at (cx, cy) with the given chassis width (supersampled px)."""
    w, h = int(width), int(width * 0.36)
    x0, y0 = int(cx - w / 2), int(cy - h / 2)
    x1, y1 = x0 + w, y0 + h
    r = int(h * 0.08)
    size = img.size

    # shadow
    sh = Image.new("RGBA", size, (0, 0, 0, 0))
    ImageDraw.Draw(sh).rounded_rectangle((x0, y1 - h * 0.05, x1, y1 + h * 0.10), radius=r, fill=(0, 0, 0, 170))
    img.alpha_composite(sh.filter(ImageFilter.GaussianBlur(h * 0.08)))

    # feet
    d = ImageDraw.Draw(img)
    for fx in (x0 + w * 0.08, x1 - w * 0.08 - w * 0.09):
        d.rounded_rectangle((fx, y1 - h * 0.02, fx + w * 0.09, y1 + h * 0.06), radius=int(h * 0.02), fill=(10, 10, 12, 255))

    # chassis with gradient and edge
    body = vgrad(w, h, BODY_TOP, BODY_BOTTOM).convert("RGBA")
    body_mask = mask((w, h), lambda m: m.rounded_rectangle((0, 0, w - 1, h - 1), radius=r, fill=255))
    img.paste(body, (x0, y0), body_mask)
    d.rounded_rectangle((x0, y0, x1, y1), radius=r, outline=EDGE + (255,), width=max(2, int(h * 0.012)))
    # brushed top bevel
    d.line((x0 + r, y0 + h * 0.06, x1 - r, y0 + h * 0.06), fill=(130, 132, 140, 255), width=max(1, int(h * 0.008)))
    # gold accent line along the bottom
    d.line((x0 + w * 0.04, y1 - h * 0.12, x1 - w * 0.04, y1 - h * 0.12), fill=GOLD + (255,), width=max(1, int(h * 0.01)))

    # centre round display window
    dr = h * 0.30
    dcx, dcy = cx, cy - h * 0.02
    d.ellipse((dcx - dr - h * 0.03, dcy - dr - h * 0.03, dcx + dr + h * 0.03, dcy + dr + h * 0.03), fill=EDGE + (255,))
    d.ellipse((dcx - dr, dcy - dr, dcx + dr, dcy + dr), fill=DISPLAY + (255,))
    glow = Image.new("RGBA", size, (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.rounded_rectangle((dcx - dr * 0.55, dcy - dr * 0.10, dcx + dr * 0.55, dcy + dr * 0.10), radius=int(dr * 0.08), fill=DISPLAY_GLOW + (230,))
    img.alpha_composite(glow.filter(ImageFilter.GaussianBlur(dr * 0.06)))
    d.rounded_rectangle((dcx - dr * 0.5, dcy - dr * 0.06, dcx + dr * 0.5, dcy + dr * 0.06), radius=int(dr * 0.05), fill=(200, 225, 255, 255))
    d.ellipse((dcx - dr * 0.06, dcy + dr * 0.42, dcx + dr * 0.06, dcy + dr * 0.54), fill=GOLD + (255,))

    # knobs
    kr = h * 0.20
    for kx in (x0 + w * 0.17, x1 - w * 0.17):
        ky = cy - h * 0.02
        d.ellipse((kx - kr * 1.08, ky - kr * 1.08, kx + kr * 1.08, ky + kr * 1.08), fill=(8, 8, 10, 255))
        knob = vgrad(int(kr * 2), int(kr * 2), KNOB_TOP, KNOB_BOTTOM).convert("RGBA")
        km = mask(knob.size, lambda m: m.ellipse((0, 0, knob.size[0] - 1, knob.size[1] - 1), fill=255))
        img.paste(knob, (int(kx - kr), int(ky - kr)), km)
        d.ellipse((kx - kr * 0.7, ky - kr * 0.7, kx + kr * 0.7, ky + kr * 0.7), outline=(150, 152, 160, 255), width=max(1, int(kr * 0.04)))

    # small buttons row
    br = h * 0.022
    for i in range(5):
        bx = x0 + w * 0.32 + i * w * 0.018
        d.ellipse((bx - br, y1 - h * 0.24 - br, bx + br, y1 - h * 0.24 + br), fill=(120, 122, 130, 255))
        bx = x1 - w * 0.32 - i * w * 0.018
        d.ellipse((bx - br, y1 - h * 0.24 - br, bx + br, y1 - h * 0.24 + br), fill=(120, 122, 130, 255))


def render(path, w, h, chassis_frac):
    W, H = w * SS, h * SS
    img = vgrad(W, H, BG_TOP, BG_BOTTOM).convert("RGBA")
    receiver(img, W / 2, H / 2, W * chassis_frac)
    out = img.resize((w, h), Image.LANCZOS).convert("RGB")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    out.save(path, optimize=True)
    print("wrote", os.path.relpath(path, ROOT))


def main():
    app = os.path.join(ROOT, "assets", "images")
    drv = os.path.join(ROOT, "drivers", "cinema70s", "assets", "images")
    for name, (w, h) in {"small": (250, 175), "large": (500, 350), "xlarge": (1000, 700)}.items():
        render(os.path.join(app, f"{name}.png"), w, h, 0.84)
    for name, s in {"small": 75, "large": 500, "xlarge": 1000}.items():
        render(os.path.join(drv, f"{name}.png"), s, s, 0.88)


if __name__ == "__main__":
    main()
