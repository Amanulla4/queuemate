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

## Subscription

The first 30 days are free, then ₹1,499 a month (`server/plan.js`).

**Autopay:** with `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` set, owners approve once on Razorpay's page and are
charged every month, starting after the days already covered. Payments are read from Razorpay every night and when
the owner opens **Subscription**, so no webhook is needed. With test keys, only `ADMIN_BUSINESS_IDS` can try it.

**Without live Razorpay keys:** owners pay by UPI and send the reference
number in **Subscription**. The accounts in `ADMIN_BUSINESS_IDS` set the UPI ID and confirm payments in **Payments**.
Five days after an unpaid month, new bookings, tokens, services and staff are paused. Nothing is deleted, and the
queue, the records and the Google Sheet stay open. Nobody is paused while no UPI ID is set.

## Google Sheets

Optional. Needed once for the whole app, in Google Cloud:

1. Make a project and turn on the **Google Sheets API**.
2. In **Google Auth Platform**, fill in the branding (home page, `/privacy` as privacy policy), choose **External**
   and add the scope `.../auth/drive.file`. Press **Publish app**, or permissions end after 7 days.
3. Make an OAuth client of type **Web application** with the redirect address `https://<your site>/google`.
4. Put its ID and secret in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Changing the secret later means
   that owners have to connect again.

Owners then press **Connect with Google** and QueueMate makes the sheet in their Drive.
`GOOGLE_SERVICE_ACCOUNT` is the older way, where the owner shares a sheet with a service account.

On Vercel the nightly work runs by itself (about 00:30 to 01:30 in India). On another host, call
`/api/cron/sheets` once a day after midnight. It saves the visits. From the 5th of a month it also deletes the
names and phone numbers of earlier months, after reading them back from the sheet. Without a sheet they are
deleted 30 days after the month ends. Deleted months are never written to the sheet again.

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
  Phone numbers given for a token are never sent, those of bookings are.
- Public pages show token numbers, never customer names or phone numbers. Phone numbers in the queue
  are deleted when the first token of a later day is added.
