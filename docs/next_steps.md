# Next steps

Where this session left off, and what's queued up next. See `README.md` for the full story and
`docs/handoff-live-verification-2026-11-19.md` / `docs/handoff-optimization-2026-11-19.md` for the detailed
debugging trail behind each of these.

## Key as input: proven, one build serves any key (2026-12-06, latest)

**The key no longer has to be baked in.** `MineRTL_designs/totp_core_keyin/main.v` turns the 10
constants `SIN0..4`/`SOUT0..4` into `input [31:0] sin0..4, sout0..4`. Those 10 words ARE the only way
the key enters the design (`S_in = compress(IV, key^ipad)`, `S_out = compress(IV, key^opad)`), so a
user computes them offline -- two SHA-1 compressions, trivial in any language -- and sets them on
levers. **No re-synthesis per key.** No security change: those words are key-equivalent either way.

This is what makes a static key-configurator website possible -- the build is identical for every
user, so the page computes 10 words in the browser and the secret never leaves it. The alternative
(a build farm re-synthesizing per key) would have been as fragile as the routing results below show.

### Verified

| | result |
|---|---|
| iverilog, **2 different keys** x 3 counters | 6/6 bit-exact |
| `mchprs_headless` redpiler, 2 keys x 3 counters, done + 20 code bits | **0 failures** |
| cells | 9,819 vs 9,560 baked (+2.7%) |
| critical path | 1,250 ticks vs 1,302 baked (**-4%**) |

Slightly cheaper AND slightly faster than the baked build -- the constant folding lost by making
these inputs was not buying much. Vectors: `bot/totp_headless_keyin_2keys.txt` from
`scripts_gen_keyin_vectors.py` (add `--seg` for the 42 seg assertions). **Two different keys is the
point** -- a single-key test cannot tell a real key input from a leftover baked constant.

### The seven-segment wall on this build: NOT yet clean

`pin_targets.json`'s coordinates are **placement-specific**. The new placement puts the seg drivers
~190 blocks higher than the baked build's, so the original targets (world y 1..13) are unreachable --
seeds 0 and 1 both died on `seg1`, and re-seeding cannot fix a geometry mismatch.
`pin_targets_y190.json` translates the WHOLE wall +190 in y into the drivers' plane and routes first
try. **Translate the whole wall; never permute individual targets** -- that changes which net must
reach which cell and breaks routing outright (proven twice: v12's `seg3`, and seeds 0/1 here).

What remains: **every seed produces exactly ONE wrong lamp, in a different place each time.**

| seed | bad lamp (2 of 6 vectors, always `want 1 got 0`) |
|---|---|
| 1 | `seg1[2]` |
| 2 | `seg1[0]` |
| 3 | `seg5[0]` |

Not value-dependent: two vectors carrying the same digit in that column, one fails and one passes,
and every other bit of the glyph is correct. Every column hauls ~90-113 blocks in x (drivers land at
x 29..101, targets at x 132..189), so this looks like marginal timing on the longest output path
rather than per-net luck -- the same "output pin routing is unreliable at scale" wall that killed the
one-hot readout at 60 targets. MineRTL reported **0 failed / 0 verify** for every one of these:
**its verify does not catch a wrong output lamp; only asserting every lamp on every vector does.**

Next lever if seeds stay dirty: `pin_targets_2row.json`, a 2x3 compact wall (x span 26 instead of 56,
20-block row pitch to keep a free routing lane) which shortens the worst haul.

### Two traps worth not repeating

1. **`build_with_pins.py` pins point at the output REPEATER** (the raw active-low signal), not the
   lamp. Verifying against them inverts all 42 seg bits uniformly on a perfectly correct circuit --
   252 failures on the first run here. `scripts_build_seg_pins_keyin.py` emits the lamp-anchor
   convention the committed `bot/pins.txt` uses. **Fix the pin, never the expectation table:** an
   inverted table is exactly what hid the real polarity bug for weeks.
2. **Do not test the exit status of a pipeline ending in `tail`** -- a sweep script here did, and
   cheerfully reported `VERIFY_SWEEP_SUCCESS` for a build with 2 real failures.

## In-game runtime measured for the first time (2026-12-06, latest)

**~17-22 s per code in game**, Redpiler, `/rtps 100000`, on a freshly restarted server. See README's
"In-game runtime, finally measured" section for the full writeup. Three things matter for anyone
touching live timing again:

1. **Measure with a probe, never with a sleep or a poll.** `server.json` probes print a chat line the
   instant a trigger block changes, so the server timestamps its own completion and nothing has to
   touch the plot while it computes. `scripts_make_probe_json.py` adds a `done`-rising-edge probe;
   `bot/totp_live_timing.js` drives the inputs and waits for the line. The old approaches were both
   worthless: `//count` polling starves the tick loop (this is the origin of the phantom 45-minute
   runs), and `totp_live_nopoll.js`'s blind 320 s sleep can only prove an upper bound.
2. **The server degrades across repeated `/load -c` in one session.** Measured: 17.0 -> 27.4 -> 44.6 s
   over three back-to-back loads, with load time itself going 8.1 -> 24.2 s. A restart restores
   baseline (21.7 s, load 9.9 s). **Restart before taking any timing**, and treat a slow run as suspect
   rather than as data. Real run-to-run variance exists on top (17.0 vs 21.7 s on equally fresh
   servers), so quote a range.
3. **The limiter is update-loop scheduling, not tick cost.** The server puts its own tick at 3.69 µs
   (~271k rtps capacity) but only ~13k rtps is achieved, with `[DEBUG update]` showing `calls/s` in the
   mid-teens against a `Limited(100000)` target. `/rtps halfclock` is the obvious next lever if the live
   demo needs to be faster. Never quote `/rtps`'s self-reported throughput; derive rates from a known
   tick count over measured wall-clock.

Two traps: the probe's inline code value is an **artifact** (`524288` = bit 19 only, because a probe
reads state before delayed blocks react -- headless prints the same thing while passing all its
`expect`s), so correctness still comes from a lamp read or from headless, never from the probe snapshot.
And `enable` is **required** in a probe despite the docs calling it optional.

