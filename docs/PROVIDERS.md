# Content sources

This page covers the **Heritage Collection** (Project Gutenberg, OPDS) and
*Import from a web address*. The bookstore's catalogues (Google Books, Open
Library) and commercial partners are described in [STORE.md](STORE.md) and
[COMMERCE.md](COMMERCE.md).

The bookstore, the Heritage Collection and *Import from a web address* are the
only parts of Solaced that use the network, and only when the reader uses them. Each source is a
`ContentProvider` (`src/discover/types.ts`). Every provider turns its own data
into the same `RemoteBook` shape, so the interface never depends on a
particular site.

| Provider | Status | How |
| --- | --- | --- |
| Project Gutenberg | available, on by default | official OPDS catalogue at `https://www.gutenberg.org/ebooks.opds/` |
| OPDS catalogues | available, added by the reader | any OPDS 1.x catalogue (Calibre content server, Kavita, Komga, public libraries, publishers) |
| Direct address | available | *Import → Import from a web address…* |
| 9Kafe | **not available** | see below |

## Project Gutenberg

Solaced uses only Project Gutenberg's documented OPDS feeds, which Gutenberg
publishes for reading applications:

- search: `/ebooks/search.opds/?query=…` (25 per page, `rel="next"` paging)
- popular and recently added: `/ebooks/search.opds/?sort_order=downloads` and `?sort_order=release_date`
- book details: `/ebooks/{n}.opds` (summary, subjects, language, acquisition links)
- related: subject, author and bookshelf feeds linked from a book
- covers: `/cache/epub/{n}/pg{n}.cover.medium.jpg`

Downloads prefer the EPUB 3 file with images. Requests are paced (at least
250 ms apart per host), cached for ten minutes and identified with the user
agent `Solaced/<version> (desktop e-reader)`. Gutenberg exposes no "last
updated" date for its files, so Solaced does not look for newer Gutenberg
editions. Gutenberg has no browsable genre list in its OPDS feeds; genres are
reached through each book's *Related* subjects.

## OPDS catalogues

*Settings → Content sources → Add an OPDS catalogue* reads the catalogue's root
feed, its navigation (shown as shelves in Discover) and its search (OpenSearch
description or a `{searchTerms}` template). Only open-access and generic
acquisition links are offered; *buy*, *borrow* and *sample* links are ignored.
When an entry carries an `updated` date, Solaced can tell when the catalogue
lists a newer edition of a book you downloaded from it.

## 9Kafe

9Kafe was investigated as a webnovel source (December 2026). No official API,
catalogue feed (OPDS or similar), developer documentation, or terms that permit
automated catalogue access or ebook downloads could be found. Reading a site's
web pages and turning them into books would mean inventing endpoints and
scraping without permission, which Solaced does not do.

The provider is therefore shown in *Content sources* as unavailable, with this
reason, and cannot be switched on. If 9Kafe publishes an OPDS catalogue, it can
be added as an OPDS source without any change to Solaced. A dedicated provider
can be written against `ContentProvider` once an authorised interface exists.

## Security

All remote content is treated as untrusted:

- Only `http` and `https`; redirects are followed by hand (at most 8), and a
  redirect from `https` to `http` is refused.
- Size limits: 8 MB for catalogue pages, 10 MB for images, a configurable limit
  for books (1 GB by default).
- Files are recognised by their bytes, never by the server's headers or the
  file name. A web page is never imported as a book.
- EPUBs are checked before import: no absolute or `..` paths, at most 20,000
  entries, at most 2 GB uncompressed, no extreme compression ratios (zip bombs),
  a valid container, and no DRM.
- Downloads are written to a temporary `.part` file and moved into place only
  after they pass the checks; an interrupted download resumes when the server
  supports it, and a cancelled one is removed.
- File names are sanitised (no path separators or reserved Windows names).
- Book content is rendered through the existing sanitiser: no scripts, no
  remote resources.
- Covers and catalogue pages are cached locally, so the reader's library and
  everything downloaded work fully offline.

## The web app

In the iPhone web app requests go directly from the browser, so a catalogue can
be used only if it allows cross-origin requests (CORS). Project Gutenberg does
not, so Discover in the web app explains that it works in the desktop app.
