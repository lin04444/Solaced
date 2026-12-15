import { describe, expect, it } from 'vitest'
import { COMMANDS, findConflict, isReservedCombo, keyMap, normaliseCombo } from '../../src/lib/commands'
import { splitParagraphs } from '../../src/reader/books/text'
import { plainTextMeta, stemTitle } from '../../src/reader/books/titles'
import { scrubDocument, stripExternalCss } from '../../src/reader/books/sanitize'
import { atmosphereNow, periodAt } from '../../src/grand/atmosphere'
import { contrastRatio, debounce } from '../../src/lib/util'
import { roman } from '../../src/grand/GrandStage'
import { BUILTIN_CHAMBERS, normaliseChamber } from '../../src/grand/chambers'
import { DEFAULT_SETTINGS, BUILTIN_THEMES } from '../../src/lib/defaults'

describe('keyboard shortcuts', () => {
  it('has no conflicting defaults', () => {
    const seen = new Map<string, string>()
    for (const c of COMMANDS) for (const k of c.keys) {
      const n = normaliseCombo(k)
      expect(seen.get(n), `${k} used by ${seen.get(n)} and ${c.id}`).toBeUndefined()
      seen.set(n, c.id)
    }
  })
  it('normalises modifier order', () => {
    expect(normaliseCombo('Shift+Ctrl+D')).toBe(normaliseCombo('Ctrl+Shift+D'))
  })
  it('detects conflicts with overrides and defaults', () => {
    expect(findConflict({}, 'Ctrl+T', 'search')).toBe('toc')
    expect(findConflict({ toc: ['Ctrl+Alt+T'] }, 'Ctrl+T', 'search')).toBeNull()
    expect(keyMap({}).get(normaliseCombo('F10'))).toBe('togglePure')
  })
  it('refuses reserved combinations', () => {
    expect(isReservedCombo('Ctrl+C')).toBe(true)
    expect(isReservedCombo('A')).toBe(true)
    expect(isReservedCombo('Ctrl+Alt+J')).toBe(false)
  })
})

describe('plain text', () => {
  it('joins hard-wrapped lines into paragraphs', () => {
    const t = 'The first line of a paragraph\nthat continues here.\n\nA second paragraph.'
    expect(splitParagraphs(t)).toHaveLength(2)
  })
  it('treats one-line-per-paragraph text as paragraphs', () => {
    const t = Array.from({ length: 10 }, (_, i) => `Sentence number ${i} is a full paragraph on its own and quite long indeed.`).join('\n')
    expect(splitParagraphs(t).length).toBe(10)
  })
  it('finds title and author in the opening lines', () => {
    expect(plainTextMeta('LETTERS FROM THE COAST\n\nby C. Placeholder\n\nChapter 1')).toEqual({ title: 'Letters from the Coast', author: 'C. Placeholder' })
    expect(plainTextMeta('It was a dark night, and the rain fell.').title).toBeUndefined()
    expect(stemTitle('letters-from-the-coast.txt')).toBe('letters from the coast')
    expect(stemTitle('Jean-Christophe.txt')).toBe('Jean-Christophe')
  })
})

describe('sanitising book content', () => {
  it('removes scripts, handlers and remote resources', () => {
    const doc = new DOMParser().parseFromString(`<html><body>
      <script>alert(1)</script><p onclick="x()">a</p><img src="http://evil.invalid/x.png"><a href="javascript:alert(1)">l</a>
      <iframe src="https://x.invalid"></iframe><img src="images/ok.png"></body></html>`, 'text/html')
    scrubDocument(doc)
    const html = doc.body.innerHTML
    expect(html).not.toMatch(/<script|onclick|<iframe|javascript:|evil\.invalid/)
    expect(html).toContain('images/ok.png')
  })
  it('strips remote CSS imports and urls', () => {
    const css = stripExternalCss("@import url('http://x.invalid/a.css'); p { background: url(https://x.invalid/b.png) } q { background: url(local.png) }")
    expect(css).not.toContain('x.invalid')
    expect(css).toContain('local.png')
  })
})

describe('The Grand Library', () => {
  it('maps hours to periods of the day', () => {
    const s = { ...DEFAULT_SETTINGS.grand.schedule, enabled: true }
    expect(periodAt(s, 7)).toBe('morning')
    expect(periodAt(s, 13)).toBe('afternoon')
    expect(periodAt(s, 19)).toBe('evening')
    expect(periodAt(s, 23)).toBe('night')
    expect(periodAt(s, 3)).toBe('night')
    expect(atmosphereNow({ ...s, enabled: false }).period).toBeNull()
  })
  it('writes roman folios', () => {
    expect(roman(4)).toBe('iv')
    expect(roman(1994)).toBe('mcmxciv')
  })
  it('validates imported chambers', () => {
    expect(() => normaliseChamber({ nope: true })).toThrow()
    const c = normaliseChamber({ name: 'Mine', palette: { surround: '#123456', accent: 'red' }, background: { kind: 'image', imagePath: 'C:/secret.png' } })
    expect(c.builtin).toBe(false)
    expect(c.palette.surround).toBe('#123456')
    expect(c.palette.accent).toBe(BUILTIN_CHAMBERS[0].palette.accent)
    expect(c.background.imagePath).toBeNull()
  })
  it('defines seven chambers with readable text', () => {
    expect(BUILTIN_CHAMBERS).toHaveLength(7)
    for (const c of BUILTIN_CHAMBERS) expect(contrastRatio(c.palette.surface, c.palette.text), c.name).toBeGreaterThan(7)
  })
})

describe('themes and utilities', () => {
  it('built-in themes meet AA contrast', () => {
    for (const t of BUILTIN_THEMES) expect(contrastRatio(t.bg, t.fg), t.name).toBeGreaterThan(4.5)
  })
  it('debounce flushes and cancels', () => {
    const calls: number[] = []
    const d = debounce((n: number) => calls.push(n), 1000)
    d(1); d(2); d.flush()
    expect(calls).toEqual([2])
    d(3); d.cancel(); d.flush()
    expect(calls).toEqual([2])
  })
})
