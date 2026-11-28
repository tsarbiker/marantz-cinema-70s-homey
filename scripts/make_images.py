#!/usr/bin/env python3
"""Build the app and driver images from Marantz's studio photos of the CINEMA 70s.

    python3 -I scripts/make_images.py FRONT.png LIFESTYLE.jpg

FRONT.png     straight-on studio shot on a transparent background ("studio-front-on")
LIFESTYLE.jpg front shot on the gold backdrop ("studio-elevated")

Both are on the CINEMA 70s product page (denon.com / marantz.com). The originals are not kept in this repo.
"""

import os
import sys

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DRIVERS = ["cinema70s", "zone2"]


def save(img, path, size):
    out = img.resize(size, Image.LANCZOS).convert("RGB")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    out.save(path, quality=90, optimize=True)
    print("wrote", os.path.relpath(path, ROOT), size)


def app_images(lifestyle_path):
    """10:7 crop of the lifestyle shot, receiver centred and filling most of the width."""
    img = Image.open(lifestyle_path).convert("RGB")
    w, h = img.size
    cw = int(w * 0.80)
    ch = int(cw * 7 / 10)
    cx = w // 2
    cy = int(h * 0.62)  # receiver sits a bit below the middle of the frame
    top = max(0, min(h - ch, cy - ch // 2))
    crop = img.crop((cx - cw // 2, top, cx + cw // 2, top + ch))
    for name, size in {"small": (250, 175), "large": (500, 350), "xlarge": (1000, 700)}.items():
        save(crop, os.path.join(ROOT, "assets", "images", f"{name}.png"), size)


def driver_images(front_path):
    """Square, white background, receiver centred at ~88% of the width."""
    img = Image.open(front_path).convert("RGBA")
    bbox = img.getchannel("A").point(lambda a: 255 if a > 8 else 0).getbbox()
    unit = img.crop(bbox)
    side = int(unit.width / 0.88)
    canvas = Image.new("RGBA", (side, side), (255, 255, 255, 255))
    canvas.alpha_composite(unit, ((side - unit.width) // 2, (side - unit.height) // 2))
    save(canvas, os.path.join(ROOT, "assets", "receiver_art.png"), (500, 500))  # cover for TV/HDMI inputs
    for drv in DRIVERS:
        for name, s in {"small": 75, "large": 500, "xlarge": 1000}.items():
            save(canvas, os.path.join(ROOT, "drivers", drv, "assets", "images", f"{name}.png"), (s, s))


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    driver_images(sys.argv[1])
    app_images(sys.argv[2])


if __name__ == "__main__":
    main()
