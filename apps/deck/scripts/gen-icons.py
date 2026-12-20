"""Regenerates the PWA icons in public/. Usage: python3 apps/deck/scripts/gen-icons.py"""
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "public"
BG = (15, 23, 42)
TILES = [(56, 189, 248), (167, 139, 250), (52, 211, 153)] * 3


def icon(size: int, safe: float) -> Image.Image:
    img = Image.new("RGB", (size, size), BG)
    d = ImageDraw.Draw(img)
    area = size * safe
    origin = (size - area) / 2
    cell = area / 3
    gap = cell * 0.14
    for i, color in enumerate(TILES):
        x = origin + (i % 3) * cell + gap / 2
        y = origin + (i // 3) * cell + gap / 2
        d.rounded_rectangle([x, y, x + cell - gap, y + cell - gap], radius=cell * 0.18, fill=color)
    return img


OUT.mkdir(exist_ok=True)
icon(192, 0.8).save(OUT / "icon-192.png")
icon(512, 0.8).save(OUT / "icon-512.png")
icon(512, 0.6).save(OUT / "icon-maskable-512.png")  # content inside the 80% safe zone
icon(180, 0.8).save(OUT / "apple-touch-icon.png")
