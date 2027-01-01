// Regenerates docs/contracts.md (`pnpm contracts`, Node ≥ 24 type stripping). Three parts:
//  1. every exported data type, expanded to its structural TypeScript shape (TypeDoc would only show
//     `z.infer<typeof X>` for Zod-derived types);
//  2. the JSON Schema of every model-output schema, as the gateway sends it;
//  3. the TypeDoc (markdown plugin) reference of the public API: interfaces, functions, constants.
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { Application } from 'typedoc'
import ts from 'typescript'
import { z } from 'zod'

import { CONTRACTS_VERSION, SCHEMAS } from '../src/index.ts'

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ENTRY = join(PKG, 'src/index.ts')
const OUT = resolve(PKG, '../../docs/contracts.md')
const STATUS = process.env.CONTRACTS_STATUS ?? 'implemented'

/** Exported type aliases of the entry point, expanded to structural types, grouped by source file. */
function expandedTypes(): string {
  const config = ts.getParsedCommandLineOfConfigFile(join(PKG, 'tsconfig.json'), {}, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (d) => {
      throw new Error(ts.flattenDiagnosticMessageText(d.messageText, '\n'))
    },
  })!
  const program = ts.createProgram([ENTRY], config.options)
  const checker = program.getTypeChecker()
  const printer = ts.createPrinter({ removeComments: false })
  const entry = program.getSourceFile(ENTRY)!
  const flags =
    ts.NodeBuilderFlags.InTypeAlias | ts.NodeBuilderFlags.NoTruncation | ts.NodeBuilderFlags.MultilineObjectLiterals
  const groups = new Map<string, string[]>()
  for (const exported of checker.getExportsOfModule(checker.getSymbolAtLocation(entry)!)) {
    const symbol = exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported
    const decl = symbol.declarations?.find(ts.isTypeAliasDeclaration)
    if (!decl || decl.typeParameters) continue
    const node = checker.typeToTypeNode(checker.getDeclaredTypeOfSymbol(symbol), decl, flags)
    if (!node) continue
    const file = decl.getSourceFile()
    const text = printer.printNode(ts.EmitHint.Unspecified, node, file)
    const doc = ts.displayPartsToString(symbol.getDocumentationComment(checker))
    const block = `${doc ? `/** ${doc.replace(/\n/g, ' ')} */\n` : ''}type ${symbol.name} = ${text}`
    const key = file.fileName.slice(PKG.length + 1)
    groups.set(key, [...(groups.get(key) ?? []), block])
  }
  return [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([file, blocks]) => `### \`${file}\`\n\n\`\`\`ts\n${blocks.join('\n\n')}\n\`\`\``)
    .join('\n\n')
}

function jsonSchemas(): string {
  return Object.entries(SCHEMAS)
    .map(([name, schema]) => {
      const json = JSON.stringify(z.toJSONSchema(schema as z.ZodType, { unrepresentable: 'any' }), null, 2)
      return `### ${name}\n\n<details><summary>JSON Schema</summary>\n\n\`\`\`json\n${json}\n\`\`\`\n\n</details>`
    })
    .join('\n\n')
}

