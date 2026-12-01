# HOMEPAGE_PREMIUM_REDESIGN_FINAL_REFINEMENT_REPORT.md

**Mode:** Build — scoped corrective implementation
**Branch:** `feature/premium-homepage-redesign`
**Worktree:** `C:\Users\mahim\AppData\Local\Temp\opencode\premium-homepage`
**Base commit:** `44638b1413549d6f18a8ed8e867087d8702cb3f5` — verified `git merge-base --is-ancestor 44638b1 HEAD` → **exit 0**
**Preceding artefacts:** `HOMEPAGE_PREMIUM_REDESIGN_REPORT.md` (implementation), `HOMEPAGE_PREMIUM_REDESIGN_INDEPENDENT_REVIEW.md` (verdict: PASS WITH CONDITIONS)
**Status:** Corrections implemented and verified. **Not committed, not pushed, not merged, not deployed.** Stopping for human visual approval.

---

## 1. Findings resolved

| Ref | Finding | Status | How |
|---|---|---|---|
| **M-1** | Campaign image management permanently disconnected | **RESOLVED** | `EditorialCampaign` now accepts `image?: AdminImageAsset \| null`; `page.tsx` passes `siteImages['promo-1'] ?? null` through to it. The admin slot is live again — an owner upload or clear takes effect on the next revalidation with **no code change**. Text-led composition is preserved whenever the slot is empty. |
| **M-3** | No error fallback on hero and category images | **RESOLVED** | New shared client primitive `ManagedImage` (missing URL → fallback; failed request → fallback with the `<img>` removed, so no retry loop). Wired into **hero**, **category thumbnails**, **editorial campaign**, and it is now the single failure path behind `ProductImage` (product cards). One shared `ImageGlyph` mark is used by every neutral fallback. |
| **L-1** | Three unused icon exports | **PARTIALLY RESOLVED — review corrected** | Independent verification showed `ExchangeIcon` **is** used (`app/products/[slug]/page.tsx` lines 14 and 23, `productTrustIcons`), so the review's L-1 was wrong for that icon. **`StarIcon` and `TruckIcon` were genuinely unused and have been removed.** `ExchangeIcon` is retained. |
| **L-3** | Mobile menu links 40 px | **RESOLVED** | `py-2.5` → `py-3` on all seven mobile-menu targets → **44 × 44 px verified at 390 × 844 and 320 × 568**. |
| **L-4** | Performance report conflated two measurement runs | **RESOLVED** | §12 of the implementation report rewritten: two independent local runs reported separately, both LCP results recorded, transfer-size increases preserved exactly, production numbers demoted to context, **no production performance improvement claimed**. Executive-summary table corrected (console-error row no longer compares production to local). |
| — | Missing category / product / campaign photographs | **DOCUMENTED** | §11 of the implementation report now carries a complete missing-photography table (see §5 below). |

**Explicitly not fixed in this round** (per Task 5): the cold-PDP `product.view` gap and the `payment.browser.mjs` locator race — both recorded as maintenance tickets in §7.

**Not a finding, but recorded:** an intermediate height of 388 px was measured for the configured-image editorial block because `lg:py-16` and `lg:py-12` competed in the Tailwind cascade. Fixed by *choosing* the padding class instead of overriding it → **356 px** (target 280–380).

---

## 2. Before / after evidence

### 2.1 Editorial campaign — three configuration states

| State | `promo-1` | Section height @1440 | Composition | Broken images | Page overflow |
|---|---|---|---|---|---|
| **A — not configured** (preview default) | `null` | **325 px** | centred text-led, `textAlign: center`, single column `1184px` | 0 | 0 |
| **B — configured (valid)** | Cloudinary campaign URL | **356 px** | two columns `577.75px / 550.23px`, `textAlign: start`, image `559×184` loaded | 0 | 0 |
| **C — configured but failing** | Cloudinary URL that 404s | **356 px** (identical to B) | same two-column grid, neutral sage fallback panel, `imgCount: 0` | 0 | 0 |

States B and C share an identical section height → a failed campaign asset causes **zero layout shift**. State A keeps the approved centred composition.

