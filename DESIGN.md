# MeetMesh Design System (`DESIGN.md`)

**Visual Direction:** **Deep Charcoal & Soft Clay** (`color-scheme: dark`) — a precision timetable workspace built on crisp `1px` hairline grids, strict 24-hour `tabular-nums` alignment, low-halation warm alabaster ink on solid matte charcoal surfaces, soft clay default accents (`#D4927A`) with 10 WCAG AAA per-account accent theme options in `Settings → Account`, neutral dark status chips marked by `3px` left accent bars, and pure typographic controls.

> **Scope:** Single source of truth for all React SPA views and styles under `src/MeetMesh.Web/` (`/login`, `/app`, `Calendar`, `Polls`, `Settings`, `Users`, `TokenActionView`, `ErrorBoundary`, `index.html`) and the server-rendered public pages (`/`, `/privacy`, `/terms`, and styled `404`) in `src/MeetMesh.Api/Endpoints/PublicLegalEndpoints.cs`.

---

## 1. Core Principles & Hard Constraints

MeetMesh is a daily scheduling and poll-syncing workspace prioritizing fast time scanning, multi-hour eye comfort, crisp hairlines, and unambiguous availability states.

1. **Dark-only (`color-scheme: dark`):** Ship strictly in Deep Charcoal & Soft Clay (default & public pages) with per-account accent themes driven by semantic CSS custom properties (`--color-*`) and `:root[data-accent="..."]` overrides, with no light-mode toggle.
2. **Zero purple, indigo, violet, or fuchsia:** Banned from primary actions, links, favicons, focus rings, and categorical calendar/group palettes (`CALENDAR_PALETTE` and `GROUP_DOT_COLORS` in `src/MeetMesh.Web/src/components/schedule/scheduleUtils.ts`).
3. **Zero glassmorphism:** `backdrop-filter`, `backdrop-blur*`, and translucent frosted overlays are forbidden. Separate layers with solid opaque luminance steps and `1px solid` hairlines.
4. **Flat architectural surfaces:** Zero decorative surface gradients. Only functional `1px` CSS gradients are permitted: the `-45deg` diagonal hairline hatches (`repeating-linear-gradient`) marking `OutsideWorkingHours` / `Off` (`.off-hours-hatch`), `If needed` working hours (`.maybe-hours-hatch` / `.maybe-hours-hatch-subtle`), and in-between-events buffer zones (`.event-buffer-hatch`), plus the `1px` `sync-sweep` hairline (`linear-gradient`) indicating an active sync.
5. **Pure typographic instrument controls:** Zero icons in navigation items, buttons, segmented switches, or status chips. Structural/spatial glyphs are restricted strictly to `12–14px` elements in `--color-ink-muted` (brightening to `--color-ink-primary` on hover/focus): collapsible group disclosure chevrons (`▸`/`▾`), drag grips (`⋮⋮`), close controls (`×`), multi-day continuation chevrons (`‹`/`›`), and external-link cues (`↗`).
6. **Calm copy & low-halation contrast:** Use calm sentence case everywhere (`Available`, `If needed`, `Conflict`, `Synced`, `Failed`, `Action required`, `Sign in`, `Save settings`). Reserve tracked uppercase (`10px`, `0.07em`) strictly for tiny sidebar and table section dividers (`WORKSPACE`, `POLL GROUPS`, `CALENDARS`, `SYNC HISTORY`). Avoid pure `#000000`/`#FFFFFF` glare and saturated neon fills; maintain WCAG AA/AAA across every pairing.

---

## 2. Layout Architecture & Overlay Tiers

### 2.1 Primary Workspace Shell (`/app`)

