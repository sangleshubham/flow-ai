# 0076 — Practice explaining a passage from memory

- Status: accepted
- Date: 2026-12-30
- Workstreams: W0, W2, W3, W9
- Spec sections: §3, §4, §5, §7, §9, §14, §15, §16, §17

## Context

A reader wants to test their own account of a passage before seeing an explanation. A correction based on material from elsewhere in the book could misrepresent a partial answer. A recording or full prompt log could retain the reader's private text.

## Decision

Keep [Teach It Back](../teach-it-back-plan.md) behind the default-off `teachItBack` flag. Offer a voluntary exercise to signed-in readers. Require explicit confirmation of the section or a verified selection within it. Keep the chosen book, section, content hash, passage offsets and return position local. A request may use up to eight adjacent excerpts totaling 8,000 characters. For long sections use the opening blocks and identify the topic. Replace local block IDs with per-request aliases. Exclude chat, other chapters, notes and summary context.

Contracts v1.8 let the reader call the existing authenticated gateway for two standard-tier roles with medium effort. Both use the existing usage controls. Generate one [question](../prompts/teach-prompt.md) and keep its one to three cited ideas hidden. Accept an empty guide as abstention. Require a verifiable quote from the chosen excerpts for each idea. Only on submission send the editable answer of up to 3,000 characters alongside those excerpts and that question and guide for [feedback](../prompts/teach-feedback.md).

Validate both outputs with Zod. Check every idea ID and require the exact original evidence for that idea. Check every reader quotation against the submission. Only omissions have no reader quote. Keep supported, contradicted, missing, unclear and unverifiable ideas distinct. Limit displayed feedback to one correction and one omission after checking the entire response. On any failed check, withhold feedback and let the reader review or retry.

Keep the attempt in memory. Neither role writes prompt contents to debug logs or responses to recorded fixtures. Handwrite synthetic replay responses. Keep dictation optional and on-device only. Send only submitted text to the model. Keep audio out of storage and allow typing throughout.

## Consequences

A stricter evidence check can reject useful feedback that quotes an alternative source. The same guide and prompt can be reused for revisions without another question request. Matching quotations establishes where the words appeared. Interpreting a paraphrase or detecting a real contradiction still requires judgment. Review sample feedback against the cited passages before enabling the feature by default.