### 2.2 Image-failure sweep (every `/_next/image` forced to 404)

| Measurement | Healthy | Forced failure | Δ |
|---|---|---|---|
| Hero section | 540 px | 540 px | **0** |
| Category section | 199 px | 199 px | **0** |
| New Arrivals section | 484 px | 484 px | **0** |
| Editorial section | 388 px* | 388 px* | **0** |
| Trust section | 363 px | 363 px | **0** |
| Broken images | 0 | **0** | — |
| Hero fallback shown | false | **true** (brand panel) | ✓ |
| Product placeholders | 2 | **3** (all cards fall back) | ✓ |
| Category icon tiles | 5 | **7** (all tiles fall back) | ✓ |
| Editorial fallback | false | **true** (sage panel) | ✓ |
| Page overflow | 0 | **0** | — |
| **`layoutStable` / `pass`** | — | — | **true / true** |

\* measured before the padding fix; the fix changed both healthy and failed heights equally, and the post-fix healthy/failed pair is 356 / 356 (state B vs state C above).

### 2.3 Missing URL (no asset configured)

| Check | Result |
|---|---|
| Hero `src = null` → `<img>` absent | **true** |
| Brand panel fallback rendered with correct `aria-label` | **true** — "Abstract Lifestyle new collection" |
| Broken images on page | **0** |
| Hero section height | **540 px — identical to the loaded state** |
| Page overflow | **0** |

Covered equivalently for the other slots: 2 product cards with `image: null` render placeholders, 5 categories without imagery render icon tiles, `promo-1 = null` renders the text-led block.

### 2.4 Mobile navigation touch targets

| Viewport | Min target | All ≥ 44 px | Menu overflow | Page overflow (open / closed) | Closed: focusable |
|---|---|---|---|---|---|
| 390 × 844 | **44 px** | **true** | `auto`, client 445 / scroll 445 (no clipping) | 0 / 0 | **0** (`visibility: hidden`) |
| 320 × 568 | **44 px** | **true** | `auto`, client 445 / scroll 445 | 0 / 0 | **0** |

`aria-expanded` false→true→false and `aria-label` Open menu→Close menu verified. Menu animation, keyboard reachability and reduced-motion support preserved.

### 2.5 Structural audit (9 widths, final build)

**0 issue widths / 9** — no overflow, no clipped text, no broken images, exactly one `<h1>`, zero touch targets under 24 px, zero non-auth console errors, 7 categories in 1 row, announcement 32 px, hero CTA inside the first mobile viewport.

### 2.6 Design preserved (Task 5)

Palette (forest `#123524` / cream `#F2EFE7` / sage `#A7B49E`), Plus Jakarta Sans + Inter, editorial split hero, compact category rail (1 row @ all widths, 112/76 px circles), New Arrivals immediately after categories, 4:5 borderless product cards, consolidated trust section, dark-green footer — **all unchanged**. Section heights: hero 540, categories 199, new arrivals 484, editorial 325/356, trust 363, footer 334 @1440.

---

## 3. Exact changed-file inventory

### 3.1 Touched by this refinement round (9)

| File | Change |
|---|---|
| `client/components/ui/ManagedImage.tsx` | **NEW** — shared client image with missing-URL and failed-request fallbacks; exports `ImageGlyph` |
| `client/components/catalog/ProductImage.tsx` | delegates the failure path to `ManagedImage`; placeholder uses shared `ImageGlyph` |
| `client/components/home/Hero.tsx` | hero photograph rendered through `ManagedImage`, brand panel as fallback |
| `client/components/home/ShopByCategory.tsx` | category thumbnails rendered through `ManagedImage`, icon tile as fallback |
| `client/components/home/EditorialCampaign.tsx` | accepts `image`; two-column layout when configured, centred text-led when not; neutral panel fallback; padding chosen (not overridden) to hold 356 px |
| `client/app/page.tsx` | passes `siteImages['promo-1'] ?? null` to `EditorialCampaign` |
| `client/components/layout/Header.tsx` | mobile-menu targets `py-2.5` → `py-3` (44 px); open state `max-h-[85vh] overflow-y-auto`, closed `max-h-0 overflow-hidden` |
| `client/components/ui/icons.tsx` | removed `StarIcon`, `TruckIcon` (**`ExchangeIcon` retained — it is used**) |
| `HOMEPAGE_PREMIUM_REDESIGN_REPORT.md` | §1 executive table, §5.7, §11 image audit + missing-photography table, §12 performance correction, §16 limitation 2 |

