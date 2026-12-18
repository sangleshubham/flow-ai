// The section orchestrator (§15): cache → context → plan → extract → validate → (animate, review) → store.
import {
  COMPILER_VERSION,
  ConceptModelKind,
  GraphIR,
  GraphSource,
  LlmError,
  ROLES,
  Translation,
  VisualKind,
  animationTargets,
  defaultStoryboard,
  ground as defaultGround,
  needsReextract,
  parseGraphSource,
  planKey,
  resolveFlags,
  sectionContentHash,
  sha256Hex,
  traceKey,
  validate as defaultValidate,
  visualKey,
} from '@illus/core'
import type {
  AnimationIR,
  Block,
  Flags,
  GroundingFn,
  IR,
  IllusRepos,
  LlmCall,
  LlmContext,
  LlmResult,
  PlanItem,
  PlanRecord,
  RoleName,
  RoleSpec,
  SchemaName,
  SchemaOutput,
  SectionNode,
  TemplateRegistry,
  TraceRunner,
  ValidationContext,
  ValidationIssue,
  ValidationReport,
  ValidationResult,
  Validator,
  VisualPlan,
  VisualRecord,
} from '@illus/core'
import { conceptModelIdOf, createConceptModels } from '@illus/concepts'
import { CONTEXT_VERSION, attrs, escapeText, packContext } from '@illus/context'
import type { LexicalSearch, PackedContext } from '@illus/context'
import { resolveRoute } from '@illus/llm'
import type { ModelsConfig } from '@illus/llm'

import { createLimiter, limitLlm } from './limiter.ts'
import { localStoryboard } from './storyboard.ts'

/** How long a request waits for `indexNow` before planning or extracting with partial context (§15 step 2, ADR 0060). */
export const INDEX_WAIT_MS = 20_000
/** Most foreground (reader) LLM requests in flight. */
export const MAX_LLM_REQUESTS = 4
/** ADR 0057: total LLM requests in flight, so one slot always stays free for the reader. */
export const MAX_LLM_REQUESTS_TOTAL = 5
/** ADR 0057: most background (whole-book run) LLM requests in flight. */
export const MAX_BACKGROUND_LLM_REQUESTS = 4
/** Foreground sections generated at once; background requests skip these slots (ADR 0057). */
export const MAX_SECTIONS = 2
export const MAX_INSTRUCTION_CHARS = 300

// ---------------------------------------------------------------- public types

export type ItemStage =
  | 'queued'
  | 'cached'
  | 'extracting'
  | 'retrying'
  | 'escalating'
  | 'tracing'
  | 'catching-up'
  | 'patching'
  | 'animating'
  | 'critic'
  | 'storing'

export interface SectionJobEvents {
  plan: {
    plan: VisualPlan
    record: PlanRecord
    partialContext: boolean
    fromCache: boolean
  }
  'no-visual': { reason: string }
  /** `sections` is set for `catching-up`: "Catching up the concept model: N sections" (§13 step 3). */
  'item-progress': { planItemId: string; stage: ItemStage; sections?: number }
  /**
   * The validated IR, before animation and review (ADR 0054). Not stored yet: `item-ready` (or
   * `item-failed`) for the same item always follows and supersedes it. Only sent when a later step runs.
   */
  'item-preview': { planItemId: string; record: VisualRecord }
  'item-ready': { planItemId: string; record: VisualRecord; fromCache: boolean }
  'item-failed': {
    planItemId: string
    code: string
    message: string
    report?: ValidationReport
    /** From the `LlmError` (e.g. the plan limit's reset), when it has one (ADR 0057). */
    retryAfterMs?: number
  }
  /** The job could not plan (unknown section, planner failure, plan limit). */
  error: { code: string; message: string; retryAfterMs?: number }
  done: { cancelled: boolean }
}
export type SectionJobEvent = keyof SectionJobEvents

export interface SectionJob {
  /** The section actually generated (after `mergedInto`, or the synthetic selection id). */
  readonly sectionId: string
  on<E extends SectionJobEvent>(
    event: E,
    cb: (payload: SectionJobEvents[E]) => void,
  ): () => void
  /** Aborts every call of the job (planner, extractor, animator, repair, review) and starts no new step. */
  cancel(): void
  readonly cancelled: boolean
  /** Settles after `done` was emitted. */
  readonly finished: Promise<void>
}

export interface RequestOptions {
  /** "Illustrate anyway": re-plan, telling the planner the reader asked for a visual (§8). */
  force?: boolean
  /** "Regenerate with instruction" (≤ 300 characters): a new visual record, the old one is kept. */
  instruction?: string
  /** Kind override: re-runs stages 2–4 for `planItemId` (or every item) with this kind. */
  kindOverride?: VisualKind
  /** Run only this plan item. */
  planItemId?: string
  /** Keep jobs of other sections running (default: navigating cancels them). */
  keepOthers?: boolean
  /** ADR 0057: a whole-book run's request. Skips `sectionSlots`; its calls queue behind the reader's. */
  background?: boolean
}

/** W8's patch flow (§13), injected; called for items with a concept model when `conceptModels` is on. */
export type ConceptModelRoute = (input: {
  planItem: PlanItem
  section: SectionNode
  context: PackedContext
  llm: LlmCall
}) => Promise<{
  kind: VisualKind
  ir: unknown
  report: ValidationReport
  promptVersions: Record<string, string>
  models: Record<string, string>
  usageTokens: number
}>

/**
 * W10's L4/L5 review: render checks, critic and repair. Gets what `repair` needs (the
 * extractor's exact context and permitted blocks); the returned record is stored, so repairs and
 * render findings persist. A rejected promise stores the unreviewed record.
 */
export type ReviewHook = (
  record: VisualRecord,
  ctx: {
    context: LlmContext
    validation: ValidationContext
    planItem: PlanItem
    signal?: AbortSignal
  },
) => Promise<VisualRecord>

export interface PipelineDeps {
  repos: IllusRepos
  llm: LlmCall
  /** Prompt registry of `@illus/llm` (version and budget of each role). */
  prompts: { get(role: RoleName): { version: string; budgetTokens: number } }
  /** `ILLUS_MODELS_JSON`: the expected model and effort enter cache-key lookups before any call. */
  models: ModelsConfig
  flags?: Flags | (() => Flags)
  validate?: Validator
  ground?: GroundingFn
  /** The concept pass (`@illus/concepts`), for `indexNow` (§15 step 2). */
  concepts?: { indexNow(sectionId: string): Promise<boolean> }
  indexWaitMs?: number
  /** W1's MiniSearch block index for the lexical fallback (§7). */
  lexical?: LexicalSearch
  /** W5's registry: template descriptions for the extractor and props checks for `validate()`. */
  templates?: TemplateRegistry
  /** W7: runs translated code in the Pyodide worker (`tracer` flag). */
  traceRunner?: TraceRunner
  tracerVersion?: string | number
  /** W6: validate against exactly the permitted packed blocks; errors drop animation, preserving static IR. */
  validateAnimation?: (
    ir: unknown,
    animation: AnimationIR,
    context: { blocks: ReadonlyMap<string, Block> },
  ) => ValidationIssue[]
  /** W8 (`conceptModels` flag). Default: `createConceptModels({ repos, llm, prompts, lexical, ground }).route`. */
  conceptModels?: ConceptModelRoute
  /**
   * W10 phase B: L4 render checks, L5 critic and repair; the returned record is stored. Called for every
   * new visual (§16: every visual passes L4); the app turns the L5 critic on or off with the `critic` flag in the hook's env.
   */
  review?: ReviewHook | undefined
  now?: () => number
  maxLlmRequests?: number
  maxBackgroundLlmRequests?: number
  maxSections?: number
}

/**
 * What a default request for a section would find in the cache now (ADR 0064), using the same keys as
 * `requestSection`: the current flags, prompt versions and model routes, with the ADR 0060 escalated-key
 * fallback for visuals. `cached`: the plan and every enabled item's visual; `no-visual`: the plan says
 * there is nothing to draw (or every item's kind is off); `partial`: the plan but not every visual;
 * `missing`: no current plan (or an unknown section). Records under older keys never count.
 */
export type SectionCacheState = 'cached' | 'no-visual' | 'partial' | 'missing'
export interface SectionCacheStatus {
  state: SectionCacheState
  /** The section a request generates (`mergedInto` resolved); absent for an unknown section. */
  sectionId?: string
  /** The current-key plan. */
  plan?: PlanRecord
  /** Current-key visuals of the plan's enabled items, in priority order. */
  visuals: VisualRecord[]
}

