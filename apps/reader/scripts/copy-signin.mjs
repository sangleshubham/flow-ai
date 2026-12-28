import { copyFileSync } from 'node:fs'

// The direct download and npm executable must use the same callback handler.
copyFileSync(
  new URL('../../../packages/flowai-signin/flow-signin.mjs', import.meta.url),
  new URL('../public/flow-signin.mjs', import.meta.url),
)