## Display: mirroring fixed, one-hot readout attempted and abandoned (2026-12-05)

**The wall now reads 755224 left to right.** Verified live (`display=755224`, every one of the 42
lamps matching) and headless (all 10 RFC vectors, 0 failures, re-checked after the backdrop fill).

### The mirroring bug: `+x` renders to the LEFT

`/load` places the build so the viewer stands at lower z and faces **+z**. In Minecraft, facing south
(+z) puts east (**+x**) on your **left**, so a higher x draws further left. `pin_targets.json` puts
`seg5` at the lowest x, so the **most significant digit drew on the right** -- the wall read back to
front. The same rendering **also mirrors every glyph internally**, because segment b (upper-right) sits
at a higher x than f (upper-left). That second half is easy to miss and matters: `mirror(seven_seg(2))`
is byte-identical to `seven_seg(5)`, so 2s and 5s render as each other.

**Every automated check was blind to this** -- bots read pins *by name* and never care where a pin
physically sits. Only a human looking at the wall caught it.

**Fix it in LOGIC, not in coordinates.** `main.v` has `mirror_seg()` and maps port `seg0` to the
leftmost column carrying digit5, down to `seg5` = rightmost = digit0. Flipping the x coordinates in
`pin_targets.json` instead *looks* equivalent (the coordinate set is symmetric) but changes which net
must reach which cell, and **place-and-route then fails outright** -- that was v12, where `seg3` could
not reach its new column. Permuting values leaves every net on the route it already has.

Consequence: the `seg*` ports are **physical, not logical**. Port `segN` is the Nth column from the left
and carries a mirrored glyph. Readers must use a mirrored pattern table and read `seg0..seg5` left to
right; `bot/*.js` and the headless expect-scripts generate that table from the same mirror rule so they
cannot drift from `main.v`.

### One-hot decimal readout: attempted, abandoned

Asked for 6 columns x 10 lamps (one lit per column, lit row = the value) as a more readable alternative.
RTL was fine; the physical build never was. **Three builds, each with 3-4 of 60 lamps stuck, different
lamps every time:**

| build | decode | broken |
|---|---|---|
| v9  | ROM   | `dig0[0]`, `dig4[3]` stuck lit; `dig3[4]` stuck dark |
| v10 | ROM   | `dig0[0]` stuck lit; `dig1[7]`, `dig3[2]`, `dig3[9]` stuck dark |
| v11 | gates | `dig1[2]` stuck dark; `dig2[0]`, `dig2[4]` stuck lit |

**MineRTL reported "0 failed / 0 verify" for all three.** Its verify does not catch this, so a build
can look perfect and still have silently dead lamps -- always assert every lamp on every vector.

A tempting-but-wrong theory on the way: the netlist showed a `ram_rom` macro (yosys infers a `case`
mapping an input to a constant as a ROM) driving all 10 bits of a digit, and the earlier 7-segment
build had the same thing (`rom_16x7`, with `seg5[5]` reproducibly wrong). **Disproven by v11**, which
rewrote the decode as explicit comparators, produced no ROM macro at all, and still had broken lamps.
The real story is that output-pin routing is simply unreliable at 60 targets; 42 verifies clean.

**Routing-lane rule (learned from v7/v8).** A lamp tile occupies `y-1..y+2` (it carries a support row)
and keepout adds +-1, so it blocks `y-2..y+3`. Ten tiles stacked at one x become a *continuous wall
spanning the display height*, and nets travelling +x cannot cross it -- place-and-route fails with nets
stalling at the first column's x. `ROW_STEP` must leave a free lane between rows (7+ with these tiles).
Widening `COL_STEP` does nothing; lateral spacing was never the obstruction.

### Lamp reads: `//count == 0` is ambiguous (real flaw in the read method)

