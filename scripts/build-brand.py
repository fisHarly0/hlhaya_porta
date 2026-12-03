"""Rebuild Windows brand resources from the checked-in master and variant 04 SVG."""
from pathlib import Path
from io import BytesIO
from PIL import Image, ImageDraw
from PySide6.QtCore import QByteArray, QBuffer, QIODevice
from PySide6.QtGui import QColor, QImage, QPainter
from PySide6.QtSvg import QSvgRenderer

root = Path(__file__).resolve().parents[1]
target = root / "apps/desktop/assets/brand"
master = Image.open(root / "artwork/porta-14.png").convert("RGBA")
sizes = [(n, n) for n in (16, 24, 32, 48, 64, 128, 256)]
target.mkdir(parents=True, exist_ok=True)
master.save(target / "porta.ico", sizes=sizes)

source = (root / "apps/web/public/brand/candidates/04-bauhaus-p-aperture.svg").read_text("utf-8")
for state, color in dict(idle="#abc9b8", running="#00ff9c", approval="#ffc65a", uncertain="#ff8877").items():
    svg = source.replace("var(--ic-fg)", color).replace("var(--ic-mid)", "#08291b").replace("var(--ic-hi)", "#dcfff0")
    image = QImage(256, 256, QImage.Format.Format_ARGB32_Premultiplied)
    image.fill(QColor(0, 0, 0, 0))
    painter = QPainter(image)
    QSvgRenderer(QByteArray(svg.encode())).render(painter)
    painter.end()
    buffer = QBuffer()
    buffer.open(QIODevice.OpenModeFlag.WriteOnly)
    image.save(buffer, "PNG")
    raster = Image.open(BytesIO(bytes(buffer.data()))).convert("RGBA")
    draw = ImageDraw.Draw(raster)
    if state != "idle":
        draw.ellipse((132, 132, 253, 253), fill=color, outline="#03110b", width=13)
        if state == "running":
            draw.polygon([(177, 156), (177, 227), (222, 192)], fill="#03110b")
        elif state == "approval":
            draw.line([(163, 193), (183, 213), (220, 169)], fill="#03110b", width=16)
        else:
            draw.line([(193, 160), (193, 198)], fill="#03110b", width=17)
            draw.ellipse((184, 208, 201, 225), fill="#03110b")
    raster.resize((32, 32), Image.Resampling.LANCZOS).save(target / ("tray-" + state + ".png"))
