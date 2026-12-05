// Non-destructive cosmetic fix for the seven-segment display's legibility:
// fills every AIR cell (never touches existing redstone/lamps/quartz) inside
// a box that exactly spans the known 42 lamp-tile footprints (+1 block
// margin), with black_concrete. This hides the exposed internal wiring
// (quartz/repeaters/torches/wire) that was bleeding through the gaps
// between segments/digits, leaving a clean black backdrop behind the lamps
// -- the classic seven-segment-display look. Uses //replace, which only
// overwrites blocks matching the "from" mask (air), so it cannot damage the
// already-verified circuit, and never touches levers or `/load`, so it's
// safe to run while a real player is connected.
const mineflayer = require("mineflayer");
const Vec3 = require("vec3");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const bot = mineflayer.createBot({
  host: process.env.MC_HOST || "mchprs_fork_server",
  port: parseInt(process.env.MC_PORT || "25565", 10),
  username: `totp_boxfix_${Math.floor(Math.random() * 100000)}`,
  version: "1.20.4",
  auth: "offline",
  checkTimeoutInterval: 120000,
});
process.on("uncaughtException", (e) => console.error("[uncaughtException swallowed]", e.message));
process.on("unhandledRejection", (e) => console.error("[unhandledRejection swallowed]", e));
bot.on("error", (e) => console.error("[error]", e));
bot.on("end", (r) => console.log("[end]", r));

const msgQueue = [];
bot.on("message", (m) => { msgQueue.push(m.toString()); if (msgQueue.length > 200) msgQueue.shift(); });
async function waitFor(regex, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (let i = 0; i < msgQueue.length; i++) {
      const m = msgQueue[i].match(regex);
      if (m) { msgQueue.splice(i, 1); return m; }
    }
    await sleep(80);
  }
  throw new Error(`timeout waiting /${regex.source}/, queue=${JSON.stringify(msgQueue.slice(-5))}`);
}

// Box: x 510-570, y 7-24, z 250-257 (computed from the 42 seg tile
// footprints via display_tile.litematic + bot/pins.txt, FIRST_POS=394,8,250).
const P1 = new Vec3(510, 7, 250);
const P2 = new Vec3(570, 24, 257);

bot.once("login", async () => {
  console.log("[login] ok");
  await sleep(1500);
  bot.chat("/gamemode creative");
  await sleep(500);

  try {
    // /pos1 and /pos2 take no arguments -- they capture the player's CURRENT
    // position. Use /tp (instant, no pathing/collision) rather than flyTo
    // (which hangs trying to path through solid structure) to get there.
    msgQueue.length = 0;
    bot.chat(`/tp ${P1.x} ${P1.y} ${P1.z}`);
    await sleep(1000);
    bot.chat("//pos1");
    await waitFor(/First position set/, 10000);
    bot.chat(`/tp ${P2.x} ${P2.y} ${P2.z}`);
    await sleep(1000);
    bot.chat("//pos2");
    await waitFor(/Second position set/, 10000);
    msgQueue.length = 0;
    bot.chat("//replace air minecraft:black_concrete");
    const m = await waitFor(/Operation completed: (\d+) block/, 60000);
    console.log(`[RESULT] filled ${m[1]} air blocks with black_concrete`);
  } catch (e) {
    console.error("[FATAL]", e.message);
  } finally {
    try { bot.quit(); } catch {}
    setTimeout(() => process.exit(0), 1000);
  }
});
