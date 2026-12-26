// The Lucide icons Orca's own components use, which an HTML page does not get from Orca.
// Lucide is under the ISC license, https://lucide.dev/license
// The `dynamic-` ones are Lo-Edea's own, in the same style: one agent that hands out work, to more the larger it is.
import { h, type VNode } from './dom.ts'

const dot = (x: number, y: number, radius: number): string => `M${x - radius} ${y}a${radius} ${radius} 0 1 0 ${2 * radius} 0a${radius} ${radius} 0 1 0 ${-2 * radius} 0`

const SHAPES = {
  add: ['M5 12h14', 'M12 5v14'],
  agent: ['M12 8V4H8', 'M6 8h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z', 'M2 14h2', 'M20 14h2', 'M15 13v2', 'M9 13v2'],
  branch: ['M6 3v12', dot(18, 6, 3), dot(6, 18, 3), 'M18 9a9 9 0 0 1-9 9'],
  check: ['M20 6 9 17l-5-5'],
  cloud: ['M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z'],
  collapse: ['m7 20 5-5 5 5', 'm7 4 5 5 5-5'],
  copy: [
    'M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2z',
    'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2'
  ],
  delete: ['M10 11v6', 'M14 11v6', 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6', 'M3 6h18', 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'],
  'dynamic-small': [dot(12, 5, 2), 'M12 7v5', 'M6 17v-2a3 3 0 0 1 3-3h6a3 3 0 0 1 3 3v2', dot(6, 19, 2), dot(18, 19, 2)],
  'dynamic-medium': [dot(12, 5, 2), 'M12 7v10', 'M4 17v-2a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v2', ...[4, 12, 20].map((x) => dot(x, 19, 2))],
  'dynamic-large': [
    dot(12, 3, 1.5),
    'M12 4.5v6',
    'M4 10.5V9.5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v1',
    ...[4, 12, 20].flatMap((x) => [dot(x, 12, 1.5), `M${x} 13.5v6`, dot(x, 21, 1.5)])
  ],
  edit: [
    'M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z',
    'm15 5 4 4'
  ],
  error: ['m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3', 'M12 9v4', 'M12 17h.01'],
  filter: [
    'M10 20a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341L21.74 4.67A1 1 0 0 0 21 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14z'
  ],
  folder: ['M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z'],
  hammer: [
    'm15 12-9.373 9.373a1 1 0 0 1-3.001-3L12 9',
    'm18 15 4-4',
    'm21.5 11.5-1.914-1.914A2 2 0 0 1 19 8.172v-.344a2 2 0 0 0-.586-1.414l-1.657-1.657A6 6 0 0 0 12.516 3H9l1.243 1.243A6 6 0 0 1 12 8.485V10l2 2h1.172a2 2 0 0 1 1.414.586L18.5 14.5'
  ],
  lightbulb: ['M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5', 'M9 18h6', 'M10 22h4'],
  package: [
    'M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z',
    'M12 22V12',
    'M3.29 7 12 12l8.71-5',
    'm7.5 4.27 9 5.15'
  ],
  refresh: ['M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8', 'M21 3v5h-5', 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16', 'M8 16H3v5'],
  search: ['m21 21-4.34-4.34', 'M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0z']
} as const
export type IconName = keyof typeof SHAPES

/** `label` is for an icon that says something the text beside it does not. */
export const icon = (name: IconName, label?: string): VNode =>
  h(
    'svg',
    {
      class: 'icon',
      'data-icon': name,
      viewBox: '0 0 24 24',
      focusable: 'false',
      ...(label === undefined ? { 'aria-hidden': 'true' } : { role: 'img', 'aria-label': label })
    },
    ...SHAPES[name].map((d) => h('path', { d }))
  )
