# Parts Kart, local build

Car spare parts from neighbourhood shops, in about an hour. This folder holds the landing page and a working local version of the whole product described in [`docs/PROJECT_PLAN.md`](../../docs/PROJECT_PLAN.md): the customer storefront, the Partner app, the rider page and the admin dashboard, with the ping engine behind them.

Everything runs on one machine. There is nothing to sign up for and no keys to set.

For a plain walkthrough of the website and the Android app, read [`HOW-TO-USE.md`](../../HOW-TO-USE.md). The Android app is in [`apps/mobile`](../mobile); it talks to this server's `/api`, signing in with a Bearer token where the website uses a cookie.

## Run it

The backend is now the Python API in [`apps/api`](../api) (FastAPI + PostgreSQL); this site forwards every `/api/*` request to it (`PK_API_URL`, default `http://127.0.0.1:8000`). From the repository root:

```powershell
npm.cmd run db:up
```

```powershell
npm.cmd run api
```

```powershell
npm.cmd run dev
```

The first time, run `npm.cmd run api:setup` and `npm.cmd --prefix apps/web install`. Then open <http://localhost:3010/demo>. See [`HOW-TO-USE.md`](../../HOW-TO-USE.md) for the walkthrough and [`apps/api/README.md`](../api/README.md) for the server.

`lib/server/` and `lib/db/` hold the previous TypeScript backend on SQLite. Nothing calls it any more; it is kept only as the rollback path until the Python backend is signed off, then it should be deleted.

## Check it

```powershell
npm.cmd run test:e2e
```

With the API and the dev server running, this walks 97 checks over HTTP (team login and roles, profiles, the rider app flow and live location are covered too): the five availability paths end to end, a Type A shop saying No on confirm, a wrong part at pickup moving to the backup shop, hold expiry, refunds, the garage path, onboarding, stock list import and review, the catalog editor and the daily payout. It resets the demo database before and after, and takes about two minutes.

`npm run lint` and `npm run build` both pass.

## What is real and what stands in

The logic is real: zones, fitment, search, the availability order, ping waves with the first-Yes lock and backups, answer scores, the hourly ping limit, holds, confirm pings, rerouting, the hub fallback, pickup by photo and code, cash collection, garage slots, the ledger and settlement, and the stock list importer with its three matching steps.

The outside services are not connected. Each has a local stand-in:

| In the plan | Here |
|---|---|
| Razorpay | A payment window with "succeeds" and "fails". Payouts are recorded; no money moves. |
| MSG91 | Login codes shown on screen. Every SMS is written to the outbox. |
| Firebase Cloud Messaging | Real pushes through Expo push (which uses FCM) to installed Android builds. The Partner web page polls every second, also in a background tab, rings and can show computer notifications. |
| Google Maps | Google Maps Platform through `apps/api` (Places, Geocoding, Routes, Static Maps) and the Maps JavaScript API on the website, once keys are set. Live rider location comes from the rider's phone. Without keys: coordinates and links, travel times labelled as estimates. |
| PostgreSQL with PostGIS, Prisma | PostgreSQL 17 (Docker) with Alembic migrations, from `apps/api`. Shop radius distance is worked out in code. |
| Redis with BullMQ, the worker process | One `tick()` that runs every second on a thread inside the API. |
| Socket.IO | Screens poll every second or two. |
| NestJS API | FastAPI (`apps/api`), one module per backend module in the plan; this site forwards `/api` to it. |
| Expo Partner app | The Android app in `apps/mobile` (customers, shops, riders), plus the same screens as phone-sized web pages. |

Demo data comes from `apps/api/app/seed.py`: Tumakuru with 8 pin codes in 2 zones, 12 car models, 145 parts in the five launch categories, 22 real Tumakuru shop names (demo listings with made-up stock) plus the hub, 5 riders and a few days of order history. The pilot city, the commission rate (12% as a placeholder) and the catalog prices are still open decisions.

### Autopilot

So one person can watch a whole order, seeded shops answer pings by themselves and riders and the garage finish jobs on a timer. Switch it off on `/demo` or in Admin, Settings to do every step by hand. To answer for one shop only, sign in to the Partner app as that shop and turn on "Answer pings myself".

Set `PK_LOCAL=0` to switch off the local-only helpers (codes on screen, `/demo`, reset).

## Where things are

```
app/                  pages, and api/[...path]/route.ts, the single API entry
components/           customer, partner, rider, admin and demo screens; pk/ is the shared kit
lib/db/schema.ts      every table, named as in the plan
lib/server/
  api.ts              the route table: one line per endpoint
  auth.ts             OTP login and roles
  catalog.ts          zones, pin codes, vehicles, parts, fitment, search
  pings.ts            availability and the ping engine: waves, answers, holds
  orders.ts           checkout, routing, dispatch, payments, garage, payouts
  inventory.ts        stock list import (CSV and .xlsx), matching, hub stock
  partner.ts          shop onboarding and the Partner app's state
  admin.ts            read models for the dashboard
  engine.ts           the clock that drives every countdown
  notify.ts           the push and SMS outbox
  sim.ts, demo.ts     local demo only: autopilot answers and the demo guide
  seed.ts             demo data
scripts/e2e.mjs       the end-to-end checks
```

The local database is rebuilt whenever `SCHEMA_VERSION` in `lib/db/schema.ts` changes, or from "Reset the demo data" on `/demo`.

## Not built yet

- The native Android Partner app, and customer and rider apps (Phase 2 in the plan).
- Connections to the real services in the table above, and the move to NestJS, PostgreSQL and Redis.
- The Tally connector, search by photo, GST invoices, B2B credit wallets and bay scheduling (all Phase 2), and vehicle lookup by registration number (Phase 3).
- One order holds one part. The plan's `order_items` table, for several parts in one order, is not there.
