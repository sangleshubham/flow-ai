import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import * as core from '../src/index.ts'
import {
  ACTION_OPS,
  Action,
  AnimationIR,
  ChartIR,
  ConceptModel,
  criticPasses,
  Evidence,
  FrameState,
  GraphIR,
  IR,
  LlmRequest,
  PlanItem,
  ROLES,
  RoleName,
  SCHEMAS,
  SchemaName,
  Target,
  VisualPlan,
  emptyFrame,
  roleAllowsSchema,
} from '../src/index.ts'
import { buildAllIRs, make } from '../src/testing/index.ts'

// Every factory, paired with the exported schema of the same name.
const FACTORY_SCHEMAS: [keyof typeof make, string][] = [
  ['evidence', 'Evidence'],
  ['block', 'Block'],
  ['sectionNode', 'SectionNode'],
  ['crossRef', 'CrossRef'],
  ['bookSummary', 'BookSummary'],
  ['bookChatAnswer', 'BookChatAnswer'],
  ['catchMeUpAnswer', 'CatchMeUpAnswer'],
  ['explainSelectionAnswer', 'ExplainSelectionAnswer'],
  ['teachPromptAnswer', 'TeachPromptAnswer'],
  ['teachFeedbackAnswer', 'TeachFeedbackAnswer'],
  ['bookMeta', 'BookMeta'],
  ['sectionIndexOutput', 'SectionIndexOutput'],
  ['sectionIndex', 'SectionIndex'],
  ['sectionIndexRecord', 'SectionIndexRecord'],
  ['indexerOutput', 'IndexerOutput'],
  ['concept', 'Concept'],
  ['conceptMerge', 'ConceptMerge'],
  ['glossaryOutput', 'GlossaryOutput'],
  ['planItem', 'PlanItem'],
  ['visualPlan', 'VisualPlan'],
  ['planRecord', 'PlanRecord'],
  ['graphIR', 'GraphIR'],
  ['graphSource', 'GraphSource'],
  ['sequenceIR', 'SequenceIR'],
  ['stateIR', 'StateIR'],
  ['classIR', 'ClassIR'],
  ['erIR', 'ErIR'],
  ['templateIR', 'TemplateIR'],
  ['chartIR', 'ChartIR'],
  ['mathIR', 'MathIR'],
  ['timelineIR', 'TimelineIR'],
  ['htmlIR', 'HtmlIR'],
  ['step', 'Step'],
  ['animationIR', 'AnimationIR'],
  ['frameState', 'FrameState'],
  ['translation', 'Translation'],
  ['traceStep', 'TraceStep'],
  ['rawTrace', 'RawTrace'],
  ['trace', 'Trace'],
  ['scenarioTrace', 'ScenarioTrace'],
  ['traceRecord', 'TraceRecord'],
  ['patchOutput', 'PatchOutput'],
  ['patch', 'Patch'],
  ['conceptModel', 'ConceptModel'],
  ['validationReport', 'ValidationReport'],
  ['criticReport', 'CriticReport'],
  ['elementReport', 'ElementReport'],
  ['visualRecord', 'VisualRecord'],
  ['llmLogEntry', 'LlmLogEntry'],
  ['settingRecord', 'SettingRecord'],
  ['llmRequest', 'LlmRequest'],
  ['llmResponse', 'LlmResponse'],
  ['themeTokens', 'ThemeTokens'],
]

const exported = core as unknown as Record<string, unknown>

