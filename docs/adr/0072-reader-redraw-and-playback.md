# 0072 — Diagram choices, local playback and large-view redraws

- Status: accepted
- Date: 2026-12-19
- Workstreams: W3, W4, W9
- Spec sections: §8, §10, §11, §14

## Context

The reader offered every enabled planner kind under Draw as. Some require extra inputs such as a template ID or a source formula. A static plan can also carry its original animation preference into a redraw. During generation the record component unmounts, losing its large-view state.

## Decision

Limit the reader’s manual choices to graph, sequence, state and timeline. Keep all specialized formats available to the planner and saved library. A saved kind outside the list starts with an empty selection so the first menu option works.

Keep the dialog on the section while the reader generates, previews and replaces the diagram. Escape, the backdrop and the close control dismiss the large view. Changing sections or closing the pane resets it.

Reuse the validated diagram’s own labels and evidence to provide optional local playback when the finished record has no animation. State diagrams highlight each transition as a separate example. Timelines use the same lane and event targets as the animation validator. Keep the existing animation setting, view preference and reduced-motion behavior.

## Consequences

The local fallback requires at least two supported steps. Short or unsupported diagrams remain static. Playback needs no extra model request or migration. The reader continues to prefer a record’s supplied animation.
