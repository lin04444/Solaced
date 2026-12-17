# Solaced

*A quiet place for reading.*

Solaced is an offline desktop e-reader for Windows. It opens EPUB, PDF, plain
text, Markdown and HTML books, keeps a local library, and otherwise stays out of
the way: a white page, a single column of text, and nothing else until you ask
for it. An optional immersive mode, **The Grand Library**, sets the page inside
one of seven historically inspired reading chambers.

Reading works entirely on your computer, without an account and without
telemetry. An optional **Solaced account** (on the Solaced service in `server/`)
adds a synced library, reading progress and wishlist, a personalised Home,
charts from Open Library, and a complete purchase flow that today runs only in
local simulation or Stripe test mode: no real payments are taken. See
[docs/ACCOUNTS.md](docs/ACCOUNTS.md), [docs/COMMERCE.md](docs/COMMERCE.md) and
[docs/CHARTS.md](docs/CHARTS.md). Discover (Project Gutenberg and OPDS
catalogues) is described in [docs/PROVIDERS.md](docs/PROVIDERS.md).

## Install

The Windows installers are built by GitHub Actions on every push
(workflow **Build**, `.github/workflows/build.yml`):

| Artifact | Contents |
| --- | --- |
| `Solaced-windows` | `Solaced_2.0.0_x64-setup.exe` (NSIS installer, per-user, no admin rights needed) and `Solaced_2.0.0_x64_en-US.msi` |
| `Solaced-windows-portable` | `solaced.exe`, runs without installation |

1. Open the repository's **Actions** tab, choose the latest successful **Build** run and download `Solaced-windows`.
2. Unzip it and run `Solaced_2.0.0_x64-setup.exe`.
3. The installers are not code-signed. Windows SmartScreen may show *"Windows protected your PC"*: choose **More info → Run anyway**.

Solaced uses the Microsoft Edge WebView2 runtime, which is part of Windows 10
(current builds) and Windows 11. On an older system without it, the installer
downloads and installs it once.

Imported books are copied to `Documents\Solaced Library` (configurable; you can
also keep books where they are). The database, covers, logs and backups live in
`%APPDATA%\app.solaced.reader`. Uninstall from *Settings → Apps*; your books and
data are kept unless you choose to delete application data in the uninstaller.

## iPhone and iPad (web app)

The same Solaced runs on phones and tablets as an offline web app, built from
the same code with a touch interface. It is published with GitHub Pages
(workflow **Web app**, `.github/workflows/web.yml`) at
https://lin04444.github.io/Solaced/ once Pages is enabled for the repository
(*Settings → Pages → Source: GitHub Actions*).

1. Open the address in **Safari** on the iPhone.
2. Tap **Share → Add to Home Screen**. Solaced then opens full screen like an app and works without a connection.
3. Tap **Import books** and choose EPUB, PDF, TXT, Markdown or HTML files from the Files app or iCloud Drive.

Reading: tap the right side of the page to turn forward, the left side to turn
back, the middle to show the controls. Touch and hold a book in the library for
its menu.

Books, notes and settings are stored only in the browser storage of that device
and never uploaded. They are not shared with the Windows app; use *Settings →
Privacy & Data → Create backup* to keep a copy (on iOS it is saved with
*Save to Files*). Backups made on the iPhone include the book files.

## Using Solaced

- **Home** (with an account): a short onboarding sets your genres, formats and preferences; Home then shows 6 to 10 sections chosen for you each day (continue reading, for you, trending for you, charts, hidden gems, short reads…). Every book can be tuned with *More like this*, *Not interested*, *Save for later* or *Hide*.
- **Charts**: Open Library trending (right now, today, this week, month, year), rising books and genre charts, with source and update time. Rank changes appear only once two real snapshots exist.
- **Buying (test only)**: Solaced Editions in the bookstore can be bought through the full checkout (cart, order, payment, delivery, *Start reading*, purchase history, refund). The service runs in local simulation by default; Stripe test mode needs test keys (see [server/README.md](server/README.md)).
- **Add books**: *Import* in the library, or drag files and folders onto the window. Duplicates are detected by content.
- **Read**: click a book. Move the pointer to the top or bottom edge for controls; they fade away again. `Ctrl+Shift+P` opens the command palette.
- **Pure Mode** (`F10`): true fullscreen, no controls, no cursor, no in-app notifications. `Esc` leaves it.
- **The Grand Library** (`F9`): choose a chamber, then shape it in the Chamber Cabinet. Music and ambient sound never start without you pressing play.
- **Annotations**: select text to highlight, add a note or bookmark; export them as Markdown, text or JSON.
- **Bookstore** (`Ctrl+Shift+O`): an editorial storefront of contemporary books — webnovels, light novels, progression and epic fantasy, science fiction, contemporary fiction — with search, genres, series, a wishlist, previews and real prices with links to the official retailer. Data comes from Google Books (needs your own free API key: *Settings → Bookstore*, see [docs/STORE.md](docs/STORE.md)) and Open Library. Solaced does not sell real books yet; see [docs/COMMERCE.md](docs/COMMERCE.md).
- **Heritage Collection** (a tab of the bookstore): search and browse Project Gutenberg or your own OPDS catalogues, and add a public-domain book with one click. Downloads show in the small arrow next to *Import*. *Import → Import from a web address…* takes a direct link to an EPUB, PDF or text file.
- **Books bought elsewhere**: DRM-free EPUBs open with a double-click or *Open with → Solaced* on Windows, can be dropped on the window, or — if you choose folders in *Settings → Library → Watched folders* — are added when they appear there.
- **Long books and webnovels**: the contents panel gets a chapter search, *jump to chapter number or percentage*, collapsible volumes and read marking once a book has more than 40 entries, and stays fast with thousands of chapters.
- **New editions**: when a longer version of a book arrives (from Discover, a web address or a file), Solaced compares the chapters and can update the book in place, keeping position, highlights, notes, journal and settings. The previous file and a copy of all reader data are archived first.
- **Book workspace**: a book's page has *Overview · Progress · Journal*. Progress shows your own reading time and pace and an estimate of the time left (based only on your own reading). The journal holds notes with #tags, and, if switched on in *Settings → Reading history*, a character journal and a story timeline. `Ctrl+J` opens the journal while reading.
- **Per-book atmosphere**: in the Appearance panel, a book can keep its own theme and typography, its own chamber in The Grand Library, and the mode it opens in.

