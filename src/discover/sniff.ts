// Format detection from the bytes themselves (mirrors the desktop backend).
import type { BookFormat } from '../lib/types'

const ascii = (b: Uint8Array, n = 512) => String.fromCharCode(...b.subarray(0, Math.min(n, b.length)))

export function looksLikeHtml(head: Uint8Array) {
  const s = ascii(head).replace(/^﻿/, '').trimStart().toLowerCase()
  return s.startsWith('<!doctype html') || s.startsWith('<html') || (s.startsWith('<') && s.includes('<head'))
}

export function looksLikeOpds(head: Uint8Array, contentType: string) {
  if (/opds/i.test(contentType)) return true
  const s = new TextDecoder().decode(head)
  return s.includes('<feed') && (s.includes('opds') || s.includes('http://www.w3.org/2005/Atom'))
}

export function sniffFormat(head: Uint8Array, contentType: string, name: string): BookFormat | null {
  const lower = name.toLowerCase()
  if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 3 && head[3] === 4) {
    const s = ascii(head, 200)
    return s.includes('mimetypeapplication/epub+zip') || /epub/.test(contentType) || lower.endsWith('.epub') ? 'epub' : null
  }
  if (ascii(head, 5) === '%PDF-') return 'pdf'
  if (head.subarray(0, 4096).includes(0)) return null
  if (/^text\/plain/.test(contentType) || lower.endsWith('.txt')) return looksLikeHtml(head) ? null : 'txt'
  if (/markdown/.test(contentType) || /\.(md|markdown)$/.test(lower)) return 'md'
  return null
}

export function fileNameFrom(disposition: string | null, url: string) {
  const m = disposition?.match(/filename\*=(?:[^']*'')?([^;]+)/i) ?? disposition?.match(/filename="?([^";]+)"?/i)
  if (m) try { return decodeURIComponent(m[1].trim()) } catch { return m[1].trim() }
  try {
    const seg = new URL(url).pathname.split('/').filter(Boolean).pop()
    return seg ? decodeURIComponent(seg) : 'book'
  } catch { return 'book' }
}

export function sanitizeName(s: string) {
  const c = s.replace(/[^\p{L}\p{N} \-_.,()'&]/gu, ' ').replace(/\s+/g, ' ').trim().replace(/^[. ]+|[. ]+$/g, '').slice(0, 80)
  // Windows reserves device names, whatever the extension.
  return !c ? 'book' : /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(c) ? `_${c}` : c
}
