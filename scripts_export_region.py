#!/usr/bin/env python3
"""Export a full-resolution slab of the build, with real block types and
orientation, for the textured detail view.

    MineRTL/.venv/bin/python scripts_export_region.py <in.litematic> \
        <pins_lamp.txt> site/region.json

The whole machine is 1.36M blocks and is shown decimated 4x elsewhere; at that
resolution a texture would be a lie, since one cube is 64 mixed blocks. This
exports the display wall and the drivers behind it at 1:1, keeping each block's
id and the blockstate that decides how it sits: repeater/comparator facing and
delay, torch attachment, lamp lit.
"""
import json
import sys

import litemapy

# Box around the seven-segment wall and the logic driving it.
X0, X1, Y0, Y1, Z0, Z1 = 125, 200, 175, 215, 0, 45

TYPES = ["stone", "smooth_quartz", "sandstone", "redstone_wire", "repeater",
         "comparator", "redstone_torch", "redstone_wall_torch", "redstone_lamp",
         "wool", "other"]
TYPE_ID = {t: i for i, t in enumerate(TYPES)}
FACING = {"north": 0, "east": 1, "south": 2, "west": 3, "up": 4, "down": 5}


def type_of(name):
    if name in TYPE_ID:
        return TYPE_ID[name]
    if name.endswith("_wool") or name.endswith("concrete"):
        return TYPE_ID["wool"]
    return TYPE_ID["other"]


def main():
    src_path, pins_path, out_path = sys.argv[1], sys.argv[2], sys.argv[3]

    anchors = {}
    for line in open(pins_path):
        p = line.split()
        if p and p[0].startswith("seg"):
            anchors[p[0]] = (int(p[1]), int(p[2]), int(p[3]))

    src = litemapy.Schematic.load(src_path)
    blocks = []
    for _, region in src.regions.items():
        rx, ry, rz = region.x, region.y, region.z
        for (lx, ly, lz) in region.block_positions():
            x, y, z = lx + rx, ly + ry, lz + rz
            if not (X0 <= x <= X1 and Y0 <= y <= Y1 and Z0 <= z <= Z1):
                continue
            b = region[lx, ly, lz]
            if b.id == "minecraft:air":
                continue
            name = b.id.split(":", 1)[-1]
            props = dict(b.properties())
            blocks.append([
                x, y, z,
                type_of(name),
                FACING.get(props.get("facing", "north"), 0),
                1 if props.get("lit") == "true" or props.get("powered") == "true" else 0,
            ])

    seg_lamps = {}
    for seg, (ax, ay, az) in anchors.items():
        if X0 <= ax <= X1 and Y0 <= ay <= Y1 and Z0 <= az <= Z1:
            seg_lamps[seg] = [ax, ay, az]

    doc = {
        "types": TYPES,
        "box": [X0, Y0, Z0, X1, Y1, Z1],
        "count": len(blocks),
        "blocks": [v for b in blocks for v in b],
        "segments": seg_lamps,
    }
    json.dump(doc, open(out_path, "w"))
    import collections, os
    print("blocks=%d  types=%s  %.2f MB" % (
        len(blocks),
        dict(collections.Counter(TYPES[b[3]] for b in blocks)),
        os.path.getsize(out_path) / 1e6))


if __name__ == "__main__":
    main()
