#!/usr/bin/env python3
"""Generate synthetic test books for Solaced (EPUB, PDF, TXT, Markdown, HTML).

All prose is original filler written for these tests. Run:
    python3 tests/fixtures/make_fixtures.py [out_dir]
"""
import struct
import sys
import zipfile
import zlib
from pathlib import Path

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).parent / "out")
OUT.mkdir(parents=True, exist_ok=True)

SENTENCES = [
    "The house stood at the end of a lane that nobody used after dusk.",
    "In the morning the light came in sideways, catching the dust above the table.",
    "She kept a small notebook in which she wrote down the names of birds she could not identify.",
    "There was a clock in the hall that ran a little slow, and everyone had learned to forgive it.",
    "By noon the river had turned the colour of old pewter, and the boats lay still.",
    "He read slowly, often returning to a sentence he had already understood, simply to hear it again.",
    "The library smelled of paper and rain, and of the wax that someone polished into the shelves each spring.",
    "Nothing much happened that afternoon, which was exactly what they had hoped for.",
    "Later, walking home, they spoke of small things: the price of apples, a letter that had not arrived.",
    "When the lamps were lit, the windows across the square became a row of quiet stories.",
]


def paragraphs(seed: int, n: int):
    out = []
    for i in range(n):
        k = (seed * 7 + i * 3) % len(SENTENCES)
        out.append(" ".join(SENTENCES[(k + j) % len(SENTENCES)] for j in range(4 + (i % 3))))
    return out


def png(width: int, height: int, color_top=(32, 32, 32), color_bottom=(200, 190, 170)) -> bytes:
    rows = b""
    for y in range(height):
        t = y / max(1, height - 1)
        c = bytes(int(a + (b - a) * t) for a, b in zip(color_top, color_bottom))
        rows += b"\x00" + c * width

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b"")


