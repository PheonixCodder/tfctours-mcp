# 0009. Production Hardening, TFC Own Groups Merge, Smart Calculator & Query Parity

**Date**: 2026-11-26
**Status**: Accepted
**Tier**: Beta
**Scope**: [scope.md](../../scope/scope.md) Feature #10
**Constitutional Invariants**: `CONST-SEC-01`, `CONST-SEC-02`, `CONST-SEC-03`, `CONST-SEC-04`, `CONST-DOM-01`, `CONST-DOM-02`, `CONST-DOM-03`, `CONST-CDD-01`
**Owned Paths (Touch Boundary)**:
- `src/site/api.ts`, `src/site/session.ts`, `src/site/tickets.ts`, `src/site/packages.ts`, `src/site/calculators.ts`
- `src/domain/pricing.ts`, `src/domain/ranking.ts`
- `src/formatters/whatsapp-quote.ts`, `src/core.ts`, `src/remote.ts`, `src/index.ts`, `src/cli.ts`
- `tests/domain/slice8-production-hardening.test.ts`, `tests/security/logger-and-readonly.test.ts`

---

## Summary

Resolve all 7 pre-production red-team audit findings: merge TFC's 21 own Umrah group blocks (`GET /api/group-ticketing` with B2B Adult/Child/Infant fares) into `tfc_group_tickets_search`, fix `tfc_umrah_calculator` `roomMode` (`sharing` vs `separate`) and add 15th tool `tfc_calculator_catalog`, add 401 `frontend_token` auto-recovery, upgrade `tfc_status` to live API-backed balance/counts/margin, add full `saer-mcp`/`upsky-mcp` query intelligence + split-room family allocations to `tfc_packages_search`, add Group Ticket WhatsApp quotes to `tfc_format_quote`, and bring CLI + static `CONST-SEC-01` tests to full parity.

---

## Requirements & Acceptance Criteria (EARS)

**User stories**:
- As an **Al Ramlah Travels Consultant**, I want complete coverage of TFC's own 21 group blocks, accurate Sharing vs Separate calculator room pricing, split-room family quotes, Group Ticket WhatsApp quotes, and automatic 401 session recovery so that `tfctours-mcp` is 100% production-ready.

**Acceptance criteria**:
- **AC-1**: When `tfc_group_tickets_search` runs, the system shall merge `GET /api/group-ticketing` (TFC's own blocks with `isOwnGroup: true` and B2B Adult/Child/Infant fares) with `GET /api/sector/getUnifiedGroups`, parse directional baggage, support `ownGroupsOnly`, `minBaggageKg`, `mealIncluded`, `returnDateTo`, and return `nearMisses`.
- **AC-2**: When `tfc_umrah_calculator` runs with `roomMode: "sharing"` vs `"separate"`, `selectRoomOption()` shall select the matching per-bed `Sharing` vs whole `Standard Seprate Room` option, and `tfc_calculator_catalog` shall list all live hotels, visas, vehicles, and tour visa durations.
- **AC-3**: When `tfc_packages_search` receives `gateways[]`, `airlines[]`, `roomAllocations[]`, `departureWeekdays[]`, `minOutboundBaggageKg`, `minReturnBaggageKg`, `departureTimeWindow`, `excludeLateNightReturn`, `madinahWalkingOnly`, `excludeHotelQuery`, or `groupByFlight`, it shall filter, price, and group deterministically.
- **AC-4**: When `tfc_format_quote` receives `ticketIds[]`, it shall emit a wholesale- and supplier-redacted Al Ramlah Travels Group Flight WhatsApp quote (`CONST-SEC-03`), and static security tests shall verify zero mutating HTTP calls across `src/site/`.

---

## Feature Design & Value Sourcing

### API / MCP Tool Surface
| Tool | Inputs (Zod) | Outputs | Guards |
| :--- | :--- | :--- | :--- |
| `tfc_calculator_catalog` | `{ city?, refresh? }` | Live hotels, Umrah visas, vehicles/routes, tour visas | `CONST-SEC-01` |
| `tfc_group_tickets_search` | `shapes.group_tickets_search` | Merged own + unified groups + `nearMisses` | `CONST-SEC-01`, `CONST-DOM-01` |
| `tfc_packages_search` | `shapes.packages_search` | Full query intelligence + `mixedRoomPricing` + `groupedByFlight` | `CONST-DOM-01`..`03` |
| `tfc_format_quote` | `shapes.format_quote` | Package OR Group Ticket WhatsApp quote | `CONST-SEC-03` |

### Value Sourcing
| Surface / Field | Value Produced | Authoritative Source |
| :--- | :--- | :--- |
| `tfc-own:*` tickets | `sellingAdultPriceB2B`, `sellingChildPriceB2B`, `sellingInfantPriceB2B` | `GET /api/group-ticketing` |
| `tfc_status` | `closingBalance`, `bookingCounts`, `portalPsfMarginPkr` | `/api/payment/ledger/me`, `/api/bookings/my-counts`, `/api/sector/getMargin` |

---

## Build Plan

- [x] **Milestone 1**: 401 auto-recovery (`api.ts`), API-backed `tfc_status` (`session.ts`), and 21 TFC own group blocks merge (`tickets.ts`) — satisfies **AC-1**
- [x] **Milestone 2**: Full package query intelligence + mixed-room pricing (`pricing.ts`, `ranking.ts`, `packages.ts`) and calculator `roomMode` + `tfc_calculator_catalog` (`calculators.ts`) — satisfies **AC-2**, **AC-3**
- [x] **Milestone 3**: Group Ticket WhatsApp quotes, CLI parity, static `CONST-SEC-01` tests, and `slice8-production-hardening.test.ts` — satisfies **AC-4**

---

## Verification & Traceability Matrix

| Criterion | Constitutional Rule | Automated Test (`covers: AC-N`) | Gate |
| :--- | :--- | :--- | :--- |
| **AC-1** | `CONST-DOM-01`, `CONST-SEC-01` | `tests/domain/slice8-production-hardening.test.ts` | `npm test` + `npm run cdd:check` |
| **AC-2** | `CONST-DOM-01` | `tests/domain/slice8-production-hardening.test.ts` | `npm test` |
| **AC-3** | `CONST-DOM-02` | `tests/domain/slice8-production-hardening.test.ts` | `npm test` |
| **AC-4** | `CONST-SEC-01`, `CONST-SEC-03` | `tests/domain/slice8-production-hardening.test.ts` + `tests/security/logger-and-readonly.test.ts` | `npm test` |
