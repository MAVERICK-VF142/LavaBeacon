import crypto from "node:crypto";
import { store } from "./store.js";

function hashKey(key) {
  return crypto.createHash("sha256").update(key).digest("hex");
}

/**
 * Generates a new API key. The raw key is returned exactly once, at
 * creation time — only its hash is persisted, same as a password.
 */
export function generateApiKey({
  ownerEmail = null,
  plan = "free",
  stripeSubscriptionItemId = null,
} = {}) {
  const raw = "lb_" + crypto.randomBytes(24).toString("hex"); // lb = LavaBeacon
  const record = {
    id: crypto.randomUUID(),
    hash: hashKey(raw),
    ownerEmail,
    plan,
    stripeSubscriptionItemId,
    createdAt: Date.now(),
    usageCount: 0,
    revoked: false,
  };
  store.createApiKey(record);
  return { apiKey: raw, record };
}

export function requireApiKey(req, res, next) {
  const key = req.header("x-api-key");
  if (!key) return res.status(401).json({ error: "missing_api_key" });
  const record = store.getApiKeyByHash(hashKey(key));
  if (!record || record.revoked) {
    return res.status(401).json({ error: "invalid_api_key" });
  }
  store.incrementUsage(record.id);
  req.apiKeyId = record.id;
  req.apiKeyPlan = record.plan;
  next();
}

/** Gate for operator-only endpoints (issuing keys manually, etc). */
export function requireAdmin(req, res, next) {
  const token = req.header("authorization")?.replace(/^Bearer\s+/i, "");
  if (!process.env.ADMIN_TOKEN || token !== process.env.ADMIN_TOKEN) {
    return res.status(401).json({ error: "unauthorized" });
  }
  next();
}
