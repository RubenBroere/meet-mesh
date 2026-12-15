# Authentication (Keycloak) & Google Calendar Setup

MeetMesh cleanly decouples **application login** (handled by **Keycloak** via OpenID Connect) from **Google Calendar access** (connected per user inside MeetMesh via Google OAuth 2.0).

---

## 1. Keycloak OIDC Authentication

### Local Development (Pre-Seeded)
Both `.devcontainer/docker-compose.yml` and the root `docker-compose.yml` boot Keycloak 26 with `keycloak/meet-mesh-realm.json` automatically imported:

- **Realm:** `meet-mesh`
- **Client ID:** `meet-mesh-api` (confidential client, secret: `meet-mesh-dev-secret`)
- **Admin Role:** `meet-mesh-admin` (grants access to `/hangfire`)
- **Dev Users:**
  - `alice` / `alice` (`alice@meet-mesh.local`, roles: `meet-mesh-admin`, `meet-mesh-user`)
  - `bob` / `bob` (`bob@meet-mesh.local`, role: `meet-mesh-user`)

### Production Keycloak Configuration
To connect MeetMesh to your own Keycloak server:

1. Create or choose a realm (e.g., `meet-mesh`).
2. Create a **confidential** OpenID Connect client (e.g., `meet-mesh-api`):
   - **Client authentication:** On
   - **Standard flow:** On (PKCE S256 is used automatically by ASP.NET Core)
   - **Valid redirect URIs:** `https://<your-domain>/signin-oidc`
   - **Valid post logout redirect URIs:** `https://<your-domain>/*`
   - **Web origins:** `https://<your-domain>`
