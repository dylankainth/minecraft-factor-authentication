# Redstone TOTP — runnable bundle

A working TOTP authenticator built out of Minecraft redstone. This bundle runs it on your machine and
lets you walk up to it with an ordinary Minecraft client.

```
docker compose up -d --build      # first run builds the server (~10 min)
docker compose run --rm cli       # loads the build, drives the clock, reads the answer
```

Then open Minecraft **1.20.4** → Multiplayer → Direct Connect → `localhost:25565`, fly to the machine,
and look at the six seven-segment displays.

## What you're actually running

Your Minecraft client is completely vanilla. The *server* is not: it's
[MCHPRS](https://github.com/MCHPR/MCHPRS) (via the [saucefishman
fork](https://github.com/saucefishman/MCHPRS)), a redstone-only server whose **Redpiler** compiles the
wiring into a graph and ticks it ~12,500× faster than vanilla.

That speedup isn't a nicety, it's the whole reason this is runnable. One 6-digit code costs ~262,000
redstone ticks. In vanilla, at 10 redstone ticks/second, that's **~7.3 hours per code**. Here it's
**~17–22 seconds**.

| | time per code |
|---|---|
| this bundle (MCHPRS + Redpiler, measured) | ~17–22 s |
| vanilla Minecraft at 10 rt/s | ~7.3 hours |

So there is no "download the world file and play" version of this. The circuit is correct redstone, but
it needs an engine that can actually tick it.

## What it computes

HMAC-SHA1 TOTP — the same algorithm your phone's authenticator app uses — 6 digits, 30-second period.
Verified bit-exact against all 10 RFC 4226 test vectors three independent ways: a from-scratch software
reference, Icarus Verilog simulation, and the real redstone engine.

**The key is baked in**, as the two precomputed HMAC states `S_in = compress(IV, key^ipad)` and
`S_out = compress(IV, key^opad)`. That's what lets the circuit run 2 SHA-1 compressions per code instead
of 4. It also means **you cannot change the key at runtime** — a new key means editing 10 constants in
`main.v` and re-synthesizing the whole build. The baked key here is the RFC test key
`12345678901234567890`.

The only runtime input is the 32-bit **time step**, `floor(unix_time / 30)`, set on 32 input levers.
Redstone cannot know wall-clock time, and an in-world tick clock would be meaningless at `/rtps 100000`,
so something outside has to inject it. That's what the CLI is for.

## The CLI

```
docker compose run --rm cli                    # current wall-clock time step
docker compose run --rm cli --counter 0        # RFC 4226 vector 0 -> 755224
docker compose run --rm cli --no-load          # build already loaded; just run it
docker compose run --rm cli --verbose          # echo all server chat
```

It prints the counter it chose, the code the wall *ought* to show (computed independently via node's own
HMAC, so agreement with the circuit means something), then drives the inputs and waits.

Completion is detected by a **server-side probe** on `done`'s rising edge — the server prints a chat line
the instant the circuit finishes. Nothing polls the plot while it computes. This matters: polling the
output with WorldEdit `//count` starves the tick loop and is what produced this project's phantom
"45 minutes and never finished" runs.

### A real limitation, stated plainly

A code takes ~17–22 s to compute against a 30-second window, so you get roughly 8 seconds of valid
display per period. If you start a run late in a step, the code will already have expired by the time
the wall settles. The CLI warns you when that's likely. `/rtps halfclock` is the untried lever for
making this faster.

## Driving it by hand

Everything the CLI does is a chat command you can type yourself:

```
/load totp_core.litematic -c      # paste the build and compile Redpiler
/lever rst on
/lever rst off                    # reset; FSM latches into LOAD1
/lever counter[3] on              # set time-step bits (bit 0 = LSB)
/lever start on                   # go
```

`/rtps` reports achieved throughput and what's limiting it. Note that its *self-reported* numbers have
been seen to vary wildly (7M–140M ticks/s across identical runs) — don't trust them; derive rates from a
known tick count over measured wall-clock.

## Contents

| path | what |
|---|---|
| `compose.yml` | server + one-shot CLI |
| `Dockerfile.server` | clones the MCHPRS fork at a pinned commit, applies `patches/`, builds |
| `patches/mchprs-live-tick-fixes.patch` | **not optional** — see below |
| `data/schems/totp_core.litematic` | the circuit: 263×292×600, 9,560 cells |
| `data/schems/totp_core.server.json` | lever names + the `done` probe |
| `cli/totp.js`, `cli/pins.txt` | the driver and its pin map |

### Why the patch is required

Without it, `/load -c` places blocks with **no block updates** and explicitly drops pending ticks, then
compiles Redpiler immediately. A self-oscillating clock needs a pending scheduled tick to bootstrap, so
the build's 246-block clock loop pulses exactly once during placement and then goes permanently dead —
the circuit sits at `LOAD1` forever while looking perfectly healthy. That bug cost two debugging sessions
to find. The patch adds the update pass `mchprs_headless` always did, plus two batch-sizing fixes.

The patch also leaves a `[DEBUG update]` line printing in the server log every second. That's expected
noise, not an error.

## Troubleshooting

**`No server file with levers is loaded`** — `/load` was used without `-c`, or `totp_core.server.json`
isn't next to the litematic. WorldEdit's `//load`/`//paste` paste blocks only, with no levers, probes or
clock.

**The build loads but nothing ever finishes** — you're almost certainly running an unpatched server. See
above.

**It got slower each time I loaded it** — measured and real: compute time climbed 17.0 → 27.4 → 44.6 s
across three back-to-back `/load -c` calls in one session, and a restart put it back to baseline.
`docker compose restart server` before timing anything.

**Nothing is at spawn** — the build is pasted on the plot floor and is 600 blocks deep; fly. `/load`
reports the anchor coordinates.
