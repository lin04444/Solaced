// Procedurally synthesised ambient sounds (Web Audio). Nothing is downloaded and
// no recordings are bundled: every sound is generated on this computer.

export type AmbientId = 'rain' | 'fire' | 'library' | 'thunder' | 'wind' | 'night'
export const AMBIENTS: { id: AmbientId; name: string }[] = [
  { id: 'rain', name: 'Rain' },
  { id: 'fire', name: 'Fireplace' },
  { id: 'library', name: 'Library room' },
  { id: 'thunder', name: 'Distant thunder' },
  { id: 'wind', name: 'Wind' },
  { id: 'night', name: 'Night' },
]

function noiseBuffer(ctx: AudioContext, kind: 'white' | 'pink' | 'brown', seconds = 4): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds)
  const buf = ctx.createBuffer(2, len, ctx.sampleRate)
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch)
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1
      if (kind === 'white') d[i] = w * 0.5
      else if (kind === 'pink') {
        b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852
        b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926
      } else { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5 }
    }
    // Cross-fade the loop point to avoid a click.
    const f = Math.min(2048, len / 4)
    for (let i = 0; i < f; i++) { const t = i / f; d[i] = d[i] * t + d[len - f + i] * (1 - t) }
  }
  return buf
}

function loop(ctx: AudioContext, buf: AudioBuffer, dest: AudioNode) {
  const s = ctx.createBufferSource()
  s.buffer = buf; s.loop = true
  s.loopEnd = buf.duration - 2048 / ctx.sampleRate
  s.connect(dest)
  s.start(0, Math.random() * buf.duration * 0.5)
  return s
}

function filter(ctx: AudioContext, type: BiquadFilterType, freq: number, q = 0.7) {
  const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; return f
}

function gain(ctx: AudioContext, v: number) { const g = ctx.createGain(); g.gain.value = v; return g }

/** One ambient voice: returns a stop function. Its output connects to `out`. */
type Voice = () => void

function burst(ctx: AudioContext, buf: AudioBuffer, out: AudioNode, at: number, dur: number, level: number, freq: number, type: BiquadFilterType = 'bandpass', q = 1) {
  const s = ctx.createBufferSource(); s.buffer = buf
  const f = filter(ctx, type, freq, q)
  const g = ctx.createGain()
  g.gain.setValueAtTime(0, at)
  g.gain.linearRampToValueAtTime(level, at + Math.min(0.01, dur / 4))
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur)
  s.connect(f); f.connect(g); g.connect(out)
  s.start(at, Math.random() * (buf.duration - dur - 0.1)); s.stop(at + dur + 0.05)
}

function schedule(fn: () => number): Voice {
  let t: ReturnType<typeof setTimeout>
  let live = true
  const next = () => { if (!live) return; t = setTimeout(() => { if (live) next() }, fn()) }
  next()
  return () => { live = false; clearTimeout(t) }
}

