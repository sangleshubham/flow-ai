// Public API of @illus/context (§7). Owner: W3. DOM-free. Nothing else may be imported from outside this package.
export {
  CONTEXT_VERSION,
  DEFINITION_TOKENS,
  REFERENCE_TOKENS,
  SLOT_CAPS,
  SLOT_NAMES,
  SUBSECTION_TOKENS,
  packContext,
} from './pack.ts'
export type {
  ContextRepo,
  LexicalSearch,
  PackInput,
  PackedContext,
  SlotName,
} from './pack.ts'
export {
  attrs,
  clipTokens,
  escapeAttr,
  escapeText,
  estimateTokens,
  renderBlock,
  renderSection,
  sectionPath,
} from './format.ts'
export {
  replayChatCitations,
  selectChatPassages,
  verifyChatAnswer,
} from './chat.ts'
export type { ChatPassage, ChatCitation, VerifiedChatPart } from './chat.ts'
export {
  buildRecapRequest,
  selectRecapPassages,
  verifyRecapAnswer,
} from './recap.ts'
export type { RecapPassage, VerifiedRecapPart } from './recap.ts'
export {
  buildExplainRequest,
  selectExplainPassages,
  verifyExplainAnswer,
} from './explain.ts'
export type { ExplainPassage } from './explain.ts'
export {
  buildTeachFeedbackRequest,
  buildTeachPromptRequest,
  selectTeachPassages,
  verifyTeachFeedback,
  verifyTeachPrompt,
} from './teach.ts'
export type { TeachPassage, TeachCitation, VerifiedTeachItem } from './teach.ts'
