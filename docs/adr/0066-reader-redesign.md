# 0066 — Reading workspace and illustration views

- Status: accepted
- Date: 2026-12-17
- Workstreams: W4, W9, W11
- Spec sections: §10, §11, §14, §15, §17

## Context

The requested redesign gives reading and interactive illustrations equal weight. The
whole-book summary previously occupied space above the current visual, even while idle.
The original desktop controls also left limited room for the book on narrow screens.

## Decision

The reader uses a shared header with the book title and a visible Illustrate action.
On narrow screens, the tools move below the book and the illustration occupies the
viewport when open. The library and sign-in page share an original landscape illustration.
DM Sans and Newsreader are served locally with their OFL notices under
`apps/reader/public/fonts`. No third-party requests or new runtime packages are required.

The pane switches between Illustration and Whole book. It keeps the section path in a
tooltip, shows progress on the switch and opens Whole book for run confirmation.
Selecting a section returns to Illustration. An idle run checks the current section's cache
after its foreground job finishes, so partial visuals cannot increase the completed count.
This updates the layout in ADRs 0048, 0057 and 0064. The keyboard shortcut, opt-in
generation, confirmation requirements and run lifecycle stay in place.

Graph nodes with neither explicit nor inherited colours use shape-based palette defaults.
Mermaid participants receive consistent colours across repeated instances. These extend
ADR 0063 without changing cached IR. Rounded connectors follow the layout engine's points.
Explicit Fit can shrink below ADR 0048's initial 0.6 scale to show an entire wide diagram.
Initial layout still uses the readability floor.

## Consequences

Existing books and cached visuals need no migration. System reduced motion disables the
new CSS transitions. Browser tests cover the narrow layout, status updates, section links,
zoom, exports and keyboard interaction. The macOS-only renderer screenshot baselines
need review on macOS for these intentional visual changes.
