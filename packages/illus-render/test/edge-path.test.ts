import { expect, it } from 'vitest'
import { edgePath } from '../src/graph/edge-path.ts'

it('keeps path endpoints and rounds right angle elbows with room for the arrowhead', () => {
  expect(
    edgePath([
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      { x: 40, y: 20 },
    ]),
  ).toEqual('M0 0 L32 0 Q40 0 40 8 L40 20')
})

it('limits bends for short segments and skips repeated points', () => {
  expect(
    edgePath([
      { x: 2, y: 6 },
      { x: 2, y: 6 },
      { x: 2, y: 2 },
      { x: 4, y: 2 },
    ]),
  ).toEqual('M2 6 L2 3 Q2 2 3 2 L4 2')
  expect(
    edgePath([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ]),
  ).toEqual('M0 0 L10 0')
})
