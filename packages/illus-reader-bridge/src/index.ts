export {
  selectionSpan,
  selectionTextRange,
  trackPage,
} from './readingMemory.ts'
export type { PageEvent, PageState } from './readingMemory.ts'

// Public API of @illus/reader-bridge. Owner: W9. Nothing else may be imported from outside this package.
export { createReaderBridge, LOCATION_DEBOUNCE_MS } from './bridge.ts'
export type {
  BridgeOptions,
  BridgeRendition,
  BridgeContents,
  ManagedReaderBridge,
} from './bridge.ts'
export { quoteRange } from './range.ts'
export { compareRecapPoints, createRecapMapper } from './recap.ts'
export { resolveExplainSelection, explainSourceCfi } from './explain.ts'
export { practiceSections } from './practice.ts'
