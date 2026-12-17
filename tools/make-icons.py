#!/usr/bin/env python3
"""Generate PWA icons from hand-authored 16x16 pixel maps.

Same palette/maps as src/render/ChunkRenderer.ts: beveled tile + mine.
Run: python3 tools/make-icons.py
"""
from PIL import Image
import pathlib

PALETTE = {
    'W': '#ffffff', 'L': '#dfdfdf', 'F': '#c0c0c0', 'B': '#bdbdbd',
    'S': '#808080', 'D': '#404040', 'K': '#141414', 'R': '#e02020',
}

# Dedicated icon map: beveled tile, mine, small flag.
ICON_MAP = [
    'WWWWWWWWWWWWWWWW',
    'WLLLLLLLLLLLLLSD',
    'WLFFFFKKFFFFFFSD',
    'WLKFFFKKFFFKFFSD',
    'WLFKFKKKKFKFFFSD',
    'WLFFKWWKKKFFFFSD',
    'WKKFKWKKKKFKKFSD',
    'WKKFKKKKKKRRRKSD',
    'WLFFKKKKKKFRRKSD',
    'WLFFKKKKKKFFRKSD',
    'WLFKFKKKKFFFFKSD',
    'WLKFFFKKFFFFFKSD',
    'WLFFFFKKFFFFFKSD',
    'WLFFFFFFFFFKKKKD',
    'WSSSSSSSSSSSSSSD',
    'DDDDDDDDDDDDDDDD',
]


def render(size: int) -> Image.Image:
    img = Image.new('RGB', (16, 16))
    px = img.load()
    for layer in (ICON_MAP,):
        for y, row in enumerate(layer):
            for x, ch in enumerate(row):
                if ch != '.':
                    px[x, y] = tuple(int(PALETTE[ch][i:i+2], 16) for i in (1, 3, 5))
    return img.resize((size, size), Image.NEAREST)


if __name__ == '__main__':
    out = pathlib.Path(__file__).parent.parent / 'public' / 'icons'
    out.mkdir(parents=True, exist_ok=True)
    for size in (192, 512):
        render(size).save(out / f'icon-{size}.png')
        print('wrote', out / f'icon-{size}.png')
