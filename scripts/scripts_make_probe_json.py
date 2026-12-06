#!/usr/bin/env python3
"""Add a `done`-rising-edge probe to the build's server.json, for live timing.

Why this exists: the only honest way to measure in-game compute time is to let
the SERVER timestamp completion. The fork's probes print a chat line the instant
a trigger block changes, and under Redpiler every probed block is kept through
optimization. Driving inputs and then waiting for that line means ZERO commands
touch the server while the circuit runs -- WorldEdit //count polling starves the
tick loop and was what produced this project's phantom 45-minute runs.

Usage:
    python3 scripts_make_probe_json.py <out.server.json>
    # then copy it next to the litematic in the server's schems/ dir,
    # and run bot/totp_live_timing.js

Two gotchas baked in here:
  * `enable` is REQUIRED despite crates/headless/README.md calling it optional.
    Omitting it gets you `missing field 'enable'` and exit 2.
  * The probe's code value is an ARTIFACT, not a result. A probe sees state at
    the end of the tick its trigger changed in, before blocks with a delay
    react, so the output lamps have not propagated: it reports 524288 (bit 19
    only). mchprs_headless prints the same value while its own `expect` checks
    pass with 0 failures. Read the lamps after the fact for correctness.
"""
import json
import sys

PINS = "bot/pins.txt"
BASE = "build/totp_core.server.json"


def load_pins(path=PINS):
    pins = {}
    for line in open(path):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        f = line.split()
        pins[f[0]] = [int(f[1]), int(f[2]), int(f[3])]
    return pins


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    out = sys.argv[1]
    pins = load_pins()
    doc = json.load(open(BASE))
    code = [{"pos": pins["code[%d]" % i]} for i in range(20)]
    doc["probes"] = [{
        "name": "done_probe",
        "format": [
            {"text": "PROBE done=1 code="},
            {"bits": list(range(20)), "radix": "d", "signed": False},
            {"text": "\n"},
        ],
        "trigger": {"pos": pins["done"], "edge": "rising"},
        "enable": {"const": 1},
        "data": code,
    }]
    json.dump(doc, open(out, "w"), indent=1)
    print("wrote %s: trigger done at %s" % (out, pins["done"]))


if __name__ == "__main__":
    main()
