# Solaced — development progress

Status as of 2026-12-15. Version 1.0.0.

## Implemented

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

All results below are from 2026-12-15.

| Suite | What it covers | Result |
| --- | --- | --- |
| `cargo test` (14 tests) | migrations, books/progress/collections/annotations/settings storage, managed import with duplicate and missing-file detection, fingerprints, EPUB metadata and cover, archive path traversal and DRM refusal, corrupt EPUB, legacy text encodings, TXT titles, backup merge/replace and invalid-backup rejection | **14 passed** |
| `npm test` (vitest, 15 tests) | shortcut conflicts and reserved keys, plain-text paragraph detection, title/author heuristics, sanitiser (scripts, handlers, remote resources and CSS URLs removed), time-of-day periods, roman folios, chamber import validation and readability, built-in theme AA contrast, debounce | **15 passed** |
| `npm run typecheck`, `vite build` | whole interface | **pass** |
| `npm run e2e` (Playwright, Chromium, browser backend) | import of all six fixture formats, duplicate skip, EPUB scripts blocked, TOC, search (47 results), bookmark, Pure Mode enter/exit, Grand Library, PDF render, no page errors | **11/11 passed** |
| `tests/e2e/tauri-webdriver.mjs` (real Tauri app, Linux WebKitGTK, tauri-driver, Xvfb) | app starts; Rust import of six files; EPUB, TXT and PDF metadata and covers; EPUB opens; book scripts blocked; progress saved to SQLite as CFI; PDF renders; annotations; backup create + inspect; system fonts; remove from library keeps the file on disk | **16/16 passed** |
| `tests/e2e/mobile.cjs` (web build, emulated iPhone 13, Chromium) | touch interface, service worker, import via file picker, library drawer, long-press menu, tap zones (forward, back, controls), full-screen panels, Grand Library, PDF, no horizontal overflow, no page errors; offline start checked separately | **13/13 passed** |
| GitHub Actions **Build** | Linux tests + Windows `tauri build` | **success**; NSIS + MSI installers and portable exe uploaded as artifacts |

Test books are synthetic and generated by `tests/fixtures/make_fixtures.py`
(EPUB with scripts, remote images and a cover; PDF with outline; UTF-8 and
Latin-1 text; Markdown with front matter; HTML with scripts and iframes). No
copyrighted text is used.

Bugs found by the real-app test and fixed: the main window could stay hidden
because it was shown from a `requestAnimationFrame` callback, which a hidden
webview never runs (now shown after first render, with a Rust-side fallback
after 4 seconds); PDF metadata extraction now resumes at startup.
