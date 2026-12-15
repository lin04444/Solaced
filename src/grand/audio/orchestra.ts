// The Chamber Orchestra: the user's own music, arranged in playlists, plus
// synthesised ambient sound. Nothing ever plays without an explicit action.
import { backend } from '../../lib/backend'
import { saveKv, useStore } from '../../lib/store'
import { uid } from '../../lib/util'
import { AmbientMixer, type AmbientId } from './ambient'

export interface Track { id: string; path: string; title: string }
export interface Playlist { id: string; name: string; tracks: Track[] }
export interface OrchestraState {
  playlists: Playlist[]
  volume: number
  shuffle: boolean
  repeat: 'off' | 'all' | 'one'
  fade: number // seconds
  ambient: Partial<Record<AmbientId, number>>
  /** Start the chamber's playlist when entering The Grand Library (off unless the user turns it on) */
  autoplayChamber: boolean
}

export interface Playback { playlistId: string | null; trackId: string | null; playing: boolean; position: number; duration: number; error: string | null; ambientOn: boolean }

export const AUDIO_EXTENSIONS = ['mp3', 'ogg', 'oga', 'opus', 'flac', 'wav', 'm4a', 'aac', 'webm']

const DEFAULT_STATE: OrchestraState = { playlists: [], volume: 0.6, shuffle: false, repeat: 'all', fade: 2, ambient: {}, autoplayChamber: false }

