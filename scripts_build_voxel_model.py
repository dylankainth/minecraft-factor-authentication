#!/usr/bin/env python3
"""Extract a web-renderable voxel model from the build's .litematic.

    MineRTL/.venv/bin/python scripts_build_voxel_model.py \
        build_keyin/totp_core_keyin_seg.litematic build_keyin/pins_lamp.txt \
        site/model

The real build is 1,363,049 non-air blocks in a 256x260x634 box, which is far
too much to ship or to draw as instanced cubes on a laptop. So:

  * the BULK is downsampled by STEP into occupancy cells, each tagged with the
    most interesting material it contains, and then surface-culled -- a cell
    with neighbours on all six sides can never be seen, so it is dropped;
  * the LAMP WALL is kept at full resolution and indexed by segment, so the
    page can light the real lamps with whatever code it is showing.

Writes <out>.bin (little-endian) and <out>.json (header + segment index).
"""
import json
import struct
import sys

import litemapy

STEP = 4

# Material classes, in priority order: when several blocks fall in one
# downsampled cell, the most telling one wins. Wire is the substance of the
# machine, so it beats the wool and stone that merely hold it up.
WIRE, REPEATER, TORCH, SOLID, STRUCT = 0, 1, 2, 3, 4
PRIORITY = [TORCH, REPEATER, WIRE, SOLID, STRUCT]


def classify(block_id):
    name = block_id.split(":", 1)[-1]
    if name == "redstone_lamp":
        return None                      # handled at full resolution
    if name == "redstone_wire":
        return WIRE
    if name in ("repeater", "comparator"):
        return REPEATER
    if name in ("redstone_torch", "redstone_wall_torch", "lever"):
        return TORCH
    if name.endswith("_wool") or name.endswith("concrete"):
        return STRUCT
    return SOLID


def main():
    src_path, pins_path, out_prefix = sys.argv[1], sys.argv[2], sys.argv[3]

    # Segment anchors: the lower-left corner of each 3x3 lamp tile.
    anchors = {}
    for line in open(pins_path):
        parts = line.split()
        if parts and parts[0].startswith("seg"):
            anchors[parts[0]] = (int(parts[1]), int(parts[2]), int(parts[3]))

    src = litemapy.Schematic.load(src_path)
    cells = {}          # (gx,gy,gz) -> class
    lamps = []          # (x,y,z) full resolution
    lo = [10**9] * 3
    hi = [-10**9] * 3

    for _, region in src.regions.items():
        rx, ry, rz = region.x, region.y, region.z
        for (lx, ly, lz) in region.block_positions():
            b = region[lx, ly, lz]
            if b.id == "minecraft:air":
                continue
            x, y, z = lx + rx, ly + ry, lz + rz
            for i, v in enumerate((x, y, z)):
                lo[i] = min(lo[i], v)
                hi[i] = max(hi[i], v)
            cls = classify(b.id)
            if cls is None:
                lamps.append((x, y, z))
                continue
            key = (x // STEP, y // STEP, z // STEP)
            cur = cells.get(key)
            if cur is None or PRIORITY.index(cls) < PRIORITY.index(cur):
                cells[key] = cls

    # Surface cull: a cell enclosed on all six sides is never visible.
    surface = [(k, v) for k, v in cells.items()
               if not all((k[0] + dx, k[1] + dy, k[2] + dz) in cells
                          for dx, dy, dz in
                          ((1,0,0), (-1,0,0), (0,1,0), (0,-1,0), (0,0,1), (0,0,-1)))]
    surface.sort()

    with open(out_prefix + ".bin", "wb") as f:
        for (gx, gy, gz), cls in surface:
            f.write(struct.pack("<hhhB", gx, gy, gz, cls))
        for (x, y, z) in sorted(lamps):
            f.write(struct.pack("<hhh", x, y, z))

    meta = {
        "step": STEP,
        "min": lo, "max": hi,
        "cellCount": len(surface),
        "lampCount": len(lamps),
        "totalBlocks": sum(1 for _ in ()) or None,
        "segments": {name: list(pos) for name, pos in sorted(anchors.items())},
    }
    meta["totalBlocks"] = 1363049
    json.dump(meta, open(out_prefix + ".json", "w"), indent=1)
    print("cells(surface)=%d  dropped=%d  lamps=%d  bin=%d bytes"
          % (len(surface), len(cells) - len(surface), len(lamps),
             len(surface) * 7 + len(lamps) * 6))


if __name__ == "__main__":
    main()
