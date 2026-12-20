# MeetMesh Design System (`DESIGN.md`)

**Visual Direction:** **Deep Charcoal & Warm Amber** (`color-scheme: dark`) — a precision timetable workspace inspired by **SBB** and **Dutch NS (Tractie)** internal operations tools: crisp `1px` hairline rows, strict 24-hour `tabular-nums` alignment, low-halation warm alabaster ink on deep matte charcoal surfaces, candlelight amber accents (`#E09132`), neutral dark status chips marked by a `3px` left accent bar, and pure typographic instrument controls — **written strictly in MeetMesh's own product language (zero railway or train jargon in UI copy).**

> **Interactive Reference Mockup:** [`docs/mockups/plan-b2-soft-amber.html`](docs/mockups/plan-b2-soft-amber.html)
>
> This specification is the single source of truth for all React components and CSS under `src/MeetMesh.Web/` (`/`, `/login`, `/app`, `Calendar`, `Polls`, `Settings`, `Users`, `TokenActionView`) as well as the server-rendered `/privacy` and `/terms` pages in `src/MeetMesh.Api/Endpoints/PublicLegalEndpoints.cs`.

---

## 1. Design Principles & Hard Constraints

MeetMesh is a daily scheduling and poll-syncing workspace, not a consumer marketing site. Every view prioritizes fast time scanning, calm multi-hour eye comfort in dim or bright rooms, crisp hairline grids, and unambiguous availability states.

### Non-Negotiable Constraints

1. **Dark-only color scheme (`color-scheme: dark`)** — v1 ships strictly in Deep Charcoal & Warm Amber using semantic CSS custom properties (`--color-canvas`, `--color-surface`, `--color-ink-primary`, etc.) with no light-mode toggle.
2. **Zero purple, indigo, violet, or fuchsia anywhere** — banned from primary actions, links, favicons, focus rings, and categorical calendar/group palettes (replacing `CALENDAR_PALETTE` and `GROUP_DOT_COLORS` in `src/MeetMesh.Web/src/components/schedule/scheduleUtils.ts`).
3. **Zero glassmorphism** — `backdrop-filter` / `backdrop-blur*` and translucent frosted overlays are forbidden. Every layer uses solid matte opaque surfaces separated by luminance step and `1px solid` hairlines.
4. **Zero decorative gradients** — flat architectural surfaces only. The sole allowed CSS gradient is the subtle `-45deg` `1px` diagonal hairline hatch (`repeating-linear-gradient`) marking `OutsideWorkingHours` intervals in the calendar grid.
5. **Pure typographic instrument controls** — zero icons in navigation items, buttons, or status chips. Structural glyphs are restricted strictly to essential spatial affordances (collapsible group chevrons, drag-and-drop grip handles, and close `×` controls), rendered at `12–14px` in `--color-ink-muted`.
6. **Zero generic 3-card hero grids or invented metrics** — `LandingPage` is a clean single-column technical overview and specification sheet displaying only real MeetMesh capabilities, real poll providers (`LettuceMeet`, `Datumprikker`, `Timeful`), real calendar sources (`Google Calendar` read-only OAuth, `.ics` / `webcal://`), and real sync status data.
7. **Minimal copy in authentic MeetMesh language** — use calm **sentence case** (`Available`, `If needed`, `Conflict`, `Synced`, `Failed`, `Action required`, `Sign in`, `Save settings`). Reserve quiet tracked uppercase strictly for tiny sidebar/table section dividers (`WORKSPACE`, `POLL GROUPS`, `CALENDARS`, `SYNC HISTORY`). Never use railway jargon in UI labels.
8. **Low-halation eye comfort** — avoid pure `#000000` / `#FFFFFF` (`18:1+`) text bloom and 100%-saturated neon accent blocks. Primary ink (`#DEDCD7` on `#17181B`) sits at **`12.95:1` AAA** and status chips keep neutral dark fills with crisp `3px` left accent bars to minimize chromatic glare.

### Current Codebase Violations to Eliminate During Implementation

