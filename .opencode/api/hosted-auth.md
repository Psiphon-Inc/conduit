# Hosted authentication

Scope: `src/hosted/auth`, authentication in hosted experience/setup, and sign-in
controls. Depends on Clerk, Expo WebBrowser/AuthSession, the hosted session
exchange, and TanStack Query. Promotion and hero layout are separate owners.

- `HostedAuthService.signIn(provider, { signal }?)` retains the existing typed
  promise rejection contract (`HostedAuthServiceError`). Web attempts honor
  cancellation from popup reservation, ignore late work, and own popup cleanup.
  Native SSO retains its existing SDK lifecycle and does not honor this signal.
- A cancelled attempt rejects with code `cancelled`; callers render it as a
  normal recoverable signed-out state, not an error or telemetry event.
  The app QueryClient's MutationCache exempts only genuine
  `HostedAuthServiceError` instances with that code from error logging, including
  nested setup/auth mutations. Rejections still reach callers; other mutation
  failures and all query errors retain normal reporting. Message text or plain
  `code`/`name` properties never qualify for this exemption.
- SDK readiness is independent of environment configuration. Services may expose
  `readiness` (`loading`, `ready`, or `failed` with a typed error and retry).
  Existing injected services without readiness remain immediately ready.
- Setup owns its web sign-in signal and aborts on route blur/unmount, including
  browser Back. The experience rejects abandoned/stale results before exchange
  and before publishing the hosted session. `runHostedAuthWithSignal` bounds
  pre-commit broker work by that signal and consumes late rejections. Session
  publication is the commit point: navigation does not undo an established login.
- Display `HostedAuthServiceError.userMessage`, retaining the original error and
  cause for diagnostics. Never render raw SDK failure details or log credentials.
- Clerk startup has a bounded wait. Web recovery reloads the SDK/app; late SDK
  readiness automatically clears startup failure. The timeout is 15 seconds;
  native retry starts another wait for the native SDK's own startup lifecycle.

Web popup ownership is internal to the Clerk adapter. Expo's synchronous
`window.open` seam reuses the reserved popup, with the global restored before any
await. Expo owns callback validation and its own listeners; cancellation closes
the popup and waits for Expo to release those listeners before allowing retry.
No network abort API is available for Clerk startup: its underlying request may
finish, but its late result cannot reopen a popup or publish a hosted session.

## Verification and tradeoffs

- `npx jest src/hosted/auth src/components/HostedSetupSections.test.tsx
  src/hosted/experience/context.test.tsx --runInBand --silent`: auth service,
  popup ownership, readiness, UI and public context regressions. New adapter
  tests use recording browser resources; existing Clerk/native hook harnesses
  are retained. The small lifecycle state space uses explicit transition cases.
- `npm run typecheck` and formatting checks cover the changed public types.
- `npx jest src/telemetry/queryClient.test.ts --runInBand --detectOpenHandles`
  exercises the real QueryClient/MutationCache with recorded console output.
- Development cancellation verification: `npm run web -- --port 8127`, then
  `CONDUIT_WEB_URL=http://localhost:8127 node visual/verify-hosted-auth.web.mjs
  --cancellation-only`. Each cancellation/retry scenario asserts no main-page
  `[client-event-error]` output as well as no unhandled rejection.
- `npm run web -- --port 8117 --no-dev`, then
  `CONDUIT_WEB_URL=http://localhost:8117 node visual/verify-hosted-auth.web.mjs`:
  real Clerk delayed POST/early close; setup Back and browser Back during startup
  and active Google OAuth; late old requests during retry; normal popup close;
  blocked-popup message deduplication; blocked SDK, waiting, failure and retry.
  Use production mode for the intentional SDK failure: Clerk logs script-load
  failures via `console.error`, which Expo's development overlay otherwise places
  above the recovery controls.
- No real account credentials are submitted. Completed OAuth/session reuse and
  native lifecycle compatibility are covered by the existing adapter tests,
  not by live credentialed or native-device end-to-end tests.

The existing typed promise rejection contract is intentionally preserved rather
than migrating all hosted consumers to a new result type. SDK startup timeouts
retain a diagnostic message; actual sign-in errors retain their original cause.
The popup adapter is a separate owner because reservation, cancellation races,
Expo handoff and cleanup must share one lifetime rather than leak into UI code.
