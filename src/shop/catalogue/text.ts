// Turning catalogue descriptions (often HTML) into plain paragraphs. Nothing
// from a catalogue is ever inserted as HTML.
export function plainText(html: string): string {
  if (!html) return ''
  if (!/[<&]/.test(html)) return html.trim()
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html')
  const root = doc.body.firstElementChild ?? doc.body
  root.querySelectorAll('br').forEach(br => br.replaceWith('\n'))
  root.querySelectorAll('p, div, li, h1, h2, h3, h4').forEach(el => el.append('\n\n'))
  return (root.textContent ?? '').replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** Secure image addresses: https only, without decorative page-curl effects. */
export function cleanImage(url: string | undefined | null): string | null {
  if (!url) return null
  let u: URL
  try { u = new URL(url.replace(/^http:\/\//, 'https://')) } catch { return null }
  if (u.protocol !== 'https:') return null
  u.searchParams.delete('edge')
  return u.toString()
}
