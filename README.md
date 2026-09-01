# LavaBeacon

Three related products sharing one honest principle -- don't ask anyone
to trust a claim they can't independently check:

1. **Public randomness beacon** -- a signed, hash-chained random value
   published on a fixed schedule, verifiable by anyone, no account
   needed. In the spirit of drand and NIST's Randomness Beacon.
2. **Private draws** -- on-demand commit-reveal-verify randomness for
   one specific, attributable outcome (a raffle winner, a game seed).
3. **Encryption as a service** -- an E2EE client SDK + relay, where the
   relay only ever sees public keys and ciphertext. Private keys are
   generated on the customer's own app and never touch our servers.

This started as a software-only riff on Cloudflare's LavaRand -- see
`backend/src/entropyPool.js` for the entropy-mixing core and the `/demo`
page for the original live dashboard.

```
┌───────────────────────────┐        ┌────────────────────────────┐
│ backend (Node/Express)    │ REST/WS│ frontend (React + Vite)     │
│  entropy engine:           │◄──────►│  • Landing (pricing, CTA)   │
│   • os_csprng, jitter,     │        │  • Beacon (public rounds)   │
│     network, atmospheric   │        │  • Encrypt (E2EE demo)      │
│  public beacon:            │        │  • Live demo dashboard      │
│   • signed, chained rounds │        │  • Verify (public audit UI) │
│   • fixed-schedule emitter │        └────────────────────────────┘
│  private draws:            │
│   • API keys / auth        │        ┌────────────────────────────┐
│   • commit/reveal/verify   │        │ sdk/ (runs on CUSTOMER app, │
│   • hash chain of draws    │        │ never on our servers)       │
│   • Stripe billing (opt.)  │        │  • X25519 + HKDF + XChaCha  │
│  e2ee relay:                │◄──────►│  • generates identity keys  │
│   • public key directory   │  pubkeys│  • encrypts/decrypts local │
│   • ciphertext mailbox     │  + ct   └────────────────────────────┘
│   • NO crypto capability   │
└───────────────────────────┘
```

## The public beacon: signed, chained, scheduled

`backend/src/beacon.js` emits a new round every `BEACON_INTERVAL_MS`
(default 30s), independent of any request:

1. **Signed** — each round is signed with a stable Ed25519 key
   (generated once, persisted, never regenerated on restart). Fetch the
   public key once (`GET /api/v1/beacon/public-key`) and verify every
   past and future round yourself, forever, without trusting the API on
   each call.
2. **Chained** — each signed message includes the *previous* round's
   signature, so silently rewriting an old round breaks the chain for
   every round after it. `GET /api/v1/beacon/chain/verify` re-derives
   the entire chain from genesis and reports exactly where it breaks, if
   it does.

**Honest scope note:** real League of Entropy / drand require a
*threshold of independent operators* to jointly sign each round, so no
single party can bias or predict it. This is the realistic
single-operator version — signed and chained, so tampering is
detectable, but one operator with full datastore control could still
delay an unfavorable round or rewrite history end-to-end. Federating
with independent co-signers is the natural next step; see
`docs/BEACON_FEDERATION.md` for the design sketch, not a promise.

## Private draws: commit → reveal → verify

For cases where you need one specific, attributable outcome (a raffle
winner, a game seed tied to a customer) rather than a public tick:

1. **Commit** — `POST /api/v1/draws` generates a random secret and
   publishes only `SHA256(secret)`. Nobody, including the operator, can
   retroactively pick a different secret without changing this published
   commitment.
2. **Reveal** — `POST /api/v1/draws/:id/reveal` pulls fresh bytes from
   the live entropy pool, mixes them with the secret and the caller's
   own optional `customerSeed`, and publishes the secret, the pool
   output, and the derived result.
3. **Verify** — `GET /api/v1/draws/:id/verify` is public and
   unauthenticated. It independently recomputes `SHA256(secret)` against
   the commitment, recomputes the final digest, and recomputes the
   result from that digest — three separate checks, so a corrupted
   `result` field alone (not just a corrupted digest) gets caught too.

Every draw also links into a running hash chain
(`prevChainHash`/`chainHash`), so silently rewriting an old draw breaks
the chain for every draw created after it. Check the whole history with
`GET /api/v1/chain/verify`.

### What this guarantees, and what it doesn't

- **Does guarantee:** internal self-consistency. If the secret, pool
  output, or result were altered independently of each other after
  commit, verification fails.
- **Does not guarantee:** that the commitment was truly published at the
  time claimed, if the operator controls the entire datastore and
  rewrites history end-to-end (including the chain). For high-stakes
  draws, anchor the commitment somewhere you don't control after the
  fact — a public post, a transparency log, a blockchain — at commit
  time. This is flagged in the UI, not hidden.
- **Not a secrecy primitive.** `os_csprng` is always mixed in so the
  pool is never *weaker* than calling `crypto.randomBytes()` directly,
  but the atmospheric-noise source is explicitly public (random.org /
  NIST beacon) — useful for diversity, not for hiding the outcome from
  someone who can also read that beacon. Don't use this for encryption
  keys or session secrets.

## Encryption as a service: keys the server never sees

