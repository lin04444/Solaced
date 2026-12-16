// A deliberately small set of thin line icons.
import type { SVGProps } from 'react'

const base = (p: SVGProps<SVGSVGElement>) => ({
  viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4,
  strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true, ...p,
})

export const IconBack = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M15 5l-7 7 7 7" /></svg>
export const IconSearch = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg>
export const IconContents = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M8 6.5h12M8 12h12M8 17.5h8M4 6.5h.01M4 12h.01M4 17.5h.01" /></svg>
export const IconNotes = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M5 4.5h14v15H5z" /><path d="M8.5 9h7M8.5 12.5h7M8.5 16h4" /></svg>
export const IconBookmark = ({ filled, ...p }: SVGProps<SVGSVGElement> & { filled?: boolean }) => <svg {...base(p)}><path d="M7 4h10v16l-5-4-5 4z" fill={filled ? 'currentColor' : 'none'} /></svg>
export const IconType = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M4 18l5-12 5 12M5.8 14h6.4M15.5 13.2c.6-1 1.6-1.5 2.7-1.5 1.6 0 2.6 1 2.6 2.6V18m0-2.6c-.8 1.7-2 2.6-3.4 2.6-1.3 0-2.1-.7-2.1-1.7 0-1.3 1.3-1.9 5.5-1.9" /></svg>
export const IconFullscreen = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
export const IconMenu = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M4 7h16M4 12h16M4 17h16" /></svg>
export const IconClose = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M6 6l12 12M18 6L6 18" /></svg>
export const IconPlus = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M12 5v14M5 12h14" /></svg>
export const IconMore = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><circle cx="6" cy="12" r=".8" fill="currentColor" /><circle cx="12" cy="12" r=".8" fill="currentColor" /><circle cx="18" cy="12" r=".8" fill="currentColor" /></svg>
export const IconHeart = ({ filled, ...p }: SVGProps<SVGSVGElement> & { filled?: boolean }) => <svg {...base(p)}><path d="M12 19.5s-7.5-4.4-7.5-10A4.2 4.2 0 0112 7a4.2 4.2 0 017.5 2.5c0 5.6-7.5 10-7.5 10z" fill={filled ? 'currentColor' : 'none'} /></svg>
export const IconMusic = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M9 18V6l10-2v12" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="16.5" cy="16" r="2.5" /></svg>
export const IconColumn = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M5 5h14M6.5 7.5h11M8 7.5v10M12 7.5v10M16 7.5v10M6.5 17.5h11M5 20h14" /></svg>
export const IconGrid = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M4.5 4.5h6v7h-6zM13.5 4.5h6v7h-6zM4.5 14h6v5.5h-6zM13.5 14h6v5.5h-6z" /></svg>
export const IconList = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M4 7h16M4 12h16M4 17h16" /></svg>
export const IconText = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M5 6h14M5 10h10M5 14h14M5 18h8" /></svg>
export const IconSun = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M5.5 15.5a6.5 6.5 0 0113 0z" /><path d="M3.5 18.5h17" /></svg>

/** The Solaced mark: a setting sun over lines of text. */
export const Mark = (p: SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" {...p}>
    <path d="M6.2 11.6a5.8 5.8 0 0111.6 0z" fill="currentColor" />
    <rect x="3.5" y="13" width="17" height="1.3" rx=".65" fill="currentColor" />
    <rect x="3.5" y="16" width="17" height="1.3" rx=".65" fill="currentColor" opacity=".5" />
    <rect x="3.5" y="19" width="10.5" height="1.3" rx=".65" fill="currentColor" opacity=".5" />
  </svg>
)
export const IconDownload = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M12 4.5v11M7.5 11l4.5 4.5 4.5-4.5M5 19.5h14" /></svg>
export const IconChevron = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M7 10l5 5 5-5" /></svg>
export const IconJournal = (p: SVGProps<SVGSVGElement>) => <svg {...base(p)}><path d="M6.5 4.5h11v15h-11zM9.5 4.5v15M12 8.5h3.5M12 11.5h3.5" /></svg>
