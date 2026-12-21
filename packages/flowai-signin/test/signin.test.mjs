import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawnSync } from 'node:child_process'
import { connect } from 'node:net'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { signIn, DEFAULT_READER } from '../flow-signin.mjs'

const bin = fileURLToPath(new URL('../flow-signin.mjs', import.meta.url))

// Browsers can open a spare TCP connection without sending any HTTP request.
async function preconnect(t, server) {
  const accepted = once(server, 'connection')
  const socket = connect(server.address().port, '127.0.0.1')
  t.after(() => socket.destroy())
  await accepted
}

test('help describes the default reader and how to choose another', () => {
  const result = spawnSync(process.execPath, [bin, '--help'], {
    encoding: 'utf8',
  })
  assert.equal(result.status, 0)
  assert.ok(result.stdout.includes(DEFAULT_READER))
  assert.match(result.stdout, /flowai-signin/)
})

test('invalid input never starts a listener or falls back to the default', () => {
  for (const url of [
    'http://reader.example',
    'https://reader.example/path',
    'https://me:secret@reader.example',
    'https://reader.example/?next=abc',
    'https://reader.example/#abc',
    'not-a-url',
    '',
  ]) {
    assert.throws(() => signIn(url, assert.fail, 0))
  }
  const result = spawnSync(process.execPath, [bin, '--invalid'], {
    encoding: 'utf8',
  })
  assert.equal(result.status, 1)
})

for (const reader of [undefined, 'https://reader.example:4443']) {
  test(
    'only forwards a matching callback to ' + (reader ?? 'the default reader'),
    { timeout: 3000 },
    async (t) => {
      let start
      const server = signIn(
        reader,
        (url) => {
          start = new URL(url)
        },
        0,
      )
      t.after(() => server.close())
      await once(server, 'listening')
      const { address, port } = server.address()
      assert.equal(address, '127.0.0.1')
      assert.equal(start.origin, reader ?? DEFAULT_READER)
      assert.equal(start.pathname, '/auth/chatgpt/start')
      const listener = start.searchParams.get('listener')
      assert.match(listener, /^[0-9a-f]{32}$/)
      const callback = (query) =>
        fetch('http://127.0.0.1:' + port + '/auth/chatgpt/callback?' + query, {
          redirect: 'manual',
        })
      const state = listener + '.test'
      for (const params of [
        'state=wrong&code=x',
        'state=' + state,
        'state=' + state + '&state=other&code=x',
      ]) {
        const response = await callback(params)
        assert.equal(response.status, 400)
        assert.equal(response.headers.get('location'), null)
      }
      const query =
        'state=' +
        state +
        (reader ? '&code=test%2Bcode' : '&error=access_denied')
      await preconnect(t, server)
      const closed = once(server, 'close')
      const response = await callback(query)
      assert.equal(response.status, 303)
      assert.equal(
        response.headers.get('location'),
        start.origin + '/auth/chatgpt/finish#' + query,
      )
      assert.equal(response.headers.get('cache-control'), 'no-store')
      await closed
    },
  )
}

test(
  'timeout closes spare browser connections',
  { timeout: 3000 },
  async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const server = signIn(undefined, () => {}, 0)
    t.after(() => server.close())
    await once(server, 'listening')
    await preconnect(t, server)
    const expired = once(server, 'expired')
    const closed = once(server, 'close')
    t.mock.timers.tick(600000)
    await Promise.all([expired, closed])
  },
)