/**
 * ADR 0065: saved visuals under older keys, shown until the section is regenerated. `missing` (no
 * current plan): the newest of the section's older plans and, per item, its newest visual. `partial`:
 * the current plan and, for each enabled item with no current visual, its newest older-key visual.
 * Only items whose kind is on count. A visual belongs to the newest of its section's plans made at or
 * before it, and only the plan's own visuals are used, because plan item ids are reused across
 * planner versions. The records are
 * in-memory copies with `stale: true`; storage is never written. Empty fallbacks are left out.
 */
export interface StaleFallback {
  plan: PlanRecord
  /** In the plan's item order, at most one per item. */
  records: VisualRecord[]
}

export interface Pipeline {
  requestSection(sectionId: string, opts?: RequestOptions): SectionJob
  /** ADR 0064: cache state per requested id, with batched reads (one `bulkGet` per store and merge level). */
  sectionCacheStatus(
    sectionIds: readonly string[],
  ): Promise<Map<string, SectionCacheStatus>>
  /**
   * ADR 0064: the section's current plan and every saved visual made from it, including "Regenerate
   * with instruction" and kind-override records. Visuals of an older plan or key are left out.
   * ADR 0065: with `{ stale: true }`, also `stale`, the fallback for what is not current (see
   * `StaleFallback`). `status` is unchanged by it, so a fallback never counts as cached.
   */
  cachedSection(
    sectionId: string,
    opts?: { stale?: boolean },
  ): Promise<{
    status: SectionCacheStatus
    records: VisualRecord[]
    stale?: StaleFallback
  }>
  /** "Illustrate selection" (§8): a synthetic section of the selected blocks, with the parent as path context. */
  requestSelection(
    sel: { parentSectionId: string; blockIds: string[] },
    opts?: RequestOptions,
  ): SectionJob
}

// ---------------------------------------------------------------- kind routing

const EXTRACTOR: Record<
  Exclude<VisualKind, 'trace'>,
  { role: RoleName; schema: SchemaName }
> = {
  // The graph diagram language since extractor.graph 2.0.0 (ADR 0049); parsed into a GraphIR.
  graph: { role: 'extractor.graph', schema: 'GraphSource' },
  sequence: { role: 'extractor.mermaid', schema: 'SequenceIR' },
  state: { role: 'extractor.mermaid', schema: 'StateIR' },
  class: { role: 'extractor.mermaid', schema: 'ClassIR' },
  er: { role: 'extractor.mermaid', schema: 'ErIR' },
  template: { role: 'extractor.template', schema: 'TemplateIR' },
  chart: { role: 'extractor.chart', schema: 'ChartIR' },
  math: { role: 'extractor.math', schema: 'MathIR' },
  timeline: { role: 'extractor.timeline', schema: 'TimelineIR' },
  html: { role: 'html-fallback', schema: 'HtmlIR' },
}

/** The role whose prompt/model enters an item's visual key. */
export function roleForKind(kind: VisualKind): RoleName {
  return kind === 'trace' ? 'translator' : EXTRACTOR[kind].role
}

/** Kinds behind a feature flag (§4). */
const KIND_FLAG: Partial<Record<VisualKind, keyof Flags>> = {
  template: 'templates',
  trace: 'tracer',
  html: 'htmlFallback',
}

export function kindEnabled(kind: VisualKind, flags: Flags): boolean {
  const f = KIND_FLAG[kind]
  return !f || flags[f]
}

/** Growing concept models require the cross-section index and glossary. */
export function fastIllustrations(flags: Flags): boolean {
  return flags.fastIllustrations && !flags.conceptModels
}

// Keep this variant distinct in replay and in the plan cache. The original planner remains
// available for custom requests, concept models and schema fallback.
type InlineDiagram = {
  diagram: NonNullable<SchemaOutput<'IllustratedPlan'>['diagram']>
  blockIds: string[]
  itemId: string
}
const FAST_PLAN = 'inline-diagram-v1'
const DIAGRAM_REQUEST = `<output format="${FAST_PLAN}">
For this request, combine planning and the first extraction. Return IllustratedPlan with the usual VisualPlan fields and the visual for items[0] only in diagram. Keep the original kind choices. Use null for no visual, template, trace or html. All other kinds require a diagram with verbatim evidence.
For sequence, state, class, er, chart, math and timeline, match diagram.type to the first kind. Use short unique ids, existing endpoints and exact block ids. Cite each element with its own 3–30 word quote. Leave evidence offsets null. Only use stated quantities and relations.
For graph, return diagram.source. Write one statement per line in this syntax:
title Short title
direction down
Client [icon: client, shape: actor] @b0 "exact quote from the block"
Server [icon: server] @b0 "exact quote from the block"
Client > Server: request @b0 "exact quote supporting the connection"
Use the actual names and relations from the book. Declare nodes before edges, matching names exactly. Aim for 3–8 connected nodes. Keep names and verbs to 3 words each. Optional attributes include shape (box, actor, store, queue, decision), sublabel (up to 5 words), color (blue, green, orange, red, purple, gray) and icon (user, client, server, database, logs, gear, stream, code, document, disk, lock, internet). Each node and edge needs @blockId and a verbatim quote of 3–30 words. Use full ids outside the current section. Use decision shapes for branches. Never invent elements to meet the size target.
</output>`

class ItemFailure extends Error {
  readonly code: string
  readonly report: ValidationReport | undefined
  constructor(code: string, message: string, report?: ValidationReport) {
    super(message)
    this.code = code
    this.report = report
  }
}

/** The `retryAfterMs` field of an event, when `e` is an `LlmError` that carries one (ADR 0057). */
const retryAfter = (e: unknown) =>
  e instanceof LlmError && e.retryAfterMs !== undefined
    ? { retryAfterMs: e.retryAfterMs }
    : {}

const emptyReport = (): ValidationReport => ({
  ok: true,
  groundingScore: 0,
  counts: { total: 0, grounded: 0, halfGrounded: 0, fuzzy: 0, dropped: 0 },
  dropped: [],
  issues: [],
  retried: false,
  escalated: false,
})

const tokensOf = (r: Pick<LlmResult<unknown>, 'usage'>) =>
  r.usage.input + r.usage.output

// ---------------------------------------------------------------- pipeline

