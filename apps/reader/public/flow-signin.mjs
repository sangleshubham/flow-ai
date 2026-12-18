// Run on the computer with your browser: node flow-signin.mjs https://your-reader
// This listener only handles the short-lived OAuth return. Flow AI exchanges the code.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'

export function signIn(readerUrl, launch) {
  const reader = new URL(readerUrl)
  if (
    reader.protocol !== 'https:' ||
    reader.username ||
    reader.password ||
    reader.pathname !== '/' ||
    reader.search ||
    reader.hash
  ) {
    throw new Error('Use the HTTPS origin of your own Flow AI reader.')
  }
  const listener = randomBytes(16).toString('hex')
  const start = new URL('/auth/chatgpt/start', reader)
  start.searchParams.set('listener', listener)
  const host = '127.0.0.1:7199'
  let complete = false
  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; frame-ancestors 'none'",
    )
    if (
      complete ||
      req.method !== 'GET' ||
      req.headers.host !== host ||
      !req.url.startsWith('/auth/chatgpt/callback?')
    ) {
      res.writeHead(404).end()
      return
    }
    const params = new URL(req.url, 'http://' + host).searchParams
    if (
      params.getAll('state').length !== 1 ||
      !params.get('state').startsWith(listener + '.') ||
      !(params.has('code') || params.has('error'))
    ) {
      res.writeHead(400).end('This sign-in belongs to another attempt.')
      return
    }
    complete = true
    // The fragment stays in this browser. The reader removes it and POSTs the
    // parameters with its original HttpOnly cookie, keeping codes out of access logs.
    const finish = new URL('/auth/chatgpt/finish', reader)
    finish.hash = params.toString()
    res.writeHead(303, { Location: finish.href, Connection: 'close' }).end()
    server.close()
  })
  const timeout = setTimeout(() => server.close(), 600000)
  server.once('close', () => clearTimeout(timeout))
  server.once('error', () => clearTimeout(timeout))
  return server.listen(7199, '127.0.0.1', () => launch(start.href))
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const server = signIn(process.argv[2], (url) => {
      const command =
        process.platform === 'darwin'
          ? 'open'
          : process.platform === 'win32'
          ? 'explorer.exe'
          : 'xdg-open'
      console.log(
        'Finish signing in to ' +
          new URL(url).origin +
          ' in your browser within ten minutes.',
      )
      const child = spawn(command, [url], { stdio: 'ignore' })
      child.on('error', () =>
        console.log('Open this link on this computer:', url),
      )
      child.on('exit', (code) => {
        if (code) console.log('Open this link on this computer:', url)
      })
    })
    server.on('error', () => {
      console.error(
        'Could not listen on 127.0.0.1:7199. Close any other sign-in helper and retry.',
      )
      process.exitCode = 1
    })
  } catch {
    console.error('Usage: node flow-signin.mjs https://your-reader')
    process.exitCode = 1
  }
}
