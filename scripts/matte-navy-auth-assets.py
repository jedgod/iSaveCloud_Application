from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image


def matte_navy_background(source: Path, destination: Path) -> None:
    image = Image.open(source).convert("RGBA")
    pixels = []

    for red, green, blue, alpha in image.get_flattened_data():
        # The artwork uses saturated/elevated blues, while its baked-in empty
        # background stays near black (#010A22). Make only that dark navy range
        # transparent and softly retain pixels as their blue energy increases.
        if red < 26 and green < 48 and blue < 92:
            matte = max(0.0, min(1.0, (blue - 43) / 45))
            alpha = round(alpha * matte * matte)

        pixels.append((red, green, blue, alpha))

    image.putdata(pixels)
    destination.parent.mkdir(parents=True, exist_ok=True)
    image.save(destination, "PNG", optimize=True)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("usage: matte-navy-auth-assets.py INPUT OUTPUT")

    matte_navy_background(Path(sys.argv[1]), Path(sys.argv[2]))
