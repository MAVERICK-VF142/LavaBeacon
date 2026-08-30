/**
 * Network round-trip jitter.
 *
 * Timing the round trip of a small HTTP request to a stable public host
 * picks up noise from your local network stack, routing, and the remote
 * server's load — none of which is observable or controllable by someone
 * trying to predict your randomness. As with timing_jitter, only the
 * low-order, noisy part of each measurement is kept.
 *
 * Failures (offline, blocked, timeout) are swallowed: this source simply
 * contributes nothing that cycle. It is supplementary, never required.
 */
export const label = "network_jitter";

const DEFAULT_TARGETS = (
  process.env.NETWORK_JITTER_TARGETS ||
  "https://www.cloudflare.com,https://www.wikipedia.org,https://www.google.com"
)
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

async function timeOneRequest(url, timeoutMs = 2500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = process.hrtime.bigint();
  try {
    await fetch(url, { method: "HEAD", signal: controller.signal });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
  const end = process.hrtime.bigint();
  return Number((end - start) & 0xffffn); // low 16 bits of the RTT in ns
}

export async function sample(targets = DEFAULT_TARGETS) {
  const out = [];
  for (const url of targets) {
    const v = await timeOneRequest(url);
    if (v !== null) {
      out.push(v & 0xff, (v >> 8) & 0xff);
    }
  }
  return Buffer.from(out);
}

export function start(pool, { intervalMs = 5000 } = {}) {
  let stopped = false;
  async function loop() {
    while (!stopped) {
      const buf = await sample();
      if (buf.length > 0) {
        pool.contribute(label, buf, { kind: "server", quality: "medium" });
      }
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  }
  loop();
  return () => {
    stopped = true;
  };
}
