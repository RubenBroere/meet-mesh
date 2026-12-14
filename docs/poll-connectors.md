# Poll Connectors (LettuceMeet, Datumprikker & Timeful)

MeetMesh uses **full-mirror sync semantics**: every time a poll sync runs, MeetMesh queries your Google Calendar busy intervals across your enabled calendars, evaluates every candidate slot using the `NodaTime` `AvailabilityEngine`, and updates your poll response to match your current availability (automatically freeing slots if a calendar event is cancelled).

---

## LettuceMeet Connector (`HttpClient` + GraphQL)

- **Supported URL formats:** `https://lettucemeet.com/l/<id>` and `https://lettucemeet.com/event/<id>`.
- **How it works:**
  1. Sends `EventQuery` to `https://api.lettucemeet.com/graphql` to retrieve `pollDates`, `pollStartTime`, `pollEndTime`, `timeZone`, `isScheduled`, and existing `pollResponses`.
  2. If `isScheduled` is `true` or all candidate slots are in the past, transitions the poll to `Archived`.
  3. Builds 30-minute candidate slots in the poll's timezone and evaluates them against your Google Calendar busy intervals, buffers, and (if enabled) working hours.
  4. Merges contiguous available slots and submits `createPollResponse` or `updatePollResponse` (reusing the persisted `ExternalResponseId` so repeated syncs update in place instead of creating duplicates).
- **Optional Session Token:** Because LettuceMeet's internal GraphQL API may require authentication for certain polls or response updates, you can optionally attach a Bearer session token per poll. It is encrypted at rest via ASP.NET Core Data Protection.
- **Error Classification:**
  - `401 / 403` or GraphQL unauthorized errors → `ActionRequired` (`AuthRequired`).
  - GraphQL schema/field changes → `Failed` (`SchemaChanged`).
  - `429` or `5xx` / timeouts → transient failure retried automatically by Hangfire with exponential backoff.

---

## Datumprikker Connector (`Microsoft.Playwright`)

- **Supported URL formats:** `https://datumprikker.nl/...` and `https://datumprikker.com/...`.
- **Browser Pool & Memory Safety:**
  - `PlaywrightBrowserPool` lazily launches a single shared headless Chromium process, recycles it when idle after 50 contexts, recovers automatically if Chromium crashes, and creates a fresh, isolated `IBrowserContext` per sync job (preventing cookie or session leakage between multi-user hosts).
  - Route guards block any non-HTTPS or internal/private-IP browser subrequests (`localhost`, RFC 1918, metadata IPs, `.local`, `.internal`).
  - Concurrency is capped via `MeetMesh:MaxConcurrentBrowserJobs` (default **`2`**) to keep RAM usage predictable on small VPS or container plans.
- **3-State Availability Mapping:**
  - `Available` → **Yes / Beschikbaar**
  - `BufferConflict` → **If needed / Indien nodig (Maybe)** when the poll's **Mark buffer overlaps as "If needed"** option is enabled; otherwise **No / Niet beschikbaar**.
  - `BusyConflict` / `OutsideWorkingHours` → **No / Niet beschikbaar**
- **Closed Polls & Auto-Archiving:** Detects finalized/closed poll banners or all-past candidate dates and transitions the poll to `Archived`.
- **Anti-Bot / CAPTCHA Handling:** If Datumprikker presents a Cloudflare Turnstile, reCAPTCHA, hCaptcha, or verification challenge, MeetMesh **never attempts to bypass it**. Instead, the job stops immediately, marks the poll `ActionRequired` (`AntiBotChallenge`), dispatches your optional failure webhook, and surfaces an alert on the dashboard.
- **DOM Selector Drift:** If Datumprikker updates its frontend markup and candidate options or submit buttons cannot be located, MeetMesh marks the poll `Failed` (`SelectorMismatch`) with diagnostics and displays a one-click **Retry Sync** button.

---

## Timeful Connector (`HttpClient` + REST)

