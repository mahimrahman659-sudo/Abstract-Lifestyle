# CUSTOMER_ACTIVITY_PHASE3A_IMPLEMENTATION_REPORT.md

Phase 3A — consent-aware storefront tracking + Phase 2C follow-ups (M-1, L-1)
Status: IMPLEMENTED AND LOCALLY VERIFIED — awaiting independent review.
No commits, pushes, merges, deploys, index/DML operations or flag changes were made.

- Worktree: `C:\Users\mahim\AppData\Local\Temp\opencode\abstract-activity-phase1a`
- Branch / HEAD: `activity/phase1a` @ `bd9ff05` (unchanged this phase)
- Base: `bd9ff05` (Phase 2C). All Phase 3A work is uncommitted working-tree changes.
- Feature flags: `ACTIVITY_EVENTS_ENABLED=false`, `ADMIN_ACCESS_AUDIT_LEGACY_ENABLED=false`,
  `NEXT_PUBLIC_ACTIVITY_TRACKING=false` (new, default off) — no flag was flipped.

---

## 1. Phase 2C follow-up resolutions (Task A)

### M-1 — schema lacks action <-> field cross-validation

- NEW `server/src/schemas/admin-access-audit.schema.ts`:
  - Closed enums for `action` (list / detail families) and `result` values.
  - Zod `superRefine` cross-field rules:
    - list actions require `resultCount` + `page` and forbid `target*` fields;
    - detail actions require exactly their own target (`auditId` or
      `customerId`/`orderId` as applicable) and forbid bulk fields
      (`resultCount`, `page`, other targets).
  - `clampAuditMetadata` helper: write-time bounds for every field.
- `server/src/services/admin-access-audit.service.ts`: parses input with the
  new schema and clamps metadata BEFORE `Model.create` (L-1 write-time clamp).
- NEW `server/test/admin-access-audit-integrity.test.ts`: superRefine accept /
  reject matrix + clamp behavior; registered in `test` and `test:db` scripts.
- Result: metadata fields are validated against the action being written at
  the only place records are created; unknown/oversized values never persist.

### L-1 — audit metadata bounds vs unbounded `query.page`

- Resolved by the same write-time clamp: `page` (and every other metadata
  field) is bounded when the record is created, so no later read path can
  observe an unbounded value from a write. Query-side reads were already
  bounded in Phase 2C (validated pagination in admin read controllers).
- Owner already approved 365-day retention; this change does not touch TTLs.

---

## 2. Phase 2C review §9 amendment dispositions

| # | Review §9 requirement | Disposition | Evidence |
|---|---|---|---|
| 1 | Cross-tab consent sync (`storage` event) — mandatory | DONE | `client/lib/consent/tracking-consent.ts`: `subscribeConsent` listens to `window` `storage` (cross-tab) and a document-level `al:consent-changed` event (same-tab); test covers write -> notify -> cross-tab -> unsubscribe |
| 2 | Pending-queue cancellation on deny — mandatory | DONE | `ActivityTracker`: consent subscription + active-state mirror call `queue.clear()` + `attemptsRef.clear()` on rejection/withdrawal; `flush()` re-checks consent and clears before any send; beacon path included |
| 3 | Consent-cache invalidation hook — mandatory | DONE (exceeded) | Chosen option: NO cache at all. `ingestClientEvents` calls `verifyConsentForIngest` directly on every batch (`server/src/services/activity.service.ts:248`). Zero staleness window; the review's cache+invalidation alternative is moot |
| 4 | Explicit retry policy — mandatory | DONE (per prompt) | Prompt-specified bounded policy, documented in code: `isRetryableStatus` = network (`undefined`) or 5xx except 503 -> exactly one retry via `queue.retry`; 429/4xx/503 terminal, silent drop; `sendBeacon` never retries (no custom headers, cookie auth only) |
| 5 | D1 consent model | DONE | Opt-in / default-deny: no record or stale `consentVersion` => denied, both client (`hasTrackingConsent`) and server (default-deny gate) |
| 6 | Never read form inputs | DONE | Only free text that can enter an event is the disclosed search `query` (from URL state, <= 100 chars). `ClientEventInput` is a fixed whitelist; no address/phone/payment/keystroke reads anywhere |
| 7 | Anonymous consent-record asymmetry (documented limitation) | ACCEPTED | See §7 limitations |
| 8 | Banner copy sign-off (gate) | PENDING OWNER | Banner + `/privacy/preferences` implemented; final wording sign-off remains an owner gate before activation |

---