| Existing File | Violation to Remove | Replacement Per This Spec |
| --- | --- | --- |
| `src/MeetMesh.Web/index.html` | Indigo favicon (`#4f46e5`), `bg-slate-950`, indigo noscript links | Deep charcoal canvas (`#111214`) + warm amber (`#E09132`) favicon & links |
| `src/MeetMesh.Web/src/App.tsx` | `bg-slate-950/90 backdrop-blur`, `bg-indigo-600` tabs, nav/action icons | 3-column collapsible workspace with solid matte header, typographic left sidebar & right `Details` inspector |
| `src/MeetMesh.Web/src/components/LoginView.tsx` | `bg-gradient-to-b`, `rounded-2xl`, `bg-slate-900/80`, filler prose | Centered `360px` matte control card (`6px` radius, `2px` amber top border), recessed `#0C0D0F` inputs |
| `src/MeetMesh.Web/src/components/LandingPage.tsx` | Blue-tinted `#020617`, `backdrop-blur-sm`, `#4f46e5` CTAs | Single-column `760px` Document Reading Scale, hairline spec table, warm amber primary CTA |
| `src/MeetMesh.Web/src/components/schedule/CalendarSourcesDrawer.tsx` & `ScheduleItemModal.tsx` | `backdrop-blur-xs`, `rounded-xl` floating modals for routine inspection | Sidebar `CALENDARS` live toggles + docked collapsible `300px` right `Details` inspector |
| `src/MeetMesh.Web/src/components/polls/PollEditDrawer.tsx` & `poll-groups/PollGroupForm.tsx` | Translucent backdrops, indigo accents, button icons | `480px` opaque right slide-over sheet (`--color-surface`, `1px` strong left edge, opaque dark scrim, typographic controls) |
| `src/MeetMesh.Web/src/components/ConfirmDialog.tsx` & `polls/MovePollOverridesDialog.tsx` | Translucent blur modals, `rounded-xl` | `400px` centered solid matte dialog (`6px` radius, `1px` strong border, opaque dark scrim) |
| `src/MeetMesh.Web/src/components/schedule/scheduleUtils.ts` | `violet`, `fuchsia`, `indigo`, `pink` in `CALENDAR_PALETTE` & `GROUP_DOT_COLORS` | Deep-charcoal-calibrated purple-free 8-color palette (Section 3.4) |
| `src/MeetMesh.Api/Endpoints/PublicLegalEndpoints.cs` | Inline `#020617` / `#1e293b` / `#818cf8` & `backdrop-filter: blur(8px)` | Matching Deep Charcoal & Warm Amber inline CSS tokens on `/privacy` & `/terms` (`760px` reading scale) |

---

## 2. Layout Architecture & Overlay Tiers

### 2.1 Primary Shell: 3-Column Collapsible Workspace (`/app`)

The workspace uses a `220px` left sidebar, a fluid center corridor, and a **collapsible `300px` right `Details` inspector** so standard `1280px` laptops can reclaim `+300px` of horizontal calendar width with one click while keeping routine inspection inline and modal-free by default.

```text
+------------------------------------------------------------------------------+
| [M] MeetMesh                               [2 sync issues]  11:32 AMS  Alice |
+-------------------+-----------------------------------+----------------------+
| WORKSPACE         | [< Today >] 14–20 Dec 2026        | Details        [Hide]|
| > Calendar   Week |               [Week|Month] [Hide] |----------------------|
|   Polls       [2] |-----------------------------------| [| Conflict]         |
|   Settings        | AMS | Mon | Tue | Wed | Thu | Fri | Design Critique      |
|   Users           |-----+-----+-----+-----+-----+-----| -------------------- |
| ----------------- |09:00|     |     |     |     |     | Time       Wed 10:00 |
| POLL GROUPS       |10:00|     |     |[###]|     |     | Evaluation  Conflict |
| * All groups  (5) |11:00|     |     |     |     |     | Overlaps       Audit |
| • Work        (3) |11:32|=====|=====|=====|     |     | Vote     Unavailable |
| • Social      (2) |12:00|     |     |     |     |     | -------------------- |
| ----------------- |13:00|     |     |     |     |     | [Sync now]   [Edit]  |
| CALENDARS         |14:00|     |     |     |     |     |                      |
| [x] Work Primary  |                                   | SYNC HISTORY         |
| [x] Engineering   |                                   | 11:04 Synced    6/10 |
| [x] Releases .ics |                                   | 09:15 Synced    7/10 |
| [+ Add poll]      |                                   |                      |
+-------------------+-----------------------------------+----------------------+
  220px Left Rail        Center Corridor (flex: 1)        300px Collapsible
```

