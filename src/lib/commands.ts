// Command registry and keyboard shortcut handling.

export type CommandScope = 'app' | 'reader'

export interface CommandDef {
  id: string
  label: string
  keys: string[]
  scope: CommandScope
  /** Shown in the command palette */
  palette?: boolean
  /** Fixed shortcuts cannot be reassigned (e.g. Escape) */
  fixed?: boolean
  group: 'Reading' | 'Navigation' | 'Typography' | 'Application' | 'Grand Library'
}

export const COMMANDS: CommandDef[] = [
  { id: 'nextPage', label: 'Next page', keys: ['ArrowRight', 'PageDown'], scope: 'reader', group: 'Navigation' },
  { id: 'prevPage', label: 'Previous page', keys: ['ArrowLeft', 'PageUp'], scope: 'reader', group: 'Navigation' },
  { id: 'scrollDown', label: 'Scroll down', keys: ['ArrowDown'], scope: 'reader', group: 'Navigation' },
  { id: 'scrollUp', label: 'Scroll up', keys: ['ArrowUp'], scope: 'reader', group: 'Navigation' },
  { id: 'advance', label: 'Advance page or scroll', keys: ['Space'], scope: 'reader', group: 'Navigation' },
  { id: 'retreat', label: 'Go back a page or scroll', keys: ['Shift+Space'], scope: 'reader', group: 'Navigation' },
  { id: 'nextChapter', label: 'Next chapter', keys: ['Ctrl+ArrowRight'], scope: 'reader', palette: true, group: 'Navigation' },
  { id: 'prevChapter', label: 'Previous chapter', keys: ['Ctrl+ArrowLeft'], scope: 'reader', palette: true, group: 'Navigation' },
  { id: 'bookStart', label: 'Go to beginning of book', keys: ['Ctrl+Home'], scope: 'reader', palette: true, group: 'Navigation' },
  { id: 'jump', label: 'Go to location, percentage or page', keys: ['Ctrl+G'], scope: 'reader', palette: true, group: 'Navigation' },
  { id: 'toc', label: 'Table of contents', keys: ['Ctrl+T'], scope: 'reader', palette: true, group: 'Navigation' },
  { id: 'search', label: 'Search in book', keys: ['Ctrl+F'], scope: 'reader', palette: true, group: 'Reading' },
  { id: 'bookmark', label: 'Toggle bookmark', keys: ['Ctrl+B'], scope: 'reader', palette: true, group: 'Reading' },
  { id: 'annotations', label: 'Bookmarks, highlights and notes', keys: ['Ctrl+Shift+B'], scope: 'reader', palette: true, group: 'Reading' },
  { id: 'appearance', label: 'Appearance', keys: ['Ctrl+Shift+A'], scope: 'reader', palette: true, group: 'Typography' },
  { id: 'fontUp', label: 'Increase font size', keys: ['Ctrl+=', 'Ctrl+Shift+='], scope: 'reader', palette: true, group: 'Typography' },
  { id: 'fontDown', label: 'Decrease font size', keys: ['Ctrl+-'], scope: 'reader', palette: true, group: 'Typography' },
  { id: 'fontReset', label: 'Reset font size', keys: ['Ctrl+0'], scope: 'reader', palette: true, group: 'Typography' },
  { id: 'controls', label: 'Show reading controls', keys: ['Ctrl+Shift+H'], scope: 'reader', palette: true, group: 'Reading' },
  { id: 'togglePure', label: 'Toggle Pure Mode', keys: ['F10'], scope: 'reader', palette: true, group: 'Reading' },
  { id: 'toggleGrand', label: 'Toggle Grand Library Mode', keys: ['F9'], scope: 'reader', palette: true, group: 'Grand Library' },
  { id: 'cabinet', label: 'Open the Chamber Cabinet', keys: ['Ctrl+Shift+G'], scope: 'app', palette: true, group: 'Grand Library' },
  { id: 'orchestra', label: 'Chamber Orchestra (music and ambience)', keys: ['Ctrl+Shift+M'], scope: 'reader', palette: true, group: 'Grand Library' },
  { id: 'library', label: 'Return to library', keys: ['Ctrl+L'], scope: 'reader', palette: true, group: 'Application' },
  { id: 'toggleFullscreen', label: 'Toggle fullscreen', keys: ['F11'], scope: 'app', palette: true, group: 'Application' },
  { id: 'toggleDark', label: 'Toggle light and dark appearance', keys: ['Ctrl+Shift+D'], scope: 'app', palette: true, group: 'Application' },
  { id: 'palette', label: 'Command palette', keys: ['Ctrl+Shift+P'], scope: 'app', group: 'Application' },
  { id: 'settings', label: 'Open settings', keys: ['Ctrl+,'], scope: 'app', palette: true, group: 'Application' },
  { id: 'import', label: 'Import books', keys: ['Ctrl+O'], scope: 'app', palette: true, group: 'Application' },
  { id: 'importFolder', label: 'Import a folder', keys: [], scope: 'app', palette: true, group: 'Application' },
  { id: 'importUrl', label: 'Import from a web address', keys: [], scope: 'app', palette: true, group: 'Application' },
  { id: 'discover', label: 'Open the bookstore', keys: ['Ctrl+Shift+O'], scope: 'app', palette: true, group: 'Application' },
  { id: 'journal', label: 'Reading journal for this book', keys: ['Ctrl+J'], scope: 'reader', palette: true, group: 'Reading' },
  { id: 'searchLibrary', label: 'Search library', keys: ['Ctrl+K'], scope: 'app', palette: true, group: 'Application' },
  { id: 'escape', label: 'Close overlay or exit Pure Mode', keys: ['Escape'], scope: 'app', fixed: true, group: 'Application' },
]