## 3. Consent architecture

### Server (authoritative)

- Collection `activity_consent` (`server/src/models/activity-consent.model.ts`):
  `{kind: 'user'|'anon', identity, enabled, consentVersion, at}` with unique
  index `consent_kind_identity_unique`.
- `TRACKING_CONSENT_VERSION = 1`: records with an outdated version deny.
- `server/src/services/activity-consent.service.ts`:
  - `recordConsent` — upsert per identity; identity resolved server-side from
    the verified cookie when present (client-supplied id never overrides a
    cookie identity).
  - `verifyConsentForIngest` — returns granted only when EVERY identity in the
    batch (cookie `userId` and/or batch `anonymousIds`) has a current,
    granted record. No cache; no shared lookup between identities.
- Endpoint `POST /api/events/consent` (`event.routes.ts` -> handler
  `setTrackingConsentHandler`, schema `eventConsentSchema`): `enabled`,
  optional format-checked `anonymousId`, optional `consentVersion`; refuses
  requests with neither cookie nor anonymousId.
- Ingest gate (`server/src/services/activity.service.ts`): after the interim
  client `consent:true` flag check and BEFORE any read/write, the service
  runs `verifyConsentForIngest`. Not granted => `{status:'consent_denied',
  accepted:0, deduped:0}` — zero writes, zero index reads of event data.
- Separate records per identity: login never merges or rewrites pre-login
  anonymous records (no retroactive association).
- Retention: consent records persist until changed (they are the standing
  authorization); independent of the 90-day activity TTL.

### Client (never authoritative)

- `client/lib/consent/tracking-consent.ts` — local store:
  - `al_tracking_consent` (`{state, consentVersion, synced}`), `CONSENT_VERSION=1`;
  - identifiers (`al_anon_id`, `al_session_id` with 30-min rotation) are
    created ONLY after a grant (`ensureAnonymousId` called from accept);
  - `hasTrackingConsent()` requires a stored grant at the current version;
  - `subscribeConsent` — same-tab document event + cross-tab `storage` event;
  - `setConsentEventTarget` test seam (headless notification tests);
  - `clearTrackingIds` on acknowledged withdrawal.
- `client/lib/consent/consent-actions.ts` — accept / reject / resync ordering:
  - ACCEPT: create ids -> local grant -> notify -> `POST /api/events/consent`;
    on POST failure the local grant stands but ingest stays default-deny
    (server record missing), so a failed sync cannot leak events.
  - REJECT: local deny FIRST (tracker clears queue via notification) ->
    POST denial -> only after server ack are identifiers removed.
  - `syncTrackingConsent` re-posts on mount when `synced` is false.
- `client/lib/api/tracking.ts` — `postTrackingConsent`, `postTrackingEvents`.
- UX: `components/providers/ConsentManager.tsx` (first-visit banner),
  `components/privacy/PrivacyPreferences.tsx` + `app/privacy/preferences/page.tsx`
  (grant/withdraw), linked from `app/privacy/page.tsx`.
- Wired in `components/providers/Providers.tsx`: `<ConsentManager />` +
  `<ActivityTracker />`.

---

## 4. Event taxonomy (closed enum, client subset)

`CLIENT_ACTIVITY_EVENT_TYPES` (server-authoritative; anything else is
rejected at the schema edge):

1. `page.view`
2. `product.view`
3. `product.impression`
4. `search.performed`
5. `filter.applied`
6. `sort.changed`
7. `cart.checkout_clicked`
8. `checkout.viewed`

Server-only types (`auth.*`, `cart.add/update/remove/clear`, etc.) remain
rejected from client input exactly as in Phase 1B.

---

## 5. Storefront instrumentation map

| Event | Emitter | Trigger | Payload fields |
|---|---|---|---|
| `page.view` | `ActivityTracker` route effect | pathname change on tracked routes | `path`, ids, `device`, `referrerDomain` |
| `product.view` | `components/tracking/ProductViewTracker.tsx` | product page mount | `productId`, `path` |
| `product.impression` | `ProductsView` effect | first render of each product id per mount, max 20/grid | `productId`, `path` |
| `search.performed` | `ProductsView` effect | non-empty `search` present or changes (covers Header landing and in-page submit) | `query` (trimmed <= 100), `path` |
| `filter.applied` | `ProductsView` effect | in-page filter-state change only (not on mount) | `query` = allowlisted summary (`category/minPrice/maxPrice/size/color`), `path` |
| `sort.changed` | `ProductsView` effect | in-page sort change incl. back to `newest` | `query` = sort value, `path` |
| `cart.checkout_clicked` | `CartPageClient` (both checkout buttons) | click before `router.push('/checkout')` | `path: '/cart'`, `quantity` = line count |
| `checkout.viewed` | `CheckoutClient` | mount | `path: '/checkout'` |

