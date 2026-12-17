# Solaced — development progress

Status as of 2026-12-17. Version 2.0.0 plus the live bookstore, accounts,
personalisation, test commerce and live charts (unreleased).

## Implemented

**Bookstore (live commercial catalogue).** Storefront with a featured carousel,
curated shelves (Featured Novels, Worlds Beyond Reality, Webnovels and Serials,
Japanese Light Novels, Korean Fantasy, Progression/Epic Fantasy, Science
Fiction, Contemporary Fiction, Recent Releases, Series to Follow), genre pages,
series pages, wishlist, Heritage Collection tab, purchase history, light/dark
storefront theme. Catalogues: Google Books API (key from Settings, sent only in
the `X-Goog-Api-Key` header through the native client) and Open Library.
Search by title, author, series, ISBN, publisher, genre with suggestions,
debounce, paging, caching, duplicate handling and filters. Book pages with
status (Discover / Preview / Available externally / Purchase integration
unavailable / In your library), real prices and official retailer links.
Provider management in Settings → Bookstore with honest partner states.
Commerce architecture (catalogue vs. offers, orders, entitlements, download
authorisation, fulfilment pipeline). Commerce service contract and a Publizon
Retailer API adapter built from its published OpenAPI document (server/,
inactive). EPUB file association, Open with, single instance, optional watched
folders. See docs/STORE.md and docs/COMMERCE.md.

**Application shell.** Tauri 2 desktop app (Rust backend, React + TypeScript
interface), offline, no network permissions beyond the local asset protocol.
Native open/save dialogs, drag-and-drop of files and folders, true fullscreen,
window theme follows the reading theme, session restore (reopens the last book
and position), local log files, toast notifications, command palette.

**Library.** Import of EPUB, PDF, TXT, Markdown and HTML from files, multiple
files, whole folders (recursive) and drag-and-drop. Managed (copied into the
library folder) or referenced (left in place) storage. Duplicate detection by
SHA-256 content hash (skip / import anyway). Metadata and cover extraction:
EPUB (OPF incl. series, Calibre and EPUB 3 collections), PDF (document info and
first-page cover, rendered by PDF.js), TXT/MD (title and author heuristics,
front matter), HTML (title/meta). Manual metadata editing, custom covers.
Missing-file detection, reconnect (with fingerprint check), library folder
relocation. Cover, List and Text views; search; sorting; statuses (unread,
reading, finished, on hold, archived); favourites; collections; recently opened;
a restrained *Continue reading* row. Removing a book never deletes the file
unless the user explicitly chooses to, after confirmation (files go to the
recycle bin).

**Reader.** Pure white/black default, single centred column, no permanent
chrome; edge-reveal top and bottom bars that fade out. EPUB and all reflowable
formats through foliate-js (paginated or scrolled), PDF through PDF.js
(fit width/page, zoom, optional labelled dark transform, paged or continuous).
Typography: font (bundled OFL fonts, historical faces, system fonts, publisher
font), size, line height, paragraph spacing, indent, alignment, hyphenation,
letter/word spacing, weight, column width, margins, columns, image scale.
Six built-in themes; custom themes with editor, contrast check, import/export.
Six built-in reading profiles (Classic Literature, Modern Fiction, Webnovel,
Night Reading, Large Display, Maximum Focus); custom profiles, per-book profile
and per-book overrides, import/export. Table of contents, jump to location or
percentage, progress persistence (EPUB CFI / page), in-book search with match
case and whole words, bookmarks, highlights in four colours, notes, annotation
list with filters and export to TXT, Markdown and JSON. Optional reading info
line (chapter, progress, time left, clock, session time).

**Pure Mode.** OS fullscreen, hides every control and the cursor, disables
animations, suppresses in-app notifications; `Esc` or `F10` leaves it.

**Keyboard.** All commands rebindable in Settings, with conflict and reserved-key
detection; list in [SHORTCUTS.md](SHORTCUTS.md).

**Security.** Strict CSP (no remote content, no inline script); book content is
sanitised (DOMPurify) and rendered in sandboxed frames with scripts disabled;
archive paths validated (no traversal), size and entry-count limits on EPUB
archives, encrypted (DRM) books detected and refused; asset protocol scope is
granted per file only.

