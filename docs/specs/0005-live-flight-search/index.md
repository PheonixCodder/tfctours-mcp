# 0005. Live Flight Search (LCC, GDS & NDC)

**Date**: 2026-11-26
**Status**: Accepted
**Tier**: Beta
**Scope**: [scope.md](../../scope/scope.md) Feature #6
**Constitutional Invariants**: `CONST-SEC-01`, `CONST-SEC-04`, `CONST-DOM-03`, `CONST-CDD-01`
**Owned Paths (Touch Boundary)**:
- `src/site/flights.ts`
- `tests/security/logger-and-readonly.test.ts`

---

## Summary

Automate strictly read-only live flight search on `https://groups.tfctours.com/dashboard/flights` (`One Way`, `Round Trip`, `Direct flights only`, origin/destination, dates) via `tfc_flights_search` without ever clicking any Select, Hold, or Book button.

---

## Requirements & Acceptance Criteria (EARS)

**User stories**:
- As an **Al Ramlah Travels Consultant**, I want to query live LCC/GDS/NDC flight fares through `tfc_flights_search` without risking any booking mutation.

**Acceptance criteria**:
- **AC-1**: When `tfc_flights_search` runs, the system shall execute inside `withBrowserPageLock()`, fill only search inputs and click `Search Flights`, passively extract live offers with Al Ramlah markup, and never invoke any booking/hold action.

---

## Feature Design & Value Sourcing

### API / MCP Tool Surface
| Tool | Inputs (Zod) | Outputs | Guards |
| :--- | :--- | :--- | :--- |
| `tfc_flights_search` | `shapes.flights_search` | Live flight offers + `fetchedAtPkt` | `CONST-SEC-01` |

### Value Sourcing
| Surface / Field | Value Produced | Authoritative Source |
| :--- | :--- | :--- |
| `results[]` | Airline, flight numbers, times, stops, retail PKR | `/dashboard/flights` live results (`src/site/flights.ts`) |

---

## Build Plan

- [x] **Milestone 1**: Implement `src/site/flights.ts` and register `tfc_flights_search` — satisfies **AC-1**
- [x] **Milestone 2**: Verify read-only compliance in `tests/security/logger-and-readonly.test.ts` — satisfies **AC-1**

---

## Verification & Traceability Matrix

| Criterion | Constitutional Rule | Automated Test (`covers: AC-N`) | Gate |
| :--- | :--- | :--- | :--- |
| **AC-1** | `CONST-SEC-01` | `tests/security/logger-and-readonly.test.ts` | `npm test` + `npm run cdd:check` |
