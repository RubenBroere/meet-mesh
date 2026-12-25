# Calendars & Poll Setup

MeetMesh decouples **application sign-in** (built-in invite-only email/password accounts) from **calendar access** (per-user Google OAuth 2.0 and/or subscribed `.ics` URL feeds).

## 1. Google Calendar OAuth 2.0 Setup

Each user connects their own Google account under **Settings → Calendars**.

1. In [Google Cloud Console](https://console.cloud.google.com/), enable the **Google Calendar API**.
2. Under **Google Auth Platform**, add read-only scopes: `openid`, `email`, and `https://www.googleapis.com/auth/calendar.readonly`.
3. Create **separate Web OAuth Client IDs** for local development vs. production (never mix `localhost` URIs into a production client):
   - **Local Dev redirect URIs:** `http://localhost:5173/api/calendars/callback`, `http://localhost:5000/api/calendars/callback`, `http://localhost:8080/api/calendars/callback`
   - **Production origin & redirect URI:** `https://<your-domain>` and `https://<your-domain>/api/calendars/callback`
4. Set `Google__ClientId`, `Google__ClientSecret`, `MeetMesh__PublicBaseUrl`, and (recommended) `MeetMesh__SupportEmail` in `.env`.

### Avoid the 7-Day Refresh Token Expiry Trap

Because `calendar.readonly` is a sensitive scope, Google expires refresh tokens after **7 days** while Audience is in **Testing** mode.

- Publish your OAuth Audience to **In Production** (works immediately for self-hosted/invite-only instances; users simply click _Advanced → Go to MeetMesh_ once if unverified).
- Any user who connected while in **Testing** mode (or before rotating to a new Production Client ID) must click **Reconnect** under **Settings → Calendars** to issue a long-lived refresh token. Reconnecting preserves calendars and filters and resumes paused polls.

### Google OAuth App Verification Checklist _(Optional)_

To remove the "Unverified App" consent screen:

1. Verify your domain in [Google Search Console](https://search.google.com/search-console) (DNS TXT) using the GCP project owner account.
2. Match Branding URLs to `MeetMesh__PublicBaseUrl`: Home `https://<your-domain>/`, Privacy `https://<your-domain>/privacy`, Terms `https://<your-domain>/terms`, Authorized domain `<your-root-domain>`.
3. Ensure `/`, `/login`, `/privacy`, `/terms`, and `/api/webhooks/google` are publicly reachable (bypass Cloudflare Access if enabled).
4. Users have self-service **Disconnect** (**Settings → Calendars**) and **Delete Account** (**Settings → Account**) controls.
5. Submit an unlisted YouTube demo showing `/login` → **Connect Google** → consent screen (displaying Production `client_id` and `calendar.readonly`) → synced calendars in MeetMesh.

### Push Webhooks

When `MeetMesh__PublicBaseUrl` uses `https://`, MeetMesh automatically registers and renews Google Calendar push watches (`/api/webhooks/google`) for enabled calendars. On local `http://`, watch registration is skipped gracefully and periodic + manual syncs remain available.

## 2. Subscribed `.ics` / `webcal://` Feeds

Subscribe to external iCalendar feeds under **Settings → Calendars** alongside Google Calendar or completely standalone (no Google OAuth required):

- Supports `https://`, `webcal://`, and `webcals://` (Outlook / Office 365, Apple iCloud, Fastmail, Nextcloud, Radicale, Google secret `.ics` links).
- Both Google and `.ics` calendars support per-calendar include/exclude regex and all-day event filters (also overridable per Poll Group).
- Syncs fail closed: if an enabled `.ics` feed cannot be fetched, the job fails transiently and retries instead of voting Available while blind.

## 3. Supported Poll Providers & Sync Behavior

| Provider         | Supported URLs                                | Optional Auth        | "If needed" Buffers | Notes                                                                                                                  |
| ---------------- | --------------------------------------------- | -------------------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **LettuceMeet**  | `lettucemeet.com/l/<id>`, `/event/<id>`       | Bearer session token | No                  | Reuses saved response ID to update in place.                                                                           |
| **Datumprikker** | `datumprikker.nl/...`, `datumprikker.com/...` | —                    | Yes _(Maybe)_       | Runs in isolated headless Chromium; pauses as `ActionRequired` on CAPTCHA/anti-bot challenges (never bypassed).        |
| **Timeful**      | `timeful.app/e/<id>`, `schej.it/e/<id>`       | `session` cookie     | Yes _(`ifNeeded`)_  | Guest mode by default (auto-renames if participant name changes); groups (`/g/`) and sign-ups (`/s/`) are unsupported. |

- **Full-Mirror Sync:** Every sync re-evaluates all candidate slots against current busy intervals, buffers, and working hours, automatically freeing slots when calendar events are cancelled.
- **Poll Groups:** Define reusable working hours, buffers, participant details, and calendar/filter rules; member polls without overrides inherit live and re-sync automatically when the group changes.
- **Per-Poll Options:** `Respect working hours` (default `true`; disable for evening/weekend polls) and `Mark buffer overlaps as "If needed"` (default `false`; Datumprikker & Timeful).
- **Auto-Archiving & Alerts:** Finalized or all-past polls archive automatically. Permanent failures (`Failed` / `ActionRequired`) show a dashboard alert with one-click retry and trigger your optional failure webhook.
