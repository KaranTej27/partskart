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
- `my-app/` (an untouched Expo starter, not tracked by git) was left alone.
