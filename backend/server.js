import "dotenv/config";
import express from "express";
import cors from "cors";
import { createServer } from "node:http";
import { WebSocketServer } from "ws";

import { EntropyPool } from "./src/entropyPool.js";
import * as osRandom from "./src/sources/osRandom.js";
import * as timingJitter from "./src/sources/timingJitter.js";
import * as networkJitter from "./src/sources/networkJitter.js";
import * as atmosphericNoise from "./src/sources/atmosphericNoise.js";

import { generateApiKey, requireApiKey, requireAdmin } from "./src/auth.js";
import { store } from "./src/store.js";
import {
  createDraw,
  revealDraw,
  getDrawPublic,
  verifyDraw,
  verifyChainIntegrity,
} from "./src/draws.js";
import {
  billingConfigured,
  createCheckoutSession,
  verifyWebhookSignature,
  handleWebhookEvent,
} from "./src/billing.js";
import {
  startBeacon,
  getLatestRound,
  getRound,
  getPublicKeyPem,
  verifyChain as verifyBeaconChain,
} from "./src/beacon.js";
import {
  registerIdentity,
  fetchBundle,
  fetchIdentityKey,
  relayMessage,
  fetchAndClearMessages,
} from "./src/e2ee.js";

const PORT = process.env.PORT || 4000;
const PUBLIC_BASE_URL = process.env.PUBLIC_BASE_URL || "http://localhost:5173";
const app = express();
app.use(cors());

const pool = new EntropyPool();

// ---- Start server-side sources -------------------------------------------
osRandom.start(pool);
timingJitter.start(pool);
networkJitter.start(pool);
atmosphericNoise.start(pool);

const BEACON_INTERVAL_MS = parseInt(process.env.BEACON_INTERVAL_MS, 10) || 30000;

// =============================================================================
// Billing webhook needs the RAW request body for Stripe signature
// verification, so it must be registered with express.raw() *before* the
// global express.json() middleware below -- Express matches routes in the
// order they're declared, regardless of how they're grouped in the file.
// =============================================================================
app.post(
  "/api/v1/billing/webhook",
  express.raw({ type: "application/json" }),
  async (req, res) => {
    let event;
    try {
      event = verifyWebhookSignature(req.body, req.header("stripe-signature"));
    } catch (err) {
      if (err.code === "webhook_not_configured") {
        return res.status(501).json({ error: "webhook_not_configured" });
      }
      return res.status(400).json({ error: "invalid_signature" });
    }
    const result = await handleWebhookEvent(event);
    res.json(result);
  }
);

app.use(express.json({ limit: "64kb" }));

// ---- Small in-memory rate limiter for the (unauthenticated) demo route ----
const contributionCounts = new Map();
const WINDOW_MS = 10_000;
const MAX_PER_WINDOW = 40;

function rateLimited(ip) {
  const now = Date.now();
  const entry = contributionCounts.get(ip) || { count: 0, windowStart: now };
  if (now - entry.windowStart > WINDOW_MS) {
    entry.count = 0;
    entry.windowStart = now;
  }
  entry.count += 1;
  contributionCounts.set(ip, entry);
  return entry.count > MAX_PER_WINDOW;
}

// =============================================================================
// Demo / dashboard API (unauthenticated) -- the original LavaLamp-style
// visualization endpoints. Kept as-is for the live demo page.
// =============================================================================
app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", uptimeSeconds: process.uptime() });
});

app.get("/api/sources", (_req, res) => {
  res.json({ sources: pool.getStatus() });
});

app.get("/api/random", (req, res) => {
  const bytes = Math.min(Math.max(parseInt(req.query.bytes, 10) || 32, 1), 1024);
  const output = pool.extract(bytes);
  res.json({
    hex: output.toString("hex"),
    bytes,
    generatedAt: new Date().toISOString(),
    sources: pool.getStatus(),
    disclaimer:
      "Educational multi-source demo. Not an audited RNG -- for provably " +
      "fair, auditable randomness use the /api/v1/draws product API instead.",
  });
});