Every bot reader decides "lamp is lit" from `//count minecraft:redstone_lamp == 0`, because `//count`
matches the default (unlit) blockstate. **But an empty cell also counts 0**, so "lit" and "there is no
lamp here" are indistinguishable. A reader pointed at slightly wrong coordinates therefore reports
*every* lamp lit rather than failing.

Seen live: `bot/totp_read_code_robust.js` returned `code=1048575` -- that is 2^20-1, all twenty bits
"lit" -- because its `outputPos()` omits the tile `+1,+1` offset the other readers apply, so it was
sampling cells with no lamp in them. The same run's display read (which uses the correct offset) was
perfect on all 42 lamps, and headless asserts all 20 code bits clean, so the circuit was never at fault.

An earlier run of `bot/totp_live_nopoll.js` reported `code=755229` vs the expected `755224` (bits 0 and
2) while its *display* read was correct -- same root cause, partial rather than total. **A disagreement
between the code read and the seg read is a reader bug, not a circuit bug: both derive from the same
`code_r` register and cannot genuinely differ.**

If this matters later, make the reader assert the cell actually contains a lamp (e.g. count
`redstone_lamp` over a 1x1x1 selection and require 0-or-1 *with* a separate check that the block is a
lamp at all) rather than inferring lit-ness from a zero count.

### Tooling trap

Do not `pgrep -f '<pattern>'` where the pattern appears in the checking command's own line -- a
`bash -lc "pgrep -f build_with_pins"` **matches itself** and reports "running" forever. That silently
stalled a build launch for ~25 minutes. Key on log markers instead.

## Seven-segment display: the REAL bug was output polarity (2026-12-05, later session)

**This section supersedes the two below it.** They describe a cosmetic backdrop fix and a false lead about
"decorative satellite lamps", neither of which was the reason the wall was unreadable. A human finally
looked at the display and said the pattern was meaningless; it was.

### The bug

**MineRTL's 3×3 lamp tile is active-LOW.** `_lamp_tile`'s own docstring in
`MineRTL/minecraft_v/placement_engine/builder.py` says it outright: *"The lamps light while the signal is
low."* `main.v`'s `seven_seg()` was the ordinary active-HIGH (common-cathode) table. Nothing inverted
between them, so **every lamp that should have been dark was lit and vice versa — the wall displayed a
photographic negative of every digit.**

Worked example, from the live read: digit 7 should be segments a,b,c. The pins reported `0001111`, i.e.
d,e,f,g lit and a,b,c dark — the exact complement. Same for every other digit.

### Why it survived weeks of "passing" verification

The bot readers carried **inverted** `DIGIT_FROM_SEG` tables, commented as "the output driver is
active-low". That inversion exactly cancelled the hardware bug, so every automated check happily reported
`display=755224` while the physical wall showed the negative. **The test was compensating for the bug
instead of catching it.** Every `display=755224` result in this project's history before this fix was
measuring the inverse and calling it correct.

Compounding it: seg bits had only ever been asserted on **two** RFC vectors (counter 0 and 1). This session
added `bot/totp_headless_all10_seg.txt` — all 10 vectors × (done + 20 code bits + 42 seg bits).

### The fix, and two failed attempts worth not repeating

`main.v` now has `seven_seg_n()` returning the **complement** constants, and the seg outputs are
**registered**. Both details are load-bearing; the obvious simpler forms are broken:

1. **`assign segN = ~seven_seg(digitN)`** — routes fine, but makes yosys emit a layer of 42 trailing
   `$_NOT_` cells, and that shape produced a *reproducible wrong value on `seg5[5]`* (the lamp computed
   `d[1] & d[0]` instead of segment b; 5 of 10 vectors failed, always only that pin). Confirmed on **both**
   the Redpiler and the interpreted `redstone` backends, so a genuine circuit fault, not a Redpiler bug —
   while the identical RTL simulated correctly on all 10 vectors in iverilog.
2. **Complement constants assigned combinationally** — yosys then *merges* an output bit onto an existing
   deep internal net (`seg5[4]` became `net_97`), leaving the pin with no local driver. Place-and-route
   then **fails outright and deterministically** (3/3 attempts, identical error).
3. **Registered outputs (what shipped)** — a flip-flop per bit forces a dedicated driver cell at each
   output pin, so neither the merge nor the stray-inverter case can occur. Routed first try, 0 failed /
   0 verify, and passes all 10 vectors with full seg checks.

### The cost, and the trap it sets

Registering grew the design **6161 → 9560 cells** and the critical path **1018 → 1302 ticks**, so a code
now needs ~262k ticks instead of ~205k — the circuit is **~28% slower per code**.

**This is a trap for the next person.** With the old `settle 200000`, the correct v6 build reported `done=0`
on all 10 vectors and **267 failures** — indistinguishable from a catastrophic logic regression. It was
purely an insufficient settle. All headless scripts were raised to `settle 450000` and
`totp_live_nopoll.js`'s default wait to 320s. `bot/totp_headless_all10_seg_OLD.txt` is deliberately left at
`200000` with inverted expectations: it is the **pre-fix regression baseline** (the old committed build
passes it 0/10 failures), so don't "fix" it.