```text
+---------------------------------------------------------------------------------+
| [M] MeetMesh                 [2 sync issues]  11:32 CET  Sync Queue  Alice ▾      |
+-------------------+-----------------------------------+-------------------------+
| WORKSPACE         | [< Today >] 14–20 Dec 2026        | Details          [Hide] |
| > Calendar   Week |  [Week|Month] [Filters] [Refresh] |-------------------------|
|   Polls       [2] |-----------------------------------| [| Conflict]            |
|   Settings        | CET | Mon | Tue | Wed | Thu | Fri | Design Critique         |
|   Users           |-----+-----+-----+-----+-----+-----| ----------------------- |
| ----------------- | All | [=== Multi-day event ====]  | Time       Wed 10:00    |
| POLL GROUPS       |-----+-----+-----+-----+-----+-----| Poll group        Work  |
| * All groups  (5) |09:00|     |     |     |     |     | Evaluation  Busy confl. |
| ▪ Work        (3) |10:00|     |     |[###]|     |     | Vote       Unavailable  |
| ▪ Social      (2) |11:32|=====|=====|=====|     |     | Synced     11:04        |
| ----------------- |12:00|     |     |     |     |     | ----------------------- |
| CALENDARS  Manage |13:00|     |     |     |     |     | [Open ↗] [Sync] [Edit]  |
| [x] Work Primary  |                                   |                         |
| [x] Engineering   |                                   | SYNC HISTORY            |
| [x] Releases .ics |                                   | 11:04 Synced       6/10 |
| [+ Add poll]      |                                   | 09:15 Synced       7/10 |
+-------------------+-----------------------------------+-------------------------+
| Privacy Policy · Terms of Service                              MeetMesh v1.0.5  |
+---------------------------------------------------------------------------------+
  220px Left Rail        Center Corridor (flex: 1)         300px Collapsible
```

- **Top Header (`40px`):** Brand mark (`20×20px` `--color-accent` square, default `#D4927A`, with `#111214` `M`) + `MeetMesh`; clickable left-bar issue chip (`N sync issues`) when `Failed`/`ActionRequired` polls exist; live 24h `HH:mm` clock + standard `Intl` short timezone abbreviation (e.g. `11:32 CET`) in a recessed `--color-well` pill; admin-only `Sync Queue` (`/hangfire`) link; and a single interactive `AccountMenu` trigger (`DisplayName ▾`, always visible across viewports) opening a solid matte popover with identity (`displayName`, optional `Admin` chip, `email`), `Account settings` (jumping directly to `Settings → Account`), and `Sign out`.
- **Left Sidebar (`220px`):**
  - `WORKSPACE`: `Calendar` (active view hint `Week`/`Month`), `Polls` (failure count chip when `> 0`), `Settings`, and `Users` (admin only). Active item uses `--color-elevated` with a `2px solid var(--color-accent)` left edge.
  - `POLL GROUPS`: Persistent group lens (`All groups`, user groups, `Ungrouped`) with `7×7px` (`2px`-radius) accent square and count.
  - `CALENDARS`: **Client-side view-only display filters** toggling enabled Google Calendars and `.ics` feeds on the Calendar grid without mutating backend availability or triggering poll re-syncs. Header includes a `Manage` link jumping directly to `Settings → Calendars`.
  - Pinned footer: full-width accent primary button `+ Add poll`.
- **Center Corridor (`minmax(0, 1fr)`):** Hosts workspace error banners, `FailureAlertsBanner`, and the no-calendars prompt above the active view (`Calendar`, `Polls`, `Settings`, or `Users`).
- **Right `Details` Inspector (`300px`, collapsible):** Open by default at `>= 1200px`; 1-click `Hide details` / `Show details` collapses its track to `0px` to reclaim horizontal calendar space.
- **Workspace Footer:** Slim `--color-surface` bar (`1px` top hairline) with `Privacy Policy`, `Terms of Service`, and tabular `MeetMesh` version/commit metadata.
- **Responsive (`< 1024px`):** Left rail and right inspector collapse into solid opaque slide-over sheets triggered from the top header.
- **Calendar Setup & OAuth Routing:** `Settings → Calendars` is the single destination for connecting, reconnecting, and configuring calendar sources (replacing `CalendarSourcesDrawer`). OAuth redirects (`/app?calendar=connected`, `/app?calendarError=...`), the "No calendars connected" CTA, `FailureAlertsBanner`'s `Reconnect Calendar` / `Manage Calendars` CTA, and sidebar `Manage` all navigate directly to `Settings → Calendars`.

### 2.2 3-Tier Inspection & Overlay Model

