# Parts Kart, local build

Car and bike spare parts from neighbourhood shops, in about an hour. This folder holds the landing page and a working local version of the whole product described in [`docs/PROJECT_PLAN.md`](../../docs/PROJECT_PLAN.md): the customer storefront, the Partner app, the rider page and the admin dashboard, with the ping engine behind them.

Everything runs on one machine. There is nothing to sign up for and no keys to set.

For a plain walkthrough of the website and the Android app, read [`HOW-TO-USE.md`](../../HOW-TO-USE.md). The Android app is in [`apps/mobile`](../mobile); it talks to this server's `/api`, signing in with a Bearer token where the website uses a cookie.

## Run it

From the repository root (two folders up from here):

```powershell
npm.cmd run dev
```

That starts the app on port 3010. In PowerShell use `npm.cmd`, not `npm`: Windows blocks the `npm.ps1` script by default ("running scripts is disabled on this system"), and `npm.cmd` is not affected. The root `package.json` only forwards `dev`, `build`, `start`, `lint` and `test:e2e` to this folder. On a fresh clone, run `npm.cmd --prefix apps/web install` once first.

Only one dev server can run at a time. If it is already running, for example in the Claude preview pane, a second start fails; stop the first one.

Then open <http://localhost:3010/demo>. That page links to all four interfaces, lists the seeded accounts and gives one ready-made request for each path through the system. `http://partskart.localhost:3010` works too, if you want a name instead of plain localhost.

Needs Node 24 or newer (the database uses Node's built-in `node:sqlite`).

| Address | What it is |
|---|---|
| `/` | Landing page |
| `/search` | Storefront: vehicle, pin code, search, "Checking shops", checkout, tracking |
| `/orders`, `/order/PK-…` | A customer's orders and live tracking |
| `/request` | "Request a part", for anything outside the catalog |
| `/partner` | Partner app: pings, orders, payouts, stock list upload |
| `/partner/join` | Shop onboarding, the three questions that decide Type A or Type B |
| `/p/…` | The Yes or No card opened from the backup SMS |
| `/rider`, `/r/…` | Rider's jobs, and one job opened from its SMS link |
| `/admin` | Order board, live pings, shops, catalog, match review, part requests, hub stock, garage, zones, settlement, reports, outbox, settings |
| `/demo` | Local guide, autopilot switch, timing presets, outbox, reset |

Signing in is by phone number and a one-time code, as in the plan. No SMS is sent here, so the login screen shows the code and lists the seeded accounts. Each role has its own session, so customer, shop, rider and admin can all be open in tabs of one browser.

## Check it

```powershell
npm.cmd run test:e2e
```

With the dev server running, this walks 69 checks over HTTP: the five availability paths end to end, a Type A shop saying No on confirm, a wrong part at pickup moving to the backup shop, hold expiry, refunds, the garage path, onboarding, stock list import and review, the catalog editor and the daily payout. It resets the demo database before and after, and takes about two minutes.

`npm run lint` and `npm run build` both pass.

## What is real and what stands in

The logic is real: zones, fitment, search, the availability order, ping waves with the first-Yes lock and backups, answer scores, the hourly ping limit, holds, confirm pings, rerouting, the hub fallback, pickup by photo and code, cash collection, garage slots, the ledger and settlement, and the stock list importer with its three matching steps.

The outside services are not connected. Each has a local stand-in:

| In the plan | Here |
|---|---|
| Razorpay | A payment window with "succeeds" and "fails". Payouts are recorded; no money moves. |
| MSG91 | Login codes shown on screen. Every SMS is written to the outbox. |
| Firebase Cloud Messaging | The Partner page polls every second and can ring out loud. |
| Google Maps | Plain map links for the rider. No live rider location. |
| PostgreSQL with PostGIS, Prisma | One SQLite file, `.data/partskart.db`, with the plan's tables. Distance is worked out in code. |
| Redis with BullMQ, the worker process | One `tick()` function that runs every second inside the web server. |
| Socket.IO | Screens poll every second or two. |
| NestJS API | Route handlers under `/api`, one module per backend module in the plan. |
| Expo Partner app | The same three screens as a phone-sized web page. |

All data is made up by `lib/server/seed.ts`: a Pune zone with 17 pin codes, 20 vehicle models, about 130 parts in the five launch categories, 19 shops plus the hub, 5 riders and a few days of order history. Pune is there only because map links need real coordinates. The pilot city, the commission rate (12% as a placeholder) and the catalog prices are still open decisions.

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
