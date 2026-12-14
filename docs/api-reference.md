# API Reference

All authenticated `/api/*` endpoints use the HttpOnly session cookie issued after Keycloak OIDC sign-in (`meetmesh.session`) and strictly scope every database query to the authenticated user's `UserId`.

State-changing `/api/*` mutations (`POST`, `PUT`, `PATCH`, `DELETE`) enforce CSRF protection via `Sec-Fetch-Site` / `Origin` checks and require the `X-Requested-With: XMLHttpRequest` header (sent automatically by the frontend client). Unmatched `/api/*` paths return `404 Not Found` RFC 7807 `ProblemDetails` JSON.

---

## Authentication

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/auth/login?returnUrl=/` | Public | Starts the Keycloak OIDC Authorization Code + PKCE login flow (validates `returnUrl` against open redirects). |
| `GET` | `/api/auth/antiforgery` | Public | Returns `{ headerName, formFieldName, requestToken }` for CSRF-protected form posts (such as top-level browser logout). |
| `POST` | `/api/auth/logout` | Authenticated | Validates the ASP.NET Core antiforgery token, clears the MeetMesh cookie, and signs out of Keycloak OIDC. |
| `GET` | `/api/auth/me` | Public | Returns `{ authenticated, user?: { id, email, displayName, isAdmin } }`. |

---

## Calendars (Google OAuth & Subscribed URL Feeds)

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/calendars` | Authenticated | Returns Google connection status, `MonitoredCalendars` (with `hasActiveWebhook`, `webhookExpiresAt`, and filter fields), and `Subscriptions` (URL calendars). |
| `GET` | `/api/calendars/connect` | Authenticated | Sets a single-use HttpOnly OAuth nonce cookie and redirects to Google OAuth 2.0 (`openid`, `email`, `calendar.readonly`, `access_type=offline`, `prompt=consent`). |
| `GET` | `/api/calendars/callback` | Authenticated | Validates the signed state and single-use OAuth nonce cookie, persists encrypted tokens, fetches `CalendarList`, and registers push watches. |
| `POST` | `/api/calendars/refresh` | Authenticated | Refreshes the user's `MonitoredCalendars` from Google `CalendarList` (paginated, pruning deleted calendars). |
| `PUT` | `/api/calendars/selection` | Authenticated | Updates enabled Google calendars (`{ "enabledCalendarIds": ["primary", ...] }`), updates push watches, and queues active polls for re-sync. |
| `PUT` | `/api/calendars/google/{id}/filter` | Authenticated | Updates per-calendar event filter (`includeEventRegex`, `excludeEventRegex`, `eventFilterFields`, `ignoreAllDayEvents`) and queues active polls for re-sync. |
| `POST` | `/api/calendars/watch/renew` | Authenticated | Renews Google Calendar push watches for the current user (rate-limited). |
| `DELETE` | `/api/calendars/disconnect` | Authenticated | Stops active watch channels, deletes the user's Google connection, and re-queues active polls. |
| `GET` | `/api/calendars/subscriptions` | Authenticated | Lists the current user's subscribed iCalendar (`.ics`) URL feeds. |
| `POST` | `/api/calendars/subscriptions` | Authenticated | Validates & fetches a new `.ics` / `webcal://` URL (`{ "name", "feedUrl", ...optional filter fields }`), saves it, and queues active polls for re-sync. |
| `PATCH` | `/api/calendars/subscriptions/{id}` | Authenticated | Updates subscription `name`, `isEnabled`, or event filter fields (re-syncing active polls on change). |
| `POST` | `/api/calendars/subscriptions/{id}/sync` | Authenticated | Immediately re-fetches and validates the `.ics` feed and queues active polls for re-sync (rate-limited). |
| `DELETE` | `/api/calendars/subscriptions/{id}` | Authenticated | Deletes the subscribed calendar and queues active polls for re-sync. |

