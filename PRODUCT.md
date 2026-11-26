# Product

<!-- impeccable:product-schema 1 -->

## Platform

cli-and-mcp-server

## Users

1. **Al Ramlah Travels Operations Consultants & Leadership (`staff` & `super_admin`)**
   - Operating from Office No. 38, Street 1, Sector C, Askari 10, Airport Road, Lahore Cantt, Pakistan (`Asia/Karachi`, PKT UTC+5).
   - Searching wholesale Full Umrah Packages, Group Air Tickets / Umrah Seats, Live Flights (LCC/GDS/NDC), Umrah/Tour Calculators, and read-only Booking statuses on **The Flight Centre B2B Agent Portal** (`https://groups.tfctours.com`) while responding live to pilgrim inquiries on WhatsApp and `/admin/desk`.
2. **AI Coding & Operations Agents (Antigravity, Claude Code, Codex)**
   - Invoking MCP tools (`tfc_*`) on behalf of Al Ramlah Travels staff to filter packages, seats, and live flights in seconds, normalize true TFC wholesale net PKR, compare Full Packages against DIY Calculator + Ticket builds, and draft client-safe Al Ramlah Travels WhatsApp quotes.

## Product Purpose

`tfctours-mcp` eliminates slow, error-prone manual browsing across dozens of Umrah packages, group seat categories, live LCC/GDS/NDC flight results, and Umrah/Tour calculators on `https://groups.tfctours.com/dashboard`. An operator specifies the pilgrim's exact requirements (dates, gateway, duration, hotels, room sharing, airline, party count, budget, margin) and receives ranked, verified matches, near-miss diagnostics, and client-safe Al Ramlah Travels quotes.

## Positioning

1. **Full Non-Finance Portal Coverage**: Covers Umrah Packages, all 6 Destination Group Ticket categories, Live Flight Search (LCC/GDS/NDC), read-only Umrah & Tour Calculators, and read-only Bookings/Queries inspection (excluding `Finance`).
2. **True-Net Commercial Math & Arbitrage**: Normalizes true TFC wholesale net PKR, preserves `"On Request"` / `0`-priced tiers strictly as `null`, applies Haramain family math (`Adults`, `Children`, `Infants`), and supports Full Package vs Calculator + Ticket comparisons.
3. **Isolated Local Browser Automation**: Drives a dedicated local Chrome session over CDP (`127.0.0.1:9336`) with optional external `~/.tfctours-mcp/.env` auto-login and manual `npm run login` fallback while enforcing a hard constitutional ban against any booking, hold, cancellation, or financial mutation.

## Operating Context

- **Agency**: Al Ramlah Travels (`سفريات الرملة`), Lahore Cantt, Pakistan (`+92 327 4029701` · `+92 319 0462638`, `https://alramlahtravels.com`).
- **Target Supplier Portal**: The Flight Centre Travel & Tours B2B Agent Portal (`https://groups.tfctours.com/auth/login`, `/dashboard`).
- **Currency & Margin Privacy**: TFC quotes agent PKR rates. Internal MCP search outputs expose full net and retail breakdowns to operators, whereas client-facing quote formatters strictly strip wholesale net costs and `tfctours.com` / `The Flight Centre` supplier branding.

## Hard Constraints

- Never click or submit `Book`, `Hold`, `Confirm`, `Cancel`, `Pay`, `Save Query`, or any `Finance` mutation on `groups.tfctours.com` (`CONST-SEC-01`).
- Never store or log passwords, 2FA/OTP codes, cookies, session tokens, or `~/.tfctours-mcp/token` inside Git, specs, fixtures, or chat (`CONST-SEC-02`).
- Never expose wholesale net PKR, commissions/markups, or `tfctours.com` / `The Flight Centre` branding in client-facing WhatsApp quotes (`CONST-SEC-03`).
- Never add markup onto `0` / missing room tiers or `"On Request"` rates; preserve them strictly as `null` (`CONST-DOM-01`).
- Record every user prompt, architectural decision, and task outcome in `docs/journal/PROMPT_LEDGER.md` (`CONST-CDD-01`).