app.post("/api/entropy/contribute", (req, res) => {
  const ip = req.ip || "unknown";
  if (rateLimited(ip)) return res.status(429).json({ error: "rate_limited" });
  const { label, sampleHex } = req.body || {};
  if (
    typeof label !== "string" ||
    !/^client_[a-z_]{1,32}$/.test(label) ||
    typeof sampleHex !== "string" ||
    !/^[0-9a-f]{2,256}$/i.test(sampleHex)
  ) {
    return res.status(400).json({ error: "invalid_contribution" });
  }
  pool.contribute(label, Buffer.from(sampleHex, "hex"), {
    kind: "client",
    quality: "supplementary",
  });
  res.status(202).json({ accepted: true });
});

// =============================================================================
// Product API: LavaBeacon -- provably-fair draws
// =============================================================================

/** Operator-issued key (manual/testing path -- the self-serve path is the
 *  Stripe webhook below, which mints a key automatically on payment). */
app.post("/api/v1/keys", requireAdmin, (req, res) => {
  const { ownerEmail, plan } = req.body || {};
  const { apiKey, record } = generateApiKey({ ownerEmail, plan });
  res.status(201).json({ apiKey, id: record.id, plan: record.plan });
});

app.get("/api/v1/usage", requireApiKey, (req, res) => {
  res.json(store.getUsage(req.apiKeyId));
});

/** Step 1: COMMIT. Publishes a hash of a secret before any outcome exists. */
app.post("/api/v1/draws", requireApiKey, (req, res) => {
  const { customerSeed, min, max, bytes } = req.body || {};
  const draw = createDraw(pool, {
    apiKeyId: req.apiKeyId,
    customerSeed,
    min,
    max,
    bytes,
  });
  res.status(201).json(draw);
});

/** Step 2: REVEAL. Only the key that created the draw may reveal it. */
app.post("/api/v1/draws/:id/reveal", requireApiKey, (req, res) => {
  const existing = getDrawPublic(req.params.id);
  if (!existing) return res.status(404).json({ error: "not_found" });
  const owned = store.getDraw(req.params.id)?.apiKeyId === req.apiKeyId;
  if (!owned) return res.status(403).json({ error: "not_owner" });
  const revealed = revealDraw(pool, req.params.id);
  res.json(revealed);
});

/** Step 3a: fetch a draw (public -- anyone can look up a draw by id). */
app.get("/api/v1/draws/:id", (req, res) => {
  const draw = getDrawPublic(req.params.id);
  if (!draw) return res.status(404).json({ error: "not_found" });
  res.json(draw);
});

/** Step 3b: VERIFY. Public, independent recomputation of both hashes. */
app.get("/api/v1/draws/:id/verify", (req, res) => {
  const result = verifyDraw(req.params.id);
  if (!result) return res.status(404).json({ error: "not_found" });
  res.json(result);
});

/** Public, whole-history integrity check across every draw ever created. */
app.get("/api/v1/chain/verify", (_req, res) => {
  res.json(verifyChainIntegrity());
});

// =============================================================================
// Public randomness beacon -- signed, chained rounds emitted on a schedule,
// independent of any individual API request. See src/beacon.js.
// =============================================================================
app.get("/api/v1/beacon/latest", (_req, res) => {
  const round = getLatestRound();
  if (!round) return res.status(503).json({ error: "beacon_not_ready" });
  res.json(round);
});

app.get("/api/v1/beacon/rounds/:round", (req, res) => {
  const n = parseInt(req.params.round, 10);
  if (!Number.isFinite(n)) return res.status(400).json({ error: "invalid_round" });
  const round = getRound(n);
  if (!round) return res.status(404).json({ error: "not_found" });
  res.json(round);
});

app.get("/api/v1/beacon/public-key", (_req, res) => {
  res.type("text/plain").send(getPublicKeyPem());
});

app.get("/api/v1/beacon/chain/verify", (_req, res) => {
  res.json(verifyBeaconChain());
});

// =============================================================================
// E2EE relay -- public key directory + ciphertext mailbox, scoped per API
// key (an integrating app's own users live in their own namespace). See
// src/e2ee.js: this layer never receives a private key or plaintext.
// =============================================================================
app.post("/api/v1/e2ee/identities", requireApiKey, (req, res) => {
  const result = registerIdentity(req.apiKeyId, req.body || {});
  if (result.error) return res.status(400).json(result);
  res.status(201).json(result);
});

/** Starts a session with someone: identity key + one fresh one-time prekey. */
app.get("/api/v1/e2ee/identities/:userId/bundle", requireApiKey, (req, res) => {
  const result = fetchBundle(req.apiKeyId, req.params.userId);
  if (result.error) return res.status(404).json(result);
  res.json(result);
});

