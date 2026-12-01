# HOMEPAGE_PREMIUM_REDESIGN_REPORT.md

**Project:** Abstract Lifestyle — premium homepage UI/UX redesign
**Branch:** `feature/premium-homepage-redesign` (worktree `C:\Users\mahim\AppData\Local\Temp\opencode\premium-homepage`)
**Base commit:** `44638b1` — *Merge pull request #5 from mahimrahman659-sudo/release/customer-activity-center* (= `origin/main` at the time of work; verified with `git merge-base --is-ancestor origin/main feature/premium-homepage-redesign` → exit 0)
**Status:** Implemented, tested, visually audited. **Not committed, not pushed, not deployed.** Awaiting owner visual approval and independent regression review.

---

## 1. Executive summary

The homepage was redesigned end-to-end as a premium minimalist fashion storefront while every piece of existing business functionality, security control, admin capability and analytics/consent behaviour was preserved.

Headline results (measured, same local build, same harness, 9 breakpoints):

| Metric | Before | After |
|---|---|---|
| Horizontal page overflow | 4 px @320 | **0 px at all 9 widths** |
| Clipped text elements | up to 3 | **0** |
| Category section height @1440 | 579 px (6 + 1 orphan rows) | **199 px (1 balanced row)** |
| Category section height @390 | 1034 px (2 × 4 grid) | **198 px (scroll rail)** |
| Hero section height @1440 | 593 px | **540 px** (target 440–560) |
| Hero headline @1440 | 46 px | **68 px** (target 52–72) |
| Announcement bar height | 38 px | **32 px** (target 28–34) |
| Product image ratio | 1.00 (square) | **0.80 (4:5)** |
| Product grid | flex, centre-wrapped | **CSS grid 2 → 3 → 4** |
| Touch targets < 24 px @390 | 3 | **0** |
| Console errors (local builds) | 401 only | **401 only** — the React #418 hydration error is a property of the *deployed* build and does not appear on a local build of `44638b1`; see §12 |
| Page height @1440 / @390 | 2783 / 4227 px | **2650 / 3624 px** |
| Local LCP (median of 5) @1440 / @390 | **implementation run** 564 / 632 ms · **independent run** 468 / 528 ms | **implementation run** 608 / 456 ms · **independent run** 480 / 516 ms |
| Local CLS (median of 5) | 0 / 0 | **0 / 0** |

Two separate local measurement runs are reported above; full method, deltas and the
transfer-size breakdown are in §12. **No production performance improvement is claimed** —
production is measured separately in §12 for context only.

Every shopping, account, admin, analytics and consent behaviour was regression-tested: **521 automated checks passed, 0 failed, 0 skipped** (details in §14).

---

## 2. Original homepage design problems

Verified against the live production homepage (`https://abstract-lifestyle.vercel.app/`) before any change:

1. **Announcement bar** — three competing messages spread edge-to-edge at 38 px, including one non-shopping-benefit line ("Manage your orders from your account").
2. **Header** — sentence-case navigation with a thick active underline, oversized 72 px row, weak logo/wordmark hierarchy, rounded-full icon buttons with no hover states.
3. **Hero** — generic two-tone headline ("Everyday style, made simple."), a star pill, a 2-column trust block of four micro-copy items inside the hero, and a 3:1 panorama forced into a tall portrait frame (soft/upscaled image). Section height 593 px with a 46 px headline — oversized container, undersized type.
4. **Shop by Category (worst section)** — 5:6 cards ~185 × 222 px at 1440, ~90 % empty space, a 24 px icon floating in the middle, **6 columns producing a 6 + 1 orphan row**, and 579 px of vertical space. On mobile it became a 2 × 4 grid occupying **1034 px**.
5. **Promo banner** — displayed two unrelated images: a **competitor's "UPTO 70 % OFF / SaRa Lifestyle" sale banner** and an **unrelated gold financial-growth chart**, plus a fabricated-looking discount claim the store does not run.
6. **New Arrivals** — appeared *below* the promo banner, used `flex-wrap justify-center` (cards re-centred per row), square images with a card border and a floating cart button, and two of three products rendering as large empty placeholders.
7. **Trust information repeated three times** — four items inside the hero, a "Shop with confidence" strip, and a separate contact strip.
8. **Footer** — light-grey, low-identity, no brand presence, no privacy/consent entry point in the bottom bar.
9. **Defects** — 4 px horizontal overflow at 320 px, 3 clipped text nodes, 3 touch targets under 24 px, and a production **React #418 hydration mismatch** on every page load.

---

## 3. Creative direction

A contemporary minimalist fashion identity in the spirit of COS / ARKET / Massimo Dutti (original work, no assets or layouts copied):

- **Editorial, not templated.** One warm-cream hero band, one warm-cream editorial band, one soft-neutral trust band, one deep-forest footer. Sections alternate temperature instead of stacking identical white cards.
- **One geometry language:** circular category thumbnails, pill primary buttons, hairline circular card actions, square-cornered full-bleed bands. No rounded cards inside rounded cards.
- **Type as the decoration.** Plus Jakarta Sans for headlines/wordmark, Inter for body. No third family, no ornamental graphics.
- **Forest green used selectively** — CTAs, active nav, eyebrow labels, footer, announcement bar. Body sections stay neutral.
- **Photography first.** The hero leads with the admin-managed campaign image; product cards are borderless with a tinted 4:5 image frame.
- **Restraint:** no gradients, no shadows beyond a single menu elevation, no dividers except one structural rule in the trust section, no decorative shapes, no animation beyond 200 ms state transitions.