All keyboard shortcuts are listed in [docs/SHORTCUTS.md](docs/SHORTCUTS.md) and can be changed in *Settings → Shortcuts*.

## Building from source

Requirements: Node.js 20+, Rust (stable), and the
[Tauri 2 prerequisites](https://tauri.app/start/prerequisites/) for your
platform (on Windows: Microsoft C++ Build Tools and WebView2).

```bash
npm ci
```

```bash
npx tauri dev
```

```bash
npx tauri build
```

The Solaced service (accounts, purchases, charts) runs next to the app:

```bash
npm run server
```

Copy `server/.env.example` to `server/.env` to configure it; without it the
service uses local payment simulation.

The phone web app is built separately into `dist-web/`:

```bash
npm run build:web
```

`tauri build` writes the installers to `src-tauri/target/release/bundle/`.

### Tests

```bash
npm run typecheck
```

```bash
npm test
```

```bash
npm run typecheck:server
```

```bash
cd src-tauri && cargo test
```

The interface smoke test runs in Chromium against the Vite dev server, using an
in-browser stand-in for the Rust backend. Generate the synthetic test books
first, start `npm run dev`, then:

```bash
python3 tests/fixtures/make_fixtures.py
```

```bash
npm run e2e
```

`tests/e2e/store.cjs` starts its own Solaced service (simulation, throwaway
data) and walks through registration, onboarding, the bookstore, a declined and
a successful test purchase, reading the bought book and the purchase history.
`tests/e2e/discover.cjs` covers Discover and edition updates.
`tests/e2e/mobile.cjs` checks the web app in an emulated iPhone (serve
`dist-web/` first; see the comment at the top of the file).
`tests/e2e/tauri-webdriver.mjs` drives the real desktop application through
`tauri-driver` (see the comments at the top of the file).

## Project layout

| Path | Purpose |
| --- | --- |
| `src-tauri/src` | Rust backend: SQLite library database, import and metadata extraction, file management, backups, logging, network and downloads (`net.rs`), edition replacement (`edition.rs`) |
| `server` | Solaced service: accounts, sessions, per-account data, products, orders, payments (simulation, Stripe test mode), entitlements, popularity sync ([README](server/README.md)) |
| `src/account` | Account session, sign-in, onboarding, preference editors |
| `src/home`, `src/charts`, `src/recs` | Personalised Home, Charts, recommendation engine and section selection |
| `src/commerce` | Cart, checkout, Stripe Payment Element, order page, purchases |
| `src/admin` | Development administration and Payment Test Centre (administrators, never in production) |
| `src/library` | Library views, book workspace, import, edition updates |
| `src/discover` | Discover, content providers (Gutenberg, OPDS), downloads, URL import |
| `src/journal` | Notes, characters and timeline |
| `src/stats` | Reading sessions, pace, estimates, milestones |
| `src/reader` | Reader shell, EPUB/reflowable engine (foliate-js), PDF engine (PDF.js), panels |
| `src/grand` | The Grand Library: chambers, ornaments, backgrounds, lighting, Chamber Cabinet, Chamber Orchestra |
| `src/settings` | Settings, reading profiles, themes, shortcuts |
| `src/styles` | Design tokens and modular stylesheets (`touch.css`: phone and tablet layout) |
| `docs` | [Progress and known limitations](docs/PROGRESS.md), [accounts](docs/ACCOUNTS.md), [commerce](docs/COMMERCE.md), [charts](docs/CHARTS.md), [shortcuts](docs/SHORTCUTS.md), [content sources](docs/PROVIDERS.md) |

## Licences

Solaced is released under the MIT licence (see `LICENSE`). It includes:

- [foliate-js](https://github.com/johnfactotum/foliate-js) (MIT), vendored in `src/vendor/foliate-js` with small documented patches.
- [PDF.js](https://mozilla.github.io/pdf.js/) (Apache 2.0).
- Reading fonts under the SIL Open Font License, listed in `public/fonts/LICENSES.md`.
- All ornaments, frames, backgrounds and ambient sounds are generated by Solaced itself (SVG and Web Audio); no third-party artwork or recordings are bundled.
