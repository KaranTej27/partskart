# Parts Kart project plan

Based on the Parts Kart Business & Technical Concept Brief. Written 27 November 2026. Revised the same day to replace the chatbot with a yes or no ping in a small partner app.

## 1. What we are building

Parts Kart delivers car and bike spare parts inside a city in about an hour. The parts come from neighbourhood spare parts shops. A company-run flagship garage in each city fits the parts, keeps a small buffer stock, and steps in when no shop can supply.

Four groups use the system.

- Customers. Vehicle owners and B2B mechanics. They find a part, pay, and track the order.
- Partner shops. Local retailers who supply the parts.
- Riders. They pick up from the shop and drop at the customer or the garage.
- Our own team. Operations staff and the flagship garage.

The brief notes that local shops "rarely maintain live digitized ERP stock". Most of this plan follows from that one fact. We cannot show a live stock count for most shops, so the system has to ask the shop, and it has to ask fast.

## 2. Where parts come from

There are two types of partner shop, plus our own hub.

| Source | What we know about its stock | How the customer gets an answer |
|---|---|---|
| Type A shop | It has billing software or an Excel stock list | We copy the stock list into our database. The customer sees availability at once, at our catalog price. The shop confirms the order with one tap. |
| Type B shop | It has no digital stock list | The shop gets a ping in the Partner app asking if it has one specific part. It taps Yes or No. |
| Flagship hub | Our own buffer stock, entered in our garage ERP | Exact live stock. Used as the fallback. |

The onboarding form decides the type. It asks three questions. Do you use billing software? Which one? Can you export a stock list? The answer sets a field on the shop called `inventory_mode`, with the value `SYNCED` for Type A or `PING` for Type B. A shop can move from B to A at any time.

## 3. How one request flows

1. The customer picks a vehicle (make, model, year, fuel type) and enters a pin code. The system maps the pin code to a city and a zone.
2. The customer searches by part name or OEM number and picks one specific part from the catalog. The catalog gives the price.
3. The availability check runs in this order.
   - First, Type A shops and hub stock inside the radius. This is instant.
   - If none of them has the part, Type B shops inside the radius get a Yes or No ping.
4. The customer sees an offer with the shop, price and delivery time.
5. The customer chooses home delivery or "deliver and install at the Parts Kart garage", and pays.
6. The shop is locked to the order.
   - A Type B shop already said Yes, so it gets "Order confirmed, pack it".
   - A Type A shop gets a confirm ping, because its stock list may be out of date. If it says No or times out, the order goes to the other shops in the radius.
7. If no shop says Yes, the order goes to the flagship hub. The hub fills it from buffer stock or its technical desk sources the part by hand.
8. A rider picks up the part with a photo and an OTP check.
   - Path A. The rider delivers to the customer or the B2B mechanic.
   - Path B. The rider delivers to the garage and the customer gets a service slot.
9. Each day we pay the shop its sales minus our commission.

## 4. Type A shops: getting the inventory data

These shops run Tally, Busy, Marg, Vyapar or a plain Excel sheet. We use three methods, simplest first.

| Method | Phase | How it works |
|---|---|---|
| Excel or CSV upload | 1 | The shop exports its stock from the billing software and uploads the file in the Store Portal. Our importer reads the columns and matches each line to our catalog. Field staff can do the upload for the shop during visits. |
| Scheduled auto-sync | 2 | A small Windows program runs on the shop's billing PC. Every 15 to 30 minutes it reads the stock from the billing software and sends it to our API. Tally can serve its data over a local XML interface, so the Tally connector comes first. Check each other billing product during the pilot. |
| Sale deduction | 1 onward | When a shop sells through us, we reduce our copy of its stock. |

### Matching shop items to our catalog

Shops name parts their own way, for example "brk pad swift frnt". The importer works through three steps.

1. Exact match on the OEM or part number.
2. Fuzzy match on the name.
3. A person approves the uncertain matches in the admin dashboard.

We save every approved match per shop. The second upload from the same shop then needs almost no manual work.

### Stale data

Every stock row carries a `last_synced_at` time. Offline sales happen between syncs, so a Type A shop still confirms each order with one tap. Rows older than a few days show to the customer as "likely available" and not as "in stock".

## 5. Type B shops: the yes or no ping

Type B shops use the Partner app, a small Android app. It replaces the chatbot from the first version of this plan. The shop never types anything.

### What the shop sees

The app has three screens, Pings, Orders and Payouts, plus an Open or Closed switch.

A ping is one card on the screen. It shows:

- the part photo, name, brand and part number
- the vehicle it is for
- the amount the shop will be paid
- a countdown
- two large buttons, Yes and No

The phone rings with its own loud sound until the shop answers or the timer runs out. The shop can tap Yes or No on the notification itself without opening the app.

### The ping, step by step

