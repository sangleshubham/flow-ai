# 0078 — Show Teach it back by default

- Status: accepted
- Date: 2027-01-01
- Workstreams: W0, W3, W9
- Spec sections: §4, §14, §16

## Context

[ADR 0076](0076-teach-it-back.md) deferred the default until a review of sample feedback. I compared the six [sample answers](../../packages/illus-context/test/teach-replay.test.ts) for both scopes with section 3.1 of the synthetic EPUB. The passage says heartbeats signal that the leader is alive and that missing them starts an election. The feedback accepts a paraphrase, corrects immediate promotion, and asks for the omitted election step in a partial answer. It treats a five-second interval as unverifiable, requests clarification for a vague answer and ignores a request for full marks. These handwritten examples do not establish live model accuracy.

A separate regression case showed that a model could label part of the source's own wording a contradiction. Withhold the verdict when the supplied answer span appears verbatim inside the cited quote. The reader can review or retry. This conservative check can reject a short ambiguous span.

## Decision

Enable `teachItBack` by default for signed-in readers. Keep guest restrictions and all other feature defaults. Opening a book can index text locally. Practice requests still require an explicit start and submission.

## Consequences

Respect a stored false value. Earlier clients saved all flags together, so a saved default is indistinguishable from an explicit choice. Readers can change it under **Settings → Illustrations → Features**.
