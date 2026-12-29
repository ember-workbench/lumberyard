// The icons of the workspace, for the Joinery `Icon` (a 24-unit grid, as lucide). They are drawn
// here, so the app needs no icon package.
import type { IconNode } from '@ember-joinery/ember/components/icon'

export const PAGES: IconNode = [
  ['path', { d: 'M6 3h8l4 4v14H6V3Z' }],
  ['path', { d: 'M9 12h6M9 16h6' }],
]
export const COMMENTS: IconNode = [
  ['path', { d: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z' }],
]
export const NOTES: IconNode = [
  ['path', { d: 'M5 3h14v18H5z' }],
  ['path', { d: 'M8 8h8M8 12h8M8 16h5' }],
]
export const FILES: IconNode = [['path', { d: 'M3 6h6l2 2h10v11H3V6Z' }]]
export const INBOX: IconNode = [
  ['path', { d: 'M4 13 7 4h10l3 9v6H4v-6Z' }],
  ['path', { d: 'M4 13h5l1.5 3h3l1.5-3h5' }],
]
export const SEARCH: IconNode = [
  ['circle', { cx: 11, cy: 11, r: 7 }],
  ['path', { d: 'm20 20-4-4' }],
]
export const MENU: IconNode = [['path', { d: 'M4 7h16M4 12h16M4 17h16' }]]
export const PANEL_LEFT: IconNode = [
  ['rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }],
  ['path', { d: 'M9 4v16' }],
]
export const PANEL_RIGHT: IconNode = [
  ['rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }],
  ['path', { d: 'M15 4v16' }],
]
export const MOON: IconNode = [['path', { d: 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z' }]]
export const SUN: IconNode = [
  ['circle', { cx: 12, cy: 12, r: 4 }],
  [
    'path',
    { d: 'M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5' },
  ],
]
export const CHEVRON: IconNode = [['path', { d: 'm6 9 6 6 6-6' }]]