Central path: `trackEvent(partial)` (`ActivityTracker.tsx:50`) -> consent +
`isTrackedPath` allowlist + dedupe (30 s sessionStorage window for views,
2 s in-memory window for others) -> `EventQueue` (cap 50, batch 20) -> 5 s
fetch flush / `visibilitychange` beacon flush.

---

## 6. Safeguards and privacy controls

- Kill switches: `NEXT_PUBLIC_ACTIVITY_TRACKING` must be exactly `"true"`
  (documented in `client/.env.example`, default `false`); server
  `ACTIVITY_EVENTS_ENABLED` stays `false`. Either off => zero client sends
  and zero server persistence.
- Default-deny on BOTH sides: local flag absent/stale => no emission;
  server record absent/stale/denied => `consent_denied`, zero writes.
- No tracking before consent: identifiers are created only after a grant;
  pre-consent there are no ids and no event network calls (fetch path is
  gated by `isActive()` which requires the local grant + flag).
- Withdrawal: local deny clears the queue immediately (same-tab and
  cross-tab); already-sent events are unrecoverable (documented); purge
  script for stored events stays a separate owner-run operation.
- Bounded payloads: closed enum, fixed field whitelist (`.strip()`), path
  allowlist, `query` <= 100, no IP / raw UA / full referrer (hostname only)
  / form fields / PII in events; `device` is a coarse enum.
- Queue limits: queue <= 50, batch <= 20; one retry only for transient
  failures (network / 5xx except 503); 429/4xx/503 terminal; beacon never
  retries. Tracking failures never throw into UI code (`trackEvent` catches).
- Analytics isolation: all drops are silent; UI is unaffected by tracker
  state; consent POST failures never block navigation or checkout.

---

## 7. Known limitations

1. Anonymous consent asymmetry (accepted per review §9): an anonymous grant
   is keyed to a device-local id; another browser has no record (default-deny
   there until the banner is answered). If the consent POST fails after a
   local grant, the server record is missing => events are withheld until a
   successful resync (fail-safe, not fail-open).
2. `search.performed` also fires when a results URL is reloaded or remounted
   with a query (Header searches land on a fresh mount, which must count);
   reloads of the same results page therefore re-assert the search once per
   view. Filter/sort events do NOT have this property (mount is skipped).
3. `product.impression` = rendered in the grid (not viewport intersection),
   once per product per mount, capped at 20 per grid render.
4. In-memory retry state is per-tab and lost on reload (best-effort by
   design; terminal drops are accepted data loss).
5. Beacon path cannot carry custom headers; auth relies on same-origin
   cookies (`sameSite=lax`) exactly as designed in Phase 1A.
6. Banner copy / privacy wording sign-off is still an owner gate.

---

## 8. Test results (exact commands, all exit 0)

Server (disposable mongod on `127.0.0.1:27018`, `MONGODB_TEST_MODE=disposable`):

```
npm run type-check          # 0
npm run type-check:test     # 0
npm run lint                # 0
npm test                    # 0 - tests 316, pass 316, fail 0, suites 51 (246.0 s)
```

Baseline for comparison: Phase 2C review recorded 293/293 across 47 suites;
this phase adds 23 tests / 4 suites (new: `admin-access-audit-integrity`,
`activity-consent`, plus new describe blocks in updated suites).

Client:

```
npm run type-check          # 0
npm run lint                # 0
npm test                    # 0 - tests 63, pass 63, fail 0
                            #   (49 baseline + 14 new: tracking-consent, tracker-core)
npm run build               # 0 (NEXT_PUBLIC_SITE_URL=https://abstract-lifestyle.vercel.app)
```

Repository hygiene:

```
git diff --check            # 0 (autocrlf LF/CRLF warnings only, no content errors)
secret scan (all changed non-md files)   # 0 hits
git diff -- "*lock*"                      # no lockfile changes
package.json diffs                       # test-script registrations only; no new dependencies
worktrees: original C:\Project\Abstract Lifestyle  # 2e433df, 71 entries (untouched)
           payment worktree                         # e4f0a5b (untouched)
temp files: server/utf8-check.mjs deleted; scan script lives outside the repo
```

