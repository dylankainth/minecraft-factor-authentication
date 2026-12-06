const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1440, height: 1000 }, colorScheme: 'dark' });
  const errs = [];
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  await p.goto(process.env.URL, { waitUntil: 'load' });
  await p.waitForTimeout(10000);
  await p.selectOption('#counter-mode', '0');
  await p.waitForTimeout(800);
  console.log('readout:', await p.$eval('#meta-code', e => e.textContent));
  console.log('machine:', await p.$eval('#viewer-stats', e => e.textContent));
  console.log('detail :', await p.$eval('#detail-stats', e => e.textContent));
  const d = await p.waitForSelector('#detail-canvas', { timeout: 20000 });
  const panel = (await p.$$('.viewer'))[1];
  await panel.scrollIntoViewIfNeeded();
  await p.waitForTimeout(600);
  for (const v of ['iso', 'front', 'behind']) {
    await p.$eval(`[data-detail="${v}"]`, e => e.click());
    await p.waitForTimeout(900);
    await panel.screenshot({ path: `/out/detail.${v}.png` });
  }
  console.log('errors :', errs.slice(0, 3));
  await b.close();
})();