### Rebuild recipe (this build is NOT reproducible from the old notes)

```
# 1. simulate
cd MineRTL_designs/totp_core_tb && iverilog -o sim tb_main.v main.v && ./sim
# 2. fresh netlist + matched litematic & pins IN ONE STEP (see caveat below)
#    scratchpad/build_v6.sh does exactly this
# 3. bot/pins.txt
python3 scripts_build_seg_pins.py <artifacts_pins_dir> <artifacts_pins_dir>/pin_targets_placed.json
# 4. server.json -- BUILD SPECIFIC, regenerate or /lever silently dies
python3 scripts_make_server_json.py build/totp_core.litematic bot/pins.txt build/totp_core.server.json
```

**Caveat that cost real time:** `synth.sh` and `scripts/build_with_pins.py` each run their *own*
place-and-route, producing **different litematics from the same netlist** (confirmed by md5). Pins from one
do not necessarily describe the other. Use `build_with_pins.py` for both the deployed litematic and the
pins so they are guaranteed consistent. (Top-level I/O placement happened to be stable across runs here,
but internal routing was not — don't rely on it.)

**`server.json` is build-specific.** Deploying a new litematic without regenerating it gives
`No server file with levers is loaded` and no inputs can be driven at all. It must also be newer than the
litematic on disk.

**Geometry moves between builds.** v6 is 262×295×627, so `/load -c` anchors it at
`plot_min + (PLOT_BLOCK_WIDTH - size)/2` = **(381, 8, 198)** (confirmed live). Note the display's world *x*
span barely changed (MineRTL centres the pin targets) while *z* moved 250 → 198 — stale hardcoded
coordinates therefore point at empty air in a way that is easy to misread as "the build is broken".

## Superseded: backdrop fix and the satellite-lamp false lead (2026-12-05, earlier)

**Done, re-verified headless + live on a fresh reload.** This went through a wrong turn worth recording in
full, because the wrong turn itself produced the misleading symptom that looked like a second bug.

**What actually needed fixing:** only the exposed-wiring issue. Each segment is a 3×3 `_lamp_tile`
(`MineRTL/schematics/display_tile.litematic`) with real routing (quartz, repeaters, wall torches, redstone
wire) extending ~7 blocks behind the lamp face. Because segments/digits have gaps between them (inherent to
a 7-segment shape), that routing was visible sideways through the gaps from most viewing angles — this is
what the user first saw as illegible. **Fix:** every `air` cell in the box spanning all 42 tiles' footprints
+1 margin (world `x:510–570, y:7–24, z:250–257`, `FIRST_POS=(394,8,250)` — itself deterministically derivable
from `mchprs_fork/crates/core/src/plot/watch.rs`'s `first_pos` formula: `plot_min + (PLOT_BLOCK_WIDTH -
size)/2`, no reload/trial-and-error needed) got set to `black_concrete`, both live (`bot/totp_box_display.js`,
`//replace air` — safe, only touches blocks matching the air mask) and baked directly into the committed
`build/totp_core.litematic` with `litemapy` (6,364 cells — more than the live version's 2,908 because the
live box additionally covered world `y=7`, one row below the litematic's own floor; not a correctness
difference, both only ever touch pre-existing `air`). **Nothing else needed to change.**

**The wrong turn (now reverted, worth remembering as the actual lesson here):** each tile's 9 front-face
lamps were misdiagnosed as "8 decorative satellites frozen `lit=true` forever, only the center really wired"
— based on the fixture's static palette showing all 9 as `lit=true` and an assumption that only one could be
real. That assumption was never actually tested (nothing had checked whether the satellites respond to a
live signal change, only whether the center did). Acting on it — twice: first setting the 8 non-center lamps
to default `lit=false`, then (after a live read showed an inconsistent 2-lit-out-of-9 pattern that looked
like confirmation) converting them to inert `black_concrete` entirely — was wrong both times. **The real
cause of that inconsistent pattern: my own earlier live `/setblock`/`/fill` commands, run against an
already-Redpiler-compiled, actively-running circuit, had directly overwritten some of the tile's real lamp
blocks out of band. Redpiler's compiled graph still owned those cells and kept periodically re-syncing some
of them to their true computed value while others stayed stuck at whatever I'd force-set — producing exactly
the inconsistent partial-lit pattern that looked like a "genuine wiring bug" under a headless full-tile probe
I ran mid-investigation.** Conclusive proof, found by running that same full-tile probe against the
*original, never-live-patched* `build/totp_core.litematic` for two different counters: **every one of the 42
tiles' 9 lamps moves together, perfectly consistently, matching the correct bit both times — zero wiring
bugs.** The tile was always a genuine, correctly-wired 9-lamp bar; it was never "1 real + 8 decorative."

**How this was caught:** `headless`'s `Pin.pos` is used as a raw world cell with **zero offset** (confirmed
directly in `mchprs_fork/crates/headless/src/lib.rs`: `let cell = BASE + pin.pos;`, no `+1,+1` adjustment) —
it reads the tile's bottom-left lamp (local `(0,1,0)`), not the center the live bot's `outputPos()` reads
(local `(1,2,0)`, via its own explicit `+1,+1`). Both independently gave correct RFC-matching reads across
every prior verification run, which only makes sense if **both** cells (and, it turned out, every other cell
in the tile) are genuinely, correctly driven — a fact that had been sitting in plain sight across two
different verification methods for weeks without anyone (including past sessions of this project) noticing
the implied contradiction with "only 1 of 9 is wired."

