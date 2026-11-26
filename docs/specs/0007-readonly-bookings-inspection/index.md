# 0007. Read-Only Bookings & Queries Inspection

**Date**: 2026-11-26
**Status**: Accepted
**Tier**: Beta
**Scope**: [scope.md](../../scope/scope.md) Feature #8
**Constitutional Invariants**: `CONST-SEC-01`, `CONST-SEC-04`, `CONST-DOM-03`, `CONST-CDD-01`
**Owned Paths (Touch Boundary)**:
- `src/site/bookings.ts`
- `tests/security/logger-and-readonly.test.ts`

---

## Summary

Expose `tfc_bookings_list` to inspect existing Flight Bookings, Group Ticket Bookings, Umrah Bookings, Umrah Calculator Bookings/Queries, and Tour Calculator Bookings strictly read-only via allowlisted `GET` endpoints.

---

## Requirements & Acceptance Criteria (EARS)

**User stories**:
- As an **Al Ramlah Travels Consultant**, I want to check On Hold, Confirmed, and Cancelled booking counts and records across all non-Finance modules without any risk of cancelling or confirming a booking.

**Acceptance criteria**:
- **AC-1**: When `tfc_bookings_list` runs, the system shall query only allowlisted read-only `GET` booking endpoints (`my-counts`, `flight-search/bookings`, `bookings`, `umrah-bookings/my-bookings`, `umrah-calculator/user`, `tour-calculator/user`) and return `readOnly: true`.

---

## Feature Design & Value Sourcing

### API / MCP Tool Surface
| Tool | Inputs (Zod) | Outputs | Guards |
| :--- | :--- | :--- | :--- |
| `tfc_bookings_list` | `shapes.bookings_list` | Counts + scoped booking arrays | `CONST-SEC-01` |

### Value Sourcing
| Surface / Field | Value Produced | Authoritative Source |
| :--- | :--- | :--- |
| `counts` | `{ confirmed, hold, cancelled, total }` | `GET /api/bookings/my-counts` |

---

## Build Plan

- [x] **Milestone 1**: Implement `src/site/bookings.ts` and wire `tfc_bookings_list` — satisfies **AC-1**
- [x] **Milestone 2**: Verify allowlist enforcement in `tests/security/logger-and-readonly.test.ts` — satisfies **AC-1**

---

## Verification & Traceability Matrix

| Criterion | Constitutional Rule | Automated Test (`covers: AC-N`) | Gate |
| :--- | :--- | :--- | :--- |
| **AC-1** | `CONST-SEC-01` | `tests/security/logger-and-readonly.test.ts` | `npm test` + `npm run cdd:check` |
