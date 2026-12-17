// Input validation helpers. Every value from a client passes through these.
import { bad } from './http.js'

export function obj(v: unknown, what = 'body'): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw bad(`Expected an object for ${what}`)
  return v as Record<string, unknown>
}
export function str(v: unknown, name: string, o: { min?: number; max?: number; optional?: boolean; pattern?: RegExp } = {}): string {
  if (v === undefined || v === null || v === '') {
    if (o.optional) return ''
    throw bad(`${name} is required`)
  }
  if (typeof v !== 'string') throw bad(`${name} must be text`)
  const s = v.trim()
  if (o.min && s.length < o.min) throw bad(`${name} must be at least ${o.min} characters`)
  if (s.length > (o.max ?? 500)) throw bad(`${name} is too long`)
  if (o.pattern && !o.pattern.test(s)) throw bad(`${name} is not valid`)
  return s
}
export function int(v: unknown, name: string, o: { min?: number; max?: number; optional?: boolean } = {}): number {
  if ((v === undefined || v === null) && o.optional) return NaN
  if (typeof v !== 'number' || !Number.isFinite(v)) throw bad(`${name} must be a number`)
  if (o.min !== undefined && v < o.min) throw bad(`${name} is too small`)
  if (o.max !== undefined && v > o.max) throw bad(`${name} is too large`)
  return v
}
export function bool(v: unknown, name: string): boolean {
  if (typeof v !== 'boolean') throw bad(`${name} must be true or false`)
  return v
}
export function strList(v: unknown, name: string, o: { max?: number; itemMax?: number; allowed?: readonly string[] } = {}): string[] {
  if (v === undefined || v === null) return []
  if (!Array.isArray(v)) throw bad(`${name} must be a list`)
  if (v.length > (o.max ?? 50)) throw bad(`${name} has too many entries`)
  const out = v.map((x, i) => str(x, `${name}[${i}]`, { max: o.itemMax ?? 120 }))
  if (o.allowed) for (const x of out) if (!o.allowed.includes(x)) throw bad(`${name} contains an unknown value: ${x}`)
  return [...new Set(out)]
}
export function oneOf<T extends string>(v: unknown, name: string, allowed: readonly T[], fallback?: T): T {
  if ((v === undefined || v === null) && fallback !== undefined) return fallback
  if (typeof v !== 'string' || !allowed.includes(v as T)) throw bad(`${name} must be one of: ${allowed.join(', ')}`)
  return v as T
}
export const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/
