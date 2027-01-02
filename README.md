# QueueMate

Appointment booking and walk-in tokens for salons, clinics and other small businesses.

- Owners manage services, staff, appointments and the walk-in queue.
- Owners print a QR code of either customer page for the counter (**Customer Links**).
- Owners can let customers take their own token by scanning the queue QR code (off at first),
  and message a customer on WhatsApp with one tap.
- Owners can connect a Google Sheet. Every night the month is saved to it: one tab per month and one with totals.
- Customers book at `/book/<business id>` and check their token at `/queue/<business id>`.

React frontend in `client/`, Express and SQLite API in `server/`. Needs Node 22 or newer.

## Run it locally

```bash
cd server && npm install && npm run dev     # API on http://localhost:5000
cd client && npm install && npm start       # website on http://localhost:3000
```

Settings are optional. Copy `.env.example` to `.env` in either folder to change them.

## Test

```bash
cd server && npm test
cd client && npm test
```

## Deploy

**Vercel:** connect the repository and add a Turso database (SQLite-compatible) to the project.
The server needs `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`. Everything else is in `vercel.json`.

**Any other host:** the server also serves the built website, so one host is enough.

```bash
cd client && npm ci && npm run build
cd ../server && npm ci --omit=dev && npm start
```

Without Turso, data is stored in a local SQLite file. Put it on a persistent disk with `DB_PATH`.

## Google Sheets

Optional. Needed once for the whole app:

1. In Google Cloud, make a project, turn on the **Google Sheets API** and make a **service account**.
2. Make a JSON key for the service account and put the whole file in `GOOGLE_SERVICE_ACCOUNT`.
   Keep this file secret and never commit it.

Each owner then shares a sheet with the service account's email and connects it in **Google Sheet**.
On Vercel the nightly save runs by itself (about 00:30 to 01:30 in India). On another host, call
`/api/cron/sheets` once a day after midnight.

## How it behaves

- Token numbers restart at 1 every day, in the `BUSINESS_TZ` timezone.
- "Call Next" completes the customer being served.
- Slots start every 30 minutes from 09:00 to 18:00 and depend on the service's duration. Each
  staff member takes one booking at a time. The hours are set in `server/slots.js`.
- The waiting time uses the middle value of the last 20 customers served, or 10 minutes each until 3
  have been served.
- Login, sign-up, bookings and tokens are limited per visitor. Changing the password logs out every
  other device. The security headers for the website are in `vercel.json`, also for other hosts.
- A month in Google Sheets is written again in full at every save, so own notes belong in another tab.
  Phone numbers are never sent.
- Public pages show token numbers, never customer names or phone numbers. Phone numbers in the queue
  are deleted when the first token of a later day is added.
