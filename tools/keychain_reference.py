"""Record reference results from the Python keychain generator.

The browser keychain builder (src/keychains/) is a port of make_keychain.py.
This script builds a fixed set of names for every design with the Python
original and writes what tests/unit/keychain-designs.test.js compares against:
font scale, squeeze, solid count, volume and exact bounding box.

Usage (needs cadquery, shapely, fonttools):
    python tools/keychain_reference.py C:/Users/Mark/code/keychain-generator
"""

import json
import os
import sys

NAMES = {
    "name": ["Nicole", "Christopher", "Mary Ann", "J.R.", "Tyler"],
    "tree": ["Cody", "Christopher", "Mary Ann"],
    "ghost_bow": ["Sophie", "Alexandria"],
    "ghost_no_bow": ["Max", "Alexandria"],
    "bat": ["Christopher", "Raelynn", "Jo", "Wyatt", "Mary Ann", "Alexandria", "Sophie"],
    "nurse_rn": ["Raeanne", "Christopher"],
    "nurse_ma": ["Mari", "Christopher"],
    "pt": ["Morgan", "Christopher"],
}


def exact_bbox(shape):
    from OCP.Bnd import Bnd_Box
    from OCP.BRepBndLib import BRepBndLib
    box = Bnd_Box()
    BRepBndLib.AddOptimal_s(shape.wrapped, box, False, False)
    x0, y0, z0, x1, y1, z1 = box.Get()
    return [round(x1 - x0, 3), round(y1 - y0, 3), round(z1 - z0, 3)]


def main():
    generator = sys.argv[1]
    sys.path.insert(0, generator)
    import make_keychain as mk

    fonts = {
        "name": mk.FONT_PATH, "tree": mk.TREE_FONT_PATH,
        "ghost_bow": mk.GHOST_FONT_PATH, "ghost_no_bow": mk.GHOST_FONT_PATH,
        "bat": mk.BAT_FONT_PATH, "nurse_rn": mk.NURSE_FONT_PATH,
        "nurse_ma": mk.NURSE_FONT_PATH, "pt": mk.PT_FONT_PATH,
    }
    out = {}
    for design, names in NAMES.items():
        for name in names:
            if design == "name":
                body, width, sx = mk.build(name, fonts[design])
                scale = 1.0
            else:
                body, scale = mk.DESIGNS[design].build(name, fonts[design])
                sx = 1.0
            out.setdefault(design, {})[name] = {
                "fontScale": round(scale, 6),
                "squeeze": round(sx, 6),
                "solids": len(body.Solids()),
                "volume": round(body.Volume(), 2),
                "bbox": exact_bbox(body),
            }
            print(design, name, out[design][name], flush=True)

    path = os.path.join(os.path.dirname(__file__), "..", "tests", "fixtures", "keychain-reference.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2)
        f.write("\n")


if __name__ == "__main__":
    main()
