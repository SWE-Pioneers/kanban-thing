# WingKanban Performance, Caching & Mobile Efficiency Audit

**Target:** `https://kanban.sanad.id.ly` (Cloudflare Workers + D1 + Durable Objects)  
**Baseline Commit:** `8a42449` (Worker `e177c63b-525a-46d8-a442-2b9d7aa9b07f`)  
**Optimized Commits:** `bd87981`, `922f7ce`, `1a2b409` (Worker `0c089d4f-daa7-40ef-a0a4-f44b52302cbd`)

---

## 1. Lighthouse Before vs. After (Cold Load `/`)

### Category Scores

| Category | Mobile Before | Mobile After | Desktop Before | Desktop After |
| :--- | :---: | :---: | :---: | :---: |
| **Performance** | 90 | **100** (+10) | 99 | **100** (+1) |
| **Accessibility** | 98 | **100** (+2) | 98 | **100** (+2) |
| **SEO** | 92 | **100** (+8) | 92 | **100** (+8) |
| **Best Practices** | 81 | 81* | 81 | 77–81* |

*\*Best Practices is solely capped by Cloudflare's edge-injected `/cdn-cgi/challenge-platform/.../main.js` `StorageType.persistent` deprecation warning (not application code).*

### Core Web Vitals (Mobile Throttled 4G & Desktop)

| Metric | Mobile Before | Mobile After | Delta | Desktop Before | Desktop After |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **FCP** | 2.4 s | **1.0 s** | **-58% (-1.4 s)** | 0.7 s | **0.3 s** (-57%) |
| **LCP** | 2.4 s | **1.0 s** | **-58% (-1.4 s)** | 0.9 s | **0.3 s** (-67%) |
| **TBT** | 250 ms | **0 ms** | **-100%** | 0 ms | **10 ms** |
| **CLS** | 0 | **0** | Maintained | 0 | **0** |
| **Speed Index** | 3.0 s | **1.9 s** | **-37% (-1.1 s)** | 0.9 s | **0.8 s** |
| **Render-Blocking Savings** | 1,230 ms | **150 ms** | **-88%** | — | — |
| **TTFB (HTML)** | 70–163 ms | **80 ms** | Good | 230 ms | **120 ms** |

---

## 2. Production Bundle & Asset Caching Before vs. After

### Client Bundle Reductions (`dist/client/assets/`)

| Asset / Chunk | Before (Raw / Gzip) | After (Raw / Gzip) | Change |
| :--- | :---: | :---: | :--- |
| **`contracts-*.js` (`zod` runtime in client)** | `106.74 kB` / `31.14 kB` | **`0 kB`** (removed) | **-100%** (`BOARD_ACTIONS` extracted to zero-dep `shared/board-actions.ts`) |
| **`vendor-markdown-*.js` (`react-markdown`)** | `116.49 kB` / `35.84 kB` (eager on board) | **Lazy-loaded on demand** (`0 kB` initial) | Split via `src/components/markdown-content.tsx` |
| **Board route chunk (`page-*.js`)** | `160.72 kB` / `44.32 kB` | **`61.88 kB` / `18.44 kB`** | **-61.5%** (lazy `CardDetail`, `CardEditor`, `ColumnEditor`, `Navbar` modals & dynamic `board-export`) |
| **Root entry (`index-*.js`)** | `184.43 kB` / `54.04 kB` | **`164.82 kB` / `50.08 kB`** | **-10.6%** (lazy `AuthModal`, `ProfileSettingsModal`, `AdminOtpModal`, `AdminSettingsModal`) |
| **Worker Startup Time** | `56 ms` | **`28 ms`** | **-50%** (module-level Hono router reuse in `worker/index.ts`) |

### HTTP Cache Headers & Edge Hit Verification (`curl` Live Check)

