# Implementation status (brief: admin, profiles, maps, shops, bike, app, riders, admin login, Python + PostgreSQL, ping)

Date: 29 Nov 2026. Decisions taken with the project owner: **FastAPI**, **PostgreSQL**, rider mode **inside the existing Android app**, real shop names from **Tumakuru (Tumkur)**, and the ping problem covering all of: no ring with the app closed, autopilot answering first, pings never arriving.

Interpretations made without asking (each is easy to reverse): "bike option" = the customer's Bike/scooter vehicle category (the only bike option in the product); Type A / Type B = the product's existing shop types (A: stock list, B: answers pings); historical bike rows did not need a migration because the old database held only regenerated demo data.

## Done and tested

| Requirement | What was built | Evidence |
|---|---|---|
| Backend to Python + PostgreSQL | `apps/api`: FastAPI, psycopg 3 pool, Alembic migration, PostgreSQL 17 in Docker. Every old endpoint kept its path and response shape; the website proxies `/api` to it. | `e2e.mjs`: 97/97 checks pass both directly against the API and through the website proxy. 15 unit tests pass. |
| Admin login | Separate email + password sign-in for the team (scrypt hashes, lockout after 5 failures, 12 h sessions, password change, CLI to create the first admin). Phone codes refused for team accounts. | e2e: wrong password refused, phone code refused, roles enforced. Checked in the browser. |
| Admin roles | `admin` and `garage` with server-side permission checks on every admin route; the dashboard hides what a role cannot open. | e2e: garage staff get 403 on settings and payouts. |
| Admin clarity | Navigation grouped by job (Today, Shops and stock, Delivery, Catalog and money, Setup) with a one-line purpose on each item; jargon renamed (Match review → Stock list review, Hub stock → Garage stock, Zones → Delivery areas, Settlement → Shop payouts, Outbox → Messages sent); Type A/B spelled out; demo listings marked; a "not getting pings" reason per shop; new Riders, Map, Team and My account screens. | Checked in the browser. |
| Profiles for all | Customer (name, email, saved addresses with map point, saved cars), shop (owner, address, map pin, type, demo flag), rider (name, email, vehicle number, duty, deliveries), team (name, email, password, permissions). Always the signed-in account; no ids taken from the request. | e2e: profiles load per role; another customer cannot remove an address; bad email refused. |
| Real shop names, fake inventory, both types | 22 real Tumakuru shop names and localities (public Justdial listings), no owners/phones/GSTINs/addresses; 4 Type A and 18 Type B; invented stock flagged `is_demo` and labelled on screen; seed is repeatable (`app.cli reset-demo`). | e2e: all five availability paths (Type A in stock, Type A likely, Type B ping wave, hub stock, hub desk) run to delivery. |
| Remove bike option | Bike models and two-wheeler parts gone from the seed; `vehicle_models.kind` only accepts `car` in the database; storefront toggle and all "car or bike" copy removed on the website. | e2e: catalog is cars only; unknown vehicle refused. |
| Rider app (backend + web) | Rider endpoints scoped to the signed-in rider (jobs, pickup with photo + code, fail, drop, duty, location). Rider web page has duty switch, location sharing, job map and profile. Admin can add and switch off riders. | e2e: full rider flow through the app endpoints; another rider cannot open the job. |
| Live rider location | The rider's phone or browser reports position while on duty; the customer sees it only for their own order while it is out for delivery, only if fresher than 3 minutes. | e2e: customer sees the position; another customer gets 404. |
| Ping: autopilot answering first | Signing in as a shop marks a person present and clears scripted answers, including on pings already waiting; signing out hands back. | e2e: no autopilot answer for a signed-in shop. |
| Ping: never arriving | Only availability pings count toward the hourly limit; Partner app and admin explain in words why a shop is not getting pings; web Partner page keeps polling in a background tab, remembers the ringer, offers computer notifications; `/api/health` and a clear "API is not running" message separate a server problem from a ping problem. | e2e (hourly limit, closed shop); browser check. |
| Ping: no ring with the app closed (server side) | Expo push to registered phones (FCM underneath) on the `pings-ring` channel with the ping sound, sent after commit on a background thread, one reminder at 40 s, dead tokens removed. | e2e: push token registration and validation. |

