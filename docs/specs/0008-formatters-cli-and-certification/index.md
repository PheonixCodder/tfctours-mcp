# 0008. Al Ramlah Formatters, CLI, Wiring & Certification

**Date**: 2026-11-26
**Status**: Accepted
**Tier**: Beta
**Scope**: [scope.md](../../scope/scope.md) Feature #9
**Constitutional Invariants**: `CONST-SEC-01`, `CONST-SEC-03`, `CONST-SEC-04`, `CONST-SEC-05`, `CONST-CDD-01`
**Owned Paths (Touch Boundary)**:
- `src/formatters/whatsapp-quote.ts`, `src/formatters/alramlah-studio.ts`
- `src/cli.ts`, `src/core.ts`, `src/remote.ts`, `src/index.ts`
- `tests/security/quote-redaction.test.ts`

---

## Summary

Deliver wholesale-redacted, supplier-stripped Al Ramlah Travels WhatsApp quote formatting (`tfc_format_quote`), `al-ramlah-studio/v1` JSON export (`tfc_export_alramlah`), terminal CLI (`npm run cli`), full 14-tool MCP wiring, and final live + hermetic certification.

---

## Requirements & Acceptance Criteria (EARS)

**User stories**:
- As an **Al Ramlah Travels Consultant**, I want to copy-paste polished WhatsApp quotes and Studio JSON directly from `tfctours-mcp` with zero risk of leaking wholesale net rates or `tfctours.com` / `The Flight Centre` branding to clients.

**Acceptance criteria**:
- **AC-1**: When `tfc_format_quote` runs on one or more packages, the output shall include Al Ramlah Travels branding (`+92 327 4029701`) and retail PKR rates while stripping `100%` of wholesale net numbers, incentives, and `tfctours.com` / `The Flight Centre` / `TFC 797` supplier identifiers (`CONST-SEC-03`).
- **AC-2**: When `tfc_export_alramlah` runs, the output shall conform to `al-ramlah-studio/v1` containing strictly retail PKR figures and zero wholesale fields.

---

## Feature Design & Value Sourcing

### API / MCP Tool Surface
| Tool | Inputs (Zod) | Outputs | Guards |
| :--- | :--- | :--- | :--- |
| `tfc_format_quote` | `shapes.format_quote` | `{ redactedWholesaleAndSupplier: true, whatsappQuote }` | `CONST-SEC-03` |
| `tfc_export_alramlah` | `shapes.export_alramlah` | `AlRamlahStudioExportV1` JSON | `CONST-SEC-03` |

### Value Sourcing
| Surface / Field | Value Produced | Authoritative Source |
| :--- | :--- | :--- |
| `whatsappQuote` | Client-safe WhatsApp markdown | `src/formatters/whatsapp-quote.ts` (`CONST-SEC-03`) |
| `al-ramlah-studio/v1` | Retail-only Studio DTO | `src/formatters/alramlah-studio.ts` (`CONST-SEC-03`) |

---

## Build Plan

- [x] **Milestone 1**: Implement `whatsapp-quote.ts`, `alramlah-studio.ts`, `cli.ts`, and wire all 14 tools in `core.ts` / `remote.ts` / `index.ts` — satisfies **AC-1**, **AC-2**
- [x] **Milestone 2**: Lock wholesale/supplier redaction with `tests/security/quote-redaction.test.ts` and certify live — satisfies **AC-1**, **AC-2**

---

## Verification & Traceability Matrix

| Criterion | Constitutional Rule | Automated Test (`covers: AC-N`) | Gate |
| :--- | :--- | :--- | :--- |
| **AC-1** | `CONST-SEC-03` | `tests/security/quote-redaction.test.ts` | `npm test` + `npm run cdd:check` |
| **AC-2** | `CONST-SEC-03` | `tests/security/quote-redaction.test.ts` | `npm test` |
