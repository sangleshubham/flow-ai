# 0067 — Draw the first illustration with the section plan

- Status: proposed
- Date: 2026-12-18
- Workstreams: W3, W9, W0, W2, W6
- Spec sections: §5, §6, §8, §9, §11, §14, §15. Amends ADRs 0057, 0060 and 0064.

## Context

Opening a section could pay a 400 ms location debounce, a 2 s dwell, a wait of up to 20 s for concept indexing, and sequential planning and extraction. A whole-book run waited for concept indexing and processed two sections at once. Each context pack looked up references one block at a time.

## Decision

1. Enable `fastIllustrations` by default. Growing concept diagrams (`conceptModels`) or disabling fast illustrations select the full concept pass. In fast mode, use the section and any available context, marking plans with missing section indexing as `partialContext`. Generating illustrations this way never grants permission to index the book.
2. Keep the local EPUB structure and evidence coordinates. Read sections, blocks and outgoing references once per activation via `listByBook` on the existing Dexie indexes. Reconstruct block order using each section's `blockIds`. Build the lexical index on first use. The reader uses a 40 ms location debounce and starts explicit section-list navigation alongside pagination. A second notification for the same section leaves the job in place.
3. The planner accepts an additional Zod output schema, `IllustratedPlan`. The shared prompt prefix carries versioned instructions for an optional first diagram in graph source, sequence, state, class, ER, chart, math or timeline form. Store the plain plan and charge usage once. Check the candidate's kind, parse and validate it against the intersection of the planning and extraction evidence sets. Missing or unusable candidates go to the normal extractor. A schema failure permits one standard planning request. Rate limits, interruptions and other errors retain normal handling. Custom instructions and kind overrides keep dedicated extraction. The gateway reuses output schemas within a single template registry.
4. Derive graph steps with the existing storyboard helper and step through sequence messages or timeline events using their original evidence. Validate the result before use. Unsupported or invalid local storyboards use the animator. Render checks and the optional critic remain available.
5. Prefix the fast plan's kinds key with `inline-diagram-v1:`. Try existing full plans on a fast cache miss. Full mode only reads full plans as current. A completed hit restores the section without starting a new job. Incomplete entries still go through the shared pipeline. Keep ADR 0065 stale fallback.
6. For fast whole-book runs, skip the concept pass and use up to four independent background sections. The existing request limiter caps the background at four and total at five, reserving capacity for the open section. Use two requests per uncached section for the rough estimate. Full runs retain two workers and the previous estimate. Changing modes pauses active runs and refreshes the cache count.

## Consequences

Immediate generation may spend requests on sections the reader quickly leaves. Settings still allow a 2, 5 or 10 second delay. Preference version 3 maps the old saved defaults (v1 5 s and v2 2 s) to zero on read. Other delays survive. An explicit selection equal to the old default is indistinguishable from the default. The next settings save writes v3. No database migration is needed.

Fast plans can have less cross-section context. A combined model response is larger than a plan alone and may still need fallback requests. Turning off Fast illustrations restores the full concept and extraction route. Existing saved visuals remain in storage.

`fast.test.ts` covers shared work, validation, fallback and cache isolation. `synthetic.e2e.test.ts` runs both paths on the same public EPUB. `fast-illustrations.e2e.ts` counts real browser requests to the replay gateway through whole-book completion and cached navigation. These fixtures verify orchestration, grounding and rendering. Live provider latency and output quality require separate measurement.