### 3.2 Full working-tree state (`git status --porcelain`)

```
 M client/app/globals.css                       M client/components/layout/AnnouncementBar.tsx
 M client/app/layout.tsx                        M client/components/layout/Footer.tsx
 M client/app/page.tsx                          M client/components/layout/Header.tsx
 M client/components/catalog/ProductCard.tsx    M client/components/ui/BrandPanel.tsx
 M client/components/catalog/ProductImage.tsx   M client/components/ui/icons.tsx
 D client/components/home/ContactStrip.tsx      M client/config/site.ts
 M client/components/home/Hero.tsx              M client/lib/api/server.ts
 M client/components/home/NewArrivals.tsx       M client/lib/catalog/grid.ts
 D client/components/home/PromoBanner.tsx       M client/components/home/trust-icons.ts
 M client/components/home/SectionHeading.tsx    D client/components/home/TrustStrip.tsx
 M client/components/home/ShopByCategory.tsx
?? HOMEPAGE_PREMIUM_REDESIGN_INDEPENDENT_REVIEW.md
?? HOMEPAGE_PREMIUM_REDESIGN_REPORT.md
?? HOMEPAGE_PREMIUM_REDESIGN_FINAL_REFINEMENT_REPORT.md
?? client/components/home/EditorialCampaign.tsx
?? client/components/home/TrustSection.tsx
?? client/components/ui/ManagedImage.tsx
```

`git diff --stat`: **21 files changed, 619 insertions(+), 559 deletions(-)**
Backend (`/server`) files changed: **0** · Config / lockfile / `.env` / `next.config` / `tsconfig` changes: **0** · Secrets in diff: **none** · Worktrees preserved: **6 / 6**

---

## 4. Updated commit allowlist

**26 required paths** (21 tracked + 5 untracked):

```
HOMEPAGE_PREMIUM_REDESIGN_REPORT.md
HOMEPAGE_PREMIUM_REDESIGN_FINAL_REFINEMENT_REPORT.md
client/app/globals.css
client/app/layout.tsx
client/app/page.tsx
client/components/catalog/ProductCard.tsx
client/components/catalog/ProductImage.tsx
client/components/home/ContactStrip.tsx            (delete)
client/components/home/EditorialCampaign.tsx        (new)
client/components/home/Hero.tsx
client/components/home/NewArrivals.tsx
client/components/home/PromoBanner.tsx              (delete)
client/components/home/SectionHeading.tsx
client/components/home/ShopByCategory.tsx
client/components/home/TrustSection.tsx             (new)
client/components/home/TrustStrip.tsx               (delete)
client/components/home/trust-icons.ts
client/components/layout/AnnouncementBar.tsx
client/components/layout/Footer.tsx
client/components/layout/Header.tsx
client/components/ui/BrandPanel.tsx
client/components/ui/ManagedImage.tsx               (new)
client/components/ui/icons.tsx
client/config/site.ts
client/lib/api/server.ts
client/lib/catalog/grid.ts
```

**Optional (1), owner's discretion:**
```
HOMEPAGE_PREMIUM_REDESIGN_INDEPENDENT_REVIEW.md
```

**Excluded:** `.next/`, `node_modules/`, any `.env*`, lockfiles, everything under `/server`, everything under `client/tests/`, all evidence directories, `al-baseline` worktree.

Reconciliation: 21 tracked + 5 required untracked = **26**, plus 1 optional documentation file. `git diff --name-only` contains **0** `server/` paths.

---

## 5. Image replacement instructions

### 5.1 Blocking — campaign assets (owner action required before merge/deploy)

The storefront now reads the **`promo-1`** site-image slot for the editorial campaign block. The value currently configured there is unrelated third-party artwork (a competitor sale banner with a discount claim this store does not run), so it **must** be dealt with by the owner.

