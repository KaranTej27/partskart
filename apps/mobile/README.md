# Parts Kart, Android app

One app for customers, for shops (retailers) and for delivery riders, built with Expo (SDK 58) and React Native. It talks to the Parts Kart server: the website in `apps/web` on port 3010, which forwards every `/api/*` call to the API in `apps/api` (FastAPI and PostgreSQL, port 8000). Both must be running. How to run and use it is in [`HOW-TO-USE.md`](../../HOW-TO-USE.md).

The pilot city is Tumakuru (pin codes 5721xx, for example 572101). The catalog is cars only. The shops in the demo data carry real Tumakuru shop names and are marked as demo listings in the app.

## Commands

Run these from this folder. In PowerShell use `npm.cmd` and `npx.cmd`.

| Command | What it does |
|---|---|
| `npm.cmd run start` | Start Expo and show the QR code for Expo Go |
| `npm.cmd run web:preview` | The same app in a browser tab at http://localhost:8081 |
| `npm.cmd run typecheck` | TypeScript check |
| `npm.cmd run lint` | Lint |
| `npm.cmd run export:android` | Bundle for Android, to prove it compiles |
| `npx.cmd expo-doctor` | Check the project and its package versions |

The home screen checks `GET /api/health` every few seconds. It says so when the server cannot be reached, when the website is up but the API behind it is not, and when the API is up but its database is down.

## Where things are

```
src/app/            routes only: home, search, check/[id], order/[code], orders, profile, partner,
                    rider, job/[token], server
src/screens/        the screens those routes render
src/components/     shared UI, sign-in, the part line, the static map, the address form, the tab bar,
                    and app-provider.tsx
src/hooks/          polling, the health check, the shared clock, keep-screen-on
src/utils/          API client, saved settings, alerts (notification, ring, vibration), push
                    registration, rider location, types
assets/             icons and the ping sound
```

## The three ways in

- **Find a part** (customer). Pick the car, the pin code and the part; shops are asked; pay or choose cash; track the order. Signed-in customers have a profile (`/profile`) with their name and email, saved addresses and saved cars. Checkout offers the saved addresses in the pin code the part was checked for, or a new typed address. While the rider is on the way and their phone is sharing its position, the order screen shows a map with the rider (R) and the delivery point (D) and "about N min away".
- **I run a parts shop** (Partner). Pings, orders, payouts, and a Shop tab with alerts, the shop's owner name and address, and its map pin ("Use my current location" while standing in the shop).
- **I deliver for Parts Kart** (rider). See below.

Each has its own sign-in (phone number and code); the app keeps one token per side, so one phone can be signed in as all three.

## Rider mode

- Sign in with the rider's registered number (the local build lists the seeded riders).
- **On duty** switch at the top. Off duty means no jobs; the server refuses to go off duty during a job.
- **Jobs** refresh every three seconds. A new pickup raises a notification on the ringing channel.
- **A job** shows the part and its part number, a map with the shop (S), the drop (D) and the rider (R, when location is shared), and Navigate buttons that open Google Maps directions to the shop and to the drop. Distances and times say "estimate" when the server worked them out without Google.
- **Pickup** needs a photo of the part number (camera) and the 4-digit code the shop reads out. "Can't pick up?" reports one of four reasons and the order moves to another shop.
- **Drop** asks the rider to tick "Cash collected ₹X" first when the order is cash on delivery.
- **Profile** tab: name, email and vehicle number. Signing out also takes the rider off duty when no job is in progress.
- In the local build an order's autopilot can play the rider; the job screen has "I'll do this job myself" to take it off autopilot.

### Location permission

The app asks for location only from the rider screen, after saying why, and only "while using the app" (no background location). It shares the position (`POST /api/rider/location`, at most every 15 seconds or 50 metres, with a once-a-minute repeat while standing still) only while the rider is signed in, on duty and has the app open. It stops when the rider goes off duty, signs out or leaves the app, and starts again on return.