export function createPipeline(deps: PipelineDeps): Pipeline {
  const { repos } = deps
  // ADR 0057: a call's class is its job's, read when the limiter picks it: background only while no reader holds it.
  const maxForeground = deps.maxLlmRequests ?? MAX_LLM_REQUESTS
  const maxBackground =
    deps.maxBackgroundLlmRequests ?? MAX_BACKGROUND_LLM_REQUESTS
  // The total always leaves the reader at least one slot the run cannot take.
  const limiter = createLimiter(
    Math.max(MAX_LLM_REQUESTS_TOTAL, maxForeground, maxBackground + 1),
    { maxForeground, maxBackground },
  )
  const bySignal = new WeakMap<AbortSignal, Job>()
  const llm = limitLlm(deps.llm, limiter, (signal) => {
    const job = signal && bySignal.get(signal)
    return job && !job.foregroundHeld ? 'background' : 'foreground'
  })
  const sectionSlots = createLimiter(deps.maxSections ?? MAX_SECTIONS)
  const validate = deps.validate ?? defaultValidate
  const ground = deps.ground ?? defaultGround
  const now = deps.now ?? Date.now
  const flagsNow = () =>
    typeof deps.flags === 'function'
      ? deps.flags()
      : deps.flags ?? resolveFlags()
  const jobs = new Set<Job>()
  /** Running joinable jobs by requested section id and plan variant (ADR 0057). */
  const inflight = new Map<string, Job>()
  // "Catching up" progress per concept model and section, set while that item's route runs.
  const catchUp = new Map<string, (n: number) => void>()
  const conceptModels =
    deps.conceptModels ??
    createConceptModels({
      repos,
      llm: deps.llm,
      prompts: deps.prompts,
      ground,
      ...(deps.lexical && { lexical: deps.lexical }),
      onCatchUp: (e) =>
        catchUp.get(`${e.conceptModelId}|${e.sectionId}`)?.(e.count),
    }).route

  /** Expected (primary, then fallback) model runs of a role: cache lookups try each in order. */
  function expectedRuns(role: RoleName, escalate = false) {
    const promptVersion = deps.prompts.get(role).version
    return resolveRoute(deps.models, role, escalate).chain.map((m) => ({
      promptVersion,
      model: m.model,
      effort: m.effort,
    }))
  }

  /**
   * ADR 0060: visual lookups try the expected runs, then the role's escalated runs. A visual is stored
   * under the run of its requested (non-escalated) route even when escalation produced it; builds before
   * ADR 0060 stored it under the escalated run, and those records stay readable.
   */
  function lookupRuns(role: RoleName) {
    const runs = expectedRuns(role)
    let escalated: typeof runs = []
    try {
      escalated = expectedRuns(role, true)
    } catch {
      // The role has no escalation tier, so no record was ever stored under one.
    }
    const seen = new Set(runs.map((r) => `${r.model}@${r.effort}`))
    return [
      ...runs,
      ...escalated.filter((r) => !seen.has(`${r.model}@${r.effort}`)),
    ]
  }

  async function firstHit<T>(
    keys: Promise<string>[],
    get: (k: string) => Promise<T | undefined>,
  ): Promise<T | undefined> {
    for (const k of keys) {
      const hit = await get(await k)
      if (hit) return hit
    }
    return undefined
  }

  /** The flag-gated kinds that are on, as they enter the plan key (§15 step 3). */
  function kindsKey(flags: Flags) {
    const kinds = VisualKind.options
      .filter((k) => KIND_FLAG[k] && kindEnabled(k, flags))
      .sort()
      .join(',')
    return fastIllustrations(flags) ? `${FAST_PLAN}:${kinds}` : kinds
  }

  /** Plan keys a lookup tries, in order: one per expected planner run. */
  function planKeysOf(section: SectionNode, kinds: string) {
    // Reuse existing full-context work on upgrade. A full-context request never takes
    // a shortcut through a plan generated with partial context in fast mode.
    const variants = kinds.startsWith(`${FAST_PLAN}:`)
      ? [kinds, kinds.slice(FAST_PLAN.length + 1)]
      : [kinds]
    return variants.flatMap((variant) =>
      expectedRuns('planner').map((planner) =>
        planKey({
          bookId: section.bookId,
          sectionId: section.sectionId,
          contentHash: section.contentHash,
          contextVersion: CONTEXT_VERSION,
          planner,
          kinds: variant,
        }),
      ),
    )
  }

  /** Visual keys a lookup tries, in order (ADR 0060 `lookupRuns`). */
  function visualKeysOf(
    planCacheKey: string,
    item: PlanItem,
    instruction?: string,
  ) {
    return lookupRuns(roleForKind(item.kind)).map((extractor) =>
      visualKey({
        planKey: planCacheKey,
        planItem: item,
        extractor,
        compilerVersion: COMPILER_VERSION,
        ...(instruction && { instruction }),
      }),
    )
  }

  /** Requested ids → the section a request generates (`mergedInto` resolved as `requestSection` does). */
  async function resolveSections(ids: readonly string[]) {
    const known = new Map<string, SectionNode>()
    let want = [...new Set(ids)]
    // One batched read per merge level; merge chains are short.
    for (let depth = 0; want.length && depth < 8; depth++) {
      const got = await repos.sections.bulkGet(want)
      for (const s of got) if (s) known.set(s.sectionId, s)
      want = [
        ...new Set(
          got.flatMap((s) =>
            s?.mergedInto && !known.has(s.mergedInto) ? [s.mergedInto] : [],
          ),
        ),
      ]
    }
    const resolved = new Map<string, SectionNode>()
    for (const id of ids) {
      let section = known.get(id)
      const seen = new Set<string>()
      while (section?.mergedInto && !seen.has(section.sectionId)) {
        seen.add(section.sectionId)
        const into = known.get(section.mergedInto)
        if (!into) break
        section = into
      }
      if (section) resolved.set(id, section)
    }
    return resolved
  }

  /** Batched: every key is computed first, then one `bulkGet`; the first hit per group wins, as in `firstHit`. */
  async function firstHits<T>(
    groups: Promise<string>[][],
    bulkGet: (keys: readonly string[]) => Promise<(T | undefined)[]>,
  ): Promise<(T | undefined)[]> {
    const keys = await Promise.all(groups.map((g) => Promise.all(g)))
    const flat = keys.flat()
    const rows = flat.length ? await bulkGet(flat) : []
    const found = new Map<string, T>()
    flat.forEach((k, i) => {
      const row = rows[i]
      if (row) found.set(k, row)
    })
    return keys.map((g) => {
      for (const k of g) {
        const hit = found.get(k)
        if (hit) return hit
      }
      return undefined
    })
  }

  async function sectionCacheStatus(
    ids: readonly string[],
  ): Promise<Map<string, SectionCacheStatus>> {
    const flags = flagsNow()
    const kinds = kindsKey(flags)
    const resolved = await resolveSections(ids)
    const sections = [
      ...new Map([...resolved.values()].map((s) => [s.sectionId, s])).values(),
    ]
    const plans = await firstHits(
      sections.map((s) => planKeysOf(s, kinds)),
      (keys) => repos.plans.bulkGet(keys),
    )
    const planOf = new Map(sections.map((s, i) => [s.sectionId, plans[i]]))
    // The items a default request draws, as `runJob` filters and orders them.
    const itemsOf = (record: PlanRecord) =>
      record.plan.needsVisual
        ? record.plan.items
            .filter((i) => kindEnabled(i.kind, flags))
            .sort((a, b) => a.priority - b.priority)
        : []
    const wanted = sections.flatMap((s) => {
      const record = planOf.get(s.sectionId)
      return record
        ? itemsOf(record).map((item) => ({ section: s, record, item }))
        : []
    })
    const visuals = await firstHits(
      wanted.map((w) =>
        // A template item without its template id always fails, so it is never cached.
        w.item.kind === 'template' && !w.item.templateId
          ? []
          : visualKeysOf(w.record.cacheKey, w.item),
      ),
      (keys) => repos.visuals.bulkGet(keys),
    )
    const visualsOf = new Map<string, (VisualRecord | undefined)[]>()
    wanted.forEach((w, i) =>
      visualsOf.set(w.section.sectionId, [
        ...(visualsOf.get(w.section.sectionId) ?? []),
        visuals[i],
      ]),
    )
    const out = new Map<string, SectionCacheStatus>()
    for (const id of ids) {
      const section = resolved.get(id)
      const record = section && planOf.get(section.sectionId)
      if (!section || !record) {
        out.set(id, {
          state: 'missing',
          ...(section && { sectionId: section.sectionId }),
          visuals: [],
        })
        continue
      }
      const hits = visualsOf.get(section.sectionId) ?? []
      const found = hits.filter((v): v is VisualRecord => !!v)
      out.set(id, {
        state: !hits.length
          ? 'no-visual'
          : found.length === hits.length
          ? 'cached'
          : 'partial',
        sectionId: section.sectionId,
        plan: record,
        visuals: found,
      })
    }
    return out
  }

  /**
   * ADR 0065: for each of `items`, the newest of `candidates` made from `plan`: at or after it, and
   * before any later plan of the section. Copies marked `stale`; undefined when there are none.
   */
  function staleFallback(
    plan: PlanRecord,
    items: readonly PlanItem[],
    plans: readonly PlanRecord[],
    candidates: readonly VisualRecord[],
  ): StaleFallback | undefined {
    const later = plans.filter(
      (p) => p.cacheKey !== plan.cacheKey && p.createdAt > plan.createdAt,
    )
    const records = items.flatMap((item) => {
      let best: VisualRecord | undefined
      for (const r of candidates)
        if (
          r.planItemId === item.planItemId &&
          r.createdAt >= plan.createdAt &&
          !later.some((p) => p.createdAt <= r.createdAt) &&
          (!best || r.createdAt > best.createdAt)
        )
          best = r
      return best ? [{ ...best, stale: true }] : []
    })
    return records.length ? { plan, records } : undefined
  }

  type Listener = (p: never) => void
  /** The shared core of a section job (ADR 0057): one run of the steps, held by one or more handles. */
  class Job {
    sectionId: string
    cancelled = false
    readonly controller = new AbortController()
    /** Every event so far, replayed to handles that join late. */
    readonly history: { type: SectionJobEvent; payload: unknown }[] = []
    /** Handles that receive this job's events. */
    readonly holders = new Set<Handle>()
    /** Started for a whole-book run: skips `sectionSlots`. */
    readonly background: boolean
    /** A plain request others may join (no force, instruction, kind override, item or selection). */
    readonly joinable: boolean
    /** Settles once no reader holds it any more, so it gives back its section slot. */
    readonly demoted: Promise<void>
    demote!: () => void

    constructor(sectionId: string, background: boolean, joinable: boolean) {
      this.sectionId = sectionId
      this.background = background
      this.joinable = joinable
      this.demoted = new Promise((r) => (this.demote = r))
      bySignal.set(this.controller.signal, this)
    }
    /** A reader still holds it, so its calls are foreground. */
    get foregroundHeld() {
      for (const h of this.holders)
        if (!h.background && !h.cancelled) return true
      return false
    }
    emit<E extends SectionJobEvent>(event: E, payload: SectionJobEvents[E]) {
      if (this.cancelled && event !== 'done') return
      this.history.push({ type: event, payload })
      for (const h of [...this.holders]) h.deliver()
    }
    cancel() {
      if (this.cancelled) return
      this.cancelled = true
      this.controller.abort()
    }
  }

  /** One requester's hold on a core job (ADR 0057). `cancel()` releases it; the last holder's cancel aborts the job. */
  class Handle implements SectionJob {
    cancelled = false
    readonly finished: Promise<void>
    private resolveFinished!: () => void
    private readonly listeners = new Map<SectionJobEvent, Set<Listener>>()
    private cursor = 0
    private ready = false
    private ended = false
    private readonly core: Job
    readonly background: boolean

    constructor(core: Job, background: boolean) {
      this.core = core
      this.background = background
      this.finished = new Promise((r) => (this.resolveFinished = r))
      core.holders.add(this)
      // Callers subscribe right after the request returns; then the whole history plays in order, then live events.
      queueMicrotask(() => {
        this.ready = true
        this.deliver()
      })
    }
    /** Read through: merge resolution changes the core's section id. */
    get sectionId() {
      return this.core.sectionId
    }
    on<E extends SectionJobEvent>(
      event: E,
      cb: (payload: SectionJobEvents[E]) => void,
    ) {
      const set = this.listeners.get(event) ?? new Set()
      set.add(cb as Listener)
      this.listeners.set(event, set)
      return () => void set.delete(cb as Listener)
    }
    /** Sends the core's events this handle has not seen yet, from a single cursor. */
    deliver() {
      if (!this.ready || !this.core.holders.has(this)) return
      const { history } = this.core
      while (!this.ended && this.cursor < history.length) {
        const { type, payload } = history[this.cursor++]!
        if (type === 'done') this.end(payload as SectionJobEvents['done'])
        else if (!this.cancelled) this.fire(type, payload)
      }
    }
    private fire(type: SectionJobEvent, payload: unknown) {
      for (const cb of this.listeners.get(type) ?? [])
        (cb as (p: unknown) => void)(payload)
    }
    private end(payload: SectionJobEvents['done']) {
      if (this.ended) return
      this.ended = true
      this.fire('done', payload)
      this.resolveFinished()
    }
    cancel() {
      if (this.cancelled) return
      this.cancelled = true
      if (this.ended) return
      const { core } = this
      let others = false
      for (const h of core.holders)
        if (h !== this && !h.cancelled) others = true
      // The last holder aborts the job; its own `done` then reaches this handle.
      if (!others) return core.cancel()
      // Otherwise only this hold ends; the job runs on for the others, maybe now as background.
      core.holders.delete(this)
      queueMicrotask(() => this.end({ cancelled: true }))
      if (!core.foregroundHeld) core.demote()
      // Its queued calls may now be background, which can have free slots.
      limiter.poke()
    }
  }

  function start(
    sectionId: string,
    opts: RequestOptions,
    selection: boolean,
    resolveSection: (job: Job) => Promise<{
      section: SectionNode
      synthetic?: Block[]
      indexId: string
    }>,
  ): SectionJob {
    if (opts.instruction && opts.instruction.length > MAX_INSTRUCTION_CHARS)
      throw new Error(
        `instruction is longer than ${MAX_INSTRUCTION_CHARS} characters`,
      )
    const background = !!opts.background
    const joinable =
      !selection &&
      !opts.force &&
      !opts.instruction &&
      !opts.kindOverride &&
      !opts.planItemId
    const flags = flagsNow()
    const key = JSON.stringify([sectionId, kindsKey(flags)])
    const existing = joinable ? inflight.get(key) : undefined
    // Navigating releases the reader's holds on other sections; a whole-book run's holds stay (ADR 0057).
    if (!opts.keepOthers && !background)
      for (const other of [...jobs])
        if (other.sectionId !== sectionId && other !== existing)
          for (const h of [...other.holders]) if (!h.background) h.cancel()
    if (existing?.joinable && !existing.cancelled) {
      const handle = new Handle(existing, background)
      limiter.poke() // a reader joining promotes the job's queued calls
      return handle
    }
    const job = new Job(sectionId, background, joinable)
    jobs.add(job)
    if (joinable) inflight.set(key, job)
    const handle = new Handle(job, background)
    const run = async () =>
      job.cancelled
        ? undefined
        : runJob(job, opts, await resolveSection(job), flags)
    /** A reader's job holds a section slot until it ends, or until only a whole-book run holds it (ADR 0057). */
    const slotted = () =>
      new Promise<void>((resolve, reject) => {
        void sectionSlots.run(() => {
          const p = run()
          p.then(resolve, reject)
          return Promise.race([p, job.demoted]).catch(() => undefined)
        })
      })
    // Start on a later tick so the caller can subscribe first.
    void Promise.resolve()
      .then(() => (job.background ? run() : slotted()))
      .catch((e: unknown) => {
        if (!(e instanceof LlmError && e.code === 'aborted'))
          job.emit('error', {
            code: e instanceof LlmError ? e.code : 'internal',
            message: (e as Error)?.message ?? String(e),
            ...retryAfter(e),
          })
      })
      .finally(() => {
        jobs.delete(job)
        if (inflight.get(key) === job) inflight.delete(key)
        job.emit('done', { cancelled: job.cancelled })
      })
    return handle
  }

  async function runJob(
    job: Job,
    opts: RequestOptions,
    target: { section: SectionNode; synthetic?: Block[]; indexId: string },
    flags: Flags,
  ) {
    const { section } = target
    const signal = job.controller.signal

    // §15 step 2: the concept index, waited for up to 20 s. ADR 0060: only before a step that packs
    // context for a model call (planning, or an item that misses the cache), once per job, so a cached
    // section is served at once. Resolves to `partialContext`.
    let indexWait: Promise<boolean> | undefined
    const waitForIndex = () =>
      (indexWait ??= (async () => {
        if (await repos.sectionIndex.get(target.indexId)) return false
        if (fastIllustrations(flags) || !deps.concepts) return true
        let timer: ReturnType<typeof setTimeout> | undefined
        let onAbort: (() => void) | undefined
        const timeout = new Promise<boolean>(
          (r) =>
            (timer = setTimeout(
              () => r(false),
              deps.indexWaitMs ?? INDEX_WAIT_MS,
            )),
        )
        // ADR 0064: a cancelled job stops waiting at once, so it never holds its section slot for the wait.
        const aborted = new Promise<boolean>((r) => {
          onAbort = () => r(false)
          if (signal.aborted) onAbort()
          else signal.addEventListener('abort', onAbort, { once: true })
        })
        const indexed = await Promise.race([
          deps.concepts.indexNow(target.indexId).catch(() => false),
          timeout,
          aborted,
        ])
        clearTimeout(timer)
        signal.removeEventListener('abort', onAbort!)
        return !indexed
      })())

    const synthetic = target.synthetic && { section, blocks: target.synthetic }
    const repo = { ...repos, ...(deps.lexical && { lexical: deps.lexical }) }

    // §15 step 3: plan. The enabled flag-gated kinds enter the key, so toggling a flag re-plans.
    const enabled = VisualKind.options.filter((k) => kindEnabled(k, flags))
    const kinds = kindsKey(flags)
    const planKeys = planKeysOf(section, kinds)
    let record = opts.force
      ? undefined
      : (await firstHits([planKeys], (keys) => repos.plans.bulkGet(keys)))[0]
    const fromCache = !!record
    let inline: InlineDiagram | undefined
    if (!record) {
      const partialContext = await waitForIndex()
      if (job.cancelled) return
      const packed = await packContext({
        role: 'planner',
        sectionId: section.sectionId,
        budgetTokens: deps.prompts.get('planner').budgetTokens,
        repo,
        ...(synthetic && { synthetic }),
      })
      const available = enabled.flatMap((k) =>
        k === 'template' && deps.templates
          ? deps.templates.listTemplates().map((t) => `template:${t.id}`)
          : [k],
      )
      const parts = [
        packed.body,
        `<available_kinds>${escapeText(
          available.join(', '),
        )}</available_kinds>`,
      ]
      // Existing concept models the planner may extend (§13), only when the flag is on.
      const models = flags.conceptModels
        ? (await repos.conceptModels.listByBook(section.bookId)).sort((a, b) =>
            a.conceptModelId < b.conceptModelId ? -1 : 1,
          )
        : []
      if (models.length)
        parts.push(
          [
            '<concept_models>',
            ...models.map(
              (m) =>
                `  <concept_model${attrs([
                  ['id', m.conceptModelId],
                  ['concept', m.conceptId],
                  ['kind', m.kind],
                ])}/>`,
            ),
            '</concept_models>',
          ].join('\n'),
        )
      if (opts.force)
        parts.push(
          '<force>The reader asked for a visual of this section. Set needsVisual to true unless nothing in it can be drawn from the text.</force>',
        )
      const body = parts.join('\n')
      const options = {
        signal,
        bookId: section.bookId,
        sectionId: section.sectionId,
      }
      const standard = () =>
        llm.call('planner', { prefix: packed.prefix, body }, options)
      const combined =
        fastIllustrations(flags) &&
        !opts.instruction &&
        !opts.kindOverride &&
        !opts.planItemId
      const res = combined
        ? await llm
            .call(
              'planner',
              // Keep format instructions stable across chapters and separate
              // from untrusted section text. Only the body changes on a cold book.
              { prefix: `${DIAGRAM_REQUEST}\n${packed.prefix}`, body },
              { ...options, schemaName: 'IllustratedPlan' },
            )
            .catch((e: unknown) => {
              if (
                !signal.aborted &&
                e instanceof LlmError &&
                e.code === 'schema'
              )
                return standard()
              throw e
            })
        : await standard()
      const { diagram, ...fields }: SchemaOutput<'IllustratedPlan'> = res.data
      const plan: VisualPlan = { ...fields, sectionId: section.sectionId }
      const first = plan.items[0]
      if (
        combined &&
        diagram &&
        first &&
        ('source' in diagram ? 'graph' : diagram.type) === first.kind
      )
        inline = {
          diagram,
          blockIds: packed.usedBlockIds,
          itemId: first.planItemId,
        }
      record = {
        cacheKey: await planKey({
          bookId: section.bookId,
          sectionId: section.sectionId,
          contentHash: section.contentHash,
          contextVersion: CONTEXT_VERSION,
          planner: {
            promptVersion: res.promptVersion,
            model: res.model,
            effort: res.effort,
          },
          kinds,
        }),
        bookId: section.bookId,
        sectionId: section.sectionId,
        plan,
        partialContext,
        model: res.model,
        effort: res.effort,
        promptVersion: res.promptVersion,
        usageTokens: tokensOf(res),
        createdAt: now(),
        stale: false,
      }
      await repos.plans.put(record)
    }
    if (job.cancelled) return
    const plan = record.plan
    const items = plan.items
      .filter((i) => !opts.planItemId || i.planItemId === opts.planItemId)
      .map((i) => (opts.kindOverride ? overrideKind(i, opts.kindOverride) : i))
      .filter((i) => kindEnabled(i.kind, flags))
      .sort((a, b) => a.priority - b.priority)
    job.emit('plan', {
      plan: { ...plan, items },
      record,
      partialContext: record.partialContext,
      fromCache,
    })
    if (!plan.needsVisual) {
      job.emit('no-visual', { reason: plan.reason })
      return
    }
    const off = [
      ...new Set(
        plan.items.flatMap((i) =>
          kindEnabled(i.kind, flags) ? [] : [KIND_FLAG[i.kind]!],
        ),
      ),
    ]
    if (!items.length) {
      job.emit('no-visual', {
        reason: off.length
          ? `The planned visuals need features that are turned off: ${off.join(
              ', ',
            )}. Turn them on in Illustrate settings.`
          : 'The plan has no visual to draw for this section.',
      })
      return
    }

    // §15 step 5 as amended by ADR 0054: every item starts at once (the global request limiter still
    // caps calls in flight, FIFO in priority order). Items that patch the same concept model run one
    // after another, so neither reads the model while the other is writing it.
    const runOne = async (item: PlanItem) => {
      if (job.cancelled) return
      try {
        await runItem(
          job,
          item,
          record,
          section,
          synthetic,
          opts,
          flags,
          waitForIndex,
          inline?.itemId === item.planItemId ? inline : undefined,
        )
      } catch (e) {
        if (e instanceof LlmError && e.code === 'aborted') return
        const f =
          e instanceof ItemFailure
            ? e
            : new ItemFailure(
                e instanceof LlmError ? e.code : 'internal',
                (e as Error)?.message ?? String(e),
              )
        job.emit('item-failed', {
          planItemId: item.planItemId,
          code: f.code,
          message: f.message,
          ...(f.report && { report: f.report }),
          ...retryAfter(e),
        })
      }
    }
    for (const i of items)
      job.emit('item-progress', { planItemId: i.planItemId, stage: 'queued' })
    const chains = new Map<string, Promise<void>>()
    await Promise.all(
      items.map((i) => {
        const model = i.conceptModelId ?? i.newConceptModel
        if (!model) return runOne(i)
        const run = (chains.get(model) ?? Promise.resolve()).then(() =>
          runOne(i),
        )
        chains.set(model, run)
        return run
      }),
    )
  }

  async function runItem(
    job: Job,
    item: PlanItem,
    plan: PlanRecord,
    section: SectionNode,
    synthetic: { section: SectionNode; blocks: Block[] } | undefined,
    opts: RequestOptions,
    flags: Flags,
    waitForIndex: () => Promise<boolean>,
    inline?: InlineDiagram,
  ) {
    const progress = (stage: ItemStage) =>
      job.emit('item-progress', { planItemId: item.planItemId, stage })
    /** Called before every further step: a cancelled job starts no new call. */
    const stopIfCancelled = () => {
      if (job.cancelled) throw new LlmError('aborted', 'job cancelled')
    }
    if (item.kind === 'template' && !item.templateId)
      throw new ItemFailure(
        'needs-template',
        'a template item needs a templateId',
      )
    const role = roleForKind(item.kind)
    const instruction = opts.instruction?.trim() || undefined
    const keys = visualKeysOf(plan.cacheKey, item, instruction)
    const hit = await firstHit(keys, (k) => repos.visuals.get(k))
    if (hit) {
      progress('cached')
      job.emit('item-ready', {
        planItemId: item.planItemId,
        record: hit,
        fromCache: true,
      })
      return
    }

    await waitForIndex()
    stopIfCancelled()
    const repo = { ...repos, ...(deps.lexical && { lexical: deps.lexical }) }
    let packed = await packContext({
      role,
      sectionId: section.sectionId,
      planItem: item,
      budgetTokens: deps.prompts.get(role).budgetTokens,
      repo,
      ...(synthetic && { synthetic }),
    })
    const blocks = new Map(
      (await repos.blocks.bulkGet(packed.usedBlockIds)).flatMap((b) =>
        b ? [[b.blockId, b] as const] : [],
      ),
    )
    if (synthetic) for (const b of synthetic.blocks) blocks.set(b.blockId, b)
    const extra = [
      item.kind === 'template' && item.templateId
        ? templateBlock(item.templateId)
        : '',
      instruction
        ? `<user_instruction>${escapeText(instruction)}</user_instruction>`
        : '',
    ].filter(Boolean)
    let ctx = {
      prefix: packed.prefix,
      body: [packed.body, ...extra].join('\n'),
    }
    const callOpts = {
      bookId: section.bookId,
      sectionId: section.sectionId,
      signal: job.controller.signal,
    }
    let aliases: ReturnType<typeof aliasMap> | undefined
    const validationContext = async (): Promise<ValidationContext> => ({
      blocks,
      ground,
      ...(deps.templates && { templates: deps.templates }),
      aliases: await (aliases ??= aliasMap(section.bookId)),
    })

    let ir: unknown = null
    let report: ValidationReport = emptyReport()
    let kind: VisualKind = item.kind
    let usage = 0
    const promptVersions: Record<string, string> = {}
    const models: Record<string, string> = {}
    const note = (r: RoleName, res: LlmResult<unknown>) => {
      promptVersions[r] = res.promptVersion
      models[r] = `${res.model}@${res.effort}`
      usage += tokensOf(res)
    }
    let traceKeyOut: string | undefined
    let routeItem = item
    let simulatedReason: string | undefined
    // The run whose key stores the record: the requested route (ADR 0060), the primary until an attempt answers.
    let storeRun = expectedRuns(role)[0]!

    if (item.kind === 'trace') {
      progress('tracing')
      const t = await traceRoute(
        item,
        packed,
        callOpts,
        note,
        job.controller.signal,
        flags,
      )
      storeRun = t.run
      if ('traceKey' in t) {
        traceKeyOut = t.traceKey
        ;({ ir, report } = { ir: null, report: emptyReport() })
      } else {
        routeItem = t.item
        kind = routeItem.kind
        simulatedReason = t.reason
        const fallbackRole = roleForKind(kind)
        packed = await packContext({
          role: fallbackRole,
          sectionId: section.sectionId,
          planItem: routeItem,
          budgetTokens: deps.prompts.get(fallbackRole).budgetTokens,
          repo,
          ...(synthetic && { synthetic }),
        })
        blocks.clear()
        for (const b of await repos.blocks.bulkGet(packed.usedBlockIds))
          if (b) blocks.set(b.blockId, b)
        if (synthetic)
          for (const b of synthetic.blocks) blocks.set(b.blockId, b)
        ctx = {
          prefix: packed.prefix,
          body: [
            packed.body,
            routeItem.templateId ? templateBlock(routeItem.templateId) : '',
            `<trace_fallback mode="simulated">${escapeText(
              t.reason,
            )}</trace_fallback>`,
            instruction
              ? `<user_instruction>${escapeText(
                  instruction,
                )}</user_instruction>`
              : '',
          ]
            .filter(Boolean)
            .join('\n'),
        }
      }
    }
    if (
      !traceKeyOut &&
      flags.conceptModels &&
      (routeItem.conceptModelId || routeItem.newConceptModel)
    ) {
      progress('patching')
      const key = `${conceptModelIdOf(item)}|${section.sectionId}`
      catchUp.set(key, (n) =>
        job.emit('item-progress', {
          planItemId: item.planItemId,
          stage: 'catching-up',
          sections: n,
        }),
      )
      const out = await conceptModels({
        planItem: item,
        section,
        context: packed,
        llm,
      }).finally(() => catchUp.delete(key))
      ;({ ir, report, kind } = out)
      Object.assign(promptVersions, out.promptVersions)
      Object.assign(models, out.models)
      usage += out.usageTokens
    } else if (!traceKeyOut) {
      const { role: exRole, schema } =
        EXTRACTOR[routeItem.kind as Exclude<VisualKind, 'trace'>]
      const attempt = async (feedback: string, escalate: boolean) => {
        const body = feedback ? `${ctx.body}\n${feedback}` : ctx.body
        try {
          const res = await llm.call(
            exRole,
            { prefix: ctx.prefix, body },
            {
              ...callOpts,
              schemaName: schema as never,
              ...(routeItem.kind === 'template' &&
                routeItem.templateId && { templateId: routeItem.templateId }),
              ...(escalate && { escalate }),
            },
          )
          note(exRole, res)
          // ADR 0060: the key is the requested route's run; `models` keeps the escalated run.
          if (item.kind !== 'trace' && !escalate)
            storeRun = {
              promptVersion: res.promptVersion,
              model: res.model,
              effort: res.effort,
            }
          const vctx = await validationContext()
          return schema === 'GraphSource'
            ? validateGraphSource(res.data, vctx, validate)
            : validate(routeItem.kind, res.data, vctx)
        } catch (e) {
          // An L1 schema failure is treated like an unusable extraction: retried, then escalated.
          if (e instanceof LlmError && e.code === 'schema') {
            const r = emptyReport()
            return {
              ir: undefined,
              report: {
                ...r,
                ok: false,
                issues: [
                  {
                    layer: 'schema' as const,
                    severity: 'error' as const,
                    code: 'schema',
                    message: e.message,
                  },
                ],
              },
            }
          }
          throw e
        }
      }
      // Any remaining error (e.g. a duplicate label) is worth one retry with the report, not only heavy drops.
      const unusable = (r: ValidationReport, out: unknown) =>
        out === undefined || needsReextract(r) || !r.ok
      progress('extracting')
      // Inline output is only a candidate. Ground against the intersection of both
      // contexts so a larger extractor budget cannot introduce unseen evidence.
      let candidate: ValidationResult | undefined
      if (inline) {
        const allowed = new Set(inline.blockIds)
        const context = {
          ...(await validationContext()),
          blocks: new Map([...blocks].filter(([id]) => allowed.has(id))),
        }
        candidate =
          schema === 'GraphSource'
            ? validateGraphSource(inline.diagram, context, validate)
            : validate(routeItem.kind, inline.diagram, context)
      }
      let v: ValidationResult
      if (candidate && !unusable(candidate.report, candidate.ir)) {
        v = candidate
        // Usage was accounted for once on the plan.
        promptVersions.planner = plan.promptVersion
        models.planner = `${plan.model}@${plan.effort}`
      } else {
        stopIfCancelled()
        v = await attempt('', false)
      }
      let retried = false
      let escalated = false
      if (unusable(v.report, v.ir)) {
        stopIfCancelled()
        progress('retrying')
        retried = true
        v = await attempt(reportBlock(v.report), false)
        if (
          unusable(v.report, v.ir) &&
          (ROLES[exRole] as RoleSpec).escalationTier
        ) {
          stopIfCancelled()
          progress('escalating')
          escalated = true
          v = await attempt(reportBlock(v.report), true)
        }
      }
      report = { ...v.report, retried, escalated }
      if (unusable(report, v.ir) || !report.ok)
        throw new ItemFailure(
          'validation',
          'the extracted IR failed validation',
          report,
        )
      ir = v.ir
    }
    if (simulatedReason)
      report = {
        ...report,
        issues: [
          ...report.issues,
          {
            layer: 'structure',
            severity: 'warning',
            code: 'trace-simulated',
            message: simulatedReason,
          },
        ],
      }

    const cacheKey = await visualKey({
      planKey: plan.cacheKey,
      planItem: item,
      extractor: storeRun,
      compilerVersion: COMPILER_VERSION,
      ...(instruction && { instruction }),
    })
    const willAnimate =
      routeItem.animate && flags.animations && kind !== 'trace'
    // §15 step 7: animate when asked and enabled.
    let animation: AnimationIR | undefined
    if (willAnimate && fastIllustrations(flags) && !job.cancelled) {
      const local = localStoryboard(kind, ir, item.planItemId)
      if (
        local &&
        !deps
          .validateAnimation?.(ir, local, { blocks })
          .some((i) => i.severity === 'error')
      )
        animation = local
    }
    const review = deps.review
    if (((willAnimate && !animation) || review) && !job.cancelled)
      job.emit('item-preview', {
        planItemId: item.planItemId,
        record: {
          cacheKey,
          bookId: section.bookId,
          sectionId: section.sectionId,
          planItemId: item.planItemId,
          kind,
          ir,
          spec: null,
          ...(traceKeyOut && { traceKey: traceKeyOut }),
          validation: report,
          promptVersions: { ...promptVersions },
          models: { ...models },
          usageTokens: usage,
          createdAt: now(),
          stale: false,
          ...(instruction && { instruction }),
        },
      })

    if (willAnimate && !animation) {
      stopIfCancelled()
      progress('animating')
      try {
        const res = await llm.call(
          'animator',
          {
            prefix: ctx.prefix,
            body: `${ctx.body}\n<ir>${escapeText(
              JSON.stringify(ir),
            )}</ir>${animatorTargets(ir)}`,
          },
          callOpts,
        )
        note('animator', res)
        let candidate = res.data
        let issues = deps.validateAnimation?.(ir, candidate, { blocks }) ?? []
        if (issues.some((issue) => issue.severity === 'error')) {
          // §11: exactly one repair, charged/logged through the same request limiter. Revalidation
          // uses the same block whitelist; a repair never gains evidence from later book sections.
          stopIfCancelled()
          progress('retrying')
          try {
            const fixed = await llm.call(
              'repair',
              {
                prefix: ctx.prefix,
                body: `${ctx.body}\n<ir>${escapeText(
                  JSON.stringify(ir),
                )}</ir>\n<animation>${escapeText(
                  JSON.stringify(candidate),
                )}</animation>\n<animation_issues>${escapeText(
                  JSON.stringify(issues),
                )}</animation_issues>`,
              },
              { ...callOpts, schemaName: 'AnimationIR' },
            )
            note('repair', fixed)
            candidate = fixed.data
            issues = deps.validateAnimation?.(ir, candidate, { blocks }) ?? []
          } catch (error) {
            if (
              error instanceof LlmError &&
              (error.code === 'aborted' || error.code === 'plan-limit')
            )
              throw error
            issues = [
              ...issues,
              {
                layer: 'animation',
                severity: 'error',
                code: 'animation-repair-failed',
                message: (error as Error).message,
              },
            ]
          }
        }
        if (issues.some((i) => i.severity === 'error'))
          report = {
            ...report,
            issues: [
              ...report.issues,
              ...issues.map((i) => ({ ...i, severity: 'warning' as const })),
            ],
          }
        else animation = candidate
      } catch (e) {
        if (
          e instanceof LlmError &&
          (e.code === 'aborted' || e.code === 'plan-limit')
        )
          throw e
        report = {
          ...report,
          issues: [
            ...report.issues,
            {
              layer: 'animation',
              severity: 'warning',
              code: 'animation-failed',
              message: (e as Error).message,
            },
          ],
        }
      }
      const fallbackGraph = !animation ? GraphIR.safeParse(ir) : undefined
      if (fallbackGraph?.success) {
        stopIfCancelled()
        try {
          const candidate = defaultStoryboard(
            fallbackGraph.data,
            item.planItemId,
          )
          const issues = candidate
            ? deps.validateAnimation?.(ir, candidate, { blocks }) ?? []
            : []
          stopIfCancelled()
          if (candidate && !issues.some((i) => i.severity === 'error')) {
            animation = candidate
            report = {
              ...report,
              issues: [
                ...report.issues,
                {
                  layer: 'animation',
                  severity: 'warning',
                  code: 'animation-fallback',
                  message:
                    'Animator output was unusable; showed the graph in flow order instead.',
                },
              ],
            }
          }
        } catch (error) {
          if (
            error instanceof LlmError &&
            (error.code === 'aborted' || error.code === 'plan-limit')
          )
            throw error
          // The fallback is best effort: keep the static visual and original animation warnings.
        }
      }
    }

    progress('storing')
    let record: VisualRecord = {
      cacheKey,
      bookId: section.bookId,
      sectionId: section.sectionId,
      planItemId: item.planItemId,
      kind,
      ir,
      spec: null,
      ...(animation && { animation }),
      ...(traceKeyOut && { traceKey: traceKeyOut }),
      validation: report,
      promptVersions,
      models,
      usageTokens: usage,
      createdAt: now(),
      stale: false,
      ...(instruction && { instruction }),
    }
    if (review) {
      progress('critic')
      const unreviewed = record
      record = await review(record, {
        context: ctx,
        validation: await validationContext(),
        planItem: routeItem,
        signal: job.controller.signal,
      }).catch(() => unreviewed)
    }
    await repos.visuals.put(record)
    job.emit('item-ready', {
      planItemId: item.planItemId,
      record,
      fromCache: false,
    })
  }

  async function traceRoute(
    item: PlanItem,
    packed: PackedContext,
    callOpts: { bookId: string; sectionId: string; signal: AbortSignal },
    note: (r: RoleName, res: LlmResult<unknown>) => void,
    signal: AbortSignal,
    flags: Flags,
  ) {
    if (!deps.traceRunner)
      throw new ItemFailure('unavailable', 'no trace runner')
    const code = item.codeBlockId
      ? await repos.blocks.get(item.codeBlockId)
      : undefined
    if (!code)
      throw new ItemFailure(
        'missing-code-block',
        `code block ${item.codeBlockId} not found`,
      )
    if (!packed.usedBlockIds.includes(code.blockId))
      throw new ItemFailure(
        'trace-code-outside-context',
        `code block ${code.blockId} is not permitted by this section's context`,
      )
    if (code.kind !== 'code')
      throw new ItemFailure(
        'trace-not-code',
        `block ${code.blockId} is not a code listing`,
      )
    const source = code.code?.source ?? code.text
    const body = `${packed.body}\n<trace_source${attrs([
      ['block_id', code.blockId],
      ['lang', code.code?.langHint],
    ])}>${escapeText(source)}</trace_source>`
    const tracerVersion = deps.tracerVersion ?? 1
    const existing = await firstHit(
      expectedRuns('translator').map((translator) =>
        traceKey({ codeSource: source, translator, tracerVersion }),
      ),
      (k) => repos.traces.get(k),
    )
    if (existing)
      return {
        traceKey: existing.cacheKey,
        run: {
          promptVersion: existing.promptVersions.translator!,
          model: existing.models.translator!,
          effort: existing.efforts.translator!,
        },
      }
    const res = await llm.call(
      'translator',
      { prefix: packed.prefix, body },
      callOpts,
    )
    const promptVersions: Record<string, string> = {}
    const models: Record<string, string> = {}
    const efforts: Record<string, LlmResult<unknown>['effort']> = {}
    const account = (role: RoleName, result: LlmResult<unknown>) => {
      note(role, result)
      promptVersions[role] = result.promptVersion
      models[role] = result.model
      efforts[role] = result.effort
    }
    account('translator', res)
    const used = {
      promptVersion: res.promptVersion,
      model: res.model,
      effort: res.effort,
    }
    let translation = Translation.parse(res.data)
    let repairs = 0
    const fallbackItem = (
      route: 'timeline' | 'none' | 'simulated-template',
      reason: string,
    ) => {
      if (signal.aborted) throw new LlmError('aborted', 'trace job cancelled')
      if (route === 'none') throw new ItemFailure('trace-unsupported', reason)
      if (route === 'timeline')
        return {
          run: used,
          reason,
          item: { ...overrideKind(item, 'timeline'), animate: false },
        }
      const templateId = translation.vizHints[0]?.template
      if (!flags.templates || !flags.animations || !templateId)
        throw new ItemFailure(
          'trace-fallback-unavailable',
          `${reason} Simulated walkthrough needs templates, animations and a translator template hint.`,
        )
      return {
        run: used,
        reason,
        item: { ...overrideKind(item, 'template'), templateId, animate: true },
      }
    }
    let scenarios
    for (;;) {
      if (signal.aborted) throw new LlmError('aborted', 'trace job cancelled')
      if (!translation.traceable) {
        const reason =
          translation.reason ??
          'The code cannot be executed by the trace worker.'
        return fallbackItem(
          /concurr|thread|goroutine|async|parallel|distributed/i.test(reason)
            ? 'timeline'
            : 'none',
          reason,
        )
      }
      try {
        scenarios = await deps.traceRunner.runTrace(
          { codeBlockId: code.blockId, translation },
          { signal },
        )
        break
      } catch (error) {
        if (signal.aborted) throw new LlmError('aborted', 'trace job cancelled')
        // W7's structural error seam avoids any runtime dependency on the worker package.
        const failure = error as {
          code?: string
          route?: string
          reason?: string
          translation?: unknown
          repairs?: number
        }
        if (
          failure?.code !== 'trace-fallback' ||
          !['timeline', 'none', 'simulated-template'].includes(
            failure.route ?? '',
          ) ||
          typeof failure.reason !== 'string'
        )
          throw error
        const parsed = Translation.safeParse(failure.translation)
        if (!parsed.success) throw error
        translation = parsed.data
        repairs = Math.max(
          repairs,
          Number.isInteger(failure.repairs) ? failure.repairs! : 0,
        )
        if (failure.route !== 'simulated-template' || repairs >= 2)
          return fallbackItem(
            failure.route as 'timeline' | 'none' | 'simulated-template',
            failure.reason,
          )
        const fixed = await llm.call(
          'trace-fixer',
          {
            prefix: packed.prefix,
            body: `${body}\n<translation>${escapeText(
              JSON.stringify(translation),
            )}</translation>\n<trace_error attempt="${
              repairs + 1
            }">${escapeText(failure.reason)}</trace_error>`,
          },
          { ...callOpts, signal },
        )
        account('trace-fixer', fixed)
        translation = Translation.parse(fixed.data)
        repairs++
      }
    }
    if (!scenarios.length || scenarios.some((s) => s.trace.error))
      throw new ItemFailure(
        'trace-execution',
        'The runner returned no successful execution scenarios.',
      )
    const key = await traceKey({
      codeSource: source,
      translator: used,
      tracerVersion,
    })
    await repos.traces.put({
      cacheKey: key,
      bookId: callOpts.bookId,
      codeBlockId: code.blockId,
      translation,
      scenarios,
      mode: 'executed',
      promptVersions,
      models,
      efforts,
      createdAt: now(),
      stale: false,
    })
    return { traceKey: key, run: used }
  }

  /** Canonical name → aliases for the relevance check; read per call because the concept pass may still be running. */
  async function aliasMap(bookId: string) {
    return new Map(
      (await repos.concepts.listByBook(bookId)).map((c) => [
        c.canonical,
        c.aliases,
      ]),
    )
  }

  /** `<targets>` and `<supported_actions>` in the tags of docs/prompts/animator.md; empty when they cannot be resolved (e.g. no template registry), leaving it to animation validation. */
  function animatorTargets(ir: unknown): string {
    try {
      const { targets, supportedActions } = animationTargets(
        ir as IR,
        deps.templates ? { templates: deps.templates } : {},
      )
      return `<targets>${escapeText(
        targets.join(', '),
      )}</targets><supported_actions>${escapeText(
        supportedActions.join(','),
      )}</supported_actions>`
    } catch {
      return ''
    }
  }

  function templateBlock(id: NonNullable<PlanItem['templateId']>): string {
    const t = deps.templates?.getTemplate(id)
    if (!t) return `<template${attrs([['id', id]])}/>`
    return [
      `<template${attrs([['id', id]])}>`,
      `<description>${escapeText(t.description)}</description>`,
      `<when_to_use>${escapeText(t.whenToUse)}</when_to_use>`,
      `<example>${escapeText(JSON.stringify(t.example))}</example>`,
      '</template>',
    ].join('\n')
  }

  return {
    sectionCacheStatus,

    async cachedSection(sectionId, opts = {}) {
      const status = (await sectionCacheStatus([sectionId])).get(sectionId)!
      const record = status.plan
      if (!record) {
        if (!opts.stale || !status.sectionId) return { status, records: [] }
        // ADR 0065: the newest older plan, with nothing else of the section mixed in. A failing
        // fallback read only loses the fallback.
        try {
          const section = await repos.sections.get(status.sectionId)
          if (!section) return { status, records: [] }
          const [plans, all] = await Promise.all([
            repos.plans.listBySection(section.bookId, section.sectionId),
            repos.visuals.listBySection(section.bookId, section.sectionId),
          ])
          const newest = plans.reduce<PlanRecord | undefined>(
            (a, p) => (!a || p.createdAt > a.createdAt ? p : a),
            undefined,
          )
          const flags = flagsNow()
          const items =
            newest?.plan.items.filter((i) => kindEnabled(i.kind, flags)) ?? []
          const fallback =
            newest?.plan.needsVisual && staleFallback(newest, items, plans, all)
          return { status, records: [], ...(fallback && { stale: fallback }) }
        } catch {
          return { status, records: [] }
        }
      }
      const all = await repos.visuals.listBySection(
        record.bookId,
        record.sectionId,
      )
      // A record is current when its key is one a request for its plan item would look up: the plain
      // request, or a kind override to any kind (a fallback can store another kind than the override
      // asked for), with the record's instruction. Key sets are shared per item and instruction.
      const keySets = new Map<string, Promise<Set<string>>>()
      const keysFor = (item: PlanItem, instruction: string | undefined) => {
        const id = JSON.stringify([item.planItemId, instruction ?? null])
        let keys = keySets.get(id)
        if (!keys) {
          const candidates = [
            item,
            ...VisualKind.options
              .filter((k) => k !== item.kind)
              .map((k) => overrideKind(item, k)),
          ]
          keys = Promise.all(
            candidates.flatMap((c) =>
              visualKeysOf(record.cacheKey, c, instruction),
            ),
          ).then((list) => new Set(list))
          keySets.set(id, keys)
        }
        return keys
      }
      const current = await Promise.all(
        all.map(async (r) => {
          const item = record.plan.items.find(
            (i) => i.planItemId === r.planItemId,
          )
          if (!item) return false
          const keys = await keysFor(item, r.instruction?.trim() || undefined)
          return keys.has(r.cacheKey)
        }),
      )
      const records = all.filter((_, i) => current[i])
      if (!opts.stale || status.state !== 'partial') return { status, records }
      // ADR 0065: per item, only for enabled items with no current visual. A failing fallback read
      // never hides the current records.
      try {
        const flags = flagsNow()
        const shown = new Set(records.map((r) => r.planItemId))
        const items = record.plan.items.filter(
          (i) => kindEnabled(i.kind, flags) && !shown.has(i.planItemId),
        )
        const others = all.filter((_, i) => !current[i])
        const plans = await repos.plans.listBySection(
          record.bookId,
          record.sectionId,
        )
        const fallback = staleFallback(record, items, plans, others)
        return { status, records, ...(fallback && { stale: fallback }) }
      } catch {
        return { status, records }
      }
    },

    requestSection(sectionId, opts = {}) {
      return start(sectionId, opts, false, async (job) => {
        let section = await repos.sections.get(sectionId)
        if (!section)
          throw new LlmError('upstream', `unknown section ${sectionId}`)
        // §15 step 1: tiny sections are generated with the section they were merged into.
        const seen = new Set<string>()
        while (section.mergedInto && !seen.has(section.sectionId)) {
          seen.add(section.sectionId)
          const into: SectionNode | undefined = await repos.sections.get(
            section.mergedInto,
          )
          if (!into) break
          section = into
        }
        job.sectionId = section.sectionId
        return { section, indexId: section.sectionId }
      })
    },

    requestSelection({ parentSectionId, blockIds }, opts = {}) {
      return start(`${parentSectionId}~sel`, opts, true, async (job) => {
        const parent = await repos.sections.get(parentSectionId)
        if (!parent)
          throw new LlmError('upstream', `unknown section ${parentSectionId}`)
        const blocks = (await repos.blocks.bulkGet(blockIds)).filter(
          (b): b is Block => !!b,
        )
        if (!blocks.length)
          throw new LlmError('upstream', 'the selection has no known blocks')
        const contentHash = await sectionContentHash(blocks.map((b) => b.text))
        const section: SectionNode = {
          ...parent,
          sectionId: `${parent.sectionId}~sel-${(
            await sha256Hex(blockIds.join('\n'))
          ).slice(0, 12)}`,
          title: `${parent.title} (selection)`,
          parentId: parent.sectionId,
          childIds: [],
          blockIds: blocks.map((b) => b.blockId),
          contentHash,
          tokenEstimate: Math.ceil(
            blocks.reduce((n, b) => n + b.text.length, 0) / 3.6,
          ),
          cfiStart: blocks[0]!.cfiRange,
          cfiEnd: blocks.at(-1)!.cfiRange,
        }
        delete section.mergedInto
        job.sectionId = section.sectionId
        return { section, synthetic: blocks, indexId: parent.sectionId }
      })
    },
  }
}