3. Create a realm role named `meet-mesh-admin` (or customize `Keycloak__AdminRole`) and assign it to users who should access `/hangfire`.
4. Ensure realm roles are included in tokens (either via a Realm Role protocol mapper emitting the `roles` claim, or Keycloak's default `realm_access.roles` claim — MeetMesh reads both).
5. Set environment variables on MeetMesh:

```env
Keycloak__Authority=https://auth.example.com/realms/meet-mesh
Keycloak__ClientId=meet-mesh-api
Keycloak__ClientSecret=<your-client-secret>
Keycloak__AdminRole=meet-mesh-admin
Keycloak__RequireHttpsMetadata=true
Keycloak__AllowVerifiedEmailRelink=false
```

> **Account Relinking Security:** By default (`Keycloak__AllowVerifiedEmailRelink=false`), MeetMesh refuses to silently re-link an existing user's email to a different Keycloak `sub` claim. Only enable `Keycloak__AllowVerifiedEmailRelink=true` temporarily if migrating users to a new Keycloak realm where `email_verified` is strictly trusted.

> **Docker / Internal Network Note:** If MeetMesh reaches Keycloak over an internal Docker URL while users log in via a public URL, set `Keycloak__MetadataAddress` to the internal `.well-known/openid-configuration` URL and enable `KC_HOSTNAME_BACKCHANNEL_DYNAMIC=true` on Keycloak 26+.

---

## 2. Google Calendar OAuth 2.0 Setup

Each authenticated host connects their own Google account inside the MeetMesh dashboard (**Google Calendars → Connect Google Calendar**).

### Creating Google Cloud Credentials
1. Open the [Google Cloud Console](https://console.cloud.google.com/) and create or select a project.
2. Enable the **Google Calendar API**.
3. Configure the **OAuth consent screen** (External or Internal) and add scopes (least privilege — read-only):
   - `openid`
   - `email`
   - `https://www.googleapis.com/auth/calendar.readonly`
4. Under **Credentials → Create Credentials → OAuth client ID** (Web application), add the Authorized Redirect URI(s):
   - Local (Vite hot-reload): `http://localhost:5173/api/calendars/callback`
   - Local (Direct API): `http://localhost:5000/api/calendars/callback`
   - Local (Docker Compose): `http://localhost:8080/api/calendars/callback`
   - Production: `https://<your-domain>/api/calendars/callback`
5. Set the environment variables on MeetMesh:

```env
MeetMesh__PublicBaseUrl=https://meet-mesh.example.com
Google__ClientId=<your-google-client-id>
Google__ClientSecret=<your-google-client-secret>
```

> **Local Dev Note:** In `Development`, `MeetMesh:PublicBaseUrl` is left empty by default so Google OAuth callbacks automatically match the active local origin (`http://localhost:5173` via Vite or `http://localhost:5000` directly). Set `MeetMesh__PublicBaseUrl` explicitly only if you want a fixed origin (for example, an HTTPS tunnel URL to test Google push webhooks locally).

### Calendar Selection & Per-Calendar Event Filters
- After connecting Google Calendar, MeetMesh fetches your paginated `CalendarList` so you can select which calendars count toward busy conflicts.
- Both Google calendars and subscribed `.ics` URL calendars support per-calendar event filters (also overridable inside Poll Groups):
  - `includeEventRegex` (max 500 chars): only matching events count as busy.
  - `excludeEventRegex` (max 500 chars): matching events are ignored (takes precedence over include).
  - `eventFilterFields`: match against `SummaryOnly` or `SummaryDescriptionLocation`.
  - `ignoreAllDayEvents`: optionally skip all-day (`VALUE=DATE`) events.

### Push Notification Webhooks (`/api/webhooks/google`)
- When `MeetMesh__PublicBaseUrl` uses **HTTPS**, MeetMesh automatically registers a Google Calendar push watch (`Events.Watch`) for every enabled calendar in `MonitoredCalendars`.
- Each watch channel receives a unique `WebhookChannelId` and random 24-byte `WebhookChannelToken`.
- Incoming requests to `POST /api/webhooks/google` are verified using constant-time comparison (`CryptographicOperations.FixedTimeEquals`) against the stored channel token, plus `X-Goog-Resource-ID` and channel expiration checks.
- Initial `X-Goog-Resource-State: sync` pings return `200 OK`; subsequent `exists` notifications enqueue Hangfire sync jobs for all active, non-archived, non-`ActionRequired` polls that actually use the changed calendar (either globally or via a Poll Group's custom calendar rules).
- Google Calendar watch channels expire after ~7 days. The recurring `WebhookRenewalJob` runs every 12 hours to automatically renew watches expiring within 24 hours, and users can manually trigger renewal from the dashboard (**Renew Watches**).
- If running locally over `http://`, watch registration is skipped gracefully and periodic polling + manual **Sync Now** remain available.

### Encrypted Token Storage
Google OAuth refresh tokens, access tokens, and optional poll provider tokens are encrypted using ASP.NET Core Data Protection (`meet-mesh.tokens.v1`) with keys persisted in PostgreSQL (`data_protection_keys`). Set `MeetMesh__DataProtectionMasterKey` in production to encrypt the persisted XML keys at rest using AES-256-GCM (HKDF-SHA256 derived).

---

## 3. Subscribed URL Calendars (iCal / `.ics` / `webcal://`)

Users can subscribe to any external iCalendar feed URL in **Calendars → Subscribed URL Calendars** — either alongside Google Calendar or completely standalone (no Google OAuth required):

- **Supported schemes:** `https://...` and `webcal://...` / `webcals://...` (automatically normalized to `https://`).
- **Supported sources:** Microsoft Outlook / Office 365 ICS links, Apple iCloud public calendars, Fastmail, Nextcloud, Radicale, and Google Calendar secret `.ics` addresses.
- **Parsing behavior (`Ical.Net`):**
  - Expands recurring `VEVENT` rules (`RRULE`) within the poll's date window (blocking `FREQ=SECONDLY` and capping events/occurrences to prevent DoS).
  - Ignores `STATUS:CANCELLED` and `TRANSP:TRANSPARENT` ("Free") events, and applies optional include/exclude regex and all-day event filters.
  - Interprets floating and all-day (`VALUE=DATE`) events in the user's configured IANA timezone.
  - Fails closed during poll sync: if an enabled `.ics` feed cannot be fetched or parsed, the sync fails transiently and retries via Hangfire rather than voting Available while blind.
- **Security & limits:** Feeds are validated through `OutboundUrlValidator` + DNS-pinning `SocketsHttpHandler` (enforcing HTTPS port 443, manual redirect re-validation up to 3 hops, and blocking loopback, RFC 1918, CGNAT, 6to4/NAT64, and cloud metadata IPs unless `MeetMesh__AllowPrivateCalendarFeeds=true`), capped at **5 MB**, and fetched with a 15-second timeout.
