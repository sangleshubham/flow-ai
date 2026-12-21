import {
  AnimationIR,
  GraphIR,
  SequenceIR,
  StateIR,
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
  let events: { target: Target; label: string; evidence: Evidence }[]
  if (kind === 'graph') {
    const graph = GraphIR.safeParse(ir)
    if (!graph.success) return null
    if (graph.data.nodes.length !== 2)
      return defaultStoryboard(graph.data, planItemId)
    events = graph.data.nodes.map((n) => ({
      target: `node:${n.id}`,
      label: n.label,
      evidence: n.evidence,
    }))
  } else if (kind === 'sequence' || kind === 'state') {
    const parsed =
      kind === 'sequence' ? SequenceIR.safeParse(ir) : StateIR.safeParse(ir)
    if (!parsed.success) return null
    const diagram = parsed.data
    const nodes =
      diagram.type === 'sequence' ? diagram.participants : diagram.states
    const links =
      diagram.type === 'sequence' ? diagram.messages : diagram.transitions
    const names = new Map(nodes.map((n) => [n.id, n.label]))
    events = links.map((link) => ({
      target: 'event' in link ? `edge:${link.id}` : `msg:${link.id}`,
      label: `${names.get(link.from)} → ${names.get(link.to)} · ${
        'event' in link ? link.event : link.label
      }`,
      evidence: link.evidence,
    }))
    // Even one transition has two grounded steps: identify the source, then follow the link.
    if (links.length === 1) {
      const source = nodes.find((n) => n.id === links[0]!.from)
      if (source)
        events.unshift({
          target: `node:${source.id}`,
          label: source.label,
          evidence: source.evidence,
        })
    }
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