If the rider says no, the screen explains what they lose and offers to ask again. If Android will not ask again, it points to Settings (Apps, Parts Kart, Permissions, Location). If the phone's location (GPS) is off, it offers Android's own "turn on location" dialog and picks up again by itself once it is on. Shops use location once, when they tap "Use my current location".

## Maps

Map pictures (`GET /api/maps/static`), address search (`/api/maps/autocomplete`, `/api/maps/place/:id`) and road times all go through the server's Google key, `GOOGLE_MAPS_SERVER_KEY` in `apps/api` (see `apps/api/README.md`). The app never holds a Google key. Without one the app says "Map preview needs a Google Maps key on the server" and offers "Open in Google Maps"; address entry becomes plain typed fields; times are labelled as estimates. The app never draws a stand-in map. A shop pin that is only the middle of its area is labelled as such.

## How pings reach the phone

Two paths, used together:

1. **While the app is open** (works everywhere, including Expo Go and the browser preview). `src/components/app-provider.tsx` asks for the shop's state every 1.5 seconds and the rider's jobs every 3 seconds. A waiting ping starts a ring and vibration that repeat until it is answered. New pings, new pickups and order updates become phone notifications. Coming back to the app reloads at once, so a waiting ping shows immediately.
2. **With the app closed** (push). After any sign-in the app gets an Expo push token and registers it with `POST /api/push/register`; signing out unregisters it. The server then sends pings on the Android channel `pings-ring` (loudest, vibration, the Parts Kart `ping.wav` sound) and everything else on `updates`. Tapping a notification opens the right screen (shop, rider job, or order).

The server keeps one sign-in per phone token, so the phone registers for the shop if a shop is signed in, else the rider, else the customer. While the app is in front it shows its own notification and keeps the matching push quiet, so nothing shows twice.

The Pings tab lists "Why you might not get pings": the server's reasons (shop closed, not approved, hourly ping limit reached, Type A shops only get order confirmations) and the phone's (notifications off, nothing to wake a closed app). The Shop tab shows "Alerts with the app closed: on" once the server has a push device for the shop.

### What push needs

Remote push cannot work in Expo Go (it was removed from Expo Go on Android in SDK 53) or in the browser preview. In those, the app quietly skips registration and the Shop tab says "needs an installed build". To turn it on:

1. **An EAS project.** Run `npx.cmd eas-cli@latest init` here. It adds `extra.eas.projectId` to `app.json`; the app reads that to get a push token.
2. **Firebase Cloud Messaging credentials.** Create a Firebase project with an Android app for the package `com.partskart.app`, download its `google-services.json` into this folder and set `"android": { "googleServicesFile": "./google-services.json" }` in `app.json`. Upload an FCM V1 service account key to EAS (`npx.cmd eas-cli@latest credentials`, Android, Push Notifications). The service account key is a secret: keep it out of git.
3. **An installed build.** Build a development or preview build (`npx.cmd eas-cli@latest build --profile preview --platform android`, or a development build) and install it on the phone. Rebuild after changing the notification sound or channels: Android fixes a channel's sound when it is first created, and the sound file is bundled through the `expo-notifications` plugin in `app.json`.
4. **The server.** Push is on by default (`PK_PUSH`). If you turn on push security in your Expo account, set `EXPO_ACCESS_TOKEN` for the API.

If the Shop tab says "on" but pings still do not arrive with the app closed, check the FCM key in EAS and the API log (`partskart.push`).

## Not verified

The app has been checked in a browser preview (rider sign-in, jobs, pickup with photo and code, cash drop, location sharing with a simulated position, customer profile and saved addresses, checkout with a saved address, tracking, the shop's Pings and Shop tabs) and passes the typecheck and lint. It has not been run on a real phone or emulator from this machine: there is no Android SDK here. Push to a closed app, the custom ringing channel, the camera, Android location permission prompts and the GPS dialog have not been exercised on a device, and map pictures have not been seen because no Google key is configured.