**Data.** SQLite with versioned migrations and WAL. Versioned JSON backups
(library metadata, progress, annotations, collections, settings, themes,
profiles, chambers, covers); restore shows a summary first, offers merge or
replace, and takes a safety backup before replacing. Settings export/import,
reset, clear reading history.

**Settings.** General, Appearance, Reading, Shortcuts, Library, The Grand
Library, Privacy & Data, About (version, paths, licences).

**The Grand Library.** Switch Standard / Pure / Grand instantly (`F9`, `F10`)
without losing the position. Seven chambers (Versailles, The Imperial Library,
Venetian Salon, Nocturne, The Enlightenment, Sacred Baroque, The Royal Study),
each with its own palette, typography, frame, corner and band ornaments,
background and lighting. Ornament intensity 0–4 (Minimal … Palace) plus
individual toggles. Illuminated initials (boxed, framed, flourished; rendered
with CSS so the text stays selectable and unchanged), small-caps openings,
fleurons and scene-break ornaments, folios (arabic, roman, ornamented),
running titles and chapter indicators taken only from the book. Backgrounds:
solid, marble (layered SVG turbulence), velvet, damask, engraving,
architecture (colonnade), user image — with scale, position, blur, brightness,
saturation, opacity. Lighting: candle (static or gentle flicker), golden, moon,
daylight, vignette. Optional time-of-day atmosphere (off by default; changes
warmth/dimming only, never interrupts). Chamber Cabinet: create, duplicate,
rename, edit every property with live preview, reset, delete (confirmed),
import/export (versioned format). Chamber Orchestra: local audio files,
playlists, play/pause/next/previous/seek, shuffle, repeat, volume, fades,
playlists assigned to chambers, six synthesised ambient sounds (rain, fire,
library, thunder, wind, night) with individual volumes. Nothing plays without
the user pressing play; *start with chamber* is off by default. Optional
chamber-styled library, ceremonial transitions (can be disabled), low-resource
mode.

**Web app for iPhone and iPad.** A second build of the same interface
(`npm run build:web`) that runs in Safari and can be added to the Home Screen.
Data lives in IndexedDB on the device; a service worker caches the application
(including fonts and PDF.js assets) so it starts offline. Touch interface:
library sections in a drawer, single-column settings, full-screen panels,
two-row reader toolbar, tap zones for turning pages and showing controls,
long press instead of right click, safe-area insets for the notch and home
indicator. Backups include the book files and are saved with the iOS share
sheet; restoring keeps a copy of the previous state that can be undone.
Windows-only features are hidden there (keyboard shortcuts, library folder,
data paths). Published by the **Web app** workflow through GitHub Pages.

## Accounts, personalisation, commerce and charts (unreleased)

**Solaced service** (`server/`, Node 22, `node:sqlite`, migrations 001–003):
accounts with scrypt passwords, hashed bearer sessions, password reset
(development outbox), per-account library, progress, wishlist, preferences and
recommendation feedback; strict per-account scoping, CORS allow-list, rate
limits on sign-in. See docs/ACCOUNTS.md.

**Onboarding and Home.** Five-step onboarding (welcome, 19 genres, 7 formats,
preferences, first picks) with skip and back, editable later. Recommendation
engine with weighted scoring, bounded seeded exploration and four feedback
actions. Home picks 6–10 of 23 sections per day with varied layouts.

**Commerce.** Products, server-side pricing and tax, cart, orders with
idempotency, payment providers (local simulation with 12 scenarios; Stripe test
mode with Payment Element and Express Checkout; production interface that
refuses payments), verified webhooks with de-duplication, entitlements only after
verified payment, single-use download tokens, fulfilment and retry, refunds,
purchase history, simulated finance. Premium checkout and order pages with
pending, failed and success states. Development administration and Payment Test
Centre for administrators, disabled in production. The old in-app sandbox was
removed. See docs/COMMERCE.md.

**Charts.** Open Library trending (now/daily/weekly/monthly/yearly), rising and
31 genre charts synced on the service into dated snapshots; movement only from
two real snapshots; stale data marked; NYT Best Sellers prepared but off without
a key and licence confirmation; providers without authorised access listed as
unavailable. Charts page with periods and rank-preserving filters; "Trending for
you" on Home with the 35/25/15/10/10/5 weighting. See docs/CHARTS.md.