| Tier | Surface | Dimensions & Chrome | Usage |
| --- | --- | --- | --- |
| **Tier 1 — Inline Inspection** | Docked right `Details` column | `300px`, `--color-surface`, `1px` left hairline, zero scrim | Clicking any calendar event, poll slot, or poll row inspects metadata, actions, and `SYNC HISTORY` inline. |
| **Tier 2 — Multi-Field Forms** | Opaque right slide-over sheet | `480px` (`660px` for `PollGroupForm` to fit the 7-day working hours grid without horizontal scroll; `max-width: 100vw`), `--color-surface`, `1px solid #32353C` left edge, scrim `rgba(12, 13, 15, 0.72)` | All create/edit forms: `+ Add poll` (`AddPollForm`), `Edit poll` (`PollEditDrawer`), `Poll group` (`PollGroupForm`), and `Invite user` (`AdminUsersPanel`). |
| **Tier 3 — Confirmations** | Centered matte dialog | `400px` (`max-width: calc(100vw - 32px)`), `--color-surface`, `6px` radius, `1px solid #32353C`, `2px` top edge (`#D45B5B` destructive / `var(--color-accent)` warning), scrim `rgba(12, 13, 15, 0.72)` | Destructive deletions (`ConfirmDialog`, including admin user/account/calendar deletion) and group-move override prompts (`MovePollOverridesDialog`). |

---

## 3. Color System & Tailwind v4 Tokens

### 3.1 Canonical `@theme` Definition (`src/MeetMesh.Web/src/index.css`)

```css
@import "tailwindcss";

@theme {
  --font-sans: "IBM Plex Sans", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --font-mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;

  /* Surface & Border Ladder */
  --color-well: #0C0D0F;          /* Recessed inputs, segmented tracks, clock pill */
  --color-canvas: #111214;        /* Calendar grid, poll rows, document canvas */
  --color-surface: #17181B;       /* Header, sidebar, cards, inspector, sheets */
  --color-elevated: #1F2024;      /* Buttons, hovered/selected rows */
  --color-active: #27292E;        /* Button hover/active fill */
  --color-today: #1E1715;         /* Today column header tint under 2px accent rule */

  --color-hairline: #23252A;      /* 1px structural dividers & gridlines */
  --color-border-strong: #32353C; /* Inputs, buttons, cards, chips, overlays */
  --color-border-hover: #464A54;  /* Hovered control & grid-item border */

  /* Warm Alabaster Ink & Soft Clay Default Accent */
  --color-ink-primary: #DEDCD7;   /* 12.95:1 AAA on #17181B */
  --color-ink-secondary: #9C9A95; /* 6.31:1 AA+ on #17181B */
  --color-ink-muted: #898782;     /* 4.53:1 AA on #1F2024 | 4.95:1 on #17181B | 5.22:1 on #111214 */
  --color-ink-on-accent: #111214; /* 7.31:1 AAA on #D4927A */

  --color-accent: #D4927A;        /* Primary CTAs, active rail bar, now needle, focus ring */
  --color-accent-hover: #DFA38D;  /* Primary button hover */
  --color-accent-text: #E8B6A3;   /* 9.85:1 AAA on #17181B (links, today numeral, +1d chip) */

  /* Neutral Left-Bar Chips & Calendar Poll-Slot Wells */
  --color-chip-base: #1D1F23;

  --color-available-bar: #4EA874;
  --color-available-ink: #6EE7A8;
  --color-available-slot-bg: #151F1A;
  --color-available-slot-border: #284535;

  --color-maybe-bar: #D99B38;
  --color-maybe-ink: #F3BD64;
  --color-maybe-slot-bg: #211C13;
  --color-maybe-slot-border: #52401E;

  --color-conflict-bar: #D45B5B;
  --color-conflict-ink: #F08A8A;
  --color-conflict-slot-bg: #231516;
  --color-conflict-slot-border: #592A2D;

  --color-syncing-bar: #D4927A;
  --color-syncing-ink: #E8B6A3;

  /* Hybrid Radii */
  --radius-grid: 0px;
  --radius-chip: 2px;
  --radius-control: 4px;
  --radius-panel: 6px;
}

:root { color-scheme: dark; }
```

### 3.2 Per-Account Accent Themes (`AccentTheme` & `:root[data-accent]`)

Authenticated users can choose from 10 WCAG AAA-verified accent palettes in **Settings → Account → Appearance** (persisted on `users.accent_theme` via `PUT /api/auth/account/theme` and cached in `localStorage` for zero-flash `/app` reloads). Public pages (`/`, `/privacy`, `/terms`, `404`) and unauthenticated views (`/login`, invite/reset token flows) always use **Soft Clay** (`#D4927A`). The browser tab SVG favicon updates dynamically to match the user's chosen accent in `/app`.

