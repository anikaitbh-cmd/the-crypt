---
inclusion: always
---

# No Network

This codebase must never send data off the device.

## Forbidden APIs — never use these in skeleton/ or apps/

- `fetch` — sends data over the network.
- `XMLHttpRequest` — sends data over the network.
- `WebSocket` — opens a persistent remote connection.
- `EventSource` — streams data from a remote server.
- `navigator.sendBeacon` — sends data in the background, even after page unload.
- Analytics or telemetry SDKs (e.g. Mixpanel, Segment, Sentry, GA) — phone home by design.
- Remote fonts via `@font-face` or `<link>` pointing to an external URL — leaks page visits.
- CDN scripts or images — any `<script src>` or `<img src>` pointing outside the origin.
- Service-worker `fetch` handlers that make outbound requests — bypasses other controls.

## Required

- Every app must include a `<meta http-equiv="Content-Security-Policy">` tag with at minimum `connect-src 'none'` — enforces the no-network rule at the browser level.

## If a feature seems to need the network

Stop. Do not add network access. Say so explicitly and wait for the user to decide.
