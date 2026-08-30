/**
 * Rough, display-only entropy estimation. This is NOT a certified
 * NIST SP 800-90B health test — real entropy estimation of a physical or
 * OS-jitter source requires the full repetition-count/adaptive-proportion
 * test suite and a lot more samples than a live UI can show usefully.
 * We compute a simple Shannon estimate over byte frequencies purely so
 * the dashboard has an honest, order-of-magnitude "how noisy did this
 * batch look" indicator per source.
 */
export function shannonBitsPerByte(buffer) {
  if (!buffer || buffer.length === 0) return 0;
  const counts = new Array(256).fill(0);
  for (const byte of buffer) counts[byte] += 1;
  const n = buffer.length;
  let entropy = 0;
  for (const c of counts) {
    if (c === 0) continue;
    const p = c / n;
    entropy -= p * Math.log2(p);
  }
  return entropy; // 0..8 bits/byte
}
