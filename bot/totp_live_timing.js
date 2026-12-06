// Measures the REAL in-game time for one code, with zero polling.
//
// Every previous attempt at a live timing number was worthless: either a
// blind fixed sleep (totp_live_nopoll.js waits 320s and then reads once, so
// it can only ever report "<=320s"), or WorldEdit //count polling, which
// starves the tick loop and produced phantom 45-minute runs.
//
// This uses the fork's PROBE mechanism instead: the server.json declares a
// probe triggered on `done`'s rising edge, so the SERVER prints a chat line
// the instant the circuit finishes. t0 = the moment `start` is driven high,
// t1 = that chat line arriving. No commands at all in between.
const mineflayer = require("mineflayer");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const COUNTER = parseInt(process.argv[2] || "0", 10);
const RTPS = process.argv[3] || "100000";
const TIMEOUT_S = parseInt(process.argv[4] || "600", 10);

const bot = mineflayer.createBot({
  host: process.env.MC_HOST || "mchprs_fork_server",
  port: parseInt(process.env.MC_PORT || "25565", 10),
  username: `totp_timing_${Math.floor(Math.random() * 100000)}`,
  version: "1.20.4",
  auth: "offline",
  checkTimeoutInterval: 120000,
});
bot.on("error", (e) => console.error("[error]", e));
bot.on("end", (r) => { console.log("[end]", r); process.exit(0); });
bot.on("message", (m) => console.log(`[msg] ${m.toString()}`));

function waitForChatMatch(regex, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      bot.removeListener("message", handler);
      reject(new Error(`timeout waiting for /${regex.source}/`));
    }, timeoutMs);
    function handler(m) {
      const match = m.toString().match(regex);
      if (match) { clearTimeout(timer); bot.removeListener("message", handler); resolve(match); }
    }
    bot.on("message", handler);
  });
}

bot.once("login", async () => {
  console.log("[login] ok");
  await sleep(1000);
  bot.chat("/gamemode creative");
  await sleep(500);
  bot.chat(`/rtps ${RTPS}`);
  await sleep(500);
  bot.chat("/tp 100 70 100");
  await sleep(500);

  console.log("[load] /load totp_core.litematic -c");
  const tLoad = Date.now();
  bot.chat("/load totp_core.litematic -c");
  const loadMsg = await waitForChatMatch(/Reloaded .* at (-?\d+), (-?\d+), (-?\d+)/, 300000);
  console.log(`[load] placed+compiled in ${((Date.now() - tLoad) / 1000).toFixed(1)}s at ${loadMsg[1]},${loadMsg[2]},${loadMsg[3]}`);
  await sleep(3000); // let redpiler settle

  // Same input order as the headless script: pulse rst, set counter, then
  // raise start. Compute begins at start's rising edge.
  console.log("[drive] rst pulse");
  bot.chat("/lever rst on");
  await sleep(1500);
  bot.chat("/lever rst off");
  await sleep(1500);

  console.log(`[drive] counter=${COUNTER}`);
  for (let i = 0; i < 32; i++) {
    if ((COUNTER >>> i) & 1) { bot.chat(`/lever counter[${i}] on`); await sleep(60); }
  }
  await sleep(1500);

  // Arm the listener BEFORE driving start, so a fast finish can't be missed.
  const probe = waitForChatMatch(/PROBE done=1 code=(\d+)/, TIMEOUT_S * 1000);
  console.log("[drive] start on -- clock starts now, ZERO further commands");
  const t0 = Date.now();
  bot.chat("/lever start on");

  try {
    const m = await probe;
    const elapsed = (Date.now() - t0) / 1000;
    console.log(`[RESULT] in-game compute time = ${elapsed.toFixed(2)} s (probe code snapshot=${m[1]})`);
  } catch (e) {
    console.log(`[RESULT] NO PROBE within ${TIMEOUT_S}s: ${e.message}`);
  }

  // Everything below runs AFTER the measurement, so it cannot perturb it.
  // Read the 20 code lamps once to tie this run's timing to a correct result.
  const Vec3 = require("vec3");
  const fs = require("fs");
  const path = require("path");
  const pins = {};
  for (const line of fs.readFileSync(path.join(__dirname, "pins.txt"), "utf8").split(String.fromCharCode(10))) {
    const t = line.trim();
    if (!t) continue;
    const [name, x, y, z, nx, nz] = t.split(/\s+/);
    pins[name] = { x: +x, y: +y, z: +z, nx: +nx, nz: +nz };
  }
  const firstPos = new Vec3(+loadMsg[1], +loadMsg[2], +loadMsg[3]);
  const outputPos = (n) => firstPos.offset(pins[n].x + pins[n].nx, pins[n].y, pins[n].z + pins[n].nz);
  async function countAt(pos, pattern, attempt = 0) {
    try {
      if (attempt > 0) { await bot.creative.flyTo(pos.offset(0, 3, 0)); await sleep(200); }
      await bot.creative.flyTo(pos);
      await sleep(250);
      bot.chat("//pos1");
      await waitForChatMatch(/First position set/, 10000);
      bot.chat("//pos2");
      await waitForChatMatch(/Second position set/, 10000);
      bot.chat(`//count ${pattern}`);
      const m = await waitForChatMatch(/Counted (\d+) block/, 15000);
      return parseInt(m[1], 10);
    } catch (e) {
      if (attempt >= 8) throw e;
      await sleep(1000);
      return countAt(pos, pattern, attempt + 1);
    }
  }
  let code = 0;
  for (let i = 0; i < 20; i++) {
    if ((await countAt(outputPos(`code[${i}]`), "minecraft:redstone_lamp")) === 0) code |= (1 << i);
  }
  console.log(`[VERIFY] code=${code}`);

  bot.chat("/rtps");
  await sleep(3000);
  bot.quit();
  setTimeout(() => process.exit(0), 1500);
});
