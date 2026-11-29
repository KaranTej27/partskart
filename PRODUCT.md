# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Website: Next.js (`apps/web`). API: Python FastAPI with PostgreSQL (`apps/api`). Android app: Expo (`apps/mobile`) for customers, shops and riders. Maps: Google Maps Platform.

## Users

Primary: car owners and B2B mechanics inside one city who need a specific spare part fast. Secondary: neighbourhood spare parts shops, who join as supply partners and answer Yes/No pings in the Partner app.

## Product Purpose

Parts Kart delivers car spare parts inside a city in about an hour. Parts come from neighbourhood spare parts shops. A company-run flagship garage in each city fits parts, keeps buffer stock, and steps in when no shop can supply.

## Positioning

Most local shops keep no digital stock list, so Parts Kart asks them directly: the nearest five shops that stock the brand get a Yes/No ping for one exact catalog part, and the first Yes holds it. Shops with stock lists (Type A) answer instantly from synced data and confirm with one tap. The customer pays one catalog price whichever shop supplies it.

## Capabilities and Constraints

- Vehicle selector (make, model, year, fuel) and pin code; search by part name or OEM number.
- Availability order: Type A shops and hub stock first (instant), then Type B ping waves (5 shops, 2 min window, second wave, then hub). Starting values, tuned in the pilot.
- A Yes holds the part 10 minutes. Missed push → SMS backup after 30 s.
- Delivery to the customer, or delivered and fitted at the Parts Kart garage.
- Payment: Razorpay (UPI, cards, netbanking) and cash on delivery. Pickup checked by photo + OTP.
- Shop payout daily: catalog price minus commission. Phone numbers hidden both ways.
- Launch catalog: filters, brake pads, oils, batteries, spark plugs for the 20 most common models in the pilot city. Parts outside the catalog go through "Request a part" to the hub's technical desk.
- Cars only: the bike / two-wheeler option was removed from the catalog, the apps and the API.
- Demo city: Tumakuru (Tumkur), with real shop names shown as demo listings and made-up stock.
- Undecided: whether Tumakuru is the real pilot city, commission rate, catalog prices.

## Brand Commitments

Name: Parts Kart. Visual direction for the landing page is pinned by the user's style brief (achromatic technical-product style, Archivo + IBM Plex Mono, one blue signal accent).

## Evidence on Hand

None yet: pre-launch, no customers, no measured delivery times, no reviews, no press. Only the plan's own parameters may be stated, and they must be framed as targets or pilot settings. The hero product image is a code-rendered brake disc, not a photo of stock.

## Product Principles

1. Ask the shop, fast: availability is confirmed by a person, not guessed.
2. One exact part, one price: the catalog sets the part and the price; shops answer Yes or No.
3. Never strand the customer: waves, backups and the hub catch every request.
4. Keep the platform in the middle: hidden numbers, payment through Parts Kart.
