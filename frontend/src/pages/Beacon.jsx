import { useEffect, useRef, useState } from "react";
import {
  fetchLatestRound,
  fetchBeaconPublicKey,
  verifyBeaconChain,
  connectLiveFeed,
} from "../lib/api.js";

const VERIFY_SNIPPET = `import crypto from "node:crypto";

// The public key is stable across restarts -- fetch it once, cache it
// forever, and verify every round yourself without trusting the API
// again.
const publicKeyPem = await fetch("/api/v1/beacon/public-key").then(r => r.text());
const round = await fetch("/api/v1/beacon/latest").then(r => r.json());

const roundBuf = Buffer.alloc(8);
roundBuf.writeBigUInt64BE(BigInt(round.round));
const message = Buffer.concat([
  roundBuf,
  Buffer.from(round.randomness, "hex"),
  Buffer.from(round.previousSignature, "hex"),
]);

const key = crypto.createPublicKey(publicKeyPem);
const valid = crypto.verify(
  null,
  message,
  key,
  Buffer.from(round.signature, "hex")
);
console.log("round", round.round, "signature valid:", valid);`;

function timeAgo(ts) {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 2) return "just now";
  if (s < 60) return `${s}s ago`;
  return `${Math.round(s / 60)}m ago`;
}

export default function Beacon() {
  const [latest, setLatest] = useState(null);
  const [history, setHistory] = useState([]);
  const [publicKey, setPublicKey] = useState("");
  const [chainStatus, setChainStatus] = useState(null);
  const [checking, setChecking] = useState(false);
  const [status, setStatus] = useState("connecting");
  const [copied, setCopied] = useState(false);
  const tickRef = useRef(null);

  useEffect(() => {
    fetchLatestRound().then(setLatest).catch(() => {});
    fetchBeaconPublicKey().then(setPublicKey).catch(() => {});

    const stop = connectLiveFeed({
      onStatus: setStatus,
      onBeaconRound: (round) => {
        setLatest(round);
        setHistory((prev) => [round, ...prev].slice(0, 8));
      },
    });
    return stop;
  }, []);

  async function handleVerifyChain() {
    setChecking(true);
    try {
      const result = await verifyBeaconChain();
      setChainStatus(result);
    } catch {
      setChainStatus({ valid: false, reason: "unreachable" });
    } finally {
      setChecking(false);
    }
  }

  function handleCopyKey() {
    navigator.clipboard.writeText(publicKey).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  function handleDownloadKey() {
    const blob = new Blob([publicKey], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "lavabeacon-public-key.pem";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="app">
      <div className="hero">
        <span className="eyebrow">Public beacon</span>
        <h1>A new signed random value, on a fixed schedule, for anyone</h1>
        <p>
          No requests, no secrets — every round is public the instant it's
          emitted. Each round is signed with a stable key and chained to
          the one before it, so once you have the public key you can
          verify every round yourself, forever, without asking us again.
          Inspired by drand and NIST's beacon — see the caveat at the
          bottom before relying on this for anything high-stakes.
        </p>
      </div>

      <div className="output-panel">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
          <span className="section-heading" style={{ margin: 0, border: "none" }}>
            latest round
          </span>
          <span style={{ display: "flex", alignItems: "center", gap: 6, fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--text-muted)" }}>
            <span className={`dot ${status === "connected" ? "" : "off"}`} />
            {status === "connected" ? "live" : "reconnecting…"}
          </span>
        </div>

        {latest ? (
          <>
            <div style={{ display: "flex", gap: 24, marginTop: 14, flexWrap: "wrap" }}>
              <div>
                <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--text-muted)" }}>
                  round
                </div>
                <div style={{ fontFamily: "var(--font-display)", fontSize: 28, fontWeight: 600 }}>
                  #{latest.round}
                </div>
              </div>
              <div>
                <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--text-muted)" }}>
                  emitted
                </div>
                <div style={{ fontFamily: "var(--font-display)", fontSize: 28, fontWeight: 600 }}>
                  {timeAgo(latest.timestamp)}
                </div>
              </div>
            </div>
            <div className="hex-output" style={{ marginTop: 14 }}>{latest.randomness}</div>
          </>
        ) : (
          <div style={{ marginTop: 14, color: "var(--text-muted)", fontSize: 13 }}>
            waiting for the first round…
          </div>
        )}
      </div>

      {history.length > 0 && (
        <>
          <div className="section-heading">recent rounds</div>
          <div className="source-grid">
            {history.map((r) => (
              <div key={r.round} className="source-card">
                <div className="row1">
                  <span className="source-name">Round #{r.round}</span>
                  <span className="badge">{timeAgo(r.timestamp)}</span>
                </div>
                <div className="source-meta" style={{ marginTop: 10 }}>
                  <span style={{ wordBreak: "break-all" }}>{r.randomness.slice(0, 20)}…</span>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="section-heading">verify the chain</div>
      <div className="output-panel">
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          <button className="btn-primary" onClick={handleVerifyChain} disabled={checking}>
            {checking ? "Checking…" : "Verify entire history"}
          </button>
          {chainStatus && (
            <span style={{ fontFamily: "var(--font-mono)", fontSize: 13, color: chainStatus.valid ? "#5be08a" : "#ff6b6b" }}>
              {chainStatus.valid
                ? `valid — ${chainStatus.checkedRounds} rounds checked`
                : `broken at round ${chainStatus.brokenAtRound ?? "?"} (${chainStatus.reason})`}
            </span>
          )}
        </div>
        <div className="output-footnote">
          Re-derives every round's signature from genesis and confirms each
          links to the one before it — this recomputation happens
          server-side today; for true independence, run the same check
          against your own copy of the rounds and the public key below.
        </div>
      </div>

      <div className="section-heading">public key</div>
      <div className="output-panel">
        <div className="hex-output" style={{ whiteSpace: "pre-wrap" }}>{publicKey || "loading…"}</div>
        <div className="output-controls" style={{ marginTop: 12 }}>
          <button className="btn-ghost" onClick={handleCopyKey}>{copied ? "Copied" : "Copy"}</button>
          <button className="btn-ghost" onClick={handleDownloadKey}>Download .pem</button>
        </div>
        <div className="output-footnote">
          This key is generated once and persists across restarts. Cache it
          — you never need to re-fetch it to verify future rounds.
        </div>
      </div>

      <div className="section-heading">verify it yourself</div>
      <div className="output-panel">
        <pre className="raw-json">{VERIFY_SNIPPET}</pre>
      </div>

      <div className="footer">
        <p>
          <strong>Honest scope note:</strong> real League of Entropy /
          drand require a threshold of independent operators to jointly
          sign each round, so no single party can bias or predict it. This
          is the realistic single-operator version — signed and chained,
          so tampering is detectable, but one operator with full control
          of this server could still delay an unfavorable round, or
          rewrite history if they also control the datastore. Federating
          with independent co-signers is the natural next step; see
          <code> docs/BEACON_FEDERATION.md</code> in the repo.
        </p>
      </div>
    </div>
  );
}
