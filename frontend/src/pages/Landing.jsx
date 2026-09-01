import { useState } from "react";
import { Link } from "react-router-dom";
import { startCheckout } from "../lib/api.js";

const TIERS = [
  {
    name: "Free",
    price: "$0",
    period: "/mo",
    blurb: "Read the public beacon, test draws.",
    features: ["Unlimited beacon reads", "100 draws / month", "Public verify endpoints"],
  },
  {
    name: "Pro",
    price: "$29",
    period: "/mo",
    blurb: "For live raffles, giveaways, game seeds.",
    features: [
      "10,000 draws / month",
      "Everything in Free",
      "Chain-of-custody across all draws",
      "Email support",
    ],
    highlighted: true,
  },
  {
    name: "Enterprise",
    price: "Custom",
    period: "",
    blurb: "For regulated or high-stakes draws.",
    features: [
      "Volume pricing",
      "External commitment anchoring",
      "SLA + audit support",
    ],
  },
];

export default function Landing() {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState(null); // null | 'loading' | 'not_configured' | 'error'
  const [verifyId, setVerifyId] = useState("");

  async function handleCheckout(e) {
    e.preventDefault();
    if (!email) return;
    setStatus("loading");
    const result = await startCheckout(email);
    if (result.ok && result.url) {
      window.location.href = result.url;
      return;
    }
    setStatus(result.error === "billing_not_configured" ? "not_configured" : "error");
  }

  return (
    <div className="app">
      <div className="hero">
        <span className="eyebrow">LavaBeacon</span>
        <h1>Public randomness infrastructure, verifiable by anyone</h1>
        <p>
          A signed, chained random value published on a fixed schedule —
          no account, no request needed, in the spirit of drand and
          NIST's beacon. Mixed live from six independent software entropy
          sources. Need a private, on-demand draw instead (a raffle
          winner, a game seed)? The same commit-reveal-verify machinery
          powers that too — see below.
        </p>
      </div>

      <div className="output-panel" style={{ marginTop: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <div>
            <div style={{ fontFamily: "var(--font-display)", fontWeight: 500, fontSize: 15 }}>
              Watch it run right now
            </div>
            <div style={{ color: "var(--text-muted)", fontSize: 13, marginTop: 2 }}>
              Live rounds, chain verification, and the public key to check
              them yourself.
            </div>
          </div>
          <Link to="/beacon" className="btn-primary" style={{ textDecoration: "none", display: "inline-block" }}>
            Open the beacon
          </Link>
        </div>
      </div>

      <div className="section-heading">private draws: commit → reveal → verify</div>
      <div className="how-it-works">
        <div className="how-step">
          <span className="how-number">1</span>
          <div>
            <div className="how-title">Commit</div>
            <div className="how-desc">
              We generate a secret and publish only its hash — before your
              draw's outcome exists in any form.
            </div>
          </div>
        </div>
        <div className="how-step">
          <span className="how-number">2</span>
          <div>
            <div className="how-title">Reveal</div>
            <div className="how-desc">
              When you're ready, we mix the secret with live entropy and
              publish the secret, the result, and how it was derived.
            </div>
          </div>
        </div>
        <div className="how-step">
          <span className="how-number">3</span>
          <div>
            <div className="how-title">Verify</div>
            <div className="how-desc">
              Anyone — not just you — can recompute both hashes and confirm
              the result matches what was committed to.
            </div>
          </div>
        </div>
      </div>

      <div className="section-heading">try it</div>
      <div className="output-panel">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (verifyId) window.location.href = `/verify/${verifyId}`;
          }}
          className="verify-form"
        >
          <input
            className="verify-input"
            placeholder="Paste a draw ID to verify it"
            value={verifyId}
            onChange={(e) => setVerifyId(e.target.value)}
          />
          <button className="btn-ghost" type="submit">
            Verify a draw
          </button>
        </form>
        <div className="output-footnote">
          No draw ID handy? <Link to="/demo">See the live entropy dashboard</Link> instead.
        </div>
      </div>

      <div className="section-heading">pricing</div>
      <div className="pricing-grid">
        {TIERS.map((tier) => (
          <div
            key={tier.name}
            className={`pricing-card ${tier.highlighted ? "highlighted" : ""}`}
          >
            <div className="pricing-name">{tier.name}</div>
            <div className="pricing-price">
              {tier.price}
              <span className="pricing-period">{tier.period}</span>
            </div>
            <div className="pricing-blurb">{tier.blurb}</div>
            <ul className="pricing-features">
              {tier.features.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className="section-heading">get an api key</div>
      <div className="output-panel">
        <form onSubmit={handleCheckout} className="verify-form">
          <input
            className="verify-input"
            type="email"
            placeholder="you@company.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <button className="btn-primary" type="submit" disabled={status === "loading"}>
            {status === "loading" ? "Redirecting…" : "Subscribe"}
          </button>
        </form>
        {status === "not_configured" && (
          <div className="output-footnote">
            Billing isn't connected on this instance yet. If you're
            self-hosting, issue a key directly with{" "}
            <code>POST /api/v1/keys</code> using your admin token — see the
            README.
          </div>
        )}
        {status === "error" && (
          <div className="output-footnote">
            Something went wrong starting checkout. Please try again.
          </div>
        )}
      </div>

      <div className="footer">
        <p>
          LavaBeacon's guarantee is narrower than it might sound: the
          product is <em>tamper-evident</em>, not a source of cryptographic
          secrecy. It's built for use cases where the value is proving a
          result wasn't rigged — raffles, giveaways, game seeds — not for
          generating encryption keys or session secrets. For those, use an
          audited CSPRNG directly.
        </p>
      </div>
    </div>
  );
}