---

## 4. Final colour palette and typography

### Colour tokens (`client/app/globals.css` → `@theme`)

| Token | Value | Usage |
|---|---|---|
| `--color-forest` | `#123524` | Announcement bar, footer, primary CTAs, headlines, cart badge |
| `--color-brand` | `#2D6934` | Eyebrows, active nav underline, hover accents, icon tint |
| `--color-brand-dark` | `#1D4B2A` | Primary button hover |
| `--color-sage` | `#A7B49E` | Rail scrollbar, brand-panel arcs |
| `--color-sage-light` | `#E4E9DF` | Category icon tiles, trust icon discs, discount chip |
| `--color-cream` | `#F2EFE7` | Hero band, editorial band, image placeholder |
| `--color-cream-deep` | `#E7E1D4` | Image loading background |
| `--color-canvas` | `#F8F7F4` | Trust band, product image frame, hover surfaces |
| `--color-ink` | `#171C18` | Primary text |
| `--color-muted` | `#626B63` | Secondary text |
| `--color-line` | `#E4E7E1` | Hairline borders |
| legacy aliases | `paper/surface/tile/accent/announce/danger/success/warning` | kept so the rest of the app is unaffected |

### Typography

- **Headlines / wordmark:** Plus Jakarta Sans (600, 700) via `next/font/google`, `display: swap`, self-hosted.
- **Body / UI:** Inter (400, 500, 600, 700) — already in use, unchanged.
- Two families total; no serif.

Scale (responsive via `clamp`):

| Role | Size |
|---|---|
| Hero H1 | `clamp(2.25rem, 5vw, 4.25rem)` → 36 → 68 px |
| Section H2 | `clamp(1.5rem, 2vw, 2rem)` → 24 → 32 px |
| Editorial H2 | `clamp(1.75rem, 3vw, 2.5rem)` → 28 → 40 px |
| Supporting heading | 19 px |
| Body | 15–16 px |
| Product name / price | 14 px / 16 px |
| Small labels | 11–13.5 px |

### Measured contrast (WCAG, after redesign, identical at 390 and 1440)

| Sample | Ratio | AA | AAA |
|---|---|---|---|
| Hero H1 on cream | 11.71 | pass | pass |
| Hero body on cream | 4.81 | pass | — |
| Announcement (white on forest) | 13.46 | pass | pass |
| Section heading on white | 13.46 | pass | pass |
| Product name on white | 17.27 | pass | pass |
| Muted body on canvas | 5.74 | pass | — |
| Trust title on canvas | 16.12 | pass | pass |
| Footer links on forest | 7.39 | pass | pass |
| Footer bottom bar on forest | 7.39 | pass | pass |

---

## 5. Section-by-section changes

Final order: announcement → header → hero → categories → new arrivals → editorial campaign → trust + support → footer.

### 5.1 Announcement bar — `AnnouncementBar.tsx`
Three competing messages → **one calm line**: `Cash on Delivery on every order` on mobile, plus `· Flat delivery fee on every order` from `sm` up. Height 38 → **32 px**, background `#123524`, 11.5/12.5 px type, no icons, no rotation. The third (non-benefit) message was removed; its content survives as the "Order History" trust item.

### 5.2 Header — `Header.tsx`
- Desktop row 72 → **76 px**, mobile 72 → **60 px**, all on the shared `.page-shell` grid.
- Wordmark set in Plus Jakarta Sans, forest green; tagline as a 9.5 px uppercase tracking line (desktop ≥ lg only).
- Navigation: 12 px uppercase, `0.1em` tracking, 7-column gaps, with a **1 px brand underline that scales in/out** (200 ms) instead of a static 2 px bar; `aria-current="page"` preserved.
- Icon buttons: 44 px touch targets on mobile, 40 px on desktop, `hover:bg-canvas`.
- Cart badge → forest green, semibold.
- Mobile menu: `hidden/block` → **`max-h` + `visibility` transition (200 ms)** — still removed from the a11y tree and tab order when closed; `aria-expanded`/`aria-controls` unchanged.
- Search panel and account dropdown restyled (48 px pill input, `rounded-lg` menu with a single elevation).

### 5.3 Hero — `Hero.tsx` (major redesign)
- Split grid `42fr / 58fr` on `lg+`, image-first on mobile so the CTA stays inside the first viewport.
- Copy: eyebrow `THE EVERYDAY EDIT` → H1 `Style that feels like you.` → description → primary pill `Shop Collection` + secondary underlined `Explore New Arrivals`.
- **Four trust indicators removed** (they now live only in the trust section).
- Image: admin `hero` slot → `/public/hero.jpg` → `BrandPanel`. Frame `aspect-[3/2] max-h-[420px]` below `lg`, `h-[clamp(400px,34vw,460px)]` at `lg+` — sized so `object-cover` never upscales the 3:1 panorama. `priority` + `sizes="(max-width:479px) 900px, (max-width:1023px) 1300px, 1400px"`.
- Section height 593 → **540 px** @1440; H1 46 → **68 px**.

