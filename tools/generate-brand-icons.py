#!/usr/bin/env python3
"""Rebuild raster app icons, Windows ICO, and MSIX Store tiles from desktop/icon.svg.

On Windows (without Python/Inkscape), prefer the zero-dependency Node generator:
    node tools/generate-brand-icons.cjs

Linux/macOS fallback requiring Inkscape and Pillow:
    python3 tools/generate-brand-icons.py
The SVG master (desktop/icon.svg) is the canonical AxiomaTeX artwork; do not overwrite it here.
"""
from pathlib import Path
import shutil
import subprocess
import tempfile

from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
MASTER = ROOT / "desktop/icon.svg"
ASSETS = ROOT / "app/src/main/assets"
APPX = ROOT / "desktop/appx"
SIZES = (16, 24, 32, 48, 64, 128, 256)
APPX_TILES = (
    ("StoreLogo.png", 50, 50, 42),
    ("Square44x44Logo.png", 44, 44, 40),
    ("Square150x150Logo.png", 150, 150, 120),
    ("Wide310x150Logo.png", 310, 150, 120),
    ("LargeTile.png", 310, 310, 220),
)


def main():
    inkscape = shutil.which("inkscape")
    if not inkscape:
        raise SystemExit("Inkscape is required to rasterize the SVG master.")
    with tempfile.TemporaryDirectory(prefix="axiomatex-icons-") as temporary:
        raster = Path(temporary) / "icon.png"
        subprocess.run([
            inkscape, str(MASTER), "--export-type=png",
            "--export-width=1024", "--export-height=1024",
            "--export-background-opacity=0", f"--export-filename={raster}",
        ], check=True)
        image = Image.open(raster).convert("RGBA")
        image.resize((512, 512), Image.Resampling.LANCZOS).save(ROOT / "desktop/icon.png")
        image.save(ROOT / "desktop/icon.ico", sizes=[(size, size) for size in SIZES])
        APPX.mkdir(parents=True, exist_ok=True)
        for filename, width, height, icon_size in APPX_TILES:
            canvas = Image.new("RGBA", (width, height), (0, 0, 0, 0))
            scaled = image.resize((icon_size, icon_size), Image.Resampling.LANCZOS)
            canvas.paste(scaled, ((width - icon_size) // 2, (height - icon_size) // 2), scaled)
            canvas.save(APPX / filename)
    shutil.copyfile(MASTER, ASSETS / "brand-icon.svg")
    shutil.copyfile(ROOT / "desktop/icon.png", ASSETS / "brand-icon.png")
    print(f"Generated PNG, Windows ICO ({', '.join(map(str, SIZES))}), and {len(APPX_TILES)} MSIX tiles.")


if __name__ == "__main__":
    main()