## Version 2.0 — Discover and long-form reading

**Discover.** A native page in the library (no embedded browser): a featured
title, recently added and popular shelves, recently viewed books, recent
searches, and search with a 450 ms debounce, stale-result protection, paging
on scroll and clear loading, empty, offline and error states. Only real data
from the sources is shown. A book's page offers just the relevant actions —
*Add to library* (or *Download EPUB* when automatic import is off), *Continue
reading* and *Show in library* when it is already owned, *Update book* when a
source lists a newer edition — with the file choice, subjects and attribution
in a quiet secondary section.

**Providers.** A `ContentProvider` interface with metadata normalisation;
Project Gutenberg through its official OPDS feeds; any OPDS 1.x catalogue the
reader adds; direct addresses. 9Kafe was investigated and is shown as
unavailable with the reason (no API, feed or permissive terms; see
[PROVIDERS.md](PROVIDERS.md)).

**Downloads.** Rust download engine (`src-tauri/src/net.rs`): two at a time,
progress, speed and time left, cancel, retry, resume of interrupted downloads,
temporary files, content sniffing, archive and DRM checks, size limits,
automatic import into the library (or *Add to library* afterwards), duplicate
detection, and a short history in a popover next to *Import*.

**Import from a web address.** A small dialog behind *Import*: checks the
address, reads the first bytes to recognise an ebook, an OPDS catalogue (offered
as a source) or a web page (explained and refused), then downloads, checks and
imports, and offers to open the book.

**Long books and webnovels.** Past 40 entries the contents panel shows
"Chapter 1,843 of 2,107 · 87.4%", searches chapter titles and numbers, jumps to
a chapter number or a percentage, groups volumes (finished volumes start
collapsed), dims chapters already read, filters to bookmarked chapters, and
renders only the visible rows past 300 entries (2,107 chapters open in under
50 ms). The bottom bar shows the chapter number. Word counts are indexed in the
background during idle time.

**Editions.** A newer edition is recognised by its source, EPUB identifier, or
normalised title and author (volume and chapter ranges ignored). A comparison
dialog shows the chapter counts and any chapter titles that disappeared. On
*Update book* the old file and a JSON copy of all reader data are archived,
the book keeps its identity (collections, settings, statistics, journal), and
every highlight, note, bookmark and the reading position are moved by CFI and
verified against the text, then found by text search, then placed at their
chapter's start; anything that cannot be placed is kept unchanged and
reported. Nothing is discarded silently.

**Reading intelligence.** Active reading sessions (idle time excluded) with
words and chapters read, stored locally. Per book: time, sessions, words,
chapters, start and finish dates, recent days, and an estimate of time and days
left that is labelled as an estimate and based only on the reader's own pace.
Milestones are a single quiet note and can be switched off, as can recording.
No streaks, scores or dashboards.

**Journal.** Notes with chapter, location, date and #tags, searchable and
editable, also from the reader (`Ctrl+J`) with the current chapter filled in.
Optional character journal (names, other names, description, affiliations,
connections between characters, first appearance, notes, a small local image)
and story timeline (title, description, chapter, characters, category, in-world
date; story order or book order). They appear only when switched on or when
they already hold entries.

**Per-book atmosphere.** Besides the existing per-book theme and typography,
a book can keep its own Grand Library chamber and the mode it opens in.

**Book workspace.** *Overview · Progress · Journal* on every book's page,
including *Import a newer edition…*.

**Fix: annotations kept on book updates.** Versions 1.0.x stored book changes
with `INSERT OR REPLACE`, which in SQLite deletes and re-inserts the row and so
removed the book's annotations and collection memberships through the foreign
keys whenever its status, favourite, details or per-book settings changed. Book
updates are now true updates, with a regression test.

## Remaining / not done

- **Gallery of Fine Arts**: no paintings are bundled. Every licence-clean
  artwork would have to be downloaded and verified; the build environment could
  not reach Wikimedia Commons. The gallery currently offers Solaced's own
  generated backgrounds plus the user's own images.
- Fixed-layout EPUBs are displayed as published; typography settings do not
  apply to them.
