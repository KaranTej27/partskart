# Parts Kart, Android app

One app for customers and for shops (retailers), built with Expo (SDK 58) and React Native. It talks to the Parts Kart server in `apps/web`, so that must be running. How to run and use it is in [`HOW-TO-USE.md`](../../HOW-TO-USE.md).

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

## Where things are

```
src/app/            routes only: home, search, check/[id], order/[code], orders, partner, server
src/screens/        the screens those routes render
src/components/     shared UI, sign-in, the part line, and app-provider.tsx
src/hooks/          polling, the shared clock, keep-screen-on
src/utils/          API client, saved settings, alerts (notification, ring, vibration), types
assets/             icons and the ping sound
```

## How pings reach the phone

`src/components/app-provider.tsx` runs for the whole app. While a shop is signed in it asks the server for that shop's state every 1.5 seconds. A waiting ping starts a ring and vibration that repeat until it is answered. Every new push the server records for the shop becomes a phone notification: a new ping, "Order confirmed, pack it", a released hold, a cancelled order, a payout.

This works while the app is open or was open recently. It does not wake a closed app. That needs Firebase Cloud Messaging, a development or release build (not Expo Go), and the server sending through a push service. None of that is built.

## Not verified

The app has been checked in a browser and its Android bundle compiles, but it has not been run on a real phone or emulator from this machine: there is no Android SDK here. Sound, vibration and notifications in particular have only been exercised through their browser stand-ins.
