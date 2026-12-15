import { plainTextMeta, stemTitle } from './titles'
// Metadata helpers that run in the interface: PDF metadata and covers (rendered
// with PDF.js), and metadata for the in-browser development backend.
import { backend } from '../../lib/backend'
import type { Book, BookFormat } from '../../lib/types'
import { replaceBook } from '../../lib/store'

export interface Inspected { title?: string; author?: string; language?: string; description?: string; published?: string; cover?: Blob }

const junkTitle = (t: string) => !t.trim() || /^(microsoft (word|powerpoint)|untitled|document\d*$)|\.(docx?|pdf|indd|tex|dvi)$/i.test(t.trim())

export async function inspectFile(format: BookFormat, buf: ArrayBuffer, fileName: string): Promise<Inspected> {
  if (format === 'epub') {
    const { makeEpubBook, readEpubMetadata } = await import('./epub')
    const book = await makeEpubBook(buf)
    const m = readEpubMetadata(book.metadata)
    const cover = await book.getCover().catch(() => null)
    return { ...m, cover: cover ?? undefined }
  }
  if (format === 'pdf') {
    const r = await pdfInfo({ data: buf.slice(0) }) // pdf.js transfers (detaches) the buffer it is given
    return r
  }
  const text = new TextDecoder().decode(buf.slice(0, 256 * 1024))
  if (format === 'md') {
    const fm = text.match(/^---\n([\s\S]*?)\n---/)
    const get = (k: string) => fm?.[1].match(new RegExp(`^${k}:\\s*["']?(.*?)["']?\\s*$`, 'mi'))?.[1]
    return { title: get('title') ?? text.match(/^# (.+)$/m)?.[1]?.trim(), author: get('author') }
  }
  if (format === 'html') {
    const doc = new DOMParser().parseFromString(text, 'text/html')
    return { title: doc.title.trim(), author: doc.querySelector('meta[name="author"]')?.getAttribute('content') ?? '', language: doc.documentElement.lang }
  }
  const t = plainTextMeta(decodeLoose(buf.slice(0, 64 * 1024)))
  return { title: t.title ?? stemTitle(fileName), author: t.author }
}

function decodeLoose(buf: ArrayBuffer) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf) } catch { return new TextDecoder('windows-1252').decode(buf) }
}

async function pdfInfo(src: { data?: ArrayBuffer; url?: string }): Promise<Inspected> {
  const { openPdf } = await import('../pdf/pdfjs')
  const pdf = await openPdf(src)
  try {
    const meta = await pdf.getMetadata().catch(() => null)
    const info = (meta?.info ?? {}) as Record<string, unknown>
    const title = typeof info.Title === 'string' && !junkTitle(info.Title) ? info.Title.trim() : undefined
    const author = typeof info.Author === 'string' ? info.Author.trim() : undefined
    const page = await pdf.getPage(1)
    const vp0 = page.getViewport({ scale: 1 })
    const scale = 640 / vp0.width
    const vp = page.getViewport({ scale })
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(vp.width)
    canvas.height = Math.round(vp.height)
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise
    const cover = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/jpeg', 0.86))
    return { title, author, cover: cover ?? undefined, language: typeof info.Language === 'string' ? info.Language : undefined }
  } finally {
    pdf.loadingTask.destroy()
  }
}

/** After a PDF import, fill in metadata and a cover from the document itself. */
export async function enrichPdfs(books: Book[]) {
  for (const b of books) {
    try {
      const url = await backend.bookUrl(b.id)
      const info = url ? await pdfInfo({ url }).catch(async () => pdfInfo({ data: await backend.readBookFile(b.id) }))
        : await pdfInfo({ data: await backend.readBookFile(b.id) })
      let book = b
      if (info.cover) book = await backend.saveCover(b.id, new Uint8Array(await info.cover.arrayBuffer()))
      const patch: Record<string, string> = {}
      if (info.title) patch.title = info.title
      if (info.author && !b.author) patch.author = info.author
      if (info.language && !b.language) patch.language = info.language
      if (Object.keys(patch).length) book = await backend.updateBook(b.id, patch)
      replaceBook(book)
    } catch (e) {
      backend.log('warn', `pdf metadata for ${b.filePath}: ${String((e as Error)?.message ?? e)}`)
    }
  }
}