- No MOBI/AZW/CBZ support. DRM-protected books are refused, by design.
- Installer is not code-signed.
- Translations: English interface only.
- Web app: no folder import; no sync between the iPhone and the Windows app
  (move data with a backup); iOS may clear the storage of a web app that is not
  used for weeks unless it has been added to the Home Screen; the system font
  list is a short fixed list; not tested on a physical iPhone (emulated only).

- No mail service: password-reset messages go to the development outbox.
- Stripe test mode is implemented and covered by tests with a local Stripe
  stand-in, but was not run against Stripe's servers in development (no test
  keys were available in the build environment).
- No real payments and no distributor: Solaced Editions and public-domain books
  are test products.
- The web app needs a reachable Solaced service for accounts; without one it is
  a device-only reader.
- Open Library's genre data is uneven; some genre charts are thin.

## Technical decisions

- **Tauri 2 over Electron**: small installer (~10 MB), native WebView2, Rust for
  file handling and SQLite.
- **foliate-js** for EPUB and as the common renderer for TXT/MD/HTML, which are
  converted into in-memory books. This gives one pagination, search, TOC and CFI
  location system for every reflowable format. Patches to the vendored copy are
  listed in `src/vendor/foliate-js/VENDORED.md`.
- **PDF.js** with all runtime assets (CMaps, standard fonts, WebAssembly
  decoders) bundled locally; PDFs are streamed through the asset protocol.
- **Rust does the import** (hashing, copying, EPUB/TXT/HTML metadata,
  covers); PDF metadata and covers are produced by PDF.js in the interface
  after import and resumed at startup if interrupted.
- **All Grand Library art is generated** (SVG ornaments, feTurbulence marble,
  Web Audio ambience) — no copyright risk, works offline, scales to any
  resolution.
- **Browser backend**: the interface also runs against an IndexedDB stand-in
  for the Rust commands, used only for automated UI testing.

## Known limitations

- Discover needs the desktop app for sources that do not allow browser access
  (CORS), including Project Gutenberg; the web app explains this.
- A search that is replaced by a newer one is ignored rather than aborted on
  the network in the desktop app.
- Long EPUBs are read into memory as a whole file; rendering, indexing and the
  contents panel stay per chapter.
- Project Gutenberg publishes no update dates, so Gutenberg books are not
  checked for newer editions; OPDS catalogues with `updated` dates are.
- Edition updates are offered for EPUB only.

- Windows SmartScreen warns on first launch because the installer is unsigned.
- OS-level notifications (from other apps) cannot be suppressed; Pure Mode
  hides only Solaced's own.
- Ambient sounds are synthesised, not recordings; they are pleasant but simple.
- Very large PDFs are rendered page by page; continuous mode keeps only nearby
  pages in memory, so fast scrolling shows blank pages briefly.
- Search in PDFs depends on the PDF having a text layer (no OCR).
- The installer has been built by CI on Windows but was not manually exercised
  on a physical Windows machine during development (see below).

## Testing

Results for the accounts, commerce and charts update (2026-12-17):

| Suite | What it covers | Result |
| --- | --- | --- |
| `npm test` — `tests/server` (34 tests) | accounts (registration, hashing, sessions, single-use reset, isolation of library/progress/wishlist/preferences between accounts, CORS, admin gating); commerce (server pricing and tax, idempotency, nothing unlocked before payment, every simulation outcome, download token reuse refused, already owned, fulfilment failure and retry, duplicate webhook, refund revokes access, client purchase signals refused, simulated finance); Stripe (live keys refused, Elements session, no secret leak, signed/unsigned webhooks, session verification, production refuses); charts (no data before sync, snapshots and attribution, movement only after a second snapshot, last good data kept on failure, no fetch on read, internal chart threshold, NYT and webnovel sources disabled) | **34 passed** |
| `npm test` — `tests/unit` (62 tests) | earlier suites | **62 passed** |
| `npm run typecheck`, `npm run typecheck:server`, `vite build` (desktop and web) | whole interface and service; Stripe code loaded only on demand | **pass** |
| `cargo test` | Rust backend | **23 passed** |
| `tests/e2e/store.cjs` (Playwright, real local service in simulation) | sign-in for visitors, registration, onboarding skip to Home, no invented activity, storefront, catalogue price and retailer, search states, checkout with server price and tax, no card fields, declined then successful payment, confirmation, Start reading, purchase history, another account owns nothing, no page errors | **19/19 passed** |
| `npm run e2e`, `discover.cjs`, `mobile.cjs` | as below, starting from Home | **12/12, 15/15, 13/13 passed** |

