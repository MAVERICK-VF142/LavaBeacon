/**
 * Captures two client-side noise sources and periodically sends a
 * SHA-256 digest of each batch to the backend — never raw mouse
 * coordinates or raw timings. This is a mix-in source, not a secret
 * source: see the backend's entropyPool.js for why that's fine.
 */

const API_BASE = import.meta.env.VITE_API_BASE || "http://localhost:4000";

async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function samplesToBytes(numbers) {
  // Pack an array of arbitrary numbers into bytes via a Float64 view,
  // then only the digest of that buffer ever leaves the browser.
  const buf = new Float64Array(numbers);
  return new Uint8Array(buf.buffer);
}

async function postContribution(label, hex, onEvent) {
  try {
    const res = await fetch(`${API_BASE}/api/entropy/contribute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label, sampleHex: hex }),
    });
    if (res.ok) onEvent?.({ label, ok: true, at: Date.now() });
  } catch {
    onEvent?.({ label, ok: false, at: Date.now() });
  }
}

/**
 * Starts capturing. Returns a cleanup function.
 * onEvent(label) is called each time a batch is captured (for UI feedback).
 */
export function startClientEntropyCapture({ onEvent } = {}) {
  // --- Mouse jitter --------------------------------------------------
  let mouseBuf = [];
  let lastMouseT = performance.now();

  function onMouseMove(e) {
    const t = performance.now();
    const dt = t - lastMouseT;
    lastMouseT = t;
    // Sub-pixel timing + position deltas carry human/OS/browser noise
    // that's genuinely hard to predict from outside the session.
    mouseBuf.push(e.movementX || 0, e.movementY || 0, dt);
    if (mouseBuf.length >= 90) {
      const bytes = samplesToBytes(mouseBuf.splice(0, mouseBuf.length));
      sha256Hex(bytes).then((hex) =>
        postContribution("client_mouse_jitter", hex.slice(0, 64), onEvent)
      );
    }
  }
  window.addEventListener("mousemove", onMouseMove);

  // --- Client-side timing jitter --------------------------------------
  // Repeatedly schedule the shortest possible timeout and record how far
  // the browser/OS actually drifted from the requested delay.
  let timingBuf = [];
  let stopped = false;

  function scheduleTick() {
    if (stopped) return;
    const requested = performance.now();
    setTimeout(() => {
      const actual = performance.now();
      timingBuf.push(actual - requested);
      if (timingBuf.length >= 40) {
        const bytes = samplesToBytes(timingBuf.splice(0, timingBuf.length));
        sha256Hex(bytes).then((hex) =>
          postContribution("client_timing_jitter", hex.slice(0, 64), onEvent)
        );
      }
      scheduleTick();
    }, 0);
  }
  scheduleTick();

  return () => {
    stopped = true;
    window.removeEventListener("mousemove", onMouseMove);
  };
}