const MOD_ORDER = ['Ctrl', 'Alt', 'Shift', 'Meta']

/** Normalise a keyboard event into a stable combo string like "Ctrl+Shift+ArrowRight". */
export function comboFromEvent(e: KeyboardEvent): string | null {
  let key = e.key
  if (['Control', 'Shift', 'Alt', 'Meta', 'Dead', 'Unidentified', 'Process'].includes(key)) return null
  if (key === ' ' || key === 'Spacebar') key = 'Space'
  else if (key === '+' ) key = '='
  else if (key === '_') key = '-'
  else if (e.code === 'NumpadAdd') key = '='
  else if (e.code === 'NumpadSubtract') key = '-'
  else if (key === 'Esc') key = 'Escape'
  else if (key.length === 1) {
    // Use the physical digit/letter when Shift alters the character (e.g. Ctrl+Shift+D → "D")
    if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3)
    else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5)
    else key = key.toUpperCase()
  }
  const mods: string[] = []
  if (e.ctrlKey) mods.push('Ctrl')
  if (e.altKey) mods.push('Alt')
  if (e.shiftKey) mods.push('Shift')
  if (e.metaKey) mods.push('Meta')
  return [...mods, key].join('+')
}

export function normaliseCombo(combo: string): string {
  const parts = combo.split('+').filter(Boolean)
  // Handle literal "+" key e.g. "Ctrl++"
  if (combo.endsWith('++')) parts.push('=')
  const key = parts.filter(p => !MOD_ORDER.includes(p)).pop() ?? ''
  const mods = MOD_ORDER.filter(m => parts.includes(m))
  return [...mods, key].join('+')
}

const PRETTY: Record<string, string> = {
  ArrowRight: '→', ArrowLeft: '←', ArrowUp: '↑', ArrowDown: '↓', '=': 'Plus', '-': 'Minus', ',': 'Comma',
  PageDown: 'Page Down', PageUp: 'Page Up', Escape: 'Esc',
}
export function prettyCombo(combo: string): string {
  return combo.split('+').map(p => PRETTY[p] ?? p).join(' + ')
}

export function effectiveKeys(overrides: Record<string, string[]>): Map<string, string[]> {
  const m = new Map<string, string[]>()
  for (const c of COMMANDS) m.set(c.id, c.fixed ? c.keys : overrides[c.id] ?? c.keys)
  return m
}

export function keyMap(overrides: Record<string, string[]>): Map<string, string> {
  const map = new Map<string, string>()
  for (const [id, keys] of effectiveKeys(overrides)) for (const k of keys) map.set(normaliseCombo(k), id)
  return map
}

/** Returns the id of the command already using `combo`, if any (other than `except`). */
export function findConflict(overrides: Record<string, string[]>, combo: string, except: string): string | null {
  const n = normaliseCombo(combo)
  for (const [id, keys] of effectiveKeys(overrides))
    if (id !== except && keys.some(k => normaliseCombo(k) === n)) return id
  return null
}

/** Shortcuts that would break typing or the OS and are therefore refused. */
export function isReservedCombo(combo: string): boolean {
  const n = normaliseCombo(combo)
  return ['Ctrl+C', 'Ctrl+V', 'Ctrl+X', 'Ctrl+A', 'Ctrl+Z', 'Ctrl+Y', 'Alt+F4', 'Escape', 'Tab', 'Shift+Tab', 'Enter'].includes(n)
    || /^(Shift\+)?[A-Z0-9]$/.test(n)
}

// ---------------- runtime dispatch ----------------

type Handler = () => void | boolean
const handlers = new Map<string, Handler[]>()

/** Register a handler; later registrations take precedence. Returns an unregister function. */
export function onCommand(id: string, h: Handler): () => void {
  const list = handlers.get(id) ?? []
  list.push(h)
  handlers.set(id, list)
  return () => {
    const l = handlers.get(id)
    if (l) l.splice(l.indexOf(h), 1)
  }
}

export function runCommand(id: string): boolean {
  const list = handlers.get(id)
  if (!list?.length) return false
  for (let i = list.length - 1; i >= 0; i--) {
    // a handler may return false to let an earlier one handle it
    if (list[i]() !== false) return true
  }
  return false
}

export function hasHandler(id: string) {
  return (handlers.get(id)?.length ?? 0) > 0
}

let currentKeyMap = keyMap({})
export function setShortcutOverrides(o: Record<string, string[]>) {
  currentKeyMap = keyMap(o)
}

let captureHook: ((e: KeyboardEvent) => boolean) | null = null
/** While set, all key events go to the hook (used when recording a shortcut). */
export function setKeyCapture(h: ((e: KeyboardEvent) => boolean) | null) { captureHook = h }

const isEditable = (t: EventTarget | null) => {
  const el = t as HTMLElement | null
  if (!el || !el.tagName) return false
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)
}

/** Handles a key event from the main window or from a book iframe. */
export function handleKeydown(e: KeyboardEvent): void {
  if (captureHook && captureHook(e)) return
  const combo = comboFromEvent(e)
  if (!combo) return
  const editable = isEditable(e.target)
  if (editable && combo !== 'Escape' && !combo.startsWith('Ctrl+') && !/^F\d+$/.test(combo)) return
  if (editable && ['Ctrl+A', 'Ctrl+C', 'Ctrl+V', 'Ctrl+X', 'Ctrl+Z', 'Ctrl+ArrowLeft', 'Ctrl+ArrowRight', 'Ctrl+Home'].includes(combo)) return
  const id = currentKeyMap.get(normaliseCombo(combo))
  if (!id) return
  if (runCommand(id)) {
    e.preventDefault()
    e.stopPropagation()
  }
}
