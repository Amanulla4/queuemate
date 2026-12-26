# QueueMate

Appointment booking and walk-in tokens for salons, clinics and other small businesses.

- Owners manage services, staff, appointments and the walk-in queue.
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

```bash
cd client && npm ci && npm run build
cd ../server && npm ci --omit=dev && npm start
```

The server also serves the built website, so one host is enough. SQLite is a file, so use a host
with a persistent disk, point `DB_PATH` at it, and run a single server process.

## How it behaves

- Token numbers restart at 1 every day, in the `BUSINESS_TZ` timezone.
- "Call Next" completes the customer being served.
- Slots start every 30 minutes from 09:00 to 18:00 and depend on the service's duration. Each
  staff member takes one booking at a time. The hours are set in `server/slots.js`.
- Public pages show token numbers, never customer names.
