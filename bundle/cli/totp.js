#!/usr/bin/env node
// Drive the redstone TOTP machine and read its answer.
//
//   node totp.js                  # use the current wall-clock time step
//   node totp.js --counter 0      # use a fixed counter (RFC 4226 vector 0)
//   node totp.js --no-load        # skip /load, drive an already-loaded build
//
// The circuit has no idea what time it is -- redstone cannot know wall-clock
// time, and an in-world tick clock would be meaningless here because the plot
// runs at /rtps 100000. So the ONLY variable input is the 32-bit TOTP time
// step, floor(unix_time / 30), which this script computes and sets on 32 input
// levers. Everything else (the key) is baked into the circuit as the two
// precomputed HMAC states S_in/S_out.
//
// Completion is detected with a server-side PROBE on `done`'s rising edge, not
// by polling. Polling the output with WorldEdit //count starves the tick loop
// and is what produced this project's phantom 45-minute runs; a blind sleep can
// only ever prove an upper bound. See README.md "In-game runtime".

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const mineflayer = require("mineflayer");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The key baked into the committed build: the RFC 4226/6238 test key. Changing
// the key means changing S_in/S_out in main.v and re-synthesizing -- it is not
// a runtime input. This constant exists only so the CLI can tell you what the
// wall OUGHT to say.
const BAKED_KEY = Buffer.from("12345678901234567890", "ascii");
const PERIOD = 30;

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const opt = (name, dflt) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : dflt;
};

const FIXED_COUNTER = opt("--counter", null);
const DO_LOAD = !flag("--no-load");
const RTPS = opt("--rtps", "100000");
const TIMEOUT_S = parseInt(opt("--timeout", "600"), 10);

// Reference TOTP, so the CLI can state the expected answer independently of
// the circuit. Uses node's own HMAC -- deliberately a different implementation
// from the one the circuit was verified against (ref.py's from-scratch SHA-1),
// so agreement means something.
function hotp(key, counter, digits = 6) {
  const msg = Buffer.alloc(8);
  msg.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  msg.writeUInt32BE(counter >>> 0, 4);
  const h = crypto.createHmac("sha1", key).update(msg).digest();
  const off = h[19] & 0x0f;
  const bin = h.readUInt32BE(off) & 0x7fffffff;
  return bin % 10 ** digits;
}

function loadPins() {
  const pins = {};
  const file = path.join(__dirname, "pins.txt");
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const [name, x, y, z, nx, nz] = t.split(/\s+/);
    pins[name] = { x: +x, y: +y, z: +z, nx: +nx, nz: +nz };
  }
  return pins;
}

function waitForChat(bot, regex, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      bot.removeListener("message", handler);
      reject(new Error(`timed out waiting for /${regex.source}/`));
    }, timeoutMs);
    function handler(m) {
      const match = m.toString().match(regex);
      if (match) {
        clearTimeout(timer);
        bot.removeListener("message", handler);
        resolve(match);
      }
    }
    bot.on("message", handler);
  });
}

async function main() {
  const now = Math.floor(Date.now() / 1000);
  const counter = FIXED_COUNTER !== null ? parseInt(FIXED_COUNTER, 10) : Math.floor(now / PERIOD);
  const expected = hotp(BAKED_KEY, counter);
  const secondsLeft = FIXED_COUNTER !== null ? null : PERIOD - (now % PERIOD);

  console.log(`counter      ${counter}${FIXED_COUNTER !== null ? " (fixed)" : ` (floor(${now}/${PERIOD}))`}`);
  console.log(`expected     ${String(expected).padStart(6, "0")}`);
  if (secondsLeft !== null) {
    console.log(`valid for    ${secondsLeft}s more`);
    if (secondsLeft < 25) {
      console.log(
        `\n  NOTE: a code takes ~17-22s to compute in game, and this step has only ` +
        `${secondsLeft}s left.\n  It will likely have expired by the time the wall ` +
        `settles. That is a real property of\n  the machine, not a bug -- see README.md.\n`
      );
    }
  }

  const bot = mineflayer.createBot({
    host: process.env.MC_HOST || "localhost",
    port: parseInt(process.env.MC_PORT || "25565", 10),
    username: `totp_${Math.floor(Math.random() * 100000)}`,
    version: "1.20.4",
    auth: "offline",
    checkTimeoutInterval: 120000,
  });

  bot.on("error", (e) => {
    console.error("[error]", e.message);
    process.exit(1);
  });
  bot.on("end", (r) => {
    console.log(`[disconnected] ${r}`);
    process.exit(0);
  });
  if (flag("--verbose")) bot.on("message", (m) => console.log(`  | ${m.toString()}`));

  // 'spawn' never fires against MCHPRS -- it waits on an update_health packet
  // MCHPRS does not send. Use 'login'.
  bot.once("login", async () => {
    try {
      await sleep(1000);
      bot.chat("/gamemode creative");
      await sleep(500);
      bot.chat(`/rtps ${RTPS}`);
      await sleep(500);
      bot.chat("/tp 100 70 100");
      await sleep(500);

      if (DO_LOAD) {
        console.log("\nloading build (places ~46M blocks, then compiles Redpiler)...");
        const t = Date.now();
        bot.chat("/load totp_core.litematic -c");
        await waitForChat(bot, /Reloaded .* at (-?\d+), (-?\d+), (-?\d+)/, 300000);
        console.log(`loaded+compiled in ${((Date.now() - t) / 1000).toFixed(1)}s`);
        await sleep(3000);
      }

      // Reset, then set the counter bits, then start. `rst` alone forces the
      // FSM back to IDLE and it latches into LOAD1 again as soon as rst
      // releases, so this same sequence works for repeat runs.
      bot.chat("/lever rst on");
      await sleep(1500);
      bot.chat("/lever rst off");
      await sleep(1500);

      const pins = loadPins();
      let bitsSet = 0;
      for (let i = 0; i < 32; i++) {
        const want = (counter >>> i) & 1;
        if (!pins[`counter[${i}]`]) continue;
        // Levers default off after a fresh load, so only 1-bits need touching.
        if (want) {
          bot.chat(`/lever counter[${i}] on`);
          bitsSet++;
          await sleep(60);
        }
      }
      console.log(`counter set (${bitsSet} of 32 bits high)`);
      await sleep(1500);

      // Arm the probe listener BEFORE starting, so a fast finish can't be missed.
      const probe = waitForChat(bot, /PROBE done=1 code=(\d+)/, TIMEOUT_S * 1000);
      console.log("computing -- watch the seven-segment wall...");
      const t0 = Date.now();
      bot.chat("/lever start on");

      await probe;
      const elapsed = (Date.now() - t0) / 1000;
      console.log(`\ndone in ${elapsed.toFixed(1)}s`);
      console.log(`the wall should now read ${String(expected).padStart(6, "0")}`);
      console.log(
        "\n(The probe reports a code value too, but it is an ARTIFACT: a probe sees state\n" +
        " at the end of the tick its trigger changed in, before the output lamps' delays\n" +
        " have propagated. Read the wall, or use mchprs_headless, for the real value.)"
      );

      await sleep(500);
      bot.quit();
      setTimeout(() => process.exit(0), 1500);
    } catch (e) {
      console.error(`\nfailed: ${e.message}`);
      process.exit(1);
    }
  });
}

main();
