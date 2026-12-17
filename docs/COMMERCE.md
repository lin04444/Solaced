# Commerce: what exists, what is prepared, what is missing

## Today

- **Operational:** browsing real books (Google Books with a key, Open Library
  without), prices and official Google Play links from Google Books, previews,
  wishlist, import of DRM-free EPUBs bought elsewhere.
- **Not operational:** buying inside Solaced. No distributor agreement, no
  payment provider and no commerce service exist, so the app shows
  “Purchase integration unavailable” and never a buy button for a real book.

## Architecture

Metadata and commerce are separate (`src/shop/model.ts`):

- **Catalogue side:** `Edition` (book, authors, publisher, series, ISBNs,
  covers, previews), from catalogue providers (`src/shop/catalogue/`).
- **Commerce side:** `CommercialOffer` (distributor, price, territory, formats,
  DRM), `Distributor`, `PurchaseOrder`, `PurchaseEntitlement`,
  `DownloadAuthorization`, `LocalBookFile`. Editions and offers meet by ISBN,
  or by provider id where a book has no ISBN.

The app side (`src/shop/commerce/`):

- `client.ts` — `CommerceClient`. Without a service: `unavailableClient`. With a
  configured service address: `serviceClient` (account sign-in is not built,
  so it still refuses to sell).
- `distributors.ts` — every partner with its documented state and blockers.
- `fulfillment.ts` — verified paid order → entitlement → download authorisation
  checked (https, not expired, DRM-free or watermark only) → download with
  progress and retry (the existing download engine) → EPUB validation and
  metadata (import) → duplicate detection → edition match (ISBN, then title)
  → marked owned → Read now.
- `orders.ts` — local copy of orders and entitlements for offline history.
- `sandbox.ts` — development-only test environment (below).

The server side (`server/`) holds the commerce service contract
(`openapi.yaml`), the adapter interface and the Publizon adapter. See
[server/README.md](../server/README.md).

## Partners

| Partner | State | Source checked | What activation needs |
| --- | --- | --- | --- |
| Google Play Books | Connected (external) | Google Books API | Nothing; purchases happen on Google Play, books are read in Google’s apps |
| Publizon | Merchant approval required | Retailer API OpenAPI 1.0.0-dev | Retailer agreement, API key, credentials, auth API details, alpha pull activation |
| Bookwire | Merchant approval required | Shop partner information | Agreement; ONIX metadata and file delivery set up by Bookwire |
| Cantook (De Marque) | Merchant approval required | Cantook Cloud partner documentation | Agreement; bearer token and organisation id from De Marque |
| Libri | Merchant approval required | libri.digital | Retailer contract |
| StreetLib | Merchant approval required | Help centre (no public retailer API) | Agreement |
| J-Novel Club | Unavailable | Website (no documented partner API) | Partnership |
| Wuxiaworld | Unavailable | Website (no documented partner API) | Partnership |

No partner is scraped, no private endpoint is used, and no content is
downloaded without authorisation.

### Publizon Retailer API (verified endpoints)

From the published OpenAPI document (server `https://retailer.dev.api.publizon.com/`):

| Method | Path | Use |
| --- | --- | --- |
| GET | `/books/pull/alpha` | Full catalogue (ONIX, 100 per page; activated by Publizon) |
| GET | `/books/pull/delta/{fromUtcTimestamp}` | Changes since a time |
| GET | `/books/{isbn}` | ONIX metadata for one book |
| GET | `/books/{isbn}/sample` | Sample file |
| POST | `/orders` | Create an order (`deliverySource` Publizon or Retailer) |
| GET | `/orders?attribute=&value=` | Orders by attribute |
| GET | `/orders/{orderId}` | Order by Publizon id |
| POST | `/orders/{orderId}/cancel` | Cancel (not after download) |
| GET | `/orders/{orderId}/download-link` | Download link once fulfilled |

Authentication: `x-api-key` header plus a short-lived bearer token from
Publizon’s separate auth API; `companyid` header for multi-company accounts.
There is no refund endpoint. Order currencies: DKK, EUR, SEK, NOK, GBP, USD.

## Development sandbox

Only in development builds (`import.meta.env.DEV`; the code paths are constant
`false` in release builds), and only when switched on in Settings → Bookstore:

- one synthetic product, a public-domain EPUB from Project Gutenberg, clearly
  labelled **SANDBOX**, priced “no charge”;
- the purchase dialog lets the tester choose a successful or failed payment;
- the full fulfilment pipeline runs (authorisation check, download, import,
  match, owned, Read now);
- sandbox orders are marked and can be cleared; they are never mixed with real
  purchases.

## What real sales require

1. A distributor agreement (e.g. Publizon) with credentials and catalogue access.
2. A payment provider (hosted checkout, webhooks) and the seller’s legal and tax
   setup (terms, VAT, refund policy, territorial rights).
3. Deploying the commerce service with secrets in its secret store.
4. Reader accounts in the app (sign-in, restore) and setting the service address.
5. Confirming the open points listed in server/README.md.

Local reading never needs an account and works offline.
