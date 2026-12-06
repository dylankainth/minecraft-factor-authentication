const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1440, height: 1000 }, colorScheme: 'dark' });
  const errs = [];
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  await p.goto(process.env.URL, { waitUntil: 'load' });
  await p.waitForTimeout(6000);
  // pin to the RFC vector so the wall must read 755224
  await p.selectOption('#counter-mode', '0');
  await p.waitForTimeout(600);
  console.log('code:', await p.$eval('#meta-code', e => e.textContent));
  const el = await p.waitForSelector('.viewer', { timeout: 20000 });
  await el.scrollIntoViewIfNeeded();
  await p.$eval('[data-view="wall"]', e => e.click());
  await p.waitForTimeout(1200);
  await el.screenshot({ path: '/out/view.wall755224.png' });
  await p.$eval('[data-view="iso"]', e => e.click());
  await p.waitForTimeout(1200);
  await el.screenshot({ path: '/out/view.iso.png' });
  console.log('errors:', errs.slice(0, 3));
  await b.close();
})();
