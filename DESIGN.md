# MeetMesh Design System (`DESIGN.md`)

**Visual Direction:** **Deep Charcoal & Soft Clay** (`color-scheme: dark`) — a flat, high-legibility scheduling workspace with `1px` hairline grids, 24-hour `tabular-nums`, low-halation warm alabaster ink on solid matte charcoal surfaces, Soft Clay default accents (`#D4927A`) with 10 WCAG AAA per-account accent themes (`Settings → Account`), neutral left-bar status chips, and pure typographic controls.

> **Scope:** Applies to the React SPA under `src/MeetMesh.Web/` (`/login`, `/app`) and server-rendered public pages (`/`, `/privacy`, `/terms`, `404`) in `src/MeetMesh.Api/Endpoints/PublicLegalEndpoints.cs`.

## 1. Core Principles & Hard Constraints

1. **Dark-only (`color-scheme: dark`):** Ship strictly in dark mode with per-account `:root[data-accent]` overrides and no light-mode toggle. Public and unauthenticated views always use **Soft Clay** (`#D4927A`).
2. **Zero purple, indigo, violet, or fuchsia:** Banned across actions, links, favicons, focus rings, and calendar/group palettes.
3. **Zero glassmorphism:** `backdrop-filter`, `backdrop-blur*`, and translucent overlays are forbidden. Separate layers with solid opaque luminance steps and `1px solid` hairlines.
4. **Flat architectural surfaces:** Zero decorative gradients. Only functional `1px` CSS gradients are allowed: `-45deg` hairline hatches (`.off-hours-hatch`, `.maybe-hours-hatch*`, `.event-buffer-hatch`) and the `1px` `.sync-sweep` active-sync hairline.
5. **Pure typographic controls:** No icons in navigation, buttons, segmented switches, or status chips. Structural glyphs are restricted to `12–14px` muted characters: disclosure (`▸`/`▾`), drag grip (`⋮⋮`), close (`×`), continuation (`‹`/`›`), and external link (`↗`).
6. **Calm copy & low-halation contrast:** Use sentence case everywhere; reserve `10px` tracked uppercase strictly for tiny section dividers (`WORKSPACE`, `POLL GROUPS`, `CALENDARS`, `SYNC HISTORY`). Avoid `#000000`/`#FFFFFF` glare and saturated fills; maintain WCAG AA/AAA across every pairing.

## 2. Layout & 3-Tier Overlay Model

- **Workspace Shell (`/app`):** `40px` top header (brand mark, issue chip, live 24h clock + TZ, admin `Sync Queue`, `AccountMenu`), `220px` left rail (`WORKSPACE`, `POLL GROUPS`, client-side view-only `CALENDARS` toggles + `Manage`, pinned `+ Add poll`), flexible center corridor, collapsible `300px` right `Details` inspector, and slim version footer. Below `1024px`, the rail and inspector become solid opaque slide-over sheets. `Settings → Calendars` is the single destination for calendar setup and OAuth redirects.
- **Status & Alert Chrome:** Status chips use a neutral dark fill (`#1D1F23`) with a `3px` left accent bar (solid, or dashed on `If needed` calendar slots). Failure banners and danger buttons follow the same `3px` red left-edge pattern—never bright full-width washes.
- **Overlays:**

| Tier                       | Surface                                                                          | Usage                                                                                    |
| -------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| **Tier 1 — Inline**        | Docked `300px` right `Details` column (no scrim)                                 | Inspecting calendar events, poll slots, poll rows, actions, and `SYNC HISTORY`.          |
| **Tier 2 — Forms**         | Opaque right slide-over sheet (`480px`; `660px` for `PollGroupForm`), dark scrim | All create/edit forms (`AddPollForm`, `PollEditDrawer`, `PollGroupForm`, `Invite user`). |
| **Tier 3 — Confirmations** | Centered `400px` matte dialog (`2px` destructive/warning top edge), dark scrim   | Destructive deletions (`ConfirmDialog`) and group-move override prompts.                 |

## 3. Typography, Geometry & Motion

- **Self-Hosted Fonts (CSP `font-src 'self'`):** Bundle `@fontsource/ibm-plex-sans` and `@fontsource/ibm-plex-mono` (`400`/`500`/`700` only; exposed at `/fonts/*.woff2` for public pages). Never load external font CDNs.
- **Formatting & Geometry:** Use `tabular-nums` + 24h `HH:mm` for all times and metrics. Follow a `4px` spacing grid with hybrid radii (`0px` grid/rows, `2px` chips/squares, `4px` controls/blocks, `6px` cards/dialogs max), `2px solid var(--color-accent)` `:focus-visible` outlines, and `48px` minimum tap targets on `@media (pointer: coarse)`.
- **Motion:** Only two functional micro-interactions — `.detent-tick` (`140ms` settle on sync/step) and `.sync-sweep` (`1px` active-sync bottom hairline) — with static fallbacks under `prefers-reduced-motion: reduce`.

## 4. Sources of Truth in Code

Do not duplicate hex palettes or CSS blocks here; update and read them directly in code:

- **Color tokens, surface ladder, hatches & keyframes:** `src/MeetMesh.Web/src/index.css`
- **10 WCAG AAA per-account accent themes:** `src/MeetMesh.Web/src/utils/accentTheme.ts`
- **8-color purple-free calendar & group palette:** `src/MeetMesh.Web/src/components/schedule/scheduleUtils.ts`
- **Public document shell (`/`, `/privacy`, `/terms`, `404`):** `src/MeetMesh.Api/Endpoints/PublicLegalEndpoints.cs`