describe('factories and schema round-trip', () => {
  it.each(FACTORY_SCHEMAS)('make.%s() survives parse → JSON → parse unchanged (%s)', (factory, schemaName) => {
    const schema = exported[schemaName] as z.ZodType
    expect(schema, `${schemaName} is exported`).toBeInstanceOf(z.ZodType)
    const value = (make[factory] as () => unknown)()
    const once = schema.parse(value)
    const twice = schema.parse(JSON.parse(JSON.stringify(once)))
    expect(twice).toEqual(once)
    expect(once).toEqual(value)
  })

  it('has a factory for every exported Zod schema', () => {
    const covered = new Set(FACTORY_SCHEMAS.map(([, s]) => s))
    // Enums, primitives and building blocks covered through their parents.
    const parts = new Set([
      'IrId', 'Label', 'Sha256Hex', 'Timestamp', 'ReasoningEffort', 'Tier', 'ProducedWith', 'BlockKind',
      'SectionLevel', 'IndexStatus', 'SectionFlags', 'VisualKind', 'TemplateId', 'ConceptModelKind',
      'GraphNodeShape', 'GraphIcon', 'GraphColor', 'GraphNode', 'GraphEdge', 'GraphGroup', 'SequenceParticipant', 'SequenceMessage',
      'StateNode', 'StateTransition', 'Visibility', 'ClassField', 'ClassMethod', 'ClassNode',
      'ClassCardinality', 'ClassRelation', 'ErAttribute', 'ErEntity', 'ErCardinality', 'ErRelationship',
      'TemplateEvidence', 'ChartFn', 'ChartSeries', 'MathTerm', 'TimelineLane', 'TimelineEvent', 'IR',
      'Target', 'HighlightTone', 'Action', 'ValueRef', 'HeapObj', 'PatchOp', 'ValidationLayer',
      'ValidationIssue', 'LlmOutcome', 'SchemaName', 'RoleName', 'LlmImage', 'LlmUsage', 'LlmErrorCode',
      'FlagName', 'FlagOverrides', 'ExplainMode',
    ])
    const missing = Object.entries(exported)
      .filter(([name, v]) => v instanceof z.ZodType && !covered.has(name) && !parts.has(name))
      .map(([name]) => name)
    expect(missing).toEqual([])
  })

  it('builds a valid IR of every kind', () => {
    const kinds = buildAllIRs().map((ir) => IR.parse(ir).type)
    expect(kinds.sort()).toEqual(['chart', 'class', 'er', 'graph', 'html', 'math', 'sequence', 'state', 'template', 'timeline'])
  })
})

describe('role and schema registries', () => {
  it('maps every SchemaName to a schema and back', () => {
    expect(Object.keys(SCHEMAS).sort()).toEqual([...SchemaName.options].sort())
  })

  it('gives every role a tier, an allowed effort and known schemas', () => {
    expect(Object.keys(ROLES).sort()).toEqual([...RoleName.options].sort())
    for (const [role, spec] of Object.entries(ROLES)) {
      expect(['low', 'medium', 'high'], role).toContain(spec.effort)
      for (const s of spec.schemas) expect(SchemaName.options, role).toContain(s)
    }
  })

  it.each(SchemaName.options)('%s converts to JSON Schema with an object root (structured outputs)', (name) => {
    const json = z.toJSONSchema(SCHEMAS[name], { unrepresentable: 'any' }) as { type?: string }
    expect(json.type).toBe('object')
  })

  it('checks that a request names one of its role’s schemas', () => {
    expect(roleAllowsSchema('extractor.mermaid', 'StateIR')).toBe(true)
    expect(LlmRequest.safeParse({ ...make.llmRequest(), schemaName: 'GraphIR' }).success).toBe(false)
    expect(LlmRequest.safeParse({ ...make.llmRequest(), role: 'extractor.template', schemaName: 'TemplateIR' }).success).toBe(false)
    expect(LlmRequest.safeParse({ ...make.llmRequest(), role: 'extractor.template', schemaName: 'TemplateIR', templateId: 'tree' }).success).toBe(true)
  })
})

