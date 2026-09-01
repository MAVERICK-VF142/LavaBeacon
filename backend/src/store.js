import fs from "node:fs";
import path from "node:path";

const DATA_DIR = path.join(process.cwd(), "data");
const DB_PATH = path.join(DATA_DIR, "db.json");

function loadDb() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_PATH)) {
    const initial = {
      apiKeys: {},
      draws: {},
      chainHead: "0".repeat(64),
      beaconKeyPair: null,
      beaconRounds: {},
      beaconLatestRound: 0,
      e2eeIdentities: {},
      e2eeMessages: {},
    };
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

  // ---- Randomness beacon --------------------------------------------
  getBeaconKeyPair() {
    return db.beaconKeyPair || null;
  },
  setBeaconKeyPair(kp) {
    db.beaconKeyPair = kp;
    persist();
  },
  saveBeaconRound(round) {
    db.beaconRounds[round.round] = round;
    db.beaconLatestRound = round.round;
    persist();
  },
  getBeaconRound(roundNumber) {
    return db.beaconRounds[roundNumber] || null;
  },
  getLatestBeaconRound() {
    return db.beaconRounds[db.beaconLatestRound] || null;
  },
  listBeaconRounds() {
    return Object.values(db.beaconRounds).sort((a, b) => a.round - b.round);
  },

  // ---- E2EE relay ------------------------------------------------------
  // Everything below stores PUBLIC keys and CIPHERTEXT only. There is no
  // code path anywhere in this file that could store or return a private
  // key or plaintext -- that data structurally never reaches the server.
  upsertIdentity(userId, appId, record) {
    const key = `${appId}:${userId}`;
    db.e2eeIdentities[key] = { ...record, userId, appId, updatedAt: Date.now() };
    persist();
    return db.e2eeIdentities[key];
  },
  getIdentity(userId, appId) {
    return db.e2eeIdentities[`${appId}:${userId}`] || null;
  },
  /** Pops one unused one-time prekey for this identity (consumes it). */
  consumePrekey(userId, appId) {
    const key = `${appId}:${userId}`;
    const identity = db.e2eeIdentities[key];
    if (!identity) return null;
    const idx = identity.prekeys.findIndex((p) => !p.used);
    if (idx === -1) return null;
    identity.prekeys[idx].used = true;
    persist();
    return identity.prekeys[idx];
  },
  remainingPrekeyCount(userId, appId) {
    const identity = db.e2eeIdentities[`${appId}:${userId}`];
    if (!identity) return 0;
    return identity.prekeys.filter((p) => !p.used).length;
  },

  saveMessage(appId, message) {
    const key = `${appId}:${message.toUserId}`;
    if (!db.e2eeMessages[key]) db.e2eeMessages[key] = [];
    db.e2eeMessages[key].push(message);
    persist();
    return message;
  },
  popMessages(appId, userId) {
    const key = `${appId}:${userId}`;
    const messages = db.e2eeMessages[key] || [];
    db.e2eeMessages[key] = [];
    persist();
    return messages;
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
