# How to use Parts Kart

Parts Kart delivers car spare parts from neighbourhood shops in Tumakuru. This project has three things you run together, and they share one server and one set of data:

- **The API**: the server (Python, FastAPI) and its PostgreSQL database. Everything else talks to it.
- **The website**: storefront for customers, Partner page for shops, rider page, admin dashboard.
- **The Android app**: one app for customers, shops (retailers) and riders, with ringing pings.

Everything runs on your own computer. Payments and SMS are stand-ins. The shop names are real Tumakuru shops, shown as demo listings: none of them has joined Parts Kart, and their stock, prices and answers are made up. Nothing here charges money. Phone notifications reach only phones where you installed the app yourself.

All commands below are for PowerShell, run from the project folder (`parts-kart`). Use `npm.cmd`, not `npm`: Windows blocks the plain `npm` script.

---

## 1. Start the server

You need Docker Desktop (for the database), Python 3.12 or newer and Node.js. Then one command starts everything:

```powershell
npm.cmd run up
```

It starts Docker Desktop if it is closed, starts the database, installs whatever is missing on the first run (the API's Python packages, the website and app packages, `apps/api/.env`), then runs the API and the website in this window. The Android app's Expo server opens in a second window called "Parts Kart app" with the QR code for Expo Go. When everything is ready it prints the addresses to open. Press Ctrl+C to stop it all (the database keeps running in Docker).

`npm.cmd run up:no-app` does the same without the Android app window.

### Starting the parts by hand

The first time only:

```powershell
npm.cmd run api:setup
```

Then, each time, in three steps. Start the database:

```powershell
npm.cmd run db:up
```

Start the API in one window and leave it open:

```powershell
npm.cmd run api
```

Start the website in a second window and leave it open:

```powershell
npm.cmd run dev
```

Then open <http://localhost:3010/demo> in a browser. That page links to everything and lists the accounts you can sign in with. If a page says "The Parts Kart API is not running", the second window is closed or failed: start it again.

The first time, Windows may ask whether to allow Node.js through the firewall. Allow it on **private networks**, or your phone will not be able to reach the server.

---

## 2. Use the website

| Who | Address | What you do there |
|---|---|---|
| Customer | <http://localhost:3010/search> | Pick your car and pin code, search a part, watch "Checking shops", pay, track the order. Your profile and saved addresses are at <http://localhost:3010/account> |
| Shop (retailer) | <http://localhost:3010/partner> | Answer pings with Yes or No, pack orders, see payouts, upload a stock list, set the shop's address and map pin |
| Rider | <http://localhost:3010/rider> | Go on duty, share location, see the job on a map, pick up with a photo and code, deliver, collect cash |
| Admin | <http://localhost:3010/admin> | Order board, live pings, garage, shops, riders, map, catalog, payouts, delivery areas, team, settings |

**Signing in.** Customers, shops and riders sign in with a phone number and a 6 digit code. No SMS is sent here, so the login screen lists the seeded demo accounts and shows the code. Tap an account, then tap "Use it".

**The admin team signs in differently**, with email and password: `admin@partskart.local` (everything) or `garage@partskart.local` (garage staff: orders, pings, garage, part requests, garage stock). The password is the `PK_SEED_ADMIN_PASSWORD` line in `apps/api/.env`. Five wrong passwords lock the sign-in for 15 minutes.

**Quick tour.** On the demo page, under "One request for each path", press "Try it", then "Check availability". There is one ready-made request for each case: a shop's stock list has it, shops are asked by ping, the garage has it, nobody has it.

---

## 3. Run the Android app on your phone

You need an Android phone on the **same Wi-Fi** as the computer, with the free **Expo Go** app installed from the Play Store.

1. Keep the server from step 1 running.
2. In a second PowerShell window:

   ```powershell
   npm.cmd run app
   ```

3. A QR code appears. Open Expo Go on the phone and scan it.
4. The app opens on the first screen: "Find a part" or "I run a parts shop". The line at the bottom should say **Connected**.

The app finds the server by itself. If it says it can't reach it, tap "Change" and type the computer's Wi-Fi address with port 3010, for example `192.168.29.88:3010`. To find the address, run `ipconfig` and read the **IPv4 Address** under your **Wi-Fi** adapter. Do not use the "Network" address the server window prints: on this computer that is a virtual adapter the phone cannot reach.

**No phone to hand?** This shows the same app in a browser tab at <http://localhost:8081>:

```powershell
npm.cmd run app:preview
```

---

## 4. The app for customers

1. Tap **Find a part**.
2. Pick the make, model, year and fuel of your car. Type the delivery pin code (try `572101` or `572106`).
3. Type the part name or OEM number, or tap a category. Tap **Check availability**.
4. Watch the shops being asked. When one says Yes, the part is held for you for 10 minutes.
5. Sign in, choose delivery to you or fitting at the garage, choose how to pay, and place the order.
6. The tracking screen updates by itself. You also get a phone notification each time the order moves on.

"Your orders" on the first screen lists everything you have ordered.

---

## 5. The app for retailers

1. Tap **I run a parts shop** and sign in as a shop, for example *SRS Automobiles And Agro Spare, B H Road*.
2. You land on **Pings**. Keep the app open at the counter; the screen stays on.

There are four tabs:

| Tab | What it shows |
|---|---|
| Pings | A card for each request: the part, the vehicle, what you are paid, a countdown, and **Yes** / **No** |
| Orders | Orders to pack, each with the pickup code you read to the rider |
| Payouts | What is coming in the next daily payout, and what has been paid |
| Shop | Alert settings, a test alert button, shop details, sign out |

The switch at the top marks the shop **Open** or **Closed**. A closed shop gets no pings.

### The ping

When a customer near the shop asks for a part the shop deals in:

- the phone shows a notification, **"Do you have this part?"**;
- it **rings and vibrates until you answer** or the 2 minutes run out;
- **Yes** holds the part for 10 minutes. **No** passes the customer on. No answer counts as No and lowers the shop's answer score.

### The order alert

When the customer pays for a part you said Yes to, the phone shows **"Order confirmed, pack it"** and rings once. The order appears in the Orders tab with its pickup code.

### See it happen

One phone can play both sides:

1. In the app, sign in as the shop *SRS Automobiles And Agro Spare*.
2. Go back to the first screen and tap **Find a part**.
3. Under "Local build", tap **Ask the shops**, then **Check availability**.
4. The phone rings. Tap the notification, then **Yes**.
5. Go back to the customer side, sign in as *Demo Customer*, and place the order.
6. The phone rings once: "Order confirmed, pack it".

You can also be the customer on the website and the shop on the phone.

### What changed in the ping, and what it still needs

Three problems were fixed:

- **The autopilot answered before you could.** Signing in as a shop now tells the server a person is answering for it: the demo autopilot leaves that shop's pings alone, including pings already waiting. Signing out hands the shop back to the autopilot.
- **Pings seemed never to arrive.** The hourly limit (12 pings per shop) counted every message, including order confirmations, and a shop that hit it simply went quiet. Now only availability pings count, and the Pings tab says in plain words when and why a shop is not getting pings (closed, not approved, hourly limit). On the website, the Partner page used to stop checking for pings when its browser tab was in the background; it now keeps checking, can show computer notifications, and remembers that the ringer is on.
- **No ring with the app closed.** The server now sends real push notifications (through Expo to Google's Firebase), with the ping sound and a reminder after 40 seconds, to every phone the app has registered.

The last one needs one thing from you: an installed build of the app with your own Expo and Firebase accounts (see `apps/mobile/README.md`). Inside Expo Go, Android cannot receive pushes, so there the ping still rings only while the app is open.

---

## 6. Useful to know

**Autopilot.** So one person can watch a whole order, the seeded shops answer pings by themselves, and riders and the garage finish their steps on a timer. A shop you are signed in to on the phone waits for *you*, and the other shops let you answer first. Switch autopilot off on the demo page to do every step by hand.

**Reset.** "Reset the demo data" at the bottom of the demo page wipes all orders and edits and starts again. You will be signed out everywhere.

**Check everything works.** With the server running:

```powershell
npm.cmd run test:e2e
```

This runs 97 checks over the whole flow in about three minutes, and resets the demo data. `npm.cmd run test:api` runs the API's own unit tests.

---

## 7. Getting an installable app (APK)

Expo Go is the quick way to run the app. To install it like a normal app you need a build. There are two ways to make one.

### Built on this computer (done on 1 Dec 2026)

The APK is at `apps/mobile/dist/PartsKart-local.apk` (58 MB, for ARM phones, signed with the Android debug key, so it is for testing and cannot go on the Play Store). It opens `http://10.234.223.85:3010` by default, which was this computer's Wi-Fi address on the day it was built. If the address changes, tap "Change" on the app's home screen and type the new one; no rebuild is needed.

To install it: copy the file to the phone, open it, and allow "install unknown apps" when Android asks. The phone and the computer must be on the same Wi-Fi, with the server running (section 1). Push alerts with the app closed do not work in this build; they need the Expo and Firebase setup described in `apps/mobile/README.md`.

The Android build tools are in `C:\Android\Sdk`. To rebuild after changing the app's code, the project has to be built from a short folder, because Windows' 260-character path limit breaks the native build in this folder:

1. Copy `apps/mobile` to `C:\pk\m` (everything, including `node_modules`).
2. In `C:\pk\m`, run `npx.cmd expo prebuild --platform android --no-install`.
3. Write `sdk.dir=C:/Android/Sdk` into `C:\pk\m\android\local.properties`.
4. In `C:\pk\m\android\app\build.gradle`, inside `defaultConfig { }`, add `externalNativeBuild { cmake { arguments "-DCMAKE_OBJECT_PATH_MAX=240" } }`.
5. In `C:\pk\m\android`, with these environment variables set, run `gradlew.bat assembleRelease -PreactNativeArchitectures=arm64-v8a,armeabi-v7a`:
   - `ANDROID_HOME=C:\Android\Sdk`
   - `JAVA_TOOL_OPTIONS=-Djdk.net.unixdomain.tmpdir=C:\Android\tmp` (without it Gradle fails on this computer with "Unable to establish loopback connection")
   - `EXPO_PUBLIC_API_URL=http://<computer's Wi-Fi address>:3010`
   - `NODE_ENV=production`
6. The APK appears at `C:\pk\m\android\app\build\outputs\apk\release\app-release.apk`.

### Expo's cloud build

Expo's cloud build service makes a build from the same code without any tools on this computer. It needs your own Expo account; check Expo's site for what the free allowance covers. This is also the route needed for push alerts with the app closed.

```powershell
cd apps/mobile
```

```powershell
npx.cmd eas-cli@latest login
```

```powershell
npx.cmd eas-cli@latest build --platform android --profile preview
```

The build ends with a link to download the `.apk`. On first launch the installed app asks for the server address (your computer's address and port 3010).

The cloud build has not been run, because it needs your Expo sign-in.

---

## 8. If something goes wrong

| What you see | What to do |
|---|---|
| `npm.ps1 cannot be loaded because running scripts is disabled` | Type `npm.cmd` instead of `npm`. |
| The server will not start, port 3010 or 8000 is in use | It is already running in another window. Use that one, or close it first. |
| A page says "The Parts Kart API is not running" | Start it with `npm.cmd run api`. If that fails with a database error, run `npm.cmd run db:up` and check Docker Desktop is running. |
| You cannot sign in to Admin | Use the email and password, not a phone number. The password is in `apps/api/.env`. |
| The app says it can't reach the server | Check the phone is on the same Wi-Fi, the server window is still open, and Node.js is allowed through Windows Firewall on private networks. Then set the address by hand with "Change". |
| Expo Go says the project needs a newer version | Update Expo Go from the Play Store. |
| No ping arrives at the shop | The shop must be Open, near the customer's pin code, and dealing in that part's brand. Use the "Ask the shops" request with *SRS Automobiles And Agro Spare* to be sure. |
| The ping arrives but makes no sound | In the Shop tab, switch on "Ring and vibrate until I answer", press "Send a test alert", and check the phone's notification permission and volume. |
| You were signed out | The demo data was reset. Sign in again. |
| The browser preview of the app does not show a change you made | Stop `app:preview` and start it again. |

---

## 9. Where things are

```
parts-kart/
  HOW-TO-USE.md      this guide
  apps/api/          the server: FastAPI + PostgreSQL. Its README has the technical detail.
  apps/web/          the website (Next.js). It passes /api on to apps/api.
  apps/mobile/       the Android app (Expo, React Native): customers, shops and riders
  docs/              the project plan
```

The app and the website talk to the same server, so an order placed in one shows up in the other.