### Event Filter Fields (`MonitoredCalendar`, `SubscribedCalendar`, `PollGroupCalendarRule`)
- `includeEventRegex` (`string?`, max 500 chars): Only events matching this regex count as busy.
- `excludeEventRegex` (`string?`, max 500 chars): Events matching this regex are ignored (takes precedence over include).
- `eventFilterFields`: `"SummaryOnly"` or `"SummaryDescriptionLocation"`.
- `ignoreAllDayEvents` (`bool`): When `true`, all-day (`VALUE=DATE`) events are ignored.

---

## Poll Groups

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/poll-groups` | Authenticated | Lists the current user's poll groups with `pollCount`, working windows, buffers, identity overrides, and `calendarRules`. |
| `POST` | `/api/poll-groups` | Authenticated | Creates a new poll group (case-insensitively unique `name` per user; returns `409 Conflict` on duplicate). |
| `PUT` | `/api/poll-groups/{id}` | Authenticated | Updates a poll group's rules, refreshes Google watch channels for newly referenced calendars, and re-queues member polls. |
| `DELETE` | `/api/poll-groups/{id}` | Authenticated | Deletes the poll group, detaches member polls to global defaults, and re-queues affected polls. |
| `GET` | `/api/poll-groups/{id}/polls` | Authenticated | Lists polls belonging to the group. |
| `POST` | `/api/poll-groups/{id}/sync` | Authenticated | Re-queues all active polls in the group for immediate sync (`202 Accepted`). |

---

## Synced Polls

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/polls?includeArchived=false` | Authenticated | Lists the current user's tracked polls (with `latestAttempt` summary, effective values, and `has*Override` flags). |
| `POST` | `/api/polls` | Authenticated | Validates and creates a new tracked poll (LettuceMeet, Datumprikker, or Timeful, optionally assigned to `pollGroupId`), then enqueues an immediate Hangfire sync job. |
| `PATCH` | `/api/polls/{id}` | Authenticated | Updates group membership (`pollGroupId` / `clearPollGroup` / `keepPollOverrides`), per-poll overrides (`participantName`, `participantEmail`, `respectWorkingHours`, `markBufferOverlapAsMaybe` + `clear*Override` flags), `isEnabled`, or `providerToken` (pass `""` to clear). |
| `POST` | `/api/polls/{id}/sync` | Authenticated | One-click **Sync Now / Retry Sync** — resets error state and enqueues an immediate Hangfire job (`202 Accepted`, rate-limited). |
| `GET` | `/api/polls/{id}/attempts` | Authenticated | Returns the 20 most recent `PollSyncAttempt` audit rows for the poll. |
| `DELETE` | `/api/polls/{id}` | Authenticated | Deletes the tracked poll and its sync history. |

### Example `POST /api/polls` Request
```json
{
  "pollUrl": "https://datumprikker.nl/p/xyz789",
  "pollGroupId": null,
  "participantName": "Alice Admin",
  "participantEmail": "alice@meetmesh.local",
  "respectWorkingHours": true,
  "markBufferOverlapAsMaybe": true,
  "providerToken": null
}
```

---

## Settings & Failure Webhooks

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/settings` | Authenticated | Returns IANA `timeZoneId`, buffers (`0–180`), `weeklyWindows` (supports multiple ranges per day and overnight windows), and `failureWebhookUrl`. |
| `PUT` | `/api/settings` | Authenticated | Validates timezone, time ranges, buffers, and webhook URL (SSRF check), saves settings, and re-queues active polls. |
| `POST` | `/api/settings/webhook/test` | Authenticated | Sends a test failure alert JSON payload to the provided or saved `failureWebhookUrl` (rate-limited). |

---

## Webhooks & Operations

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `POST` | `/api/webhooks/google` | Channel Token + Resource ID | Google Calendar push notification receiver (verifies `X-Goog-Channel-ID`, constant-time `X-Goog-Channel-Token`, `X-Goog-Resource-ID`, and channel expiry; rate-limited). |
| `GET` | `/health` | Public | Liveness and PostgreSQL connectivity health check (`200 Healthy`). |
| `GET` | `/hangfire` | `meetmesh-admin` | Hangfire job queue dashboard (`401` anonymous, `403` non-admin, CSRF antiforgery enabled). |
