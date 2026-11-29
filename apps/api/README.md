# Parts Kart API (FastAPI + PostgreSQL)

The one backend for the website (`apps/web`) and the Android app (`apps/mobile`): customers, shops,
riders and the admin team all use it. It replaced the TypeScript route handlers that ran inside
Next.js on SQLite. The website forwards `/api/*` here, so browsers keep first-party cookies and the
Android app keeps calling `<computer>:3010/api` exactly as before.

## Run it (Windows, PowerShell, from the repository root)

```powershell
docker compose up -d db
```

```powershell
npm.cmd run api:setup
```

```powershell
npm.cmd run api
```

`api:setup` creates `apps/api/.venv` and installs `requirements.txt` (Python 3.12 or newer; built and
tested on 3.14). On start the API applies migrations, seeds the Tumakuru demo data into an empty
database, and starts the one-second clock. Interactive docs: <http://localhost:8000/api/docs>.

Then start the website as before (`npm.cmd run dev`, port 3010). Copy `apps/api/.env.example` to
`apps/api/.env` first if you want to set the demo team password or Google keys (see below).

## Why FastAPI

The old backend was already an API-only route table over hand-written SQL, with one module per
domain (pings, orders, inventory...). FastAPI keeps that shape one-to-one, so every path and JSON
shape stayed the same and neither client had to change its API calls. Django + DRF would have meant
re-modelling everything in its ORM and running Django's admin next to the existing custom dashboard
for no gain. SQL stays plain (`psycopg` 3 with a connection pool); SQLAlchemy is only used by Alembic.

## Layout

```
app/
  main.py        FastAPI app: startup (migrate, seed, clock), JSON encoding, CORS, error shape
  routes.py      the route table: one line per endpoint, role checks for admin routes
  db.py          connection pool, all_/get/run/insert, tx() (write transactions take one advisory lock)
  core.py        time, distance, ids, settings, input cleaning
  auth.py        phone + one-time code (customers, shops, riders); email + password (team); sessions
  pings.py       availability and the ping engine: waves, first-Yes lock, holds, reminders, SMS backup
  orders.py      checkout, routing, rider dispatch, pickup/drop, garage, refunds, payouts
  inventory.py   stock list import (.csv/.xlsx), matching, review queue, hub stock
  partner.py     shop onboarding, Partner app state, "why am I not getting pings", admin shops
  profiles.py    profiles for every role, customer addresses, push devices, rider duty and location
  admin.py       dashboard read models, riders, team, map
  maps.py        Google Maps Platform (Places, Geocoding, Routes, Static Maps) with honest fallbacks
  push.py        Expo push (to FCM) on a background thread, sent after the transaction commits
  notify.py      the notifications outbox; pushes to registered phones
  engine.py      the clock thread
  seed.py, seed_data.py, sim.py, demo.py   local demo data and helpers
migrations/      Alembic, hand-written SQL (0001_initial.py is the whole schema)
tests/           unit tests (no database); end-to-end checks live in apps/web/scripts/e2e.mjs
```

## Database

PostgreSQL 17 in Docker (`docker-compose.yml` at the root, bound to 127.0.0.1:5433). Times are
`timestamptz`, payout days are `date`, flags are `boolean`, coordinates `double precision`, files
`bytea`. Foreign keys, unique and check constraints are in the migration.

```powershell
apps\api\.venv\Scripts\python -m alembic -c apps\api\alembic.ini upgrade head
```

New schema changes go in a new file under `migrations/versions/` (hand-written `op.execute` SQL),
never by editing tables by hand.

### Data migration from SQLite

There was nothing to carry over: the old `apps/web/.data/partskart.db` held only generated demo data
(it was deleted and reseeded on every schema change), and the demo city changed from Pune to
Tumakuru. The PostgreSQL database is seeded fresh. The SQLite file and the old TypeScript backend
(`apps/web/lib/server`, `apps/web/lib/db`) are left untouched as the rollback path; nothing calls
them any more.

**Rollback:** restore the previous `apps/web/app/api/[...path]/route.ts` from git (commit `216e2e1`)
and the website serves the old in-process API on SQLite again. Note that the new features (profiles,
team login, rider app endpoints, maps, push) do not exist there. Delete the legacy code once this
backend is signed off.

### Demo data

`seed_data.py` holds the Tumakuru pincodes and 22 real shop names with their localities (from public
Justdial listings). Only names and localities are stored, every shop is flagged `is_demo`, and the
screens label them "Demo listing". Stock, brands, scores and coordinates (locality level) are made
up. To use names approved by the project owner, edit that file and run:

```powershell
cd apps\api; .venv\Scripts\python -m app.cli reset-demo
```

## Team accounts (admin login)

The team signs in on `/admin` with email and password (scrypt hashes; 5 wrong tries lock the login
for 15 minutes; sessions last 12 hours). Two roles: **admin** (everything) and **garage** (orders,
live pings, garage, part requests, garage stock). The API enforces the role on every admin route.

- Demo seed: `admin@partskart.local` and `garage@partskart.local`, password `PK_SEED_ADMIN_PASSWORD`
  from `apps/api/.env`. Without it, a one-off password is printed in the API log.
- First real admin: `cd apps\api; .venv\Scripts\python -m app.cli create-admin you@company.com --name "Your Name"`
- Reset a password: `.venv\Scripts\python -m app.cli set-password you@company.com`

## Google Maps

Set in `apps/api/.env`; nothing works differently without them except that maps say a key is needed
and travel times are labelled "estimate" (never shown as live).

| Key | APIs to enable | Restrict to | Used for |
|---|---|---|---|
| `GOOGLE_MAPS_SERVER_KEY` | Geocoding, Places API (New), Routes, Maps Static | the server's IP | address search, pin code coordinates, rider route time, map images in the app |
| `GOOGLE_MAPS_BROWSER_KEY` | Maps JavaScript API | your website's domains | interactive maps on the website |

Set quotas and a billing alert in Google Cloud. The shop radius check stays straight-line on purpose.

## Push notifications (pings when the app is closed)

The API sends pushes through Expo's push service (which hands them to Firebase Cloud Messaging) to
every phone registered with `POST /api/push/register`. Pings use the `pings-ring` channel with the
ping sound, and unanswered pings get one reminder after 40 seconds. For phones to receive them, the
Android app must be an installed build (not Expo Go) with Firebase credentials configured in Expo;
see `apps/mobile/README.md`. Until then pushes are recorded as `no_device` in "Messages sent".
SMS has no provider connected (MSG91 in the plan), so SMS lines are recorded only.

## Tests

```powershell
npm.cmd run test:api
```

```powershell
npm.cmd run test:e2e
```

`test:api` runs the unit tests. `test:e2e` (API and website running) walks 97 checks over HTTP
through the website, and resets the demo database before and after.

## Environment

See `.env.example`. `PK_LOCAL=0` turns off the local helpers (codes on screen, `/demo`, reset,
autopilot seeding) and must be set anywhere real; also set `PK_COOKIE_SECURE=1` behind HTTPS and a
strong `DATABASE_URL`. Never commit `.env`.
