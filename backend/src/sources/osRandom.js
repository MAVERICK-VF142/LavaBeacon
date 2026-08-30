import crypto from "node:crypto";

/**
 * Baseline source: the operating system's audited CSPRNG.
 * This is always mixed in so the combined pool is never *weaker* than
 * simply calling crypto.randomBytes() directly — every other source here
 * is supplementary "diversity", not a replacement for this one.
 */
export const label = "os_csprng";

export function sample(bytes = 16) {
  return crypto.randomBytes(bytes);
}

export function start(pool, { intervalMs = 2000, bytes = 16 } = {}) {
  const timer = setInterval(() => {
    pool.contribute(label, sample(bytes), { kind: "server", quality: "high" });
  }, intervalMs);
  return () => clearInterval(timer);
}