Encoding note: an intermediate PowerShell round-trip corrupted
`client/components/catalog/ProductsView.tsx` (invalid UTF-8, caught by
Turbopack build). The file was reverted to HEAD and re-instrumented with
encoding-safe edits; a strict UTF-8 validation pass over all changed client
and server source files now reports 0 invalid files.

---

## 9. Changed-file inventory and commit allowlists

No commit was made. Proposed allowlists — each commit needs SEPARATE
explicit owner authorization; owner chooses single vs split.

### Option A — one commit (simplest)

All Phase 3A files (19 modified + 15 new entries, directories included, plus this report):

Modified:
`client/.env.example`, `client/app/privacy/page.tsx`,
`client/app/products/[slug]/page.tsx`, `client/components/cart/CartPageClient.tsx`,
`client/components/catalog/ProductsView.tsx`, `client/components/checkout/CheckoutClient.tsx`,
`client/components/providers/Providers.tsx`, `client/lib/types/api.ts`,
`client/package.json`, `server/package.json`,
`server/src/controllers/event.controller.ts`, `server/src/routes/event.routes.ts`,
`server/src/schemas/activity.schema.ts`, `server/src/services/activity.service.ts`,
`server/src/services/admin-access-audit.service.ts`,
`server/test/activity-endpoint.test.ts`, `server/test/activity-indexes.test.ts`,
`server/test/activity-ingest.test.ts`, `server/test/helpers/activity.ts`

New:
`client/app/privacy/preferences/`, `client/components/privacy/`,
`client/components/providers/ActivityTracker.tsx`,
`client/components/providers/ConsentManager.tsx`, `client/components/tracking/`,
`client/lib/__tests__/tracker-core.test.ts`,
`client/lib/__tests__/tracking-consent.test.ts`, `client/lib/api/tracking.ts`,
`client/lib/consent/`, `client/lib/tracking/`,
`server/src/models/activity-consent.model.ts`,
`server/src/schemas/admin-access-audit.schema.ts`,
`server/src/services/activity-consent.service.ts`,
`server/test/activity-consent.test.ts`,
`server/test/admin-access-audit-integrity.test.ts`,
plus `CUSTOMER_ACTIVITY_PHASE3A_IMPLEMENTATION_REPORT.md`

### Option B — ordered split (3 commits)

1. 2C follow-ups (M-1/L-1): `admin-access-audit.schema.ts`,
   `admin-access-audit.service.ts`, `admin-access-audit-integrity.test.ts`
2. Server consent: consent model/service, `activity.schema.ts`,
   `activity.service.ts`, `event.routes.ts`, `event.controller.ts`,
   `activity-consent.test.ts`, updated ingest/endpoint/indexes tests,
   `helpers/activity.ts`
3. Client tracking + report: all `client/**` files, `server/package.json`
   (registers both new suites), this report
   — note: `server/package.json` touches suites from commits 1+2, so under
   Option B it must land in commit 3 (or be split); Option A avoids this.

Excluded from every option: payment files, lockfiles, `.env` files with
secrets, Render/Vercel/GitHub settings.

---

## 10. Rollout prerequisites (unchanged or new)

1. Independent review of this phase (this report) — pending.
2. Separate authorization for each commit; push authorization separate again.
3. Production deploy only via validated preview promotion; record current
   production deployment as rollback target first (standing rule).
4. Audit-enforcement activation remains NO-GO until the owner completes the
   four-index production rollout (`audit_auditId_unique`, `audit_at_ttl`,
   `audit_admin_at`, `audit_target_at`) — unchanged from Phase 2C §10.
5. Client tracking activation (separate, later decision): set
   `NEXT_PUBLIC_ACTIVITY_TRACKING=true` in Vercel env only after banner copy
   sign-off; `ACTIVITY_EVENTS_ENABLED` remains a separate Phase 4 decision.
6. Consent endpoint requires no new env vars; `activity_consent` is a
   net-new collection (rollback = stop reading; unique index rollout follows
   the same net-new-collection policy as before, disposable-tested locally).
7. Health smoke after any server deploy: `{ok:true,transactions:true}` with
   no `activityIndex` key while flags are off.

---

## 11. GO / NO-GO

