// /auth/chatgpt/{start,callback,finish,paste,logout,status} (spec §9 "Sign in with ChatGPT", §17), served here through
// the `rewrites()` entry in next.config.js (`locale: false`). Tokens never reach the browser: the
// browser only ever gets the signed session cookie and a sealed, short-lived pending-login cookie.
import { AccountRefusedError } from '@illus/llm/server'
import type { NextApiRequest, NextApiResponse } from 'next'

import { CLEAR_GUEST } from '../../../../security/guest'
import { safeNext } from '../../../../security/login'
import { desktopSignIn } from '../../../../server/auth/desktop'
import { getIllusServer } from '../../../../server/llm'

const PENDING_COOKIE = 'illus_chatgpt_pending'
const PENDING_ATTRS = 'Path=/; HttpOnly; SameSite=Lax; Max-Age=600'

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Referrer-Policy', 'no-referrer')
  const action = req.query.action
  // Status is polled by the pane, so an unconfigured server answers JSON, not an error page. The
  // configuration error itself is not echoed (it may name env vars or paths).
  const unconfigured = (title: string, message: string) => {
    if (action !== 'status') return page(res, 500, title, message)
    console.warn(`/auth/chatgpt/status: ${message}`)
    return res.status(200).json({ ok: true, configured: false })
  }
  let server
  try {
    server = await getIllusServer()
  } catch (e) {
    return unconfigured('Sign-in is not configured', (e as Error).message)
  }
  const session = server.sessions.verify(req.headers.cookie)
  if (action === 'logout' && req.method === 'POST') {
    if (!session)
      return res
        .status(401)
        .json({ ok: false, code: 'auth', message: 'sign in first' })
    server.sessions.revoke(session.sid)
    res.setHeader('Set-Cookie', server.sessions.clearCookie())
    const { revoked } =
      server.sessions.activeCount(session.sub) === 0
        ? (await server.auth?.logout(session.sub)) ?? { revoked: false }
        : { revoked: false }
    return res.status(200).json({ ok: true, revoked })
  }

  const auth = server.auth
  if (!auth)
    return unconfigured(
      'Sign-in is not configured',
      'Set ILLUS_TOKEN_ENC_KEY (docs/setup-chatgpt-signin.md).',
    )

  const signIn = async (params: URLSearchParams) => {
    const claims = await auth.callback(params, req.cookies[PENDING_COOKIE])
    res.setHeader('Set-Cookie', [
      server.sessions.issueSession(claims),
      CLEAR_GUEST,
      `${PENDING_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
    ])
    // The first sign-in claimed the reader (ADR 0047). The Edge gate only admits ILLUS_ALLOWED_ACCOUNT_ID,
    // which the container entrypoint reads from the saved registration at start-up.
    if (
      server.access === 'owner' &&
      !process.env.ILLUS_ALLOWED_ACCOUNT_ID?.trim()
    )
      return page(
        res,
        200,
        'Reader claimed',
        `This reader now belongs to ${
          claims.email ?? claims.sub
        }. Restart the server once (docker compose restart reader), then open the reader.`,
        '/',
      )
    return res.redirect(303, safeNext(claims.next))
  }

  try {
    if (action === 'start' && req.method === 'GET') {
      const listener = req.query.listener
      if (
        listener !== undefined &&
        (typeof listener !== 'string' || !/^[a-f0-9]{32}$/.test(listener))
      )
        return page(
          res,
          400,
          'Invalid sign-in link',
          'Restart the desktop helper.',
        )
      const { url, pending } = await auth.start({
        ...(server.pasteSignin && listener && { listener }),
        ...(session && { sub: session.sub }),
        next: safeNext(req.query.next),
      })
      res.setHeader(
        'Set-Cookie',
        `${PENDING_COOKIE}=${pending}; ${PENDING_ATTRS}${
          process.env.ILLUS_PUBLIC_URL?.startsWith('https:') ? '; Secure' : ''
        }`,
      )
      return server.pasteSignin && !listener
        ? pastePage(res, url)
        : res.redirect(302, url)
    }

    if (action === 'finish' && req.method === 'GET') {
      return res
        .status(200)
        .setHeader('Content-Type', 'text/html; charset=utf-8')
        .send(
          '<!doctype html><meta name="robots" content="noindex"><title>Returning to Flow AI</title>' +
            '<form id="flow-signin-return" action="/auth/chatgpt/callback" method="post">' +
            '<input type="hidden" name="response"></form>' +
            '<p>Finishing sign-in… <a href="/login">Restart sign-in</a></p>' +
            '<script src="/flow-signin-return.js"></script>',
        )
    }
    if (
      action === 'callback' &&
      req.method === 'POST' &&
      typeof req.body?.response === 'string'
    )
      return await signIn(new URLSearchParams(req.body.response))

    if (action === 'callback' && req.method === 'GET') {
      const params = new URLSearchParams()
      for (const [k, v] of Object.entries(req.query)) {
        if (k === 'action') continue
        for (const one of Array.isArray(v) ? v : [v ?? ''])
          params.append(k, one)
      }
      const origin = process.env.ILLUS_PUBLIC_URL
      if (
        !server.pasteSignin &&
        origin &&
        new URL(origin).hostname === 'localhost'
      ) {
        const finish = new URL('/auth/chatgpt/finish', origin)
        finish.hash = params.toString()
        return res.redirect(303, finish.href)
      }
      return await signIn(params)
    }

    // Remote reader (ADR 0047): the address OpenAI redirected to on 127.0.0.1, pasted by the user. The
    // pending cookie's state, nonce and PKCE verifier still bind it to the sign-in this browser started.
    if (action === 'paste' && req.method === 'POST') {
      const pasted =
        typeof req.body?.url === 'string' ? req.body.url.trim() : ''
      let params: URLSearchParams
      try {
        params = new URL(pasted).searchParams
      } catch {
        throw new Error(
          'that is not the address from the sign-in tab; start again and paste the whole address',
        )
      }
      return await signIn(params)
    }

    if (action === 'status' && req.method === 'GET') {
      if (!session)
        return res
          .status(401)
          .json({ ok: false, code: 'auth', message: 'sign in first' })
      return res.status(200).json({
        ok: true,
        configured: true,
        ...(await auth.status(session.sub)),
        usage: server.usage.forUser(session.sub).summary(),
      })
    }
  } catch (e) {
    if (e instanceof AccountRefusedError)
      return page(res, 403, 'Account not allowed', e.message)
    return page(res, 400, 'Sign-in failed', (e as Error).message)
  }
  return res.status(404).end()
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

function pastePage(res: NextApiResponse, url: string) {
  const desktop = desktopSignIn()
  const instructions = desktop?.npx
    ? 'Run this in a terminal on the computer with your browser. You’ll need Node.js 22 or newer.'
    : '<a download href="/flow-signin.mjs">Download the helper</a> and run this from your downloads folder with Node.js 22 or newer.'
  const helper = desktop
    ? `<h2>Automatic return on desktop</h2><p>${instructions}</p>` +
      `<pre style="white-space:pre-wrap;overflow-wrap:anywhere;user-select:all">${esc(
        desktop.command,
      )}</pre>` +
      `<p>Approve access in the browser that opens. It returns to your library automatically.</p><h2>Or finish manually</h2>`
    : ''
  res
    .status(200)
    .setHeader('Content-Type', 'text/html; charset=utf-8')
    .send(
      `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">` +
        `<title>Continue with ChatGPT</title>` +
        `<style>body{font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1rem;color:#111}` +
        `a.b,button{display:inline-block;background:#000;color:#fff;border:0;border-radius:6px;padding:.6rem 1rem;font:inherit;text-decoration:none;cursor:pointer}` +
        `input{width:100%;box-sizing:border-box;padding:.5rem;font:inherit;border:1px solid #ccc;border-radius:6px;margin:.5rem 0}</style>` +
        `<h1>Continue with ChatGPT</h1>` +
        `<p>This reader uses your own ChatGPT plan; your requests count against your ChatGPT usage.</p>` +
        helper +
        `<p><b>1.</b> Sign in with ChatGPT in a new tab and allow plan usage.</p>` +
        `<p><a class="b" href="${esc(
          url,
        )}" target="_blank" rel="noopener noreferrer">Open ChatGPT sign-in</a></p>` +
        `<p><b>2.</b> That tab ends on a page that cannot load, at an address starting with <code>http://127.0.0.1</code>. ` +
        `This is expected. Copy the whole address from that tab and paste it here within 10 minutes.</p>` +
        `<form method="post" action="/auth/chatgpt/paste"><input name="url" required autocomplete="off" placeholder="http://127.0.0.1:7199/auth/chatgpt/callback?code=…">` +
        `<button type="submit">Finish sign-in</button></form>` +
        `<p>Your sign-in tokens are stored encrypted on this server and only used for your requests.</p>`,
    )
}

function page(
  res: NextApiResponse,
  status: number,
  title: string,
  message: string,
  next?: string,
) {
  const link = next
    ? `<a href="${esc(next)}">Open the reader</a>`
    : '<a href="/auth/chatgpt/start">Try again</a>'
  res
    .status(status)
    .setHeader('Content-Type', 'text/html; charset=utf-8')
    .send(
      `<!doctype html><title>${esc(title)}</title><h1>${esc(
        title,
      )}</h1><p>${esc(message)}</p><p>${link}</p>`,
    )
}