### Shell Rules
- **Top Header (`40px`):** Brand mark (`20×20px` warm amber square with dark `M`) + `MeetMesh`, clickable left-bar issue chip (`2 sync issues`) when polls fail, live 24h `HH:mm` clock + short timezone code (`11:32 AMS`) in a recessed `--color-well` pill, signed-in user name, and admin `Sync Queue` (`/hangfire`) link.
- **Left Sidebar (`220px`):**
  - `WORKSPACE`: `Calendar` (with active view hint `Week`/`Month`), `Polls` (with compact conflict count chip when issues exist), `Settings`, `Users` (admin only). Active row uses `--color-elevated` background and a `2px solid #E09132` left edge.
  - `POLL GROUPS`: Persistent one-click filter (`All groups`, user groups, `Ungrouped`) with `7×7px` (`2px`-radius) color square and count.
  - `CALENDARS`: Live checkboxes toggling Google Calendars and `.ics` feeds directly on the schedule (adding/connecting calendars remains in `Settings → Calendars`).
  - Pinned footer action: full-width warm-amber primary button `+ Add poll`.
- **Center Corridor (`minmax(0, 1fr)`):** Hosts the slim neutral-surface failure alert bar (whenever `Failed` or `ActionRequired` polls exist) above the active view (`Calendar`, `Polls`, `Settings`, or `Users`).
- **Right Details Inspector (`300px`, collapsible):** Docked open by default on `>= 1200px`; 1-click `Hide details` / `Show details` toggle collapses its grid track to `0px` to give the 7-day calendar full width.
- **Responsive (`< 1024px`):** Left sidebar and right details panel collapse into clean solid opaque slide-over sheets triggered from the top header.

### 2.2 Strict 3-Tier Inspection & Overlay Model

| Tier | Surface | Width / Chrome | Usage |
| --- | --- | --- | --- |
| **Tier 1 — Inline Inspection** | Docked right `Details` column | `300px`, `--color-surface` (`#17181B`), `1px` left hairline, zero backdrop | Clicking any calendar event, poll slot, or poll row displays status chip, title, key-value breakdown, `Sync now` / `Edit` buttons, and `SYNC HISTORY`. |
| **Tier 2 — Multi-Field Forms** | Opaque right slide-over sheet | `480px` (`max-width: 100vw`), `--color-surface`, `1px solid #32353C` left edge, opaque dark scrim `rgba(12, 13, 15, 0.72)` (zero blur) | `+ Add poll` (`AddPollForm`), `Edit poll` (`PollEditDrawer`), and `Poll group` create/edit (`PollGroupForm` with calendar rules & 7-day working windows). |
| **Tier 3 — Confirmations** | Centered matte modal dialog | `400px` (`max-width: calc(100vw - 32px)`), `--color-surface`, `6px` radius, `1px solid #32353C`, `2px` top edge (`#D45B5B` destructive / `#E09132` warning), opaque dark scrim `rgba(12, 13, 15, 0.72)` | Destructive deletions (`ConfirmDialog`) and group-move override prompts (`MovePollOverridesDialog`). |

---

## 3. Color System: Deep Charcoal & Warm Amber

### 3.1 Surface, Border, Ink & Accent Tokens

All ink pairings are verified for WCAG AA/AAA compliance while avoiding high-halation pure-black/pure-white glare.

