import fs from "node:fs";
import path from "node:path";

const DATA_DIR = path.join(process.cwd(), "data");
const DB_PATH = path.join(DATA_DIR, "db.json");

function loadDb() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_PATH)) {
    const initial = { apiKeys: {}, draws: {}, chainHead: "0".repeat(64) };
    fs.writeFileSync(DB_PATH, JSON.stringify(initial, null, 2));
    return initial;
  }
  return JSON.parse(fs.readFileSync(DB_PATH, "utf8"));
}

const db = loadDb();

function persist() {
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2));
}

/**
 * MVP persistence: a single JSON file, rewritten on every write.
 * Fine for a self-hosted / early-stage product; swap for Postgres or
 * SQLite once draw volume or concurrent writers make that a bottleneck.
 * The shape here (flat records keyed by id) is designed to translate
 * directly into two tables (api_keys, draws) later.
 */
export const store = {
  createApiKey(record) {
    db.apiKeys[record.id] = record;
    persist();
    return record;
  },
  getApiKeyByHash(hash) {
    return Object.values(db.apiKeys).find((k) => k.hash === hash) || null;
  },
  incrementUsage(keyId) {
    const k = db.apiKeys[keyId];
    if (!k) return;
    k.usageCount = (k.usageCount || 0) + 1;
    k.lastUsedAt = Date.now();
    persist();
  },
  getUsage(keyId) {
    const k = db.apiKeys[keyId];
    return k ? { usageCount: k.usageCount || 0, plan: k.plan } : null;
  },

  getChainHead() {
    return db.chainHead || "0".repeat(64);
  },
  setChainHead(hash) {
    db.chainHead = hash;
    persist();
  },

  createDraw(draw) {
    db.draws[draw.id] = draw;
    persist();
    return draw;
  },
  getDraw(id) {
    return db.draws[id] || null;
  },
  listAllDraws() {
    return Object.values(db.draws).sort((a, b) => a.createdAt - b.createdAt);
  },
  updateDraw(id, patch) {
    db.draws[id] = { ...db.draws[id], ...patch };
    persist();
    return db.draws[id];
  },
};
