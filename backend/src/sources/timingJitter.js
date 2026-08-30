/**
 * Scheduler timing jitter.
 *
 * Idea (the same one used by tools like `haveged`/`turbid`): the exact
 * nanosecond at which `setImmediate`/`setTimeout(0)` actually fires is
 * governed by OS scheduler noise, other processes, interrupts, etc.
 * The low-order bits of that timing are unpredictable even though the
 * high-order bits (roughly "a few hundred microseconds later") are not.
 * We only keep the low-order byte of each delta, and further mix samples
 * together, since only that part carries real noise.
 */
export const label = "timing_jitter";

function collectJitterBytes(sampleCount = 256) {
  return new Promise((resolve) => {
    const out = Buffer.alloc(sampleCount);
    let i = 0;
    let last = process.hrtime.bigint();

    function tick() {
      const now = process.hrtime.bigint();
      const deltaNs = now - last;
      last = now;
      // Keep only the low-order byte: the noisy part of the delta.
      out[i] = Number(deltaNs & 0xffn);
      i += 1;
      if (i < sampleCount) {
        setImmediate(tick);
      } else {
        resolve(out);
      }
    }
    setImmediate(tick);
  });
}

export async function sample(sampleCount = 256) {
  return collectJitterBytes(sampleCount);
}

export function start(pool, { intervalMs = 3000, sampleCount = 256 } = {}) {
  let stopped = false;
  async function loop() {
    while (!stopped) {
      const raw = await sample(sampleCount);
      pool.contribute(label, raw, { kind: "server", quality: "medium" });
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  }
  loop();
  return () => {
    stopped = true;
  };
}
