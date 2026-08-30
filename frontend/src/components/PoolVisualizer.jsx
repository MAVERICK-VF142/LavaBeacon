import { useEffect, useRef } from "react";

const BLOB_COUNT = 7;

function hexByte(hex, i) {
  return parseInt(hex.substr(i * 2, 2) || "00", 16);
}

/**
 * Renders the combined entropy pool as drifting, merging blobs (the classic
 * "goo" CSS trick). Each time a real contribution event arrives from the
 * backend, its digest bytes nudge one blob's velocity and hue — so the
 * motion you see is a visualization *of* the entropy pool, not an
 * independent source of it. Nothing drawn here is ever sampled back in.
 */
export default function PoolVisualizer({ lastEvent, connectionStatus, digestPreview }) {
  const frameRef = useRef(null);
  const blobRefs = useRef([]);
  const stateRef = useRef(
    Array.from({ length: BLOB_COUNT }, (_, i) => ({
      x: Math.random(),
      y: Math.random(),
      vx: (Math.random() - 0.5) * 0.0006,
      vy: (Math.random() - 0.5) * 0.0006,
      r: 60 + Math.random() * 70,
      hue: 18 + i * 12,
    }))
  );

  // Animate drift continuously.
  useEffect(() => {
    let raf;
    function tick() {
      const frame = frameRef.current;
      if (frame) {
        const { width, height } = frame.getBoundingClientRect();
        stateRef.current.forEach((b, i) => {
          b.x += b.vx;
          b.y += b.vy;
          if (b.x < -0.1 || b.x > 1.1) b.vx *= -1;
          if (b.y < -0.1 || b.y > 1.1) b.vy *= -1;
          // gentle damping toward the frame
          b.vx += (0.5 - b.x) * 0.000015;
          b.vy += (0.5 - b.y) * 0.000015;

          const el = blobRefs.current[i];
          if (el) {
            const px = b.x * width - b.r / 2;
            const py = b.y * height - b.r / 2;
            el.style.transform = `translate(${px}px, ${py}px)`;
            el.style.width = `${b.r}px`;
            el.style.height = `${b.r}px`;
            el.style.background = `radial-gradient(circle at 35% 30%, hsl(${b.hue} 95% 65%), hsl(${b.hue + 40} 85% 45%))`;
          }
        });
      }
      raf = requestAnimationFrame(tick);
    }
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  // React to real entropy contribution events.
  useEffect(() => {
    if (!lastEvent?.poolDigestPreview) return;
    const hex = lastEvent.poolDigestPreview;
    const b0 = hexByte(hex, 0);
    const b1 = hexByte(hex, 1);
    const b2 = hexByte(hex, 2);
    const b3 = hexByte(hex, 3);

    const idx = b0 % BLOB_COUNT;
    const blob = stateRef.current[idx];
    blob.vx += (b1 - 128) / 128 * 0.0009;
    blob.vy += (b2 - 128) / 128 * 0.0009;
    blob.hue = (blob.hue + b3 / 255 * 40) % 360;
  }, [lastEvent]);

  return (
    <div className="pool-frame">
      <div className="pool-meta">
        <span className={`dot ${connectionStatus === "connected" ? "" : "off"}`} />
        {connectionStatus === "connected" ? "live" : "reconnecting…"}
      </div>
      <div className="pool-canvas" ref={frameRef}>
        {Array.from({ length: BLOB_COUNT }).map((_, i) => (
          <div
            key={i}
            className="blob"
            ref={(el) => (blobRefs.current[i] = el)}
          />
        ))}
      </div>
      <div className="pool-caption">
        pool digest: {digestPreview || "————————"} · visualization only, not
        itself sampled as a source
      </div>
    </div>
  );
}
