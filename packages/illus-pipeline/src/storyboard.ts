import {
  AnimationIR,
  GraphIR,
  SequenceIR,
  TimelineIR,
  defaultStoryboard,
} from '@illus/core'
import type { Evidence, Target } from '@illus/core'

/** Only animate order already present in the grounded visual. Other cases use the animator. */
export function localStoryboard(
  kind: string,
  ir: unknown,
  planItemId: string,
): AnimationIR | null {
  if (kind === 'graph') {
    const graph = GraphIR.safeParse(ir)
    return graph.success ? defaultStoryboard(graph.data, planItemId) : null
  }
  let events: { target: Target; label: string; evidence: Evidence }[]
  if (kind === 'sequence') {
    const sequence = SequenceIR.safeParse(ir)
    if (!sequence.success) return null
    const names = new Map(
      sequence.data.participants.map((p) => [p.id, p.label]),
    )
    events = sequence.data.messages.map((m) => ({
      target: `msg:${m.id}`,
      label: `${names.get(m.from)} → ${names.get(m.to)} · ${m.label}`,
      evidence: m.evidence,
    }))
  } else if (kind === 'timeline') {
    const timeline = TimelineIR.safeParse(ir)
    if (!timeline.success) return null
    const names = new Map(timeline.data.lanes.map((l) => [l.id, l.label]))
    events = timeline.data.events
      .sort((a, b) => a.at - b.at)
      .map((e) => ({
        target: `item:${e.id}`,
        label: `${names.get(e.lane)} · ${e.label}`,
        evidence: e.evidence,
      }))
  } else return null
  if (events.length < 2 || events.length > 40) return null
  const result = AnimationIR.safeParse({
    planItemId,
    initialHidden: [],
    steps: events.map(({ target, label, evidence }, i) => ({
      id: `event-${i + 1}`,
      narration: label,
      evidence,
      actions: [
        { op: 'unhighlight', target: 'all' },
        { op: 'highlight', target, tone: 'focus' },
      ],
    })),
  })
  return result.success ? result.data : null
}