**Recovery, in order:** restored `build/totp_core.litematic` from `git show HEAD:...` (the last commit
touching it, `2df40e3`, predates all of today's edits) and `MineRTL/schematics/display_tile.litematic` by
hand (not git-tracked — no backup existed, reconstructed from this session's own first inspection dump: all
8 non-center cells back to `redstone_lamp[lit=true]`). Verified the restored build's full-tile consistency
(42 tiles × 2 counters, 0 inconsistencies) before touching anything else. Reapplied *only* the legitimate
black-concrete enclosure fix to the clean file. Redeployed (`mchprs_fork_data/schems/totp_core.litematic` —
**this fork loads `.litematic` natively**, the `scripts_litematic_to_schem.py` → `.schem` pipeline is
unnecessary for `mchprs_fork`, only needed for the plain `mchprs/` build), confirmed no player connected
first (`/load -c` disconnects everyone if run while someone's in the plot — always check join/leave logs
before reloading), reloaded fresh via `bot/totp_live_nopoll.js 0 755224 150`. Result: `done=true`,
`code=755224`, `display=755224`, exact match, on a completely fresh reload. `mchprs_headless` against
`bot/totp_headless_seg_full.txt` (counter=0, all 20 code bits + all 42 seg bits): **0 failures**.

**Net result:** every segment is a genuine, correctly-wired 9-lamp bar (better than the "single pixel per
segment" design that was planned at one point under the wrong diagnosis — no redesign was ever actually
needed), now with the internal wiring hidden behind black concrete so only the bars themselves are visible.

**The actual lesson, worth remembering for any future live debugging on a Redpiler-compiled circuit:**
**never issue raw `/setblock`/`/fill` against cells that are part of an already-compiled, actively-running
circuit's own component graph** — Redpiler owns those cells and will periodically re-sync them to its
internal model, and a partial/inconsistent-looking live read that results from this collision is easy to
mistake for a genuine circuit bug. If a live read looks inconsistent in a way that might be a real bug,
**check it against a freshly-pasted, never-manually-touched copy of the schematic in headless before
concluding it's a hardware bug** — this session had the tool to do this and used it, just one investigation
too late.

## Seven-segment display: logic confirmed done, display legibility superseded above (2026-11-23/24 session close)

Added a real seven-segment display (`seg0`-`seg5` ports in `main.v`); see README's "Seven-segment display"
section for the full writeup. **Fully confirmed, live, in-game, on this exact build:** `code=755224` and
`display=755224` (all 6 digits decode correctly: 7-5-5-2-2-4). Nothing left to do here — this closes out
what the previous version of this doc left open. Lessons worth keeping for next time something like this
comes up:

- **`mchprs_headless`'s `expect` is far faster and more reliable than a live WorldEdit read for isolating a
  bug like this** — a few seconds per check, deterministic, no network/chat flakiness. When a live read
  keeps failing in a way that might be a real logic bug rather than a tooling bug, reach for headless
  first, not more live retries.
- **Don't trust "nearest lamp block in a decoded litematic" as a position-correction technique** for a
  multi-lamp structure (a 3×3 `_lamp_tile` has 9 clustered lamps) — it always finds *something* nearby even
  when the position you're checking is already exactly correct. This produced two wrong "fixups" that had
  to be found and removed later. Use headless's `expect` against the real compiled circuit to confirm a
  position, not a static block-position search.
- **A live-measured "compute time" from WorldEdit round-trips is not trustworthy** when the server/network
  is degraded — this session saw a "compute time" as high as 487s that was almost entirely retry overhead,
  while server CPU was near-idle (~1.5%) the whole time. Use `mchprs_headless` for an honest timing number.
- Do **not** try `bot.blockAt()` as a shortcut for reading a Redpiler-compiled circuit's live state —
  confirmed it never reflects `done` going true even after 100+ seconds of polling; `//count` (server-
  authoritative) is the only reliable read path for a live Redpiler circuit.
- If a live read keeps failing in ways that don't look like simple latency, check whether the server
  itself has degraded under hours of bot churn (this session saw paste time balloon from ~5s to 15-35s) —
  a plain `docker restart mchprs_fork_server` fixed it outright once.

## Done since this doc was first written

1. ~~Full 10-vector `mchprs_headless` confirmation.~~ **Done.** All 10 RFC 4226 vectors pass, 0 failures,
   via Redpiler, 24.3 seconds total (~2.4s/code). See `bot/totp_headless_all10.txt` for the script.
2. ~~Try Redpiler in `mchprs_headless`.~~ **Done, and it's the real headline result.** The wire-on-wire fix
   needed to be applied to `mchprs_fork/` too (it had the identical unpatched code as `mchprs/` -- a
   separate clone of a different upstream, checked rather than assumed). With that in place: single vector
   in 10.2s (vs ~3.9 min interpreted — ~23x), all 10 vectors in 24.3s (~100x vs. the interpreted-mode
   per-vector rate). Redpiler genuinely works for this build; the bug, not fanout or circuit size, was the
   entire obstacle.

3. ~~The actual live in-game demo.~~ **Attempted, root-caused where it matters, then stopped — decided
   insufficient ROI to chase further; headless verification stands as the project's proof.**
   `scripts_make_server_json.py` had a real bug (fixed): it
   treated every non-`clk` pin as an input needing a lever, including the 21 *output* pins (`code[0..19]`,
   `done`), writing 55 levers instead of the correct 34 — fixed by actually checking the schematic for a
   real lever at each candidate position (same rule `crates/headless/README.md` documents: "a pin is an
   input if there is a lever at cell + (nx, 1, nz)"), not just excluding `clk` by name.

   With that fixed, `/load totp_core.litematic -c` **works**: loads a real 224x234x469 build with actual
   block updates in 7.3 seconds, `/lever <name> [on|off|toggle]` drives inputs cleanly with real chat
   confirmations ("Turned rst on", "counter[3] is already off", etc.) — a much nicer interface than the old
   `//set`+`activateBlock` dance `bot/totp_core_probe.js` used. The clock genuinely starts this time; `rst`
   and `counter[i]` were set via `/lever`, `start` turned on, and the server showed real, sustained CPU
   usage (~120%) while computing — not frozen.

   **Open issue:** live play is dramatically slower than `mchprs_headless`, even with the same
   Redpiler-compiled circuit -- it didn't finish a single code within 10 minutes, vs. headless's 10.2s for
   one code. Likely cause, not fully confirmed: `crates/core/src/plot/mod.rs`'s live tick loop sizes each
   batch to roughly a 50ms wall-clock window (based on the *previous* batch's measured per-tick cost), and
   re-does per-cycle housekeeping (player packets, world-send checks, `update_players`, `handle_commands`,
   etc.) between every batch — overhead `mchprs_headless`'s dedicated, housekeeping-free test harness simply
   doesn't have. Confirmed NOT a correctness or "frozen clock" problem — CPU was genuinely pegged the whole
   10 minutes, consistent with real (if slow) computation.

   **First stop (2026-11-19 session close):** two full timeouts (10 min, then a clean 50 min, no crash) vs.
   headless's 10.2s — a ~300x gap. Decided to stop and accept headless as sufficient proof.

   **Reopened 2026-11-22 — three real bugs found and fixed, a fourth mystery found and left open.** See
   `README.md`'s Status section for the full writeup; summary here:
   1. **Fixed, kept:** live's `update()` called `redpiler.flush()` (an O(node-count) scan) after every tick
      batch instead of once before a read, like `mchprs_headless` does. Moved it to the existing
      network-send-throttled point in `crates/core/src/plot/mod.rs`.
   2. **Patched, not the real fix:** `Tps::Unlimited`'s self-reported throughput was wildly inconsistent
      (7M–140M ticks/sec, not matching its own computed ceiling). Patched a suspected zero-elapsed-time trap
      in the batch-size calc; separately found that a large *finite* `/rtps N` gives trustworthy numbers
      where `unlimited` doesn't. Neither fully explained the gap.
   3. **The real cause of "never finishes":** polling the output via WorldEdit `//count` every few seconds
      — the exact method every live-demo script in this project used — stalls live redstone progress. Proven
      with a minimal reproducer (`MineRTL_designs/repro_counter/main.v`, `bot/repro_live.js` /
      `bot/repro_nopoll.js`): never finished when polled, finished in ≤60s when read exactly once at the
      end with zero polling in between.
   4. **Resolved (narrowed, not fixed):** applying the poll-free pattern to the real `totp_core` (via
      `bot/totp_resume_fast.js` / `bot/totp_verify_inputs.js`), with correct, confirmed inputs (ruled out one
      false lead: a mid-session disconnect had left `start` never actually latched — fixed and retested) and
      confirmed high real throughput (tens of millions of ticks/sec via direct instrumentation, not the
      unreliable `/rtps` self-report), the real core *still* did not reach `done` even after far more ticks
      than headless needs for the whole computation.
   5. **Found the exact break point via `/redpiler inspect` — first attempt was wrong, corrected, now
      precise.** Used `MCHPRS_LOG=mchprs_redpiler=debug` (not `RUST_LOG` — silently does nothing) plus a
      technique for finding any internal signal's world position: cross-reference `netlist.json`'s
      `netnames` (signal name → net id) against the driving/consuming cell on that net, then look that cell
      up in `component_layout.json` for a world position (origin + the specific pin's offset).

      **Real mistake, worth remembering:** the first pass used `netlist.json`/`component_layout.json` left
      over from an earlier, *different* MineRTL synthesis run than the litematic actually deployed — MineRTL
      is not deterministic between runs on identical Verilog (confirmed: a fresh re-synth produced 5,625
      cells/5,776 nets vs. this build's 6,019/6,170 — different internal netlist, though top-level I/O pin
      *positions* happened to land in nearly the same place since their placement rule is simpler/stable).
      Caught by hashing the litematic the artifacts came from against the one actually in use — they
      didn't match. The derived internal positions from that mismatched pair gave a plausible-looking but
      unverified result (reported in README's history, since corrected, as "`start` on but its consumer
      reads off").

      **Fix and redo, if this happens again:** re-synthesize (`synth.sh`), deploy *that exact* litematic
      everywhere (`build/totp_core.litematic`, the live server's `schems/` dir — and re-touch
      `*.server.json`'s mtime, or the server warns "server.json is older than the schematic"), re-confirm
      0 failures in headless with the *existing* `bot/pins.txt` (confirms top-level I/O didn't move), then
      re-derive every internal position from the artifacts that came from that *same* synth run. Always hash
      the litematic the artifacts directory's binaries were built from against the litematic file you're
      about to inspect, before trusting any derived position.

      **The corrected, verified result:** `rst` lever `powered: false` (correct), `start` lever
      `powered: true` (correct). `state` (4 bits) reads `0001` = **`LOAD1`**, not `IDLE` — identical across
      two snapshots ~90 seconds apart, under sustained tens-of-millions-of-ticks/sec computation the whole
      time. `LOAD1`'s Verilog body (`main.v` around line 105) is unconditional: `state <= RUN1;`, no `if` —
      so being stuck there for 90+ seconds means **no clock edge has reached the FSM since the single edge
      that moved it `IDLE → LOAD1`.** The self-generated clock produces one pulse (plausibly from
      `/load -c`'s real block-placement settling) and does not keep oscillating in live play.

      **Confirmed directly, not just inferred.** The clock generator is its own separate litematic region
      (`litemapy.Schematic.load(...).regions['clock']`, 4×2×246 blocks at local offset `(121,127,223)` in
      `build/totp_core.litematic` — a long repeater-delay-line loop, no netlist cross-referencing needed,
      scan the litematic directly with `litemapy` for its block positions). Watched three wire/repeater
      points along that loop (`bot/totp_check_oscillator.js`) across 4 rounds ~4s apart, ~100 seconds total:
      **every single read, every point, every round — `powered: false`.** The oscillator is not slow, not
      intermittent — it is completely dead for the whole observation window, consistent with the FSM-level
      finding above (one edge, from `/load -c`'s placement settling, then nothing).

      **Checked against `mchprs_headless` — confirmed, this is a real live-only bug, not a design issue.**
      `bot/pins_osccheck.txt` adds the 3 wire/repeater positions as extra output pins (schematic-local
      coordinates, same convention as every other pin — `cell = BASE(8,8,8) + pin.pos`, no extra offset
      math needed since it's an output). `bot/totp_headless_osccheck.txt` samples them across a dozen
      `settle` calls, both before and after `set start 1`. Result: `clk` and the oscillator's own wires
      **genuinely alternate (0, 1, 0, 1, …) the whole time** in headless — same litematic, same
      `DirectBackend::tick()` (headless's `settle N` is a bare `for _ in 0..N { tick() }`, nothing fancier).
      So the ring oscillator design itself is correct and does run continuously when driven right; it's
      specifically the *live* path that kills it after one pulse.

      **Found and fixed.** `replace_region` in `crates/core/src/plot/watch.rs` (the function `/load -c`
      actually uses, via `paste_watched_schematic`) sets blocks with no updates at all and explicitly drops
      pending ticks — its own doc comment says exactly this. `start_redpiler()` runs immediately after, so
      a self-oscillating loop never gets the pending scheduled tick it needs to bootstrap.
      `mchprs_headless`'s `update_all()` (a real `mchprs_redstone::update()` call over every position)
      before compiling is exactly the thing `/load -c` was missing. Added the same kind of pass — iterate
      every block in the newly-placed region, call `mchprs_redstone::update()` — right before
      `start_redpiler()` in `paste_watched_schematic()`.

      **Verified, in order:** (1) rebuilt, restarted, re-checked the same 3 oscillator positions from the
      finding above — now genuinely toggling live. (2) Ran the real core end to end on a fresh
      `/load -c` + `/lever`-driven run: `done=true`, `code=755224`, exactly the RFC 4226 value for
      counter 0, read directly off the live circuit. **The live demo works.** See README's Status section,
      item 6, for the full writeup.
   - A completely fresh end-to-end run (no resumes/reconnects in its history) was tried as part of the final
     verification above and worked cleanly.

## Smaller loose ends

- `bot/shift.json` / `bot/pins.txt` currently hold the **v2 (optimized)** build's values. If testing the
  original (pre-optimization) build again for any reason, regenerate both — they are build-specific, not
  interchangeable between `main.v` revisions.
- The bit-serial datapath rewrite (README's "deliberately not attempted" optimization) is now much lower
  priority — Redpiler alone got this build to ~2.4s/code, which is fast enough that the architecture-level
  rewrite's main justification (shrinking the interpreted-mode wall-clock time) has mostly evaporated. Still
  on the table if a smaller physical footprint ever matters for its own sake.
- `mchprs_fork/` and `mchprs_fork_data/` are both gitignored (consistent with `mchprs/`, `MineRTL/`,
  `mchprs_data/`) — if either is ever re-cloned/recreated:
  - Reapply the wire-on-wire fix to `mchprs_fork/crates/redpiler/src/passes/frontend/input_search.rs`
    (identical diff to the one already applied to `mchprs/`, see README) — it does not carry over from a
    fresh clone.
  - Reapply the two live-tick-path fixes to `mchprs_fork/crates/core/src/plot/mod.rs` (see README's Status
    section for what/why): the deferred `redpiler.flush()` (move it out of the per-batch hot path into the
    existing `time_since_last_world_send > world_send_rate` block, alongside `world.flush_block_changes()`),
    and the `max_batch_size` zero-elapsed-time clamp (`last_nspt.max(Duration::from_nanos(1))` before
    dividing). Also doesn't carry over from a fresh clone. A temporary `[DEBUG update]` eprintln! was added
    to the same function during this investigation (calls/s, ticks_requested/s, `last_nspt`, batch sizes) —
    useful for future debugging, remove it once no longer needed.
  - **Reapply the actual live-demo fix** to `mchprs_fork/crates/core/src/plot/watch.rs`'s
    `paste_watched_schematic()`: right before the `if let Some(options) = compile_options { ... }` block
    calls `self.start_redpiler(options)`, add a loop over every block position in the newly-pasted region
    (`first_pos` + `0..cb.size_x/y/z`) calling `mchprs_redstone::update(self.world.get_block(pos), &mut
    self.world, pos)`. Without this, `/load -c` never finishes on any build containing a self-oscillating
    clock — see README's Status section, item 6, for the full why. This is the one fix in this whole list
    that actually matters for correctness, not just speed; don't skip it on a fresh clone.
  - The headless binary needs a Docker-based build, because the project's own `.cargo/config.toml` pins
    `linker = "clang"`, which this environment's WSL install didn't have by default; the Docker route
    (plain `rust:alpine`, no custom linker) sidesteps that entirely. The Dockerfile is kept at the repo root
    (`Dockerfile.mchprs_headless`, tracked — since `mchprs_fork/` is wholly gitignored, a copy *inside* it
    would never actually get committed):
    `DOCKER_BUILDKIT=1 docker build -f Dockerfile.mchprs_headless --target export -o headless_bin mchprs_fork/`
  - If a previous build's binary is still running (e.g. a long headless test in progress), exporting to the
    same `headless_bin/` directory will fail with a Windows file-lock error ("Access is denied") — export
    to a fresh directory (`headless_bin_v2`, etc.) instead of waiting, then swap once free.
- `headless_bin*/mchprs_headless` binaries are gitignored (compiled Linux/musl binaries don't belong in the
  repo) — rebuild with the command above whenever needed.
- The live server's debug logging env var is `MCHPRS_LOG` (e.g. `MCHPRS_LOG=mchprs_redpiler=debug`), not
  `RUST_LOG` — the latter is silently ignored (see `mchprs_fork/src/main.rs`'s logging setup). Needed for
  `/redpiler inspect`'s output, which lands in the *server's* stdout via `tracing::debug!`, not in the
  requesting player's chat.
- The MineRTL build artifacts needed to locate internal signal positions (`netlist.json.gz`,
  `component_layout.json.gz`) aren't committed anywhere — they're only in `~/minertl_build/totp_artifacts/`
  inside WSL from when the build was last run. Re-run `synth.sh` if that's gone; the scripts in this doc's
  item 5 above expect that directory layout.
- Any `mineflayer.createBot(...)` driving the live server for more than ~30s under load should pass
  `checkTimeoutInterval: 120000` (or similar) in its options — minecraft-protocol's default keepalive
  timeout is 30 seconds (`node_modules/minecraft-protocol/src/client/keepalive.js`), and command
  round-trips can occasionally run long enough under a busy plot to trip it, dropping the connection with
  `client.emit('error', ...)` + `client.end('keepAliveError')`. All the `bot/*.js` scripts written during
  this investigation that connect for any length of time already set this; copy the pattern for new ones.
- Reading all 20 `code[i]` lamps one at a time (`bot/totp_resume_read.js`'s pattern: fly to each position,
  `//pos1`/`//pos2`/`//count`) takes several minutes of real wall-clock time under load, since each bit is
  its own full WorldEdit round trip. Fine for one-off verification; for anything more interactive (a
  live demo someone actually watches), batch the reads — e.g. one `//count` over a selection spanning all
  20 lamp positions at once, or inspect several node positions per command via `/redpiler inspect` if that
  ever grows multi-target support.
