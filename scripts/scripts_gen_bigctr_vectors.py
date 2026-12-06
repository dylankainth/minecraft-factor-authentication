"""Headless expect-script for realistic (large) time-step counters.

All prior verification -- headless, live, and the Verilog testbench -- used
counters 0-9, which only ever drive the lowest four bits. A real wall-clock
time step is ~2.6e7 with ~14 bits high, so the counter input's upper bits have
never been exercised against the real circuit. This closes that.
"""
import sys
sys.path.insert(0, '.')
import ref

KEY = b"12345678901234567890"

# mirror(seven_seg(d)): port segN is the Nth column from the LEFT and each
# glyph is mirrored, because /load faces the viewer +z and facing south puts
# +x on your left. Lit where main.v's active-low bit is 0.
MIRRORED = {
    0: "1111110", 1: "0000110", 2: "1011011", 3: "1001111", 4: "0100111",
    5: "1101101", 6: "1111101", 7: "1000110", 8: "1111111", 9: "1101111",
}

counters = [int(a) for a in sys.argv[1:]] or [59885304]
out = []
out.append("# Large/realistic time-step counters -- the upper counter bits that")
out.append("# counters 0-9 never touch. settle 450000: ~1302 ticks x ~201 cycles.")
for ctr in counters:
    code = ref.hotp(KEY, ctr)
    digits = [int(d) for d in str(code).zfill(6)]
    out.append("")
    out.append("# ===== counter=%d code=%06d bits_high=%d =====" % (
        ctr, code, bin(ctr).count("1")))
    out.append("set rst 1")
    out.append("settle 2000")
    out.append("set rst 0")
    out.append("settle 2000")
    for i in range(32):
        out.append("set counter[%d] %d" % (i, (ctr >> i) & 1))
    out.append("settle 2000")
    out.append("set start 1")
    out.append("settle 450000")
    out.append("expect done 1")
    for i in range(20):
        out.append("expect code[%d] %d" % (i, (code >> i) & 1))
    for col in range(6):          # seg0 = leftmost = most significant digit
        pat = MIRRORED[digits[col]]
        out.append("# seg%d = digit %d" % (col, digits[col]))
        for s in range(7):        # pattern string is seg[6]..seg[0]
            out.append("expect seg%d[%d] %s" % (col, 6 - s, pat[s]))
    out.append("set start 0")
    out.append("settle 2000")

print("\n".join(out))
