# How to use Parts Kart

Parts Kart delivers car and bike spare parts from neighbourhood shops. This project has two things you can run, and they share one server and one set of data:

- **The website**: storefront for customers, Partner page for shops, rider page, admin dashboard.
- **The Android app**: one app for customers and for shops (retailers), with ringing pings.

Everything runs on your own computer. Payments, SMS and push services are stand-ins, and all data is made up. Nothing here charges money or messages a real phone.

All commands below are for PowerShell, run from the project folder (`parts-kart`). Use `npm.cmd`, not `npm`: Windows blocks the plain `npm` script.

---

## 1. Start the server

The website and the app both need this running.

```powershell
npm.cmd run dev
```

Leave that window open. Then open <http://localhost:3010/demo> in a browser. That page links to everything and lists the accounts you can sign in with.

The first time, Windows may ask whether to allow Node.js through the firewall. Allow it on **private networks**, or your phone will not be able to reach the server.

---

## 2. Use the website

| Who | Address | What you do there |
|---|---|---|
| Customer | <http://localhost:3010/search> | Pick a vehicle and pin code, search a part, watch "Checking shops", pay, track the order |
| Shop (retailer) | <http://localhost:3010/partner> | Answer pings with Yes or No, pack orders, see payouts, upload a stock list |
| Rider | <http://localhost:3010/rider> | Pick up with a photo and code, deliver, collect cash |
| Admin | <http://localhost:3010/admin> | Order board, shops, catalog, hub stock, payouts, settings |

**Signing in.** Every role signs in with a phone number and a 6 digit code. No SMS is sent here, so the login screen lists the seeded demo accounts and shows the code. Tap an account, then tap "Use it".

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
2. Pick Car or Bike, then the make, model, year and fuel. Type the delivery pin code (try `411030`).
3. Type the part name or OEM number, or tap a category. Tap **Check availability**.
4. Watch the shops being asked. When one says Yes, the part is held for you for 10 minutes.
5. Sign in, choose delivery to you or fitting at the garage, choose how to pay, and place the order.
6. The tracking screen updates by itself. You also get a phone notification each time the order moves on.

"Your orders" on the first screen lists everything you have ordered.

---

## 5. The app for retailers

1. Tap **I run a parts shop** and sign in as a shop, for example *Ganesh Motors, Budhwar Peth*.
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

1. In the app, sign in as the shop *Ganesh Motors*.
2. Go back to the first screen and tap **Find a part**.
3. Under "Local build", tap **Ask the shops**, then **Check availability**.
4. The phone rings. Tap the notification, then **Yes**.
5. Go back to the customer side, sign in as *Demo Customer*, and place the order.
6. The phone rings once: "Order confirmed, pack it".

You can also be the customer on the website and the shop on the phone.

### What the ping can and cannot do yet

Alerts arrive while the app is open, or was open a short while ago. They do **not** arrive once Android has fully closed the app. Ringing a closed phone needs Google's push service (Firebase), which needs your own Firebase account and an installed build of the app; it cannot work inside Expo Go. That part is not built.

---

## 6. Useful to know

**Autopilot.** So one person can watch a whole order, the seeded shops answer pings by themselves, and riders and the garage finish their steps on a timer. A shop you are signed in to on the phone waits for *you*, and the other shops let you answer first. Switch autopilot off on the demo page to do every step by hand.

**Reset.** "Reset the demo data" at the bottom of the demo page wipes all orders and edits and starts again. You will be signed out everywhere.

**Check everything works.** With the server running:

```powershell
npm.cmd run test:e2e
```

This runs 69 checks over the whole flow in about two minutes, and resets the demo data.

---

## 7. Getting an installable app (APK)

Expo Go is the quick way to run the app. To install it like a normal app you need a build, and this computer has no Android build tools. Expo's cloud build service makes one from the same code. It needs your own Expo account; check Expo's site for what the free allowance covers.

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

This step has not been run, because it needs your Expo sign-in.

---

## 8. If something goes wrong

| What you see | What to do |
|---|---|
| `npm.ps1 cannot be loaded because running scripts is disabled` | Type `npm.cmd` instead of `npm`. |
| The server will not start, port 3010 is in use | It is already running in another window. Use that one, or close it first. |
| The app says it can't reach the server | Check the phone is on the same Wi-Fi, the server window is still open, and Node.js is allowed through Windows Firewall on private networks. Then set the address by hand with "Change". |
| Expo Go says the project needs a newer version | Update Expo Go from the Play Store. |
| No ping arrives at the shop | The shop must be Open, near the customer's pin code, and dealing in that part's brand. Use the "Ask the shops" request with *Ganesh Motors* to be sure. |
| The ping arrives but makes no sound | In the Shop tab, switch on "Ring and vibrate until I answer", press "Send a test alert", and check the phone's notification permission and volume. |
| You were signed out | The demo data was reset. Sign in again. |
| The browser preview of the app does not show a change you made | Stop `app:preview` and start it again. |

---

## 9. Where things are

```
parts-kart/
  HOW-TO-USE.md      this guide
  apps/web/          the website and the server (Next.js). Its README has the technical detail.
  apps/mobile/       the Android app (Expo, React Native)
  docs/              the project plan
```

The app and the website talk to the same server, so an order placed in one shows up in the other.
