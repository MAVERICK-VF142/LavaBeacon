import { useState } from "react";
import {
  generateIdentity,
  generatePrekeyBatch,
  deriveSenderSession,
  deriveRecipientSession,
  encrypt,
  decrypt,
} from "../lib/e2eeClient.js";
import {
  e2eeRegister,
  e2eeFetchBundle,
  e2eeFetchIdentity,
  e2eeSendMessage,
  e2eeFetchMessages,
} from "../lib/api.js";

const CODE_SNIPPET = `// Runs on YOUR app -- never on LavaBeacon's servers.
import { generateIdentity, generatePrekeyBatch,
         deriveSenderSession, encrypt } from "@lavabeacon/e2ee-sdk";

const me = generateIdentity();               // private key stays here
const prekeys = generatePrekeyBatch(20);
await registerWithRelay(me.identityPublicKeyHex,
                         prekeys.map(p => p.publicKeyHex));

const bundle = await fetchBundle("bob");      // public keys only
const session = deriveSenderSession({
  mySecretKeyHex: me.identitySecretKeyHex,
  theirIdentityPublicKeyHex: bundle.identityPublicKey,
  theirPrekeyPublicKeyHex: bundle.prekey.publicKey,
});
const { nonceHex, ciphertextHex } = encrypt(session.sessionKey, "hi bob");
await sendToRelay({ toUserId: "bob", ciphertext: ciphertextHex, ... });
// The relay stores/forwards ciphertextHex. It never sees "hi bob".`;

function usePerson(name) {
  const [identity, setIdentity] = useState(null);
  const [prekeys, setPrekeys] = useState([]); // local secret halves, indexed
  const [prekeyIdMap, setPrekeyIdMap] = useState({}); // server id -> local index
  const [registered, setRegistered] = useState(false);

  async function setup() {
    const id = generateIdentity();
    const pks = generatePrekeyBatch(10);
    setIdentity(id);
    setPrekeys(pks);
    const resp = await e2eeRegister(
      name,
      id.identityPublicKeyHex,
      pks.map((p) => p.publicKeyHex)
    );
    const map = {};
    resp.prekeys.forEach((pk, i) => {
      map[pk.id] = i;
    });
    setPrekeyIdMap(map);
    setRegistered(true);
  }

  return { identity, prekeys, prekeyIdMap, registered, setup };
}