| Role | Token | Hex | Verified Contrast / Notes |
| --- | --- | --- | --- |
| Recessed well (inputs, segmented tracks, clock) | `--color-well` | `#0C0D0F` | Deepest step for recessed wells |
| Primary workspace canvas | `--color-canvas` | `#111214` | Calendar grid, poll list rows |
| Structural panels (header, sidebar, cards, inspector) | `--color-surface` | `#17181B` | Primary container surface |
| Interactive elevated controls & active rows | `--color-elevated` | `#1F2024` | Buttons, hovered/selected rows |
| Pressed / hovered control fill | `--color-active` | `#27292E` | Button hover state |
| Today calendar column header tint | `--color-today` | `#1C1A17` | Subtle warm tint under `2px` amber top rule |
| Grid & row dividers | `--color-hairline` | `#23252A` | `1px solid` structural lines |
| Panel frames, controls, chips | `--color-border-strong` | `#32353C` | Inputs, buttons, cards, chip outlines |
| Hovered control border | `--color-border-hover` | `#464A54` | Button & grid-item hover outline |
| Primary ink (warm alabaster) | `--color-ink-primary` | `#DEDCD7` | **`12.95:1` AAA** on `#17181B` |
| Secondary ink | `--color-ink-secondary` | `#9C9A95` | **`6.31:1` AA+** on `#17181B` |
| Muted ink (hour gutter, micro-headings, disabled) | `--color-ink-muted` | `#82807B` | **`4.50:1` AA** on `#17181B` |
| Dark ink on warm amber fills | `--color-ink-on-accent` | `#111214` | **`7.38:1` AAA** on `#E09132` |
| Primary accent (warm amber) | `--color-accent` | `#E09132` | Primary buttons, active rail bar, `now` needle, focus rings |
| Accent hover | `--color-accent-hover` | `#EBA248` | Primary button hover |
| Accent text (links, today numeral, overnight badge) | `--color-accent-text` | `#EBB060` | **`9.22:1` AAA** on `#17181B` |

### 3.2 Calm Left-Bar Status Chips, Calendar Slot Wells & Alert Chrome

Status chips avoid heavy saturated color washes by sharing a single neutral dark surface (`#1D1F23`) paired with a crisp **`3px` solid left bar** and high-contrast muted pastel text. On the `WeekTimeGrid`, poll-slot blocks pair that same `3px` left bar (dashed for `If needed`) with a subtle, low-glare tinted well so slots remain instantly distinguishable from calendar events.

| State | Chip Fill / Outline | `3px` Left Bar | Ink (Contrast on `#1D1F23`) | Calendar Slot Surface / Border |
| --- | --- | --- | --- | --- |
| **Available / Synced** | `#1D1F23` / `1px #32353C` | `#4EA874` (solid) | `#6EE7A8` (`11.55:1` AAA) | `#151F1A` / `1px #284535` |
| **If needed / Action required** | `#1D1F23` / `1px #32353C` | `#D99B38` (`dashed` on slots) | `#F3BD64` (`10.38:1` AAA) | `#211C13` / `1px #52401E` |
| **Conflict / Failed** | `#1D1F23` / `1px #32353C` | `#D45B5B` (solid) | `#F08A8A` (`7.36:1` AAA) | `#231516` / `1px #592A2D` |
| **Syncing / Pending** | `#1D1F23` / `1px #32353C` | `#E09132` (solid) | `#EBB060` (`9.22:1` AAA) | — |
| **Paused / Archived / Event** | `#1D1F23` / `1px #32353C` | `#82807B` (solid) | `#9C9A95` (`5.90:1` AA) | Calendar palette (Section 3.4) |

- **Failure Alert Bar:** Matte `--color-surface` (`#17181B`) background, `1px solid #32353C` bottom border, `3px solid #D45B5B` left edge — never a bright red full-width banner.
- **Danger Button (`.btn-danger`):** `#1D1F23` fill, `1px solid #592A2D` border, `3px solid #D45B5B` left bar, `#F08A8A` text (hover raises border to `#D45B5B`).

### 3.3 Canonical Tailwind v4 `@theme` Block (`src/MeetMesh.Web/src/index.css`)

```css
@import "tailwindcss";

@theme {
  --font-sans: "IBM Plex Sans", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --font-mono: "IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;

  /* Deep Charcoal Surface & Border Ladder */
  --color-well: #0C0D0F;
  --color-canvas: #111214;
  --color-surface: #17181B;
  --color-elevated: #1F2024;
  --color-active: #27292E;
  --color-today: #1C1A17;

  --color-hairline: #23252A;
  --color-border-strong: #32353C;
  --color-border-hover: #464A54;

  /* Warm Alabaster Ink & Warm Amber Accent */
  --color-ink-primary: #DEDCD7;
  --color-ink-secondary: #9C9A95;
  --color-ink-muted: #82807B;
  --color-ink-on-accent: #111214;

  --color-accent: #E09132;
  --color-accent-hover: #EBA248;
  --color-accent-text: #EBB060;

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

  --color-syncing-bar: #E09132;
  --color-syncing-ink: #EBB060;

  /* Hybrid Radii */
  --radius-grid: 0px;
  --radius-chip: 2px;
  --radius-control: 4px;
  --radius-panel: 6px;
}

:root {
  color-scheme: dark;
}
```

