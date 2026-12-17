# Solaced commerce service (prepared, not deployed)

Purchasing inside Solaced needs a server: merchant credentials, payment
verification and distributor orders can never live in the desktop or web app.
This folder holds what can be prepared without an agreement:

- `openapi.yaml` — the API the app's commerce client is written against.
- `src/distributor.ts` — the adapter contract every partner implements.
- `src/publizon.ts` — the Publizon Retailer API adapter, built only from the
  published OpenAPI document (version 1.0.0-dev). Inactive without credentials.
- `src/adapters.ts` — the registry, with the partners that have no documented,
  agreed interface listed as not configured.

No payment provider, account system or hosting is set up, and nothing here is
deployed. Check the code with `npx tsc -p server/tsconfig.json`.

## Environment (server only — never in the app, never in the repository)

| Variable | Purpose |
| --- | --- |
| `PUBLIZON_API_BASE` | Retailer API base URL given by Publizon (development: `https://retailer.dev.api.publizon.com`) |
| `PUBLIZON_API_KEY` | Sent as `x-api-key` |
| `PUBLIZON_EMAIL`, `PUBLIZON_PASSWORD` | Account credentials for Publizon's auth API |
| `PUBLIZON_AUTH_BASE` | Auth API base URL given by Publizon |
| `PUBLIZON_COMPANY_ID` | `companyid` header, when the account belongs to several companies |
| `PUBLIZON_ORDER_LANGUAGE` | One of `en`, `da`, `fi`, `se`, `no` |
| `SOLACED_SUPPORT_EMAIL` | Support address shared with buyers |

Store them in the hosting platform's secret store.

## What is still missing before anything can be sold

1. A retailer agreement with Publizon (or another distributor), the API key and
   credentials, and alpha pulls activated by Publizon.
2. The request format of Publizon's auth API (not part of the retailer document;
   Publizon provides it). The adapter takes a token supplier for this reason.
3. Confirmation of the unit of `RetailOrderPrice.price` (an integer; the adapter
   assumes minor units).
4. A payment provider account with hosted checkout and webhooks, plus the
   seller's legal setup (terms, VAT/MOSS handling, refund policy). Publizon's
   API has no refund endpoint; orders can be cancelled only before download.
5. Accounts for readers (sign-in, purchase restore), and hosting.
6. Territorial rights per product (ONIX `SalesRights`) enforced at checkout.

Files with publisher DRM are never delivered to the app: Solaced does not
remove or work around DRM. Only DRM-free or watermarked EPUB/PDF files are
authorised for download.
