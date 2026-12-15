import { backend } from './backend'
import { downloadName } from './util'

const FILTERS: Record<string, { name: string; extensions: string[] }> = {
  json: { name: 'JSON', extensions: ['json'] },
  md: { name: 'Markdown', extensions: ['md'] },
  txt: { name: 'Plain text', extensions: ['txt'] },
}

/** Ask for a destination with the native save dialog and write a text file. Returns false if cancelled. */
export async function saveTextAs(baseName: string, ext: 'json' | 'md' | 'txt', contents: string): Promise<boolean> {
  const path = await backend.pickSavePath(`${downloadName(baseName)}.${ext}`, [FILTERS[ext]])
  if (!path) return false
  await backend.writeTextFile(path, contents)
  return true
}

/** Pick and read a JSON file. Returns null if cancelled. */
export async function openJsonFile(title: string): Promise<unknown | null> {
  const paths = await backend.pickFiles({ multiple: false, filters: [FILTERS.json], title })
  if (!paths?.length) return null
  const text = await backend.readTextFile(paths[0])
  try { return JSON.parse(text) } catch { throw new Error('The file is not valid JSON.') }
}