### 3.4 Muted Purple-Free 8-Color Calendar & Group Accent Palette

Replaces `CALENDAR_PALETTE` and `GROUP_DOT_COLORS` in `src/MeetMesh.Web/src/components/schedule/scheduleUtils.ts` with desaturated hues calibrated specifically for `#111214` / `#17181B` charcoal surfaces (zero purple, indigo, violet, or fuchsia):

| Index | Name | Left Bar / Group Dot | Calendar Event Surface |
| --- | --- | --- | --- |
| 1 | Warm Copper | `#D99045` | `#1E1914` |
| 2 | Muted Cyan | `#529FAE` | `#141E21` |
| 3 | Seafoam Teal | `#4E9E8E` | `#141F1D` |
| 4 | Soft Ochre | `#C7A049` | `#1F1C14` |
| 5 | Slate Steel | `#5E92C6` | `#141D26` |
| 6 | Moss Olive | `#7EA650` | `#192014` |
| 7 | Clay Coral | `#C97860` | `#221816` |
| 8 | Neutral Silver | `#96948F` | `#1D1E21` |

---

## 4. Typography, Self-Hosting, Dual Density & Iconography

### 4.1 Font Pairings & CSP Compliance

`src/MeetMesh.Api/Auth/SecurityMiddleware.cs` enforces `font-src 'self'` on the SPA. **Never load fonts from external CDNs.** Bundle self-hosted weights via `@fontsource` in `src/MeetMesh.Web/src/main.tsx`:

- **UI Sans:** `@fontsource/ibm-plex-sans` (`400`, `500`, `700`)
  - Stack: `"IBM Plex Sans", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`
- **Operational Mono:** `@fontsource/ibm-plex-mono` (`400`, `500`, `700`)
  - Stack: `"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`

Server-rendered legal pages (`/privacy`, `/terms` in `PublicLegalEndpoints.cs`) use the matching system fallback stack (`ui-sans-serif, system-ui, ...` and `ui-monospace, ...`) so they remain zero-dependency single-response HTML documents.

### 4.2 Weights, Casing & Tabular Numerals

- **3 weights only:** `400` (Regular), `500` (Medium), `700` (Bold). No decorative italics.
- **Calm sentence case** for navigation, buttons, chips, and headings (`Available`, `If needed`, `Conflict`, `Synced`, `Failed`, `Action required`, `Sign in`, `Save settings`). Quiet tracked uppercase (`10px`, `0.07em`) is reserved strictly for tiny sidebar/table section dividers (`WORKSPACE`, `POLL GROUPS`, `CALENDARS`, `SYNC HISTORY`).
- **Strict `tabular-nums lining-nums` & 24h `HH:mm`** on all schedule hours, dates, slot counts (`12/16`), buffer durations (`15m`), and sync timestamps (`11:04`).

### 4.3 Workspace Operational Scale (`/app` & `/login`)

| Role | Family | Size / Line-Height | Weight | Usage |
| --- | --- | --- | --- | --- |
| `view-title` | Sans | `15px / 22px` | `700` | Date range (`14–20 Dec 2026`), inspector item title |
| `section-title` | Sans | `13px / 18px` | `700` | Settings card headers, slide-over sheet titles, modal headers |
| `row-primary` | Sans | `13px / 18px` | `500` | Poll titles, calendar events, sidebar items |
| `body` | Sans | `13px / 19px` | `400` | Inline helper text, error descriptions |
| `micro-heading` | Mono | `10px / 14px` | `700` uppercase (`0.07em`) | Sidebar section dividers (`POLL GROUPS`, `CALENDARS`, `SYNC HISTORY`) |
| `status-chip` | Sans | `11px / 14px` | `500` (`tabular-nums`) | Left-bar chips (`Available`, `If needed`, `Conflict`, `Synced`, `Failed`) |
| `time-metric` | Mono | `10–11px / 14px` | `500` (`tabular-nums`) | Hour gutter (`08:00`–`18:00`), `12/16`, `11:04` |

### 4.4 Public Document Reading Scale (`/`, `/privacy`, `/terms`)

Public overview and legal pages use a calmer reading scale on the exact same Deep Charcoal & Warm Amber tokens:

