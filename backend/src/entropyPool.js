import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { shannonBitsPerByte } from "./util/healthChecks.js";

/**
 * EntropyPool
 * ------------
 * A small, honest implementation of a "conditioner" in the sense used by
 * NIST SP 800-90B: it takes samples from multiple noise sources of varying
 * (and largely uncertifiable) quality, and mixes them with a cryptographic
 * hash so that:
 *
 *   1. The output is only as *predictable* as the best-hidden single input
 *      (mixing many weak/observable sources with one strong secret source
 *      is what makes the combination trustworthy — NOT the number of
 *      sources by itself).
 *   2. Past outputs cannot be used to reconstruct future outputs
 *      (backtracking resistance) because the pool state is ratcheted
 *      forward after every extraction.
 *   3. A compromised or fully-public source (e.g. a network beacon anyone
 *      can read) can never *reduce* the security of the pool below that of
 *      its best source — it only adds diversity, never subtracts safety —
 *      because mixing via a hash is a one-way, non-invertible combination.
 *
 * IMPORTANT HONESTY NOTE (read the README too):
 * This is an educational / demo-grade conditioner, not an audited RNG.
 * It always mixes in Node's `crypto.randomBytes` (the OS CSPRNG) as a
 * baseline source specifically so the demo is never *less* random than
 * just calling crypto.randomBytes() directly, even if every other novelty
 * source is weak, biased, or offline.
 */
export class EntropyPool extends EventEmitter {
  constructor() {
    super();
    // Never start from a fixed/predictable state.
    this.state = crypto.randomBytes(32);
    this.counter = 0n;
    this.sources = new Map(); // label -> stats
  }

  /** Mix a new raw sample from `label` into the pool. */
  contribute(label, buffer, meta = {}) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) return;
    this.counter += 1n;

    const counterBuf = Buffer.alloc(8);
    counterBuf.writeBigUInt64BE(this.counter);
    const timeBuf = Buffer.alloc(8);
    timeBuf.writeBigUInt64BE(BigInt(Date.now()));

    this.state = crypto
      .createHash("sha256")
      .update(this.state)
      .update(Buffer.from(label))
      .update(buffer)
      .update(counterBuf)
      .update(timeBuf)
      .digest();

    const bitsPerByte = shannonBitsPerByte(buffer);
    const prev = this.sources.get(label) || {
      label,
      sampleCount: 0,
      totalBytes: 0,
    };
    const stats = {
      label,
      sampleCount: prev.sampleCount + 1,
      totalBytes: prev.totalBytes + buffer.length,
      lastBytes: buffer.length,
      lastEstimatedBitsPerByte: Number(bitsPerByte.toFixed(2)),
      lastUpdate: Date.now(),
      ...meta,
    };
    this.sources.set(label, stats);

    this.emit("contribution", {
      ...stats,
      poolDigestPreview: this.state.subarray(0, 4).toString("hex"),
    });
  }

  /**
   * Extract `nBytes` of output using an HMAC-based expansion (HKDF-expand
   * style), then ratchet the internal state forward so the extracted
   * output can never be used to reconstruct earlier or later pool state.
   */
  extract(nBytes = 32) {
    const blocks = [];
    let block = Buffer.alloc(0);
    let counter = 1;
    while (Buffer.concat(blocks).length < nBytes) {
      const hmac = crypto.createHmac("sha256", this.state);
      hmac.update(block);
      hmac.update(Buffer.from([counter]));
      block = hmac.digest();
      blocks.push(block);
      counter += 1;
    }
    const output = Buffer.concat(blocks).subarray(0, nBytes);

    // Ratchet: fold the output's hash back in so it can never be replayed
    // to derive the next extraction (forward + backward secrecy).
    this.state = crypto
      .createHash("sha256")
      .update(this.state)
      .update(Buffer.from("ratchet"))
      .update(crypto.createHash("sha256").update(output).digest())
      .digest();

    return output;
  }

  getStatus() {
    return Array.from(this.sources.values()).sort((a, b) =>
      a.label.localeCompare(b.label)
    );
  }
}
