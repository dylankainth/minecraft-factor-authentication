/* Reading a TOTP secret from a QR code.
 *
 * Two decoders, in order of preference:
 *
 *   1. BarcodeDetector, the browser's own. Native and fast, but it only
 *      exists where the OS provides a barcode backend: Android, macOS and
 *      ChromeOS. Chrome on Windows and Linux has never shipped it, and
 *      neither has Firefox or Safari.
 *   2. jsQR, vendored under vendor/. Pure JavaScript, works everywhere, and
 *      loaded lazily so phone users who have the native API never fetch it.
 *
 * It is vendored rather than pulled from a CDN because the published page runs
 * under a CSP that blocks external script hosts; a same-origin copy is fine.
 *
 * Nothing leaves the machine: the camera frames are read into a canvas in the
 * page and discarded, and the secret is handled exactly like a typed one.
 */
"use strict";

export function detectorAvailable() {
  return typeof window !== "undefined" && "BarcodeDetector" in window;
}

/* jsQR is a UMD bundle, so it is injected as a script rather than imported,
   and only the first time something actually needs to decode. */
let jsqrPromise = null;
function loadJsQR() {
  if (window.jsQR) return Promise.resolve(window.jsQR);
  if (jsqrPromise) return jsqrPromise;
  jsqrPromise = new Promise((resolve, reject) => {
    const el = document.createElement("script");
    el.src = "./vendor/jsQR.js";
    el.onload = () => window.jsQR
      ? resolve(window.jsQR)
      : reject(new Error("the QR decoder loaded but exposed nothing"));
    el.onerror = () => reject(new Error("the QR decoder could not be loaded"));
    document.head.appendChild(el);
  });
  return jsqrPromise;
}

/** True when either decoder can be used — which is everywhere, now. */
export function canDecode() {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

const scratch = { canvas: null, ctx: null };
function framePixels(source, width, height) {
  if (!scratch.canvas) {
    scratch.canvas = document.createElement("canvas");
    scratch.ctx = scratch.canvas.getContext("2d", { willReadFrequently: true });
  }
  scratch.canvas.width = width;
  scratch.canvas.height = height;
  scratch.ctx.drawImage(source, 0, 0, width, height);
  return scratch.ctx.getImageData(0, 0, width, height);
}

async function decodeWithJsQR(source, width, height) {
  const jsQR = await loadJsQR();
  const px = framePixels(source, width, height);
  // "attemptBoth" also tries the inverted image, which catches codes printed
  // light-on-dark — common in dark-mode screenshots.
  const found = jsQR(px.data, px.width, px.height, { inversionAttempts: "attemptBoth" });
  return found ? found.data : null;
}

async function makeDetector() {
  if (!detectorAvailable()) throw new Error("no BarcodeDetector");
  // Some builds expose the constructor but support no formats.
  const formats = await window.BarcodeDetector.getSupportedFormats?.() ?? ["qr_code"];
  if (!formats.includes("qr_code")) throw new Error("this browser cannot read QR codes");
  return new window.BarcodeDetector({ formats: ["qr_code"] });
}

/** Decode the first QR code in an image file or blob. */
export async function scanImage(fileOrBlob) {
  const bitmap = await createImageBitmap(fileOrBlob);
  try {
    if (detectorAvailable()) {
      try {
        const found = await (await makeDetector()).detect(bitmap);
        if (found.length) return found[0].rawValue;
      } catch {
        // fall through to jsQR rather than failing on a flaky native path
      }
    }
    return await decodeWithJsQR(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close?.();
  }
}

/**
 * Open the camera and poll frames until a QR code appears.
 * Returns { stop() } plus resolves onResult with the decoded text.
 */
export async function scanCamera(video, onResult, onError) {
  const detector = detectorAvailable() ? await makeDetector().catch(() => null) : null;
  if (!detector) await loadJsQR();          // fail before the camera light comes on
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: "environment", width: { ideal: 1280 } },
    audio: false,
  });
  video.srcObject = stream;
  video.setAttribute("playsinline", "");
  await video.play();

  let stopped = false;
  const stop = () => {
    stopped = true;
    for (const t of stream.getTracks()) t.stop();
    video.srcObject = null;
  };

  (async function loop() {
    while (!stopped) {
      try {
        let value = null;
        if (detector) {
          const found = await detector.detect(video);
          if (found.length) value = found[0].rawValue;
        } else if (video.videoWidth) {
          value = await decodeWithJsQR(video, video.videoWidth, video.videoHeight);
        }
        if (value) {
          stop();
          onResult(value);
          return;
        }
      } catch (err) {
        // A transient decode failure is normal while focusing; a persistent
        // one is not, so surface it rather than spinning silently.
        if (!stopped) onError?.(err);
      }
      await new Promise((r) => setTimeout(r, 180));
    }
  })();

  return { stop };
}

/**
 * Parse an otpauth:// URI into the fields this page cares about.
 * Returns null if the text is not an otpauth URI.
 * See https://github.com/google/google-authenticator/wiki/Key-Uri-Format
 */
export function parseOtpauth(text) {
  const raw = (text || "").trim();
  if (!/^otpauth:\/\//i.test(raw)) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const type = url.host.toLowerCase();              // totp or hotp
  const params = url.searchParams;
  const secret = (params.get("secret") || "").replace(/\s/g, "").toUpperCase();
  if (!secret) return null;

  // label is "Issuer:account" or just "account", percent-encoded
  const label = decodeURIComponent(url.pathname.replace(/^\//, ""));
  const [labelIssuer, labelAccount] = label.includes(":")
    ? [label.slice(0, label.indexOf(":")), label.slice(label.indexOf(":") + 1)]
    : ["", label];

  return {
    type,
    secret,
    issuer: params.get("issuer") || labelIssuer || "",
    account: (labelAccount || "").trim(),
    algorithm: (params.get("algorithm") || "SHA1").toUpperCase(),
    digits: Number(params.get("digits") || 6),
    period: Number(params.get("period") || 30),
    counter: params.get("counter") !== null ? Number(params.get("counter")) : null,
  };
}

/**
 * What this machine can actually do. The circuit is HMAC-SHA1, six digits, a
 * thirty second step, and none of that is configurable -- the key is a runtime
 * input but the algorithm is etched into the redstone. Say so rather than
 * silently computing a code the user's app will disagree with.
 */
export function unsupportedReasons(entry) {
  const out = [];
  if (entry.type === "hotp") out.push("this is a counter-based (HOTP) code, not time-based");
  if (entry.algorithm !== "SHA1") out.push(`it uses ${entry.algorithm}, and the circuit is wired for SHA-1`);
  if (entry.digits !== 6) out.push(`it wants ${entry.digits} digits, and the display has six`);
  if (entry.period !== 30) out.push(`its step is ${entry.period}s, and the circuit counts in 30s steps`);
  return out;
}