- **Container:** Centered single column, `max-width: 760px`, horizontal padding `24px`.
- **Top Bar:** Solid matte `--color-surface` (`#17181B`) sticky bar (`48px`), `1px solid #23252A` bottom border, zero `backdrop-filter`.
- **Type Scale:** `H1`: `22px / 28px` (`700`), `H2`: `16px / 22px` (`700`, `1px solid #23252A` bottom rule), `Body`: `14px / 23px` (`1.65` line-height, `400`, `#DEDCD7` primary / `#9C9A95` secondary).
- **Callouts & Tables:** Google API Limited Use callout uses `--color-surface` fill, `1px solid #32353C` border, and a `3px solid #E09132` warm-amber left edge. Specification tables use `1px solid #23252A` hairlines with `--color-well` headers.

### 4.5 Iconography Policy (Pure Typographic Instrument Style)

- **Zero icons** in top header items, sidebar navigation links, primary/secondary/danger buttons, segmented switches, or status chips.
- **Permitted structural glyphs only:**
  - Collapsible group disclosure chevron (`▸` / `▾` or `12px` chevron SVG) on `PollGroupTreeNode` headers
  - Drag grip (`⋮⋮` or `12px` grip SVG) on `SortablePollTreeItem` rows
  - Close affordance (`×` or `14px` X SVG) on slide-over sheets and dialogs
- All structural glyphs render in `--color-ink-muted` (`#82807B`), brightening to `--color-ink-primary` (`#DEDCD7`) on hover/focus.

---

## 5. Spacing, Radii, Calendar Mechanics & Polls Tree

### 5.1 Spacing Grid, Density & Hybrid Radii

- **Base grid:** Strict `4px` increments (`4, 8, 12, 16, 20, 24, 32, 40, 48px`).
- **Desktop density (`pointer: fine`):** `44px` min-height poll rows, `30px` standard buttons (`26px` compact toolbar buttons), `32px` recessed inputs, `46px` hour rows in `WeekTimeGrid`.
- **Touch targets (`@media (pointer: coarse)`):** Interactive buttons, sidebar items, and poll rows expand to `48px` minimum height.
- **Hybrid radii:**
  - `0px`: Calendar grid cells, poll rows, hairline dividers, active left-rail bar
  - `2px`: Left-bar status chips, checkboxes, `now` time flag, brand mark, group dots
  - `4px`: Buttons, inputs, segmented switches, calendar event & poll-slot blocks, key-value boxes
  - `6px`: Maximum radius across the UI — settings cards, login card, slide-over headers, confirmation dialogs
- **Focus outlines:** `2px solid #E09132` with `2px` offset (`:focus-visible`).

### 5.2 `WeekTimeGrid` Off-Hours Hatch & Current-Time Indicator

- **Off-hours hatch (`OutsideWorkingHours`):** Subtle `-45deg` diagonal hairline stripe alternating `--color-canvas` (`#111214`, `5px`) and `--color-surface` (`#17181B`, `1px`):
  ```css
  background-image: repeating-linear-gradient(
    -45deg,
    #111214,
    #111214 5px,
    #17181B 5px,
    #17181B 6px
  );
  ```
- **Current-time indicator (`now` needle + gutter flag):**
  - Draw a `1px` solid warm-amber (`#E09132`) horizontal line across **Today's** column at the current minute offset.
  - Anchor the `HH:mm` warm-amber time flag (`background: #E09132`, `color: #111214`, `IBM Plex Mono 10px 700`, `2px` radius) inside the **left hour gutter** (`50px` time axis) aligned horizontally with the needle so it **never overlaps events in adjacent day columns**.

### 5.3 `PollsPanel` Hairline Tree & Drag-and-Drop Rules

- **Group header rows (`PollGroupTreeNode`, `UngroupedTreeNode`):** `38px` height, `--color-surface` (`#17181B`) background, `1px solid #23252A` bottom border, `3px` solid left bar in the group's Section 3.4 accent color, quiet disclosure chevron (`12px` `--color-ink-muted`), bold `12px` group name, mono count (`3`), and inline text actions (`Edit`, `New poll`).
- **Child poll rows (`SortablePollTreeItem`):** `44px` min-height, `--color-canvas` (`#111214`) background, `16px` left indentation under their parent group header, `12px` drag grip in `--color-ink-muted`, left-bar status chip, poll title, provider name, tabular slot ratio (`12/16`), and last-synced `HH:mm`. Selected row elevates to `--color-elevated` (`#1F2024`) with a `2px solid #E09132` left edge.
- **Drag-and-drop feedback (`@dnd-kit`):**
  - **Dragged row:** Solid opaque `--color-elevated` (`#1F2024`) surface with `1px solid #E09132` outline — zero translucent blur ghost.
  - **Drop target insertion line:** Crisp `2px solid #E09132` horizontal rule spanning the row width between siblings (or `1px solid #E09132` inset outline when hovering a group header to re-parent a poll).

