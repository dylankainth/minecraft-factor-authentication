const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1440, height: 1000 }, colorScheme: 'dark' });
  const errs = [];
  p.on('pageerror', e => errs.push('pageerror: ' + e.message));
  await p.goto(process.env.URL, { waitUntil: 'load' });
  await p.waitForTimeout(8000);

  console.log('detector :', await p.evaluate(() => 'BarcodeDetector' in window));
  console.log('scan btn :', await p.$eval('#scan-btn', e => e.disabled ? 'disabled' : 'enabled'));
  console.log('note     :', await p.$eval('#scan-note', e => e.textContent));

  // paste an otpauth URI into the secret field, the path that needs no decoder
  await p.selectOption('#counter-mode', '0');
  await p.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData('text', 'otpauth://totp/ACME%20Co:john@example.com?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=ACME%20Co');
    document.getElementById('secret').dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await p.waitForTimeout(600);
  console.log('secret   :', await p.$eval('#secret', e => e.value));
  console.log('format   :', await p.$eval('#format', e => e.value));
  console.log('scanned  :', await p.$eval('#scanned', e => e.hidden ? '(hidden)' : e.textContent));
  console.log('code     :', await p.$eval('#meta-code', e => e.textContent));

  // one the circuit cannot do
  await p.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData('text', 'otpauth://totp/X?secret=JBSWY3DPEHPK3PXP&algorithm=SHA256&digits=8');
    document.getElementById('secret').dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await p.waitForTimeout(400);
  console.log('warn     :', await p.$eval('#scanned', e => e.className + ' | ' + e.textContent.slice(0, 120)));
  console.log('errors   :', errs.slice(0, 3));
  await b.close();
})();
