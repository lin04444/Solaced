// Content safety for imported documents: scripts never run, and book content
// cannot reach the network or local files. This complements the CSP of the app.
import DOMPurify from 'dompurify'

const URL_ATTRS = ['src', 'href', 'poster', 'data', 'action', 'formaction', 'background', 'srcset', 'xlink:href']
const DANGEROUS = 'script, iframe, frame, frameset, object, embed, applet, form, base, portal, meta[http-equiv], link[rel~="import"], link[rel~="prefetch"], link[rel~="preload"]'

const isExternal = (v: string) => /^\s*(https?:|ftp:|\/\/|file:)/i.test(v)
const isScriptUrl = (v: string) => /^\s*(javascript|vbscript|data:text\/html)/i.test(v)

/** Clean a parsed document in place. */
export function scrubDocument(doc: Document) {
  doc.querySelectorAll(DANGEROUS).forEach(el => el.remove())
  for (const el of Array.from(doc.getElementsByTagName('*'))) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase()
      if (name.startsWith('on')) { el.removeAttribute(attr.name); continue }
      if (URL_ATTRS.includes(name) || name.endsWith(':href')) {
        const v = attr.value
        if (isScriptUrl(v)) { el.removeAttribute(attr.name); continue }
        // External links stay clickable (handled by the reader) but external resources are not loaded.
        if (isExternal(v) && !(el.localName === 'a' && name === 'href')) el.removeAttribute(attr.name)
      }
    }
    if (el.localName === 'link' && el.getAttribute('href') && isExternal(el.getAttribute('href')!)) el.remove()
  }
  for (const style of Array.from(doc.querySelectorAll('style'))) {
    style.textContent = stripExternalCss(style.textContent ?? '')
  }
}

export function stripExternalCss(css: string): string {
  return css
    .replace(/@import\s+(url\()?\s*["']?(https?:|\/\/)[^;]*;/gi, '')
    .replace(/url\(\s*["']?(https?:|\/\/|file:)[^)]*\)/gi, 'none')
    .replace(/expression\s*\(/gi, '(')
}

/** Sanitise an (X)HTML or SVG resource string from an EPUB. */
export function sanitizeMarkup(str: string, type: string): string {
  const mime = type.includes('svg') ? 'image/svg+xml' : type.includes('xhtml') ? 'application/xhtml+xml' : 'text/html'
  let doc = new DOMParser().parseFromString(str, mime as DOMParserSupportedType)
  if (doc.querySelector('parsererror')) doc = new DOMParser().parseFromString(str, 'text/html')
  scrubDocument(doc)
  if (mime === 'text/html' || doc.querySelector('parsererror'))
    return '<!DOCTYPE html>\n' + doc.documentElement.outerHTML
  return new XMLSerializer().serializeToString(doc)
}

/** Sanitise standalone HTML (HTML and Markdown books) into safe body markup. */
export function sanitizeFragment(html: string): string {
  return DOMPurify.sanitize(html, {
    FORCE_BODY: true,
    ADD_TAGS: ['style'],
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'link', 'meta', 'base'],
    FORBID_ATTR: ['srcset'],
    ALLOW_DATA_ATTR: false,
  })
}

let hooked = false
export function installPurifyHooks() {
  if (hooked) return
  hooked = true
  DOMPurify.addHook('uponSanitizeAttribute', (node, data) => {
    const name = data.attrName.toLowerCase()
    if ((name === 'src' || name === 'poster' || name === 'background') && data.attrValue) {
      const v = data.attrValue.trim()
      // Only embedded data images are allowed; files next to an HTML document are not accessible.
      if (!/^data:image\//i.test(v)) {
        data.keepAttr = false
        if (node.nodeName === 'IMG' && !node.getAttribute('alt')) node.setAttribute('alt', '')
      }
    }
  })
  DOMPurify.addHook('afterSanitizeElements', node => {
    if (node.nodeName === 'STYLE' && node.textContent) node.textContent = stripExternalCss(node.textContent)
  })
}
