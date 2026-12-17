// Books arriving from outside: files opened with Solaced (Explorer's "Open
// with", a double-click on an associated .epub, a second launch) and, only if
// the reader set it up, new files in folders they chose to watch.
import { backend } from '../lib/backend'
import { importPaths, navigate, saveKv, useStore } from '../lib/store'

const EBOOK = /\.(epub|pdf|txt|md|markdown|html?|xhtml)$/i

function openBook(id: string) {
  navigate({ name: 'reader', bookId: id, experience: useStore.getState().settings.defaultExperience })
}

/** Import files the system handed to Solaced and open the book when there is one. */
export async function openFiles(paths: string[]) {
  const files = paths.filter(p => EBOOK.test(p))
  if (!files.length) return
  const report = await importPaths(files)
  if (!report || files.length !== 1) return
  const id = report.imported[0]?.id ?? report.duplicates[0]?.existingId
  if (id) openBook(id)
}

let started = false
export function startIncoming() {
  if (started || backend.kind !== 'tauri') return
  started = true
  backend.launchPaths().then(openFiles, () => {})
  backend.onOpenFiles(paths => { openFiles(paths) })
  startWatching()
}

// ---------------------------------------------------------------- watched folders

const INTERVAL = 60_000
let timer: ReturnType<typeof setInterval> | null = null
let scanning = false

type Marks = Record<string, number>
const marks = (): Marks => (useStore.getState().kv.watchMarks as Marks | undefined) ?? {}

/** A newly watched folder starts now: files already in it are never imported. */
export async function markFolder(dir: string) {
  await saveKv('watchMarks', { ...marks(), [dir]: Date.now() })
}

export async function scanWatched() {
  const w = useStore.getState().settings.watch
  if (scanning || !w.folders.length) return
  scanning = true
  try {
    const m = { ...marks() }
    const found: string[] = []
    for (const dir of w.folders) {
      const since = m[dir] ?? Date.now()
      try {
        const files = await backend.scanFolder(dir, since, w.includePdf)
        found.push(...files.map(f => f.path))
        m[dir] = Math.max(since, ...files.map(f => f.modified))
      } catch (e) {
        backend.log('warn', `watched folder ${dir}: ${e instanceof Error ? e.message : String(e)}`)
        if (m[dir] == null) m[dir] = since
      }
    }
    await saveKv('watchMarks', m)
    if (!found.length) return
    const report = await importPaths(found)
    if (w.openAfterImport && report?.imported.length === 1) openBook(report.imported[0].id)
  } finally { scanning = false }
}

export function startWatching() {
  if (timer) clearInterval(timer)
  timer = null
  if (backend.kind !== 'tauri' || !useStore.getState().settings.watch.folders.length) return
  timer = setInterval(scanWatched, INTERVAL)
  setTimeout(scanWatched, 5_000)
}
