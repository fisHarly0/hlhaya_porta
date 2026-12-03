"""Rebuild Windows brand resources from finalized #06 Penrose Hex Gate (P01/P07/P12)."""
from pathlib import Path
from io import BytesIO
from PIL import Image, ImageDraw
from PySide6.QtCore import QByteArray, QBuffer, QIODevice
from PySide6.QtGui import QColor, QGuiApplication, QImage, QPainter
from PySide6.QtSvg import QSvgRenderer
import sys

app = QGuiApplication.instance() or QGuiApplication(sys.argv)
root = Path(__file__).resolve().parents[1]
target = root / "apps/desktop/assets/brand"
target.mkdir(parents=True, exist_ok=True)
sizes = [(n, n) for n in (16, 24, 32, 48, 64, 128, 256)]

def rasterize(svg_text: str, px: int) -> Image.Image:
    image = QImage(px, px, QImage.Format.Format_ARGB32_Premultiplied)
    image.fill(QColor(0, 0, 0, 0))
    painter = QPainter(image)
    painter.setRenderHint(QPainter.RenderHint.Antialiasing, True)
    QSvgRenderer(QByteArray(svg_text.encode("utf-8"))).render(painter)
    painter.end()
    buf = QBuffer()
    buf.open(QIODevice.OpenModeFlag.WriteOnly)
    image.save(buf, "PNG")
    return Image.open(BytesIO(bytes(buf.data()))).convert("RGBA")

palettes = {}
for name in ("p01", "p07", "p12"):
    palettes[name] = (root / "artwork" / f"06-{name}.svg").read_text(encoding="utf-8")
    filename = "porta.ico" if name == "p01" else f"porta-{name}.ico"
    rasterize(palettes[name], 512).save(target / filename, sizes=sizes)

for state, badge in dict(idle=None, running="#38BDF8", approval="#F59E0B", uncertain="#EF4444").items():
    raster = rasterize(palettes["p01"], 256)
    if badge:
        draw = ImageDraw.Draw(raster)
        draw.ellipse((132, 132, 252, 252), fill=badge, outline="#08090C", width=13)
        if state == "running":
            draw.polygon([(176, 156), (176, 228), (223, 192)], fill="#08090C")
        elif state == "approval":
            draw.line([(162, 193), (183, 214), (221, 169)], fill="#08090C", width=16)
        else:
            draw.line([(192, 159), (192, 198)], fill="#08090C", width=17)
            draw.ellipse((183, 208, 201, 226), fill="#08090C")
    raster.resize((32, 32), Image.Resampling.LANCZOS).save(target / f"tray-{state}.png")