| Decision | Verdict | Notes |
|---|---|---|
| Local commit (Option A or B) | **GO, pending explicit authorization** | All gates green: server 316/316, client 63/63 + build, lint/type-check 0/0, `git diff --check` clean, secrets 0, no lockfile/dependency drift, flags untouched, worktrees preserved |
| Push to `origin/activity/phase1a` / `origin/main` | **HOLD** — separate authorization required | Not attempted |
| Render / Vercel production deploy | **HOLD** — separate authorization + preview promotion + rollback-target recording | Not attempted; both flags default false so a deploy of this code changes nothing observable |
| Flip `ADMIN_ACCESS_AUDIT_LEGACY_ENABLED=true` | **NO-GO** (unchanged) | Until four-index production rollout |
| Activate client tracking (`NEXT_PUBLIC_ACTIVITY_TRACKING=true`) | **NO-GO** until review + banner copy sign-off | Code complete; activation is a later, separate decision |
| Flip `ACTIVITY_EVENTS_ENABLED=true` | **NO-GO** (Phase 4 decision, unchanged) | Not part of this phase |

---

## 12. Post-review corrections (Phase 3A finalization)

Independent review verdict: PASS WITH CONDITIONS (F-1..F-7). The following
corrections are folded into this phase's commit boundaries:

| Finding | Disposition | Where |
|---|---|---|
| **F-1** first-visit Reject sent an identity-less consent POST (server 400) and re-attempted it on every mount | **FIXED.** A rejection with no server identity (no anonymous id, not signed in) is persisted locally and marked synced — nothing is POSTed (default-deny already covers it). A denial IS posted whenever an identity exists (anonymous id and/or login cookie), so existing grants are always overridden. syncTrackingConsent repairs stored identity-less denials without requests. | `client/lib/consent/consent-actions.ts` + callers pass `userId` from `useAuth` |
| **F-7** consent banner/tracking ignored the server flag | **FIXED.** New public `GET /api/events/config` → `{trackingEnabled}` (no-store, no identity). Client resolves availability once per page load (client build flag AND server flag); while pending/unavailable: no banner, no prompt, no identifiers, no events, no heartbeats, no consent retries. Fail-safe: 404 (older backend), network or parse failure = disabled. Preferences page stays reachable and shows a truthful "unavailable" state without accept/reject actions. | `server/src/{routes,event.controller}`, `client/lib/tracking/availability.ts`, `ConsentManager`, `PrivacyPreferences`, `ActivityTracker` |
| **F-2** `checkout.viewed` comment overstated dedup | **FIXED** (comment corrected: 2 s in-memory window, refresh re-fires). | `CheckoutClient.tsx` |
| **F-3** `search.performed` re-fires on reload | **ACCEPTED** — documented semantic ("search results view"); Header cross-page searches require mount firing. | §7 limitation retained |
| **F-4** prior-phase report files invalid UTF-8 | **DEFERRED** — out of scope per assignment (historical docs, not Phase 3A deliverables). | — |
| **F-5** payment browser suite strict-mode failure | **CORRECTED (test-only)** — the still-applicable `e4f0a5b` locator scoping applied to `client/tests/payment.browser.mjs`; no application behavior touched. Proposed as a separate commit boundary (not part of the three Phase 3A commits). | `client/tests/payment.browser.mjs` |
| **F-6** blocked-storage crash | **PARTIAL** — consent module hardened (storage getters guarded → fail-safe undecided/inert, unit-tested). The first throw originates in the pre-existing `CartProvider` guest-cart read: **deferred** (explicitly out of scope: no CartProvider refactoring). | `tracking-consent.ts` |

Verification of these corrections: client unit tests `consent-actions`
(9 cases) + extended `tracking-consent` (F-6), server config-endpoint test,
focused consent suite 36/36, full server suite 317/317, and browser-network
probes (first-visit rejection, disabled-banner, cross-tab, withdrawal) —
evidence in `CUSTOMER_ACTIVITY_PHASE3B_IMPLEMENTATION_REPORT.md`.

## 13. Appendix — commands executed (non-destructive)

```powershell
# verification (this phase)
git status --porcelain; git diff --check; git log --oneline -8
node utf8-check.mjs (strict TextDecoder pass over changed sources; file deleted after)
server: npm run type-check; npm run type-check:test; npm run lint; npm test   # 0/0/0 - 316/316
client: npm run type-check; npm run lint; npm test; npm run build             # 0/0 - 63/63 - 0
scan script (outside repo): secret patterns, lockfile diff, package.json diff # 0 hits / none / scripts only
git -C <original worktree> rev-parse/status   # 2e433df, 71 entries (read-only)
git -C <payment worktree> rev-parse           # e4f0a5b (read-only)
```

No MongoDB production access, no index/TTL/DML operations, no dependency or
lockfile changes, no `.env` reads, no flag changes, no commits/pushes/deploys.