`sdk/e2eeClient.js` runs on the *customer's* app (browser or backend),
never on ours. It generates X25519 identity keys and one-time prekeys
locally, derives session keys via a simplified X3DH handshake, and
encrypts with XChaCha20-Poly1305 -- all before anything touches the
network. `backend/src/e2ee.js` is the relay side: a public key
directory and ciphertext mailbox that structurally cannot decrypt
anything, because it never receives a private key or plaintext. Try it
live at `/encrypt` in the frontend, or read `sdk/README.md` for the full
integration guide and its honest cryptographic limitations (no signed
prekeys, no Double Ratchet, not independently audited, text/data only --
voice and live traffic need different protocols entirely).

## Running it

**Backend**

```bash
cd backend
cp .env.example .env      # set ADMIN_TOKEN at minimum
npm install
npm start                  # http://localhost:4000
```

**Frontend**

```bash
cd frontend
npm install
npm run dev                 # http://localhost:5173
```

Visit `/` for the landing page, `/demo` for the live entropy dashboard,
`/verify` to audit a draw by ID.

## Issuing API keys

Two paths:

- **Self-host / manual:** `POST /api/v1/keys` with
  `Authorization: Bearer <ADMIN_TOKEN>` and an optional `ownerEmail`.
  Returns the raw key once — store it, it's hashed server-side after
  that.
- **Paid signup:** wire up Stripe (`STRIPE_SECRET_KEY`,
  `STRIPE_PRICE_ID`, `STRIPE_WEBHOOK_SECRET` in `.env`) and point a
  webhook at `POST /api/v1/billing/webhook`. On
  `checkout.session.completed`, a key is minted automatically
  (`backend/src/billing.js`). Without Stripe configured, the checkout
  endpoint returns `501 billing_not_configured` instead of crashing —
  self-hosting doesn't require a Stripe account.

## API reference

| Endpoint | Auth | Purpose |
|---|---|---|
| `GET /api/v1/beacon/latest` | none | Latest public beacon round |
| `GET /api/v1/beacon/rounds/:round` | none | A specific historical round |
| `GET /api/v1/beacon/public-key` | none | Ed25519 public key (PEM) to verify rounds |
| `GET /api/v1/beacon/chain/verify` | none | Re-derive and check the whole round chain |
| `POST /api/v1/keys` | admin bearer token | Issue an API key manually |
| `POST /api/v1/draws` | `x-api-key` | Commit a new draw |
| `POST /api/v1/draws/:id/reveal` | `x-api-key` (owner only) | Reveal a committed draw |
| `GET /api/v1/draws/:id` | none | Fetch a draw's public fields |
| `GET /api/v1/draws/:id/verify` | none | Recompute and check both hashes |
| `GET /api/v1/chain/verify` | none | Recheck the whole draws hash chain |
| `GET /api/v1/usage` | `x-api-key` | Current key's usage count |
| `POST /api/v1/billing/checkout` | none | Start a Stripe Checkout session |
| `POST /api/v1/billing/webhook` | Stripe signature | Stripe event handler |
| `POST /api/v1/e2ee/identities` | `x-api-key` | Register identity + prekey public keys |
| `GET /api/v1/e2ee/identities/:userId/bundle` | `x-api-key` | Fetch identity key + one fresh prekey (consumes it) |
| `GET /api/v1/e2ee/identities/:userId` | `x-api-key` | Fetch just the identity key (no consumption) |
| `POST /api/v1/e2ee/messages` | `x-api-key` | Relay a ciphertext blob |
| `GET /api/v1/e2ee/messages/:userId` | `x-api-key` | Fetch + clear pending messages |

`POST /api/v1/draws` body: `{ customerSeed?, min?, max?, bytes? }`. If
`min`/`max` are given, the result is an integer in that inclusive range;
otherwise it's the raw hex digest.

The original demo-only routes (`/api/sources`, `/api/random`,
`/api/entropy/contribute`, the `/ws` live feed) are unchanged and power
the `/demo` dashboard — see `backend/src/entropyPool.js` for how the
underlying six-source mixing works.

## Honest gaps before this is production-ready

- **Storage:** a single JSON file (`backend/data/db.json`), fine for an
  MVP, not for concurrent writers at scale. Swap `src/store.js` for
  Postgres/SQLite when volume demands it — the record shapes translate
  directly into two tables.
- **Billing:** the webhook handles `checkout.session.completed` only.
  Add `customer.subscription.deleted` (revoke keys) and metered-usage
  reporting (`stripe.subscriptionItems.createUsageRecord`) before
  charging per-draw.
- **Rate limiting:** in-memory, per-process — fine for one instance,
  not for a multi-instance deployment (move to Redis).
- **External anchoring:** commitments live only in your own database.
  Worth adding a "publish commitment hash to X" integration before
  marketing this for gambling/lottery-grade fairness.
- **Beacon federation:** single-operator today. See
  `docs/BEACON_FEDERATION.md` for what threshold multi-operator signing
  would take before this matches League of Entropy's actual guarantees.
- **E2EE:** no signed prekeys (a malicious relay could substitute a
  prekey on first contact -- mitigate with out-of-band identity
  verification), no Double Ratchet (one exposed session key exposes
  everything encrypted with it), and no independent security audit of
  the handshake assembly. See `sdk/README.md`.
