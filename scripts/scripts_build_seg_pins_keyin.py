#!/usr/bin/env python3
"""pins.txt for the KEY-AS-INPUT build, using the same read conventions as
`scripts_build_seg_pins.py` (which only knows the baked design's 34 inputs).

Usage: scripts_build_seg_pins_keyin.py <artifacts_pins_dir> <pin_targets_placed.json>

WHY THIS EXISTS, and why it is not a test fudge: `build_with_pins.py` reports
each output pin's REPEATER cell, which carries the raw active-low signal. The
3x3 lamp tile is what a human reads, and its lit state is the INVERSE of that
signal. Reading the repeater therefore makes every seg assertion fail
uniformly (want 1 got 0 / want 0 got 1) on a perfectly correct circuit -- which
is exactly what happened on the first run of this build.

The right response is to read the same cell the committed baked build reads
(the tile anchor), NOT to invert the expectation table. An inverted table is
precisely what hid the real polarity bug in this project for weeks: every
automated check reported display=755224 while the wall showed its complement.
"""
import gzip
import json
import sys

if len(sys.argv) != 3:
    sys.exit(__doc__)

artifacts_dir, pin_targets_placed_path = sys.argv[1], sys.argv[2]
layout = json.load(gzip.open("%s/component_layout.json.gz" % artifacts_dir))
by_name = {c["id"]: c for c in layout if c["type"] in ("INPUT_PIN", "OUTPUT_PIN")}
kind = {c["id"]: c["type"] for c in layout if c["type"] in ("INPUT_PIN", "OUTPUT_PIN")}

lines = []

# Inputs: pos = INPUT_PIN origin + (0,0,1); lever sits at pos + (nx,1,nz).
def inp(name):
    o = by_name[name]["origin"]
    lines.append("%s %d %d %d 0 1" % (name, o[0], o[1], o[2] + 1))

# Outputs without pin_targets (done, code[i]): origin direct, nz=-2 -- the
# origin is the output repeater and the real lamp sits one further in -z.
def outp(name):
    o = by_name[name]["origin"]
    lines.append("%s %d %d %d 0 -2" % (name, o[0], o[1], o[2]))

for name in ("clk", "rst", "start"):
    if name in by_name:
        inp(name)
for i in range(32):
    inp("counter[%d]" % i)
# The 320 key-state bits that make this build key-agnostic.
for base in ("sin", "sout"):
    for w in range(5):
        for b in range(32):
            inp("%s%d[%d]" % (base, w, b))

outp("done")
for i in range(20):
    outp("code[%d]" % i)

# seg0-5: the tile's lower-left ANCHOR (nx=nz=0), straight from
# pin_targets_placed.json -- same convention as the baked build's pins.txt.
placed = json.load(open(pin_targets_placed_path))
for name, pos in sorted(placed.items()):
    lines.append("%s %d %d %d 0 0" % (name, pos[0], pos[1], pos[2]))

missing = [n for n in ("done", "code[0]", "counter[0]", "sin0[0]", "sout4[31]") if n not in by_name]
if missing:
    sys.exit("missing expected pins in layout: %s" % missing)

print("\n".join(lines))
