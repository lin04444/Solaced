// Builds small EPUB 3 files from original Solaced test texts. They exist so the
// whole purchase → library → reader path can be tested with content Solaced
// owns. Nothing commercial is bundled.
import zlib from 'node:zlib'

interface Entry { name: string; data: Buffer; store: boolean }

/** Minimal ZIP writer (stored + deflated entries), enough for EPUB. */
export function zip(entries: Entry[]): Buffer {
  const parts: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8')
    const body = e.store ? e.data : zlib.deflateRawSync(e.data)
    const crc = zlib.crc32(e.data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(e.store ? 0 : 8, 8); local.writeUInt16LE(0, 10); local.writeUInt16LE(0x21, 12)
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(e.data.length, 22)
    local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28)
    parts.push(local, name, body)
    const c = Buffer.alloc(46)
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8)
    c.writeUInt16LE(e.store ? 0 : 8, 10); c.writeUInt16LE(0, 12); c.writeUInt16LE(0x21, 14)
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(e.data.length, 24)
    c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42)
    central.push(c, name)
    offset += 30 + name.length + body.length
  }
  const cd = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, cd, end])
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export interface OriginalBook { id: string; title: string; author: string; language: string; description: string; chapters: { title: string; paragraphs: string[] }[] }

export function buildEpub(b: OriginalBook): Buffer {
  const files: Entry[] = [{ name: 'mimetype', data: Buffer.from('application/epub+zip'), store: true }]
  const add = (name: string, text: string) => files.push({ name, data: Buffer.from(text, 'utf8'), store: false })
  add('META-INF/container.xml', `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`)
  const chapters = b.chapters.map((c, i) => ({ ...c, file: `chapter-${i + 1}.xhtml`, id: `c${i + 1}` }))
  add('OEBPS/style.css', 'body{font-family:serif;line-height:1.55;margin:0 5%}h1{font-size:1.5em;margin:2em 0 1em;font-weight:normal}p{margin:0;text-indent:1.4em}h1+p{text-indent:0}.note{font-size:.85em;color:#666;text-indent:0;margin-top:2em}')
  const page = (title: string, body: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${b.language}" lang="${b.language}"><head><title>${esc(title)}</title><link rel="stylesheet" href="style.css"/></head><body>${body}</body></html>`
  for (const c of chapters) add(`OEBPS/${c.file}`, page(c.title, `<section epub:type="chapter"><h1>${esc(c.title)}</h1>${c.paragraphs.map(p => `<p>${esc(p)}</p>`).join('')}</section>`))
  add('OEBPS/about.xhtml', page('About this edition', `<section><h1>About this edition</h1><p class="note">${esc(b.description)}</p><p class="note">This is an original Solaced test text, written for testing purchases and reading. It may be shared freely.</p></section>`))
  add('OEBPS/nav.xhtml', page('Contents', `<nav epub:type="toc" id="toc"><h1>Contents</h1><ol>${chapters.map(c => `<li><a href="${c.file}">${esc(c.title)}</a></li>`).join('')}<li><a href="about.xhtml">About this edition</a></li></ol></nav>`))
  add('OEBPS/content.opf', `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="${b.language}">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="uid">urn:solaced:${esc(b.id)}</dc:identifier><dc:title>${esc(b.title)}</dc:title><dc:creator>${esc(b.author)}</dc:creator>
<dc:language>${b.language}</dc:language><dc:publisher>Solaced (test content)</dc:publisher><dc:description>${esc(b.description)}</dc:description>
<dc:rights>Original Solaced test text. Free to share.</dc:rights><meta property="dcterms:modified">2026-12-01T00:00:00Z</meta>
</metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="css" href="style.css" media-type="text/css"/>
${chapters.map(c => `<item id="${c.id}" href="${c.file}" media-type="application/xhtml+xml"/>`).join('\n')}<item id="about" href="about.xhtml" media-type="application/xhtml+xml"/></manifest>
<spine>${chapters.map(c => `<itemref idref="${c.id}"/>`).join('')}<itemref idref="about"/></spine>
</package>`)
  return zip(files)
}

/** Original texts written for Solaced's test catalogue. */
export const ORIGINAL_BOOKS: OriginalBook[] = [
  {
    id: 'sol-lantern-archive', title: 'The Lantern Archive', author: 'Solaced Editions', language: 'en',
    description: 'A short original fantasy novella about an archivist who catalogues the light of extinguished lanterns.',
    chapters: [
      { title: 'I. The Keeper of Small Lights', paragraphs: [
        'In the lower city of Vell, where the canals ran slow and green, there was a building with no windows and a great many lanterns. Ilsabet Marrow had kept it for eleven years. She had a ledger for every flame.',
        'People brought her lanterns when they could no longer bear to light them: the lamp from a sickroom, the lantern carried home from a wedding, the candle that had burned in a window for a sailor who did not come back. She wrote down where each one had been and what it had seen, and then she set it on a shelf, unlit, among the others.',
        'The shelves went up into the dark further than anyone had measured. On quiet nights she thought she could hear the lanterns remembering.',
      ] },
      { title: 'II. A Lantern Without a Name', paragraphs: [
        'The lantern that arrived on the first day of the thaw had no story attached to it. A boy left it on the step and ran. It was made of blackened brass and a glass so old it had gone the colour of weak tea.',
        'Ilsabet turned it in her hands. There was no maker’s mark, no initials, no wax. When she opened the little door, the wick was not burned at all. It had never been lit.',
        '“Everything has seen something,” she told it, because she had a habit of talking to the shelves. “Even you.”',
      ] },
      { title: 'III. What the Glass Kept', paragraphs: [
        'She lit it at midnight, against every rule she had written for herself. The flame came up blue, then gold, and the tea-coloured glass filled with a landscape she did not know: a road between two hills, a gate with a broken hinge, a woman waiting with her hand raised against the sun.',
        'The woman in the glass looked up, directly at Ilsabet, and lowered her hand.',
        'By the time the oil ran out, Ilsabet had filled four pages of the ledger. She had never needed more than one.',
      ] },
      { title: 'IV. The Road Between Two Hills', paragraphs: [
        'It took her nine days to find the road. It was real, which surprised her less than she expected. The gate was still broken. Beyond it was an orchard nobody had pruned in a generation, and beyond the orchard a house with every window lit.',
        'The woman from the glass opened the door before Ilsabet could knock. She was older now, much older, and she was holding a lantern exactly like the one in Ilsabet’s satchel, except that hers had been burning for a very long time.',
        '“You brought the other one,” the woman said. “Good. It was always meant to be lit from this end.”',
      ] },
      { title: 'V. Ledger', paragraphs: [
        'Ilsabet went home in the spring with an empty satchel and a new entry in the ledger, the last on its page. Under Seen, she wrote: a door that was waiting to be answered.',
        'She did not light the shelves after that. But on quiet nights she left one lantern burning by the entrance, so that whoever came with the next story would find the step.',
      ] },
    ],
  },
  {
    id: 'sol-quiet-rooms', title: 'Notes on Quiet Rooms', author: 'Solaced Editions', language: 'en',
    description: 'Five short original essays on reading, attention and the places where both happen.',
    chapters: [
      { title: 'On Beginning', paragraphs: [
        'Every book asks for a small act of faith at the start: that the first page is worth the second. Most of what we call taste is simply how long we are willing to extend that faith, and to whom.',
        'The best beginnings do not demand attention. They make room for it, the way a good room makes room for a chair.',
      ] },
      { title: 'On Margins', paragraphs: [
        'A margin is the part of the page that belongs to the reader. Generous margins are a courtesy; narrow ones are a hurry. When a book feels breathless, look at its margins before you blame its sentences.',
      ] },
      { title: 'On Returning', paragraphs: [
        'Re-reading is not repetition. The book stays where it was; the reader has moved. What we find on the second visit is mostly a record of the distance travelled in between.',
      ] },
      { title: 'On Light', paragraphs: [
        'Reading light should arrive from one side and slightly behind, like good advice. Light from the front is a performance. Light from above is an interrogation.',
      ] },
      { title: 'On Ending', paragraphs: [
        'The last page of a good book is a door, not a wall. We close it gently because we intend to remember where it was.',
      ] },
    ],
  },
]