/** Just the identity key -- used when decrypting, never consumes a prekey. */
app.get("/api/v1/e2ee/identities/:userId", requireApiKey, (req, res) => {
  const result = fetchIdentityKey(req.apiKeyId, req.params.userId);
  if (result.error) return res.status(404).json(result);
  res.json(result);
});

app.post("/api/v1/e2ee/messages", requireApiKey, (req, res) => {
  const result = relayMessage(req.apiKeyId, req.body || {});
  if (result.error) return res.status(400).json(result);
  res.status(201).json(result);
});

app.get("/api/v1/e2ee/messages/:userId", requireApiKey, (req, res) => {
  res.json({ messages: fetchAndClearMessages(req.apiKeyId, req.params.userId) });
});

// ---- Public demo variant (no API key) for the /encrypt browser demo -------
// Same relay logic, fixed "demo-public" namespace, rate-limited like the
// entropy dashboard's unauthenticated routes above.
const DEMO_APP_ID = "demo-public";

app.post("/api/demo/e2ee/identities", (req, res) => {
  if (rateLimited(req.ip || "unknown")) return res.status(429).json({ error: "rate_limited" });
  const result = registerIdentity(DEMO_APP_ID, req.body || {});
  if (result.error) return res.status(400).json(result);
  res.status(201).json(result);
});

app.get("/api/demo/e2ee/identities/:userId/bundle", (req, res) => {
  const result = fetchBundle(DEMO_APP_ID, req.params.userId);
  if (result.error) return res.status(404).json(result);
  res.json(result);
});

app.get("/api/demo/e2ee/identities/:userId", (req, res) => {
  const result = fetchIdentityKey(DEMO_APP_ID, req.params.userId);
  if (result.error) return res.status(404).json(result);
  res.json(result);
});

app.post("/api/demo/e2ee/messages", (req, res) => {
  if (rateLimited(req.ip || "unknown")) return res.status(429).json({ error: "rate_limited" });
  const result = relayMessage(DEMO_APP_ID, req.body || {});
  if (result.error) return res.status(400).json(result);
  res.status(201).json(result);
});

app.get("/api/demo/e2ee/messages/:userId", (req, res) => {
  res.json({ messages: fetchAndClearMessages(DEMO_APP_ID, req.params.userId) });
});

// ---- Billing (checkout) -----------------------------------------------------
app.post("/api/v1/billing/checkout", async (req, res) => {
  if (!billingConfigured()) {
    return res.status(501).json({
      error: "billing_not_configured",
      message:
        "This instance hasn't been connected to Stripe yet. Set " +
        "STRIPE_SECRET_KEY and STRIPE_PRICE_ID, or self-host and issue " +
        "keys via POST /api/v1/keys with an admin token.",
    });
  }
  const { email } = req.body || {};
  if (!email) return res.status(400).json({ error: "email_required" });
  try {
    const session = await createCheckoutSession({
      email,
      successUrl: `${PUBLIC_BASE_URL}/?checkout=success`,
      cancelUrl: `${PUBLIC_BASE_URL}/?checkout=cancelled`,
    });
    res.json({ url: session.url });
  } catch (err) {
    res.status(502).json({ error: "checkout_failed", message: err.message });
  }
});

// =============================================================================
// WebSocket live feed (demo dashboard only)
// =============================================================================
const server = createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });

function broadcast(obj) {
  const payload = JSON.stringify(obj);
  for (const client of wss.clients) {
    if (client.readyState === client.OPEN) client.send(payload);
  }
}

pool.on("contribution", (event) => broadcast({ type: "contribution", event }));

startBeacon(pool, {
  intervalMs: BEACON_INTERVAL_MS,
  onRound: (round) => broadcast({ type: "beacon_round", round }),
});

setInterval(() => {
  broadcast({ type: "snapshot", sources: pool.getStatus() });
}, 2000);

wss.on("connection", (ws) => {
  ws.send(JSON.stringify({ type: "snapshot", sources: pool.getStatus() }));
});

server.listen(PORT, () => {
  console.log(`LavaBeacon backend listening on http://localhost:${PORT}`);
  console.log(`WebSocket feed at ws://localhost:${PORT}/ws`);
  console.log(
    `Billing: ${billingConfigured() ? "configured" : "not configured (self-host mode)"}`
  );
});
