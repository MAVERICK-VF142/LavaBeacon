/**
 * External "atmospheric noise" style sources.
 *
 * HONESTY NOTE — read this before trusting this source for anything
 * beyond a demo:
 *   - random.org's HTTP API returns numbers derived from atmospheric
 *     radio noise, but the response is also visible to random.org and
 *     to anyone else on the network path. It is a fine *diversity*
 *     input, never a *secrecy* input.
 *   - The NIST Randomness Beacon is even more explicitly PUBLIC: every
 *     pulse is published for anyone to read, by design (it's meant for
 *     things like verifiable lottery draws, not for keeping secrets).
 * Both are mixed into the pool only alongside the OS CSPRNG and jitter
 * sources — never used alone — for exactly this reason: a public value,
 * combined with a hash and a secret value, cannot make the combination
 * more guessable than the secret value was already.
 *
 * random.org is used first; if it's unavailable (offline, rate-limited,
 * blocked by network policy) we fall back to the NIST beacon, which
 * needs no API key.
 */
export const label = "atmospheric_noise";

async function fetchRandomOrg(byteCount, timeoutMs = 4000) {
  const url = `https://www.random.org/integers/?num=${byteCount}&min=0&max=255&col=1&base=10&format=plain&rnd=new`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    const text = await res.text();
    const values = text
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean)
      .map(Number)
      .filter((n) => Number.isInteger(n) && n >= 0 && n <= 255);
    if (values.length === 0) return null;
    return { buffer: Buffer.from(values), origin: "random.org" };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchNistBeacon(timeoutMs = 4000) {
  const url = "https://beacon.nist.gov/beacon/2.0/pulse/last";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    const json = await res.json();
    const hex = json?.pulse?.outputValue;
    if (!hex) return null;
    return { buffer: Buffer.from(hex, "hex"), origin: "nist_beacon" };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function sample(byteCount = 32) {
  if (process.env.RANDOM_ORG_ENABLED !== "false") {
    const r = await fetchRandomOrg(byteCount);
    if (r) return r;
  }
  const n = await fetchNistBeacon();
  if (n) return n;
  return null;
}

export function start(pool, { intervalMs = 30000, byteCount = 32 } = {}) {
  let stopped = false;
  async function loop() {
    while (!stopped) {
      const result = await sample(byteCount);
      if (result) {
        pool.contribute(label, result.buffer, {
          kind: "external",
          quality: "diversity-only",
          origin: result.origin,
        });
      }
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  }
  loop();
  return () => {
    stopped = true;
  };
}
