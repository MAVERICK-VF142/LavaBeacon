import crypto from "node:crypto";
import { store } from "./store.js";

/**
 * E2EE relay -- a public key directory and ciphertext mailbox.
 *
 * IMPORTANT: this file contains no encryption or decryption code, and
 * never receives a private key. That's not a policy choice enforced by
 * discipline -- it's structural: every field this module accepts and
 * stores is either a public key or an opaque ciphertext blob the client
 * SDK produced. If this server were fully compromised, an attacker
 * would get a list of public keys and encrypted blobs they still
 * couldn't read, because the keys needed to read them were never sent
 * here in the first place.
 *
 * Identity and encryption/decryption logic lives entirely in
 * `sdk/e2eeClient.js`, which runs on the *customer's* app, not on us.
 *
 * Handshake shape (simplified X3DH -- see sdk/README.md for the full
 * cryptographic writeup and its honest limitations):
 *   - Each user publishes a long-term identity public key and a batch
 *     of one-time prekey public keys.
 *   - To message someone for the first time, a sender fetches one
 *     unused prekey (consumed on fetch, never reused) plus the
 *     recipient's identity key, and derives a session key locally via
 *     three independent ECDH operations + HKDF.
 *   - The relay only ever sees: public keys, which one-time prekey ID
 *     was used, and the resulting ciphertext.
 */

const HEX32 = /^[0-9a-f]{64}$/i; // 32-byte x25519 public key, hex-encoded

function isValidPublicKeyHex(s) {
  return typeof s === "string" && HEX32.test(s);
}

export function registerIdentity(appId, { userId, identityPublicKey, prekeys }) {
  if (typeof userId !== "string" || !userId || userId.length > 128) {
    return { error: "invalid_user_id" };
  }
  if (!isValidPublicKeyHex(identityPublicKey)) {
    return { error: "invalid_identity_public_key" };
  }
  if (!Array.isArray(prekeys) || prekeys.length === 0 || prekeys.length > 200) {
    return { error: "invalid_prekeys" };
  }
  for (const pk of prekeys) {
    if (!isValidPublicKeyHex(pk)) return { error: "invalid_prekey_format" };
  }

  const record = store.upsertIdentity(userId, appId, {
    identityPublicKey,
    prekeys: prekeys.map((publicKey) => ({
      id: crypto.randomUUID(),
      publicKey,
      used: false,
    })),
  });
  return {
    userId,
    identityPublicKey: record.identityPublicKey,
    // Returned in the same order submitted, so the client can zip this
    // with its local secret keys to remember which id maps to which.
    prekeys: record.prekeys.map((p) => ({ id: p.id, publicKey: p.publicKey })),
  };
}

/** Fetches a bundle to START a session: identity key + one fresh, one-time prekey. */
export function fetchBundle(appId, userId) {
  const identity = store.getIdentity(userId, appId);
  if (!identity) return { error: "not_found" };
  const prekey = store.consumePrekey(userId, appId);
  if (!prekey) return { error: "no_prekeys_available" };
  return {
    userId,
    identityPublicKey: identity.identityPublicKey,
    prekey: { id: prekey.id, publicKey: prekey.publicKey },
    remainingPrekeys: store.remainingPrekeyCount(userId, appId),
  };
}

/** Fetches JUST the identity key -- used to decrypt, never consumes a prekey. */
export function fetchIdentityKey(appId, userId) {
  const identity = store.getIdentity(userId, appId);
  if (!identity) return { error: "not_found" };
  return { userId, identityPublicKey: identity.identityPublicKey };
}

export function relayMessage(appId, msg) {
  const { toUserId, fromUserId, ephemeralPublicKey, usedPrekeyId, nonce, ciphertext } = msg;
  if (typeof toUserId !== "string" || typeof fromUserId !== "string") {
    return { error: "invalid_recipient" };
  }
  if (!isValidPublicKeyHex(ephemeralPublicKey)) {
    return { error: "invalid_ephemeral_key" };
  }
  if (typeof usedPrekeyId !== "string") return { error: "invalid_prekey_id" };
  if (typeof nonce !== "string" || !/^[0-9a-f]{48}$/i.test(nonce)) {
    return { error: "invalid_nonce" }; // xchacha20 nonce = 24 bytes hex
  }
  if (typeof ciphertext !== "string" || !/^[0-9a-f]+$/i.test(ciphertext) || ciphertext.length > 20000) {
    return { error: "invalid_ciphertext" };
  }

  const record = {
    id: crypto.randomUUID(),
    toUserId,
    fromUserId,
    ephemeralPublicKey,
    usedPrekeyId,
    nonce,
    ciphertext,
    createdAt: Date.now(),
  };
  store.saveMessage(appId, record);
  return { id: record.id, queued: true };
}

export function fetchAndClearMessages(appId, userId) {
  return store.popMessages(appId, userId);
}
