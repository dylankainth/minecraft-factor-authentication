#!/usr/bin/env python3
"""Export the build at FULL 1:1 resolution for the 3D viewer.

    MineRTL/.venv/bin/python scripts_build_voxel_full.py <in.litematic> \
        <pins_lamp.txt> site/model_full.json [step]

The decimated export (scripts_build_voxel_model.py) collapses 4x4x4 into one
cube. This keeps every block.

Two things make that affordable:

  * each block packs into ONE 32-bit word -- x and y are 9 bits, z is 10, the
    material class is 3 -- instead of the 7 bytes the decimated format uses;
  * the whole array is gzipped and base64'd, and the page inflates it with
    DecompressionStream. Sorted block coordinates compress well.

Surface culling is still applied, but do not expect much from it: the build is
only ~3% full, so nearly every block touches air and keeps its faces. It earns
its keep inside the solid stone and wool masses, nowhere else.
"""
import base64
import gzip
import json
import struct
import sys

import litemapy

WIRE, REPEATER, TORCH, SOLID, STRUCT, LAMP = 0, 1, 2, 3, 4, 5


def classify(block_id):
    name = block_id.split(":", 1)[-1]
    if name == "redstone_lamp":
        return LAMP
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
    src_path, pins_path, out_path = sys.argv[1], sys.argv[2], sys.argv[3]
    step = int(sys.argv[4]) if len(sys.argv) > 4 else 1

    anchors = {}
    for line in open(pins_path):
        p = line.split()
        if p and p[0].startswith("seg"):
            anchors[p[0]] = (int(p[1]), int(p[2]), int(p[3]))

    src = litemapy.Schematic.load(src_path)
    blocks = {}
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
            if step > 1:
                key = (x // step, y // step, z // step)
                cur = blocks.get(key)
                cls = classify(b.id)
                if cur is None or cls < cur:
                    blocks[key] = cls
            else:
                blocks[(x, y, z)] = classify(b.id)

    # Surface cull. A block walled in on all six sides can never be seen.
    occupied = blocks.keys() if step > 1 else set(blocks)
    neighbours = ((1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1))
    visible = []
    buried = 0
    for (x, y, z), cls in blocks.items():
        if all((x + dx, y + dy, z + dz) in occupied for dx, dy, dz in neighbours):
            buried += 1
            continue
        visible.append((x, y, z, cls))
    visible.sort()

    # One 32-bit word per block: x:9 y:9 z:10 class:3
    ox, oy, oz = lo
    words = bytearray()
    for (x, y, z, cls) in visible:
        v = ((x - ox) & 0x1FF) | (((y - oy) & 0x1FF) << 9) \
            | (((z - oz) & 0x3FF) << 18) | ((cls & 0x7) << 28)
        words += struct.pack("<I", v)
    packed = gzip.compress(bytes(words), 9)

    doc = {
        "format": "packed-v1",
        "step": step,
        "origin": lo,
        "min": lo, "max": hi,
        "count": len(visible),
        "lamps": {k: list(v) for k, v in sorted(anchors.items())},
        "gzipBase64": base64.b64encode(packed).decode("ascii"),
    }
    json.dump(doc, open(out_path, "w"))
    import os
    print("blocks=%d visible=%d buried=%d  raw=%.1fMB gzip=%.1fMB json=%.1fMB"
          % (len(blocks), len(visible), buried,
             len(words) / 1e6, len(packed) / 1e6, os.path.getsize(out_path) / 1e6))


if __name__ == "__main__":
    main()
