# BlastLine

Pick a template, drop in recipients, send. Campaigns are optional.

**[Try the live demo](https://nanashi86.github.io/BlastLine/)**: the full app running in your browser, with simulated sending and sample Salesforce data. Nothing is actually sent.

BlastLine is a self-hosted tool for email blasts and broadcast faxes, built to replace a paid Salesforce marketing add-on for teams that mostly need to send updates to the people already in their CRM. It reads audiences straight from Salesforce, respects opt-outs, and writes results back to Salesforce Campaigns, without a per-contact license.

## What it does

- **Email editor:** paste from Word with fonts and spacing kept, or start from a template. Header, hero image, button and footer sections; tables, images, symbols and alignment; light and dark mode.
- **Personalization:** `{{FirstName}}`, `{{Company}}`, any column from the list, fallbacks like `{{FirstName|there}}`, and countdown tags that read "in 5 days".
- **Recipients:** import a CSV (columns mapped automatically), edit in a grid, save reusable lists, or pull live Salesforce Campaigns and Reports through a searchable picker.
- **Salesforce:** OAuth sign-in with PKCE, encrypted refresh token, Production and Sandbox switch. Email and fax opt-outs are honored automatically. Linking a send to a Campaign marks everyone it reached as Sent.
- **Sending:** durable batch queue with rate limiting, retries, idempotency keys and crash recovery, through Resend or Amazon SES.
- **Blast Fax:** PDF upload, cover sheet, number checking, do-not-fax list, sent in waves through a pluggable provider.
- **Scheduling:** send later or on a repeat; Salesforce audiences are re-read right before each send.
- **History and analytics:** every send with who it reached, failures, retry, delivery tracking and Salesforce write-back results.
- **White-label branding:** company name, logo and three-color theme, applied across the app.

Built with Next.js, React, TypeScript, Tailwind, Tiptap and SQLite, with around 240 automated tests.

## Run it

Needs Node 22 or newer.

```bash
npm install
cp .env.example .env.local
npm run dev        # http://localhost:3000
npm test           # no network needed
```

It starts in mock mode: every step works and no email leaves your machine.
Recipients on `@bounce.test` are rejected on purpose, so you can see failures and Retry.
Salesforce > "All active contacts" loads 2,000+ sample rows for a load test.

## How it fits together

```
src/
  app/page.tsx                  The one-page Composer
  app/api/                      Thin routes over the services below
  components/composer/          Editor, recipients, spreadsheet, preview, send
  lib/word-paste.ts             Cleans Word's clipboard HTML, recovers images from RTF
  lib/email/document.ts         The sections of an email: header, hero, body, button, footer
  lib/email/compile.ts          Assembles sections, inlines CSS, adds the Outlook wrapper, hosts images
  lib/email/merge.ts            {{FirstName}}, {{LastName}}, {{Company}}, {{Current_Year}}, {{Tag|fallback}}
  lib/providers/                RecipientProvider: CsvProvider, SavedListProvider, SalesforceProvider
  lib/transports/               EmailTransportService: MockTransport, ResendTransport, SesTransport
  lib/dispatch/                 Rate limiter and the durable batch engine
  lib/store.ts                  All SQL (SQLite)
```

**Add a recipient source:** implement `RecipientProvider`, add one line to `lib/providers/index.ts`.

**Salesforce:** `lib/salesforce/` holds the OAuth sign-in (`oauth.ts`), live campaigns and reports (`live.ts`), and campaign write-back (`attribution.ts`). See Connect Salesforce below.

**Add an email service (Microsoft Graph, Amazon SES):** implement `EmailTransportService`, add it to `lib/transports/index.ts`. Set `maxBatchSize` to that service's limit and the queue adapts. No UI or template code changes.

## How a send works

1. The list is deduped, invalid addresses and unsubscribes are removed, and the email is compiled once.
2. Recipients are written to SQLite in fixed batches of 100, Resend's batch limit.
3. Workers claim whole batches. A shared limiter spaces requests `SEND_BATCH_DELAY_MS` apart (300ms by default).
4. Each batch has a stable idempotency key, so a retry can't double-send (Resend honors keys for 24 hours).
5. 429s and 5xx errors retry with backoff and honor `retry-after`. All workers back off together.
6. A used-up quota, a bad key, or an unverified domain pauses the send with the reason and keeps the rest queued for Resume.
7. If the server dies, the next start picks up where it stopped.

The page follows along on a live stream. At the default delay, 3,000 emails take about 10 seconds plus Resend's response time.

## Test on Resend's free tier

Add these to `.env.local`, then restart:

```
EMAIL_PROVIDER=resend
RESEND_API_KEY=re_your_key
RESEND_ACCOUNT_EMAIL=the-email-on-your-resend-account
```

Leave `RESEND_VERIFIED_DOMAIN` blank. BlastLine uses `onboarding@resend.dev`, and Resend only delivers it to your account's email.
Local test sends carry images inside the message, because inboxes can't reach `localhost`. Use **Send test** to judge the look.

## Send through Amazon SES

Set `EMAIL_PROVIDER=ses`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `SES_MAX_SEND_RATE` to your account's limit, then restart. The AWS user only needs `ses:SendEmail` on the verified sending identity. The account must be out of the SES sandbox to reach real recipients.

BlastLine paces itself to `SES_MAX_SEND_RATE`, so 3,000 emails at 14 per second takes a little over 3.5 minutes. SES has no idempotency keys, so if the server crashes mid-batch, up to 50 emails can repeat on recovery. Bounces and delivery need SES event publishing, which isn't connected yet, so SES sends stay at Awaiting in Sent History.

## Delivery tracking

Sent History counts an email as delivered only when Resend confirms it.

- **While testing locally:** open a send and click **Check delivery**. It looks up up to 100 emails per click.
- **Once hosted:** in Resend, add a webhook to `https://your-host/api/webhooks/resend` for the delivered, bounced, complained, failed, and suppressed email events, then put its signing secret in `RESEND_WEBHOOK_SECRET`.

Bounced and complained addresses go on the suppression list automatically, so they are not emailed again.

## Before the first real send

- [ ] Verify your sending domain in Resend (SPF, DKIM) and set up DMARC.
- [ ] Move to Resend Pro. The free plan stops at 100 emails a day.
- [ ] Set `RESEND_VERIFIED_DOMAIN`, `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, `PUBLIC_BASE_URL`, `UNSUBSCRIBE_SECRET`, and a mailing address (`POSTAL_ADDRESS`, or the footer section). Sends are blocked until these are set.
- [ ] Set `BASIC_AUTH`. Without it, anyone who can reach the app can send as you.
- [ ] Turn on the delivery webhook (see Delivery tracking).
- [ ] Import existing opt-outs. CSV uploads are only checked against this list:
      `curl -u user:pass --data-binary @optouts.csv -H "Content-Type: text/csv" https://your-host/api/suppressions`
- [ ] Paste a real Word document, then send a test to Outlook and Gmail.

## Blast Fax

Switch between **Email** and **Fax** at the top. Work in each mode stays in place when you switch.

A fax send uploads the PDF once and stores it. Only a short reference moves through the queue, so a 3,000-recipient list never becomes one huge request. Recipients are written to SQLite and sent in waves of `FAX_BATCH_SIZE` (100 by default) with `FAX_WAVE_DELAY_MS` (300ms) between waves. Bad numbers are flagged and skipped. Progress streams to the page, and a restart resumes where it stopped.

**Add a fax provider:** implement `FaxTransportService` in `lib/fax/types.ts`, then add it to `lib/fax/transports/index.ts`. `EfaxCorporateTransport` is a skeleton: it builds its payload but doesn't send, and its field names must be matched to your eFax contract.

**Before real faxes:** have counsel review your fax program against the Junk Fax Prevention Act and 47 CFR 64.1200, add an opt-out notice to fax advertisements, and import your do-not-fax list:
`curl -u user:pass --data-binary @do-not-fax.csv -H "Content-Type: text/csv" https://your-host/api/fax/suppressions`

## Schedule a send

Choose **Schedule for Later / Recurring** above the Send button. Pick dates on the calendar, or use Every X Days, then set a time and time zone. Click a weekday heading to select that day across the month.

A Saved list or Salesforce audience can be read fresh at each send, or kept exactly as it is now. Suppressions and opt-outs are always checked at send time. Scheduled jobs appear under Sent history, in Scheduled Queue, where you can pause, edit, or cancel them.

BlastLine must be running for a schedule to fire. A send more than an hour late is skipped and flagged, so a blast never lands hours off schedule. On a serverless host, a cron job must call `/api/dispatch/tick`.

## Countdown tags

Use **Countdown** in the editor or on the fax cover to insert a tag like `{{DaysUntil:2026-11-20}}`. At send time it becomes "in 5 days", "tomorrow", or "today". Dates use the schedule's time zone, or US Central for immediate sends.

## Branding

Settings > Company branding sets the company name, logo, and a three-color theme (main, secondary, and text gray), with presets to start from. Button text switches between white and the text gray, whichever is easier to read. The settings apply to everyone using this copy of BlastLine, and the emails themselves keep their own design.

## Connect Salesforce

Recipients can come straight from a Salesforce Campaign or Report. BlastLine uses sample data until a Salesforce app is set up.

1. In Salesforce Setup, create an External Client App with OAuth turned on. Add the scopes "Manage user data via APIs (api)" and "Perform requests at any time (refresh_token, offline_access)", require PKCE, and add `http://localhost:3000/api/auth/salesforce/callback` (or your host's address) as a callback URL.
2. Set `SALESFORCE_CLIENT_ID`, `SALESFORCE_CLIENT_SECRET`, `SALESFORCE_REDIRECT_URI`, `SALESFORCE_LOGIN_URL`, and `TOKEN_ENCRYPTION_KEY` in `.env.local`, then restart.
3. Open Settings > Connections and click **Sign in with Salesforce**.

One sign-in is shared by everyone using that copy of BlastLine, so a dedicated integration user is a good idea. The refresh token is stored encrypted with AES-256-GCM; access tokens live only in memory and refresh on their own, so scheduled sends work while nobody is signed in to the page.

- **Campaigns** load every member, following Salesforce's paging, so there's no size limit.
- **Reports** must be Tabular or Summary. The Analytics API returns at most 2,000 rows, and BlastLine warns when a report hits that cap.
- **Opt-outs:** `HasOptedOutOfEmail` and `HasOptedOutOfFax` people are left out automatically.
- **Campaign write-back:** link a send to a Campaign, and once it finishes, everyone it reached is added or updated with the member status Sent. People found only by email or fax number are matched to Contacts first, then Leads; no records are ever created, and a member who already Responded is never moved back. Write-back runs apart from sending and retries on its own, so Salesforce limits never hold up a send.
- **Production and Sandbox:** the switch in Settings > Connections picks which org to sign in to. Each org's External Client App has its own keys, so the other org's keys go in `SALESFORCE_SANDBOX_*` (or `SALESFORCE_PRODUCTION_*`).

## Hosting

Run one always-on server with a permanent disk mounted at `/data`. The included `Dockerfile` works on AWS, Railway, Render, Fly, or any host that runs containers. Run only one copy, because the database and send queue live on that disk.

Set these on the host:

- `BASIC_AUTH`: `username:long-password`. Production refuses to open without it.
- `PUBLIC_BASE_URL`: the site's public `https://` address.
- `UNSUBSCRIBE_SECRET`: a long random value. Changing it breaks unsubscribe links in emails already sent.
- `POSTAL_ADDRESS` and your email and fax provider settings.

The host checks `/api/health`. Sends run in the background and resume after a restart. Back up the `/data` disk, because it holds Sent History and the suppression list.

For a serverless host like Vercel, set `DISPATCH_MODE=chunked`. The page then sends through short 8-second requests to `/api/dispatch/tick`, and a cron job can call the same route so a send continues if the page closes. SQLite also needs a permanent disk, which those hosts usually lack.

## Not built yet

- Open and click reporting
- User accounts (`BASIC_AUTH` is one shared sign-in)

## The live demo

The demo on GitHub Pages is the real app, not a mock-up. `npm run build:demo` exports the screens as static files, and the server code runs in the browser instead:

- A service worker catches every `/api/...` request and hands it to the page, which runs the real route handlers.
- The database is SQLite compiled to WebAssembly (sql.js), saved in the visitor's browser.
- Small stand-ins in `src/demo/shims/` cover the Node-only pieces (crypto, the SQLite driver, Next's server helpers).
- Email and fax use the mock providers, and Salesforce uses sample data.

`.github/workflows/demo.yml` rebuilds and publishes it on every push to `main`. In the repository's Settings > Pages, set Source to **GitHub Actions** once.

## License

MIT. See [LICENSE](LICENSE).
