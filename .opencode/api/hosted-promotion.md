# Hosted promotion

Contract version: 2 (web primary-action fallback; native policy unchanged).

Scope: local, device/browser-wide suppression of optional hosting promotions.
No backend, account, analytics, entitlement, purchase or tunnel mutations.
Depends on AsyncStorage, TanStack Query, the existing `useAppIsActive` native/web
lifecycle hook, and app-appearance paint tokens for the dismiss control.

## Placement policy

- Home: only the `setup` acquisition card without a recent hosted sign-in is
  promotional. On **web**, suppressing that card leaves a plain, actionable
  `Host a Conduit` button using the existing localized action label and compact
  action styling. It has no marketing description or dismissal control, and uses
  the same `onHostedCallToActionPress` navigation callback and `hosted-cta` test ID.
  This fallback also renders while preference hydration is pending or unavailable;
  neither a saved cooldown nor a failed read may remove the web hosting entry point.
  On **native**, suppression still removes the acquisition card with no replacement.
  Restore, renew, loading, provisioning, share and view/manage actions retain their
  existing availability, disabled state and precedence regardless of dismissal.
- Hosted setup: the illustrated sign-in hero is optional. Suppression leaves the
  headline, explanatory `storyParagraph`, and all primary sign-in/setup/purchase
  controls. Plan selection and actionable status/empty states remain.
- Dashboard's hosting entry point and Account sign-in remain explicit paths to
  hosting. Dismissal never disables navigation or a purchase workflow.

## Public contract

- `HostedPromotionProvider` is mounted once in each app layout under QueryClient.
  `useHostedPromotion` supplies shared `visible` and immediate `dismiss` behavior.
  Pending or failed hydration hides promos (not the app), avoiding a promo flash.
  This intentionally allows eligible marketing to appear after hydration rather
  than holding the whole app splash for an optional prompt. Essential setup copy
  and actions render while hydration is pending or unavailable.
- `HostedPromotionCloseButton` is an accessible, localized 44px dismissal target.
  It is a sibling, not a child, of the promotional navigation button.
  It dismisses only optional promotion content, never the replacement web action.
  `home-hosted-promotion` identifies only the visible promotional card, not the
  plain action. Fallback does not clear, rewrite or bypass the saved preference.
- AsyncStorage key `ASYNCSTORAGE_HOSTED_PROMOTION_DISMISSED_AT_KEY` contains raw
  decimal epoch milliseconds at `hostedPromotionDismissedAt`, shared across
  placements and account changes. Query key `[QUERYKEY_HOSTED_PROMOTION]`
  (`["hostedPromotion"]`) caches decoded preference state.
- Only nonnegative safe-integer, finite timestamps no later than read time are
  accepted. Missing, malformed or future data means no prior dismissal. A read
  failure instead suppresses promos for the session to avoid ignoring a possibly
  saved dismissal. Stored values are never logged or deleted during fallback.
- Cooldown is exactly 60 × 24 hours from the latest dismissal; at the boundary
  promos may appear again. Dismissing again starts a new 60-day interval.
  Hydration cannot undo an in-session dismissal. Writes are ordered; failures
  retain the in-session suppression and emit sanitized local diagnostics with
  operation/cause kind only. Original causes remain in typed persistence errors.
- Expiry refreshes while mounted with bounded timers (no 60-day timeout overflow)
  and on app resume/browser visibility changes through `useAppIsActive`.
  Providers clean up timers and observers on unmount. No per-placement effects.

This owner is separate from appearance and hosted account state: the preference
is promotional UX policy, not a skin or a server-side entitlement. Existing
AsyncStorage/query conventions are reused without coupling the two systems.

Verification: `npx jest src/hosted-promotion --runInBand` exercises hydration,
ordering, restart, boundary/repeated dismissal, invalid data and safe failures.
`npx jest src/components/ActionsArea.test.tsx --runInBand` covers the plain web
action with pending/saved/failed preference reads, dismissal/remount, native
suppression, and loading/preparing/share/restore/view/renew/provisioning behavior
through the real component and promotion provider with injected storage.
`CONDUIT_WEB_URL=http://127.0.0.1:8094 node visual/verify-hosted-promotion.mjs`
drives actual Home/setup controls and browser visibility events with a fixed
clock, including Home CTA -> setup -> Back after either placement is dismissed,
reload, saved dismissal and preference read failure, at desktop (1280px), mobile
(390px) and narrow (320px) widths. It checks a usable, in-viewport plain action
without a close control, unchanged saved preference, retained navigation and a
no-flash hydration observer. Native resume wiring reuses `useAppIsActive`; the
Jest Expo event-emitter stub is not
used as a substitute for real native lifecycle verification.
