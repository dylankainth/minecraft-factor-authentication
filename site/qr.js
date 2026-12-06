/* Reading a TOTP secret from a QR code.
 *
 * Decoding uses the browser's built-in BarcodeDetector. There is no library
 * here because the page ships no third-party scripts, and a from-scratch QR
 * decoder (finder patterns, perspective unwarp, Reed-Solomon) is a lot of
 * code to get subtly wrong. BarcodeDetector is in Chrome, Edge and Android
 * browsers; Firefox and Safari do not have it, and those users get the
 * otpauth:// paste path instead, which needs no decoding at all.
 *
 * Nothing leaves the machine: the camera frames are read into a canvas in the
 * page and discarded, and the secret is handled exactly like a typed one.
 */
"use strict";

export function detectorAvailable() {
  return typeof window !== "undefined" && "BarcodeDetector" in window;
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
  const detector = await makeDetector();
  const bitmap = await createImageBitmap(fileOrBlob);
  try {
    const found = await detector.detect(bitmap);
    return found.length ? found[0].rawValue : null;
  } finally {
    bitmap.close?.();
  }
}

/**
 * Open the camera and poll frames until a QR code appears.
 * Returns { stop() } plus resolves onResult with the decoded text.
 */
export async function scanCamera(video, onResult, onError) {
  const detector = await makeDetector();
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
        const found = await detector.detect(video);
        if (found.length) {
          const value = found[0].rawValue;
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
