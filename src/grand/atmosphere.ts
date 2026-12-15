// Time-based atmosphere. Off by default; when enabled it only shifts warmth and
// brightness of the surroundings (never the text itself) as the day passes.
import type { AtmosphereSchedule } from '../lib/types'

export type Period = 'morning' | 'afternoon' | 'evening' | 'night'
export interface Atmosphere { period: Period | null; warmth: number; dim: number; ambientId: string }

export const NEUTRAL_ATMOSPHERE: Atmosphere = { period: null, warmth: 0, dim: 0, ambientId: '' }

export function periodAt(s: AtmosphereSchedule, hour: number): Period {
  const starts: [Period, number][] = [['morning', s.morning], ['afternoon', s.afternoon], ['evening', s.evening], ['night', s.night]]
  starts.sort((a, b) => a[1] - b[1])
  let current = starts[starts.length - 1][0] // before the first start, the last period (night) continues
  for (const [p, h] of starts) if (hour >= h) current = p
  return current
}

export function atmosphereNow(s: AtmosphereSchedule, now = new Date()): Atmosphere {
  if (!s.enabled) return NEUTRAL_ATMOSPHERE
  const period = periodAt(s, now.getHours() + now.getMinutes() / 60)
  const p = s.periods[period]
  return { period, warmth: p.warmth, dim: p.dim, ambientId: p.ambientId }
}

export const PERIOD_LABELS: Record<Period, string> = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening', night: 'Night' }
