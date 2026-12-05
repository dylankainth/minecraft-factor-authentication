// Read-only seven-segment digit readout against an already-loaded, already
// -driven totp_core (no /load, no /lever -- never touches inputs, so it's
// safe to run while a real player is connected and watching the same build).
// Reuses the tolerant position-match + always-flyTo logic from
// totp_timed_live_test.js, which fixed the message-crosstalk and gravity-
// drift bugs that totp_read_display_clean.js still has.
const mineflayer = require("mineflayer");
const Vec3 = require("vec3");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const FIRST_POS = new Vec3(
  parseInt(process.argv[2], 10),
  parseInt(process.argv[3], 10),
  parseInt(process.argv[4], 10)
);

const bot = mineflayer.createBot({
  host: process.env.MC_HOST || "mchprs_fork_server",
  port: parseInt(process.env.MC_PORT || "25565", 10),
  username: `totp_segread_${Math.floor(Math.random() * 100000)}`,
  version: "1.20.4",
  auth: "offline",
  checkTimeoutInterval: 120000,
});
process.on("uncaughtException", (e) => console.error("[uncaughtException swallowed]", e.message));
process.on("unhandledRejection", (e) => console.error("[unhandledRejection swallowed]", e));
bot.on("error", (e) => console.error("[error]", e));
bot.on("end", (r) => console.log("[end]", r));

const msgQueue = [];
bot.on("message", (m) => { msgQueue.push(m.toString()); if (msgQueue.length > 300) msgQueue.shift(); });

function tolerantPosMatcher(label, pos, tol = 3) {
  const re = new RegExp(`${label} set to \\((-?\\d+), (-?\\d+), (-?\\d+)\\)`);
  return (msg) => {
    const m = msg.match(re);
    if (!m) return null;
    const [x, y, z] = [parseInt(m[1]), parseInt(m[2]), parseInt(m[3])];
    if (Math.abs(x - pos.x) <= tol && Math.abs(y - pos.y) <= tol && Math.abs(z - pos.z) <= tol) return m;
    return null;
  };
}
async function waitFor(matcher, timeoutMs) {
  const isRegex = matcher instanceof RegExp;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (let i = 0; i < msgQueue.length; i++) {
      const m = isRegex ? msgQueue[i].match(matcher) : matcher(msgQueue[i]);
      if (m) { msgQueue.splice(i, 1); return m; }
    }
    await sleep(80);
  }
  throw new Error(`timeout waiting /${isRegex ? matcher.source : "<predicate>"}/, queue=${JSON.stringify(msgQueue.slice(-5))}`);
}

function loadPinsRaw() {
  const fs = require("fs");
  const path = require("path");
  const file = process.env.PINS_FILE || path.join(__dirname, "pins.txt");
  const pins = {};
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    const t = line.trim();
    if (!t) continue;
    const [name, x, y, z, nx, nz] = t.split(/\s+/);
    pins[name] = { x: parseInt(x, 10), y: parseInt(y, 10), z: parseInt(z, 10), nx: parseInt(nx, 10), nz: parseInt(nz, 10) };
  }
  return pins;
}
const pinsRaw = loadPinsRaw();
function outputPos(name) {
  const p = pinsRaw[name];
  const tileOffset = name.startsWith("seg") ? 1 : 0;
  return FIRST_POS.offset(p.x + p.nx + tileOffset, p.y + tileOffset, p.z + p.nz);
}

function distTo(pos) { return bot.entity.position.distanceTo(pos); }
async function ensureNear(pos) {
  if (distTo(pos) >= 3) {
    bot.chat(`/tp ${pos.x} ${pos.y} ${pos.z}`);
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && distTo(pos) >= 3) await sleep(150);
  }
  await Promise.race([
    bot.creative.flyTo(pos),
    sleep(4000).then(() => { throw new Error("flyTo stuck"); }),
  ]);
}
async function readLampOnce(pos, attempt) {
  if (attempt === 0) msgQueue.length = 0;
  await ensureNear(pos);
  await sleep(300);
  const firstMatch = tolerantPosMatcher("First position", pos);
  const secondMatch = tolerantPosMatcher("Second position", pos);
  if (!msgQueue.some((m) => firstMatch(m))) bot.chat("//pos1");
  await waitFor(firstMatch, 12000);
  if (!msgQueue.some((m) => secondMatch(m))) {
    await sleep(150);
    bot.chat("//pos2");
  }
  await waitFor(secondMatch, 12000);
  for (let i = msgQueue.length - 1; i >= 0; i--) {
    if (/Counted \d+ block/.test(msgQueue[i])) msgQueue.splice(i, 1);
  }
  bot.chat("//count minecraft:redstone_lamp");
  const m = await waitFor(/Counted (\d+) block/, 12000);
  return parseInt(m[1], 10) === 0;
}
async function readLamp(pos, name) {
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      return await readLampOnce(pos, attempt);
    } catch (e) {
      console.log(`[retry ${attempt}] ${name} @ ${pos}: ${e.message}`);
      await sleep(800);
    }
  }
  throw new Error(`gave up on ${name}`);
}

const DIGIT_FROM_SEG = {
  // MIRRORED seven-segment patterns. Port segN is the Nth column FROM
  // THE LEFT and its glyph is mirrored left<->right (b<->f, c<->e) --
  // see main.v's mirror_seg comment: the viewer faces +z, and facing
  // south puts east (+x) on your left, so higher x draws further left.
  // Generated from mirror(seven_seg(d)); do not hand-edit.
  "1111110": 0, "0000110": 1, "1011011": 2, "1001111": 3, "0100111": 4,
  "1101101": 5, "1111101": 6, "1000110": 7, "1111111": 8, "1101111": 9,
};

bot.once("login", async () => {
  console.log("[login] ok");
  await sleep(1500);
  bot.chat("/gamemode creative");
  await sleep(500);

  const watchdog = setTimeout(() => {
    console.log("[WATCHDOG] giving up after 10 minutes");
    process.exit(2);
  }, 10 * 60 * 1000);

  try {
    let display = "";
    for (let digit = 0; digit <= 5; digit++) {  // seg0 = leftmost = MSB
      let segBits = "";
      for (let s = 6; s >= 0; s--) {
        const lit = await readLamp(outputPos(`seg${digit}[${s}]`), `seg${digit}[${s}]`);
        segBits += lit ? "1" : "0";
      }
      const d = DIGIT_FROM_SEG[segBits];
      console.log(`[digit] seg${digit} bits=${segBits} -> digit=${d}`);
      display += d === undefined ? "?" : String(d);
    }
    console.log(`[RESULT] display=${display}`);
  } catch (e) {
    console.error("[FATAL]", e.message);
  } finally {
    clearTimeout(watchdog);
    try { bot.quit(); } catch {}
    setTimeout(() => process.exit(0), 1000);
  }
});
