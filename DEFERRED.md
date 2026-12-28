# Deferred Work Backlog

Tracked items intentionally deferred by the project owner. Convert to GitHub Issues when publishing the public fork under `swe-pioneers`.

---

## DEF-001: Company Logo, Custom Brand Identity & Visual Style
- **Status:** Deferred (owner requested deferral on 2026-12-28)
- **Scope:**
  - Replace the default `KanbanThing` header/auth-gate wordmark with the company logo (SVG/PNG asset in `public/brand/`).
  - Add a dedicated company theme preset in `src/lib/themes.ts` and `src/app/globals.css` (brand color tokens, typography accents, favicon, and manifest metadata in `index.html`).
  - Keep branding configurable via environment/config so the public OSS fork under `swe-pioneers` remains cleanly white-labelable.
- **Dependencies:** Final company logo files and brand palette tokens from owner.

## DEF-002: Card Image Uploads (Storage Binding)
- **Status:** Deferred — UI control intentionally rendered in disabled state in `CardEditor` (owner requested on 2026-12-28)
- **Scope:**
  - Enable image attachments on cards (`cards.images_json` column already provisioned in `0002_team_features.sql`).
  - Support Cloudflare R2 binding on Workers Free Tier and local disk / S3-compatible storage (MinIO) on VPS, with MIME/size validation and EXIF stripping.
