/**
 * LavaBeacon E2EE client SDK.
 *
 * Runs entirely on the END USER'S device or the CUSTOMER's own backend --
 * never on LavaBeacon's servers. Private keys never leave the environment
 * that generates them. LavaBeacon's relay only ever sees the public data
 * this module chooses to send it (public keys, one-time-prekey IDs,
 * ciphertext).
 *
 * Cryptography used, all from the audited `@noble/*` library family
 * (github.com/paulmillr/noble-curves, noble-ciphers, noble-hashes):
 *   - X25519 for key agreement (ECDH)
 *   - HKDF-SHA256 to derive a symmetric key from the ECDH outputs
 *   - XChaCha20-Poly1305 for authenticated encryption
 *
 * Handshake: a simplified X3DH (Signal's initial-key-agreement design).
 * Three independent ECDH operations combine a sender's identity key,
 * a fresh per-message ephemeral key, and the recipient's one-time
 * prekey, so compromising any single keypair alone doesn't expose the
 * session key.
 *
 * HONEST LIMITATIONS -- read before using this for anything sensitive:
 *
 * 1. No signed prekeys. Real Signal has the identity key SIGN each
 *    one-time prekey, so a malicious relay can't hand out a substitute
 *    prekey to intercept a session. This SDK trusts the relay to return
 *    the real prekey it was given. Mitigation: verify identity keys
 *    out-of-band (e.g. show a safety-number/fingerprint comparison in
 *    your app's UI) before trusting a new contact, the same "trust on
 *    first use" caveat Signal itself displays for first contact.
 * 2. No ongoing ratchet. Each session key comes from one X3DH handshake,
 *    not Signal's Double Ratchet, which rotates keys per message for
 *    forward AND backward secrecy across a whole conversation. A single
 *    exposed session key here exposes every message that used it.
 * 3. This has not been through an independent security audit. The
 *    underlying primitives are audited; this specific assembly of them
 *    has not been. Do not deploy this for regulated, safety-critical,
 *    or high-value-target communications without one.
 *
 * This module handles TEXT/DATA messages only. Voice and live traffic
 * encryption need different protocols entirely (SRTP/DTLS for media,
 * WireGuard/TLS for network traffic) and are out of scope here.
 */

import { x25519 } from "@noble/curves/ed25519.js";
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { randomBytes, bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

const HKDF_INFO = new TextEncoder().encode("lavabeacon-e2ee-v1");

function toHex(bytes) {
  return bytesToHex(bytes);
}
function fromHex(hex) {
  return hexToBytes(hex);
}

/** Generates a long-term identity keypair. Keep `secretKey` local, always. */
export function generateIdentity() {
  const { secretKey, publicKey } = x25519.keygen();
  return {
    identitySecretKeyHex: toHex(secretKey),
    identityPublicKeyHex: toHex(publicKey),
  };
}

/**
 * Generates a batch of one-time prekeys. Publish the public halves via
 * `registerWithRelay`; keep the secret halves (indexed by the same
 * position) locally, keyed by whatever ID the relay assigns them back.
 */
export function generatePrekeyBatch(count = 20) {
  const prekeys = [];
  for (let i = 0; i < count; i++) {
    const { secretKey, publicKey } = x25519.keygen();
    prekeys.push({
      secretKeyHex: toHex(secretKey),
      publicKeyHex: toHex(publicKey),
    });
  }
  return prekeys;
}

/**
 * Sender side: derive a session key from your identity key, a fresh
 * ephemeral key, and the recipient's published bundle (their identity
 * key + one one-time prekey). Three ECDH operations, concatenated,
 * fed through HKDF -- see the file header for what this does and
 * doesn't protect against.
 */
export function deriveSenderSession({ mySecretKeyHex, theirIdentityPublicKeyHex, theirPrekeyPublicKeyHex }) {
  const mySecret = fromHex(mySecretKeyHex);
  const theirIdentityPub = fromHex(theirIdentityPublicKeyHex);
  const theirPrekeyPub = fromHex(theirPrekeyPublicKeyHex);

  const ephemeral = x25519.keygen();

  const dh1 = x25519.getSharedSecret(mySecret, theirPrekeyPub); // my identity <-> their prekey
  const dh2 = x25519.getSharedSecret(ephemeral.secretKey, theirIdentityPub); // my ephemeral <-> their identity
  const dh3 = x25519.getSharedSecret(ephemeral.secretKey, theirPrekeyPub); // my ephemeral <-> their prekey

  const sharedInput = new Uint8Array([...dh1, ...dh2, ...dh3]);
  const sessionKey = hkdf(sha256, sharedInput, undefined, HKDF_INFO, 32);

  return {
    sessionKey,
    ephemeralPublicKeyHex: toHex(ephemeral.publicKey),
  };
}

/**
 * Recipient side: derive the SAME session key from your identity key,
 * the specific one-time prekey that was consumed, and the sender's
 * ephemeral public key that arrived with the message.
 */
export function deriveRecipientSession({ myIdentitySecretKeyHex, myPrekeySecretKeyHex, theirIdentityPublicKeyHex, theirEphemeralPublicKeyHex }) {
  const myIdentitySecret = fromHex(myIdentitySecretKeyHex);
  const myPrekeySecret = fromHex(myPrekeySecretKeyHex);
  const theirIdentityPub = fromHex(theirIdentityPublicKeyHex);
  const theirEphemeralPub = fromHex(theirEphemeralPublicKeyHex);

  const dh1 = x25519.getSharedSecret(myPrekeySecret, theirIdentityPub); // mirrors sender's dh1
  const dh2 = x25519.getSharedSecret(myIdentitySecret, theirEphemeralPub); // mirrors sender's dh2
  const dh3 = x25519.getSharedSecret(myPrekeySecret, theirEphemeralPub); // mirrors sender's dh3

  const sharedInput = new Uint8Array([...dh1, ...dh2, ...dh3]);
  return hkdf(sha256, sharedInput, undefined, HKDF_INFO, 32);
}

export function encrypt(sessionKey, plaintext) {
  const nonce = randomBytes(24);
  const bytes = typeof plaintext === "string" ? new TextEncoder().encode(plaintext) : plaintext;
  const ciphertext = xchacha20poly1305(sessionKey, nonce).encrypt(bytes);
  return { nonceHex: toHex(nonce), ciphertextHex: toHex(ciphertext) };
}

/** Throws if the ciphertext was tampered with or the key/nonce is wrong -- this is the actual security guarantee, not a check this SDK invented. */
export function decrypt(sessionKey, nonceHex, ciphertextHex) {
  const nonce = fromHex(nonceHex);
  const ciphertext = fromHex(ciphertextHex);
  const plaintextBytes = xchacha20poly1305(sessionKey, nonce).decrypt(ciphertext);
  return new TextDecoder().decode(plaintextBytes);
}
