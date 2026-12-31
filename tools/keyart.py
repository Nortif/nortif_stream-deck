"""Writes the outlines the key images draw: src/glyphs.json (brand fonts) and src/icons.json (preset icons).

Stream Deck draws a key's SVG text with the fonts of the computer, which seldom has the brand fonts: the keys draw
their text as outlines instead, so they look the same everywhere. Run it again only when a font or an icon changes:

    python tools/keyart.py <fonts folder> <icons folder>

The fonts folder holds JetBrainsMono-Medium.ttf, Montserrat-Bold.ttf, Montserrat-SemiBold.ttf and
Inter-SemiBold.ttf (all SIL Open Font License 1.1, no reserved font names; licences in
com.nortif.rotator.sdPlugin/fonts.LICENSE.txt). The icons folder holds Nortif's preset icons (24 x 24 SVG, Lucide and
icons drawn on its grid; licence in com.nortif.rotator.sdPlugin/icons.LICENSE.txt). Needs fontTools (pip install
fonttools).
"""

import json
import re
import sys
from pathlib import Path

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parent.parent
UPM = 1000  # every face is scaled to 1000 units per em

LATIN = (
    [chr(c) for c in range(0x20, 0x7F)]
    + [chr(c) for c in range(0xA0, 0x180)]
    + list('–—…→·−∠')
)
FACES = {
    # numbers: JetBrains Mono, as Nortif Control and the Drive
    'mono': ('JetBrainsMono-Medium.ttf', [chr(c) for c in range(0x20, 0x7F)] + list('°–—…→·−∠')),
    # names, STOP, GO: Montserrat Bold; compass points: Montserrat SemiBold
    'bold': ('Montserrat-Bold.ttf', LATIN),
    'semi': ('Montserrat-SemiBold.ttf', LATIN),
    # axis chips and messages: Inter SemiBold
    'ui': ('Inter-SemiBold.ttf', LATIN),
}


def face(path: Path, chars: list[str]) -> dict:
    font = TTFont(path)
    k = UPM / font['head'].unitsPerEm
    cmap = font.getBestCmap()
    glyphs = font.getGlyphSet()
    hmtx = font['hmtx']
    out = {}
    for ch in chars:
        name = cmap.get(ord(ch))
        if name is None:
            continue
        pen = SVGPathPen(glyphs, ntos=lambda v: str(round(v)))
        # y grows downwards in SVG: flip around the baseline
        glyphs[name].draw(TransformPen(pen, (k, 0, 0, -k, 0, 0)))
        out[ch] = [round(hmtx[name][0] * k), pen.getCommands()]
    hhea = font['hhea']
    return {'asc': round(hhea.ascent * k), 'desc': round(-hhea.descent * k), 'glyphs': out}


def icons(folder: Path) -> dict:
    """Each icon's inner SVG (24 x 24 grid, stroked), from the Nortif icon set."""
    out = {}
    for svg in sorted(folder.glob('*.svg')):
        text = svg.read_text(encoding='utf-8')
        inner = re.search(r'<svg[^>]*>(.*)</svg>', text, re.S).group(1)
        out[svg.stem] = re.sub(r'\s+', ' ', inner).strip()
    return out


def main() -> None:
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    fonts, icon_dir = Path(sys.argv[1]), Path(sys.argv[2])
    data = {key: face(fonts / file, chars) for key, (file, chars) in FACES.items()}
    # LF line endings on every system, as the rest of the repository.
    glyphs = json.dumps(data, ensure_ascii=False, separators=(',', ':'))
    (ROOT / 'src/glyphs.json').write_text(glyphs, encoding='utf-8', newline='\n')
    (ROOT / 'src/icons.json').write_text(
        json.dumps(icons(icon_dir), ensure_ascii=False, indent=1), encoding='utf-8', newline='\n'
    )
    for key, f in data.items():
        print(key, len(f['glyphs']), 'glyphs')


if __name__ == '__main__':
    main()
