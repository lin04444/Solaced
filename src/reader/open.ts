import { backend } from '../lib/backend'
import type { Book } from '../lib/types'
import type { EngineCallbacks, ReaderEngine } from './engine'

/** Load a library book and create the matching reading engine. */
export async function createEngine(book: Book, host: HTMLElement, cb: EngineCallbacks): Promise<ReaderEngine> {
  if (book.format === 'pdf') {
    const [{ openPdf }, { PdfEngine }] = await Promise.all([import('./pdf/pdfjs'), import('./engines/pdf')])
    const url = await backend.bookUrl(book.id)
    let pdf
    if (url) {
      try { pdf = await openPdf({ url }) } catch { pdf = null }
    }
    pdf ??= await openPdf({ data: await backend.readBookFile(book.id) })
    return new PdfEngine(host, pdf, cb)
  }
  const { ReflowEngine } = await import('./engines/reflow')
  let doc: unknown
  if (book.format === 'epub') {
    const { makeEpubBook } = await import('./books/epub')
    doc = await makeEpubBook(await backend.readBookFile(book.id))
  } else {
    const { text } = await backend.readBookText(book.id)
    if (book.format === 'txt') {
      const { textToBook } = await import('./books/text')
      doc = textToBook(text, book.title, book.author, book.language)
    } else if (book.format === 'md') {
      const { markdownToBook } = await import('./books/markup')
      doc = markdownToBook(text, book.title, book.author, book.language)
    } else {
      const { htmlToBook } = await import('./books/markup')
      doc = htmlToBook(text, book.title, book.author, book.language)
    }
  }
  return new ReflowEngine(host, doc, cb)
}