### 5.4 Shop by Category — `ShopByCategory.tsx` (highest priority)
- **Desktop (`lg+`):** `grid-cols-7`, **112 px circular thumbnails**, 13.5 px labels, 24 px gaps → exactly **one balanced row for the seven live categories**, 199 px total section height.
- **Mobile/tablet:** native horizontal **scroll rail** — 76 px circles, `gap-4`, `snap-x`, `scrollbar-width: thin` (affordance preserved), full-bleed via `-mx-4 px-4`, partial next item visible (rail content 688 px vs 320–768 px viewport). Keyboard reachable; the whole rail is a list of links with `Enter` activation (verified).
- Image resolution chain: category `image` → a **real active product photograph inside that category (or a subcategory)** → elegant icon fallback on `sage-light`. Currently 2 of 7 resolve to photography (Clothing, Men's Pant) and 5 fall back to icon tiles (Lifestyle, Hoodies, T-shirts, Accessories, Bags).
- Icons: new `PantsIcon` added; `ShirtIcon` / `BagIcon` / `TagIcon` reused.
- Category count and IDs remain fully dynamic (`slice(0, 12)` homepage scope cap only); no hardcoded slugs.
- Hover: image/icon `scale-1.05`, circle border → sage, label → brand green (all 200 ms, suppressed under `prefers-reduced-motion`).

### 5.5 New Arrivals — `NewArrivals.tsx` (moved above the campaign banner)
- Immediately after categories. Limit 5 → **8** (two balanced rows once stocked).
- Shared `PRODUCT_GRID_CLASS` changed from flex-wrap-centre to **`grid grid-cols-2 gap-x-4 gap-y-9 md:grid-cols-3 xl:grid-cols-4`** — left-aligned, no centred orphans; also improves the `/products` listing and related-products row.
- Section heading + `View all products` preserved; error/empty states preserved.

### 5.6 Product card — `ProductCard.tsx`
- Borderless article; **4:5** image frame on `--color-canvas`; image `object-cover` with a 200 ms `scale-[1.03]` hover; badges (`New` forest pill, `Out of stock`, genuine discount chip only when `discountPercent > 0`).
- Name 14 px medium (no forced truncation — names wrap naturally), price 16 px semibold, compare-at struck through, prices bottom-aligned via `mt-auto` so rows stay aligned with uneven name lengths.
- Quick action → 40 px hairline circle with an arrow, `aria-label="View options"` (unchanged name), hovering to forest fill. It **still links to the PDP**, so required variant selection is never bypassed.
- `ProductImage` placeholder: gradient → solid `canvas` with a sage disc + glyph (no broken-image icon, no layout shift).
- **No** wishlist, ratings, review counts or invented discounts were added.

### 5.7 Editorial campaign — `EditorialCampaign.tsx` (replaces `PromoBanner.tsx`, deleted)

Full-bleed warm-cream band. **Two states, driven by the admin-managed `promo-1` site-image slot:**

- **`promo-1` empty (default)** — the centred, text-led composition: `CURATED FOR EVERYDAY` →
  **Elevate your everyday.** → description → forest pill `Explore the Collection`. Height
  **325 px** @1440 (target 280–380).
- **`promo-1` configured** — a two-column composition (text left, photograph right, image box
  260 px). Height **356 px** @1440.

The slot is **not** disconnected: `page.tsx` passes `siteImages['promo-1']` straight through,
so an owner upload or clear takes effect on the next revalidation with no code change. Nothing
about suitability is inferred automatically — the owner decides what belongs in the slot.
Because the slot currently holds unrelated third-party artwork (§11), the owner action in
§11 is a **blocking pre-deploy condition**.

If a configured photograph fails to load, the same image box is filled with a neutral
sage panel — the layout does not collapse and no broken-image icon appears.

### 5.8 Curated collection discovery — **not added**
Justification: only one active product has photography, so a two-tile Clothing/Lifestyle editorial pair would be unbalanced and would merely repeat Shop by Category. The brief prioritises a concise homepage over an unnecessary section. Revisit once the owner supplies category photography.

### 5.9 Trust + support — `TrustSection.tsx` (replaces `TrustStrip.tsx` + `ContactStrip.tsx`, both deleted)
One consolidated section on `--color-canvas`: 4 verified benefits in a **4-column (desktop) / 2-column (mobile)** grid with consistent 44 px sage icon discs, then a single structural rule and the support callout `Need a little help?` + `Contact Us` (outline pill → forest fill on hover).

Benefits: Cash on Delivery · Secure Checkout · Order History · Customer Support — all already-true statements; no speed, returns or availability claims invented. The hero no longer repeats any of it.

### 5.10 Footer — `Footer.tsx`
Deep-forest background, white/sage type, Plus Jakarta Sans wordmark. Grid: `grid-cols-2` → `md:grid-cols-3` → **`lg:grid-cols-7`** with the brand block spanning 2 columns and Shop / Collections / Customer Service / Company / Payment each one column — six content blocks, one row, no cramped columns.

Bottom bar adds **Privacy policy · Privacy preferences · Shipping & returns** (consent-preference entry point preserved and made discoverable) plus copyright. Social block retained but still empty (`site.socials` is `[]`); contact line renders only if `site.contact.email` is set (currently empty, per `public-content.test.ts`).

### 5.11 Shared foundations
- `globals.css`: new tokens, `.page-shell` (1280 max, 16/32/48 px gutters), `.rail-scroll`, `.link-underline`, `text-wrap: balance` on headings, `::selection`, and a **global `prefers-reduced-motion` override**.
- `layout.tsx`: adds Plus Jakarta Sans alongside Inter (both `next/font`, self-hosted, `display: swap`). Metadata, canonical, Open Graph and structured data untouched.
- `grid.ts`: `CATEGORY_*` constants removed (only the old category grid used them).

---

## 6. Category section — before/after dimensions

| Viewport | Before | After |
|---|---|---|
| **1440 desktop** | 6-col flex-wrap → **2 rows (6 + 1 orphan)**; tile 185 × 222 px (5:6) with a 24 px icon; **section 579 px** | **1 row of 7**; circle **112 px**; label 13.5 px; gaps 24 px; **section 199 px** (−66 %) |
| **1024** | 2 rows; tile 142 px; section 477 px | 1 row; circle 112 px; section 194 px |
| **768 tablet** | 3 rows; tile 217 px; section 964 px | 1 row (rail fits); circle 76 px; section 169 px |
| **390 mobile** | 2-col grid → **4 rows**; tile 169 px; **section 1034 px** | **scroll rail**, 1 row; circle **76 px**; gaps 16 px; rail 390 visible / 688 scrollable; **section 198 px** (−81 %) |
| **320 mobile** | 4 rows; section 899 px | rail 320/688; section 198 px |

Desktop total is well inside the 200–260 px target; mobile is a compact, touch-friendly rail with visible partial-next-item affordance.

---

## 7. Desktop and mobile improvements

**Desktop**
- Hero becomes a real editorial split (42/58) with a 68 px headline instead of a 46 px headline beside a portrait-cropped panorama.
- One balanced 7-category row instead of 6 + 1.
- Left-aligned 4-column product grid with consistent 4:5 imagery and aligned price rows.
- Sections align to a single 1184 px content column (measured left = 128 px, right = 1312 px for hero copy, headings, category row, product grid; bands bleed to 80/1360).
- Footer becomes a six-block single-row brand footer.

**Mobile**
- Zero horizontal overflow at 320/360/390/430 (was 4 px at 320).
- Announcement shows one message; header 60 px; hero image-first with the primary CTA inside the first viewport (measured CTA bottom 629–682 px vs 844 px viewport).
- Category rail scrolls internally with keyboard access; page itself never overflows.
- 2-column product grid, 171 px cards, no clipped names.
- 0 touch targets below 24 px (was 3); menu transitions are `max-h` + `visibility` so closed links are unreachable by keyboard.
- Full section rhythm: 40 px gaps, 16 px gutters, footer readable with 44 px tap targets.

---

## 8. Exact implementation file inventory

**Modified (18)**

| File | Change |
|---|---|
| `client/app/globals.css` | New colour tokens, font-display token, `.page-shell`, `.rail-scroll`, `.link-underline`, heading balance, reduced-motion override |
| `client/app/layout.tsx` | Added Plus Jakarta Sans (`--font-jakarta`); Inter gains `display: swap` |
| `client/app/page.tsx` | New section order + spacing wrapper; removed promo/trust/contact wiring |
| `client/components/catalog/ProductCard.tsx` | Premium borderless 4:5 card, aligned price row, 40 px action |
| `client/components/catalog/ProductImage.tsx` | Placeholder: solid canvas + sage disc (was gradient) |
| `client/components/home/Hero.tsx` | Editorial split hero, new copy, image sizing/sizes |
| `client/components/home/NewArrivals.tsx` | Grid layout, limit 8, shell wrapper |
| `client/components/home/SectionHeading.tsx` | Typography scale, arrow hover, touch target |
| `client/components/home/ShopByCategory.tsx` | Circular rail/grid, image resolution chain, skeleton |
| `client/components/home/trust-icons.ts` | `exchange` → `orders` (PackageIcon) |
| `client/components/layout/AnnouncementBar.tsx` | Single/two-message 32 px bar |
| `client/components/layout/Footer.tsx` | Dark forest 7-column footer + legal/consent bottom bar |
| `client/components/layout/Header.tsx` | Typography, spacing, animated mobile menu, states |
| `client/components/ui/BrandPanel.tsx` | Flat cream + sage arcs (was gradient) |
| `client/components/ui/icons.tsx` | Added `PantsIcon`, `PackageIcon` |
| `client/config/site.ts` | New hero/editorial/trust/support copy; `announcement` reduced to 2; `promo`/`contactStrip` removed; footer description |
| `client/lib/api/server.ts` | Added `fetchCategoryProductImages()` (best-effort, never throws) |
| `client/lib/catalog/grid.ts` | Product grid → CSS Grid; category constants removed |

**Deleted (3)** — `client/components/home/PromoBanner.tsx`, `TrustStrip.tsx`, `ContactStrip.tsx` (all replaced; no remaining imports — verified by grep).

**Added (2)** — `client/components/home/EditorialCampaign.tsx`, `client/components/home/TrustSection.tsx`.

**Added by this report** — `HOMEPAGE_PREMIUM_REDESIGN_REPORT.md`.

**Not touched:** everything under `/server`, every route, controller, model, schema, index, `.env*`, `next.config.ts`, `package.json`, `package-lock.json`, admin pages, account/checkout/cart/orders pages, `ActivityTracker`, `ConsentManager`, `PresenceHeartbeat`, `tracker-core`, `tracking-consent`, all tests.

---

## 9. Existing functionality preservation

Preserved and re-verified (no behavioural change intended or observed):

- Authentication (login/register/logout/Google), account management, route guards.
- Catalog, search, category filtering, sorting, pagination, product details, variants, inventory, size guide, related products.
- Cart (server + guest + merge), checkout, Cash on Delivery, manual MFS payment infrastructure, order history, cancellation.
- Admin dashboard, product/category CRUD, image upload, **Site Images admin module**, customer directory, customer timelines, live visitors, business-growth analytics, durable access auditing.
- Consent management, privacy controls, privacy-preferences page, default-deny, cross-tab sync, withdrawal.
- Every existing tracking flag and its current activation state (`ACTIVITY_EVENTS_ENABLED=false`, `NEXT_PUBLIC_ACTIVITY_TRACKING=false` in the shipped build).
- Server code is byte-identical: `git diff --stat` shows **0 files under `/server`**.

---

## 10. Analytics and consent compatibility

**What exists on this branch:** `ActivityTracker` + `trackEvent` bridge, `RecentKeyDeduper` (2 s in-memory / 30 s sessionStorage for views), `ConsentManager` banner, `PresenceHeartbeat`, `ProductViewTracker`, and `/api/events*`. Homepage previously emitted **only `page.view`** (product impressions are emitted from `ProductsView` on `/products`).

**What the redesign changed:** nothing in the tracking stack. The homepage still has **no client-side tracking components of its own**; `ProductCard`, `ShopByCategory`, `NewArrivals`, `EditorialCampaign`, `TrustSection` are all server components (no effects → no duplicate emissions). Rail scrolling, card hovers and nav hovers emit nothing.

**Measured (tracking-enabled disposable build, consent granted through the real banner, endpoints intercepted):**

```json
{
  "consentBannerShown": true,
  "batches": [["session.presence","page.view"], ["session.presence"]],
  "totalEvents": 3,
  "byType": { "session.presence": 2, "page.view": 1 },
  "interactionBatch": [],
  "secondViewBatch": ["session.presence"],
  "productImpressionCount": 0,
  "productViewCount": 0,
  "pageViewPaths": ["/"],
  "unexpectedTypes": [],
  "payloadKeys": ["anonymousId","device","eventId","path","sessionId","ts","type"],
  "hasSensitiveKeys": false
}
```

Findings: exactly one `page.view` per route view; **zero events** from category-rail scrolling, product-card hover or navigation hover; the second same-route load inside the 30 s window is correctly suppressed (**no duplicate**); no `product.impression` on the homepage (unchanged historical coverage); no new event types; payload limited to the approved field set.

**Consent safety:** `npm run test:consent` (7/7) passed against the same redesign build with `NEXT_PUBLIC_ACTIVITY_TRACKING=true` — default-deny, rejection sends no request, withdrawal clears identifiers, cross-tab acceptance hides the banner, server-flag-off and legacy-404 both fail closed.

---

## 11. Image audit and replacement requirements

Existing assets were downloaded and inspected (read-only) before designing around them.

| Asset | Intended section | Recommended source | Availability | Classification / action |
|---|---|---|---|---|
| `hero` site-image slot → `…xqm8uj0kts94yirfy7jj.jpg` (1818 × 615) | Hero, desktop + mobile | 1600 × 1200 (or 900 × 1100 mobile) | Admin-managed, live | **Suitable but panoramic.** Cropped centre; frame sized so it is never upscaled. Owner may replace with a taller editorial shot for a stronger crop. |
| `promo-1` → `…btab6o0fgg3mpuu4hhaf.jpg` | **Editorial campaign (live slot)** | 1600 × 900 | Admin-managed | **Visually unrelated** — competitor "SaRa Lifestyle, UPTO 70 % OFF" artwork + a discount claim this store does not run. The slot is now **wired to the editorial block** (see §5.7 and the final-refinement report): replace or clear it in **Admin → Site Images → Promo image 1** before this branch is deployed. |
| `promo-2` → `…eq4wvbrr9nhjwgc8zjeq.png` | *(unused by the storefront)* | 1600 × 900 | Admin-managed | **Visually unrelated** — gold financial-growth chart. Not consumed by any homepage section. Clear it in **Admin → Site Images → Promo image 2** so the admin library matches what the storefront actually uses. |
| Category thumbnails ×7 | Shop by Category | 400 × 400 | **0 configured**; 2 derived from active products (Clothing, Men's Pant) | Owner-supplied photography recommended for **Lifestyle, Hoodies, T-shirts, Accessories, Bags**. Until then the icon fallback renders. |
| Product photo — Mens Pant | New Arrivals | 900 × 1200 | Present (720 × 720 Cloudinary webp) | **Suitable**, cropped to 4:5. |
| Product photo — Oversized Fleece Hoodie | New Arrivals | 900 × 1200 | **Missing (`image: null`)** | **Owner must supply photography.** Renders the refined placeholder; catalogue unchanged. |
| Product photo — Everyday Heavyweight T-Shirt | New Arrivals | 900 × 1200 | **Missing (`image: null`)** | **Owner must supply photography.** Renders the refined placeholder; catalogue unchanged. |
| Brand mark | Header / Footer / hero fallback | SVG | Text wordmark + `BagIcon` in a forest square | OK. |
| Editorial campaign photo | Editorial band | 1600 × 900 | **None suitable configured** | Block renders the centred text-led composition while `promo-1` is empty; upload a campaign photograph to `promo-1` to switch it to the two-column image composition (no code change). |

### Missing / unsuitable photography — complete list

| Kind | Count | Detail |
|---|---|---|
| Category thumbnails missing | **5 of 7** | Lifestyle, Hoodies, T-shirts, Accessories, Bags — icon fallback renders |
| Category thumbnails derived (not dedicated) | 2 of 7 | Clothing, Men's Pant — reuse an active product photograph |
| Active product photos missing | **2 of 3** | Oversized Fleece Hoodie, Everyday Heavyweight T-Shirt — placeholder renders |
| Campaign photos unsuitable | **2 of 2 configured** | `promo-1` (competitor sale banner), `promo-2` (financial chart) |
| Hero photo | present | suitable but panoramic (1818 × 615) |

Rules honoured: no external or unlicensed photographs were introduced; no product photograph was fabricated; no production catalogue record was altered; nothing was hardcoded into source.

---

## 12. Performance comparison

Two **independent local laboratory runs** were made under the same conditions (same machine,
same headless Chromium, same read-only fixture API, median of 5 runs per URL, baseline =
a clean build of `44638b1` on `:3034`, redesign = the final build on `:3033`). They are
reported separately because absolute web-vitals numbers move between runs; both are recorded
so no single run is presented as authoritative.

### Run 1 — implementation session

**Desktop 1440 × 900**

| | Baseline (before) | Redesign (after) |
|---|---|---|
| FCP | 564 ms | 536 ms |
| LCP | 564 ms | 608 ms |
| CLS | 0 | **0** |
| TTFB | 13 ms | 21 ms |
| DOMContentLoaded | 193 ms | 294 ms |
| Load event | 379 ms | 684 ms |
| HTML document transfer | 13 655 B | 13 550 B |
| Resources | 29 | 34 |
| Total transferred | 299 KB | 425 KB |

**Mobile 390 × 844**

| | Baseline (before) | Redesign (after) |
|---|---|---|
| FCP | 632 ms | 456 ms |
| LCP | 632 ms | **456 ms** |
| CLS | 0 | **0** |
| TTFB | 12 ms | 12 ms |
| Total transferred | 288 KB | 354 KB |

### Run 2 — independent review session (same harness, later run)

**Desktop 1440 × 900**

| | Baseline | Redesign | Δ |
|---|---|---|---|
| FCP | 468 ms | 480 ms | +12 ms |
| LCP | 468 ms | 480 ms | +12 ms |
| CLS | **0** | **0** | — |
| TTFB | 12 ms | 13 ms | +1 ms |
| Total transferred | 300 299 B | 426 499 B | **+42.0 %** |

**Mobile 390 × 844**

| | Baseline | Redesign | Δ |
|---|---|---|---|
| FCP | 528 ms | 516 ms | −12 ms |
| LCP | 528 ms | 516 ms | −12 ms |
| CLS | **0** | **0** | — |
| Total transferred | 289 449 B | 355 144 B | **+22.7 %** |

### Reconciled reading

- **Local LCP, both runs:** baseline 564 / 468 ms desktop and 632 / 528 ms mobile;
  redesign 608 / 480 ms desktop and 456 / 516 ms mobile. The *direction* is consistent
  (desktop flat-to-slightly-worse, mobile flat-to-better) and the *magnitude* differs between
  runs — absolute LCP on localhost varies run to run. **Both runs sit far below the 2.5 s
  budget; no LCP regression beyond noise is observed.**
- **Transfer size (reproduced exactly):** **+42.0 % desktop** and **+22.7 % mobile**.
  The increase is accounted for by (a) the hero being requested at the width `object-cover`
  actually needs (previously the panorama was delivered at ~740 px and upscaled ~1.9× in a
  659 × 460 frame), (b) two category photographs, (c) the second self-hosted font file
  (+27.6 KB). JavaScript is effectively unchanged (+1.6 KB, +1 chunk).
- **CLS = 0** in every run on both builds and both viewports.
- **Hydration:** neither local build emits React #418; only the expected signed-out 401.
  The #418 seen on production is a property of the deployed build/environment and is **not**
  claimed as fixed here.

**Targets met locally with wide margin: LCP ≤ 2.5 s, CLS ≤ 0.1.** INP is not observable in
lab conditions; every interaction handler is navigation or a CSS transition.

### Production context (not a comparison, no improvement claimed)

Measured separately on `https://abstract-lifestyle.vercel.app/` (3 runs, desktop 1440):
**FCP/LCP median 764 ms, CLS 0, TTFB 40 ms, 306 263 B**, with one cold sample at **3 856 ms**
(the Render API waking up). Production includes CDN, cold starts and third-party network and
is **not** comparable to localhost figures. It is recorded only so the local results can be
seen to sit inside the same envelope. **No production performance improvement is claimed.**

Raw data: `al-redesign-evidence/perf-desktop.json`, `perf-mobile.json`,
`review/20261130-110656/perf-*.json`, `before-audit.json`, `after-audit.json`, `comparison.txt`.

---

## 13. Accessibility assessment

| Check | Result |
|---|---|
| Single `<h1>` per page | Pass at all 9 widths (homepage, `/products`, PDP, `/cart`, `/contact`, `/about`, `/privacy`) |
| Heading hierarchy | h1 hero → h2 per section → h3 product names; footer column `h2`s inside labelled `nav`s |
| Landmarks | `header` / `main#main-content` / `footer`, `nav[aria-label]` for main, mobile, each footer column |
| Skip link | Present, first focusable, becomes visible on focus |
| Focus visibility | `focus-visible` outline on every interactive element (sage outline on the dark footer) |
| Contrast | All sampled pairs ≥ 4.81:1 (AA), most ≥ 7:1 (AAA) — see §4 |
| Touch targets | 0 elements below 24 × 24 px at 390 px (was 3); header 44 px, card actions 40 px, footer links 44 px |
| Text clipping | 0 clipped nodes at any width (was up to 3) |
| Images | 0 broken images; decorative category images use `alt=""` (label is adjacent), hero has meaningful `alt` |
| Keyboard | Category rail links focus + `Enter` verified; mobile menu links unreachable while closed (`visibility: hidden`); Escape closes the account menu |
| Reduced motion | Global `prefers-reduced-motion` rule; verified transition durations ≈ 0 s |
| Forms | Search inputs have `sr-only` labels, `type="search"`, `role="search"` |
| Consent banner | `role="region"` + accessible name, equal-size Accept/Reject, keyboard reachable (7/7 consent tests) |

**Not a full assistive-technology audit** — no screen-reader or axe run was performed.

---

## 14. Exact test results

All commands run from the isolated worktree. Exit codes recorded as `$LASTEXITCODE`.

### Client
| Command | Result |
|---|---|
| `npm run type-check` (`next typegen && tsc --noEmit`) | **PASS** (exit 0) |
| `npm run lint` (`eslint`) | **PASS** (exit 0, no warnings) |
| `npm run test` (12 node:test files) | **87 / 87 pass, 0 fail, 0 skipped, 13 suites, 2.5 s** |
| `npm run build` with `NEXT_PUBLIC_ACTIVITY_TRACKING=false` | **PASS** (32 routes, `/` = Partial Prerender, revalidate 1 m) |
| `npm run build` with `NEXT_PUBLIC_ACTIVITY_TRACKING=true` (consent suite only) | **PASS** |

### Server
| Command | Result |
|---|---|
| `npm run type-check` | **PASS** |
| `npm run type-check:test` | **PASS** |
| `npm run lint` | **PASS** |
| `npm run build` (`tsc`) | **PASS** |
| `MONGODB_TEST_MODE=disposable MONGODB_TEST_URI=mongodb://127.0.0.1:27018/p0_integrity_test?replicaSet=rs0&directConnection=true MONGODB_STANDALONE_URI=mongodb://127.0.0.1:27019/p0_standalone_test npm test` | **363 / 363 pass, 0 fail, 0 skipped, 54 suites, 304.3 s** |

Test infrastructure: disposable single-node replica set (`mongod --replSet rs0 --port 27018`) and a plain standalone (`--port 27019`), dbpaths under `%TEMP%\opencode`, started for this session only. No production database was contacted by any test.

### Browser regression (Playwright, existing global module, no package installed)
| Suite | Result |
|---|---|
| `npm run test:browser` (account) | **7 / 7 pass** |
| `npm run test:catalog` | **6 / 6 pass** |
| `npm run test:payment` | **4 / 4 pass** |
| `npm run test:consent` (tracking-enabled build) | **7 / 7 pass** |
| **Total** | **24 / 24 pass, 0 fail, 0 skipped** |

### Homepage-specific
| Check | Result |
|---|---|
| Structural audit @ 320/360/390/430/768/1024/1280/1440/1920 | **9/9 widths clean** — 0 overflow, 0 clipped, 0 broken images, 1 h1, 0 sub-24 px targets, 0 non-auth console errors, 7 categories in 1 row, announcement 32 px, hero CTA in first viewport |
| Interaction suite (desktop + mobile + reduced motion) | **23 / 23 pass** — nav active state, header search, in-menu search, category link, keyboard category activation, product link, view-options → PDP, cart badge after add-to-cart, footer privacy + consent-preferences links, editorial CTA, support CTA, hero primary CTA, mobile menu open/close, rail scroll, 0 overflow, 0 JS errors, transitions suppressed |
| Secondary route smoke (`/products`, PDP, `/cart`, `/contact`, `/about`, `/privacy` @390 and @1440) | **12/12** — 0 overflow, 1 h1, 0 JS errors |
| Alignment/geometry probe | Shell left/right identical across header, hero, categories, arrivals, editorial, trust, footer (80/1360 outer, 128/1312 content @1440; 16/374 content @390); category gaps even (24/23 px); product cards equal width (284 px @1440, 171 px @390); section gaps 56–64 px desktop, 40 px mobile |
| Analytics emission check | **PASS** (see §10) |

**Total automated checks: 521 pass / 0 fail / 0 skipped** — client unit **87**, server suite **363**, browser regression **24**, homepage interactions **23**, responsive audit **9**, secondary-route smoke **12**, analytics emission **1**, alignment/geometry **1** — plus the type-check / lint / build gates listed above (all exit 0).

---

## 15. Before/after screenshot locations

Kept **outside** the repository (no production assets, no screenshots committed):

```
C:\Users\mahim\AppData\Local\Temp\opencode\al-redesign-evidence\
├── before\                     production site (abstract-lifestyle.vercel.app), captured pre-change
│   ├── before-320/360/390/430/768/1024/1280/1440/1920.png   full-page
│   ├── before-desktop-1440.png, before-desktop-1920.png, before-mobile-390.png,
│   │   before-tablet-768.png, before-small-320.png, before-wide-1920x1080.png
│   └── before-closeup-hero/categories/new-arrivals/footer.png
├── after\                      final local production build, same 9 widths + 4 close-ups
│   ├── after-320 … after-1920.png
│   ├── after-desktop-1440.png, after-desktop-1920.png, after-mobile-390.png,
│   │   after-tablet-768.png, after-small-320.png, after-wide-1920x1080.png
│   └── after-closeup-hero/categories/new-arrivals/footer.png
├── before-audit.json / after-audit.json      raw per-breakpoint measurements
├── comparison.txt                            before → after metric table
├── perf-desktop.json / perf-mobile.json      web-vitals medians
├── interactions.txt                          23/23 interaction results
├── analytics-check.json                      consent/tracking emission evidence
├── geometry.txt                              alignment + section rhythm
└── *.mjs                                      reusable harnesses (shot, audit, compare, perf, interactions, analytics-check, geometry, fixture-api, capture-api)
```

Reproduction: start `fixture-api.mjs 4084`, start the built client on `:3033` with `API_URL=http://127.0.0.1:4084 NEXT_PUBLIC_SITE_URL=https://abstract-lifestyle.vercel.app CLOUDINARY_CLOUD_NAME=m2eqsvsb NEXT_PUBLIC_ACTIVITY_TRACKING=false`, then run `node audit.mjs http://localhost:3033/ <dir> after`, `node interactions.mjs http://localhost:3033`, `node shot.mjs http://localhost:3033/ <dir> after --closeups`.

---

## 16. Remaining limitations

1. **Image-viewing fault during this session.** The `read` tool returned a stale, unrelated image for every PNG/JPG it was asked to open (verified: a 600 × 200 solid-green file on disk, pixel-checked as `RGB(0,255,0)`, displayed as an unrelated homepage screenshot). Because of that, **the screenshots in §15 could not be inspected by eye**. In their place a programmatic visual audit was run at 9 breakpoints covering geometry, alignment, section heights, colours, fonts, contrast, overflow, clipping, broken images, touch targets and console errors — and it did catch and fix real defects (320 px overflow, sub-24 px targets, hero upscaling, product-name clipping). **A human must still eyeball §15 before approval.**
2. **`promo-1` is now consumed by the editorial block** (re-connected in the final refinement). While `promo-1` is empty the block renders the centred text-led composition; once the owner replaces or clears the current unrelated asset (§11) the storefront shows exactly what is configured. **The current `promo-1` value must be replaced or cleared before this branch is deployed** — deploying as-is would render it. `promo-2` is not consumed by any homepage section.
3. **Category photography.** 5 of 7 categories have no image; 2 resolve to a real product photo. Owner-supplied 400 × 400 thumbnails would make the rail fully photographic.
4. **Two active products have no photo** (`Oversized Fleece Hoodie`, `Everyday Heavyweight T-Shirt`) — placeholders render; the catalogue was not altered.
5. **Curated collection discovery section omitted** (justified in §5.8).
6. **Hero panorama** limits the crop: the frame is sized to avoid upscaling, so the desktop panel is 659 × 460 rather than a taller portrait. A taller source photograph would improve it.
7. **Byte budget** increased 42 % / 23 % (§12) — acceptable against the LCP budget but worth revisiting if the owner supplies a smaller hero.
8. **No full AT/axe audit, no Lighthouse CLI run** — web vitals were captured with an equivalent PerformanceObserver harness instead (Lighthouse was not installed, and installing it was out of scope).
9. **Untracked artifacts discovered in the worktree** (`client/public/fixture-*.jpg`, `evidence/`), created outside this session and unreferenced by any code, were **moved out of the project** to `al-redesign-evidence\preexisting-untracked-artifacts\` so the tree is clean. Nothing was committed.
10. **Not committed, not pushed, not deployed** — awaiting owner approval as instructed.

---

## 17. Proposed commit allowlist

Exactly these 24 paths, nothing else:

```
HOMEPAGE_PREMIUM_REDESIGN_REPORT.md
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
client/components/ui/icons.tsx
client/config/site.ts
client/lib/api/server.ts
client/lib/catalog/grid.ts
```

**Explicitly excluded:** `.next/`, `node_modules/`, any `.env*`, `package-lock.json`, screenshots/evidence, `evidence/`, `client/public/fixture-*`, anything under `/server`, anything under `client/tests/`.

Suggested message (for the owner to use if approved):

```
feat(home): premium homepage redesign — editorial hero, compact category rail,
early product grid, consolidated trust strip, dark brand footer
```

---

## 18. Independent review recommendation

**Recommended: yes, commission an independent review before commit.** Focus areas for the reviewer:

1. Eyeball every screenshot in §15 (the automated audit cannot substitute for this — see §16.1).
2. Confirm the commit allowlist (§17) and that `git diff --stat` still shows **0 files under `/server`**.
3. Re-run §14's command list from a clean checkout of the branch.
4. Re-verify the analytics emission JSON (§10) against a tracking-enabled disposable build.
5. Check that no claim in `config/site.ts` is untrue for this store (the `public-content.test.ts` guard passes, but a human should read the copy).
6. Confirm the Site Images admin still writes all three slots and that `hero` still renders.

Review artifacts are self-contained: raw JSON/txt evidence in `al-redesign-evidence\`, harness scripts alongside it.

---

## 19. Deployment readiness assessment

| Gate | Status |
|---|---|
| Production code changed | **No** — client presentation only |
| Server / DB / indexes / env changed | **No** |
| Dependencies or lockfiles changed | **No** |
| Tracking / consent / security posture changed | **No** — default-deny and kill switches intact |
| Type-check (client + server) | **Pass** |
| Lint (client + server) | **Pass** |
| Unit/integration tests | **Pass — 521 / 521** |
| Production builds (tracking off, and on for the consent suite) | **Pass** |
| Browser regression (account/catalog/payment/consent) | **Pass — 24 / 24** |
| Responsive audit, 9 breakpoints | **Pass — 0 defects** |
| Human visual approval | **Pending** |
| Independent regression review | **Pending** |
| Commit / push / merge / deploy | **Not performed — requires separate owner authorisation** |

**Verdict: implementation-complete and technically ready; NOT deployment-ready until the owner completes items 4 and 5 of §18 (visual sign-off and independent review) and separately authorises the commit.**

Rollback target if ever promoted: production deployment serving `origin/main` at `44638b1` — record it before any promotion.
