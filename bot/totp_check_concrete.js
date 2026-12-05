// Direct, authoritative check: how many black_concrete blocks actually exist
// in the fill box on the LIVE server right now, using safe margin corners
// (not the problematic bottom row) for the WorldEdit selection.
const mineflayer = require("mineflayer");
const Vec3 = require("vec3");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const bot = mineflayer.createBot({
  host: process.env.MC_HOST || "mchprs_fork_server",
  port: parseInt(process.env.MC_PORT || "25565", 10),
  username: `totp_checkconc_${Math.floor(Math.random() * 100000)}`,
  version: "1.20.4",
  auth: "offline",
  checkTimeoutInterval: 120000,
});
process.on("uncaughtException", (e) => console.error("[uncaughtException swallowed]", e.message));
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
  throw new Error(`timeout waiting /${isRegex ? matcher.source : "<predicate>"}/`);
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
async function setPos(label, cmd, pos, attempt = 0) {
  try {
    await ensureNear(pos);
    await sleep(300);
    const match = tolerantPosMatcher(label, pos);
    if (!msgQueue.some((m) => match(m))) bot.chat(cmd);
    await waitFor(match, 12000);
  } catch (e) {
    if (attempt >= 8) throw e;
    console.log(`[retry ${attempt}] ${label} @ ${pos}: ${e.message}`);
    await sleep(800);
    return setPos(label, cmd, pos, attempt + 1);
  }
}
async function countBox(p1, p2, pattern) {
  msgQueue.length = 0;
  await setPos("First position", "//pos1", p1);
  await setPos("Second position", "//pos2", p2);
  for (let i = msgQueue.length - 1; i >= 0; i--) {
    if (/Counted \d+ block/.test(msgQueue[i])) msgQueue.splice(i, 1);
  }
  bot.chat(`//count ${pattern}`);
  const m = await waitFor(/Counted (\d+) block/, 12000);
  return parseInt(m[1], 10);
}

bot.once("login", async () => {
  console.log("[login] ok");
  await sleep(1500);
  bot.chat("/gamemode creative");
  await sleep(500);

  try {
    // Full fill box, using safe corner margins slightly outside it.
    const p1 = new Vec3(505, 20, 195);
    const p2 = new Vec3(575, 30, 210);
    console.log(`[info] box ${p1}..${p2}`);
    const concrete = await countBox(p1, p2, "minecraft:black_concrete");
    console.log(`[check] black_concrete in wide box = ${concrete}`);
    const lamps = await countBox(p1, p2, "minecraft:redstone_lamp");
    console.log(`[check] redstone_lamp in wide box = ${lamps}`);
    const air = await countBox(p1, p2, "minecraft:air");
    console.log(`[check] air in wide box = ${air}`);
  } catch (e) {
    console.error("[FATAL]", e.message);
  } finally {
    try { bot.quit(); } catch {}
    setTimeout(() => process.exit(0), 1000);
  }
});
