"""Headless expect-script for the KEY-AS-INPUT build.

Drives TWO DIFFERENT KEYS through the same circuit. That is the whole point of
the variant, and a single-key test could not distinguish a working key input
from a leftover baked constant.

Note the project's own lesson: MineRTL reporting "0 failed / 0 verify" does NOT
prove the outputs work -- three one-hot builds reported exactly that while
having dead output lamps. Only asserting every bit against the real engine does.
"""
import sys, struct
sys.path.insert(0, '.')
import ref

def s_words(key):
    k = key.ljust(64, b'\x00')
    ipad = struct.unpack('>16I', bytes(b ^ 0x36 for b in k))
    opad = struct.unpack('>16I', bytes(b ^ 0x5C for b in k))
    return tuple(ref.compress(ref.IV, ipad)), tuple(ref.compress(ref.IV, opad))

# mirror(seven_seg(d)) -- port segN is the Nth column FROM THE LEFT and each
# glyph is mirrored left<->right (b<->f, c<->e), because /load faces the viewer
# +z and facing south puts +x on your LEFT. A lamp is lit where main.v's
# active-low bit is 0, so these ARE the lit patterns: do not invert again.
# An inverted table here is exactly what hid the polarity bug for weeks.
MIRRORED = {
    0: "1111110", 1: "0000110", 2: "1011011", 3: "1001111", 4: "0100111",
    5: "1101101", 6: "1111101", 7: "1000110", 8: "1111111", 9: "1101111",
}

WITH_SEG = "--seg" in sys.argv

KEYS = [
    (b"12345678901234567890", "RFC 4226 test key"),
    (b"Hello!\xde\xad\xbe\xef", "a different key"),
]
COUNTERS = [0, 1, 59885304]

out = ["# KEY-AS-INPUT build: 2 keys x 3 counters, every code bit asserted.",
       "# settle 450000: critical path 1250 ticks x ~201 cycles ~= 251k ticks."]
for key, label in KEYS:
    sin, sout = s_words(key)
    for ctr in COUNTERS:
        code = ref.hotp(key, ctr)
        out += ["", "# ===== %s, counter=%d -> code=%06d =====" % (label, ctr, code)]
        out += ["set rst 1", "settle 2000", "set rst 0", "settle 2000"]
        for i, w in enumerate(sin):
            for b in range(32):
                out.append("set sin%d[%d] %d" % (i, b, (w >> b) & 1))
        for i, w in enumerate(sout):
            for b in range(32):
                out.append("set sout%d[%d] %d" % (i, b, (w >> b) & 1))
        for b in range(32):
            out.append("set counter[%d] %d" % (b, (ctr >> b) & 1))
        out += ["settle 2000", "set start 1", "settle 450000", "expect done 1"]
        for b in range(20):
            out.append("expect code[%d] %d" % (b, (code >> b) & 1))
        if WITH_SEG:
            digits = [int(d) for d in str(code).zfill(6)]
            for col in range(6):          # seg0 = leftmost = most significant
                pat = MIRRORED[digits[col]]
                out.append("# seg%d = digit %d" % (col, digits[col]))
                for s_i in range(7):      # pattern string is seg[6]..seg[0]
                    out.append("expect seg%d[%d] %s" % (col, 6 - s_i, pat[s_i]))
        out += ["set start 0", "settle 2000"]

print("\n".join(out))