| `AccentTheme` | Label | `--color-accent` | `--color-accent-hover` | `--color-accent-text` | `--color-today` | Contrast (`#111214` / `#17181B`) |
| --- | --- | --- | --- | --- | --- | --- |
| `SoftClay` *(Default)* | Soft Clay | `#D4927A` | `#DFA38D` | `#E8B6A3` | `#1E1715` | `7.31:1` / `9.85:1` AAA |
| `OliveSage` | Olive Sage | `#98B56A` | `#A9C57E` | `#BCD496` | `#181C14` | `8.17:1` / `10.99:1` AAA |
| `WarmSand` | Warm Sand | `#C7B38B` | `#D5C39E` | `#DFD0B2` | `#1C1A16` | `9.15:1` / `11.67:1` AAA |
| `MutedCitrine` | Muted Citrine | `#B8BC66` | `#C6CA7A` | `#D4D790` | `#1B1C14` | `9.30:1` / `11.77:1` AAA |
| `DustyRose` | Dusty Rose | `#D48A9A` | `#DF9DAA` | `#E8B1BD` | `#1E1618` | `7.05:1` / `9.68:1` AAA |
| `Alabaster` | Monochrome Alabaster | `#D4D2CC` | `#E2E0DA` | `#E6E4DF` | `#1B1C20` | `12.40:1` / `13.97:1` AAA |
| `SteelBlue` | Steel Blue | `#5BA8E0` | `#70B7EA` | `#82C3F0` | `#141B22` | `7.25:1` / `9.31:1` AAA |
| `SlateCyan` | Slate Cyan | `#4EB0C4` | `#63BFD1` | `#7ACEE0` | `#141C1F` | `7.44:1` / `9.92:1` AAA |
| `SeafoamTeal` | Seafoam Teal | `#46B39E` | `#5AC2AE` | `#72D4C1` | `#131D1B` | `7.32:1` / `10.06:1` AAA |
| `WarmAmber` | Warm Amber | `#E09132` | `#EBA248` | `#EBB060` | `#1C1A17` | `7.38:1` / `9.22:1` AAA |

### 3.3 Status Chips, Slot Wells & Alert Chrome

Status chips share a neutral dark fill (`#1D1F23`, `1px solid #32353C`) with a **`3px` left accent bar** to avoid chromatic glare. Calendar poll-slot blocks pair that same `3px` bar (dashed for `If needed`) with a low-glare tinted well.

| State | `3px` Left Bar | Chip Ink (Verified on `#1D1F23`) | Calendar Slot Well / Border |
| --- | --- | --- | --- |
| **Available / Synced** | `#4EA874` (solid) | `#6EE7A8` (`10.73:1` AAA) | `#151F1A` / `1px #284535` |
| **If needed / Action required** | `#D99B38` (`dashed` on slots) | `#F3BD64` (`9.65:1` AAA) | `#211C13` / `1px #52401E` |
| **Conflict / Unavailable / Failed** | `#D45B5B` (solid) | `#F08A8A` (`6.84:1` AA) | `#231516` / `1px #592A2D` |
| **Syncing / Pending** | `--color-syncing-bar` (`#D4927A` default) | `--color-syncing-ink` (`#E8B6A3`, `9.16:1` AAA) | — |
| **Paused / Archived / Ignored** | `#898782` (solid) | `#9C9A95` (`5.87:1` AA) | Calendar palette (Section 3.4) |

- **Failure Bar:** Matte `--color-surface`, `1px solid #32353C` bottom border, `3px solid #D45B5B` left edge — never a bright red full-width wash.
- **Danger Button (`.btn-danger`):** `#1D1F23` fill, `1px solid #592A2D` border, `3px solid #D45B5B` left bar, `#F08A8A` text (hover raises border to `#D45B5B`).

### 3.4 Purple-Free 8-Color Calendar & Group Palette (`scheduleUtils.ts`)

| # | Name | Left Bar / Group Square | Event Surface | # | Name | Left Bar / Group Square | Event Surface |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Warm Copper | `#D99045` | `#1E1914` | 5 | Slate Steel | `#5E92C6` | `#141D26` |
| 2 | Muted Cyan | `#529FAE` | `#141E21` | 6 | Moss Olive | `#7EA650` | `#192014` |
| 3 | Seafoam Teal | `#4E9E8E` | `#141F1D` | 7 | Clay Coral | `#C97860` | `#221816` |
| 4 | Soft Ochre | `#C7A049` | `#1F1C14` | 8 | Neutral Silver | `#96948F` | `#1D1E21` |

