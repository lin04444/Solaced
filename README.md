# Solaced

*A quiet place for reading.*

Solaced is an offline desktop e-reader for Windows. It opens EPUB, PDF, plain
text, Markdown and HTML books, keeps a local library, and otherwise stays out of
the way: a white page, a single column of text, and nothing else until you ask
for it. An optional immersive mode, **The Grand Library**, sets the page inside
one of seven historically inspired reading chambers.

There are no accounts, no telemetry, and no network access. Everything lives on
your computer.

## Install

The Windows installers are built by GitHub Actions on every push
(workflow **Build**, `.github/workflows/build.yml`):

| Artifact | Contents |
| --- | --- |
| `Solaced-windows` | `Solaced_1.0.1_x64-setup.exe` (NSIS installer, per-user, no admin rights needed) and `Solaced_1.0.1_x64_en-US.msi` |
| `Solaced-windows-portable` | `solaced.exe`, runs without installation |

1. Open the repository's **Actions** tab, choose the latest successful **Build** run and download `Solaced-windows`.
2. Unzip it and run `Solaced_1.0.1_x64-setup.exe`.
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

- **Add books**: *Import* in the library, or drag files and folders onto the window. Duplicates are detected by content.
- **Read**: click a book. Move the pointer to the top or bottom edge for controls; they fade away again. `Ctrl+Shift+P` opens the command palette.
- **Pure Mode** (`F10`): true fullscreen, no controls, no cursor, no in-app notifications. `Esc` leaves it.
- **The Grand Library** (`F9`): choose a chamber, then shape it in the Chamber Cabinet. Music and ambient sound never start without you pressing play.
- **Annotations**: select text to highlight, add a note or bookmark; export them as Markdown, text or JSON.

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

`tests/e2e/mobile.cjs` checks the web app in an emulated iPhone (serve
`dist-web/` first; see the comment at the top of the file).
`tests/e2e/tauri-webdriver.mjs` drives the real desktop application through
`tauri-driver` (see the comments at the top of the file).

## Project layout

| Path | Purpose |
| --- | --- |
| `src-tauri/src` | Rust backend: SQLite library database, import and metadata extraction, file management, backups, logging |
| `src/library` | Library views, book details, import |
| `src/reader` | Reader shell, EPUB/reflowable engine (foliate-js), PDF engine (PDF.js), panels |
| `src/grand` | The Grand Library: chambers, ornaments, backgrounds, lighting, Chamber Cabinet, Chamber Orchestra |
| `src/settings` | Settings, reading profiles, themes, shortcuts |
| `src/styles` | Design tokens and modular stylesheets (`touch.css`: phone and tablet layout) |
| `docs` | [Progress and known limitations](docs/PROGRESS.md), [shortcuts](docs/SHORTCUTS.md) |

## Licences

Solaced is released under the MIT licence (see `LICENSE`). It includes:

- [foliate-js](https://github.com/johnfactotum/foliate-js) (MIT), vendored in `src/vendor/foliate-js` with small documented patches.
- [PDF.js](https://mozilla.github.io/pdf.js/) (Apache 2.0).
- Reading fonts under the SIL Open Font License, listed in `public/fonts/LICENSES.md`.
- All ornaments, frames, backgrounds and ambient sounds are generated by Solaced itself (SVG and Web Audio); no third-party artwork or recordings are bundled.