---

## 6. Signature Micro-Interaction: Mechanical Detent & Sync Sweep

When a poll transitions state (`Syncing → Synced`), an availability ratio updates (`12/16 → 13/16`), or the calendar steps weeks, the updated readout performs a restrained `140ms` vertical mechanical detent (`translateY(-2px) → 0`) with a subtle `1px` warm-amber top-edge flash. While a poll is `Syncing`, its bottom `1px` hairline sweeps smoothly left-to-right in warm amber.

```css
@keyframes detent-tick {
  0%   { transform: translateY(-2px); box-shadow: inset 0 1px 0 0 var(--color-accent); }
  55%  { transform: translateY(0);    box-shadow: inset 0 1px 0 0 var(--color-accent); }
  100% { transform: translateY(0);    box-shadow: inset 0 1px 0 0 transparent; }
}

.detent-tick {
  animation: detent-tick 140ms cubic-bezier(0.2, 0.9, 0.3, 1.0) both;
}

@keyframes sync-sweep {
  0%   { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}

.sync-sweep {
  position: relative;
}

.sync-sweep::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 1px;
  background: linear-gradient(
    90deg,
    transparent 0%,
    var(--color-accent) 40%,
    var(--color-accent-hover) 50%,
    var(--color-accent) 60%,
    transparent 100%
  );
  background-size: 200% 100%;
  animation: sync-sweep 1.2s linear infinite;
}

@media (prefers-reduced-motion: reduce) {
  .detent-tick { animation: none; outline: 1px solid var(--color-accent); }
  .sync-sweep::after { animation: none; background: var(--color-accent); }
}
```

---

## 7. MeetMesh Surface & Domain Copy Mapping

| Surface | Key Components | Authentic MeetMesh Hierarchy & Behavior |
| --- | --- | --- |
| **Calendar** | `CalendarWorkspace`, `WeekTimeGrid`, `MonthCalendarGrid` | `<`, `Today`, `>`, `14–20 Dec 2026`, `Week` / `Month`, `Hide details` / `Show details`; 24h `08:00`–`18:00` gutter with anchored warm-amber `HH:mm` time flag + `1px` needle across Today, diagonal off-hours hatch, calendar events with `3px` left color bar, poll slots (`Available`, `If needed` dashed bar, `Conflict`). |
| **Polls** | `PollsPanel`, `PollGroupTreeNode`, `SortablePollTreeItem`, `UngroupedTreeNode` | Filter switch `Active`, `Alerts`, `Archived`; collapsible hairline group headers + `16px`-indented poll rows with left-bar status chips (`Synced`, `Syncing`, `Failed`, `Action required`, `Paused`), provider (`LettuceMeet`, `Datumprikker`, `Timeful`), `12/16`, `11:04`. Clicking a row inspects inline in the right `Details` column; dragging shows a `2px` amber insertion rule. |
| **Details Inspector** | Replaces `ScheduleItemModal` & `PollHistoryDrawer` | Docked `300px` right column (collapsible): Left-bar status chip, item title, `--color-canvas` key-value table (`Time`, `Poll group`, `Evaluation`, `Overlaps`, `Vote sent`), typographic `Sync now` + `Edit` buttons, and `SYNC HISTORY` mono log. |
| **Forms & Dialogs** | `AddPollForm`, `PollEditDrawer`, `PollGroupForm`, `ConfirmDialog`, `MovePollOverridesDialog` | `480px` opaque right slide-over sheet for multi-field create/edit forms; `400px` centered solid matte modal for destructive confirmations and group-move override prompts. Opaque scrim `rgba(12, 13, 15, 0.72)`. |
| **Failure Banner** | `FailureAlertsBanner` | Slim `--color-surface` bar above the center workspace with `3px` muted crimson (`#D45B5B`) left edge, left-bar `Failed` chip, real error code (`CalendarAuthFailed`), poll title, and typographic `Inspect` / `Retry` buttons. |
| **Settings & Hours** | `SettingsPanel`, `WorkingWindowsEditor`, `AccountSettingsSection`, `GoogleCalendarsSection`, `SubscribedCalendarsSection` | Sub-tabs `Availability`, `Calendars`, `Alerts`, `Account`; recessed `#0C0D0F` inputs for `Timezone`, `Buffer before (min)`, `Buffer after (min)`, 7-day `Mon`–`Sun` 24h rows (`Off` when disabled, `+1d` chip for overnight), presets (`Workdays`, `Afternoons`, `Evenings`, `Fri–Sun late`), `Save settings`. |
| **Users (Admin)** | `AdminUsersPanel` | Hairline directory table inside the center corridor with `Invite user` opening a `480px` opaque right slide-over sheet; role/status rendered as neutral left-bar chips. |
| **Login & Tokens** | `LoginView`, `TokenActionView` | Centered `360px` matte control card (`2px` amber top border, `MeetMesh` + `Invite-only`), recessed `#0C0D0F` `Email` & `Password` fields, full-width amber `Sign in` button, version + `Privacy · Terms` footer. Zero filler prose. |
| **Landing & Legal** | `LandingPage`, `PublicLegalEndpoints.cs` | Single-column `760px` Document Reading Scale (`14px / 1.65`), hairline capability table, Google API Limited Use callout with `3px` warm-amber left edge, matching Deep Charcoal & Warm Amber inline CSS on `/privacy` and `/terms`. |

