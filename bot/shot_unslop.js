const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--no-sandbox'] });
  const p = await b.newPage({ viewport: { width: 1100, height: 1400 }, colorScheme: 'dark' });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(process.env.URL + '_probe.html', { waitUntil: 'load' });
  try { await p.waitForFunction(() => document.body.dataset.done === 'yes', { timeout: 60000, polling: 250 }); }
  catch { console.log('did not finish'); }
  const sizes = await p.$$eval('.diagram', f => f.map(x => {
    const svg = x.querySelector('svg'); if (!svg) return 'none';
    const vb = svg.viewBox.baseVal, r = svg.getBoundingClientRect();
    return `natural ${Math.round(vb.width)}×${Math.round(vb.height)} -> drawn ${Math.round(r.width)}×${Math.round(r.height)}`;
  }));
  sizes.forEach((s, i) => console.log(`diagram ${i + 1}:`, s));
  console.log('errors:', errs.slice(0, 2));
  await p.screenshot({ path: '/out/diagrams.png', fullPage: true });
  await b.close();
})();
