---
inclusion: always
---

# Code Style

## Stack

Vite, React, TypeScript (strict), idb, fast-check, Vitest, Playwright, axe-core.

## Rules

- All shared code lives in `skeleton/packages/crypt-core` — one place for security-sensitive logic.
- Apps import crypt-core and never touch IndexedDB or WebCrypto directly — centralizes crypto and storage so mistakes happen once, not per app.
- Every crypt-core function has a property-based test (fast-check) — random inputs catch edge cases examples miss.
- Use plain, descriptive names — clever names are unreadable next month.
- Keep files small — big files hide bugs.
- No new dependencies without asking — every dep is a supply-chain risk in a privacy-focused app.
