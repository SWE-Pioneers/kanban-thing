# KanbanThing Project Rules

## Deployment & PWA Cache Busting
- Before running `npm run deploy:cf`, bump `CACHE_NAME` in `public/sw.js` (e.g. `wingkanban-shell-v5` -> `v6`) whenever client UI or bundle assets changed, so active PWAs evict stale cached shells.
- Run `npm run qa:all` (`typecheck`, `lint`, `test`, `build`) and ensure it passes before deploying.
- Set `CLOUDFLARE_ACCOUNT_ID=f138f36b90bd3327bdf6e37f9051bb61` (`Sanad.arousi@gmail.com's Account`) when running `wrangler deploy` / `npm run deploy:cf` in non-interactive shells.

## UI & Navbar Conventions
- Keep a single gear icon (`BoardMenu`) in the board navbar: `Admin settings` and `Access & members` must live as entries inside `BoardMenu` (and `Admin settings` inside `AccountMenu`'s avatar dropdown), not as separate top-bar `<Settings />` or `<Users />` icon buttons.

## Database Migrations
- When adding a new migration under `migrations/sqlite/` and `migrations/pg/`, update `EXPECTED_ALL_TABLES` (not `EXPECTED_INIT_TABLES`) and the expected migration list in `tests/migrations.test.ts`.
