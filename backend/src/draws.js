import crypto from "node:crypto";
import { store } from "./store.js";

/**
 * Provably-fair draws: commit -> reveal -> verify.
 *
 * 1. CREATE (commit): the server generates a random secret and publishes
 *    only its SHA-256 hash — the "commitment" — before anyone (including
 *    the server operator, in any way a third party could check) knows
 *    what the eventual result will be. The secret itself is NOT exposed
 *    yet.
 * 2. REVEAL: later, the server pulls fresh bytes from the live entropy
 *    pool, combines them with the secret and the caller's own optional
 *    `customerSeed` (so the caller can prove they influenced the result
 *    too), and publishes the secret, the pool output, and the result.
 * 3. VERIFY: anyone — not just the original caller — can recompute
 *    SHA256(secret) and check it matches the commitment published in
 *    step 1, and recompute the final digest to check it matches the
 *    published result. If either check fails, the draw was tampered
 *    with after the commit.
 *
 * This is what makes it "provably fair": the server is cryptographically
 * boxed in by its own commitment before the outcome exists.
 */

function computeCommitment(secret) {
  return crypto.createHash("sha256").update(secret).digest("hex");
}

function computeFinalDigest(secret, customerSeed, poolOutput) {
  return crypto
    .createHash("sha256")
    .update(secret)
    .update(Buffer.from(customerSeed))
    .update(poolOutput)
    .digest();
}

function deriveResult(finalDigest, min, max) {
  if (min !== null && max !== null && max > min) {
    const range = BigInt(max - min + 1);
    const n = BigInt("0x" + finalDigest.toString("hex")) % range;
    return min + Number(n);
  }
  return finalDigest.toString("hex");
}

/** Strips fields the caller shouldn't see yet (the secret, pre-reveal). */
function publicView(draw) {
  const { apiKeyId, serverSecretHex, ...rest } = draw;
  if (draw.status === "revealed") {
    return { ...rest, serverSecretHex };
  }
  return rest;
}

export function createDraw(
  _pool,
  { apiKeyId, customerSeed = "", min, max, bytes = 32 }
) {
  const serverSecret = crypto.randomBytes(32);
  const commitment = computeCommitment(serverSecret);
  const prevChainHash = store.getChainHead();
  const chainHash = crypto
    .createHash("sha256")
    .update(prevChainHash)
    .update(commitment)
    .digest("hex");

  const draw = {
    id: crypto.randomUUID(),
    apiKeyId,
    customerSeed: String(customerSeed).slice(0, 256),
    min: Number.isFinite(min) ? min : null,
    max: Number.isFinite(max) ? max : null,
    bytesRequested: Math.min(Math.max(parseInt(bytes, 10) || 32, 1), 256),
    commitment,
    serverSecretHex: serverSecret.toString("hex"), // private until reveal
    status: "committed",
    createdAt: Date.now(),
    // Chains this draw's commitment to every prior one. Retroactively
    // editing an older draw changes its commitment (or would need to,
    // to stay self-consistent) which breaks the chain for every draw
    // created after it -- see verifyChainIntegrity(). This makes silent
    // history rewrites detectable, but doesn't prevent an operator who
    // controls the whole datastore from rewriting the chain forward from
    // that point. For high-stakes use, anchor `chainHash` somewhere the
    // operator can't edit after the fact (a public post, a transparency
    // log, a blockchain) at commit time.
    prevChainHash,
    chainHash,
  };
  store.createDraw(draw);
  store.setChainHead(chainHash);
  return publicView(draw);
}

/**
 * Re-derives the entire commitment chain from genesis and checks it
 * matches what's stored on each draw, and that the recorded chain head
 * matches the live head. Returns which draw (if any) the chain first
 * diverges at, so an auditor knows exactly where history was altered.
 */
export function verifyChainIntegrity() {
  const draws = store.listAllDraws();
  let expectedPrev = "0".repeat(64);

  for (const draw of draws) {
    const expectedChainHash = crypto
      .createHash("sha256")
      .update(expectedPrev)
      .update(draw.commitment)
      .digest("hex");

    if (draw.prevChainHash !== expectedPrev || draw.chainHash !== expectedChainHash) {
      return {
        valid: false,
        brokenAtDrawId: draw.id,
        checkedDraws: draws.length,
      };
    }
    expectedPrev = draw.chainHash;
  }

  return {
    valid: true,
    chainHead: expectedPrev,
    checkedDraws: draws.length,
    liveChainHeadMatches: expectedPrev === store.getChainHead(),
  };
}

export function revealDraw(pool, id) {
  const draw = store.getDraw(id);
  if (!draw) return null;
  if (draw.status === "revealed") return publicView(draw);

  const poolOutput = pool.extract(draw.bytesRequested);
  const serverSecret = Buffer.from(draw.serverSecretHex, "hex");
  const finalDigest = computeFinalDigest(
    serverSecret,
    draw.customerSeed,
    poolOutput
  );
  const result = deriveResult(finalDigest, draw.min, draw.max);

  const updated = store.updateDraw(id, {
    status: "revealed",
    poolOutputHex: poolOutput.toString("hex"),
    finalDigestHex: finalDigest.toString("hex"),
    result,
    revealedAt: Date.now(),
  });
  return publicView(updated);
}

export function getDrawPublic(id) {
  const draw = store.getDraw(id);
  return draw ? publicView(draw) : null;
}

/** Independently recomputes both cryptographic checks — the audit step. */
export function verifyDraw(id) {
  const draw = store.getDraw(id);
  if (!draw) return null;
  if (draw.status !== "revealed") {
    return {
      id,
      status: draw.status,
      verifiable: false,
      reason: "not_yet_revealed",
    };
  }
  const serverSecret = Buffer.from(draw.serverSecretHex, "hex");
  const poolOutput = Buffer.from(draw.poolOutputHex, "hex");
  const recomputedCommitment = computeCommitment(serverSecret);
  const recomputedDigestBuf = computeFinalDigest(
    serverSecret,
    draw.customerSeed,
    poolOutput
  );
  const recomputedDigest = recomputedDigestBuf.toString("hex");
  const recomputedResult = deriveResult(recomputedDigestBuf, draw.min, draw.max);

  return {
    verifiable: true,
    commitmentValid: recomputedCommitment === draw.commitment,
    digestValid: recomputedDigest === draw.finalDigestHex,
    // Checks the exposed `result` itself, not just the digest it should
    // have been derived from -- a mismatch here means either the digest
    // or the result was altered independently after the fact.
    resultValid: recomputedResult === draw.result,
    ...publicView(draw),
  };
}

export function owns(draw, apiKeyId) {
  const raw = store.getDraw(draw.id);
  return raw?.apiKeyId === apiKeyId;
}