**Admin → Site Images → "Promo image 1" (`promo-1`)** — do **one** of:

1. **Replace** — click *Upload*, choose a real Abstract Lifestyle campaign photograph
   **1600 × 900 px** (landscape, product/lifestyle photography, no third-party branding,
   no discount claims). → the editorial block switches to the two-column image composition
   automatically within one revalidation (~60 s), with no code change.
2. **Clear** — click *Remove*. → the editorial block keeps the centred text-led composition.

**Admin → Site Images → "Promo image 2" (`promo-2`)** — **Clear** it. No homepage section
consumes this slot; the current value (a gold financial-growth chart) is unrelated and should
not sit in the admin library.

> No production image record was modified by this work — read-only GETs only. The local
> preview runs with `promo-1 = null` to show the recommended post-action state.

### 5.2 Category thumbnails — 5 missing (non-blocking)

Supply **400 × 400 px** thumbnails for **Lifestyle, Hoodies, T-shirts, Accessories, Bags**
via the category image field. Until then the icon fallback renders. Clothing and Men's Pant
currently reuse an active product photograph; dedicated thumbnails are optional.

### 5.3 Product photography — 2 missing (non-blocking)

Upload **900 × 1200 px** photos for **Oversized Fleece Hoodie** and **Everyday Heavyweight
T-Shirt** in Admin → Products. The refined placeholder renders meanwhile. No catalogue record
was altered.

### 5.4 Hero — present, optional improvement

`hero` slot holds a suitable but panoramic 1818 × 615 campaign photograph. A taller source
(~1600 × 1200) would give a stronger crop. Not blocking.

---

## 6. Test results

All commands run in the isolated worktree. `EXIT` = process exit code.

### Static gates (client)

| Command | EXIT | Result |
|---|---|---|
| `npm run type-check` (`next typegen && tsc --noEmit`) | **0** | PASS |
| `npm run lint` (`eslint`) | **0** | PASS |
| `npm run build` — `NEXT_PUBLIC_ACTIVITY_TRACKING=false` | **0** | PASS (run twice: intermediate + final preview) |
| `npm run build` — `NEXT_PUBLIC_ACTIVITY_TRACKING=true` | **0** | PASS (disposable consent build) |

Server gates were **not** re-run: `git diff --name-only` shows **0 files under `/server`**;
the previous session's run stands (type-check / type-check:test / lint / build exit 0,
`npm test` **363/363**, 0 fail, 0 skip).

### Automated tests

| Suite | Pass | Fail | Skip | EXIT |
|---|---|---|---|---|
| client `npm run test` (12 files, 13 suites) | **87** | 0 | 0 | 0 |
| `npm run test:browser` (account) | **7** | 0 | 0 | 0 |
| `npm run test:catalog` | **6** | 0 | 0 | 0 |
| `npm run test:payment` — 3 consecutive runs | **12** | 0 | 0 | 0 / 0 / 0 |
| `npm run test:consent` (tracking-enabled build) | **7** | 0 | 0 | 0 |
| homepage interaction suite | **23** | 0 | 0 | 0 |
| **Total** | **142** | **0** | **0** | — |

No flake observed in this round (the pre-existing locator race — see §7 — did not recur).

### Focused refinement verification

