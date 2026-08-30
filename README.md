# LavaBeacon

Provably fair randomness, mixed from six independent software entropy
sources, sold as an API. The pitch: instead of "trust our RNG," every
draw follows **commit → reveal → verify**, so a customer (or anyone) can
prove after the fact that the result wasn't rigged.

This started as a software-only riff on Cloudflare's LavaRand — see
`backend/src/entropyPool.js` for the entropy-mixing core and the `/demo`
page for the original live dashboard. This layer turns that engine into
a product: API keys, a commit-reveal draw lifecycle, a public
verification endpoint, a hash-chained audit trail, and optional Stripe
billing.

```
┌───────────────────────────┐        ┌────────────────────────────┐
│ backend (Node/Express)    │ REST/WS│ frontend (React + Vite)     │
│  entropy engine:           │◄──────►│  • Landing (pricing, CTA)   │
│   • os_csprng, jitter,     │        │  • Live demo dashboard      │
│     network, atmospheric   │        │  • Verify (public audit UI) │
│  product layer:            │        └────────────────────────────┘
│   • API keys / auth        │
│   • draws: commit/reveal   │
│   • hash chain of draws    │
│   • Stripe billing (opt.)  │
└───────────────────────────┘
```

## The core idea: commit → reveal → verify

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
| `POST /api/v1/keys` | admin bearer token | Issue an API key manually |
| `POST /api/v1/draws` | `x-api-key` | Commit a new draw |
| `POST /api/v1/draws/:id/reveal` | `x-api-key` (owner only) | Reveal a committed draw |
| `GET /api/v1/draws/:id` | none | Fetch a draw's public fields |
| `GET /api/v1/draws/:id/verify` | none | Recompute and check both hashes |
| `GET /api/v1/chain/verify` | none | Recheck the whole hash chain |
| `GET /api/v1/usage` | `x-api-key` | Current key's usage count |
| `POST /api/v1/billing/checkout` | none | Start a Stripe Checkout session |
| `POST /api/v1/billing/webhook` | Stripe signature | Stripe event handler |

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
