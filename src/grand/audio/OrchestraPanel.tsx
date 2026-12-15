import { deviceNoun } from '../../lib/platform'
import { useState, useSyncExternalStore } from 'react'
import { orchestra, type Playlist } from './orchestra'
import { AMBIENTS, type AmbientId } from './ambient'
import { saveChamber, type Chamber } from '../chambers'
import { useStore, reportError, toast } from '../../lib/store'
import { Field, Segmented, Slider, Switch } from '../../ui/controls'
import { Sheet } from '../../reader/panels/Toc'

export function useOrchestra() {
  useStore(s => s.kv.orchestra)
  const playback = useSyncExternalStore(f => orchestra.subscribe(f), () => orchestra.playback)
  return { state: orchestra.state(), playback }
}

const time = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

/** Transport controls shared by the reader panel and the Chamber Cabinet. */
export function OrchestraControls({ chamber }: { chamber: Chamber | null }) {
  const { state, playback } = useOrchestra()
  const [openId, setOpenId] = useState<string | null>(chamber?.audio.playlistId ?? state.playlists[0]?.id ?? null)
  const [naming, setNaming] = useState<{ id: string | null; name: string } | null>(null)
  const track = orchestra.currentTrack()
  const open = state.playlists.find(p => p.id === openId) ?? null

  const add = async (p: Playlist) => {
    try {
      const n = await orchestra.addTracks(p.id)
      if (n) toast(`${n} ${n === 1 ? 'track' : 'tracks'} added`)
    } catch (e) { reportError(e, 'Music could not be added') }
  }

  return (
    <div className="orchestra">
      <section className="transport" aria-label="Now playing">
        <div className="now">
          <div className="now-title">{track ? track.title : 'Nothing playing'}</div>
          <div className="now-sub muted small">{playback.error ?? (track ? state.playlists.find(p => p.id === playback.playlistId)?.name : 'Music plays only when you start it.')}</div>
        </div>
        <div className="buttons">
          <button className="icon-btn" aria-label="Previous track" onClick={() => orchestra.prev()} disabled={!track}>⏮</button>
          <button className="btn primary play" aria-label={playback.playing ? 'Pause' : 'Play'} onClick={() => orchestra.toggle()} disabled={!state.playlists.some(p => p.tracks.length)}>
            {playback.playing ? 'Pause' : 'Play'}
          </button>
          <button className="icon-btn" aria-label="Next track" onClick={() => orchestra.next()} disabled={!track}>⏭</button>
        </div>
        {track && playback.duration > 0 && (
          <div className="field-row">
            <span className="value small">{time(playback.position)}</span>
            <input className="range" type="range" min={0} max={Math.round(playback.duration)} value={Math.round(playback.position)} aria-label="Position" onChange={e => orchestra.seek(Number(e.target.value))}
              style={{ ['--fill' as string]: `${(playback.position / playback.duration) * 100}%` }} />
            <span className="value small">{time(playback.duration)}</span>
          </div>
        )}
        <Field label="Volume"><Slider label="Music volume" value={state.volume} min={0} max={1} step={0.01} format={v => `${Math.round(v * 100)}%`} onChange={v => orchestra.setVolume(v)} /></Field>
        <Field label="Shuffle"><Switch checked={state.shuffle} onChange={v => orchestra.setShuffle(v)} label="Shuffle" /></Field>
        <Field label="Repeat">
          <Segmented value={state.repeat} onChange={v => orchestra.setRepeat(v)} label="Repeat" options={[{ value: 'off', label: 'Off' }, { value: 'all', label: 'All' }, { value: 'one', label: 'One' }]} />
        </Field>
        <Field label="Fade"><Slider label="Fade between tracks" value={state.fade} min={0} max={8} step={0.5} format={v => v ? `${v} s` : 'Off'} onChange={v => orchestra.setFade(v)} /></Field>
      </section>

      <section aria-label="Playlists">
        <h3>Playlists</h3>
        {state.playlists.length === 0 && <p className="muted small">Create a playlist and add music from your {deviceNoun} (MP3, FLAC, OGG, Opus, WAV, M4A). Solaced includes no recordings.</p>}
        <ul className="playlists">
          {state.playlists.map(p => (
            <li key={p.id} aria-current={p.id === openId}>
              <button className="pl-name" onClick={() => setOpenId(p.id === openId ? null : p.id)} aria-expanded={p.id === openId}>
                {p.name} <span className="muted small">{p.tracks.length} {p.tracks.length === 1 ? 'track' : 'tracks'}</span>
                {chamber?.audio.playlistId === p.id && <span className="badge">{chamber.name}</span>}
              </button>
              <button className="link-btn" onClick={() => orchestra.playPlaylist(p.id)} disabled={!p.tracks.length}>Play</button>
            </li>
          ))}
        </ul>
        {naming ? (
          <form className="pl-form" onSubmit={e => {
            e.preventDefault()
            if (naming.id) orchestra.renamePlaylist(naming.id, naming.name)
            else setOpenId(orchestra.createPlaylist(naming.name).id)
            setNaming(null)
          }} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') setNaming(null) }}>
            <input className="input" autoFocus value={naming.name} placeholder="Playlist name" aria-label="Playlist name" onChange={e => setNaming({ ...naming, name: e.target.value })} />
            <button className="btn primary" type="submit">{naming.id ? 'Rename' : 'Create'}</button>
          </form>
        ) : <button className="btn" onClick={() => setNaming({ id: null, name: '' })}>New playlist</button>}

        {open && !naming && (
          <div className="pl-detail">
            <div className="pl-actions">
              <button className="link-btn" onClick={() => add(open)}>Add music…</button>
              <button className="link-btn" onClick={() => setNaming({ id: open.id, name: open.name })}>Rename</button>
              {chamber && (chamber.audio.playlistId === open.id
                ? <button className="link-btn" onClick={() => saveChamber({ ...chamber, audio: { ...chamber.audio, playlistId: null } })}>Unassign from {chamber.name}</button>
                : <button className="link-btn" onClick={() => { saveChamber({ ...chamber, audio: { ...chamber.audio, playlistId: open.id } }); toast(`Assigned to ${chamber.name}`) }}>Assign to {chamber.name}</button>)}
              <button className="link-btn danger" onClick={() => { orchestra.deletePlaylist(open.id); setOpenId(null) }}>Delete</button>
            </div>
            <ol className="tracks">
              {open.tracks.map((t, i) => (
                <li key={t.id} aria-current={playback.trackId === t.id}>
                  <button className="tr-title" onClick={() => orchestra.playPlaylist(open.id, t.id)}>{t.title}</button>
                  <button className="icon-btn" aria-label="Move up" disabled={i === 0} onClick={() => orchestra.moveTrack(open.id, t.id, -1)}>↑</button>
                  <button className="icon-btn" aria-label="Move down" disabled={i === open.tracks.length - 1} onClick={() => orchestra.moveTrack(open.id, t.id, 1)}>↓</button>
                  <button className="icon-btn" aria-label={`Remove ${t.title}`} onClick={() => orchestra.removeTrack(open.id, t.id)}>×</button>
                </li>
              ))}
            </ol>
            {open.tracks.length === 0 && <p className="muted small">This playlist is empty.</p>}
          </div>
        )}
        <Field label="Start with chamber" hint="Play the chamber’s playlist when you enter The Grand Library">
          <Switch checked={state.autoplayChamber} onChange={v => orchestra.setAutoplay(v)} label="Start with chamber" />
        </Field>
      </section>

      <section aria-label="Ambient sound">
        <h3>Ambience</h3>
        <Field label="Ambient sound" hint={`Synthesised on this ${deviceNoun}`}>
          <Switch checked={playback.ambientOn} onChange={v => orchestra.setAmbientOn(v)} label="Ambient sound" />
        </Field>
        {AMBIENTS.map(a => (
          <Field key={a.id} label={a.name}>
            <Slider label={`${a.name} volume`} value={state.ambient[a.id as AmbientId] ?? 0} min={0} max={1} step={0.01} format={v => v ? `${Math.round(v * 100)}%` : 'Off'}
              onChange={v => orchestra.setAmbient(a.id as AmbientId, v)} />
          </Field>
        ))}
        {chamber && (
          <div className="suggestion">
            <p className="muted small"><b>{chamber.name} suggests:</b> {chamber.audio.suggestion || 'silence.'}</p>
            {Object.keys(chamber.audio.ambient).length > 0 && <button className="link-btn" onClick={() => orchestra.applyAmbientPreset(chamber.audio.ambient)}>Use the chamber’s ambience</button>}
          </div>
        )}
      </section>
    </div>
  )
}

export function OrchestraPanel({ chamber, onClose }: { chamber: Chamber | null; onClose: () => void }) {
  return (
    <Sheet title="Chamber Orchestra" onClose={onClose} wide>
      <OrchestraControls chamber={chamber} />
    </Sheet>
  )
}