| Check | Scope | Result |
|---|---|---|
| Campaign state A (missing URL) | text-led, height 325, centred, 0 broken, 0 overflow | **PASS** |
| Campaign state B (valid URL) | image column, height 356, image `559×184` loaded, 0 broken | **PASS** |
| Campaign state C (valid-looking URL that 404s) | fallback panel, height **356 = B**, grid intact, 0 broken | **PASS** |
| Forced `/_next/image` 404 across the page | `layoutStable: true`, all section deltas **0**, hero + 3 product placeholders + 7 category tiles + editorial fallback, 0 broken | **PASS** |
| Hero missing URL (`hero` slot cleared) | brand panel with correct `aria-label`, height **540 = loaded state**, 0 broken, 0 overflow | **PASS** |
| Mobile menu touch targets | 44 px min at 390 × 844 **and** 320 × 568; all targets ≥ 44 × 44 | **PASS** |
| Mobile menu accessibility | closed `visibility: hidden`, 0 focusable, `aria-expanded`/`aria-label` toggles, open menu scrollable (445/445, no clipping) | **PASS** |
| Keyboard navigation | **14/14** tab stops with a visible focus outline | **PASS** |
| Reduced motion | all sampled transition durations `1e-05 s` (suppressed) | **PASS** |
| Overflow @ 320/360/390/430/768/1024/1280/1440/1920 | **0 px at every width**, menu open and closed | **PASS** |
| Structural audit (9 widths) | **0 issue widths / 9** | **PASS** |
| Consent preservation | banner shown before decision; default-deny; withdrawal; cross-tab; server-flag-off — **7/7** | **PASS** |
| Analytics preservation | total **3** events (`session.presence` ×2, `page.view` ×1); hover/scroll batch **empty**; repeat route load emits **no duplicate** `page.view`; **0** unexpected types; **0** sensitive payload keys; homepage impressions **0** (unchanged semantics) | **PASS** |

### Test infrastructure (disposable)

- Fixture API `127.0.0.1:4084` (`PROMO1` / `HERO` env overrides; default preview state = slots cleared).
- Redesign client `localhost:3033`; untouched baseline client `localhost:3034`.
- MongoDB replica set `:27018` and standalone `:27019` (unchanged, still up for the prior suites).
- Playwright from the existing global module — **no package installed**.
- Only processes owned by this session were stopped; no other session's processes were touched.

---

## 7. Remaining limitations

1. **Human visual approval is still PENDING.** The image-`read` tool was tested again this round and again returned unrelated content for a freshly captured screenshot. All screenshots in §8 therefore require a human to open them. Programmatic geometry/contrast/overflow checks were used in their place.
2. **Production `promo-1` / `promo-2` still hold the unsuitable assets.** The live Site Images API returned **429 Too Many Requests** on both attempts this round, so the current production values could not be re-verified beyond the earlier capture. The owner action in §5.1 is a **blocking pre-merge condition** — deploying this branch before that action would render the existing `promo-1` asset.
3. **Missing photography unchanged** — 5 of 7 category thumbnails, 2 of 3 active product photos (§5.2, §5.3). Non-blocking; fallbacks are now graceful.
4. **Curated collection discovery section remains omitted** (justified in the implementation report §5.8).
5. **No full assistive-technology / axe audit and no Lighthouse CLI run** — web vitals were captured with an equivalent `PerformanceObserver` harness.

### Maintenance tickets (recorded, deliberately not fixed in this round — Task 5)

| ID | Ticket | Origin |
|---|---|---|
| **MT-1** | `product.view` is never emitted on a **cold** PDP load: `ProductViewTracker`'s effect runs before `ActivityTracker` resolves server tracking availability and its deps never change. Works on SPA navigation. Affects baseline and production equally today. | Independent review **P-1** |
| **MT-2** | `client/tests/payment.browser.mjs:234` uses an unscoped `getByText('Cash on Delivery', { exact: true })` that resolves to 2 elements on both builds (checkout label + footer Payment column). Scope it to `page.locator('#main-content')`. | Independent review **L-2** |
| MT-3 *(observation)* | `/admin/activity` and `/admin/analytics` render no `<h1>` — identical on baseline and redesign. | Independent review **P-2** |
| MT-4 *(observation)* | Unauthenticated `/checkout` shows two `<h1>` ("Sign in" + "Checkout") — identical on both builds. | Independent review **P-3** |

---

## 8. Screenshot locations

Fresh captures from the final build (kept **outside** the repository):

