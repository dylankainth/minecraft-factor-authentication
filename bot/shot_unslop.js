const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1440, height: 1000 }, colorScheme: 'dark' });
  const errs = [];
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  await p.goto(process.env.URL, { waitUntil: 'load' });
  await p.waitForTimeout(8000);
  await p.selectOption('#counter-mode', '0');

  console.log('native detector:', await p.evaluate(() => 'BarcodeDetector' in window));
  console.log('scan buttons   :', await p.$eval('#scan-btn', e => e.disabled ? 'disabled' : 'enabled'));

  const cases = [
    ['plain',       'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', '755224'],
    ['small',       'JBSWY3DPEHPK3PXP', null],
    ['big',         'MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43UOV3HO', null],
    ['lowecc',      'GEZDGNBVGY3TQOJQ', null],
    ['highecc',     'GEZDGNBVGY3TQOJQ', null],
    ['margin',      'GEZDGNBVGY3TQOJQ', null],
    ['inverted',    'GEZDGNBVGY3TQOJQ', null],
    ['unsupported', 'JBSWY3DPEHPK3PXP', null],
  ];
  let fails = 0;
  for (const [name, wantSecret, wantCode] of cases) {
    await p.setInputFiles('#qr-file', `/out/qr/${name}.png`);
    await p.waitForTimeout(900);
    const secret = await p.$eval('#secret', e => e.value);
    const msg = await p.$eval('#scanned', e => (e.hidden ? '(hidden)' : e.textContent));
    const warn = await p.$eval('#scanned', e => e.classList.contains('warn'));
    const code = await p.$eval('#meta-code', e => e.textContent);
    let ok = secret === wantSecret;
    if (wantCode) ok = ok && code === wantCode;
    if (name === 'unsupported') ok = ok && warn;
    if (!ok) fails++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name.padEnd(12)} secret=${secret.slice(0, 20).padEnd(20)} ${warn ? 'warn ' : '     '} ${msg.slice(0, 48)}`);
  }
  console.log(fails ? `${fails} FAILURES` : 'ALL QR IMAGE CASES PASS');
  console.log('errors:', errs.slice(0, 3));
  await b.close();
})();
