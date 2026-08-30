const DISPLAY = {
  os_csprng: {
    name: "OS CSPRNG",
    desc: "Node's crypto.randomBytes — the audited baseline.",
  },
  timing_jitter: {
    name: "Scheduler jitter",
    desc: "Nanosecond drift in the server's event loop.",
  },
  network_jitter: {
    name: "Network RTT jitter",
    desc: "Round-trip timing noise to public hosts.",
  },
  atmospheric_noise: {
    name: "Atmospheric noise",
    desc: "random.org, with a NIST beacon fallback.",
  },
  client_mouse_jitter: {
    name: "Mouse jitter",
    desc: "Your cursor's micro-movements, hashed in-browser.",
  },
  client_timing_jitter: {
    name: "Browser timing jitter",
    desc: "setTimeout(0) drift measured in your browser.",
  },
};

function timeAgo(ts) {
  if (!ts) return "—";
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 2) return "just now";
  if (s < 60) return `${s}s ago`;
  return `${Math.round(s / 60)}m ago`;
}

export default function SourceCard({ label, stats }) {
  const meta = DISPLAY[label] || { name: label, desc: "" };
  const bits = stats?.lastEstimatedBitsPerByte ?? 0;
  const qualityBadge =
    stats?.quality === "high"
      ? "high"
      : stats?.quality === "diversity-only"
      ? "diversity"
      : "";

  return (
    <div className="source-card">
      <div className="row1">
        <span className="source-name">{meta.name}</span>
        {stats && (
          <span className={`badge ${qualityBadge}`}>{stats.kind}</span>
        )}
      </div>
      <div style={{ color: "var(--text-muted)", fontSize: 12, marginTop: 4 }}>
        {meta.desc}
      </div>
      {stats ? (
        <>
          <div className="bits-bar-track">
            <div
              className="bits-bar-fill"
              style={{ width: `${Math.min(100, (bits / 8) * 100)}%` }}
            />
          </div>
          <div className="source-meta">
            <span>{bits.toFixed(2)} bits/byte (est.)</span>
            <span>{timeAgo(stats.lastUpdate)}</span>
          </div>
        </>
      ) : (
        <div style={{ marginTop: 14, fontSize: 12, color: "var(--text-muted)" }}>
          waiting for first sample…
        </div>
      )}
    </div>
  );
}
