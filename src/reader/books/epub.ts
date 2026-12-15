// EPUB loading through the vendored foliate-js parser, with resource limits
// and content sanitisation hooks.
import { configure, ZipReader, BlobReader, TextWriter, BlobWriter } from '../../vendor/foliate-js/vendor/zip.js'
import { EPUB } from '../../vendor/foliate-js/epub.js'
import { sanitizeMarkup, stripExternalCss } from './sanitize'

const MAX_ENTRIES = 20_000
const MAX_ENTRY = 64 * 1024 * 1024
const MAX_TOTAL = 2 * 1024 * 1024 * 1024

interface ZipEntry { filename: string; uncompressedSize: number; getData: (w: unknown) => Promise<unknown> }

async function makeZipLoader(blob: Blob) {
  configure({ useWebWorkers: false })
  const reader = new ZipReader(new BlobReader(blob))
  const entries = (await reader.getEntries()) as unknown as ZipEntry[]
  if (entries.length > MAX_ENTRIES) throw new Error('The EPUB contains too many files.')
  const total = entries.reduce((s, e) => s + (e.uncompressedSize || 0), 0)
  if (total > MAX_TOTAL) throw new Error('The EPUB expands to an unreasonable size.')
  const map = new Map(entries.map(e => [e.filename, e]))
  const guard = (e: ZipEntry) => {
    if (e.uncompressedSize > MAX_ENTRY) throw new Error(`“${e.filename}” is unreasonably large.`)
    return e
  }
  const loadText = (name: string) => {
    const e = map.get(name)
    return e ? guard(e).getData(new TextWriter()) : null
  }
  const loadBlob = (name: string, type?: string) => {
    const e = map.get(name)
    return e ? guard(e).getData(new BlobWriter(type)) : null
  }
  const getSize = (name: string) => map.get(name)?.uncompressedSize ?? 0
  return { entries, loadText, loadBlob, getSize, sha1: undefined }
}

export interface EpubBook {
  sections: { id: string; linear?: string; createDocument?: () => Promise<Document> }[]
  toc?: { label: string; href: string; subitems?: unknown[] }[]
  metadata: Record<string, unknown>
  rendition?: { layout?: string }
  dir?: string
  getCover: () => Promise<Blob | null>
  transformTarget?: EventTarget
  destroy?: () => void
}

export async function makeEpubBook(data: ArrayBuffer | Blob): Promise<EpubBook> {
  const blob = data instanceof Blob ? data : new Blob([data])
  const loader = await makeZipLoader(blob)
  const book = (await new EPUB(loader).init()) as unknown as EpubBook
  const target = book.transformTarget
  if (target) {
    // Never load scripts.
    target.addEventListener('load', (e: Event) => {
      const d = (e as CustomEvent).detail
      if (d.isScript) d.allow = false
    })
    // Sanitise markup and styles before they become blob URLs.
    target.addEventListener('data', (e: Event) => {
      const d = (e as CustomEvent).detail
      const type: string = d.type ?? ''
      if (/html|xml|svg/.test(type)) d.data = Promise.resolve(d.data).then((s: unknown) => typeof s === 'string' ? sanitizeMarkup(s, type) : s)
      else if (type === 'text/css') d.data = Promise.resolve(d.data).then((s: unknown) => typeof s === 'string' ? stripExternalCss(s) : s)
    })
  }
  return book
}

/** Normalise foliate's language-map metadata into plain strings. */
export function readEpubMetadata(meta: Record<string, unknown>) {
  const str = (v: unknown): string => {
    if (!v) return ''
    if (typeof v === 'string') return v
    if (Array.isArray(v)) return v.map(str).filter(Boolean).join(', ')
    if (typeof v === 'object') {
      const o = v as Record<string, unknown>
      if ('name' in o) return str(o.name)
      const vals = Object.values(o)
      return vals.length ? str(vals[0]) : ''
    }
    return String(v)
  }
  return {
    title: str(meta.title),
    author: str(meta.author),
    language: str(meta.language),
    description: str(meta.description).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    published: str(meta.published),
  }
}
