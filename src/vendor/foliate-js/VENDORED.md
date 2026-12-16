foliate-js @ 78914aef4466eb960965702401634c2cb348e9b1 (MIT). Patched: makeBook reduced to EPUB; TTS/media overlays removed.
- paginator.js: `setStylesImportant` ignores a missing element (late resize after destroy).
- paginator.js: `scrolled`, `columnize`, `setImageSize` and `expand` return early when the document has been unloaded.
- paginator.js: `#afterScroll` ignores scroll events that arrive after the view was closed.
- paginator.js: `scrolled` resets the `overflow: hidden` set by `columnize`, so touch scrolling works after switching from pages to scrolling.
