// Location helpers shared by bookmarks, annotations and progress.
import * as CFI from '../vendor/foliate-js/epubcfi.js'
import type { Relocation } from './engine'

export function compareLocations(a: string, b: string): number {
  if (a.startsWith('pdf') && b.startsWith('pdf')) {
    const pa = a.split(':'), pb = b.split(':')
    return (Number(pa[1]) - Number(pb[1])) || (Number(pa[2] || 0) - Number(pb[2] || 0))
  }
  try { return CFI.compare(a, b) } catch { return a.localeCompare(b) }
}

/** Is a bookmark inside the currently visible page/area? */
export function isBookmarkHere(location: string, rel: Relocation): boolean {
  if (location.startsWith('pdf')) return Number(location.split(':')[1]) === rel.page?.current
  try {
    return CFI.compare(location, rel.location) >= 0 && CFI.compare(location, rel.locationEnd) <= 0
  } catch {
    return location === rel.location
  }
}

export function sortByLocation<T extends { location: string }>(list: T[]): T[] {
  return [...list].sort((a, b) => compareLocations(a.location, b.location))
}
