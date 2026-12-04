# The Crypt

A Kiro skeleton for ghost apps: apps that open as something ordinary, keep every record encrypted on the device, make zero network requests, and can wipe everything in one action.

Built with [Kiro](https://kiro.dev) for Kiroween 2026, Skeleton Crew category. Two apps run on it:

| App | Opens as | What's hidden | Live |
|---|---|---|---|
| [Witness](apps/witness) | A calculator | A tamper-evident log for someone documenting abuse | https://the-crypt-witness.vercel.app |
| [Cycle](apps/cycle) | A weather app | A period and symptom tracker | https://the-crypt-cycle.vercel.app |

**Trying Witness:** the first visit asks you to set a passcode (6+ digits). After that it's only a calculator. Type the passcode and press `=` to open the log. Add `?demo=1` to the URL to get a "Simulate tampering" button on the Integrity screen.

**Trying Cycle:** set a passphrase on first run. After that, hold the temperature for about a second, type the passphrase into the search box that appears and submit it. Anything else shows "No results".

Esc or a triple-tap goes back to the decoy in both apps.

## What the skeleton guarantees

| Guarantee | Enforced by | Checked by |
|---|---|---|
| Nothing leaves the device | `.kiro/steering/no-network.md`, the `network-scan` on-save hook, and a CSP with `connect-src 'none'` | Playwright loads each built app, uses it, and asserts 0 outside requests. A static test scans source and built files for network APIs. |
| Records are unreadable at rest | crypt-core spec: PBKDF2-SHA256 (600,000 iterations) to an AES-GCM key, encrypt before every write | fast-check: round-trip, wrong key never decrypts, no plaintext marker ever found in IndexedDB |
| Exorcise leaves nothing | crypt-core spec, exorcise requirement | fast-check: after exorcise no record, key or salt is readable; an export in progress is aborted |
| The app looks like something else | `.kiro/steering/ghost-ui.md` | Playwright: cold open shows only the decoy and the tab title matches it on every screen. A static test checks the build output never names the real app. |
| Usable with a keyboard and a screen reader | `.kiro/steering/a11y.md`, the `a11y-audit` on-save hook | axe-core: 0 violations on each app's main screens |

## Repo layout

```
.kiro/
  steering/    no-network.md, ghost-ui.md, a11y.md, crypt-style.md
  specs/       crypt-core/, witness-app/, cycle-app/  (requirements in EARS, design, tasks)
  hooks/       network-scan, a11y-audit, pbt-stubs
skeleton/packages/crypt-core/   the shared package: vault, encrypted storage, exorcise,
                                export, hash chain, Disguise and QuickExit components
apps/witness/                   app 1
apps/cycle/                     app 2
```

Apps import `@crypt/core` and never call IndexedDB or WebCrypto themselves. Each app's static test fails if they do.

## Run it

Tested with Node 25.

```
npm install
npm test              # unit, property and a11y tests in every workspace
npm run typecheck
npm run build         # static builds in apps/*/dist

npm run dev -w @crypt/witness
npm run dev -w @crypt/cycle

npm run e2e -w @crypt/witness   # Playwright: zero requests, decoy-only cold open
npm run e2e -w @crypt/cycle
```

The CSP is only added to production builds, so the dev server still works.

## Make your own ghost app

1. Copy `apps/cycle` to `apps/your-app` and rename it in `package.json`.
2. Replace the decoy component and pick its secret gesture.
3. Define your record type and screens. Read and write only through the vault from crypt-core's `SessionProvider`.
4. Open the repo in Kiro and write a spec for the app. The steering files and hooks already apply to anything under `apps/`.

## Limits

- The decoy protects against someone looking at or picking up the phone. A forensic copy of the device can brute-force a short numeric passcode, so use a long one if that's the risk.
- The hash chain can't detect deletion of the newest entry. Compare against an earlier export for that.
- Export works. Import is designed in the spec but not built yet.
- Cycle's passphrase goes into a normal-looking search box, so it's visible while typed. A password field would give the disguise away.
- The demo URLs name the project. A real deployment should use a domain that says nothing.

## License

MIT
