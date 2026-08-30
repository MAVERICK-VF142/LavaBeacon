import { useState } from "react";
import { fetchRandom } from "../lib/api.js";

const OPTIONS = [16, 32, 64, 128];

export default function OutputPanel() {
  const [bytes, setBytes] = useState(32);
  const [hex, setHex] = useState("");
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState(null);

  async function handleGenerate() {
    setLoading(true);
    setError(null);
    setCopied(false);
    try {
      const result = await fetchRandom(bytes);
      setHex(result.hex);
    } catch (e) {
      setError("Couldn't reach the backend — is it running on :4000?");
    } finally {
      setLoading(false);
    }
  }

  function handleCopy() {
    if (!hex) return;
    navigator.clipboard.writeText(hex).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  function handleDownload() {
    if (!hex) return;
    const blob = new Blob([hex], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `entropy-lab-${bytes}bytes.hex`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="output-panel">
      <div className="output-controls">
        <div className="byte-select">
          {OPTIONS.map((n) => (
            <button
              key={n}
              className={n === bytes ? "active" : ""}
              onClick={() => setBytes(n)}
            >
              {n}B
            </button>
          ))}
        </div>
        <button className="btn-primary" onClick={handleGenerate} disabled={loading}>
          {loading ? "Mixing pool…" : "Generate random bytes"}
        </button>
        {hex && (
          <>
            <button className="btn-ghost" onClick={handleCopy}>
              {copied ? "Copied" : "Copy"}
            </button>
            <button className="btn-ghost" onClick={handleDownload}>
              Download
            </button>
          </>
        )}
      </div>

      {error && (
        <div style={{ color: "#ff9c9c", fontSize: 13, marginTop: 12 }}>
          {error}
        </div>
      )}

      {hex && <div className="hex-output">{hex}</div>}

      <div className="output-footnote">
        Output is extracted from the pool with an HMAC-based expansion and
        the pool state is ratcheted forward afterward, so this value can't
        be used to derive past or future output. It's an educational
        multi-source demo, not an audited RNG — don't use it as the sole
        source of cryptographic keys.
      </div>
    </div>
  );
}
