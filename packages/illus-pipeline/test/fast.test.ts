import { GraphIR, LlmError, validateAnimation } from '@illus/core'
import { make } from '@illus/core/testing'
import { describe, expect, test, vi } from 'vitest'

import {
  SECTION_LEADERS_ID as id,
  collect,
  fakeLlm,
  flagsOff,
  pipelineWith,
  seededRepos,
} from './helpers.ts'

const flags = flagsOff({ fastIllustrations: true, animations: true })
const inline = () => ({ ...make.visualPlan(), diagram: make.graphSource() })

describe('fast illustrations', () => {
  test('a cold graph and its steps take one shared request, then none on reopen', async () => {
    const repos = await seededRepos()
    await repos.sectionIndex.deleteByBook(make.bookMeta().bookId)
    const concepts = { indexNow: vi.fn(async () => false) }
    const llm = fakeLlm(inline)
    const pipeline = pipelineWith(repos, llm, {
      flags,
      concepts,
      validateAnimation: (ir, animation, { blocks }) =>
        validateAnimation(GraphIR.parse(ir), animation, {
          grounding: { blocks },
        }).issues,
    })
    const background = collect(
      pipeline.requestSection(id, { background: true }),
    )
    const reader = await collect(pipeline.requestSection(id))
    expect(concepts.indexNow).not.toHaveBeenCalled()
    expect(reader.of('plan')[0]?.partialContext).toBe(true)
    expect(reader.of('item-failed')).toEqual([])
    const record = reader.of('item-ready')[0]?.record
    expect(record?.validation.ok).toBe(true)
    expect(record?.animation?.steps.length).toBeGreaterThan(1)
    expect(record?.models).toEqual({ planner: 'gpt-6.1-sol@medium' })
    expect((await background).of('item-ready')[0]?.record).toEqual(record)
    const saved = await pipeline.cachedSection(id)
    expect(saved.status.state).toBe('cached')
    expect(saved.status.plan?.plan).not.toHaveProperty('diagram')
    expect(
      (await collect(pipeline.requestSection(id))).of('item-ready')[0]
        ?.fromCache,
    ).toBe(true)
    expect(llm.calls[0]!.ctx.prefix).toContain('inline-diagram-v1')
    expect(llm.calls[0]!.ctx.body).not.toContain('inline-diagram-v1')
    expect(llm.calls.map((c) => [c.role, c.opts.schemaName])).toEqual([
      ['planner', 'IllustratedPlan'],
    ])
  })

  test('ungrounded inline graphs use the normal extractor, never a broken preview', async () => {
    const llm = fakeLlm(({ role }) =>
      role === 'planner'
        ? {
            ...make.visualPlan(),
            diagram: {
              source:
                'title Invented\ndirection down\nBad @b0 "never in this book"',
            },
          }
        : make.graphSource(),
    )
    const job = await collect(
      pipelineWith(await seededRepos(), llm, { flags }).requestSection(id),
    )
    expect(llm.calls.map((c) => c.role)).toEqual(['planner', 'extractor.graph'])
    expect(job.of('item-ready')[0]?.record.validation.ok).toBe(true)
    expect(job.of('item-ready')[0]?.record.models).toHaveProperty([
      'extractor.graph',
    ])
  })

  test('a malformed combined response can fall back once, but a usage limit never retries', async () => {
    for (const code of ['schema', 'plan-limit'] as const) {
      const llm = fakeLlm(({ role, opts }) => {
        if (opts.schemaName === 'IllustratedPlan')
          throw new LlmError(code, code)
        return role === 'planner' ? make.visualPlan() : make.graphSource()
      })
      const job = await collect(
        pipelineWith(await seededRepos(), llm, { flags }).requestSection(id),
      )
      if (code === 'plan-limit') {
        expect(llm.calls).toHaveLength(1)
        expect(job.of('error')[0]?.code).toBe(code)
      } else {
        expect(llm.calls.map((c) => c.role)).toEqual([
          'planner',
          'planner',
          'extractor.graph',
        ])
        expect(job.of('item-ready')).toHaveLength(1)
      }
    }
  })

  test('a mismatched inline diagram never replaces the requested kind', async () => {
    const llm = fakeLlm(({ role }) =>
      role === 'planner'
        ? { ...make.visualPlan(), diagram: make.sequenceIR() }
        : make.graphSource(),
    )
    const job = await collect(
      pipelineWith(await seededRepos(), llm, { flags }).requestSection(id),
    )
    expect(llm.calls.map((c) => c.role)).toEqual(['planner', 'extractor.graph'])
    expect(job.of('item-ready')[0]?.record.kind).toBe('graph')
  })

  test('fast mode reuses a full plan but full mode never accepts a fast plan', async () => {
    const repos = await seededRepos()
    const llm = fakeLlm(({ role }) =>
      role === 'planner' ? inline() : make.graphSource(),
    )
    const quick = pipelineWith(repos, llm, { flags })
    const full = pipelineWith(repos, llm)
    await collect(quick.requestSection(id))
    expect((await full.cachedSection(id)).status.state).toBe('missing')
    await collect(full.requestSection(id))
    expect((await full.cachedSection(id)).status.state).toBe('cached')
    const fastKey = (await quick.cachedSection(id)).status.plan!.cacheKey
    await repos.plans.delete(fastKey)
    expect((await quick.cachedSection(id)).status.state).toBe('cached')
  })

  test('a custom instruction still reaches the dedicated extractor', async () => {
    const llm = fakeLlm(({ role }) =>
      role === 'planner' ? inline() : make.graphSource(),
    )
    await collect(
      pipelineWith(await seededRepos(), llm, { flags }).requestSection(id, {
        instruction: 'Focus on leaders',
      }),
    )
    expect(llm.calls.at(-1)?.role).toBe('extractor.graph')
    expect(llm.calls.at(-1)?.ctx.body).toContain('Focus on leaders')
  })

  test('growing concept diagrams still request the concept index', async () => {
    const repos = await seededRepos()
    await repos.sectionIndex.deleteByBook(make.bookMeta().bookId)
    const concepts = { indexNow: vi.fn(async () => false) }
    const llm = fakeLlm(() =>
      make.visualPlan({ needsVisual: false, items: [] }),
    )
    await collect(
      pipelineWith(repos, llm, {
        flags: { ...flags, conceptModels: true },
        concepts,
      }).requestSection(id),
    )
    expect(concepts.indexNow).toHaveBeenCalledWith(id)
    expect(llm.calls[0]?.opts.schemaName).not.toBe('IllustratedPlan')
  })
})