export default function Encrypt() {
  const alice = usePerson("alice-demo");
  const bob = usePerson("bob-demo");

  const [messageText, setMessageText] = useState("Hey Bob, the launch code is 4471.");
  const [wireLog, setWireLog] = useState([]);
  const [bobInbox, setBobInbox] = useState([]);
  const [sending, setSending] = useState(false);
  const [checking, setChecking] = useState(false);

  async function handleSetupBoth() {
    await Promise.all([alice.setup(), bob.setup()]);
  }

  async function handleSend() {
    if (!alice.registered || !bob.registered) return;
    setSending(true);
    try {
      const bundle = await e2eeFetchBundle("bob-demo");
      const session = deriveSenderSession({
        mySecretKeyHex: alice.identity.identitySecretKeyHex,
        theirIdentityPublicKeyHex: bundle.identityPublicKey,
        theirPrekeyPublicKeyHex: bundle.prekey.publicKey,
      });
      const { nonceHex, ciphertextHex } = encrypt(session.sessionKey, messageText);

      setWireLog((prev) => [
        { plaintext: messageText, ciphertext: ciphertextHex, at: Date.now() },
        ...prev,
      ]);

      await e2eeSendMessage({
        toUserId: "bob-demo",
        fromUserId: "alice-demo",
        ephemeralPublicKey: session.ephemeralPublicKeyHex,
        usedPrekeyId: bundle.prekey.id,
        nonce: nonceHex,
        ciphertext: ciphertextHex,
      });
    } finally {
      setSending(false);
    }
  }

  async function handleCheckInbox() {
    setChecking(true);
    try {
      const { messages } = await e2eeFetchMessages("bob-demo");
      const aliceId = await e2eeFetchIdentity("alice-demo");

      const decrypted = messages.map((msg) => {
        const localIndex = bob.prekeyIdMap[msg.usedPrekeyId];
        const bobPrekey = bob.prekeys[localIndex];
        const sessionKey = deriveRecipientSession({
          myIdentitySecretKeyHex: bob.identity.identitySecretKeyHex,
          myPrekeySecretKeyHex: bobPrekey.secretKeyHex,
          theirIdentityPublicKeyHex: aliceId.identityPublicKey,
          theirEphemeralPublicKeyHex: msg.ephemeralPublicKey,
        });
        const plaintext = decrypt(sessionKey, msg.nonce, msg.ciphertext);
        return { plaintext, at: msg.createdAt };
      });
      setBobInbox((prev) => [...decrypted, ...prev]);
    } finally {
      setChecking(false);
    }
  }

  const bothReady = alice.registered && bob.registered;

  return (
    <div className="app">
      <div className="hero">
        <span className="eyebrow">Encryption as a Service</span>
        <h1>End-to-end encrypted messaging, keys that never leave the client</h1>
        <p>
          Alice and Bob each generate their own key pair below, in this
          browser tab. The relay only ever stores public keys and the
          ciphertext you'll see in the "what crosses the wire" panel —
          watch it never contain your plaintext.
        </p>
      </div>

      <div className="output-panel">
        {!bothReady ? (
          <button className="btn-primary" onClick={handleSetupBoth}>
            Generate keys for Alice &amp; Bob
          </button>
        ) : (
          <div style={{ display: "flex", gap: 24, flexWrap: "wrap", fontFamily: "var(--font-mono)", fontSize: 12 }}>
            <div>
              <div style={{ color: "var(--text-muted)" }}>Alice identity (public)</div>
              <div>{alice.identity.identityPublicKeyHex.slice(0, 24)}…</div>
            </div>
            <div>
              <div style={{ color: "var(--text-muted)" }}>Bob identity (public)</div>
              <div>{bob.identity.identityPublicKeyHex.slice(0, 24)}…</div>
            </div>
          </div>
        )}
      </div>

      {bothReady && (
        <>
          <div className="section-heading">alice sends</div>
          <div className="output-panel">
            <div className="verify-form">
              <input
                className="verify-input"
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
                placeholder="Type a message as Alice…"
              />
              <button className="btn-primary" onClick={handleSend} disabled={sending}>
                {sending ? "Encrypting…" : "Send to Bob"}
              </button>
            </div>
          </div>

          {wireLog.length > 0 && (
            <>
              <div className="section-heading">what actually crosses the wire</div>
              <div className="output-panel">
                {wireLog.map((entry) => (
                  <div key={entry.at} style={{ marginBottom: 14 }}>
                    <div style={{ fontSize: 11, color: "var(--text-muted)", fontFamily: "var(--font-mono)" }}>
                      plaintext (kept local, shown here only for the demo): "{entry.plaintext}"
                    </div>
                    <div className="hex-output" style={{ marginTop: 4 }}>{entry.ciphertext}</div>
                  </div>
                ))}
              </div>
            </>
          )}

          <div className="section-heading">bob receives</div>
          <div className="output-panel">
            <button className="btn-ghost" onClick={handleCheckInbox} disabled={checking}>
              {checking ? "Checking…" : "Check inbox & decrypt"}
            </button>
            {bobInbox.map((m) => (
              <div key={m.at} className="hex-output" style={{ marginTop: 12, color: "#5be08a" }}>
                {m.plaintext}
              </div>
            ))}
          </div>
        </>
      )}

      <div className="section-heading">integrate it</div>
      <div className="output-panel">
        <pre className="raw-json">{CODE_SNIPPET}</pre>
      </div>

      <div className="footer">
        <p>
          <strong>Honest limitations:</strong> this uses audited primitives
          (X25519, HKDF-SHA256, XChaCha20-Poly1305 from the{" "}
          <code>@noble/*</code> library family) via a simplified X3DH
          handshake — but there's no signed-prekey protection against a
          malicious relay substituting keys (verify contacts out-of-band),
          and no Double Ratchet, so a single exposed session key exposes
          everything encrypted with it. This assembly hasn't had an
          independent security audit. Text/data only — voice and live
          traffic encryption need different protocols (SRTP/DTLS,
          WireGuard/TLS) not covered here. Don't deploy this for
          regulated, safety-critical, or high-value-target communications
          without a real audit first.
        </p>
      </div>
    </div>
  );
}
