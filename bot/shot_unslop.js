const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1600, height: 1100 }, colorScheme: 'light' });
  await p.goto(process.env.URL + '_white.html', { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => document.getElementById('viewer-stats').textContent !== 'loading',
                          { timeout: 120000, polling: 500 });
  // hide the page chrome so only the machine is in frame
  await p.evaluate(() => {
    for (const sel of ['.overlay-controls', '.overlay-views', '.overlay-readout']) {
      const el = document.querySelector(sel); if (el) el.style.display = 'none';
    }
    const v = document.querySelector('.viewer');
    v.style.border = 'none'; v.style.borderRadius = '0';
    v.scrollIntoView({ block: 'center' });
  });
  await p.waitForTimeout(25000);
  await (await p.$('#viewer-canvas')).screenshot({ path: '/out/machine-white-iso.png', timeout: 120000 });
  console.log('iso captured');
  // and one looking straight at the lamp wall
  await p.evaluate(() => document.querySelector('.iconbtn[data-view="wall"]')?.click());
  await p.waitForTimeout(25000);
  await (await p.$('#viewer-canvas')).screenshot({ path: '/out/machine-white-wall.png', timeout: 120000 });
  console.log('wall captured');
  await b.close();
})();
