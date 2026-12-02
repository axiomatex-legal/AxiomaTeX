#!/usr/bin/env python3
"""Rebuild raster app icons from desktop/icon.svg without changing its artwork.

Requires Inkscape and Pillow. Run from any directory:
    python3 tools/generate-brand-icons.py
The SVG master is the user-supplied AxiomaTeX artwork; do not regenerate it.
"""
from pathlib import Path
import shutil
import subprocess
import tempfile

from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
MASTER = ROOT / "desktop/icon.svg"
ASSETS = ROOT / "app/src/main/assets"
SIZES = (16, 24, 32, 48, 64, 128, 256)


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
    shutil.copyfile(MASTER, ASSETS / "brand-icon.svg")
    shutil.copyfile(ROOT / "desktop/icon.png", ASSETS / "brand-icon.png")
    print("Generated PNG and Windows ICO sizes: " + ", ".join(map(str, SIZES)))


if __name__ == "__main__":
    main()
