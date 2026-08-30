import { useEffect, useRef, useState } from "react";
import PoolVisualizer from "../components/PoolVisualizer.jsx";
import SourceCard from "../components/SourceCard.jsx";
import OutputPanel from "../components/OutputPanel.jsx";
import { connectLiveFeed, fetchSources } from "../lib/api.js";
import { startClientEntropyCapture } from "../lib/clientEntropy.js";

const KNOWN_LABELS = [
  "os_csprng",
  "timing_jitter",
  "network_jitter",
  "atmospheric_noise",
  "client_mouse_jitter",
  "client_timing_jitter",
];

export default function Demo() {
  const [sourceMap, setSourceMap] = useState({});
  const [lastEvent, setLastEvent] = useState(null);
  const [status, setStatus] = useState("connecting");
  const digestRef = useRef("");

  useEffect(() => {
    fetchSources()
      .then((sources) => {
        const map = {};
        for (const s of sources) map[s.label] = s;
        setSourceMap(map);
      })
      .catch(() => {});

    const stopFeed = connectLiveFeed({
      onStatus: setStatus,
      onSnapshot: (sources) => {
        const map = {};
        for (const s of sources) map[s.label] = s;
        setSourceMap((prev) => ({ ...prev, ...map }));
      },
      onContribution: (event) => {
        digestRef.current = event.poolDigestPreview;
        setLastEvent(event);
        setSourceMap((prev) => ({ ...prev, [event.label]: event }));
      },
    });

    const stopCapture = startClientEntropyCapture();

    return () => {
      stopFeed();
      stopCapture();
    };
  }, []);

  return (
    <div className="app">
      <div className="hero">
        <span className="eyebrow">Entropy Lab</span>
        <h1>Six sources of noise, one honest random stream</h1>
        <p>
          Software-only entropy, harvested live: your OS's audited RNG,
          server scheduler jitter, network round-trip noise, a public
          atmospheric-noise beacon, and your own mouse and browser timing
          jitter — all mixed with SHA-256 so the result is never weaker
          than its strongest input.
        </p>
      </div>

      <PoolVisualizer
        lastEvent={lastEvent}
        connectionStatus={status}
        digestPreview={digestRef.current}
      />

      <div className="section-heading">live sources</div>
      <div className="source-grid">
        {KNOWN_LABELS.map((label) => (
          <SourceCard key={label} label={label} stats={sourceMap[label]} />
        ))}
      </div>

      <div className="section-heading">generate</div>
      <OutputPanel />

      <div className="footer">
        <p>
          <strong>What this is:</strong> a demonstration of combining
          multiple weak/observable noise sources with a strong baseline
          (the OS CSPRNG) via one-way hashing, in the spirit of Cloudflare's
          LavaRand — but sourced entirely from software and network jitter
          instead of a wall of lava lamps.
        </p>
        <p>
          <strong>What this isn't:</strong> an audited random number
          generator. The per-source "bits/byte" numbers are a rough Shannon
          estimate for the dashboard, not a certified NIST SP 800-90B
          entropy assessment. random.org and the NIST beacon are{" "}
          <em>public</em> values — useful for diversity, never for secrecy —
          which is exactly why they're only ever mixed in alongside the
          OS CSPRNG, never used alone.
        </p>
      </div>
    </div>
  );
}
