# 0071 — GPT-6.2 Sol for routine calls and GPT-6.3 Astra for deep reasoning

- Status: accepted
- Date: 2026-12-19
- Workstream: W2
- Spec sections: §5, §9

## Context

Flow AI previously used GPT-6 Luna for indexing and glossary work and GPT-6.1 Sol for the remaining calls (ADRs 0046 and 0058). The reader owner requested the newer ChatGPT models.

## Decision

Use `gpt-6.2-sol` for the fast and standard tiers. Keep these tiers separate so operators can tune high-volume indexing independently. Use `gpt-6.3-astra` at high effort for deep escalation. The indexer still escalates to standard at high effort. Preserve the per-role efforts, single-model routes and support for older models in explicit overrides.

## Consequences

The gateway and browser use the same defaults. Model-specific cache entries may miss on first use after the upgrade. Existing records remain intact. The bundled handwritten fixtures use the new model keys. Background indexing may consume more plan quota than Luna. Offline replay verifies routing and schemas, while actual latency, plan usage and output quality require live evaluation.
