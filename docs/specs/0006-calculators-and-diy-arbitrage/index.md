# 0006. Read-Only Umrah & Tour Calculators + DIY Arbitrage

**Date**: 2026-11-26
**Status**: Accepted
**Tier**: Beta
**Scope**: [scope.md](../../scope/scope.md) Feature #7
**Constitutional Invariants**: `CONST-SEC-01`, `CONST-SEC-04`, `CONST-DOM-01`, `CONST-DOM-02`, `CONST-DOM-03`, `CONST-CDD-01`
**Owned Paths (Touch Boundary)**:
- `src/site/calculators.ts`
- `tests/domain/pricing-and-ranking.test.ts`

---

## Summary

Compute custom Umrah land packages (`tfc_umrah_calculator`), international tour packages (`tfc_tour_calculator`), and Full Package vs DIY Land + Group Ticket arbitrage (`tfc_package_vs_diy`) directly from live read-only TFC rate tables (`/api/hotels/all`, `/api/ummrah-visa`, `/api/transport-route-rates`, `/api/tour-visa-rates`) with zero portal form submission.

---

## Requirements & Acceptance Criteria (EARS)

**User stories**:
- As an **Al Ramlah Travels Consultant**, I want instant Umrah Calculator, Tour Calculator, and Full Package vs DIY cost comparisons using live TFC rate slabs without creating junk queries or bookings on the portal.

**Acceptance criteria**:
- **AC-1**: When `tfc_umrah_calculator` or `tfc_tour_calculator` runs, the system shall fetch and cache (`180s` TTL) the 4 read-only rate-table endpoints, match hotel `rateSlabs` by check-in date, sum visa + hotel + transport selling rates, and apply Al Ramlah markup cleanly.
- **AC-2**: When `tfc_package_vs_diy` runs, the system shall compare the cheapest matching Full Umrah Package against `Umrah Calculator Land + Group Ticket` and return an explicit PKR savings verdict.

---

## Feature Design & Value Sourcing

### API / MCP Tool Surface
| Tool | Inputs (Zod) | Outputs | Guards |
| :--- | :--- | :--- | :--- |
| `tfc_umrah_calculator` | `shapes.umrah_calculator` | Visa, hotel, transport, net & retail PKR | `CONST-SEC-01` |
| `tfc_tour_calculator` | `shapes.tour_calculator` | Tour visa, hotel, net & retail PKR | `CONST-SEC-01` |
| `tfc_package_vs_diy` | `shapes.package_vs_diy` | Arbitrage verdict + side-by-side totals | `CONST-DOM-01` |

### Value Sourcing
| Surface / Field | Value Produced | Authoritative Source |
| :--- | :--- | :--- |
| `breakdown.visaNetPkr` | Live TFC visa selling rates | `GET /api/ummrah-visa`, `GET /api/tour-visa-rates` |
| `breakdown.makkahHotel` | Date-slab `sellingPricePerNight` | `GET /api/hotels/all` |
| `breakdown.privateTransport` | Active route `sellingRate` | `GET /api/transport-route-rates` |

---

## Build Plan

- [x] **Milestone 1**: Implement `src/site/calculators.ts` and register all 3 MCP tools — satisfies **AC-1**, **AC-2**
- [x] **Milestone 2**: Verify API allowlisting and math in Vitest — satisfies **AC-1**, **AC-2**

---

## Verification & Traceability Matrix

| Criterion | Constitutional Rule | Automated Test (`covers: AC-N`) | Gate |
| :--- | :--- | :--- | :--- |
| **AC-1** | `CONST-SEC-01`, `CONST-DOM-01` | `tests/security/logger-and-readonly.test.ts` | `npm test` + `npm run cdd:check` |
| **AC-2** | `CONST-DOM-01` | `tests/domain/pricing-and-ranking.test.ts` | `npm test` |