# ---------------------------------------------------------------- EPUB
def make_epub(path: Path):
    chapters = [
        ("The Lane", 14), ("Morning", 18), ("The River", 16),
        ("A Letter", 12), ("Lamps", 20), ("Afterword", 6),
    ]
    xhtml = []
    for i, (title, n) in enumerate(chapters, 1):
        body = "\n".join(f"<p>{p}</p>" for p in paragraphs(i, n))
        extra = ""
        if i == 1:
            # Hostile content that must be neutralised by the reader.
            extra = (
                '<script>document.title="SCRIPT RAN"; window.__scriptRan = true;</script>'
                '<p onclick="window.__clicked=true">A paragraph with an inline handler.</p>'
                '<p><img src="http://example.invalid/tracker.png" alt="remote"/> Remote image above should not load.</p>'
                '<p><a href="https://example.invalid/">An external link</a> and <a href="ch3.xhtml">an internal link to chapter three</a>.</p>'
            )
        if i == 2:
            extra = "<hr/>" + "\n".join(f"<p>{p}</p>" for p in paragraphs(40, 4))
        if i == 3:
            extra = '<p>The word <em>pewter</em> appears here for searching: pewter, Pewter.</p><p><img src="images/plate.png" alt="A plate"/></p>'
        xhtml.append((f"ch{i}.xhtml", title, f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en" xml:lang="en">
<head><title>{title}</title><link rel="stylesheet" href="style.css"/></head>
<body><section epub:type="chapter"><h1>{title}</h1>
{body}
{extra}
</section></body></html>"""))

    manifest = "\n".join(f'<item id="c{i}" href="{f}" media-type="application/xhtml+xml"/>' for i, (f, _, _) in enumerate(xhtml, 1))
    spine = "\n".join(f'<itemref idref="c{i}"/>' for i in range(1, len(xhtml) + 1))
    nav_items = "\n".join(f'<li><a href="{f}">{t}</a></li>' for f, t, _ in xhtml)
    opf = f"""<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="en">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="uid">urn:uuid:4c1f0d4e-9a6c-4d8e-8f61-solaced-test01</dc:identifier>
<dc:title>The Quiet Hours</dc:title>
<dc:creator id="a1">Ada Testwright</dc:creator>
<meta refines="#a1" property="role" scheme="marc:relators">aut</meta>
<dc:language>en</dc:language>
<dc:publisher>Solaced Test Press</dc:publisher>
<dc:date>2024-03-01</dc:date>
<dc:description>&lt;p&gt;A short, entirely synthetic novel used to test &lt;b&gt;Solaced&lt;/b&gt;.&lt;/p&gt;</dc:description>
<meta property="belongs-to-collection" id="c01">Test Seasons</meta>
<meta refines="#c01" property="group-position">2</meta>
<meta property="dcterms:modified">2024-03-01T00:00:00Z</meta>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
<item id="css" href="style.css" media-type="text/css"/>
<item id="cover" href="images/cover.png" media-type="image/png" properties="cover-image"/>
<item id="plate" href="images/plate.png" media-type="image/png"/>
{manifest}
</manifest>
<spine toc="ncx">
{spine}
</spine>
</package>"""
    nav = f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head>
<body><nav epub:type="toc"><h1>Contents</h1><ol>
{nav_items}
</ol></nav></body></html>"""
    ncx_points = "\n".join(f'<navPoint id="n{i}" playOrder="{i}"><navLabel><text>{t}</text></navLabel><content src="{f}"/></navPoint>' for i, (f, t, _) in enumerate(xhtml, 1))
    ncx = f"""<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="urn:uuid:test"/></head>
<docTitle><text>The Quiet Hours</text></docTitle><navMap>{ncx_points}</navMap></ncx>"""
    css = "body { font-family: 'Comic Sans MS'; color: #333; } h1 { text-align: center; } @import url('http://example.invalid/x.css');"

    with zipfile.ZipFile(path, "w") as z:
        z.writestr(zipfile.ZipInfo("mimetype"), "application/epub+zip", compress_type=zipfile.ZIP_STORED)
        z.writestr("META-INF/container.xml", """<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>""", compress_type=zipfile.ZIP_DEFLATED)
        z.writestr("OEBPS/content.opf", opf, compress_type=zipfile.ZIP_DEFLATED)
        z.writestr("OEBPS/nav.xhtml", nav, compress_type=zipfile.ZIP_DEFLATED)
        z.writestr("OEBPS/toc.ncx", ncx, compress_type=zipfile.ZIP_DEFLATED)
        z.writestr("OEBPS/style.css", css, compress_type=zipfile.ZIP_DEFLATED)
        z.writestr("OEBPS/images/cover.png", png(300, 450, (24, 40, 36), (190, 170, 120)))
        z.writestr("OEBPS/images/plate.png", png(240, 160, (120, 120, 140), (230, 230, 220)))
        for f, _, content in xhtml:
            z.writestr(f"OEBPS/{f}", content, compress_type=zipfile.ZIP_DEFLATED)


# ---------------------------------------------------------------- PDF
def make_pdf(path: Path, pages=6):
    objs = []

    def add(s: str) -> int:
        objs.append(s)
        return len(objs)

    font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>")
    bold = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>")
    pages_id_placeholder = len(objs) + 1
    add("PAGES")  # placeholder
    page_ids = []
    for p in range(pages):
        lines = [f"BT /F2 20 Tf 72 720 Td (Section {p + 1}: {['Field', 'Notes', 'Weather', 'Birds', 'Maps', 'Index'][p % 6]}) Tj ET"]
        y = 680
        for para in paragraphs(p + 3, 6):
            words = para.split()
            line = ""
            for w in words:
                if len(line) + len(w) > 78:
                    lines.append(f"BT /F1 12 Tf 72 {y} Td ({line.strip()}) Tj ET")
                    y -= 16
                    line = ""
                line += w + " "
            lines.append(f"BT /F1 12 Tf 72 {y} Td ({line.strip()}) Tj ET")
            y -= 26
        if p == 2:
            lines.append(f"BT /F1 12 Tf 72 {y} Td (The keyword lighthouse appears on page three.) Tj ET")
        lines.append(f"BT /F1 10 Tf 300 40 Td ({p + 1}) Tj ET")
        stream = "\n".join(lines)
        content = add(f"<< /Length {len(stream)} >>\nstream\n{stream}\nendstream")
        page_ids.append(add(f"<< /Type /Page /Parent {pages_id_placeholder} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 {font} 0 R /F2 {bold} 0 R >> >> /Contents {content} 0 R >>"))
    objs[pages_id_placeholder - 1] = f"<< /Type /Pages /Kids [{' '.join(f'{i} 0 R' for i in page_ids)}] /Count {len(page_ids)} >>"
    # Outline
    outline_id = len(objs) + 1
    first = outline_id + 1
    items = []
    for i, pid in enumerate(page_ids):
        me = first + i
        prev = f"/Prev {me - 1} 0 R " if i > 0 else ""
        nxt = f"/Next {me + 1} 0 R " if i < len(page_ids) - 1 else ""
        items.append(f"<< /Title (Section {i + 1}) /Parent {outline_id} 0 R {prev}{nxt}/Dest [{pid} 0 R /XYZ 0 792 0] >>")
    add(f"<< /Type /Outlines /First {first} 0 R /Last {first + len(items) - 1} 0 R /Count {len(items)} >>")
    for it in items:
        add(it)
    info = add("<< /Title (Field Notes from a Small Town) /Author (B. Example) >>")
    catalog = add(f"<< /Type /Catalog /Pages {pages_id_placeholder} 0 R /Outlines {outline_id} 0 R /PageMode /UseOutlines >>")

    out = b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"
    offsets = []
    for i, o in enumerate(objs, 1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n{o}\nendobj\n".encode("latin-1")
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
    for off in offsets:
        out += f"{off:010d} 00000 n \n".encode()
    out += f"trailer\n<< /Size {len(objs) + 1} /Root {catalog} 0 R /Info {info} 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    path.write_bytes(out)


# ---------------------------------------------------------------- TXT / MD / HTML
def make_txt(path: Path):
    parts = ["LETTERS FROM THE COAST", "", "by C. Placeholder", ""]
    for i, t in enumerate(["The Arrival", "Fog", "The Lighthouse Keeper", "Departure"], 1):
        parts += [f"Chapter {i}: {t}", ""]
        for p in paragraphs(i + 10, 8):
            # Hard-wrap at ~70 columns like many plain-text books.
            line, lines = "", []
            for w in p.split():
                if len(line) + len(w) > 70:
                    lines.append(line.rstrip())
                    line = ""
                line += w + " "
            lines.append(line.rstrip())
            parts += lines + [""]
    path.write_text("\n".join(parts), encoding="utf-8")
    # A Latin-1 encoded variant for encoding detection.
    (path.parent / "latin1-notes.txt").write_bytes(
        ("Café notes\n\nLe café était fermé. Où sont les clés ? Ça ne fait rien, déjà vu.\n\n" * 20).encode("latin-1"))


def make_md(path: Path):
    body = ["---", "title: A Garden Almanac", "author: D. Sample", "---", "", "# A Garden Almanac", ""]
    for i, t in enumerate(["Spring", "Summer", "Autumn", "Winter"], 1):
        body += [f"## {t}", ""]
        body += [p + "\n" for p in paragraphs(i + 20, 5)]
        body += ["> A quiet quotation, set apart.", "", "- one\n- two\n- three", "", "<script>window.__mdScript = true</script>", ""]
    path.write_text("\n".join(body), encoding="utf-8")


def make_html(path: Path):
    paras = "\n".join(f"<p>{p}</p>" for p in paragraphs(30, 12))
    path.write_text(f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><title>An Evening Essay</title>
<meta name="author" content="E. Writer"><style>p {{ color: #333 }}</style>
<script>window.__htmlScript = true</script></head>
<body onload="window.__onload=true"><h1>An Evening Essay</h1>{paras}
<h2>Second part</h2>{paras}<iframe src="https://example.invalid"></iframe></body></html>""", encoding="utf-8")


make_epub(OUT / "the-quiet-hours.epub")
make_pdf(OUT / "field-notes.pdf")
make_txt(OUT / "letters-from-the-coast.txt")
make_md(OUT / "garden-almanac.md")
make_html(OUT / "evening-essay.html")
print("fixtures written to", OUT)