1. The customer picks a specific part and no Type A shop or the hub has it.
2. The backend picks Type B shops inside the radius that deal in that category and brand. It skips shops marked Closed. It ranks the rest by distance and by how often they answer.
3. The nearest five shops get the ping. The customer sees "Checking shops near you" with a countdown.
4. A shop taps Yes or No. Yes means "I have this exact part and will hold it for 10 minutes".
5. The first Yes wins. The customer sees the offer and pays, or chooses cash on delivery.
6. The winning shop gets a second notification, "Order confirmed, pack it".
7. Later Yes answers are kept as backups. If the first shop fails at pickup, the order moves to the next Yes without a new round of pings.
8. If nobody says Yes in 2 minutes, the next five shops get the ping. If that wave fails too, the request goes to the hub.
9. If the customer does not pay inside the 10 minute hold, the app tells the shop the hold is released.

The wave size, the 2 minute window and the 10 minute hold are starting values. Tune them during the pilot.

### Rules

- A ping asks about one exact catalog part, with brand and part number.
- No answer counts as No and lowers the shop's answer score. Shops with a low score are pinged later.
- Each shop has a limit on pings per hour, so the app does not turn into noise.
- The customer and the shop never see each other's phone number. This protects the commission.
- Every answer is saved. A Yes tells us this shop stocks that part. After a few weeks we know what each Type B shop usually carries, so pings go to fewer, better-chosen shops.
- If the push notification does not reach the phone in 30 seconds, the backend sends an SMS with a link. The link opens the same Yes or No card in the browser.

### Where the price comes from

The price comes from our catalog. This is decided. The shop answers Yes or No and never quotes.

- Our team sets a selling price for every part in the admin catalog editor, at or below its MRP.
- The shop's payout is that price minus our commission. The ping shows the payout before the shop answers.
- The same catalog price applies when a Type A shop fills the order. The customer pays one price whichever shop supplies the part, and a Type A stock list tells us availability and quantity only.
- A shop that finds the payout too low taps No. The admin dashboard lists parts with a high share of No answers, so we can spot a price that is set too low.

### Parts that are not in the catalog

The customer fills a short "Request a part" form and can attach a photo. The request goes to the hub's technical desk, which sources the part by hand. These requests also tell us what to add to the catalog next.

### One app for both shop types

Type A shops use the same Partner app. Their confirm ping is the same card with the same two buttons. So there is one notification system to build and one habit for every shop to learn.

## 6. Architecture

```
+------------+  +--------------+  +--------------+  +-------------+  +--------------+
| Customers  |  | Store portal |  | Partner app  |  | Riders      |  | Admin + ERP  |
| web app    |  | Type A stock |  | yes/no pings |  | pickup/drop |  | ops + garage |
+-----+------+  +------+-------+  +------+-------+  +------+------+  +------+-------+
      |                |                 |                 |                |
      +----------------+-----------------+-----------------+----------------+
                                         |
                                         v
+-----------------------------------------------------------------------------------+
|  BACKEND - one NestJS app, split into modules                                     |
|                                                                                   |
|  Catalog + fitment    Inventory sync     Shop pings           Order routing       |
|  (parts, prices)      (Type A stock)     (yes/no answers)     (lock, timer, hub)  |
|                                                                                   |
|  Dispatch             Payments           Garage booking       Notifications       |
|  (riders)             (pay, payouts)     (bays, slots)        (push, SMS)         |
+-------------------+-------------------------------------------+-------------------+
                    |                                           |
                    v                                           v
+--------------------------------------+   +----------------------------------------+
| DATA STORES                          |   | OUTSIDE SERVICES                       |
| PostgreSQL   - main database         |   | Firebase FCM - ping notifications      |
| Redis        - timers, job queues    |   | MSG91        - OTP login, SMS backup   |
| File storage - photos, invoices      |   | Razorpay     - payments and payouts    |
| Search       - fast part search      |   | Google Maps  - location and routes     |
+--------------------------------------+   +----------------------------------------+
```

Four design choices sit behind this picture.

- One backend, split into modules. A small team can run and debug one app. If one module later needs to scale on its own, it can be moved out.
- Two running processes from the same code. The API server answers requests and holds the live connections. The worker runs the ping timers, sends notifications and processes stock uploads.
- Apps talk only to the backend. No app touches the database or an outside service directly.
- The city is data, not code. Every shop, rider, zone and order carries a `city_id`. Opening a new city means adding rows, which is what the brief asks for in Phase 3.

Both shop types meet in one place, the availability module. It asks the inventory module about Type A shops and the hub, and it asks the ping module about Type B shops. Both return the same kind of object, an offer. Checkout, routing and dispatch work on offers and do not need to know which type of shop sent them.

Dropping the chatbot removes two outside services, the WhatsApp Business API and the Claude API. There is no AI in this version of the system.

