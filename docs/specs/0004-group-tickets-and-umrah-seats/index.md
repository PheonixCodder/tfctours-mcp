# 0004. Group Tickets & Umrah Seats Search (All 6 Categories)

**Date**: 2026-11-26
**Status**: Accepted
**Tier**: Beta
**Scope**: [scope.md](../../scope/scope.md) Feature #5
**Constitutional Invariants**: `CONST-SEC-01`, `CONST-SEC-04`, `CONST-DOM-01`, `CONST-DOM-03`, `CONST-CDD-01`
**Owned Paths (Touch Boundary)**:
- `src/site/tickets.ts`
- `tests/domain/pricing-and-ranking.test.ts`

---

## Summary

Fetch and cache (`180s` TTL) live Group Air Tickets and Umrah Seats from `GET /api/sector/getUnifiedGroups` and portal margin from `GET /api/sector/getMargin`, normalizing all categories (`ALL`, `UMRAH`, `KSA`, `UAE`, `KUWAIT`, `OMAN`, `BAHRAIN`) and exposing `tfc_group_tickets_search`.

---

## Requirements & Acceptance Criteria (EARS)

**User stories**:
- As an **Al Ramlah Travels Consultant**, I want to filter all live TFC group seats across Umrah, KSA, UAE, Kuwait, Oman, and Bahrain by sector, airline, date, seats available, and max price.

**Acceptance criteria**:
- **AC-1**: When `tfc_group_tickets_search` runs, the system shall query allowlisted `GET /api/sector/getUnifiedGroups` + `GET /api/sector/getMargin`, normalize airline/airport/category aliases, filter by `minSeats` and `maxPricePkr`, and sort ascending by retail price.

---

## Feature Design & Value Sourcing

### API / MCP Tool Surface
| Tool | Inputs (Zod) | Outputs | Guards |
| :--- | :--- | :--- | :--- |
| `tfc_group_tickets_search` | `shapes.group_tickets_search` | Filtered group tickets + `portalPsfMarginPkr` | `CONST-SEC-01`, `CONST-DOM-03` |

### Value Sourcing
| Surface / Field | Value Produced | Authoritative Source |
| :--- | :--- | :--- |
| `results[].adultNetPkr` | `sale_price ?? price` | `GET /api/sector/getUnifiedGroups` |
| `portalPsfMarginPkr` | `data.value` | `GET /api/sector/getMargin` |

---

## Build Plan

- [x] **Milestone 1**: Implement `src/site/tickets.ts` — satisfies **AC-1**
- [x] **Milestone 2**: Verify normalization and filtering in `tests/domain/pricing-and-ranking.test.ts` — satisfies **AC-1**

---

## Verification & Traceability Matrix

| Criterion | Constitutional Rule | Automated Test (`covers: AC-N`) | Gate |
| :--- | :--- | :--- | :--- |
| **AC-1** | `CONST-DOM-01`, `CONST-SEC-01` | `tests/domain/pricing-and-ranking.test.ts` | `npm test` + `npm run cdd:check` |
