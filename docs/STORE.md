# The Solaced bookstore

The bookstore (sidebar → **Bookstore**) is an editorial storefront over real
catalogue data. Every cover, description, price and link on it comes from a
catalogue response at the time you browse; sections that return nothing are
hidden. Solaced does not sell these books (see [COMMERCE.md](COMMERCE.md)).

## Catalogues

| Catalogue | What it provides | Needs |
| --- | --- | --- |
| Google Books API | Metadata, covers, descriptions, editions, previews, ebook prices and official Google Play links for your region | An API key of your own (the shared anonymous quota is normally used up) |
| Open Library | Metadata, covers, editions — no prices | Nothing |

When Google Books is unavailable the curated shelves are filled from Open
Library, and the storefront says that prices need a key.

### Setting up a Google Books API key

1. Open <https://console.cloud.google.com/>, create a project (or pick one).
2. **APIs & Services → Library**, search for **Books API**, press **Enable**.
3. **APIs & Services → Credentials → Create credentials → API key**.
4. Recommended: **Edit API key → API restrictions → Restrict key → Books API**.
   The key is used from a desktop app, so application restrictions by website
   or IP do not apply.
5. In Solaced: **Settings → Bookstore → Google Books API key**, paste, **Save
   key**. **Check connection** confirms it.

The key is kept in the local database under a separate entry that is excluded
from backups and exports, is never logged, and is sent only to
`www.googleapis.com` in the `X-Goog-Api-Key` header. It is never part of the
repository or of a build.

For development there is no environment variable: enter the key in the app.
(When working in a cloud development environment, the key can instead be stored
as a network secret for `www.googleapis.com` with header `X-Goog-Api-Key`.)

## Google Books terms that shape the store

From the Google Books API terms and branding guidelines:

- A **“Powered by Google”** mark appears next to the search box and with
  results; every book page links prominently to its Google Books page.
- Wording follows Google’s terms: “Google Preview”, “Limited preview”,
  “Full view”, “Google Books search results”.
- Search results from Google keep Google’s order; Open Library results are
  appended after them and only Open Library duplicates are removed. The
  optional filters (price, purchasable, language, date) narrow the visible list
  on request of the reader; review this with Google before publishing widely.
- Solaced is free. The terms forbid charging users for an app built on the API
  without a separate agreement with Google.
- Content alleged to infringe must be removed on request; Solaced stores no
  catalogue content beyond a 15-minute in-memory cache, cached cover images and
  the reader’s own wishlist entries.

## Curation

Curated shelves (Featured Novels, Worlds Beyond Reality, Webnovels and Serials,
Japanese Light Novels, Korean Fantasy, Progression Fantasy, Epic Fantasy,
Science Fiction, Contemporary Fiction, Series to Follow, Recent Releases and the
genre pages) are lists of *targets* — title and author — in
`src/shop/curation.ts`. Each target is resolved against the catalogue
(`src/shop/resolve.ts`) conservatively:

- title and author must match;
- summaries, study guides, fan books, anthologies, box sets and omnibus
  editions, comic/manga adaptations and print-on-demand reprints
  (“Independently Published”) are rejected;
- the first volume, an edition with a cover, a known publisher, the preferred
  language and a real offer are preferred.

A target with no acceptable edition is simply not shown. Nothing is labelled
“trending” or “bestselling”: there is no data for it.

Public-domain books live in the **Heritage Collection** tab (Project Gutenberg
and your OPDS catalogues). They appear on the storefront only when
**Settings → Bookstore → Show the Heritage Collection on the storefront** is on.

## Statuses on a book page

| Status | Meaning |
| --- | --- |
| Discover | Catalogue information only |
| Preview available / Full view | Google offers a preview on its site |
| Available externally | A retailer (Google Play Books) sells it; the button opens the retailer |
| Available in Solaced | An authorised distributor sells it through Solaced — never shown today |
| Purchase integration unavailable | Solaced cannot sell it |
| In your library | A matching book (by purchase, ISBN, or title and author) is already imported |

## Books bought elsewhere

DRM-free EPUBs bought from another retailer are added like any book: Import,
drag and drop, double-click an `.epub` (Solaced registers itself for EPUB on
Windows), **Open with → Solaced**, or — optionally — a watched folder
(Settings → Library → Watched folders). Watched folders are never set up
automatically, only new files in the chosen folders are added (not
subfolders), and files already present when the folder was added are left
alone. Files copied with an old modification date are not picked up; import
them directly.