## 7. Tools

| Job | Tool | In plain words |
|---|---|---|
| Programming language | TypeScript | One language for the website, the backend and the mobile apps. |
| Customer site, store portal, admin dashboard | Next.js with Tailwind CSS and shadcn/ui | The website framework. Pages work on phones from day one. |
| Partner app | React Native with Expo | The small Android app that receives pings. The same code can produce an iPhone version later. |
| Ping notifications | Firebase Cloud Messaging | Delivers the ping to the shop's phone and rings it. |
| Backend | Node.js with NestJS | The server. NestJS keeps the code in separate modules. |
| Database | PostgreSQL with PostGIS | Stores everything. PostGIS answers questions like "which shops are within 3 km". |
| Database toolkit | Prisma | All tables are defined in one file and every change is tracked. |
| Timers and background jobs | Redis with BullMQ | Runs the ping countdown, the second wave, the 10 minute hold and the hub fallback. |
| Live updates | Socket.IO | Updates the customer's "Checking shops" screen and the admin order board without a refresh. |
| Part search | PostgreSQL search in Phase 1, Meilisearch in Phase 2 | Finds parts even when the customer misspells them. |
| Payments | Razorpay, with Razorpay Route | UPI, cards and netbanking. Route splits each payment between us and the shop. |
| Maps | Google Maps Platform | Address search, distance between shop and customer, and the navigation link for riders. |
| Login OTP and SMS | MSG91 | Everyone logs in with a phone number and an OTP. Also sends the backup SMS when a ping is missed. |
| File storage | Supabase Storage | Part photos, invoices and pickup proof photos. |
| Hosting | Vercel for the website, Railway for the backend, worker and Redis, Supabase for the database | Managed services, so there are no servers to maintain. Move to AWS Mumbai when traffic needs it. |
| App distribution | Google Play | Shops install the Partner app from here. During the pilot, field staff can also install it by hand. |
| Error tracking and usage analytics | Sentry and PostHog | Tells us when something breaks and how people use the product. |
| Code and deployment | GitHub with GitHub Actions | Stores the code and deploys it after tests pass. |

A vehicle lookup service comes in Phase 3. The brief asks for VIN and chassis decoding. In India a registration number lookup is often easier for the customer. Pick the provider at that stage.

## 8. The four interfaces

| Interface | Phase 1 | Phase 2 |
|---|---|---|
| Customer | Mobile-friendly website. Vehicle selector, search by name or OEM number, the "Checking shops" screen, checkout with the delivery or garage choice, order tracking, the "Request a part" form. | Android and iOS apps, search by photo, live rider location on a map. |
| Store partner | Partner app on Android for pings, orders, invoice upload and the payout ledger. Type A shops also use the web portal to upload their stock list. | iPhone version, stock editing inside the app, the Tally connector. |
| Rider | An SMS with pickup details and a link. The link opens a mobile web page with the Google Maps route, the pickup photo, the OTP check and cash collection. | Native app with navigation and live GPS. |
| Admin and garage ERP | Zones and pin codes, shop onboarding, catalog editor with fitment and prices, live order board with manual rider assignment, the part request desk, hub stock, settlement report. | Bay scheduling, job cards, automated GST invoices, B2B credit wallets. |

## 9. Backend modules

| Module | What it does |
|---|---|
| auth | OTP login and roles for customer, mechanic, shop, rider, admin and garage staff. |
| zones | Cities, zones, pin codes and delivery radius. |
| catalog | Categories, parts, brands, OEM numbers, prices, and which part fits which vehicle. |
| stores | Shop profile, type A or B, categories, brands, open or closed status, GST details. |
| inventory | Type A uploads and sync, catalog matching, hub stock, and the answers learned from Type B shops. |
| availability | Takes a part and a location and returns offers from every source. |
| pings | Picks the shops, sends pings in waves, runs the countdown, records answers and locks the first Yes. |
| orders | Cart, checkout and the order status flow. |
| routing | Confirm pings for Type A shops, backup shops and the hub fallback. |
| dispatch | Rider assignment, pickup photo and OTP, delivery, cash collected. |
| payments | Razorpay, cash on delivery records, refunds, commission and shop payouts. |
| garage | Bays, service slots and job cards. |
| notifications | Push and SMS messages to everyone. |

## 10. Main database tables

- People. `users`, `user_vehicles`, `riders`
- Places. `cities`, `zones`, `pincodes`
- Catalog. `vehicle_models`, `categories`, `parts`, `part_fitment`, `part_aliases`
- Shops. `stores`, `store_categories`, `store_inventory`, `inventory_imports`, `store_item_matches`
- Pings. `part_requests`, `pings`
- Orders. `orders`, `order_items`, `order_events`, `deliveries`
- Money. `payments`, `settlements`, `payout_ledger`
- Garage. `garage_bays`, `service_bookings`

