---
name: tfc-portal-dom
description: "Authoritative domain, business-model, and DOM/XHR reference for The Flight Centre B2B Agent Portal (https://groups.tfctours.com). Load before editing src/site/*, src/domain/*, or src/formatters/* so selectors, session handling, pricing normalization, and read-only safety guards stay 100% aligned with live groups.tfctours.com."
---

# The Flight Centre Agent Portal Domain & DOM Guide (`groups.tfctours.com`)

## 1. Portal Routes & Authentication Behavior (Empirically Verified 2026-11-26)

- **Login**: `https://groups.tfctours.com/auth/login` (Email address + Password + Remember me + `Sign in ->`).
- **Unauthenticated Redirect Quirk**: Navigating to `/dashboard` while signed out redirects via SPA hydration to public root `https://groups.tfctours.com/` (NOT `/auth/login`). `ensureAuthenticated()` waits for `networkidle`, detects `/` or `/auth/login` or a visible `a[href*="/auth/login"]`, then navigates to `/auth/login` for single-attempt auto-login from `~/.tfctours-mcp/.env` (`TFC_EMAIL` / `TFC_PASSWORD`).
- **Authenticated Dashboard Routes (23 routes discovered, Finance excluded)**:
  - `/dashboard` — Agent Dashboard (Live Flight Search widget, KPI counts, 6 Destination Group cards, Calculator cards, Special Deals).
  - `/dashboard/all-groups` — **Full Umrah Packages** (`Umrah > Umrah Packages`).
  - `/dashboard/groups` & `/dashboard/groups?group_type=UMRAH%20GROUP` — **Group Tickets & Umrah Seats**.
  - `/dashboard/flights` — **Live Flight Search (`NEW`)** (LCC, GDS & NDC).
  - `/dashboard/umrah-calculator` — **Umrah Calculator** (Visa Details, Private Transport, Hotel Accommodation, Live Preview).
  - `/dashboard/tour-calculator` — **Tour Calculator** (Visa & Passengers, Hotel Accommodation, Flight Optional, Booking Summary).
  - `/dashboard/my-bookings` (`?type=flight`, `?status=on%20hold|confirmed|cancelled`) — **Flight & Group Ticket Bookings** (read-only).
  - `/dashboard/umrah-booking` — **Umrah Bookings** (read-only).
  - `/dashboard/my-umrah-calculator` (`?status=pending|confirm|cancel`) & `/dashboard/my-umrah-calculator-q` — **Umrah Calculator Bookings & Queries** (read-only).
  - `/dashboard/my-tour-calculator` — **Tour Calculator Bookings** (read-only).
  - `/dashboard/ledger` — Read-only ledger (`Finance` mutations hard-banned per `CONST-SEC-01`).

## 2. Empirically Verified Read-Only JSON REST API (`https://groups.tfctours.com/api/*`)

Captured via `npm run discover` on `2026-11-26` (`31` endpoints, `183` responses):

### Session, Balance & Margin
- `GET /api/auth/profile` -> `{ success, data }`
- `GET /api/bookings/my-counts` -> `{ success, data: { confirmed, hold, cancelled, total } }`
- `GET /api/payment/ledger/me` -> `{ success, data, openingBalance, totals, closingBalance }`
- `GET /api/sector/getMargin` -> `{ success, data: { value, type, appliedAt } }` (e.g. `1000` PKR PSF/margin)

### Full Umrah Packages (`/dashboard/all-groups`)
- `GET /api/umrahpackages/` -> `{ success, data: [...], meta: { total, local, external, travelNetwork, upsky } }`
  - Each package has: `_id`, `packageName`, `packageSource`, `days`, `availableRooms`, `internalStatus`, `flights[]` (`airline`, `flightNo`, `depDate`, `depTime`, `arrDate`, `arrTime`, `sectorFrom`, `sectorTo`, `fromTerminal`, `toTerminal`, `flightClass`, `baggage`, `meal`), `hotels[]` (`name`, `location: { city, distance, mapUrl }`, `rating`, `checkIn`, `checkOut`, `nights`), `transports[]` (`route`, `transportType`), `visa` (`visaType`, `withTransport`), `packageTotals: { double, triple, quad, shared, childWithoutBed, infant, incentive }`, and optional `rooms: { sharing, quad, quint, triple, double, childWithoutPackage, InfantWithoutPackage }`.
  - **Commercial Rule (`CONST-DOM-01`)**: `0` or `null` room/child/infant totals MUST remain `null` (`"On Request"`), NEVER `0 + markupPkr`. If `incentive > 0`, expose `incentivePkr` and compute `tfcNetPkr = sellingPkr - incentivePkr`.

### Group Tickets & Umrah Seats (`/dashboard/groups`)
- `GET /api/sector/getUnifiedGroups` -> `{ success, total, data: [...], sources, viewMode }`
  - Aggregates upstream group ticket suppliers (e.g. `mct`, `al-haider`) across `UMRAH`, `KSA ONEWAY`, `UAE ONEWAY`, `OMAN ONEWAY`, `BAHRAIN ONEWAY`, `KUWAIT`, etc.
  - Each record has: `id`, `source`, `isOwnGroup`, `sector`, `sectorKey`, `type`, `available_no_of_pax`, `available_package_seats`, `price`, `sale_price`, `childPrice`, `infantPrice`, `baggage`, `meal`, `pnr`, `dept_date`, `arv_date`, `details[]` (`flight_no`, `dep_date`, `dept_time`, `origin`, `destination`, `arv_date`, `arv_time`, `baggage`, `meal`), `airline: { airline_name, short_name, logo_url }`.
- `GET /api/group-ticketing` -> `{ success, count, data: [...] }` (TFC's own group ticketing blocks).
- `GET /api/bookings/getBookedSeats` -> `{ success, data: { breakdown: { byGroup } } }`.

### Umrah Calculator & Tour Calculator
- `GET /api/hotels/all` -> `{ success, count, data: [...] }` (Makkah/Madinah/Tour hotels with `city`, `country`, `distance`, `rating`, `roomOptions[]`, and date-range `rateSlabs[]` with `sellingPricePerNight`).
- `GET /api/ummrah-visa` -> `[{ _id, visaName, adultVisaSelling, childVisaSelling, infantVisaSelling, ... }]`.
- `GET /api/transport-route-rates` -> `{ success, data: [{ selectTransport, route, sellingRate, status, ... }] }`.
- `GET /api/tour-visa-rates` -> `{ success, count, data: [{ visaTitle, country, adultSellingPrice, childSellingPrice, infantSellingPrice, ... }] }`.

### Read-Only Bookings & Queries
- `GET /api/flight-search/bookings?limit=1000` (optional `&status=on+hold|confirmed|cancelled`)
- `GET /api/bookings?limit=1000` (optional `&status=on+hold|confirmed|cancelled`)
- `GET /api/umrah-bookings/my-bookings`
- `GET /api/umrah-calculator/user`
- `GET /api/tour-calculator/user`

## 3. Hard-Banned Mutations (`CONST-SEC-01`)

- Never click or submit `Book`, `Book Now`, `Hold`, `Confirm`, `Cancel`, `Pay`, `Save Query`, `Create Booking`, or any `Finance` mutation on `groups.tfctours.com`. Enforce read-only API path allowlisting in `src/site/api.ts`.
