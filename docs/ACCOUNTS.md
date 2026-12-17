# Accounts, onboarding and personalisation

## Accounts

Accounts live on the Solaced service (see [server/README.md](../server/README.md)):
registration, sign-in, sign-out, sessions that persist across restarts,
password change, password reset, session list with "sign out other devices",
data export and account deletion (Settings → Account and Privacy).

Per account, stored on the service: library entries, reading progress,
wishlist, preferences, recommendation feedback and history, cart, orders,
entitlements. Book files stay on the device. Books imported before signing in
can be claimed into the account; on a shared device each account sees only its
own books.

Without a reachable service, Solaced is a device-only reader: the library,
reading and settings work; purchases, sync and recommendations need an account.
"Continue without an account" keeps that mode on purpose.

## Routing

`src/lib/routes.ts` decides what each visitor may see:

- signed out → sign-in (or the device-only reader when chosen);
- signed in but onboarding not finished → onboarding;
- onboarding finished → Home; onboarding again only from Settings;
- cart, checkout, orders → signed in only; Administration and Payment Test
  Centre → administrators only, and the service refuses them in production.

The same guard is ready for a future public website: `VITE_REQUIRE_ACCOUNT=true`
makes an account mandatory and `VITE_PUBLIC_SITE_URL` sends signed-out visitors
there.

## Onboarding

Five steps with progress, Back and "Skip this step": Welcome, Genres (19),
Formats (7), Preferences (languages, lengths, ongoing or completed, modern or
classic, familiar or experimental, popular or lesser-known), and first picks.
Choices are saved as you go. "Skip setup" finishes immediately. Everything can be
changed later in Settings → Personalization.

## Recommendations

`src/recs/engine.ts` scores candidates from real catalogue and chart data:

| Signal | Weight |
| --- | --- |
| Genre match | 30 % |
| Reading history | 15 % |
| Authors you read | 12 % |
| Language | 10 % |
| Format | 8 % |
| Length, era, wishlist, popularity, novelty | 5 % each |

A small, seeded share of exploration keeps the mix from narrowing. Feedback on
any book: More like this, Not interested, Save for later, Hide. Feedback and the
list of shown books are stored with the account and can be reviewed, undone or
reset in Settings. Nothing uses a paid AI service.

## Home

`src/recs/sections.ts` defines 23 reusable sections (Continue reading, For you,
Trending for you, charts, Because you read, Hidden gems, Beyond your usual,
Short reads, Series starts and more). Each visit shows 6 to 10 of them:
pinned sections first, then a weighted draw seeded by the day (or ISO week for
weekly sections), so Home is stable within a day and changes over time. Layouts
vary (hero, feature, numbered list, grid, carousel). Sections without real data
are skipped; no popularity figure is ever invented.
