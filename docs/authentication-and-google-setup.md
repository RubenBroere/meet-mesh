# Authentication & Google Calendar Setup

MeetMesh cleanly decouples **application login** (handled directly by MeetMesh's built-in invite-only email/password authentication) from **Google Calendar access** (connected per user inside MeetMesh via Google OAuth 2.0).

---

## 1. Built-In Invite-Only Authentication

MeetMesh stores user accounts directly in PostgreSQL (`users`) with no external identity server required:

- **Password Hashing:** `PBKDF2-HMAC-SHA256` (210,000 iterations, random 16-byte salt, constant-time verification including dummy verification for unknown emails).
- **Password Policy:** 12–128 characters.
- **Brute-Force Defense:** Per-IP rate limiting (`30 req/min` on auth endpoints) plus per-account lockout (`5` consecutive failed sign-in attempts lock the account for `15` minutes).
- **Immediate Session Revocation:** Every `meet-mesh.session` `HttpOnly` cookie carries a `SecurityStamp` checked against PostgreSQL on every request. Changing your password, completing a password reset, changing an account's admin role, or disabling/deleting a user revokes active sessions immediately.

### Local Development (Auto-Seeded)
In `ASPNETCORE_ENVIRONMENT=Development`, when the `users` table is empty (and no `MeetMesh__BootstrapAdmin*` override is set), startup automatically seeds two local dev accounts:

- **Admin:** `alice@meet-mesh.local` / `alice-dev-password` (has access to the **Users** tab and `/hangfire`)
- **Member:** `bob@meet-mesh.local` / `bob-dev-password` (standard isolated workspace, `/hangfire` returns `403 Forbidden`)

### Production Initial Admin Bootstrap
On a fresh production database, set these environment variables in `/opt/meet-mesh/.env` before starting MeetMesh:

```env
MeetMesh__BootstrapAdminEmail=you@example.com
MeetMesh__BootstrapAdminPassword=<strong-12+-char-password>
MeetMesh__BootstrapAdminName=Your Name
```

- Bootstrapping runs **only when the `users` table has 0 rows** (guarded by a PostgreSQL advisory lock).
- Once the initial admin account is created, these variables are ignored and you may safely remove `MeetMesh__BootstrapAdminPassword` from `.env`.
- There is no public self-registration or unauthenticated setup screen.

### Inviting Users & Resetting Passwords (No SMTP Required)
Admins manage accounts from the **Users** tab (visible only to admins):

1. **Invite User:** Enter the invitee's email (and optional suggested name / admin role) to generate a single-use invite link (`https://<your-domain>/login#invite=<token>`, valid 72 hours by default). Copy and send the link directly via chat or email.
2. **Reset Password:** Click **Reset Password** on any active user to generate a single-use reset link (`https://<your-domain>/login#reset=<token>`, valid 24 hours by default).
3. **Token Security:** Only the SHA-256 hash of each token is stored in `user_action_tokens`, raw links are displayed once at creation, and using URL `#` hash fragments + `POST` body validation ensures raw tokens never appear in server or reverse-proxy access logs.
4. **Self-Service Account Settings:** Every signed-in user can update their display name and change their own password under **Settings → Account** (changing your password keeps your current browser signed in while immediately revoking all other active sessions).
5. **Admin Guardrails:** Admins cannot disable, demote, or delete themselves, and MeetMesh prevents removing the last active admin.

---

## 2. Google Calendar OAuth 2.0 Setup

Each authenticated host connects their own Google account inside the MeetMesh dashboard (**Google Calendars → Connect Google Calendar**).

### Creating Google Cloud Credentials
1. Open the [Google Cloud Console](https://console.cloud.google.com/) and create or select a project.
2. Enable the **Google Calendar API**.
3. Configure the **Google Auth Platform** (Branding / Audience / Data Access) and add scopes (least privilege — read-only):
   - `openid`
   - `email`
   - `https://www.googleapis.com/auth/calendar.readonly`
4. Under **Google Auth Platform → Clients → Create Client** (Web application), create **separate OAuth Client IDs** for local development vs. production:
   - **Local Development client** (Authorized Redirect URIs):
     - Local (Vite hot-reload): `http://localhost:5173/api/calendars/callback`
     - Local (Direct API): `http://localhost:5000/api/calendars/callback`
     - Local (Docker Compose): `http://localhost:8080/api/calendars/callback`
   - **Production client** (Authorized Redirect URIs — **no `localhost` URIs**):
     - Authorized JavaScript origin: `https://<your-domain>`
     - Authorized redirect URI: `https://<your-domain>/api/calendars/callback`
5. Set the environment variables on MeetMesh:

```env
MeetMesh__PublicBaseUrl=https://meet-mesh.example.com
MeetMesh__SupportEmail=you@example.com
Google__ClientId=<your-production-google-client-id>
Google__ClientSecret=<your-production-google-client-secret>
```

> **Local Dev Note:** In `Development`, `MeetMesh:PublicBaseUrl` is left empty by default so Google OAuth callbacks automatically match the active local origin (`http://localhost:5173` via Vite or `http://localhost:5000` directly). Set `MeetMesh__PublicBaseUrl` explicitly only if you want a fixed origin (for example, an HTTPS tunnel URL to test Google push webhooks locally).

### Production Readiness: Testing Mode vs. In Production & App Verification

1. **Why Separate Dev and Production OAuth Clients?**
   - Do **not** reuse the same Client ID and Client Secret with both `http://localhost:*` and `https://<your-domain>` redirect URIs. Keeping a separate Production Web Client ID in the same GCP project (or a dedicated Production GCP project) isolates secrets, keeps `localhost` off production redirect lists, and prevents Google OAuth verification rejections.
2. **Avoid the 7-Day Refresh Token Expiry Trap (`Testing` → `In Production`):**
   - Because `https://www.googleapis.com/auth/calendar.readonly` is a **sensitive scope**, Google automatically **expires refresh tokens after 7 days** while the project's OAuth Audience is in **Testing** mode.
   - Under **Google Auth Platform → Audience**, publish the app to **In Production**.
   - **Important:** Any user who connected Google Calendar while the app was in **Testing** mode (or before rotating to a new Production Client ID) must click **Reconnect** under **Calendar Sources → Google Calendar** to issue a fresh long-lived refresh token. Reconnecting in place preserves all monitored calendars and per-calendar regex filters, and automatically resumes any polls paused in `ActionRequired` (`CalendarAuthFailed`).
3. **Full Google OAuth App Verification (Removing the "Unverified App" Screen):**
   - **Unverified `In Production` mode** works immediately for self-hosted / invite-only instances (<100 users) with no 7-day token expiry; invited users simply click **Advanced → Go to MeetMesh** once on initial consent.
   - To remove the warning screen via **Google OAuth App Verification**:
     1. **Verify your domain** in [Google Search Console](https://search.google.com/search-console) (DNS TXT record) using the same Google account that owns the GCP project.
     2. **Configure Branding** in Google Auth Platform (keeping the exact same canonical origin as `MeetMesh__PublicBaseUrl`, e.g., `https://meet-mesh.com`):
        - App name: `MeetMesh`
        - App home page: `https://<your-domain>/` (serves a public, crawlable landing page explaining MeetMesh and its read-only Google Calendar usage with no login wall; sign-in lives at `/login` and the authenticated workspace lives at `/app`)
        - Privacy Policy link: `https://<your-domain>/privacy` (served directly as anonymous HTML by MeetMesh with full data collection/retention/GDPR disclosures, the Google API Services User Data Policy / Limited Use statement, and `<!--email_off-->` around `MeetMesh__SupportEmail` so Cloudflare does not obfuscate it)
        - Terms of Service link (optional): `https://<your-domain>/terms` (served directly as anonymous HTML by MeetMesh)
        - Authorized domain: `<your-root-domain>` (never add `localhost`)
     3. **Public visibility (Cloudflare Access note):** If your hostname sits behind a Cloudflare Access login policy, ensure `/`, `/login`, `/privacy`, `/terms`, and `/api/webhooks/google` are publicly reachable (or remove Access login on the app hostname, since MeetMesh enforces its own invite-only authentication).
     4. **Self-Service Data & Account Controls:** Users can immediately disconnect Google Calendar under **Calendar Sources → Google Calendar → Disconnect** (stopping active push watches and erasing OAuth tokens) or permanently delete their entire MeetMesh account under **Settings → Account → Delete Account**.
     5. **Submit in Verification Center:** Provide a short unlisted YouTube demo video showing MeetMesh login (`/login`) → clicking **Connect Google** → the Google OAuth consent screen displaying your Production `client_id` in the URL bar and the `calendar.readonly` permission → calendar list & availability sync inside MeetMesh.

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