describe('schema limits from the spec', () => {
  const longQuote = Array.from({ length: 31 }, (_, i) => `w${i}`).join(' ')

  it('requires a short question with unique cited ideas, or an explicit abstention', () => {
    expect(roleAllowsSchema('teach-prompt', 'TeachPromptAnswer')).toBe(true)
    expect(roleAllowsSchema('teach-prompt', 'TeachFeedbackAnswer')).toBe(false)
    const prompt = make.teachPromptAnswer()
    const idea = prompt.ideas[0]!
    const accepts = (fields: object) => core.TeachPromptAnswer.safeParse({ ...prompt, ...fields }).success
    expect(accepts({ ideas: [] })).toBe(false)
    expect(accepts({ question: '', topic: '', ideas: [] })).toBe(true)
    expect(accepts({ ideas: [idea, idea] })).toBe(false)
    expect(accepts({ ideas: ['a', 'b', 'c', 'd'].map((id) => ({ ...idea, id })) })).toBe(false)
    expect(accepts({ ideas: [{ ...idea, citation: { blockId: 't1', quote: longQuote } }] })).toBe(false)
  })

  it('requires distinct feedback IDs and a reader quote except for omissions', () => {
    expect(roleAllowsSchema('teach-feedback', 'TeachFeedbackAnswer')).toBe(true)
    const item = make.teachFeedbackAnswer().items[0]!
    const accepts = (...items: object[]) => core.TeachFeedbackAnswer.safeParse({ items }).success
    expect(accepts()).toBe(false)
    expect(accepts(item, item)).toBe(false)
    expect(accepts({ ...item, category: 'missing' })).toBe(false)
    expect(accepts({ ...item, category: 'missing', answerSpan: null })).toBe(true)
    expect(accepts({ ...item, category: 'contradicted', answerSpan: null })).toBe(false)
    expect(accepts({ ...item, category: 'supported', citation: null })).toBe(false)
    expect(accepts({ ...item, category: 'unclear', answerSpan: '   ' })).toBe(false)
  })

  it('requires a cited explanation with generated details separated from the book', () => {
    expect(roleAllowsSchema('explain-selection', 'ExplainSelectionAnswer')).toBe(true)
    expect(roleAllowsSchema('explain-selection', 'BookChatAnswer')).toBe(false)
    const base = make.explainSelectionAnswer()
    const accepts = (fields: object) => core.ExplainSelectionAnswer.safeParse({ ...base, ...fields }).success
    for (const mode of ['simplify', 'prerequisites', 'equation']) {
      expect(accepts({ mode })).toBe(true)
      expect(accepts({ mode, illustration: 'Invented' })).toBe(false)
    }
    const illustration = 'Starting with 16 places, then 8, then 4.'
    expect(accepts({ mode: 'example', illustration })).toBe(true)
    expect(accepts({ mode: 'analogy', illustration, limitations: 'Only the counts correspond.' })).toBe(true)
    for (const invalid of [
      { mode: 'other' }, { mode: 'example' }, { mode: 'analogy', illustration },
      { mode: 'analogy', illustration, limitations: ' ' }, { mode: 'example', illustration: ' ' },
      { explanation: ' ' }, { explanation: 'x'.repeat(1201) }, { limitations: 'x'.repeat(501) },
      { citations: [] }, { citations: [{ blockId: 's1', quote: longQuote }] },
    ]) expect(accepts(invalid)).toBe(false)
  })

  it('requires a cited key idea alongside one to three cited recap points or abstains', () => {
    expect(roleAllowsSchema('catch-me-up', 'CatchMeUpAnswer')).toBe(true)
    expect(roleAllowsSchema('catch-me-up', 'BookChatAnswer')).toBe(false)
    const part = { text: 'A leader sends heartbeats.', citations: [{ blockId: 'r1', quote: 'sends heartbeats' }] }
    const accepts = (points: unknown[], keyIdea: unknown) =>
      core.CatchMeUpAnswer.safeParse({ points, keyIdea }).success
    expect(accepts([], null)).toBe(true)
    expect(accepts([part, part, part], part)).toBe(true)
    expect(accepts([part], null)).toBe(false)
    expect(accepts([], part)).toBe(false)
    expect(accepts(Array(4).fill(part), part)).toBe(false)
    for (const invalid of [
      { ...part, text: ' ' },
      { ...part, text: 'x'.repeat(501) },
      { ...part, citations: [] },
      { ...part, citations: [{ blockId: 'r1', quote: longQuote }] },
      { ...part, citations: [{ blockId: ' ', quote: 'sends heartbeats' }] },
    ]) {
      expect(accepts([invalid], part)).toBe(false)
      expect(accepts([part], invalid)).toBe(false)
    }
  })

  it('requires bounded, cited book answers or explicit abstention', () => {
    expect(roleAllowsSchema('book-chat', 'BookChatAnswer')).toBe(true)
    expect(roleAllowsSchema('book-chat', 'BookSummary')).toBe(false)
    expect(core.BookChatAnswer.parse({ parts: [] })).toEqual({ parts: [] })
    const citation = make.evidence()
    const part = { text: 'The leader handles requests.', citations: [citation] }
    for (const invalid of [
      { ...part, text: '  ' },
      { ...part, text: 'x'.repeat(1201) },
      { ...part, citations: [] },
      { ...part, citations: Array(5).fill(citation) },
      { ...part, citations: [{ ...citation, blockId: ' ' }] },
      { ...part, citations: [{ ...citation, quote: ' ' }] },
      { ...part, citations: [{ ...citation, quote: longQuote }] },
    ]) {
      expect(core.BookChatAnswer.safeParse({ parts: [part, invalid] }).success).toBe(false)
    }
    expect(core.BookChatAnswer.safeParse({ parts: Array(9).fill(part) }).success).toBe(false)
  })

  it('limits evidence quotes to 30 words', () => {
    expect(Evidence.safeParse({ blockId: 'b', quote: longQuote }).success).toBe(false)
    expect(Evidence.safeParse({ blockId: 'b', quote: longQuote.split(' ').slice(0, 30).join(' ') }).success).toBe(true)
  })

  it('limits labels to 40 characters and ids to slugs', () => {
    const node = make.graphIR().nodes[0]!
    expect(GraphIR.safeParse({ ...make.graphIR(), nodes: [{ ...node, label: 'x'.repeat(41) }] }).success).toBe(false)
    expect(GraphIR.safeParse({ ...make.graphIR(), nodes: [{ ...node, id: 'has space' }] }).success).toBe(false)
  })

  it('limits graphs to 12 nodes and 18 edges', () => {
    const node = make.graphIR().nodes[0]!
    const edge = make.graphIR().edges[0]!
    const nodes = (n: number) => Array.from({ length: n }, (_, i) => ({ ...node, id: `n${i}` }))
    const edges = (n: number) => Array.from({ length: n }, (_, i) => ({ ...edge, id: `e${i}` }))
    expect(GraphIR.safeParse({ ...make.graphIR(), nodes: nodes(12), edges: edges(18) }).success).toBe(true)
    expect(GraphIR.safeParse({ ...make.graphIR(), nodes: nodes(13) }).success).toBe(false)
    expect(GraphIR.safeParse({ ...make.graphIR(), edges: edges(19) }).success).toBe(false)
  })

  it('enforces plan rules: ≤ 3 items, needsVisual consistency, kind-specific fields', () => {
    expect(VisualPlan.safeParse({ ...make.visualPlan(), needsVisual: false }).success).toBe(false)
    expect(VisualPlan.safeParse({ ...make.visualPlan(), needsVisual: false, items: [] }).success).toBe(true)
    expect(VisualPlan.safeParse({ ...make.visualPlan(), items: [] }).success).toBe(false)
    const items = [1, 2, 3, 4].map((n) => make.planItem({ planItemId: `p${n}` }))
    expect(VisualPlan.safeParse({ ...make.visualPlan(), items }).success).toBe(false)
    expect(PlanItem.safeParse({ ...make.planItem(), kind: 'template' }).success).toBe(false)
    expect(PlanItem.safeParse({ ...make.planItem(), kind: 'trace' }).success).toBe(false)
    expect(PlanItem.safeParse({ ...make.planItem(), kind: 'chart', newConceptModel: 'c' }).success).toBe(false)
    expect(PlanItem.safeParse({ ...make.planItem(), intent: Array(26).fill('word').join(' ') }).success).toBe(false)
  })

  it('requires exactly one of fn or points per chart series', () => {
    const s = make.chartIR().series[0]!
    expect(ChartIR.safeParse({ ...make.chartIR(), series: [{ ...s, points: [[1, 2]] }] }).success).toBe(false)
    expect(ChartIR.safeParse({ ...make.chartIR(), series: [{ name: 'm', evidence: s.evidence }] }).success).toBe(false)
  })

  it('accepts only the §11 target forms', () => {
    for (const t of ['node:a', 'edge:e1', 'group:g', 'msg:m1', 'cell:arr[3]', 'item:x']) expect(Target.safeParse(t).success, t).toBe(true)
    for (const t of ['a', 'node:', 'cell:arr[x]', 'cell:arr', 'box:a']) expect(Target.safeParse(t).success, t).toBe(false)
  })

  it('knows every action op and rejects unknown ones', () => {
    const fromSchema = Action.options.flatMap((o) => o.shape.op.values ? [...o.shape.op.values] : [])
    expect([...ACTION_OPS].sort()).toEqual([...new Set(fromSchema)].sort())
    expect(Action.safeParse({ op: 'teleport', target: 'node:a' }).success).toBe(false)
    expect(Action.safeParse({ op: 'enqueue', container: 'q', id: 'x', value: 3 }).success).toBe(true)
  })

  it('needs 2–40 animation steps with ≤ 6 actions and ≤ 140-char narration', () => {
    const anim = make.animationIR()
    expect(AnimationIR.safeParse({ ...anim, steps: anim.steps.slice(0, 1) }).success).toBe(false)
    const step = anim.steps[0]!
    expect(AnimationIR.safeParse({ ...anim, steps: [step, { ...step, narration: 'x'.repeat(141) }] }).success).toBe(false)
    const actions = Array(7).fill({ op: 'focus', target: 'all' })
    expect(AnimationIR.safeParse({ ...anim, steps: [step, { ...step, actions }] }).success).toBe(false)
  })

  it('has an empty base frame', () => {
    expect(FrameState.parse(emptyFrame(['node:a']))).toMatchObject({ step: 0, hidden: ['node:a'], focus: null })
  })

  it('keeps concept-model patches sorted by section ordinal', () => {
    const p = make.patch()
    expect(ConceptModel.safeParse({ ...make.conceptModel(), patches: [{ ...p, sectionOrdinal: 5 }, p] }).success).toBe(false)
  })

  it('applies the §16 critic pass rule', () => {
    expect(criticPasses(make.criticReport())).toBe(true)
    expect(criticPasses(make.criticReport({ scores: { legibility: 2, intentMatch: 5, clutter: 5 } }))).toBe(false)
    expect(criticPasses(make.criticReport({ issues: [{ kind: 'mislabel', note: 'x' }] }))).toBe(false)
  })
})