/** Kind override (§8): the item with another kind; fields that do not fit the new kind are dropped. */
export function overrideKind(item: PlanItem, kind: VisualKind): PlanItem {
  const out: PlanItem = { ...item, kind }
  if (kind !== 'template') delete out.templateId
  if (!ConceptModelKind.safeParse(kind).success) {
    delete out.conceptModelId
    delete out.newConceptModel
  }
  return out
}

/**
 * ADR 0049: parses the graph extractor's diagram source, validates the resulting GraphIR, and folds the
 * parse issues into the report. A statement that does not parse is dropped like an ungrounded element:
 * counted in `dropped`, kept as an auto-fixed warning, and quoted back to the model on a retry. A source
 * with no usable node is an error.
 */
export function validateGraphSource(
  data: unknown,
  ctx: ValidationContext,
  validate: Validator,
): ValidationResult {
  const fail = (issues: ValidationIssue[]): ValidationResult => {
    const r = emptyReport()
    return { ir: undefined, report: { ...r, ok: false, issues } }
  }
  const wrapper = GraphSource.safeParse(data)
  if (!wrapper.success)
    return fail([
      {
        layer: 'schema',
        severity: 'error',
        code: 'schema',
        message: wrapper.error.issues.map((i) => i.message).join('; '),
      },
    ])
  const parsed = parseGraphSource(wrapper.data.source, ctx.blocks)
  if (!parsed.ir) return fail(parsed.issues)
  const v = validate('graph', parsed.ir, ctx)
  const dropped = parsed.issues.filter((i) => i.severity === 'error')
  const issues = parsed.issues.map(
    (i): ValidationIssue =>
      i.severity === 'error'
        ? { ...i, severity: 'warning', autoFixed: true }
        : i,
  )
  return {
    ir: v.ir,
    report: {
      ...v.report,
      counts: {
        ...v.report.counts,
        total: v.report.counts.total + dropped.length,
        dropped: v.report.counts.dropped + dropped.length,
      },
      issues: [...issues, ...v.report.issues],
    },
  }
}

/** The validator report attached to a retry (§8 stage 3 step 3). */
export function reportBlock(report: ValidationReport): string {
  const issues = report.issues
    .filter(
      (i) =>
        i.severity === 'error' ||
        i.code === 'quote-not-found' ||
        (i.code.startsWith('dsl-') && i.autoFixed),
    )
    .map(
      (i) =>
        `  <issue${attrs([
          ['code', i.code],
          ['element', i.elementId],
        ])}>${escapeText(i.message)}</issue>`,
    )
  return [
    `<validator_report${attrs([
      ['dropped', report.counts.dropped],
      ['total', report.counts.total],
    ])}>`,
    ...issues,
    '  <retry>Your previous answer failed these checks. Answer again: quote verbatim from the blocks, keep every element grounded, and keep enough elements for the plan item.</retry>',
    '</validator_report>',
  ].join('\n')
}