const VOICES: Record<AmbientId, (ctx: AudioContext, out: AudioNode, bufs: Record<'white' | 'pink' | 'brown', AudioBuffer>) => Voice> = {
  rain(ctx, out, b) {
    const hiss = filter(ctx, 'highpass', 900); const body = filter(ctx, 'lowpass', 7000)
    const g = gain(ctx, 0.55)
    const s = loop(ctx, b.pink, hiss); hiss.connect(body); body.connect(g); g.connect(out)
    const low = filter(ctx, 'lowpass', 500); const lg = gain(ctx, 0.35)
    const s2 = loop(ctx, b.brown, low); low.connect(lg); lg.connect(out)
    const drops = schedule(() => {
      const now = ctx.currentTime
      for (let i = 0; i < 6; i++) burst(ctx, b.white, out, now + Math.random() * 0.2, 0.02 + Math.random() * 0.03, 0.08 + Math.random() * 0.12, 2500 + Math.random() * 4000, 'bandpass', 4)
      return 180
    })
    return () => { s.stop(); s2.stop(); drops() }
  },
  fire(ctx, out, b) {
    const low = filter(ctx, 'lowpass', 380); const g = gain(ctx, 0.8)
    const s = loop(ctx, b.brown, low); low.connect(g); g.connect(out)
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.23
    const lg = gain(ctx, 0.25); lfo.connect(lg); lg.connect(g.gain); lfo.start()
    const crackle = schedule(() => {
      const now = ctx.currentTime
      const n = 1 + Math.floor(Math.random() * 4)
      for (let i = 0; i < n; i++) burst(ctx, b.white, out, now + Math.random() * 0.15, 0.008 + Math.random() * 0.02, 0.15 + Math.random() * 0.35, 1800 + Math.random() * 3500, 'highpass', 0.8)
      return 120 + Math.random() * 700
    })
    return () => { s.stop(); lfo.stop(); crackle() }
  },
  library(ctx, out, b) {
    const low = filter(ctx, 'lowpass', 320); const g = gain(ctx, 0.35)
    const s = loop(ctx, b.pink, low); low.connect(g); g.connect(out)
    const rustle = schedule(() => {
      const now = ctx.currentTime
      // A distant page turn: a short, soft swish.
      burst(ctx, b.pink, out, now, 0.35 + Math.random() * 0.3, 0.06 + Math.random() * 0.05, 1600 + Math.random() * 1500, 'bandpass', 0.6)
      return 9000 + Math.random() * 22000
    })
    return () => { s.stop(); rustle() }
  },
  thunder(ctx, out, b) {
    const low = filter(ctx, 'lowpass', 90); const g = gain(ctx, 0.25)
    const s = loop(ctx, b.brown, low); low.connect(g); g.connect(out)
    const roll = schedule(() => {
      const now = ctx.currentTime + 0.05
      const src = ctx.createBufferSource(); src.buffer = b.brown
      const f = filter(ctx, 'lowpass', 140 + Math.random() * 120)
      const e = ctx.createGain()
      const dur = 4 + Math.random() * 5
      e.gain.setValueAtTime(0, now)
      e.gain.linearRampToValueAtTime(0.9 + Math.random() * 0.6, now + 0.6 + Math.random())
      e.gain.exponentialRampToValueAtTime(0.0001, now + dur)
      src.connect(f); f.connect(e); e.connect(out)
      src.start(now, Math.random()); src.stop(now + dur + 0.1)
      return 18000 + Math.random() * 40000
    })
    return () => { s.stop(); roll() }
  },
  wind(ctx, out, b) {
    const bp = filter(ctx, 'bandpass', 420, 0.9); const g = gain(ctx, 0.9)
    const s = loop(ctx, b.pink, bp); bp.connect(g); g.connect(out)
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07
    const fg = gain(ctx, 260); lfo.connect(fg); fg.connect(bp.frequency)
    const lfo2 = ctx.createOscillator(); lfo2.frequency.value = 0.11
    const gg = gain(ctx, 0.45); lfo2.connect(gg); gg.connect(g.gain)
    lfo.start(); lfo2.start()
    return () => { s.stop(); lfo.stop(); lfo2.stop() }
  },
  night(ctx, out, b) {
    const low = filter(ctx, 'lowpass', 600); const g = gain(ctx, 0.18)
    const s = loop(ctx, b.pink, low); low.connect(g); g.connect(out)
    const chirps = schedule(() => {
      // A cricket: a few rapid pulses of a high tone.
      const now = ctx.currentTime + 0.02
      const freq = 4300 + Math.random() * 500
      const pan = ctx.createStereoPanner(); pan.pan.value = Math.random() * 1.6 - 0.8; pan.connect(out)
      const pulses = 3 + Math.floor(Math.random() * 3)
      for (let i = 0; i < pulses; i++) {
        const o = ctx.createOscillator(); o.frequency.value = freq
        const e = ctx.createGain(); const t = now + i * 0.055
        e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(0.05, t + 0.008); e.gain.linearRampToValueAtTime(0, t + 0.035)
        o.connect(e); e.connect(pan); o.start(t); o.stop(t + 0.05)
      }
      return 600 + Math.random() * 2400
    })
    return () => { s.stop(); chirps() }
  },
}

export class AmbientMixer {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private bufs: Record<'white' | 'pink' | 'brown', AudioBuffer> | null = null
  private voices = new Map<AmbientId, { stop: Voice; gain: GainNode }>()

  private ensure() {
    if (!this.ctx) {
      this.ctx = new AudioContext()
      this.master = this.ctx.createGain()
      this.master.connect(this.ctx.destination)
      this.bufs = { white: noiseBuffer(this.ctx, 'white', 3), pink: noiseBuffer(this.ctx, 'pink', 6), brown: noiseBuffer(this.ctx, 'brown', 8) }
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {})
    return this.ctx
  }

  /** Set the level (0..1) of one ambient sound; 0 stops it. */
  set(id: AmbientId, level: number, fade = 1.2) {
    const cur = this.voices.get(id)
    if (level <= 0) {
      if (cur && this.ctx) {
        const now = this.ctx.currentTime
        cur.gain.gain.cancelScheduledValues(now)
        cur.gain.gain.setValueAtTime(cur.gain.gain.value, now)
        cur.gain.gain.linearRampToValueAtTime(0, now + fade)
        this.voices.delete(id)
        setTimeout(() => { cur.stop(); cur.gain.disconnect() }, fade * 1000 + 100)
      }
      return
    }
    const ctx = this.ensure()
    const target = Math.pow(level, 1.6) * 0.9
    if (cur) { cur.gain.gain.setTargetAtTime(target, ctx.currentTime, 0.15); return }
    const g = ctx.createGain()
    g.gain.value = 0
    g.connect(this.master!)
    const stop = VOICES[id](ctx, g, this.bufs!)
    g.gain.linearRampToValueAtTime(target, ctx.currentTime + fade)
    this.voices.set(id, { stop, gain: g })
  }

  active(): AmbientId[] { return [...this.voices.keys()] }

  stopAll(fade = 1) { for (const id of [...this.voices.keys()]) this.set(id, 0, fade) }
}
