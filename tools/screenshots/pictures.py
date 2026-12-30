"""Crops the screenshots of pictures/raw (taken with vm.sh at 2560 x 1600, 150 % scaling) into the guide's pictures.

    python pictures.py OUT_DIR

OUT_DIR is the guide's image folder (public/images/stream-deck of the documentation site). For every raw picture
<shot>.<lang>.png or <shot>.png it writes <same name>.webp, 1.5x, and records its size in CSS pixels (1x) in
OUT_DIR/sizes.json. Needs Pillow with WebP support.
"""

import json
import sys
from pathlib import Path

from PIL import Image

SCALE = 1.5
# Regions in screen pixels: left, top, right, bottom.
CROPS = {
    "overview": (0, 0, 2560, 1527),  # the window without the taskbar: keys, settings and the actions list
    "bearing": (620, 860, 1395, 1500),  # the settings of the selected key
    "stop": (620, 860, 1395, 1385),
    "keys-moving": (655, 240, 1082, 382),  # the first three keys
    "keys-target": (655, 240, 1082, 382),
}


def main(out: Path) -> None:
    raw = Path(__file__).parent / "pictures" / "raw"
    sizes_file = out / "sizes.json"
    sizes = json.loads(sizes_file.read_text("utf-8")) if sizes_file.exists() else {}
    out.mkdir(parents=True, exist_ok=True)
    for png in sorted(raw.glob("*.png")):
        name = png.stem
        crop = CROPS.get(name.split(".")[0])
        if crop is None:
            continue
        with Image.open(png) as image:
            picture = image.convert("RGB").crop(crop)
        picture.save(out / f"{name}.webp", "WEBP", quality=90, method=6)
        sizes[name] = [round(picture.width / SCALE), round(picture.height / SCALE)]
        print(f"{name}.webp {picture.width} x {picture.height}")
    sizes_file.write_text(json.dumps(dict(sorted(sizes.items())), indent=2) + "\n", "utf-8")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(Path(sys.argv[1]))
