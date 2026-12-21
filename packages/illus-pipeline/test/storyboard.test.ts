import { buildFrames } from '@illus/core'
import { make } from '@illus/core/testing'
import { expect, test } from 'vitest'

import { localStoryboard } from '../src/index.ts'

test('state playback highlights each transition with its own evidence', () => {
  const ir = make.stateIR()
  const animation = localStoryboard(ir.type, ir, 'states')!
  const frames = buildFrames(ir, animation)
  expect(frames[1]?.highlights).toEqual({ 'edge:t1': 'focus' })
  expect(frames[1]?.narration).toContain('no heartbeat')
  expect(frames[1]?.evidence).toEqual(ir.transitions[0]!.evidence)
  expect(frames[2]?.highlights).toEqual({ 'edge:t2': 'focus' })
})

test('a two-node graph can highlight each endpoint without inventing steps', () => {
  const graph = make.graphIR()
  const ir = make.graphIR({
    nodes: graph.nodes.slice(0, 2),
    edges: graph.edges.slice(0, 1),
  })
  const animation = localStoryboard(ir.type, ir, 'small')!
  const frames = buildFrames(ir, animation)
  expect(frames[1]?.highlights).toEqual({ 'node:client': 'focus' })
  expect(frames[2]?.highlights).toEqual({ 'node:leader': 'focus' })
})

test('a single message or transition starts by identifying its source', () => {
  const sequence = make.sequenceIR({
    messages: make.sequenceIR().messages.slice(0, 1),
  })
  const state = make.stateIR({
    transitions: make.stateIR().transitions.slice(0, 1),
  })
  for (const ir of [sequence, state]) {
    const frames = buildFrames(ir, localStoryboard(ir.type, ir, 'single')!)
    expect(frames).toHaveLength(3)
    expect(frames[1]?.highlights).toEqual(
      ir.type === 'sequence'
        ? { 'node:client': 'focus' }
        : { 'node:follower': 'focus' },
    )
  }
})
