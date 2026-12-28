#!/usr/bin/env node
// This listener only handles the short-lived OAuth return. Flow AI exchanges the code.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'

export const DEFAULT_READER = 'https://flowai.shubhamsangle.com'

export function signIn(readerUrl = DEFAULT_READER, launch, port = 7199) {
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
  let complete = false
  const server = createServer((req, res) => {
    if (complete) return res.writeHead(404).end()
    const host = '127.0.0.1:' + server.address().port
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; frame-ancestors 'none'",
    )
    if (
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
    clearTimeout(timeout)
    server.close()
    // A browser may have opened spare TCP connections. Drop them only after
    // the redirect has flushed or the browser has disconnected.
    res.once('close', () => server.closeAllConnections())
    // The fragment stays in this browser. The reader removes it and POSTs the
    // parameters with its original HttpOnly cookie, keeping codes out of access logs.
    const finish = new URL('/auth/chatgpt/finish', reader)
    finish.hash = params.toString()
    res.writeHead(303, { Location: finish.href, Connection: 'close' })
    res.end(() => server.emit('forwarded'))
  })
  const timeout = setTimeout(() => {
    complete = true
    server.close()
    server.closeAllConnections()
    server.emit('expired')
  }, 600000)
  server.once('close', () => clearTimeout(timeout))
  server.once('error', () => clearTimeout(timeout))
  return server.listen(port, '127.0.0.1', () => launch(start.href))
}
function launchBrowser(url) {
  const command =
    process.platform === 'darwin'
      ? 'open'
      : process.platform === 'win32'
      ? 'explorer.exe'
      : 'xdg-open'
  const child = spawn(command, [url], { stdio: 'ignore' })
  child.once('error', () => printLink(url))
  child.once('exit', (code) => {
    if (code) printLink(url)
  })
  child.unref()
}

function printLink(url) {
  console.log('Open this link in a browser on this computer:\n' + url)
}

function main(args) {
  const usage = 'npx flowai-signin [https://your-reader] [--no-open]'
  if (args.includes('--help') || args.includes('-h')) {
    console.log(
      usage +
        '\nDefault reader: ' +
        DEFAULT_READER +
        '\n--no-open  Print the browser link instead of opening it.',
    )
    return
  }
  const noOpen = args.includes('--no-open')
  const urls = args.filter((arg) => arg !== '--no-open')
  try {
    if (urls.length > 1) throw new Error('Expected one reader URL.')
    const server = signIn(urls[0], (url) => {
      console.log(
        'Sign in to ' +
          new URL(url).origin +
          ' in your browser within ten minutes.',
      )
      if (noOpen) printLink(url)
      else launchBrowser(url)
    })
    server.once('forwarded', () => {
      console.log(
        'Sign-in response forwarded to Flow AI. Check your browser for the result.',
      )
    })
    server.once('error', () => {
      console.error(
        'Could not listen on 127.0.0.1:7199. Close any other sign-in helper and retry.',
      )
      process.exitCode = 1
    })
    server.once('expired', () => {
      console.error('Sign-in timed out. Run the command again to retry.')
      process.exitCode = 1
    })
  } catch {
    console.error('Expected a trusted HTTPS reader origin. Usage: ' + usage)
    process.exitCode = 1
  }
}

// npm installs the executable as a symlink on Unix.
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  main(process.argv.slice(2))
}
