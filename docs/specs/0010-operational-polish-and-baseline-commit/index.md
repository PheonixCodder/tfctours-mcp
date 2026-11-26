# 0010. Operational Polish, Special Deals, Studio File Export & Baseline Commit

**Date**: 2026-11-26
**Status**: Accepted
**Tier**: Beta
**Scope**: [scope.md](../../scope/scope.md) Feature #11
**Constitutional Invariants**: `CONST-SEC-01`, `CONST-SEC-03`, `CONST-SEC-04`, `CONST-CDD-01`
**Owned Paths (Touch Boundary)**:
- `src/playbook.ts`, `src/formatters/whatsapp-quote.ts`, `src/site/packages.ts`, `src/core.ts`
- `tests/security/quote-redaction.test.ts`

---

## Summary

Deliver final pre-production polish: expand `tfc://playbook` to document all 15 MCP tools and TFC quirks, surface live dashboard `Special Deals` inside `tfc_inventory_summary`, preserve WhatsApp paragraph breaks (`\n\n`) in `stripSupplierBranding()`, add `saveToFile` disk export to `tfc_export_alramlah`, and create the clean baseline Git commit.

---

## Requirements & Acceptance Criteria (EARS)

**User stories**:
- As an **Al Ramlah Travels Operator / AI Agent**, I want complete playbook instructions, live Special Deals visibility, clean WhatsApp paragraph formatting, optional disk export for Studio JSON, and a clean Git baseline.

**Acceptance criteria**:
- **AC-1**: When `formatAlRamlahWhatsAppQuote()` strips supplier branding, it shall preserve `\n\n` paragraph breaks while redacting `100%` of wholesale and supplier identifiers (`CONST-SEC-03`).
- **AC-2**: When `tfc_inventory_summary` runs, it shall include live `specialOffers` from allowlisted `GET /api/specialOffer/getSpecialOffers`, and `tfc_export_alramlah` with `saveToFile: true` shall write Studio v1 JSON to `~/.tfctours-mcp/exports/`.

---

## Feature Design & Value Sourcing

### Value Sourcing
| Surface / Field | Value Produced | Authoritative Source |
| :--- | :--- | :--- |
| `specialOffers[]` | Live dashboard promotional deals | `GET /api/specialOffer/getSpecialOffers` |
| `savedFilePath` | Exported JSON file path | `OUTPUT_ROOT` (`~/.tfctours-mcp/exports/`) |

---

## Build Plan

- [x] **Milestone 1**: Expand `src/playbook.ts`, fix WhatsApp newline preservation, surface `specialOffers`, add `saveToFile` — satisfies **AC-1**, **AC-2**
- [x] **Milestone 2**: Verify all 8 CDD gates, Vitest, lint, typecheck, build, and create baseline Git commit — satisfies **AC-1**, **AC-2**

---

## Verification & Traceability Matrix

| Criterion | Constitutional Rule | Automated Test (`covers: AC-N`) | Gate |
| :--- | :--- | :--- | :--- |
| **AC-1** | `CONST-SEC-03` | `tests/security/quote-redaction.test.ts` | `npm test` + `npm run cdd:check` |
| **AC-2** | `CONST-SEC-01` | `tests/security/logger-and-readonly.test.ts` | `npm test` + `npm run build` |
