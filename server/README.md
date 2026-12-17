# Solaced service

The Solaced service holds everything that must not live in the desktop or web
app: accounts and sessions, per-account libraries and preferences, the
recommendation feedback log, prices, orders, payment verification, entitlements,
downloads, refunds and the popularity charts.

It is a small Node 22 program (`node:http` and the built-in `node:sqlite`), run
with `tsx`. There is nothing to deploy for local use.

```bash
npm install
npm run server          # http://127.0.0.1:8787
npm run server:watch    # restarts on change
npm run typecheck:server
```

The app finds the service at `http://127.0.0.1:8787` (build-time override:
`VITE_SOLACED_API`; at runtime: Settings → Account → Service address). Without a
reachable service the app keeps working as a device-only reader.

## Configuration

Copy `server/.env.example` to `server/.env`. Every value is optional. Real
environment variables override the file. The file is ignored by git.

| Area | Variables |
| --- | --- |
| Environment | `SOLACED_ENV` (development / test / production), `HOST`, `PORT`, `SOLACED_DATA_DIR`, `DATABASE_PATH`, `APP_ORIGINS`, `APP_URL`, `ADMIN_EMAILS` |
| Payments | `PAYMENT_MODE` (simulation / stripe_sandbox / production), `STORE_CURRENCY`, `TAX_RATE_PERCENT`, `TAX_LABEL`, `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET`, `SIM_*` |
| Catalogue and charts | `GOOGLE_BOOKS_API_KEY`, `STORE_COUNTRY`, `OPENLIBRARY_CONTACT`, `POPULARITY_SYNC`, `NYT_API_KEY`, `NYT_LICENSE_CONFIRMED` |

Safety rules enforced in code:

- Only Stripe **test** keys are accepted; a live key stops the service at start-up.
- `PAYMENT_MODE=production` is an interface only. It never takes payments, and
  nothing switches it on automatically.
- Simulation scenarios, the Payment Test Centre and the development
  administration answer only when `SOLACED_ENV` is not `production`.
- Secret keys never leave the service. The app receives only the publishable key.

## Database and migrations

SQLite, in `server/data/solaced.db` by default. Migrations in
`server/migrations/` run in order at start-up and are recorded in
`schema_migrations`:

| Migration | Contents |
| --- | --- |
| `001_accounts.sql` | users, sessions, password resets, preferences, per-account library/progress/wishlist, recommendation feedback and history, outbox |
| `002_commerce.sql` | products, carts, orders and items, payments, payment events (webhook de-duplication), entitlements, single-use download tokens, refunds, fulfilment, simulated finance |
| `003_popularity.sql` | chart books, providers, ranking snapshots and entries, sync runs, internal activity signals |

## Accounts

- Passwords: scrypt with a per-user salt; never logged or returned.
- Sessions: random bearer tokens (`sol_…`), stored only as SHA-256 hashes, listed
  and revocable in Settings → Account.
- Password reset: single-use code valid for one hour. No mail service is
  configured, so outside production the message goes to the development
  outbox (Administration → Outbox).
- Every account's library, progress, wishlist, preferences, orders and
  entitlements are scoped to that account in each query; tests cover that one
  account cannot read another's.

## Payments

See [docs/COMMERCE.md](../docs/COMMERCE.md). For Stripe test mode:

1. In the Stripe dashboard, switch on **Test mode** and copy the test keys into
   `server/.env` with `PAYMENT_MODE=stripe_sandbox`.
2. Forward webhooks with the Stripe CLI (install it from Stripe's site):

   ```bash
   stripe listen --forward-to localhost:8787/api/webhooks/stripe
   ```

   Put the `whsec_…` value it prints into `STRIPE_WEBHOOK_SECRET` and restart
   the service.
3. Pay with Stripe's test cards (Administration → Payment Test Centre lists them).

## Popularity sync

See [docs/CHARTS.md](../docs/CHARTS.md). The service checks every ten minutes
which lists are due; requests to Open Library are spaced at least 1.2 seconds
apart. Reading the charts never triggers a fetch.

## Distributors

`src/distributor.ts`, `src/adapters.ts` and `src/publizon.ts` hold the adapter
contract and the Publizon Retailer API adapter, built from Publizon's published
OpenAPI document. They stay inactive until there is a retailer agreement and
credentials. `openapi.yaml` describes the earlier commerce contract.
