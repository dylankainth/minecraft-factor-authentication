const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--no-sandbox'] });
  const p = await b.newPage({ viewport: { width: 980, height: 900 }, colorScheme: 'dark' });
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(process.env.URL + '#fn-minertl', { waitUntil: 'domcontentloaded' });
  await p.waitForTimeout(2000);
  const out = await p.evaluate(() => {
    const note = document.getElementById('fn-minertl');
    const strong = note.querySelector('strong');
    return {
      targeted: note.matches(':target'),
      strongColor: getComputedStyle(strong).color,
      noteColor: getComputedStyle(note).color,
      markers: [...document.querySelectorAll('.fnref')].map(a =>
        a.textContent + '->' + a.getAttribute('href') + (document.querySelector(a.getAttribute('href')) ? ' ok' : ' BROKEN')),
    };
  });
  console.log(JSON.stringify(out, null, 1));
  console.log('errors:', errs.slice(0, 2));
  await b.close();
})();
