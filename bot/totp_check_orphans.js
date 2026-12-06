// Checks whether earlier pastes left orphaned blocks in front of the current
// build. /load -c clears the PREVIOUS paste's bounds, but that bookkeeping
// lives in the running server's schematic-watch state -- restart the server
// (which happened several times) and the old blocks are simply abandoned.
// Builds of different sizes anchor at different z, so an old display can end
// up standing in front of the new one and is what you actually see.
const mineflayer = require("mineflayer");
const Vec3 = require("vec3");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const bot = mineflayer.createBot({
  host: process.env.MC_HOST || "mchprs_fork_server",
  port: parseInt(process.env.MC_PORT || "25565", 10),
  username: `totp_orphan_${Math.floor(Math.random() * 100000)}`,
  version: "1.20.4",
  auth: "offline",
  checkTimeoutInterval: 120000,
});
process.on("uncaughtException", (e) => console.error("[uncaught]", e.message));
bot.on("error", (e) => console.error("[error]", e));
bot.on("end", (r) => console.log("[end]", r));

const q = [];
bot.on("message", (m) => { q.push(m.toString()); if (q.length > 200) q.shift(); });
async function waitFor(re, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    for (let i = 0; i < q.length; i++) { const m = q[i].match(re); if (m) { q.splice(i, 1); return m; } }
    await sleep(80);
  }
  throw new Error(`timeout /${re.source}/`);
}
async function countBox(p1, p2, pattern) {
  q.length = 0;
  bot.chat(`/tp ${p1.x} ${p1.y} ${p1.z}`); await sleep(700);
  bot.chat("//pos1"); await waitFor(/First position set/, 12000);
  bot.chat(`/tp ${p2.x} ${p2.y} ${p2.z}`); await sleep(700);
  bot.chat("//pos2"); await waitFor(/Second position set/, 12000);
  for (let i = q.length - 1; i >= 0; i--) if (/Counted \d+ block/.test(q[i])) q.splice(i, 1);
  bot.chat(`//count ${pattern}`);
  return parseInt((await waitFor(/Counted (\d+) block/, 20000))[1], 10);
}

bot.once("login", async () => {
  console.log("[login] ok");
  await sleep(1500);
  bot.chat("/gamemode creative"); await sleep(500);
  try {
    // Slab strictly IN FRONT of the current build (current first_pos.z = 212),
    // covering where the previous build's display sat (z = 198).
    const n = await countBox(new Vec3(380, 0, 190), new Vec3(645, 310, 211), "minecraft:redstone_lamp");
    console.log(`[orphan] redstone_lamp in z 190..211 (in front of current build) = ${n}`);
    const cur = await countBox(new Vec3(380, 0, 212), new Vec3(645, 310, 216), "minecraft:redstone_lamp");
    console.log(`[current] redstone_lamp in z 212..216 (current display plane) = ${cur}`);
  } catch (e) {
    console.error("[FATAL]", e.message);
  } finally {
    try { bot.quit(); } catch {}
    setTimeout(() => process.exit(0), 1000);
  }
});