---

## 4. Typography, Spacing & Density

- **Self-Hosted Fonts (CSP):** `src/MeetMesh.Api/Auth/SecurityMiddleware.cs` enforces `font-src 'self'` on the SPA and public pages. Never load external font CDNs. Bundle `@fontsource/ibm-plex-sans` and `@fontsource/ibm-plex-mono` (`400`, `500`, `700` only; no decorative italics) in `src/MeetMesh.Web/src/main.tsx`, and expose their `latin`/`latin-ext` `.woff2` files at `/fonts/*.woff2` via `src/MeetMesh.Web/vite.config.ts` so server-rendered `/`, `/privacy`, `/terms`, and `404` render the exact same self-hosted fonts (with `font-display: swap` and the system sans/mono fallback stack).
- **Numerals:** Apply `tabular-nums lining-nums` and 24h `HH:mm` on all schedule hours, dates, slot ratios (`12/16`), buffer durations (`15m`), and timestamps (`11:04`).

| Role | Family | Size / Line-Height | Weight | Usage |
| --- | --- | --- | --- | --- |
| `view-title` | Sans | `15px / 22px` | `700` | Calendar date range, inspector title |
| `section-title` | Sans | `13px / 18px` | `700` | Settings card headers, sheet & dialog titles |
| `row-primary` | Sans | `13px / 18px` | `500` | Poll titles, events, sidebar navigation |
| `body` | Sans | `13px / 19px` | `400` | Inline helper text, error messages |
| `micro-heading` | Mono | `10px / 14px` | `700` uppercase (`0.07em`) | Sidebar/table dividers (`POLL GROUPS`, `SYNC HISTORY`) |
| `status-chip` | Sans | `11px / 14px` | `500` (`tabular-nums`) | Left-bar chips (`Available`, `Synced`, `Failed`) |
| `time-metric` | Mono | `10–11px / 14px` | `500` (`tabular-nums`) | Hour gutter (`00:00–23:00`), `12/16`, `11:04` |

- **Public Document Reading Scale (`/`, `/privacy`, `/terms`, `404`):** Rendered from a single shared C# document shell in `PublicLegalEndpoints.cs` (zero JS; the React SPA boots exclusively for `/login` and `/app`): single-column `max-width: 760px` (`24px` horizontal padding, `scrollbar-gutter: stable`), solid `min-height: 48px` `--color-surface` sticky header (`1px solid #23252A` bottom edge) with a single compact `.btn-sm`-matched primary CTA (`Sign in`), `H1` `22px / 28px` (`700`), `H2` `16px / 22px` (`700`, bottom hairline), `Body` `14px / 23px` (`400`, `10px` paragraph margins, `12px`/`8px` list spacing, `500` inline `<strong>`, `2px 6px` mono `<code>`), matching 2-column `.toc` on `/privacy` and `/terms`, and a unified monospace build-version footer (`MeetMesh <version> [· <commit>]`) with `GitHub` and sibling page links. Specification tables use `1px` hairlines with `--color-well` headers; the Google API Limited Use callout uses `--color-surface`, `1px solid #32353C`, and a `3px solid #D4927A` left edge.
- **Spacing, Density, Radii & Focus:** Strict `4px` grid. Desktop (`pointer: fine`): `44px` min-height poll rows, `30px` standard / `26px` compact buttons, `32px` recessed inputs, `46px` hour rows. Touch (`@media (pointer: coarse)`): `48px` minimum height on buttons, sidebar items, and poll rows. Hybrid radii: `0px` grid cells/rows/dividers, `2px` chips/checkboxes/`now` flag/brand mark/group squares, `4px` buttons/inputs/segmented controls/event & slot blocks/kv boxes, `6px` cards/login card/dialogs (maximum). Focus outline: `2px solid var(--color-accent)` (`#D4927A` default), `2px` offset (`:focus-visible`).

---

## 5. MeetMesh Surfaces & Mechanics