## Done, needs your keys or accounts to switch on

| Item | What is missing | Until then |
|---|---|---|
| Google Maps everywhere | `GOOGLE_MAPS_SERVER_KEY` (Geocoding, Places API (New), Routes, Maps Static) and `GOOGLE_MAPS_BROWSER_KEY` (Maps JavaScript) in `apps/api/.env`. | Maps show coordinates with "Open in Google Maps" links; travel times are labelled "estimate"; address search is hidden and addresses are typed. Never a fake map or fake position. |
| Ringing a closed phone | An installed build of the Android app made with your Expo account and Firebase (FCM) credentials. Expo Go cannot receive pushes on Android. | Pings ring while the app is open; the server records "no device" for shops without a registered phone. |
| SMS (login codes, backup ping link) | An SMS provider account (MSG91 in the plan). | Codes are shown on screen in local mode; SMS lines are recorded in "Messages sent". |

## Android app

Built in `apps/mobile`: a third "I deliver for Parts Kart" mode (rider sign-in, jobs, job map with Navigate buttons, pickup photo + code, can't-pick-up reasons, cash checkbox, duty switch, location sharing with permission explanations, rider profile); customer profile with saved addresses and cars; saved-address checkout; live rider map on order tracking; shop profile with map pin, demo note and "why you might not get pings"; push registration for whichever role is signed in, `pings-ring` channel with the ping sound, notification taps routed to the right screen, refresh on returning to the app; cars only; Tumakuru pincode hints; `/api/health` connection check. Maps are server-drawn images, so no Google key ships in the app.

Verified: `npm run typecheck`, `npm run lint`, `expo-doctor` (20/20) and an Android bundle export all pass; customer, rider and shop flows were exercised in the browser preview against the live API. **Not verified on a phone** (no Android SDK on this machine): push to a closed app, the ring sound, the camera, the Android location prompt and notification taps from a closed app. These need an installed build.

## Not done / open questions

- Shop names: please confirm the 22 Tumakuru names are acceptable to show as demo listings, or send an approved list (edit `apps/api/app/seed_data.py`).
- Password reset by email and two-factor sign-in for the team are not built (no email provider; not confirmed as required). An admin can reset a password from the CLI.
- Profile pictures are not built (open question in the brief).
- Hosting and production deployment are unchanged (the brief's deployment questions are still open). Set `PK_LOCAL=0`, `PK_COOKIE_SECURE=1` and a strong `DATABASE_URL` anywhere real.
- The previous TypeScript backend (`apps/web/lib/server`, `apps/web/lib/db`) and the SQLite file are kept, unused, as the rollback path. Delete them after sign-off.
- `my-app/` (an untouched Expo starter, not tracked by git) was removed on 1 Dec 2026.

## Next steps: from demo to a real pilot

Written 1 Dec 2026. Hosting direction agreed in discussion: **AWS Mumbai in its lean form** (one Lightsail server running the API, the worker, the website and PostgreSQL in Docker Compose; S3 for files and backups; SES for email; Route 53 for the domain). Razorpay, Google Maps, Expo/Firebase and Google Play stay outside AWS. No ECS, RDS, load balancer or NAT gateway until order volume needs them.

Do the steps in order. Step 0 is paperwork with waiting times, so start it today and write code while it clears.

### Step 0: accounts and decisions (owner, start now)

| Item | Why it blocks | Notes |
|---|---|---|
| DLT registration and an MSG91 account | No SMS reaches an Indian phone without it, so no login codes | Takes days. Register the sender name and the two message templates (login code, backup ping link). |
| Razorpay KYC | No online payments | Needs the registered business, a bank account and a live website with the policy pages from step 2. |
| Firebase project and Expo account | Pings cannot ring a closed phone | Free. |
| Google Play developer account | Shops and riders cannot install the app | $25 once. Identity checks take a few days. |
| Google Cloud billing and two Maps keys | Maps, address search and real travel times | Server key and browser key, restricted as described in `apps/api/.env.example`. Set a quota cap. |
| AWS account | Hosting | Set an AWS Budgets alert on day one. Apply for AWS Activate credits. |
| Domain name | Website address, HTTPS, email sender | |
| Pilot city and first delivery area | Everything in step 4 | Still undecided whether Tumakuru is the real pilot. |
| Commission rate and catalog prices | Payouts and checkout totals | Still undecided. |
| Approved shop list | Real listings | The 22 demo names are public listings, not signed-up partners. |

### Step 1: switch on what is already built (keys only, no new code)

| Item | Waits on |
|---|---|
| Put the two Maps keys in `apps/api/.env` and check maps, address search and travel times | Maps keys |
| Make an installed Android build with EAS and the Firebase credentials | Firebase, Expo |
| Test on a real phone everything marked "not verified on a phone": push to a closed app, the ring sound, the camera, the location prompt, notification taps | The build |

### Step 2: code still to write before real use

| # | Work | State today |
|---|---|---|
| 1 | Razorpay: real order creation, checkout on the website and in the app, a signed webhook that confirms payment, refunds | Simulated. Checkout has "paid" and "failed" buttons and makes `order_LOCAL…` references. |
| 2 | SMS through MSG91: login codes, and the backup ping link after 30 s | Not connected. Messages are only recorded in "Messages sent". |
| 3 | Run the timers as their own worker process, one instance only | The ping and order clock (`app/engine.py`) and the push sender (`app/push.py`) are threads inside the API process. A restart pauses them, and a second API process would run them twice. |
| 4 | Move uploaded files to S3 | Pickup photos and stock lists are stored inside PostgreSQL (`files` table, up to 6 MB each). This grows the database and its backups quickly. |
| 5 | Team password reset by email (SES) | Not built. Reset is CLI only. |
| 6 | Policy pages: privacy policy, terms, refund and cancellation policy, and the location-use disclosure for riders | Not built. Razorpay and Google Play both ask for them. |
| 7 | Production settings review: `PK_LOCAL=0`, `PK_COOKIE_SECURE=1`, a strong database password, CORS limited to the real domain, limits on login-code requests | Local defaults. |
| 8 | Delete the old TypeScript backend and the SQLite file | Kept as the rollback path until sign-off. |

Items 1 to 3 are required for launch. Item 4 can follow in the first weeks if the pilot starts small.

### Step 3: deploy to AWS

| # | Work |
|---|---|
| 1 | Dockerfiles for the API and the website, and a production Compose file: api, worker, web, db, and a reverse proxy for HTTPS. None exist yet; `docker-compose.yml` only runs the local database. |
| 2 | Lightsail server in Mumbai with a fixed IP, only ports 80 and 443 open, the database not reachable from outside. |
| 3 | Point the domain at it and switch on HTTPS. |
| 4 | Run the Alembic migration and create the first admin with the CLI. No demo seed on this database. |
| 5 | Nightly database backup to S3, and one test restore to prove it works. |
| 6 | Error tracking (Sentry) and an uptime check on `/api/health`. |
| 7 | GitHub Actions: run the unit tests and `e2e.mjs` on every push, deploy after a merge to `main`. No pipeline exists yet. |

### Step 4: real data in place of demo data

| Item | Notes |
|---|---|
| Signed-up shops, each marked Type A or Type B, with a map pin | 15 to 25 for the first area, as in the project plan. |
| Real stock lists from the Type A shops | Uploaded and matched through "Stock list review". |
| Catalog prices and the commission rate | Entered in the admin catalog editor and settings. |
| Delivery areas and pin codes for the pilot zone | |
| Riders and team accounts | |
| Garage buffer stock | |

### Step 5: rehearsal, then launch

1. Release the Android app on the Play Store internal testing track. Install it on each shop's phone and switch off battery saving for it.
2. Rehearse one full order with two or three friendly shops and one rider, using real services: a real payment and its refund, a real login SMS, a ping answered with the app closed, the SMS backup link, pickup photo and code, drop, and the next day's payout report.
3. Soft launch in one delivery area. Watch the ping answer rate and the time from order to delivery, and tune the wave size, the 2 minute window and the 10 minute hold.

### After launch, not needed on day one

- Automated shop payouts (RazorpayX). Until then, pay by bank transfer from the daily payout report.
- Call masking. Until then, show no numbers and route contact through the hub's phone.
- Tally connector for Type A shops (project plan, Phase 2).
- Move the database to RDS when order volume justifies it.