The `pings` table has one row per shop per request. Each row holds the answer, the time it took and the expiry time. The answer score for each shop is calculated from this table.

The `store_inventory` table holds both shop types. Type A rows come from uploads and carry a quantity. Type B rows come from Yes answers and carry a "last confirmed" date.

## 11. Order statuses

```
REQUESTED -> OFFERED -> PLACED -> SHOP_CONFIRMED -> RIDER_ASSIGNED -> PICKED_UP
                                                                        |
                           Path A: delivery only  ----------------------+--> DELIVERED
                           Path B: garage install ----------------------+--> AT_GARAGE -> SLOT_BOOKED -> INSTALLED

Side exits: NO_SHOP_FOUND -> HUB_FALLBACK,  CANCELLED,  REFUNDED
```

For a Type B shop the Yes comes before the customer pays, so the order moves from PLACED to SHOP_CONFIRMED at once. For a Type A shop the confirm ping sits between those two statuses.

Every status change writes a row to `order_events` with the time. That one table later gives the sub-60-minute SLA tracking the brief asks for in Phase 2.

## 12. Folder structure

One repository holds everything, managed with pnpm workspaces.

```
parts-kart/
  apps/
    web/                 Next.js: customer site, /partner portal, /admin dashboard
    partner-app/         Expo: the Android app for pings, orders and payouts
    api/                 NestJS backend
      src/modules/       auth, zones, catalog, stores, inventory, availability,
                         pings, orders, routing, dispatch, payments, garage,
                         notifications
      src/worker.ts      starts the background worker
    mobile/              Phase 2: Expo apps for customer and rider
  packages/
    db/                  Prisma schema, migrations, starter data
    shared/              types and validation used by web, api and the apps
  tools/
    tally-connector/     Phase 2: sync program for Type A shops
  docs/
```

## 13. Roadmap

The time figures are rough estimates for a team of two or three developers.

### Phase 0: groundwork, about 2 weeks

- Start Razorpay KYC and MSG91 registration.
- Open a Google Play developer account for the Partner app.
- Pick the pilot city and the first zone.
- Sign up 15 to 25 shops and mark each as Type A or Type B.
- Build the starter catalog with prices. Use the five categories from the brief (filters, brake pads, oils, batteries, spark plugs) for the 20 most common vehicle models in the pilot city.
- Set up the repository, the database tables and hosting.

### Phase 1: pilot MVP, about 8 to 10 weeks

Build in this order. Each step works on top of the one before it.

1. Login, zones, shop onboarding, catalog with fitment and prices.
2. Storefront with the vehicle selector and search.
3. Type A flow. Excel upload, catalog matching, instant offers.
4. Type B flow. The Partner app with the ping card, and the ping engine in the backend with waves, countdown and first Yes lock.
5. Checkout with Razorpay and cash on delivery.
6. Order routing with confirm pings for Type A shops, backup shops and the hub fallback.
7. Admin order board, manual rider dispatch and the rider web page.
8. Payout ledger, then pilot launch.

### Phase 2: native apps and automation

- Android and iOS apps for customers and riders, and an iPhone version of the Partner app.
- Automatic radius-based routing and rider assignment, with live GPS.
- Tally connector for Type A shops.
- Search by photo for customers.
- SLA tracking, automated GST invoices, B2B mechanic credit wallets, garage bay booking.

### Phase 3: multi-city scale

- City management in the admin dashboard, so a new hub and shop cluster can go live without new code.
- Vehicle lookup by VIN, chassis or registration number.
- Stock replenishment forecasts for the flagship garages.

## 14. Risks and how the plan handles them

| Risk | What we do about it |
|---|---|
| The shop misses the ping | Loud ring, answer buttons on the notification, SMS backup after 30 seconds, and a second wave of shops. |
| Some Android phones delay notifications to save battery | Field staff switch off battery saving for the Partner app when they install it. |
| A shop taps Yes without the exact part | The rider checks the part number at pickup with a photo. A wrong Yes lowers the shop's score and the order moves to a backup shop. |
| Fitment and price data is slow to build | Start with five categories and 20 vehicle models. Grow the catalog from part requests. |
| Type A stock data goes stale | Confirm ping on every order, plus the freshness date on every row. |
| Shops and customers deal directly and skip us | Hidden phone numbers and payment through the platform only. |

## 15. Decisions needed from you

- The form of the retailer interface. This plan uses a small Android app because it rings reliably. A web page that shops add to their home screen is quicker to build but its notifications are easier to miss.
- The pilot city and the first zone.
- Who builds it, an in-house team or an agency. This changes the timeline.
- Whether my reading of the two shop types is right. I took Type A as shops with inventory data and Type B as shops without it, with the flagship hub as a third source that we own.
