# 0070 — Read local EPUBs without signing in

- Status: accepted
- Date: 2026-12-18
- Workstreams: W11, W9, W2
- Spec sections: §9, §17

## Context

The [login gate](../spec.md) requires an account to reach the library. Importing and reading EPUBs only needs the browser. Readers want to defer ChatGPT sign-in until they want illustrations.

## Decision

Keep the first visit on the login page. Skipping opens the library regardless of the requested return path. The unsigned `flow_guest` preference lasts for the browser session and permits only the library and reader pages, including their localized versions. It also records which sign-in option to show in the header. Successful ChatGPT and password sign-ins clear it.

Guest mode leaves the illustration pane and its settings unmounted. This also prevents its keyboard shortcut, saved jobs and usage polling from running. Model and usage endpoints keep their existing session checks.

## Consequences

Owner and email restrictions still apply to account access. Anyone who can reach the site can use the local reader. Books, notes and reading progress stay in the same browser profile across sign-in changes, as in [ADR 0055](0055-multi-user-chatgpt-signin.md). Separate browser profiles are needed for separate libraries on shared devices.
