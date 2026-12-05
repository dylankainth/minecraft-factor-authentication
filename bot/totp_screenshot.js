// Connects a spectator bot near the display, starts prismarine-viewer's web
// server (same as totp_viewer.js), then drives a headless Chromium via
// Playwright to actually screenshot the rendered 3D view -- so we can see
// exactly what a real client sees instead of inferring from block-state
// reads, which the user correctly pointed out weren't settling the dispute.
const mineflayer = require("mineflayer");
const Vec3 = require("vec3");
const { mineflayer: prismarineViewer } = require("prismarine-viewer");
const { chromium } = require("playwright");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// v6 build (registered seg outputs): 262x295x627, so /load -c anchors it at
// plot_min + (PLOT_BLOCK_WIDTH - size)/2 = (381, 8, 198). Confirmed live.
// Derive these from bot/pins.txt if the build is ever re-synthesized:
//   world tile centre = FIRST_POS + anchor + (1,1); front lamp plane is z+0.
const FIRST_POS = new Vec3(381, 8, 198);
// Lit lamp faces span world x[512,568] y[10,22] at z=198. Note x barely
// moved between builds (MineRTL centres the pin targets) -- it was z that
// shifted, 250 -> 198, which is what stale hardcoded coords get wrong.
const TARGET = new Vec3(517, 16, 198);   // seg5+seg4 (should read '75')
// ~46 blocks back fits the full 56-wide display in a 1280x720 frame at the
// viewer's FOV; the old value (20 back) cropped the outer digits.
const VIEW_POS = new Vec3(517, 16, 160);

const bot = mineflayer.createBot({
  host: process.env.MC_HOST || "mchprs_fork_server",
  port: parseInt(process.env.MC_PORT || "25565", 10),
  username: `totp_shot_${Math.floor(Math.random() * 100000)}`,
  version: "1.20.4",
  auth: "offline",
  checkTimeoutInterval: 120000,
});
bot.on("message", (m) => console.log(`[msg] ${m.toString()}`));
bot.on("error", (e) => console.error("[error]", e));
bot.on("end", (r) => console.log("[end]", r));

bot.once("login", async () => {
  console.log("[login] ok");
  await sleep(1500);
  bot.chat("/gamemode spectator");
  await sleep(1000);
  // /tp first (instant, no pathing/collision -- flyTo alone can hang
  // indefinitely trying to path through/near the dense structure, confirmed
  // repeatedly earlier this session), then a short flyTo just to let the
  // no-fall/no-clip stabilization kick in, with a hard timeout race.
  bot.chat(`/tp ${VIEW_POS.x} ${VIEW_POS.y} ${VIEW_POS.z}`);
  await sleep(1000);
  try {
    await Promise.race([
      bot.creative.flyTo(VIEW_POS),
      sleep(4000).then(() => { throw new Error("flyTo stuck"); }),
    ]);
  } catch (e) {
    console.log(`[warn] ${e.message}, continuing from /tp position`);
  }
  await bot.lookAt(TARGET, true);
  console.log(`[pos] ${bot.entity.position} yaw=${bot.entity.yaw} pitch=${bot.entity.pitch}`);

  const port = 3007;
  prismarineViewer(bot, { port, firstPerson: true, viewDistance: 6 });
  console.log(`[viewer] started on port ${port}`);

  // Give the viewer time to load chunks and render.
  await sleep(8000);

  console.log("[chromium] launching...");
  const browser = await chromium.launch({
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--use-gl=swiftshader", "--enable-unsafe-swiftshader"],
  });
  console.log("[chromium] launched, opening page...");
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on("console", (msg) => console.log(`[page console] ${msg.text()}`));
  page.on("pageerror", (err) => console.log(`[page error] ${err}`));
  await page.goto(`http://localhost:${port}`, { timeout: 20000 });
  console.log("[chromium] page loaded, waiting for render...");
  for (let i = 0; i < 6; i++) {
    await sleep(5000);
    console.log(`[chromium] waited ${(i + 1) * 5}s`);
  }
  const outPath = process.env.SCREENSHOT_PATH || "/app/screenshot.png";
  await page.screenshot({ path: outPath });
  await browser.close();
  console.log(`[RESULT] saved ${outPath}`);

  try { bot.quit(); } catch {}
  setTimeout(() => process.exit(0), 1000);
});
