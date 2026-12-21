// /auth/chatgpt/status must answer JSON even when sign-in is not configured (the pane polls it).
import type { NextApiRequest, NextApiResponse } from 'next'
import { describe, expect, it, vi } from 'vitest'

import handler from '../../pages/api/auth/chatgpt/[action]'
import { getIllusServer } from '../llm'

vi.mock('../llm', () => ({ getIllusServer: vi.fn() }))

function call(action: string) {
  const out: { status?: number; json?: unknown; html?: string } = {}
  const res = {
    setHeader: () => res,
    status: (s: number) => ((out.status = s), res),
    json: (b: unknown) => ((out.json = b), res),
    send: (b: string) => ((out.html = b), res),
    end: () => res,
  }
  const req = { method: 'GET', query: { action }, headers: {}, cookies: {} }
  return Promise.resolve(
    handler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    ),
  ).then(() => out)
}

describe('/auth/chatgpt/status without sign-in configuration', () => {
  it('answers { configured: false } when the server cannot be built', async () => {
    vi.mocked(getIllusServer).mockRejectedValueOnce(
      new Error('ILLUS_SESSION_SECRET is missing at /secret/path'),
    )
    const out = await call('status')
    expect(out).toEqual({ status: 200, json: { ok: true, configured: false } })
  })

  it('answers { configured: false } when ChatGPT auth is not set up (replay-only server)', async () => {
    vi.mocked(getIllusServer).mockResolvedValueOnce({
      auth: undefined,
      sessions: { verify: () => null },
    } as never)
    expect(await call('status')).toEqual({
      status: 200,
      json: { ok: true, configured: false },
    })
  })

  it('other actions still show the setup page', async () => {
    vi.mocked(getIllusServer).mockResolvedValueOnce({
      auth: undefined,
      sessions: { verify: () => null },
    } as never)
    const out = await call('start')
    expect(out.status).toBe(500)
    expect(out.html).toContain('Sign-in is not configured')
  })
})

