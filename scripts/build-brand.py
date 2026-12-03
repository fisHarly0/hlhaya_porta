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

svg_p01 = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">
  <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#181C22"/><stop offset="100%" stop-color="#08090C"/></linearGradient></defs>
  <rect x="12" y="12" width="232" height="232" rx="52" fill="url(#bg)" stroke="#64748B" stroke-width="5"/>
  <rect x="22" y="22" width="212" height="212" rx="43" fill="none" stroke="#64748B" stroke-opacity="0.26" stroke-width="1.5"/>
  <polygon points="128,42 202.48,85 202.48,171 128,214 53.52,171 53.52,85" fill="none" stroke="#64748B" stroke-opacity="0.28" stroke-width="2"/>
  <path d="M128 42 L198 82 L174 96 L128 70 L82 96 L82 150 L58 164 V82 Z" fill="#F8FAFC" stroke="#08090C" stroke-width="2.6" stroke-linejoin="round"/>
  <path d="M198 82 V168 L128 208 L104 194 L174 154 V96 Z" fill="#94A3B8" stroke="#08090C" stroke-width="2.6" stroke-linejoin="round"/>
  <path d="M128 208 L58 168 L82 154 L128 180 L152 166 L152 110 L174 96 V154 L128 180 Z" fill="#334155" stroke="#08090C" stroke-width="2.6" stroke-linejoin="round"/>
  <polygon points="128,98 153.98,113 153.98,143 128,158 102.02,143 102.02,113" fill="#08090C" stroke="#F8FAFC" stroke-width="3.2"/>
  <circle cx="128" cy="128" r="8" fill="#F1F5F9"/>
</svg>"""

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

rasterize(svg_p01, 512).save(target / "porta.ico", sizes=sizes)

for state, badge in dict(idle=None, running="#38BDF8", approval="#F59E0B", uncertain="#EF4444").items():
    raster = rasterize(svg_p01, 256)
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
