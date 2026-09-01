# @lavabeacon/e2ee-sdk

The client-side half of LavaBeacon's encryption-as-a-service. This code
runs on **your** app (browser or server) — never on LavaBeacon's
servers. Private keys are generated here and never leave this
environment. LavaBeacon's relay (`backend/src/e2ee.js`) only ever
receives what this SDK chooses to send it: public keys and ciphertext.

## Install

```bash
npm install @noble/curves @noble/ciphers @noble/hashes
```

(This package isn't published to npm yet — copy `e2eeClient.js` into
your project, or `npm link` it locally. It has no dependency on the
LavaBeacon backend beyond the plain HTTP calls you make to the relay
yourself.)

## Quick start

```js
import {
  generateIdentity, generatePrekeyBatch,
  deriveSenderSession, deriveRecipientSession,
  encrypt, decrypt,
} from "@lavabeacon/e2ee-sdk";

// 1. Generate keys locally. identitySecretKeyHex never leaves this device.
const me = generateIdentity();
const prekeys = generatePrekeyBatch(20);

// 2. Publish PUBLIC halves to the relay (your own HTTP call).
await fetch("https://your-lavabeacon-instance/api/v1/e2ee/identities", {
  method: "POST",
  headers: { "Content-Type": "application/json", "x-api-key": YOUR_KEY },
  body: JSON.stringify({
    userId: "alice",
    identityPublicKey: me.identityPublicKeyHex,
    prekeys: prekeys.map(p => p.publicKeyHex),
  }),
});

// 3. To message someone, fetch their bundle and derive a session.
const bundle = await fetchBundle("bob"); // your own HTTP call
const session = deriveSenderSession({
  mySecretKeyHex: me.identitySecretKeyHex,
  theirIdentityPublicKeyHex: bundle.identityPublicKey,
  theirPrekeyPublicKeyHex: bundle.prekey.publicKey,
});
const { nonceHex, ciphertextHex } = encrypt(session.sessionKey, "hi bob");
// Send { ephemeralPublicKey: session.ephemeralPublicKeyHex, nonceHex,
//        ciphertextHex, usedPrekeyId: bundle.prekey.id } to the relay.
```

The recipient mirrors this with `deriveRecipientSession` using their own
identity secret key, the specific one-time prekey secret that matches
`usedPrekeyId`, and the sender's public identity key + ephemeral key
from the message. See `backend/server.js`'s `/api/demo/e2ee/*` routes
and `frontend/src/pages/Encrypt.jsx` for a complete, running example.

## What this actually is

A simplified X3DH handshake (the same family of design as Signal's
initial key agreement) built on three audited primitives:

- **X25519** (`@noble/curves`) for Diffie-Hellman key agreement
- **HKDF-SHA256** (`@noble/hashes`) to turn DH outputs into a symmetric key
- **XChaCha20-Poly1305** (`@noble/ciphers`) for authenticated encryption

Three independent ECDH operations (identity↔prekey, ephemeral↔identity,
ephemeral↔prekey) get concatenated and fed through HKDF, so no single
compromised keypair alone exposes the session key.

## What this is NOT, read before using it for anything real

- **No signed prekeys.** Real Signal has the identity key sign every
  one-time prekey it publishes, so a malicious relay can't swap in a
  different prekey to intercept a session. This SDK trusts whatever
  prekey the relay hands back. **Mitigation:** verify a contact's
  identity key out-of-band before trusting them — the same
  trust-on-first-use step Signal shows for new contacts (a
  "safety number" comparison). Without that, a compromised relay can
  perform a man-in-the-middle attack on first contact.
- **No Double Ratchet.** Each session key comes from a single X3DH
  handshake, not Signal's per-message ratcheting. One exposed session
  key exposes every message that used it — there's no forward secrecy
  *within* a session, only session-to-session (since each session uses
  a fresh ephemeral key and a fresh one-time prekey).
- **Not independently audited.** The underlying primitives (`@noble/*`)
  are widely used and reviewed. This specific assembly of them into a
  handshake has not been through a dedicated security audit. Don't
  deploy this for regulated, safety-critical, or high-value-target
  communications without one.
- **Text/data only.** Voice and live network traffic need different
  protocols entirely — SRTP/DTLS for real-time media, WireGuard/TLS for
  network traffic — and aren't covered by this SDK.

If you need Signal-grade guarantees (ratcheting, signed prekeys, group
messaging), the honest recommendation is to use libsignal directly
rather than treat this as equivalent to it.
