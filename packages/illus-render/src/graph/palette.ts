import type { GraphColor } from '@illus/core'

/** Stable assignment order, independent of theme and object property enumeration. */
export const GROUP_COLOR_ORDER: readonly GraphColor[] = [
  'blue',
  'green',
  'orange',
  'red',
  'purple',
  'gray',
]

interface PaletteEntry {
  fill: string
  nodeFill: string
  /** Shared label and border colour; AA against both opaque tints. */
  ink: string
}

/** Resolved to CSS custom properties by themeVars, including in standalone exports (ADR 0063). */
export const GROUP_PALETTE: Record<
  'light' | 'dark',
  Record<GraphColor, PaletteEntry>
> = {
  light: {
    blue: { fill: '#f0f6ff', nodeFill: '#dceaff', ink: '#275392' },
    green: { fill: '#effaf5', nodeFill: '#cff2e3', ink: '#146453' },
    orange: { fill: '#fffaeb', nodeFill: '#ffedb8', ink: '#815000' },
    red: { fill: '#fff3ed', nodeFill: '#ffdccb', ink: '#9a3716' },
    purple: { fill: '#f7f3ff', nodeFill: '#e9dfff', ink: '#624699' },
    gray: { fill: '#f4f4f2', nodeFill: '#e6e6e1', ink: '#464742' },
  },
  dark: {
    blue: { fill: '#192634', nodeFill: '#223d5d', ink: '#b2d3ff' },
    green: { fill: '#122c26', nodeFill: '#184338', ink: '#98eacb' },
    orange: { fill: '#332919', nodeFill: '#4a3817', ink: '#ffda85' },
    red: { fill: '#35231e', nodeFill: '#562d22', ink: '#ffbb99' },
    purple: { fill: '#262235', nodeFill: '#3a3058', ink: '#dcc7ff' },
    gray: { fill: '#272724', nodeFill: '#393937', ink: '#e0e1dc' },
  },
}