---

## 8. Phased Component Implementation Checklist

1. **Phase 1 — Foundation:**
   - Install `@fontsource/ibm-plex-sans` and `@fontsource/ibm-plex-mono`; import `400`, `500`, and `700` weights in `src/MeetMesh.Web/src/main.tsx`.
   - Add the Section 3.3 `@theme` block, `:root { color-scheme: dark; }`, and Section 6 `detent-tick` / `sync-sweep` CSS to `src/MeetMesh.Web/src/index.css`.
   - Update `src/MeetMesh.Web/index.html` favicon (`#E09132` warm amber on `#111214`), body canvas background, and noscript links.
2. **Phase 2 — Purple Purge & Shared Primitives:**
   - Replace `CALENDAR_PALETTE` and `GROUP_DOT_COLORS` in `src/MeetMesh.Web/src/components/schedule/scheduleUtils.ts` with Section 3.4.
   - Build reusable typographic primitives: left-bar `StatusChip`, matte `Button` (`default`, `primary`, `danger`), `SegmentedControl`, `SlideOverSheet` (`480px` opaque), and `MatteDialog` (`400px` opaque).
3. **Phase 3 — 3-Column Collapsible Shell:**
   - Refactor `src/MeetMesh.Web/src/App.tsx` to the `40px` top bar, `220px` left sidebar (`WORKSPACE`, `POLL GROUPS`, `CALENDARS`, `+ Add poll`), fluid center corridor, and collapsible `300px` right `Details` inspector (removing `CalendarSourcesDrawer` and `ScheduleItemModal` in favor of sidebar toggles + docked inspector).
   - Remove decorative/nav/button `lucide-react` icons per Section 4.5, retaining only structural chevrons, drag grips, and close `×` controls.
4. **Phase 4 — Views, Tree/DnD & Legal Parity:**
   - Apply tokens and layout rules across `CalendarWorkspace`, `WeekTimeGrid` (including gutter-anchored `HH:mm` time flag and `-45deg` off-hours hatch), `MonthCalendarGrid`, `PollsPanel` (hairline tree + `2px` amber DnD insertion rule), `FailureAlertsBanner`, `SettingsPanel`, `WorkingWindowsEditor`, `AdminUsersPanel`, `LoginView`, `TokenActionView`, `LandingPage` (`760px` reading scale), and `src/MeetMesh.Api/Endpoints/PublicLegalEndpoints.cs`.
5. **Phase 5 — Verification:**
   - Run `npm run lint && npm run typecheck && npm test && npm run build` in `src/MeetMesh.Web/`.
   - Run `dotnet test` across the solution to confirm `/privacy` and `/terms` integration tests pass.
   - Verify `font-src 'self'` CSP compliance and zero `backdrop-filter` / purple token regressions in the built bundle.
