# 0069 — Flow AI desktop sign-in package

- Status: accepted
- Date: 2026-12-18
- Workstreams: W2, W11
- Spec sections: §9, §17

## Context

ADR 0068 added automatic return from ChatGPT. Downloading a script and finding its folder still takes several steps. The authorization request also used the reader's former name.

## Decision

The dependency-free `flowai-signin` CLI opens `https://flowai.shubhamsangle.com` by default and accepts a trusted HTTPS origin for other deployments. Reader builds copy the same executable for direct download. The login and manual-return pages recommend the npm command only when the operator enables `ILLUS_SIGNIN_NPX=true` after verifying the release.

New dynamic client registrations send `flowai` as the name hint. Existing issued client IDs and the callback checks in ADR 0068 are unchanged.

## Consequences

A desktop user needs Node.js 22 or later and port 7199 available. The helper stays local and exits after one matching response or ten minutes. The manual return option remains available. The provider can retain a previous name for an existing registration.
