# LexiWeb Browser Extension

The LexiWeb browser extension is built with WXT, React, and TypeScript for Chrome
Manifest V3. It currently contains only the project foundation: a minimal popup,
background service worker, and typed reading-preference defaults.

## Commands

- `npm run dev` — run the extension in development mode
- `npm run compile` — type-check the extension
- `npm run build` — create a production Chrome build

Selected-text simplification uses only the local LexiWeb backend at
`http://127.0.0.1:8000` by default. The background service can read a different
loopback-only URL from the `lexiwebAiBaseUrl` local extension storage key.
