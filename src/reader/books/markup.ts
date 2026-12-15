import { marked } from 'marked'
import { htmlToSections, makeSyntheticBook } from './synthetic'
import { installPurifyHooks, sanitizeFragment } from './sanitize'

export function markdownToBook(md: string, title: string, author = '', language = '') {
  installPurifyHooks()
  // Strip YAML front matter: it is metadata, not literature.
  const body = md.replace(/^---\n[\s\S]*?\n---\n/, '')
  const html = marked.parse(body, { gfm: true, breaks: false, async: false }) as string
  const { sections, toc } = htmlToSections(sanitizeFragment(html), 'm')
  return makeSyntheticBook({ title, author, language, sections, toc })
}

export function htmlToBook(source: string, title: string, author = '', language = '') {
  installPurifyHooks()
  const doc = new DOMParser().parseFromString(source, 'text/html')
  const lang = language || doc.documentElement.getAttribute('lang') || ''
  // Keep the document's own inline styles; scripts and external resources are removed.
  const styles = Array.from(doc.querySelectorAll('head style')).map(s => s.outerHTML).join('\n')
  const clean = sanitizeFragment(styles + doc.body.innerHTML)
  const { sections, toc } = htmlToSections(clean, 'x')
  const docTitle = doc.title?.trim()
  return makeSyntheticBook({ title: title || docTitle || 'Untitled', author, language: lang, sections, toc })
}
