# Vendored third-party code

## jsQR 1.4.0

A pure-JavaScript QR decoder, a port of Google's ZXing. Apache-2.0, see
`jsQR.LICENSE`. Source: https://github.com/cozmo/jsQR

Vendored rather than loaded from a CDN because the published page runs under a
strict CSP that blocks external script hosts — a same-origin copy is fine.

It is here because `BarcodeDetector`, the browser's own barcode API, only
exists where the OS provides a barcode backend: Android, macOS and ChromeOS.
Chrome on **Windows and Linux has never shipped it**, and neither has Firefox
or Safari anywhere. Without this file, scanning would work on a phone and
nowhere else.

The page still prefers `BarcodeDetector` when it exists (it is native and
faster) and only fetches this bundle as a fallback, so most phone users never
download it.