async function typedocReference(): Promise<string> {
  const tmp = mkdtempSync(join(tmpdir(), 'illus-contracts-'))
  try {
    const app = await Application.bootstrapWithPlugins({
      entryPoints: [ENTRY],
      tsconfig: join(PKG, 'tsconfig.json'),
      plugin: ['typedoc-plugin-markdown'],
      out: tmp,
      router: 'module',
      readme: 'none',
      hidePageHeader: true,
      hideBreadcrumbs: true,
      disableSources: true,
      excludePrivate: true,
      excludeInternal: true,
      sort: ['kind', 'alphabetical'],
      useCodeBlocks: true,
      parametersFormat: 'table',
      interfacePropertiesFormat: 'table',
      validation: { notExported: false, invalidLink: false, rewrittenLink: false },
    } as Parameters<typeof Application.bootstrapWithPlugins>[0])
    const project = await app.convert()
    if (!project) throw new Error('TypeDoc conversion failed')
    await app.generateOutputs(project)
    return (readdirSync(tmp, { recursive: true }) as string[])
      .filter((f) => f.endsWith('.md'))
      .sort()
      .map((f) => readFileSync(join(tmp, f), 'utf8').replace(/^#/gm, '##').replace(/[\t ]+$/gm, ''))
      .join('\n\n')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

/** Contract history. Each amendment names its ADR; add the newest first. */
const CHANGELOG = `## Changelog

### v1.8 (2026-12-30, [ADR 0076](adr/0076-teach-it-back.md))

- The default-on \`teachItBack\` flag enables section practice. \`teach-prompt\` returns a \`TeachPromptAnswer\` with a hidden cited guide. \`teach-feedback\` returns a \`TeachFeedbackAnswer\` checked against that guide and the submitted text.

### v1.7 (2026-12-30, [ADR 0075](adr/0075-explain-this.md))

- The opt-in \`explainThis\` flag enables a selection action. The \`explain-selection\` role returns \`ExplainSelectionAnswer\` with an \`ExplainMode\`, quoted evidence and separate fields for generated illustrations and limitations.

### v1.6 (2026-12-29, [ADR 0074](adr/0074-catch-me-up.md))

- The opt-in \`catchMeUp\` flag enables local reading memory. The \`catch-me-up\` role returns \`CatchMeUpAnswer\` with up to three cited points and one cited key idea. An empty list and null key idea indicate insufficient evidence.

### v1.5 (2026-12-29, [ADR 0073](adr/0073-book-chat.md))

- The \`bookChat\` flag enables the reader's Ask book panel. The \`book-chat\` role returns \`BookChatAnswer\`. Each answer part requires at least one citation. Empty parts indicate insufficient evidence.

### v1.4 addendum (2026-10-16, [ADR 0050](adr/0050-scene-player-for-graph-animations.md))

Additive; \`CONTRACTS_VERSION\` stays \`1.4.0\` and every v1.4 producer and consumer stays valid. No schema, \`Action\` or model-output change: \`AnimationIR\`, \`FrameState\` and every \`SchemaName\` are as before.

- \`FlagName\` gains \`'sceneAnimations'\` (owner W6, **off by default**), so \`Flags\`, \`FlagOverrides\` and \`DEFAULT_FLAGS\` gain the key; settings stored earlier inherit \`false\`. It selects the graph scene player only when \`animations\` is also on, and it changes presentation only, so it is deliberately not part of the plan-key \`kinds\` (switching players reuses the cached plan and illustration).
- \`withDerivedVisibility(ir, frame): FrameState\` derives what is actually drawn: an edge (state transition, class relation, ER relationship or sequence message) is hidden or removed together with either endpoint node, a graph group is hidden when all its member nodes are hidden, and tokens travelling on a hidden edge are dropped. It returns the same frame when nothing changes and never mutates precomputed frames.
- Scene API for the graph scene player, DOM-free and pure: \`sceneOf(ir: GraphIR, frame): Scene\` (a complete scene that does not depend on earlier frames), \`cameraBox(scene, boxes, full, options?): SceneBox\` (fits the visible nodes and groups, or an explicit focus), and \`compileSceneTimeline(ir, frames, boxes, full): SceneTimeline\` (deterministic choreography at speed 1). Types: \`Scene\`, \`SceneBox\`, \`SceneStep\`, \`SceneTimeline\` and \`SceneTween\` (\`show\`, \`hide\`, \`fade\`, \`draw\`, \`tone\`, \`annotate\`, \`token\`, \`camera\`).
- \`defaultStoryboard(ir: GraphIR, planItemId: string): AnimationIR | null\`: a deterministic reveal-in-flow-order animation for a validated graph, used when the animator fails; \`null\` for graphs with fewer than 3 nodes. Each step cites its first node's grounded evidence, and callers validate it like any other animation.
- GSAP 3.15.0 is a dependency of \`@illus/anim\` only, recorded in \`docs/dependencies.md\`; \`@illus/core\` gains no dependency.

### v1.4 (2026-10-12, [ADR 0049](adr/0049-graph-diagram-language-and-icons.md))

Additive; every v1.3 producer and consumer stays valid. The sections below were patched by hand for these types; regenerate with \`pnpm contracts\` and re-apply Prettier when convenient.

- \`GraphNode\` and \`GraphGroup\` gain optional \`icon?: GraphIcon\` (a slug \`^[a-z0-9-]{1,40}$\`; unknown names are not a schema error, the renderer skips them) and \`color?: GraphColor\` (\`'blue' | 'green' | 'orange' | 'red' | 'purple' | 'gray'\`).
- \`GRAPH_ICONS\` (icon name → description), \`GRAPH_ICON_NAMES\`, \`GraphIconName\` and \`isGraphIcon()\` are the icon catalog; \`@illus/render\` draws each name from the AWS Architecture Icons package.
- New model-output schema \`GraphSource = { source: string }\` (1–8000 characters), the graph diagram language. \`SchemaName\` gains \`'GraphSource'\`; \`ROLES['extractor.graph'].schemas\` is \`['GraphSource', 'GraphIR']\`.
- \`parseGraphSource(source, blocks): { ir: GraphIR | undefined; issues: ValidationIssue[] }\` (never throws; \`schema\`-layer issues with codes \`dsl-*\`) and \`printGraphSource(ir): string\` in compile; \`make.graphSource(ir?)\` in testing.

### v1.3 (2026-10-09, [ADR 0030](adr/0030-w0-wave3-contracts.md))

- Optional DOM-free \`TemplateSpec.targets(props): string[]\` exposes valid §11 targets; every returned string must parse as \`Target\`. Optional \`initialFrame(props)\` returns pointers and containers using the corresponding \`FrameState\` field types. These hooks match W5's implementations and let W6 validate targets and seed frame 0 without importing React. Existing template implementations remain valid.
- \`make.templateIR()\` now uses array pointers \`[{ name: 'majority', index: 1 }]\`, with evidence paths \`values\` and \`pointers.0\`, matching W5's array props schema.
- Reader Chromium E2E runs in CI after the production build, in replay mode with throwaway test credentials. Renderer visual tests remain deferred until Linux baselines are generated and approved; darwin screenshots are not used as Linux baselines.

### v1.2 (2026-10-09, [ADR 0008](adr/0008-contracts-v1-1.md))

- \`Block.text\` of \`kind: 'code'\` blocks keeps line breaks and indentation (tabs included); only trailing whitespace per line and leading/trailing blank lines are trimmed. Every other kind still collapses whitespace (§6 step 9). Grounding stays whitespace-insensitive: quote and block are both collapsed before matching (§16), so a code quote matches with any spacing. W1 implements it in the indexer (wave 2). \`docs/spec.md\` is not edited.

### v1.1 (2026-10-09, [ADR 0008](adr/0008-contracts-v1-1.md))

Additive; every v1.0 producer and consumer stays valid.

- \`TemplateSpec.dropElement?(props, path)\`: optional. Returns props without the element at a \`TemplateEvidence.path\`, so \`validate()\` can drop an ungrounded template element (W5 implements, W10 calls).
- \`VisualRecord.spec\`: for IR kinds it holds \`null\` or the IR again. \`@illus/render\` compiles the validated IR to engine input itself (\`toMermaid\`, \`toVegaLite\`, \`graphLayoutInput\`, …); the graph layout is cached in \`VisualRecord.layout\`. Compilers stay in \`@illus/render\`.
- Spec §10 wording, as amended: **Mermaid ids are aliases** (\`n0\`, \`n1\`, … in IR order) that \`@illus/render\` maps back to IR ids; rendered elements carry \`data-ir-id\` and \`data-target\` with the IR id, never the alias. \`docs/spec.md\` is not edited; this entry and ADR 0008 are the record.
- \`@illus/llm/server\` is a public entry point (lint \`ENTRY_POINTS\`); no other deep import is allowed.
- \`ROLES\` is checked with an identity helper instead of \`satisfies\` (same type); \`satisfies\` is banned in \`@illus\` sources while Next 12's SWC compiles them ([ADR 0009](adr/0009-reader-build-on-typescript-5.md)).
- Deferred to the final gate: Linux visual baselines for \`@illus/render\` and Playwright/renderer e2e in CI. Until then \`pnpm e2e\` runs locally (darwin baselines) and CI runs lint, typecheck, unit tests and \`next build\`.

### v1.0 (2026-10-09, [ADR 0003](adr/0003-contract-decisions.md))

Initial freeze.
`

const doc = `# @illus/core contracts v${CONTRACTS_VERSION.replace(/\.0$/, '')} (${STATUS})

> Generated by \`pnpm contracts\` from \`packages/illus-core\`. Do not edit by hand.
> Deviations from and additions to spec §5 are explained in \`docs/adr/0003-contract-decisions.md\`; later amendments in the changelog below.
> Any change after the freeze needs an ADR and a version bump (spec §4).

1. [Data types](#1-data-types): every exported type, expanded (Zod schemas carry the same name as their type).
2. [Model output schemas](#2-model-output-schemas): JSON Schema of each \`SchemaName\`, with limits.
3. [API reference](#3-api-reference): interfaces, functions and constants (TypeDoc).

Test helpers (\`@illus/core/testing\`) are described in \`packages/illus-core/README.md\`.

${CHANGELOG}
## 1. Data types

${expandedTypes()}

## 2. Model output schemas

Every \`SchemaName\` resolved by \`/api/llm\`. Properties missing from \`required\` are optional.

${jsonSchemas()}

## 3. API reference

${await typedocReference()}
`
writeFileSync(OUT, doc)
console.log(`wrote ${OUT}`)
