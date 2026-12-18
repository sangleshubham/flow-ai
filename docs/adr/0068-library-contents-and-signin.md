# 0068 — Library, chapter navigation and desktop sign-in

- Status: accepted
- Date: 2026-12-18
- Workstreams: W2, W9, W11
- Spec sections: §9, §14, §17

## Context

A single book left most of the library empty and the cover shadows distracted from the text. Tapping a chapter could navigate away without showing its children. The remote flow in ADR 0047 required copying an OAuth callback for every new session.

## Decision

Feature the most recently updated unfinished book with a saved position, falling back to the newest entry in the sorted library. Keep every book in search and selection mode. Reuse the landscape from ADR 0066 and give covers a flat outline.

Use native buttons for chapter disclosure and navigation. Each book's contents pane owns expansion by tree position, independent of the breadcrumb and EPUB IDs. The reader resolves fragment IDs literally and keeps the selected heading active on its page.

Keep the [OpenAI loopback callback](https://developers.openai.com/siwc/token-sharing-open-source/sign-in). For a configured HTTP localhost reader the same server handles the callback on 127.0.0.1 and returns to localhost. For an HTTPS reader the optional Node helper binds 127.0.0.1:7199 before opening the user's browser. The helper chooses a random listener identifier. The server appends independent random state and seals the complete value alongside the verifier and nonce. The helper checks the listener prefix and only returns to its operator-supplied HTTPS origin. It stops after one matching callback or ten minutes.

The browser carries the response in a fragment to a same-origin page, clears the fragment and posts the response. The server still checks the complete state, pending cookie, PKCE, nonce and account policy. Manual return remains available. A valid, unrevoked session resumes the reader when visiting the login page.

## Consequences

No new dependencies, persistent service, session lifetime change, or changes to book storage. The helper requires Node on the browser computer and an available port 7199. Changing browser origin or profile still changes which local library is visible. ADR 0055 continues to govern account isolation and sign-out.
