import { readFileSync } from 'node:fs'

import { expect, it } from 'vitest'

import {
  DEFAULT_MODELS,
  createLlmClient,
  createPromptRegistry,
  fixtureKey,
  memoryFixtures,
  replayTransport,
  resolveRoute,
} from '../src/index.ts'

it('replays the synthetic EPUB through the heartbeat sentence with verifiable citations', async () => {
  const role = 'catch-me-up'
  const file = readFileSync(
    new URL('../../../docs/prompts/catch-me-up.md', import.meta.url),
    'utf8',
  )
  const prompts = createPromptRegistry({ 'catch-me-up.md': file })
  const prompt = prompts.get(role)
  expect(prompt.schemas).toEqual(['CatchMeUpAnswer'])
  expect(prompt.version).toBe('1.0.0')
  const { model, effort } = resolveRoute(DEFAULT_MODELS, role).chain[0]!
  expect(effort).toBe('medium')

  const text = [
    'A replicated log keeps every server in agreement about the order of commands.',
    'Each server applies committed commands to its state machine in log order.',
    'The leader sends heartbeats so that followers know it is still alive.',
  ].join(' ')
  const ctx = {
    prefix: '',
    body: JSON.stringify({ excerpts: [{ blockId: 'r1', text }] }),
  }
  const key = await fixtureKey({
    role,
    promptVersion: prompt.version,
    model,
    ...ctx,
  })
  const fixture = new URL(
    `../../../fixtures/llm/catch-me-up/${key}.json`,
    import.meta.url,
  )
  const fixtures = await memoryFixtures([
    JSON.parse(readFileSync(fixture, 'utf8')),
  ])
  expect((await fixtures.get(key))?.source).toBe('handwritten')
  const client = createLlmClient({
    prompts,
    transport: replayTransport({ fixtures, models: DEFAULT_MODELS }),
  })
  const { data } = await client.call(role, ctx)
  expect(data.points.length).toBeGreaterThan(0)
  expect(data.keyIdea).not.toBeNull()
  for (const part of [...data.points, data.keyIdea!]) {
    expect(part.text).not.toMatch(/election|term/i)
    for (const citation of part.citations) {
      expect(citation.blockId).toBe('r1')
      expect(text).toContain(citation.quote)
    }
  }
})