- **Supported URL formats:** `https://timeful.app/e/<id>` and legacy `https://schej.it/e/<id>` (optional `/responded` suffix). Availability groups (`/g/`) and sign-up forms (`/s/`) are rejected with an actionable validation message.
- **How it works:**
  1. Sends `GET https://timeful.app/api/events/<id>` to retrieve `name`, `type`, `dates`, `duration`, `timeIncrement`, `hasSpecificTimes`, `times`, `daysOnly`, `isArchived`, `isDeleted`, and `scheduledEvent`.
  2. Transitions archived, deleted, scheduled, or all-past polls to `Archived`. Rejects undated `type: "dow"` polls, groups, and sign-up forms as non-transient errors.
  3. Builds candidate slots for standard `specific_dates` grids (respecting `timeIncrement`, defaulting to 15 minutes), explicit `hasSpecificTimes` slot lists, or whole-day `daysOnly` polls (evaluated against the user's configured local working-hours windows when `RespectWorkingHours` is `true`, or the full 24-hour local day `[00:00, +1d 00:00)` when `RespectWorkingHours` is `false`).
  4. Evaluates slots via `AvailabilityEngine` and submits full-mirror availability via `POST https://timeful.app/api/events/<id>/response` with individual UTC slot start instants:
     - `Available` → `availability`
     - `BufferConflict` → `ifNeeded` when **Mark buffer overlaps as "If needed"** is enabled; otherwise omitted
     - `BusyConflict` / `OutsideWorkingHours` → omitted
- **Guest Mode & Optional Session Cookie:**
  - By default, submits in guest mode (`guest: true`) keyed by `ParticipantName`. MeetMesh stores the synced guest name in `ExternalResponseId` and calls `POST /api/events/<id>/rename-user` before submitting if `ParticipantName` changes (returning `ActionRequired` if another guest already owns the new name).
  - Optionally attach an encrypted Timeful `session` cookie per poll to sync under your signed-in Timeful account (`guest: false`). `TimefulConnector`'s `HttpClient` disables automatic cookie storage (`UseCookies = false`) so cookies never leak across users.
- **Error Classification:**
  - `404` → `Failed` (`PollNotFound`).
  - `401 / 403` → `ActionRequired` (`AuthRequired`).
  - `429` or `5xx` / timeouts → transient failure retried automatically by Hangfire with exponential backoff.

---

## Poll Groups & Live Inheritance

Polls can be organized into reusable **Poll Groups** (e.g., *Work*, *Social*, *Hobbies*) with:
- Custom weekly working hours (supporting multiple ranges per day and overnight windows crossing midnight),
- Before/after buffer overrides,
- Default **Respect working hours** and **"If needed" (Maybe)** flags,
- Participant display name and email overrides, and
- Per-group calendar selection & per-calendar include/exclude regex and all-day filter overrides.

Member polls without explicit per-poll overrides **inherit live** from their group — editing a group automatically re-queues all active member polls for re-sync (and updates Google Calendar push watches for newly referenced calendars).

---

## Auto-Archiving & Failure Alerts

- **Auto-Archiving:** Polls whose candidate dates have all passed or that are marked finalized/closed on the provider automatically transition to `Archived` so background workers stop polling them.
- **Failure Alerts & One-Click Retry:** Permanent failures (DOM selector drift, GraphQL schema changes, missing auth, or anti-bot/CAPTCHA gates resulting in `Failed` or `ActionRequired`) surface in a prominent dashboard alert banner with one-click **Retry Sync** and an optional SSRF-validated failure alert webhook (Discord, Slack, ntfy, or custom — see [Production Deployment](deployment.md#failure-notification-webhooks)).

---

## Per-Poll Behavior Options

| Option | Default | Effect |
| --- | --- | --- |
| `Respect working hours` | `true` | When `true`, slots outside your weekly working hours (in your IANA timezone) are marked unavailable. Turn `false` for evening/weekend social polls so only calendar busy conflicts are checked. |
| `Mark buffer overlaps as "If needed"` *(Datumprikker & Timeful)* | `false` | Maps slots that are free of direct calendar conflicts—but overlap your before/after buffer—to Datumprikker's **"If needed" (Maybe)** option or Timeful's **`ifNeeded`** tier instead of Unavailable. |