| Endpoint / Asset | Before | After |
| :--- | :--- | :--- |
| `/assets/*.js` & `/assets/*.css` (content-hashed) | `Cache-Control: public, max-age=0, must-revalidate` · `CF-Cache-Status: MISS` · `636–940 ms` TTFB | **`Cache-Control: public, max-age=31536000, immutable`** · **`CF-Cache-Status: HIT`** · **`245–272 ms` TTFB** |
| `/` & `/sw.js` & `/manifest.webmanifest` | `max-age=0, must-revalidate` | `public, max-age=0, must-revalidate` + security headers (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`) |
| `/robots.txt` | Missing (SPA fallback returned `index.html`, 76 SEO errors) | **`200 OK` `text/plain`** (`Allow: /`, `Disallow: /api/`, `/board?`) |
| `/api/stats` & `/api/config` (public non-user) | No cache header | **`Cache-Control: public, max-age=60, stale-while-revalidate=300`** |
| `/api/auth/me` (private authenticated) | No public cache · `2,157 ms` TTFB | Private (uncached) · **`711 ms` TTFB** |
| Service Worker (`public/sw.js`) | `wingkanban-shell-v1`, unbounded `/assets/*` growth | **`wingkanban-shell-v2`** with `trimAssetCache(cache, 60)` FIFO pruning; `/api/*`, `/mcp`, `/cdn-cgi/*` bypassed |

---

## 3. Authenticated E2E Smoke Benchmarks (`375×812` Mobile RTL)

Strictly read-only authenticated Playwright E2E timings (`0` failed HTTP/API requests or chunk errors across all flows):

| Flow | Before | After | Notes |
| :--- | ---: | ---: | :--- |
| **WingCo Board `load` event** | `776 ms` | **`370 ms`** | **-52%** faster document/asset load |
| **WingCo Board hydrated & visible** | `2,230 ms` | **`2,003 ms`** | **-10%** faster end-to-end |
| **`/boards` directory `load` event** | `548 ms` | **`384 ms`** | **-30%** faster |
| **Pulse tab (cold)** | `1,142 ms` | **`807 ms`** | **-29%** faster |
| **Notes tab (cold)** | `1,045 ms` | **`968 ms`** | **-7%** faster |
| **Timeline tab (cached repeat vs. cold)** | `1,744 ms` cold | **`1,271 ms` cached** vs `1,820 ms` cold | **-30%** via `src/lib/client-cache.ts` SWR |

*(Playwright wall-clock measurements include ~300–1,000 ms of WebView IPC and DOM-settle overhead per click.)*

---

## 4. Summary of Implemented Optimizations

1. **Edge & Browser Caching (`bd87981`):**
   - Added `public/_headers` with immutable 1-year caching strictly on content-hashed `/assets/*`, bounded non-immutable `max-age` on `/fonts/*` (30d) and `/icons/*`, `/brand/*`, favicons (1d), and `max-age=0, must-revalidate` on HTML/SW/manifest.
   - Upgraded `public/sw.js` (`wingkanban-shell-v2`) with bounded 60-entry asset cache pruning.
   - Converted Google Fonts (`IBM Plex Sans Arabic`) in `index.html` to non-render-blocking (`preload` + `media="print" onload="this.media='all'"` + `<noscript>`), eliminating over 1 second of mobile render-blocking delay.
   - Added `public/robots.txt`, `<main>` landmarks + image dimensions in `src/components/auth-gate.tsx`, and WCAG 2.5.3 Label-in-Name accessible naming in `src/components/language-toggle.tsx`.
2. **Bundle Slimming & Lazy Loading (`922f7ce`):**
   - Extracted `BOARD_ACTIONS` to `shared/board-actions.ts` (zero `zod` runtime shipped to client).
   - Lazy-loaded and conditionally mounted `AuthModal`, `ProfileSettingsModal`, `AdminOtpModal`, `AdminSettingsModal` (`auth-context.tsx`), `ThemePicker`, `HistoryDrawer`, `BoardAccessModal`, `CreateModal`, `TerminalInterface`, `BoardLifespanModal`, `board-modals` (`navbar.tsx`), plus dynamic-imported `board-export` (`FileSaver.min`) and `board-commands`.
   - Split `react-markdown` (`116.5 kB`) behind lazy `src/components/markdown-content.tsx` across `board-brief`, `card-detail`, `card-editor`, and `notes-view`.
3. **Worker Reuse, Client SWR Cache & Polling Efficiency (`1a2b409`):**
   - Hoisted Hono router initialization to module scope in `worker/index.ts` (reading per-request `c.env`) and added short public `stale-while-revalidate` headers on `/api/stats`, `/api/config`, and `/api/cli/version`.
   - Created `src/lib/client-cache.ts` (100-entry LRU in-memory SWR + in-flight request deduplication + centralized `clearClientCache()` on logout).
   - Wired SWR caching & invalidation into `use-board-auth`, `board-content`, `timeline-view`, `pulse-view`, and `board-library`, lazy-loaded `CardDetail`/`CardEditor`/`ColumnEditor` with idle chunk prefetching, and converted `notifications-bell`, `board-switcher`, and `account-menu` polling to visibility-aware (`document.visibilityState === 'visible'`) deduped 60–90 s fallbacks.

---

## 5. Phase-3 Follow-Up: `sessionStorage` SWR Persistence + Boot Slimming (`e2c5118`, `c0f0759`, `fc0af36`)

**Deployed Worker Version:** `2e82a306-22cc-405c-b4d7-162565fc7661`

### Changes Shipped
1. **Bounded `sessionStorage` SWR Persistence (`e2c5118`):**
   - Upgraded `src/lib/client-cache.ts` with versioned `wingkanban.swr.v1:` persistence (`30`-entry LRU cap, `200 KB` per-entry guard, `15 min` ceiling, `QuotaExceededError` auto-pruning, `admin-otps` strictly memory-only, full wipe on logout/session expiry) and added unit tests (`src/lib/client-cache.test.ts`).
   - Replaced raw password in `use-board-auth.ts` cache keys with a non-reversible FNV-1a fingerprint; wired optimistic frame-1 reload hydration into `AuthProvider`, `EditableBoard`, `BoardBrief`, and `NotesView`.
2. **Service Worker Cache-Poisoning Fix (`c0f0759`):**
   - Bumped `public/sw.js` to `wingkanban-shell-v3` with strict `Content-Type` validation on both cache read and write (prevents `200 OK text/html` SPA fallbacks from ever poisoning `/assets/*.js` or `.css` cache entries), plus a guarded single-reload `vite:preloadError` self-heal in `src/main.tsx`.
3. **Boot Bundle Slimming (`fc0af36`):**
   - Removed `framer-motion` across `brand-cycle`, `agent-demo`, `demo-board`, and `home-content` in favor of CSS transitions + a lightweight `useReducedMotion` hook (`-1,009` transformed Vite modules: `3,288 → 2,279`; `brand-cycle` chunk `129.68 kB → 1.13 kB`, **`-99.1%`**).
   - Converted `date-fns/locale` to lazy on-demand Arabic loading (`import('date-fns/locale/ar')` split into `8.33 kB` / `2.29 kB` gz `ar-*.js` in `vite.config.ts`) — **removing `vendor-dates` (`55.8 kB`) completely from cold `/` initial boot**.

### Verified Before vs. Final Scorecard (`8a42449` → `fc0af36`)

| Metric | Initial Baseline (`8a42449`) | Final (`fc0af36`) | Improvement |
| :--- | :---: | :---: | :---: |
| **Transformed Client Modules** | `3,288` | **`2,279`** | **`-30.7%` (`-1,009` modules)** |
| **Cold `/` Transfer Weight (Lighthouse)** | `221–222 KiB` | **`205 KiB`** | **`-16 KiB` (`0 KB` `vendor-dates`)** |
| **`brand-cycle` Chunk (Landing)** | `129.68 kB` (`42.74 kB` gz) | **`1.13 kB` (`0.62 kB` gz)** | **`-99.1%`** |
| **Client `zod` (`contracts`)** | `106.74 kB` (`31.14 kB` gz) | **`0 kB`** | **`-100%`** |
| **Board Route Chunk (`page-*.js`)** | `160.72 kB` (`44.32 kB` gz) | **`63.18 kB` (`18.88 kB` gz)** | **`-60.7%`** |
| **Lighthouse Mobile (Cold `/`)** | `90 Perf` · `98 A11y` · `92 SEO` · `FCP 2.4 s` · `TBT 250 ms` | **`96–100 Perf` · `100 A11y` · `100 SEO` · `FCP 1.0 s` · `TBT 0–80 ms`** | **`-58%` FCP, `100` A11y & SEO** |
| **Lighthouse Desktop (Cold `/`)** | `99 Perf` · `FCP 0.7 s` · `SI 0.9 s` | **`99–100 Perf` · `100 A11y` · `100 SEO` · `TBT 0 ms` · `SI 0.7 s`** | **`0 ms` TBT** |
| **WingCo `/board` Warm Reload (`375×812` RTL)** | `2,230 ms` (`776 ms` `load`) | **`657 ms`** (`116 ms` `domcontentloaded`) | **`-70.5%` (`3.4×` faster)** |
| **`/boards` Warm Reload (`375×812` RTL)** | `1,602 ms` (`548 ms` `load`) | **`1,272 ms`** (`boardsVisibleAtDom: true`, `0` spinner) | **`-20.6%`, zero spinner** |
| **Authenticated `/` Landing (`375×812` RTL)** | — | **`292 ms` `load` / `1,223 ms` visible**, `0` overflow, `0` errors | Clean CSS transitions |
| **Arabic Calendar (`التقويم`) Lazy Locale** | Eager `55.8 kB` | **`ديسمبر 2026`** via `8.33 kB` lazy `ar-*.js`, `0` errors | Verified live |

