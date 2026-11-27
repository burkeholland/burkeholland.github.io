"""Cut postage stamps out of a generated sheet and save them for the site.

Usage:
  python scripts/stamps/cut_sheet.py SHEET.png SLUG [SLUG ...]
  python scripts/stamps/cut_sheet.py --single STAMP.png SLUG

A sheet is a plain cream background with stamps laid out in a grid. Slugs are
matched to stamps left to right, top to bottom; use "-" to skip a stamp.
Each stamp is saved as assets/images/stamps/<slug>.webp with a transparent
background. Requires Pillow and numpy.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parents[2] / "assets" / "images" / "stamps"
WIDTH = 280  # about 2x the largest display size (120px)


def runs(mask, min_len=150):
    found, start = [], None
    for i, on in enumerate(mask):
        if on and start is None:
            start = i
        elif not on and start is not None:
            if i - start > min_len:
                found.append((start, i))
            start = None
    if start is not None:
        found.append((start, len(mask)))
    return found


def transparent_background(image):
    rgb = image.convert("RGB")
    work = rgb.copy()
    ImageDraw.floodfill(work, (2, 2), (255, 0, 255), thresh=22)
    a = np.array(work)
    bg = (a[:, :, 0] == 255) & (a[:, :, 1] == 0) & (a[:, :, 2] == 255)
    alpha = np.where(bg, 0, 255).astype(np.uint8)
    return Image.fromarray(np.dstack([np.array(rgb), alpha]), "RGBA"), ~bg


def cut(sheet):
    rgba, fg = transparent_background(sheet)
    return [rgba.crop((x0, y0, x1, y1)) for y0, y1 in runs(fg.any(1)) for x0, x1 in runs(fg.any(0))]


def save(stamp, slug):
    if stamp.mode != "RGBA" or stamp.getpixel((0, 0))[3] != 0:
        stamp, fg = transparent_background(stamp)
        ys, xs = np.nonzero(fg)
        stamp = stamp.crop((xs.min(), ys.min(), xs.max() + 1, ys.max() + 1))
    height = round(stamp.height * WIDTH / stamp.width)
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / f"{slug}.webp"
    stamp.resize((WIDTH, height), Image.LANCZOS).save(path, "WEBP", quality=82, method=6)
    print(f"assets/images/stamps/{path.name} {WIDTH}x{height}")


def main(args):
    if len(args) == 3 and args[0] == "--single":
        save(Image.open(args[1]), args[2])
        return
    if len(args) < 2:
        sys.exit(__doc__)
    stamps = cut(Image.open(args[0]))
    slugs = args[1:]
    if len(stamps) < len(slugs):
        sys.exit(f"Found {len(stamps)} stamps but got {len(slugs)} slugs.")
    for stamp, slug in zip(stamps, slugs):
        if slug != "-":
            save(stamp, slug)


if __name__ == "__main__":
    main(sys.argv[1:])