describe('contracts amendments (ADR 0008, ADR 0030)', () => {
  it('reports version 1.8.0', () => {
    expect(core.CONTRACTS_VERSION).toBe('1.8.0')
  })

  it('grounds quotes in code blocks whatever their whitespace (code text keeps its layout)', () => {
    const code = 'def total(xs):\n    s = 0\n    for x in xs:\n        s += x\n    return s'
    expect(core.Block.parse(make.block({ kind: 'code', text: code, code: { source: code, langHint: 'python' } })).text).toBe(code)
    expect(core.findQuote(code, 'for x in xs: s += x')).not.toBeNull()
    expect(core.findQuote(code, 'for x in xs:\n        s += x')).not.toBeNull()
  })

  it('stores null or the IR as VisualRecord.spec, with the layout beside it', () => {
    const ir = make.graphIR()
    expect(core.VisualRecord.parse(make.visualRecord({ spec: null })).spec).toBeNull()
    expect(core.VisualRecord.parse(make.visualRecord({ spec: ir, layout: { nodes: {} } })).spec).toEqual(ir)
  })

  it('lets a template drop one element by evidence path without mutating its props', () => {
    const props = z.object({ items: z.array(z.number()) })
    const spec: core.TemplateSpec<z.infer<typeof props>> = {
      id: 'array',
      description: 'array',
      whenToUse: 'arrays',
      propsSchema: props,
      example: { items: [1, 2, 3] },
      supportedActions: ['highlight'],
      dropElement: (p, path) => ({ items: p.items.filter((_, i) => `items.${i}` !== path) }),
    }
    const before = { items: [1, 2, 3] }
    expect(spec.dropElement?.(before, 'items.1')).toEqual({ items: [1, 3] })
    expect(before.items).toEqual([1, 2, 3])
  })

  it('lets templates expose targets and seed pointers and containers without mutating props', () => {
    const props = z.object({ items: z.array(z.object({ id: z.string(), value: z.number() })) })
    const spec: core.TemplateSpec<z.infer<typeof props>> = {
      id: 'stack',
      description: 'stack',
      whenToUse: 'stacks',
      propsSchema: props,
      example: { items: [{ id: 'top', value: 3 }] },
      supportedActions: ['push', 'pop', 'pointer'],
      targets: (p) => p.items.map(({ id }) => `item:${id}`),
      initialFrame: (p) => ({
        pointers: { top: 'item:top' },
        containers: { stack: p.items.map((item) => ({ ...item })) },
      }),
    }
    const before = structuredClone(spec.example)
    expect(spec.targets?.(before)).toEqual(['item:top'])
    for (const target of spec.targets?.(before) ?? []) core.Target.parse(target)
    const seed = spec.initialFrame?.(before)
    const frame = core.FrameState.parse({ ...core.emptyFrame(), ...seed })
    expect(frame.pointers).toEqual({ top: 'item:top' })
    expect(frame.containers.stack).toEqual([{ id: 'top', value: 3 }])
    frame.containers.stack![0]!.value = 4
    expect(before).toEqual(spec.example)

    // Old template implementations remain valid without either hook.
    const { targets: _targets, initialFrame: _initialFrame, ...legacy } = spec
    const legacySpec: core.TemplateSpec<z.infer<typeof props>> = legacy
    expect(legacySpec.targets).toBeUndefined()
    expect(legacySpec.initialFrame).toBeUndefined()
  })
})