describe('/auth/chatgpt/* on a remote reader (paste sign-in, ADR 0047)', () => {
  function run(
    action: string,
    o: {
      method?: string
      body?: unknown
      server: unknown
      query?: Record<string, string>
    },
  ) {
    vi.mocked(getIllusServer).mockResolvedValueOnce(o.server as never)
    const out: {
      status?: number
      html?: string
      location?: string
      cookies?: unknown
    } = {}
    const res = {
      setHeader: (k: string, v: unknown) => (
        k === 'Set-Cookie' && (out.cookies = v), res
      ),
      status: (s: number) => ((out.status = s), res),
      json: () => res,
      send: (b: string) => ((out.html = b), res),
      redirect: (s: number, l: string) => (
        (out.status = s), (out.location = l), res
      ),
      end: () => res,
    }
    const req = {
      method: o.method ?? 'GET',
      query: { action, ...o.query },
      headers: {},
      cookies: { illus_chatgpt_pending: 'sealed' },
      body: o.body,
    }
    return Promise.resolve(
      handler(
        req as unknown as NextApiRequest,
        res as unknown as NextApiResponse,
      ),
    ).then(() => out)
  }
  const server = (
    callback = vi.fn(async () => ({ sub: 'me', email: 'me@x' })),
  ) => ({
    access: 'owner',
    pasteSignin: true,
    auth: {
      start: async () => ({
        url: 'https://auth.test/authorize?a=1&b=2',
        pending: 'sealed',
      }),
      callback,
    },
    sessions: {
      verify: () => null,
      issueSession: () => 'illus_session=signed',
    },
  })

  it('start shows the two-step page instead of redirecting, and sets the pending cookie', async () => {
    const out = await run('start', { server: server() })
    expect(out.status).toBe(200)
    expect(out.html).toContain('href="https://auth.test/authorize?a=1&#38;b=2"')
    expect(out.html).toContain('action="/auth/chatgpt/paste"')
    expect(out.cookies).toMatch(/^illus_chatgpt_pending=sealed;/)
  })

  it('offers a download until npm is enabled and includes custom origins only when needed', async () => {
    try {
      vi.stubEnv('ILLUS_PUBLIC_URL', 'https://flowai.shubhamsangle.com')
      vi.stubEnv('ILLUS_SIGNIN_NPX', undefined)
      const local = await run('start', { server: server() })
      expect(local.html).toContain(
        'node flow-signin.mjs https://flowai.shubhamsangle.com',
      )
      expect(local.html).not.toContain('npx flowai-signin')
      vi.stubEnv('ILLUS_SIGNIN_NPX', 'true')
      const hosted = await run('start', { server: server() })
      expect(hosted.html).toContain('>npx flowai-signin</pre>')
      expect(hosted.html).toContain('action="/auth/chatgpt/paste"')
      vi.stubEnv('ILLUS_PUBLIC_URL', 'https://reader.example:4443/')
      const custom = await run('start', { server: server() })
      expect(custom.html).toContain(
        '>npx flowai-signin https://reader.example:4443</pre>',
      )
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('a desktop listener opens ChatGPT directly and preserves the browser cookie', async () => {
    const listener = 'b'.repeat(32)
    const remote = server()
    const start = vi.spyOn(remote.auth, 'start')
    const out = await run('start', { server: remote, query: { listener } })
    expect(start).toHaveBeenCalledWith({ listener, next: '/' })
    expect(out).toMatchObject({
      status: 302,
      location: 'https://auth.test/authorize?a=1&b=2',
    })
    expect(out.cookies).toMatch(/^illus_chatgpt_pending=sealed;/)
    const bad = await run('start', {
      server: remote,
      query: { listener: 'https://example.org' },
    })
    expect(bad.status).toBe(400)
  })

  it('returns the callback to the configured localhost origin without a query string', async () => {
    vi.stubEnv('ILLUS_PUBLIC_URL', 'http://localhost:7127')
    try {
      const out = await run('callback', {
        server: { ...server(), pasteSignin: false },
        query: { state: 's', code: 'c' },
      })
      expect(out.location).toBe(
        'http://localhost:7127/auth/chatgpt/finish#state=s&code=c',
      )
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('uses the sealed attempt and the original callback checks on automatic return', async () => {
    const callback = vi.fn(async () => ({ sub: 'me', email: 'me@x' }))
    const remote = { ...server(callback), access: 'open' }
    const finish = await run('finish', { server: remote })
    expect(finish.html).toContain('src="/flow-signin-return.js"')
    expect(finish.html).toContain('action="/auth/chatgpt/callback"')
    expect(callback).not.toHaveBeenCalled()
    const response = 'code=c%2B1&state=s&client_id=oaiapp_test'
    const result = await run('callback', {
      server: remote,
      method: 'POST',
      body: { response },
    })
    expect(callback).toHaveBeenCalledWith(
      new URLSearchParams(response),
      'sealed',
    )
    expect(result).toMatchObject({ status: 303, location: '/' })
  })

  it('paste completes sign-in with the pasted query and the pending cookie', async () => {
    const callback = vi.fn(async () => ({ sub: 'me', email: 'me@x' }))
    vi.stubEnv('ILLUS_ALLOWED_ACCOUNT_ID', 'me')
    const out = await run('paste', {
      method: 'POST',
      body: {
        url: ' http://127.0.0.1:7199/auth/chatgpt/callback?code=c&state=s ',
      },
      server: server(callback),
    })
    vi.unstubAllEnvs()
    expect(callback).toHaveBeenCalledWith(
      new URLSearchParams('code=c&state=s'),
      'sealed',
    )
    expect(out).toMatchObject({ status: 303, location: '/' })
    expect(out.cookies).toEqual([
      'illus_session=signed',
      expect.stringMatching(/^flow_guest=;.*Max-Age=0/),
      expect.stringMatching(/^illus_chatgpt_pending=;.*Max-Age=0/),
    ])
  })

  it('the first sign-in on an unclaimed reader asks for one restart', async () => {
    vi.stubEnv('ILLUS_ALLOWED_ACCOUNT_ID', '')
    const out = await run('paste', {
      method: 'POST',
      body: { url: 'http://127.0.0.1:7199/auth/chatgpt/callback?code=c' },
      server: server(),
    })
    vi.unstubAllEnvs()
    expect(out.status).toBe(200)
    expect(out.html).toContain('now belongs to me@x')
    expect(out.html).toContain('docker compose restart reader')
  })

  it('paste refuses something that is not a URL', async () => {
    const callback = vi.fn()
    const out = await run('paste', {
      method: 'POST',
      body: { url: 'code=c' },
      server: server(callback),
    })
    expect(callback).not.toHaveBeenCalled()
    expect(out.status).toBe(400)
    expect(out.html).toContain('paste the whole address')
  })
})

describe('multi-user session routes', () => {
  async function invoke(action: string, server: unknown, method = 'GET') {
    vi.mocked(getIllusServer).mockResolvedValueOnce(server as never)
    const out: {
      status?: number
      body?: unknown
      location?: string
      cookies?: unknown
    } = {}
    const res = {
      setHeader: (k: string, v: unknown) => (
        k === 'Set-Cookie' && (out.cookies = v), res
      ),
      status: (s: number) => ((out.status = s), res),
      json: (body: unknown) => ((out.body = body), res),
      send: (body: unknown) => ((out.body = body), res),
      redirect: (s: number, l: string) => (
        (out.status = s), (out.location = l), res
      ),
      end: () => res,
    }
    const req = {
      method,
      query: { action },
      headers: {},
      cookies: { illus_chatgpt_pending: 'sealed' },
      body: { url: 'http://127.0.0.1:7199/auth/chatgpt/callback?code=c' },
    }
    await handler(
      req as unknown as NextApiRequest,
      res as unknown as NextApiResponse,
    )
    return out
  }

  it('open sign-in redirects immediately to the safe next path without a restart', async () => {
    const result = await invoke(
      'paste',
      {
        access: 'open',
        auth: { callback: async () => ({ sub: 'A', next: '/library' }) },
        sessions: { verify: () => null, issueSession: () => 'cookie' },
      },
      'POST',
    )
    expect(result).toMatchObject({ status: 303, location: '/library' })
  })

  it('status reads only the session account and its usage', async () => {
    const status = vi.fn(async () => ({ signedIn: true, sub: 'A' }))
    const forUser = vi.fn(() => ({
      summary: () => ({ used5h: 7, usedDay: 9, pausedUntil: null }),
    }))
    const result = await invoke('status', {
      auth: { status },
      sessions: { verify: () => ({ sub: 'A', sid: 's' }) },
      usage: { forUser },
    })
    expect(result.body).toMatchObject({ sub: 'A', usage: { usedDay: 9 } })
    expect(status).toHaveBeenCalledWith('A')
    expect(forUser).toHaveBeenCalledWith('A')
  })

  it.each([0, 1])(
    'logout revokes the session and only clears tokens when %i other devices remain',
    async (remaining) => {
      const revoke = vi.fn()
      const logout = vi.fn(async () => ({ revoked: true }))
      const activeCount = vi.fn(() => remaining)
      const result = await invoke(
        'logout',
        {
          auth: { logout },
          sessions: {
            verify: () => ({ sub: 'A', sid: 'session-A' }),
            revoke,
            activeCount,
            clearCookie: () => 'clear',
          },
        },
        'POST',
      )
      expect(revoke).toHaveBeenCalledWith('session-A')
      expect(activeCount).toHaveBeenCalledWith('A')
      expect(logout).toHaveBeenCalledTimes(remaining === 0 ? 1 : 0)
      if (remaining === 0) expect(logout).toHaveBeenCalledWith('A')
      expect(result.cookies).toBe('clear')
      expect(result.status).toBe(200)
    },
  )
})
