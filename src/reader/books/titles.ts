// Title heuristics shared by the development backend (the desktop app does the
// same in Rust, see src-tauri/src/meta.rs).

export function stemTitle(fileName: string): string {
  let s = fileName.replace(/\.[^.]+$/, '').replace(/_/g, ' ')
  if (!s.includes(' ') && (s.match(/-/g)?.length ?? 0) >= 2) s = s.replace(/-/g, ' ')
  return s.trim() || 'Untitled'
}

const SMALL = new Set(['a', 'an', 'and', 'the', 'of', 'in', 'on', 'at', 'to', 'for', 'from', 'by'])
export function titleCase(s: string) {
  return s.split(/\s+/).map((w, i) => {
    const l = w.toLowerCase()
    return i > 0 && SMALL.has(l) ? l : l.charAt(0).toUpperCase() + l.slice(1)
  }).join(' ')
}

/** Title and author from the opening lines of a plain-text book. */
export function plainTextMeta(text: string): { title?: string; author?: string } {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean).slice(0, 6)
  const first = lines[0]
  if (!first) return {}
  const words = first.split(/\s+/).length
  if (words > 12 || first.length > 80 || /[.,;:]$/.test(first) || !/\p{L}/u.test(first)) return {}
  const title = /\p{Ll}/u.test(first) ? first : titleCase(first)
  for (const l of lines.slice(1, 4)) {
    const m = l.match(/^(by|von|par|di|por)\s+(.{1,70})$/i)
    if (m) return { title, author: m[2].trim() }
  }
  return { title }
}
