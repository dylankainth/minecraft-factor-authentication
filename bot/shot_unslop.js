const { chromium } = require('playwright');
const log = [];
const say = (...a) => log.push(a.join(' '));
(async () => {
  const b = await chromium.launch({ args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1200, height: 1000 }, colorScheme: 'dark' });
  p.on('pageerror', e => say('PAGEERROR:', e.message));
  await p.goto(process.env.URL, { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(4000);

  // drive through the DOM: actionability waits never settle on this page
  await p.$eval('#counter-mode', e => { e.value = '0'; e.dispatchEvent(new Event('change')); });
  await p.waitForTimeout(600);

  say('sections    :', (await p.$$eval('section.panel h2', e => e.map(h => h.textContent.trim()))).join(' / '));
  say('steps       :', (await p.$$('.step')).length, '| pipe rows:', (await p.$$('.pipe-row')).length);
  say('code        :', await p.$eval('#meta-code', e => e.textContent));
  say('clock       :', await p.$eval('#teach-counter', e => e.textContent));

  const before = await p.$eval('#teach-digest', e => e.textContent);
  await p.$eval('#teach-input', e => { e.value = 'minecraftt'; e.dispatchEvent(new Event('input')); });
  await p.waitForTimeout(200);
  const after = await p.$eval('#teach-digest', e => e.textContent);
  say('hash demo   :', before.slice(0, 10), '->', after.slice(0, 10), '| changed:', before !== after);
  say('avalanche   :', await p.$eval('#teach-bits', e => e.textContent),
      '| lit digits:', await p.$$eval('#teach-digest b', e => e.length));
  say('bytes       :', (await p.$$('#teach-bytes span')).length,
      '| picked:', (await p.$$('#teach-bytes span.picked')).length,
      '| offset:', (await p.$$('#teach-bytes span.offset')).length);
  say('truncation  :', await p.$eval('#teach-trunc', e => e.textContent));

  try {
    await p.waitForFunction(() => document.querySelectorAll('.diagram svg').length === 2,
                            { timeout: 150000, polling: 1000 });
    say('diagrams    : both rendered');
  } catch {
    say('diagrams    :', await p.$$eval('.diagram svg', e => e.length) + ' of 2');
  }
  say('errors      :', log.some(l => l.startsWith('PAGEERROR')) ? 'YES' : 'none');
  await b.close();
  require('fs').writeFileSync('/out/teach.log', log.join('\n'));
})();