```
C:\Users\mahim\AppData\Local\Temp\opencode\al-redesign-evidence\review\refine\
├── shots-20261130-180435\
│   ├── refine-20261130-180435-desktop-1440.png        (771,633 B)
│   ├── refine-20261130-180435-desktop-1920.png        (786,740 B)
│   ├── refine-20261130-180435-wide-1920x1080.png      (786,740 B)
│   ├── refine-20261130-180435-tablet-768.png          (702,486 B)
│   ├── refine-20261130-180435-mobile-390.png          (355,641 B)
│   ├── refine-20261130-180435-small-320.png           (296,032 B)
│   ├── refine-20261130-180435-closeup-hero.png        (547,818 B)
│   ├── refine-20261130-180435-closeup-categories.png  (32,023 B)
│   ├── refine-20261130-180435-closeup-new-arrivals.png(72,614 B)
│   └── refine-20261130-180435-closeup-footer.png      (43,230 B)
├── campaign-A.json / campaign-B.json / campaign-C.json / campaign-A-restored.json
├── image-failure-B.json          healthy vs forced-failure geometry + pass flag
├── a11y.json                     menu targets, keyboard, reduced motion, 9-width overflow
├── audit.json                    9-width structural audit (0 issue widths)
├── interactions.txt              23/23
└── analytics.json                consent/analytics preservation
```

Earlier evidence remains valid at `al-redesign-evidence\before\`, `...\after\`,
`...\review\20261130-110656\`.

---

## 9. Local preview URL

**http://localhost:3033/**

Disposable local preview of the final build (`NEXT_PUBLIC_ACTIVITY_TRACKING=false`, the
production default), fed by the read-only fixture API on `127.0.0.1:4084`.

| Preview state | How |
|---|---|
| **Default (currently running)** — hero photograph loaded, editorial block **text-led** | fixture `PROMO1=null` (this is the recommended state after the §5.1 admin action) |
| Editorial block with a campaign photograph | stop the fixture, relaunch with `PROMO1=<image url>`, restart after ~65 s (site-image cache window) |
| Current production asset (for reference only) | `PROMO1=captured` |
| Hero fallback | `HERO=null` |

Restart commands are recorded in §6 of the implementation report; the fixture source is
`al-redesign-evidence\fixture-api.mjs`.

---

## 10. Owner visual approval checklist

Open the screenshots in §8 (the automated checks cannot substitute for this):

- [ ] **Desktop 1440 / 1920** — hero, category row, New Arrivals, editorial band, trust band, footer all look premium and correctly spaced
- [ ] **Tablet 768** — category rail single row, product grid 3 columns, no cramped type
- [ ] **Mobile 390** — hero image + CTA inside the first viewport, category rail scrolls with a partial next item, 2-column product grid, menu opens with 44 px targets
- [ ] **Mobile 320** — no horizontal scroll, no clipped text, menu usable
- [ ] **Hero close-up** — Plus Jakarta Sans headline, campaign photograph crisp (not upscaled), pill + underlined CTAs
- [ ] **Category close-up** — 112 px circles, 7 in one row, 2 photographic / 5 icon tiles, labels aligned
- [ ] **New Arrivals close-up** — 4:5 borderless cards, aligned prices, `New` badge, refined placeholders on the two photo-less products
- [ ] **Footer close-up** — dark forest, six blocks, privacy + consent-preference links
- [ ] **Editorial block** — centred text-led composition is the intended default (§5.1 pending)
- [ ] Confirm the **missing-photography** list in §5 is acceptable to ship with

Then, before any commit:

- [ ] Perform the **§5.1 admin action** on `promo-1` and `promo-2` (blocking)
- [ ] Confirm the commit allowlist in §4 (26 required + 1 optional)
- [ ] Re-confirm `git diff --name-only` shows **0** `/server` paths
- [ ] Separately authorise the commit (nothing has been committed)

---

### Statement

I worked exclusively in my assigned worktree and branch, verified working directory, branch and HEAD before editing, used isolated ports (3033 / 3034 / 4084 / 27018 / 27019), isolated database paths and isolated evidence directories, terminated no process belonging to another session, edited no other session's source files, reset/stashed/cleaned/overwrote no other worktree, and preserved all 6 existing worktrees. No backend change, no production database access, no production image modification, no environment change, no index operation, no feature activation, no commit, no push, no merge and no deployment was performed. Every existing security, consent, analytics and payment control is preserved — 0 files under `/server`, 0 tracking files touched, consent suite 7/7, analytics emission identical to the pre-refinement state.

**Stopping for human visual approval and focused verification of these corrections.**
