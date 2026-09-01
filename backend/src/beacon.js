import crypto from "node:crypto";
import { store } from "./store.js";

/**
 * A public randomness beacon, in the spirit of NIST's Randomness Beacon
 * and drand/League of Entropy: a new round of public randomness is
 * emitted on a fixed schedule, independent of whether anyone asked for
 * it. Trust doesn't come from secrecy (there is none -- every round is
 * public the instant it's emitted) or from trusting our API layer on
 * each request. It comes from two independently checkable properties:
 *
 *   1. Each round is signed with a stable Ed25519 key. Once you have the
 *      public key, you can verify every past and future round yourself,
 *      forever, without asking us again.
 *   2. Each round's signed message includes the *previous* round's
 *      signature, chaining every round to the entire history before it.
 *      Silently swapping an old round's randomness breaks the chain for
 *      every round emitted after it.
 *
 * HONEST SCOPE NOTE: real League of Entropy / drand go further than
 * this -- multiple independent operators each hold a share of the
 * signing key, and a threshold of them must cooperate to sign each
 * round (via BLS threshold signatures), so no single operator can bias
 * or predict a round alone. This is the realistic single-operator
 * version of that idea: signed and chained, so tampering is *detectable*,
 * but a single operator with full control of this server could still
 * choose not to publish an unfavorable round before revealing it, or
 * (if they also control the datastore) rewrite history end-to-end.
 * Federating with independent co-signers is the natural next step
 * before this is trustworthy at League-of-Entropy scale -- see
 * `docs/BEACON_FEDERATION.md` for the design sketch.
 */

const GENESIS_HASH = "0".repeat(64);

function getOrCreateKeyPair() {
  let kp = store.getBeaconKeyPair();
  if (!kp) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    kp = {
      publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
      privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    };
    store.setBeaconKeyPair(kp);
  }
  return kp;
}

/** The exact bytes that get signed: round number || randomness || previous signature. */
function buildSignedMessage({ round, randomnessHex, previousSignature }) {
  const roundBuf = Buffer.alloc(8);
  roundBuf.writeBigUInt64BE(BigInt(round));
  return Buffer.concat([
    roundBuf,
    Buffer.from(randomnessHex, "hex"),
    Buffer.from(previousSignature, "hex"),
  ]);
}

export function verifyRoundSignature(publicKeyPem, message, signatureHex) {
  const key = crypto.createPublicKey(publicKeyPem);
  return crypto.verify(null, message, key, Buffer.from(signatureHex, "hex"));
}

/** Emits the next round immediately, mixing in fresh entropy from the pool. */
export function emitRound(pool) {
  const kp = getOrCreateKeyPair();
  const last = store.getLatestBeaconRound();
  const round = (last?.round || 0) + 1;
  const previousSignature = last?.signature || GENESIS_HASH;

  const randomness = pool.extract(32).toString("hex");
  const message = buildSignedMessage({ round, randomnessHex: randomness, previousSignature });
  const signature = crypto.sign(null, message, crypto.createPrivateKey(kp.privateKeyPem)).toString("hex");

  const roundRecord = { round, randomness, previousSignature, signature, timestamp: Date.now() };
  store.saveBeaconRound(roundRecord);
  return roundRecord;
}

/** Starts the scheduler. Emits round #1 immediately, then every intervalMs. */
export function startBeacon(pool, { intervalMs = 30000, onRound } = {}) {
  function tick() {
    const round = emitRound(pool);
    onRound?.(round);
  }
  if (!store.getLatestBeaconRound()) tick();
  const timer = setInterval(tick, intervalMs);
  return () => clearInterval(timer);
}

export function getPublicKeyPem() {
  return getOrCreateKeyPair().publicKeyPem;
}

export function getLatestRound() {
  return store.getLatestBeaconRound();
}

export function getRound(roundNumber) {
  return store.getBeaconRound(roundNumber);
}

/** Walks every stored round from genesis and re-verifies signature + chain linkage. */
export function verifyChain() {
  const kp = getOrCreateKeyPair();
  const rounds = store.listBeaconRounds();
  let expectedPrev = GENESIS_HASH;

  for (const r of rounds) {
    if (r.previousSignature !== expectedPrev) {
      return { valid: false, brokenAtRound: r.round, reason: "chain_mismatch", checkedRounds: rounds.length };
    }
    const message = buildSignedMessage({
      round: r.round,
      randomnessHex: r.randomness,
      previousSignature: r.previousSignature,
    });
    if (!verifyRoundSignature(kp.publicKeyPem, message, r.signature)) {
      return { valid: false, brokenAtRound: r.round, reason: "bad_signature", checkedRounds: rounds.length };
    }
    expectedPrev = r.signature;
  }

  return {
    valid: true,
    checkedRounds: rounds.length,
    latestRound: rounds[rounds.length - 1]?.round || 0,
  };
}
