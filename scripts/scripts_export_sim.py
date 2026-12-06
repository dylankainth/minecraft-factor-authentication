#!/usr/bin/env python3
"""Export the synthesized netlist as a browser-simulatable model.

    MineRTL/.venv/bin/python scripts_export_sim.py <netlist.json.gz> \
        <component_layout.json.gz> site/sim.json

The page then runs the REAL netlist -- the same 9,819 cells MineRTL placed --
and lights each gate at the position it actually occupies in the world. One
frame per clock cycle: this is the state at each clock edge, not a recording of
redstone propagating, which would take 1,302 redstone ticks per cycle and is
not recorded anywhere.

Cell types after techmap are a small set: AND/OR/XOR/NOT/MUX, DFF and DFFE,
a fulladder primitive, and a ram_rom blackbox that is just an INIT lookup.
"""
import gzip
import json
import sys
from collections import defaultdict

TYPE_CODE = {
    "$_AND_": 0, "$_OR_": 1, "$_XOR_": 2, "$_NOT_": 3, "$_MUX_": 4,
    "$_DFF_P_": 5, "$_DFFE_PP_": 6, "fulladder": 7, "ram_rom": 8,
}
SEQUENTIAL = {"$_DFF_P_", "$_DFFE_PP_"}

NONE, C0, C1 = -1, -2, -3


def net_of(bit):
    if bit == "0" or bit == 0 and isinstance(bit, str):
        return C0
    if isinstance(bit, str):
        return C1 if bit == "1" else C0
    return bit


def main():
    netlist_path, layout_path, out_path = sys.argv[1], sys.argv[2], sys.argv[3]
    nl = json.load(gzip.open(netlist_path))
    main_mod = nl["modules"]["main"]
    layout = {c["id"]: c for c in json.load(gzip.open(layout_path))}

    cells = list(main_mod["cells"].items())
    index = {name: i for i, (name, _) in enumerate(cells)}

    types, ins, outs, pos = [], [], [], []
    roms = []
    driver = {}                      # net -> cell index

    for i, (name, cell) in enumerate(cells):
        t = cell["type"]
        if t not in TYPE_CODE:
            sys.exit("unhandled cell type: %s" % t)
        conn = cell["connections"]
        types.append(TYPE_CODE[t])

        if t == "ram_rom":
            addr = [net_of(b) for b in conn["aa"]]
            data = [net_of(b) for b in conn["ra"]]
            # Decode here so the browser only does a lookup. Semantics copied
            # from MineRTL's own rom_contents(): word k is INIT >> (k*width),
            # i.e. word 0 sits at the LSB end, and an undefined bit reads 0.
            params = cell["parameters"]
            depth, width = int(params["DEPTH"], 2), int(params["WIDTH"], 2)
            value = int(params["INIT"].replace("x", "0") or "0", 2)
            words = [value >> (k * width) & ((1 << width) - 1) for k in range(depth)]
            roms.append({"cell": i, "addr": addr, "data": data, "words": words})
            ins.append([NONE, NONE, NONE])
            outs.append([NONE, NONE])
            for b in data:
                if b >= 0:
                    driver[b] = i
        else:
            if t == "fulladder":
                a = [conn["A"][0], conn["B"][0], conn["Cin"][0]]
                o = [conn["S"][0], conn["Cout"][0]]
            elif t == "$_NOT_":
                a = [conn["A"][0], "0", "0"]
                o = [conn["Y"][0], None]
            elif t == "$_MUX_":
                a = [conn["A"][0], conn["B"][0], conn["S"][0]]
                o = [conn["Y"][0], None]
            elif t == "$_DFF_P_":
                a = [conn["D"][0], conn["C"][0], "1"]
                o = [conn["Q"][0], None]
            elif t == "$_DFFE_PP_":
                a = [conn["D"][0], conn["C"][0], conn["E"][0]]
                o = [conn["Q"][0], None]
            else:                                   # AND / OR / XOR
                a = [conn["A"][0], conn["B"][0], "0"]
                o = [conn["Y"][0], None]
            ins.append([net_of(x) for x in a])
            outs.append([net_of(x) if x is not None else NONE for x in o])
            for b in outs[-1]:
                if b >= 0:
                    driver[b] = i

        # Where the cell's output physically leaves, so the lit block is the
        # one a player would actually see change.
        lay = layout.get(name)
        if lay:
            ox, oy, oz = lay["origin"]
            out_pin = next((p for p in lay["pins"] if p["direction"] == "OUT"), None)
            if out_pin:
                dx, dy, dz = out_pin["offset"]
                pos.append([ox + dx, oy + dy, oz + dz])
            else:
                pos.append([ox, oy, oz])
        else:
            pos.append([0, 0, 0])

    # Topological order over the combinational cells only: a flip-flop's Q is a
    # root each cycle, so its fanin does not constrain the order.
    comb = [i for i, (_, c) in enumerate(cells) if c["type"] not in SEQUENTIAL]
    deps = defaultdict(list)
    indeg = {i: 0 for i in comb}
    comb_set = set(comb)
    for i in comb:
        for b in ins[i]:
            if b >= 0 and b in driver and driver[b] in comb_set and driver[b] != i:
                deps[driver[b]].append(i)
                indeg[i] += 1
    order, queue = [], [i for i in comb if indeg[i] == 0]
    while queue:
        n = queue.pop()
        order.append(n)
        for m in deps[n]:
            indeg[m] -= 1
            if indeg[m] == 0:
                queue.append(m)
    if len(order) != len(comb):
        sys.exit("combinational loop: ordered %d of %d" % (len(order), len(comb)))

    ports = {}
    for pname, port in main_mod["ports"].items():
        ports[pname] = [net_of(b) for b in port["bits"]]

    max_net = max([b for b in driver] + [b for v in ins for b in v if b >= 0]) + 1

    doc = {
        "cellCount": len(cells),
        "netCount": max_net,
        "types": types,
        "ins": [b for v in ins for b in v],
        "outs": [b for v in outs for b in v],
        "pos": [c for p in pos for c in p],
        "order": order,
        "seq": [i for i, (_, c) in enumerate(cells) if c["type"] in SEQUENTIAL],
        "roms": roms,
        "ports": ports,
    }
    json.dump(doc, open(out_path, "w"))
    import os
    print("cells=%d nets=%d comb=%d seq=%d roms=%d  %.2f MB"
          % (len(cells), max_net, len(order), len(doc["seq"]), len(roms),
             os.path.getsize(out_path) / 1e6))


if __name__ == "__main__":
    main()
