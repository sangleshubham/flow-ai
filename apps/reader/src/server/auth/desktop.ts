const DEFAULT_READER = 'https://flowai.shubhamsangle.com'

/** Only recommend the registry package once the operator has published and verified it. */
export function desktopSignIn() {
  const url = process.env.ILLUS_PUBLIC_URL
  if (!url?.startsWith('https://')) return null
  const origin = new URL(url).origin
  // This is pasted into a terminal. Only include simple hostnames and optional ports.
  if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?$/.test(origin)) return null
  const npx = process.env.ILLUS_SIGNIN_NPX === 'true'
  const command = npx
    ? 'npx flowai-signin' + (origin === DEFAULT_READER ? '' : ' ' + origin)
    : 'node flow-signin.mjs ' + origin
  return { command, npx }
}
