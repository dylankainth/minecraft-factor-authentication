const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--no-sandbox'] });
  const p = await b.newPage({ viewport: { width: 1100, height: 1100 }, colorScheme: 'dark' });
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.goto(process.env.URL + '_diagram_probe.html', { waitUntil: 'load' });
  try { await p.waitForFunction(() => document.body.dataset.done === 'yes', { timeout: 60000, polling: 300 }); }
  catch { console.log('render did not finish'); }
  const info = await p.evaluate(() => {
    const svg = document.querySelector('.diagram svg');
    if (!svg) return null;
    const labels = [...svg.querySelectorAll('.nodeLabel, .cluster-label')].map(t => t.textContent.trim());
    const r = svg.getBoundingClientRect();
    return { size: [Math.round(r.width), Math.round(r.height)], labels: [...new Set(labels)] };
  });
  console.log('svg   :', info ? info.size.join(' × ') : 'none');
  console.log('labels:', info ? info.labels.join(' · ') : 'n/a');
  console.log('errors:', errs.slice(0, 2));
  const fig = await p.$('.diagram');
  if (fig) await fig.screenshot({ path: '/out/diagram.png' });
  await b.close();
})();