- **Calendar (`CalendarWorkspace`, `WeekTimeGrid`, `MonthCalendarGrid`):**
  - **Toolbar:** `<`, `Today`, `>`, date range heading, `Week` / `Month` segmented switch, `Filters` popover (controlling `Show ignored calendar events`, `Show unavailable poll slots`, `Show event buffers`, per-poll visibility toggles, and `Jump to poll`, surfaced as dismissible inline active-filter chips when non-default — including `Event buffers hidden`), `Refresh` (`refresh=true`), and `Hide details` / `Show details`. Non-fatal feed warnings and unsynced-poll hints render as slim matte strips above the grid.
  - **`WeekTimeGrid`:** Scrollable 24-hour (`00:00–23:00`) grid auto-scrolled to `earliestWorkingHour - 1`, with an **All-day / ≥24h multi-day spanning banner** strip above the time grid (using `‹`/`›` continuation chevrons and timed start/end boundary blocks). Off-hours (`OutsideWorkingHours`) use `.off-hours-hatch`, `If needed` working-hours bands use `.maybe-hours-hatch-subtle` (`#171511` / `#2A2213`) with dashed `--color-maybe-slot-border` caps, and in-between-events buffer zones use `.event-buffer-hatch` (`#151619` / `#2B2E35`) with dashed `--color-border-strong` caps:
    ```css
    background-image: repeating-linear-gradient(-45deg, #111214, #111214 5px, #17181B 5px, #17181B 6px);
    ```
    The `now` indicator draws a `1px solid var(--color-accent)` line across Today's column and anchors the `HH:mm` accent time flag (`--color-accent` fill, `#111214` `10px 700` mono, `2px` radius) inside the **left `50px` hour gutter** so it never overlaps adjacent day columns.
  - **`MonthCalendarGrid`:** `1px` hairline 7-column day cells, muted out-of-month cells, `--color-today` (`#1E1715` default) tint + `2px` accent top rule on Today, `.maybe-hours-hatch-subtle` + `6×6px` `2px`-radius `--color-maybe-bar` corner square on `If needed`-only working days, `.off-hours-hatch` on non-working days, and connected multi-day spanning bars with `3px` calendar/vote left bars and `‹`/`›` continuation chevrons.
- **Polls Tree & DnD (`PollsPanel`, `PollGroupTreeNode`, `SortablePollTreeItem`, `UngroupedTreeNode`):**
  - Status switch (`Active`, `Alerts`, `Archived`), `Expand all` / `Collapse all`, and collapsed group alert badges.
  - Group headers: `38px` height, `--color-surface`, `1px` bottom hairline, `3px` group-color left bar, disclosure chevron, `12px` bold name, mono count, and inline `Edit` / `New poll` text actions.
  - Child poll rows: `44px` min-height, `--color-canvas`, `16px` left indent with `1px` `90°` hairline tree branch connectors, drag grip, left-bar status chip (`Synced`, `Syncing`, `Failed`, `Action required`, `Paused`), title, provider (`LettuceMeet`, `Datumprikker`, `Timeful`), tabular slot ratio (`12/16`), and `HH:mm` last-synced time. Selected row uses `--color-elevated` + `2px solid var(--color-accent)` left edge.
  - `@dnd-kit` drag states: solid opaque `--color-elevated` card with `1px solid var(--color-accent)` outline (zero translucent ghost); `2px solid var(--color-accent)` horizontal drop insertion rule between siblings (or `1px solid var(--color-accent)` inset frame when hovering a group header to re-parent).
- **Details Inspector (Tier 1, replacing `ScheduleItemModal` & inline history):**
  - **Calendar Event:** Left-bar `Event` / `Ignored` chip, event title, `--color-canvas` key-value box (`Time`, `Calendar` + source, `Availability impact` / exclusion reason).
  - **Poll / Poll Slot:** Left-bar status/vote chip, poll title + provider, key-value box aligned with existing DTOs (`Time`, `Poll group`, `Participant`, `Working hours`, `Event buffers` with `Override` cue when customized, `Evaluation`, `Submitted vote`, `Slots`, `Last synced`), typographic `Open poll ↗`, `Sync now`, and `Edit` buttons, followed by `SYNC HISTORY` mono log (`PollHistoryDrawer`).
