# 0003. Full Umrah Packages Search, Deep Filters, True-Net & Family Math

**Date**: 2026-11-26
**Status**: Accepted
**Tier**: Beta
**Scope**: [scope.md](../../scope/scope.md) Feature #4
**Constitutional Invariants**: `CONST-SEC-01`, `CONST-SEC-04`, `CONST-DOM-01`, `CONST-DOM-02`, `CONST-DOM-03`, `CONST-CDD-01`
**Owned Paths (Touch Boundary)**:
- `src/site/api.ts`, `src/site/packages.ts`
- `src/domain/aliases.ts`, `src/domain/pricing.ts`, `src/domain/ranking.ts`
- `tests/domain/pricing-and-ranking.test.ts`

---

## Summary

Fetch and cache (`180s` TTL) Full Umrah Packages from `GET /api/umrahpackages/`, normalize flights, multi-segment Makkah/Madinah hotel nights, Haram distances, shuttle flags, true TFC net PKR (`packageTotals` minus `incentive`), `"On Request"` (`0`/missing) tiers, and Haramain family math, exposing `tfc_packages_search`, `tfc_packages_compare`, `tfc_package_details`, and `tfc_inventory_summary`.

---

## Requirements & Acceptance Criteria (EARS)

**User stories**:
- As an **Al Ramlah Travels Consultant**, I want to filter all TFC Full Umrah Packages by gateway, dates, duration, airline, Haram distance bands, shuttle exclusion, hotel stars, room types, budget, and family size so that I can answer pilgrim inquiries in seconds.

**Acceptance criteria**:
- **AC-1**: When `tfc_packages_search` runs, the system shall fetch `GET /api/umrahpackages/` via allowlisted `tfcApiGetJson()`, normalize `packageTotals` + `rooms`, preserve `0`/missing tiers strictly as `null` (`"On Request"`), and return ranked matches with `fetchedAtPkt`, `cacheHit`, `cacheAgeSeconds`, and `nearMisses`.
- **AC-2**: When `adults`, `childrenWithBed`, `childrenWithoutBed`, and `infants` are supplied, `computeFamilyPricing()` shall count `billableSeats = adults + childrenWithBed + childrenWithoutBed` (`infants = 0` seats/beds) and never add markup onto `null` tiers.

---

## Feature Design & Value Sourcing

### API / MCP Tool Surface
| Tool | Inputs (Zod) | Outputs | Guards |
| :--- | :--- | :--- | :--- |
| `tfc_packages_search` | `shapes.packages_search` | Ranked packages + `nearMisses` | `CONST-SEC-01`, `CONST-DOM-01`..`03` |
| `tfc_packages_compare` | `shapes.packages_compare` | Side-by-side normalized packages | `CONST-DOM-01`..`02` |
| `tfc_package_details` | `shapes.package_details` | Single package full detail | `CONST-DOM-03` |
| `tfc_inventory_summary` | `shapes.inventory_summary` | Gateways, airlines, dates, hotels | `CONST-DOM-03` |

### Value Sourcing
| Surface / Field | Value Produced | Authoritative Source |
| :--- | :--- | :--- |
| `roomRates.*.tfcNetPkr` | `packageTotals.<tier> - incentive` | `GET /api/umrahpackages/` (`CONST-DOM-01`) |
| `makkahNights` / `madinahNights` | Sum of nights per city | `hotels[].nights` (`src/site/packages.ts`) |

### Security & Redaction Check
- Strictly read-only `GET /api/umrahpackages/` allowlisted in `src/site/api.ts` (`CONST-SEC-01`).

---

## Build Plan

- [x] **Milestone 1**: Implement `src/site/api.ts`, `src/domain/{aliases,pricing,ranking}.ts`, `src/site/packages.ts` — satisfies **AC-1**, **AC-2**
- [x] **Milestone 2**: Verify with `tests/domain/pricing-and-ranking.test.ts` — satisfies **AC-1**, **AC-2**

---

## Verification & Traceability Matrix

| Criterion | Constitutional Rule | Automated Test (`covers: AC-N`) | Gate |
| :--- | :--- | :--- | :--- |
| **AC-1** | `CONST-DOM-01`, `CONST-DOM-03` | `tests/domain/pricing-and-ranking.test.ts` | `npm test` + `npm run cdd:check` |
| **AC-2** | `CONST-DOM-02` | `tests/domain/pricing-and-ranking.test.ts` | `npm test` |
