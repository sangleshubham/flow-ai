# Ask the book

The reader can ask about any chapter of the open EPUB, ask a follow-up and open the text supporting each answer. Chat searches the whole book, so answers may include later chapters. Existing illustration controls stay available.

## Build sequence

1. W0/W2 adds a book-chat role, structured answer schema, prompt and bookChat flag. Use the existing authenticated model gateway, reasoning settings, usage accounting and replay mode.
2. W3 builds local passage selection and citation checking. Rank passages across the current book using the existing index. Limit the context sent to the model. Reject invented block IDs and quotations and discard unsupported claims. If nothing supports the answer, say so.
3. W9 builds the Ask book panel beside Illustrate. Show a question box, conversation, numbered sources with section titles and exact quotes, a clear action and accessible loading, cancellation and failure states. Keep conversation state separate for each book.
4. A fourth agent connects the panel to the active EPUB, model and reader bridge. Cancel stale requests, include bounded follow-up context and navigate to the cited text on click. Add a browser regression with a synthetic EPUB.

## Verification

Run unit and component tests for passage selection, citation checks and chat interactions. Exercise the real reader in replay mode with a cross-section question, source navigation and missing evidence. Check the monorepo lint, typecheck, test and browser suites. Use only synthetic content and make no live model calls.