- **Alerts (`FailureAlertsBanner`):** Matte `--color-surface` bar with `3px solid #D45B5B` left edge, `Failed`/`Action required` chip, error code (`CalendarAuthFailed`, etc.), poll title, `Reconnect Calendar` / `Manage Calendars` CTA (navigating to `Settings → Calendars` for calendar errors), `Inspect`, and `Retry`.
- **Settings (`SettingsPanel`, `WorkingWindowsEditor`, `EventBufferFields`, `GoogleCalendarsSection`, `SubscribedCalendarsSection`, `CalendarFilterEditor`, `AccountSettingsSection`):** Sub-tabs `Availability`, `Calendars`, `Alerts`, `Account` inside `max-width: 760px` `--color-surface` cards (`6px` radius). Recessed `#0C0D0F` inputs for `Timezone` and `EventBufferFields` (`Linked | Split` segmented switch, `0m | 5m | 10m | 15m | 30m` segmented presets, and `Inherit` reset in group/poll forms); 3-state 24h drag-paintable `WorkingWindowsEditor` (`Available / If needed / Off` left-bar brush switch, `30m | 15m` granularity switch, left-bar hours summary & live drag readout chips, `Workdays` / `Afternoons` / `Evenings` / `Fri–Sun late` / `Clear all` presets, `50px` hour gutter + `2px` day-header status bars, semantic green well / `.maybe-hours-hatch` / `.off-hours-hatch` cells, and collapsible `Exact time ranges` list with `+1d` overnight chips); regex include/exclude rules (`CalendarFilterEditor` & `PollGroupCalendarRulesEditor` inside the `660px` Tier-2 `PollGroupForm`). `Settings → Account` is reachable both from `Settings` and directly from the top-right `AccountMenu` (`Account settings`).
- **Users (`AdminUsersPanel`):** Hairline user directory table with left-bar role/status chips, `Invite user` opening a Tier-2 `480px` sheet, hairline `Pending invites` list, one-time generated-link copy bar (`--color-well` mono URL + `Copy link`), and Tier-3 `ConfirmDialog` for user deletion.
- **Auth, Public & System States:**
  - `LoginView` & `TokenActionView`: Centered `360px` matte card (`6px` radius, `2px solid #D4927A` top edge), `Back to MeetMesh home` link, `MeetMesh` + `Invite-only` header, concise 1-sentence read-only Google Calendar / `.ics` description on `LoginView` (preserving OAuth verification clarity, zero marketing fluff), recessed `#0C0D0F` inputs, full-width Soft Clay primary CTA, and `version · Privacy Policy · Terms of Service` footer.
  - `PublicLegalEndpoints.cs` (`/`, `/privacy`, `/terms`, `404`): Single shared `760px` Document Reading Scale C# shell describing only real MeetMesh capabilities, providers, and read-only calendar scopes; `index.html` (served only for `/login` and `/app`) uses `#111214` canvas and `#D4927A` favicon / `#E8B6A3` noscript links.
  - `ErrorBoundary`, loading, and API-unavailable screens: Centered `400px` matte card on `#111214` (`2px solid #D45B5B` top edge for errors, accent `Retry` / `Reload MeetMesh` CTA).

---

## 6. Motion & Reduced Motion

Two restrained functional micro-interactions reinforce state changes without decorative bounce:

- **Mechanical Detent (`.detent-tick`):** `140ms` vertical settle (`-2px → 0`) with a `1px` accent top-edge flash when a poll completes syncing, a slot ratio changes, or the calendar steps periods.
- **Sync Sweep (`.sync-sweep`):** Continuous `1px` accent bottom hairline sweep while a poll is `Syncing`.

```css
@keyframes detent-tick {
  0%   { transform: translateY(-2px); box-shadow: inset 0 1px 0 0 var(--color-accent); }
  55%  { transform: translateY(0);    box-shadow: inset 0 1px 0 0 var(--color-accent); }
  100% { transform: translateY(0);    box-shadow: inset 0 1px 0 0 transparent; }
}
.detent-tick { animation: detent-tick 140ms cubic-bezier(0.2, 0.9, 0.3, 1.0) both; }

@keyframes sync-sweep {
  0%   { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}
.sync-sweep { position: relative; }
.sync-sweep::after {
  content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 1px;
  background: linear-gradient(90deg, transparent 0%, var(--color-accent) 40%, var(--color-accent-hover) 50%, var(--color-accent) 60%, transparent 100%);
  background-size: 200% 100%;
  animation: sync-sweep 1.2s linear infinite;
}

@media (prefers-reduced-motion: reduce) {
  .detent-tick { animation: none; outline: 1px solid var(--color-accent); }
  .sync-sweep::after { animation: none; background: var(--color-accent); }
}
```