The Tauri WebDriver suite was not rerun for this update.

Earlier results below are from 2026-12-16 (version 2.0.0).

| Suite | What it covers | Result |
| --- | --- | --- |
| `cargo test` (21 tests) | migrations, books/progress/collections/annotations/settings storage, managed import with duplicate and missing-file detection, fingerprints, EPUB metadata and cover, archive path traversal and DRM refusal, corrupt EPUB, legacy text encodings, TXT titles, backup merge/replace and invalid-backup rejection, personal records and cascade, URL and redirect checks, sniffing by bytes, file-name sanitising (incl. reserved Windows names), downloaded-archive validation (zip bombs, traversal), edition replacement keeping identity and archiving, annotations surviving book updates | **21 passed** |
| `npm test` (vitest, 47 tests) | the 15 earlier tests plus: OPDS parsing against real Gutenberg feeds, unsafe link schemes, buy/borrow/sample links skipped, OpenSearch, Gutenberg provider (search, details, foreign feeds refused), 9Kafe blocked, sniffing and file names, long contents (numbering, current chapter, jump parsing, title search, collapsed volumes, position line), edition matching (source, identifier, title), CFI rebasing, section mapping, text relocation, session totals, pace thresholds, forecasts, milestones, word counting (incl. CJK), journal tags, search and timeline order | **47 passed** |
| `npm run typecheck`, `vite build` (desktop and web) | whole interface | **pass** |
| `npm run e2e` (Playwright, Chromium, browser backend) | import of all six fixture formats, duplicate skip, EPUB scripts blocked, TOC, search, bookmark, Pure Mode enter/exit, Grand Library, continuous scrolling, PDF render, no page errors | **12/12 passed** |
| `tests/e2e/discover.cjs` (Playwright, local OPDS server) | add an OPDS catalogue, 9Kafe shown as unavailable, catalogue shelf, search, empty state, book page, download into the library (one copy), URL import refuses a web page, newer edition recognised and compared (6 → 7 chapters), edition update keeps one book, Progress tab, journal note with tag, new chapter in contents, journal in the reader (`Ctrl+J`), no page errors | **15/15 passed** |
| Long contents (generated 2,107-chapter EPUB in 22 volumes) | contents open in 36 ms with 28 rows rendered, jump to chapter 1843, "Chapter 1,843 of 2,107 · 87.4%", title search, bottom bar chapter number | **pass** (manual script) |
| `tests/e2e/tauri-webdriver.mjs` (real Tauri app, Linux WebKitGTK, tauri-driver, Xvfb) | the 16 earlier checks plus journal records in SQLite, unknown record kinds refused, and with `SOLACED_NET_TESTS=1`: Gutenberg OPDS feed fetched by Rust, probe through a redirect recognising an EPUB, a 24 MB EPUB downloaded, validated and named, a web page refused as a book | **22/22 passed** |
| `tests/e2e/mobile.cjs` (web build, emulated iPhone 13, Chromium) | touch interface, service worker, import via file picker, library drawer, long-press menu, tap zones (forward, back, controls), full-screen panels, Grand Library, PDF, no horizontal overflow, no page errors | **13/13 passed** |
| GitHub Actions **Build** | Linux tests + Windows `tauri build` | **success**; NSIS + MSI installers and portable exe uploaded as artifacts |

Test books are synthetic and generated by `tests/fixtures/make_fixtures.py`
(EPUB with scripts, remote images and a cover; PDF with outline; UTF-8 and
Latin-1 text; Markdown with front matter; HTML with scripts and iframes). No
copyrighted text is used.

Bugs found by the real-app test and fixed: the main window could stay hidden
because it was shown from a `requestAnimationFrame` callback, which a hidden
webview never runs (now shown after first render, with a Rust-side fallback
after 4 seconds); PDF metadata extraction now resumes at startup.
