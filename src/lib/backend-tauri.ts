import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { open, save, ask } from '@tauri-apps/plugin-dialog'
import type { Backend } from './backend'
import { toError } from './backend'
import type { AppInfo, Book } from './types'

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args)
  } catch (e) {
    throw toError(e)
  }
}

export async function createTauriBackend(): Promise<Backend> {
  const info = await call<AppInfo>('app_info')
  const sep = info.platform === 'windows' ? '\\' : '/'
  const win = getCurrentWindow()
  const b: Backend = {
    kind: 'tauri',
    appInfo: async () => info,
    listBooks: () => call('list_books'),
    updateBook: (id, patch) => call('update_book', { id, patch }),
    saveProgress: (id, update) => call('save_progress', { id, update }),
    removeBooks: (ids, deleteFiles) => call('remove_books', { ids, deleteFiles }),
    importPaths: (paths, options) => call('import_paths', { paths, options }),
    readBookFile: id => call<ArrayBuffer>('read_book_file', { id }),
    readBookText: id => call('read_book_text', { id }),
    bookUrl: async id => {
      try {
        const path = await call<string>('authorize_book', { id })
        return convertFileSrc(path)
      } catch {
        return null
      }
    },
    saveCover: (id, bytes) => call('save_cover', { id, bytes: Array.from(bytes) }),
    setCoverFromFile: (id, path) => call('set_cover_from_file', { id, path }),
    removeCover: id => call('remove_cover', { id }),
    coverUrl: (book: Book) => book.hasCover
      ? convertFileSrc(`${info.coversDir}${sep}${book.id}.jpg`) + `?v=${book.coverVersion}`
      : null,
    checkMissing: () => call('check_missing'),
    reconnectBook: (id, path, force) => call('reconnect_book', { id, path, force }),
    relocateLibrary: newDir => call('relocate_library', { newDir }),
    listCollections: () => call('list_collections'),
    saveCollection: collection => call('save_collection', { collection }),
    deleteCollection: id => call('delete_collection', { id }),
    listAnnotations: bookId => call('list_annotations', { bookId: bookId ?? null }),
    saveAnnotation: annotation => call('save_annotation', { annotation }),
    deleteAnnotation: id => call('delete_annotation', { id }),
    kvAll: () => call('kv_all'),
    kvSet: (key, value) => call('kv_set', { key, value }),
    clearReadingHistory: () => call('clear_reading_history'),
    createBackup: (dir, includeCovers) => call('create_backup', { dir, includeCovers }),
    inspectBackup: path => call('inspect_backup', { path }),
    restoreBackup: (path, mode) => call('restore_backup', { path, mode }),
    writeTextFile: (path, contents) => call('write_text_file', { path, contents }),
    readTextFile: path => call('read_text_file', { path }),
    authorizeMedia: path => call('authorize_media', { path }),
    fileUrl: path => convertFileSrc(path),
    importBackground: path => call('import_background', { path }),
    listSystemFonts: () => call('list_system_fonts'),
    log: (level, message) => { invoke('log_message', { level, message }).catch(() => {}) },
    pickFiles: async ({ multiple, directory, filters, title }) => {
      const r = await open({ multiple: !!multiple, directory: !!directory, filters, title })
      if (r == null) return null
      return Array.isArray(r) ? r : [r]
    },
    pickSavePath: async (defaultPath, filters) => (await save({ defaultPath, filters })) ?? null,
    confirm: (message, o) => ask(message, {
      title: o?.title ?? 'Solaced', kind: o?.kind ?? 'warning',
      okLabel: o?.okLabel, cancelLabel: o?.cancelLabel,
    }),
    setFullscreen: on => win.setFullscreen(on),
    isFullscreen: () => win.isFullscreen(),
    setWindowTheme: async (dark, background) => {
      await win.setTheme(dark ? 'dark' : 'light').catch(() => {})
      const hex = background.replace('#', '')
      const rgb = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16))
      await win.setBackgroundColor([rgb[0], rgb[1], rgb[2], 255]).catch(() => {})
    },
    showWindow: async () => { await win.show(); await win.setFocus() },
    onDragDrop: cb => {
      let un: (() => void) | null = null
      let cancelled = false
      getCurrentWebview().onDragDropEvent(e => {
        const p = e.payload
        if (p.type === 'enter') cb({ type: 'enter', paths: p.paths })
        else if (p.type === 'leave') cb({ type: 'leave', paths: [] })
        else if (p.type === 'drop') cb({ type: 'drop', paths: p.paths })
      }).then(u => { if (cancelled) u(); else un = u })
      return () => { cancelled = true; un?.() }
    },
    listRecords: (kind, bookId) => call('list_records', { kind: kind ?? null, bookId: bookId ?? null }),
    saveRecord: record => call('save_record', { record }),
    deleteRecord: id => call('delete_record', { id }),
    netFetchText: (url, headers) => call('net_fetch_text', { url, headers: headers ?? null }),
    openExternal: url => call('open_external', { url }),
    launchPaths: () => call('launch_paths'),
    onOpenFiles: cb => {
      let un: (() => void) | null = null
      let dead = false
      listen<string[]>('open-files', e => cb(e.payload)).then(u => { if (dead) u(); else un = u })
      return () => { dead = true; un?.() }
    },
    scanFolder: (dir, since, includePdf) => call('scan_folder', { dir, since, includePdf }),
    netProbe: url => call('net_probe', { url }),
    remoteImage: async url => convertFileSrc(await call<string>('net_cache_image', { url })),
    downloadStart: (id, url, name, maxBytes) => call('download_start', { id, url, name, maxBytes: maxBytes ?? null }),
    downloadCancel: id => call('download_cancel', { id }),
    downloadDiscard: id => call('download_discard', { id }),
    downloadKeep: (id, dir) => call('download_keep', { id, dir }),
    onDownloadProgress: cb => {
      let un: (() => void) | null = null
      let cancelled = false
      listen<{ id: string; received: number; total: number | null }>('download-progress', e => cb(e.payload))
        .then(u => { if (cancelled) u(); else un = u })
      return () => { cancelled = true; un?.() }
    },
    replaceEdition: (oldId, newId, takeNewCover) => call('replace_edition', { oldId, newId, takeNewCover }),
    onImportProgress: cb => {
      let un: (() => void) | null = null
      let cancelled = false
      listen<{ done: number; total: number; current?: string }>('import-progress', e => cb(e.payload))
        .then(u => { if (cancelled) u(); else un = u })
      return () => { cancelled = true; un?.() }
    },
  }
  return b
}