function titleFromPath(p: string) {
  const name = p.split(/[\\/]/).pop() ?? p
  return name.replace(/^browser-file:[^/]+\//, '').replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim()
}

class Orchestra {
  private audio: HTMLAudioElement | null = null
  private mixer = new AmbientMixer()
  private listeners = new Set<() => void>()
  private order: string[] = []
  private fadeTimer: ReturnType<typeof setInterval> | undefined
  playback: Playback = { playlistId: null, trackId: null, playing: false, position: 0, duration: 0, error: null, ambientOn: false }

  state(): OrchestraState {
    const s = useStore.getState().kv.orchestra as Partial<OrchestraState> | undefined
    return { ...DEFAULT_STATE, ...(s ?? {}) }
  }
  private save(patch: Partial<OrchestraState>) {
    saveKv('orchestra', { ...this.state(), ...patch })
    this.emit()
  }

  subscribe(fn: () => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  private emit() { this.playback = { ...this.playback }; this.listeners.forEach(f => f()) }

  // ---------------- playlists ----------------
  createPlaylist(name: string): Playlist {
    const p: Playlist = { id: uid(), name: name.trim() || 'Untitled playlist', tracks: [] }
    this.save({ playlists: [...this.state().playlists, p] })
    return p
  }
  renamePlaylist(id: string, name: string) {
    this.save({ playlists: this.state().playlists.map(p => p.id === id ? { ...p, name: name.trim() || p.name } : p) })
  }
  deletePlaylist(id: string) {
    if (this.playback.playlistId === id) this.stop()
    this.save({ playlists: this.state().playlists.filter(p => p.id !== id) })
  }
  async addTracks(playlistId: string) {
    const paths = await backend.pickFiles({ multiple: true, title: 'Add music', filters: [{ name: 'Audio', extensions: AUDIO_EXTENSIONS }] })
    if (!paths?.length) return 0
    const tracks = paths.filter(p => AUDIO_EXTENSIONS.includes((p.split('.').pop() ?? '').toLowerCase())).map(p => ({ id: uid(), path: p, title: titleFromPath(p) }))
    this.save({ playlists: this.state().playlists.map(p => p.id === playlistId ? { ...p, tracks: [...p.tracks, ...tracks] } : p) })
    return tracks.length
  }
  removeTrack(playlistId: string, trackId: string) {
    if (this.playback.trackId === trackId) this.next()
    this.save({ playlists: this.state().playlists.map(p => p.id === playlistId ? { ...p, tracks: p.tracks.filter(t => t.id !== trackId) } : p) })
  }
  moveTrack(playlistId: string, trackId: string, dir: -1 | 1) {
    this.save({
      playlists: this.state().playlists.map(p => {
        if (p.id !== playlistId) return p
        const i = p.tracks.findIndex(t => t.id === trackId), j = i + dir
        if (i < 0 || j < 0 || j >= p.tracks.length) return p
        const tracks = [...p.tracks];[tracks[i], tracks[j]] = [tracks[j], tracks[i]]
        return { ...p, tracks }
      }),
    })
  }

  // ---------------- settings ----------------
  setVolume(v: number) { this.save({ volume: v }); if (this.audio && !this.fadeTimer) this.audio.volume = v }
  setShuffle(v: boolean) { this.save({ shuffle: v }); this.buildOrder() }
  setRepeat(v: OrchestraState['repeat']) { this.save({ repeat: v }) }
  setFade(v: number) { this.save({ fade: v }) }
  setAutoplay(v: boolean) { this.save({ autoplayChamber: v }) }

  // ---------------- playback ----------------
  private playlist() { return this.state().playlists.find(p => p.id === this.playback.playlistId) ?? null }
  private buildOrder() {
    const p = this.playlist()
    if (!p) { this.order = []; return }
    const ids = p.tracks.map(t => t.id)
    if (this.state().shuffle) {
      for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1));[ids[i], ids[j]] = [ids[j], ids[i]] }
      if (this.playback.trackId) { ids.splice(ids.indexOf(this.playback.trackId), 1); ids.unshift(this.playback.trackId) }
    }
    this.order = ids
  }

  private ensureAudio() {
    if (this.audio) return this.audio
    const a = new Audio()
    a.preload = 'auto'
    a.addEventListener('timeupdate', () => {
      this.playback.position = a.currentTime
      this.playback.duration = Number.isFinite(a.duration) ? a.duration : 0
      const fade = this.state().fade
      // Fade out the tail of a track when moving on to another.
      if (fade > 0 && this.playback.duration && this.playback.duration - a.currentTime < fade && !this.fadeTimer && this.state().repeat !== 'one') this.ramp(0, fade * 1000)
      this.emit()
    })
    a.addEventListener('ended', () => this.state().repeat === 'one' ? this.playTrack(this.playback.trackId!) : this.next(true))
    a.addEventListener('error', () => {
      this.playback.error = 'This track could not be played. The file may be missing or in an unsupported format.'
      this.playback.playing = false
      this.emit()
    })
    this.audio = a
    return a
  }

  private ramp(to: number, ms: number, done?: () => void) {
    const a = this.audio
    if (!a) return done?.()
    clearInterval(this.fadeTimer)
    const from = a.volume
    const start = performance.now()
    if (ms <= 0) { a.volume = to; this.fadeTimer = undefined; return done?.() }
    this.fadeTimer = setInterval(() => {
      const t = Math.min(1, (performance.now() - start) / ms)
      a.volume = Math.max(0, Math.min(1, from + (to - from) * t))
      if (t >= 1) { clearInterval(this.fadeTimer); this.fadeTimer = undefined; done?.() }
    }, 40)
  }

  async playPlaylist(playlistId: string, trackId?: string) {
    this.playback.playlistId = playlistId
    this.playback.trackId = trackId ?? null
    this.buildOrder()
    const first = trackId ?? this.order[0]
    if (first) await this.playTrack(first)
  }

  async playTrack(trackId: string) {
    const p = this.playlist()
    const t = p?.tracks.find(x => x.id === trackId)
    if (!t) return
    const a = this.ensureAudio()
    this.playback.error = null
    try {
      const ok = await backend.authorizeMedia(t.path)
      if (!ok) { this.playback.error = `“${t.title}” is missing.`; this.playback.trackId = t.id; this.emit(); return }
    } catch (e) {
      this.playback.error = (e as Error).message; this.emit(); return
    }
    this.playback.trackId = t.id
    if (!this.order.includes(t.id)) this.buildOrder()
    a.src = backend.fileUrl(t.path)
    const fade = this.state().fade
    a.volume = fade > 0 ? 0 : this.state().volume
    try {
      await a.play()
      this.playback.playing = true
      this.ramp(this.state().volume, fade * 1000)
    } catch (e) {
      this.playback.playing = false
      this.playback.error = 'Playback could not start. ' + ((e as Error).message ?? '')
    }
    this.emit()
  }

  async toggle() {
    if (!this.audio || !this.playback.trackId) {
      const p = this.playlist() ?? this.state().playlists.find(x => x.tracks.length)
      if (p) await this.playPlaylist(p.id)
      return
    }
    if (this.playback.playing) this.pause()
    else this.resume()
  }

  resume() {
    const a = this.audio
    if (!a) return
    a.volume = 0
    a.play().then(() => { this.playback.playing = true; this.ramp(this.state().volume, Math.min(1500, this.state().fade * 1000)); this.emit() }).catch(() => {})
  }

  pause(fadeMs = 600) {
    const a = this.audio
    if (!a || !this.playback.playing) return
    this.playback.playing = false
    this.emit()
    this.ramp(0, fadeMs, () => a.pause())
  }

  stop() {
    this.audio?.pause()
    if (this.audio) this.audio.removeAttribute('src')
    this.playback = { ...this.playback, playlistId: null, trackId: null, playing: false, position: 0, duration: 0 }
    this.emit()
  }

  next(auto = false) {
    if (!this.order.length) return
    const i = this.order.indexOf(this.playback.trackId ?? '')
    let j = i + 1
    if (j >= this.order.length) {
      if (auto && this.state().repeat === 'off') { this.playback.playing = false; this.emit(); return }
      if (this.state().shuffle) this.buildOrder()
      j = 0
    }
    this.playTrack(this.order[j])
  }

  prev() {
    if (this.audio && this.audio.currentTime > 4) { this.audio.currentTime = 0; return }
    const i = this.order.indexOf(this.playback.trackId ?? '')
    if (i > 0) this.playTrack(this.order[i - 1])
    else if (this.order.length) this.playTrack(this.order[this.order.length - 1])
  }

  seek(seconds: number) { if (this.audio) this.audio.currentTime = seconds }

  currentTrack(): Track | null {
    return this.playlist()?.tracks.find(t => t.id === this.playback.trackId) ?? null
  }

  // ---------------- ambient ----------------
  setAmbient(id: AmbientId, level: number) {
    const ambient = { ...this.state().ambient, [id]: level }
    if (!level) delete ambient[id]
    this.save({ ambient })
    if (this.playback.ambientOn) this.mixer.set(id, level)
  }
  /** Start or stop the ambient layer as a whole (explicit user action). */
  setAmbientOn(on: boolean) {
    this.playback.ambientOn = on
    const levels = this.state().ambient
    if (on) for (const [id, v] of Object.entries(levels)) this.mixer.set(id as AmbientId, v ?? 0)
    else this.mixer.stopAll()
    this.emit()
  }
  applyAmbientPreset(levels: Record<string, number>) {
    this.save({ ambient: { ...levels } })
    if (this.playback.ambientOn) {
      for (const id of this.mixer.active()) if (!levels[id]) this.mixer.set(id, 0)
      for (const [id, v] of Object.entries(levels)) this.mixer.set(id as AmbientId, v)
    }
  }

  /** Quietly stop everything (leaving The Grand Library, closing the book). */
  pauseAll() {
    this.pause(400)
    if (this.playback.ambientOn) { this.mixer.stopAll(0.6); this.playback.ambientOn = false; this.emit() }
  }
}

export const orchestra = new Orchestra()
