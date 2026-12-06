const { chromium } = require('playwright');
const log = [];
const say = (...a) => log.push(a.join(' '));
(async () => {
  const b = await chromium.launch({ args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1440, height: 1000 }, colorScheme: 'dark' });
  p.on('pageerror', e => say('PAGEERROR:', e.message));
  await p.goto(process.env.URL, { waitUntil: 'load' });
  await p.waitForTimeout(9000);
  await p.$eval('.viewer', v => v.scrollIntoView({ block: 'center' }));
  await p.waitForTimeout(700);

  const centre = async (sel) => p.$eval(sel, e => {
    const r = e.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  });

  // real mouse input, exactly what a user generates
  let [x, y] = await centre('#run-btn');
  await p.mouse.click(x, y);
  await p.waitForTimeout(1200);
  say('mouse start   :', await p.$eval('#run-btn', e => e.textContent), '|', await p.$eval('#sim-state', e => e.textContent));
  [x, y] = await centre('#run-btn');
  await p.mouse.click(x, y);
  const a = await p.$eval('#sim-state', e => e.textContent);
  await p.waitForTimeout(700);
  say('mouse stop    :', await p.$eval('#run-btn', e => e.textContent),
      '| held:', a === await p.$eval('#sim-state', e => e.textContent));
  [x, y] = await centre('#reset-btn');
  await p.mouse.click(x, y);
  say('mouse reset   :', await p.$eval('#sim-state', e => e.textContent));
  [x, y] = await centre('.iconbtn[data-view="wall"]');
  await p.mouse.click(x, y);
  say('mouse icon    : clicked lamp-wall view');
  // drag the slider
  [x, y] = await centre('#speed');
  await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + 30, y); await p.mouse.up();
  say('slider        :', await p.$eval('#speed-label', e => e.textContent));

  try { await (await p.$('.viewer')).screenshot({ path: '/out/controls.png', timeout: 10000 }); say('screenshot    : ok'); }
  catch { say('screenshot    : skipped'); }
  await b.close();
  require('fs').writeFileSync('/out/controls.log', log.join('\n'));
})();
