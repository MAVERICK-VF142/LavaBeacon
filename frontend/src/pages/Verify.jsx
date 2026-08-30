import { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { verifyDrawPublic } from "../lib/api.js";

function CheckRow({ label, ok, detail }) {
  return (
    <div className="verify-row">
      <span className={`verify-icon ${ok ? "pass" : "fail"}`}>
        {ok ? "✓" : "✕"}
      </span>
      <div>
        <div className="verify-label">{label}</div>
        {detail && <div className="verify-detail">{detail}</div>}
      </div>
    </div>
  );
}

export default function Verify() {
  const { id: idParam } = useParams();
  const navigate = useNavigate();
  const [id, setId] = useState(idParam || "");
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  async function runVerify(targetId) {
    if (!targetId) return;
    setLoading(true);
    setError(null);
    setData(null);
    try {
      const result = await verifyDrawPublic(targetId);
      setData(result);
    } catch (e) {
      setError(
        e.status === 404
          ? "No draw found with that ID."
          : "Couldn't reach the verification service."
      );
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    navigate(`/verify/${id}`);
    runVerify(id);
  }

  // Auto-run when arriving with an id already in the URL.
  useEffect(() => {
    if (idParam) runVerify(idParam);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idParam]);

  return (
    <div className="app">
      <div className="hero">
        <span className="eyebrow">Verification</span>
        <h1>Audit any draw</h1>
        <p>
          Every draw publishes a commitment before its outcome exists, and
          the secret + result once it's revealed. Paste a draw ID below to
          independently recompute both — this page trusts nothing the API
          says about validity; it just shows you the raw fields so you (or
          anyone) can check the math.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="verify-form">
        <input
          className="verify-input"
          placeholder="Draw ID, e.g. 48b04dc4-a89a-4b9b-bd20-e0757bfc4e9e"
          value={id}
          onChange={(e) => setId(e.target.value)}
        />
        <button className="btn-primary" type="submit" disabled={loading}>
          {loading ? "Checking…" : "Verify"}
        </button>
      </form>

      {error && (
        <div style={{ color: "#ff9c9c", marginTop: 16, fontSize: 14 }}>
          {error}
        </div>
      )}

      {data && data.verifiable === false && (
        <div className="output-panel" style={{ marginTop: 20 }}>
          <p style={{ margin: 0, color: "var(--text-muted)" }}>
            This draw has been committed but not yet revealed — there's
            nothing to verify until the outcome is published.
          </p>
        </div>
      )}

      {data && data.verifiable && (
        <div className="output-panel" style={{ marginTop: 20 }}>
          <div className="verify-checks">
            <CheckRow
              label="Commitment matches revealed secret"
              ok={data.commitmentValid}
              detail={`SHA256(secret) === ${data.commitment.slice(0, 16)}…`}
            />
            <CheckRow
              label="Final digest matches secret + seed + pool output"
              ok={data.digestValid}
              detail={`SHA256(secret‖seed‖pool) === ${data.finalDigestHex.slice(0, 16)}…`}
            />
            <CheckRow
              label="Published result matches the digest"
              ok={data.resultValid}
              detail={`result = ${data.result}`}
            />
          </div>

          <div className="section-heading" style={{ marginTop: 24 }}>
            raw record
          </div>
          <pre className="raw-json">{JSON.stringify(data, null, 2)}</pre>
        </div>
      )}

      <div className="footer">
        <p>
          Verification only proves internal consistency of the stored
          record — that the operator didn't alter the secret, pool output,
          or result independently of each other after committing. It does
          not, by itself, prove the commitment was published at the time
          claimed; for high-stakes draws, cross-check the commitment
          against an external record (a public post, a transparency log)
          made before the reveal.
        </p>
      </div>
    </div>
  );
}
