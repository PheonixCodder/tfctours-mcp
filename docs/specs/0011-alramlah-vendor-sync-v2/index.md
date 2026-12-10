# 0011. Al Ramlah Vendor Sync v2 (`packages[]` + `tickets[]`) & `tfc_push_alramlah`

**Date**: 2026-11-27
**Status**: Accepted
**Tier**: Beta
**Scope**: [scope.md](../../scope/scope.md) Feature #12
**Constitutional Invariants**: `CONST-SEC-01`, `CONST-SEC-02`, `CONST-SEC-03`, `CONST-SEC-04`, `CONST-DOM-01`, `CONST-CDD-01`
**Owned Paths (Touch Boundary)**:
- `src/domain/aliases.ts`, `src/auth-vault.ts`, `src/logger.ts`, `src/site/tickets.ts`
- `src/formatters/alramlah-studio.ts`, `src/core.ts`, `src/remote.ts`, `src/index.ts`, `src/playbook.ts`, `src/cli.ts`
- `tests/formatters/vendor-sync-v2.test.ts`, `tests/coordinator/owner-and-timeout.test.ts`, `tests/security/logger-and-readonly.test.ts`

---

## Summary

Upgrade `tfctours-mcp` to emit and push the unified `al-ramlah-vendor-sync/v2` B2B wholesale-net contract (`OD-07`) into Al Ramlah Travels (`POST /api/admin/vendor-sync`). Exported payloads preserve `upstreamSource` (`"local-db"` vs `"upsky"`) on packages so Al Ramlah's Vendor Sync Inbox flags resold UpSky inventory, preserve `0`/missing/`"On Request"` tiers strictly as `null` (`CONST-DOM-01`), normalize all TFC own (`tfc-own`) and unified (`mct`, `al-haider`) group tickets across `umrah`, `ksa_one_way`, `uae_one_way`, `gulf_other`, and `uk_other`, and introduce `tfc_push_alramlah` with Bearer token vaulting (`ALRAMLAH_SYNC_TOKEN`), stderr token/Bearer scrubbing (`CONST-SEC-02`), and a strict URL allowlist barring `tfctours.com` (`CONST-SEC-01`).

---

## Requirements & Acceptance Criteria (EARS)

**User stories**:
- As an **Al Ramlah Travels Operator**, I want to push TFC's live Umrah packages (with `upstreamSource` intact) and group air tickets (`tfc-own`, `mct`, `al-haider`) directly into Al Ramlah Travels' `/api/admin/vendor-sync` inbox using true wholesale net PKR while keeping client-facing `tfc_format_quote` 100% wholesale- and supplier-redacted.

**Acceptance criteria**:
- **AC-1**: When `buildAlRamlahVendorSyncV2` or `tfc_export_alramlah` formats Umrah packages, it shall output a Zod-validated `al-ramlah-vendor-sync/v2` payload with `vendor: "tfctours"`, deterministic `vendorExternalRef` (`tfc:<id>`) and `flightGroupKey`, preserved `upstreamSource` (`pkg.packageSource`, e.g. `"upsky"` vs `"local-db"`), stripped supplier branding in hotel names, and `trueNetPkr` (`<= 0` or `null` preserved as `null` per `CONST-DOM-01`).
- **AC-2**: When group tickets (`tfc-own`, `mct`, `al-haider`) are exported, `buildAlRamlahVendorSyncV2` and `resolveTicketRouteAndReturn` shall accurately detect one-way vs round-trip routes (including multi-leg `KSA ONEWAY` like `ISB-MCT-JED` and `ISB-ELQ`), map all 5 `category` values cleanly, preserve `upstreamSource`, and expose wholesale `trueNetPkr` (`adult`, `child`, `infant`).
- **AC-3**: When `loadAlRamlahSyncConfig` and `pushAlRamlahVendorSync` / `tfc_push_alramlah` execute, the system shall read `ALRAMLAH_SYNC_URL` (default `http://localhost:3000/api/admin/vendor-sync`) and `ALRAMLAH_SYNC_TOKEN` from `process.env` or `~/.tfctours-mcp/.env`, enforce the URL allowlist (`localhost`, `127.0.0.1`, or `https://alramlahtravels.com`, never `tfctours.com` per `CONST-SEC-01`), send `POST` with `Authorization: Bearer <token>`, and scrub `Bearer` / `ALRAMLAH_SYNC_TOKEN` values from logs (`CONST-SEC-02`).
- **AC-4**: All 27 empirical Umrah packages and 336 group tickets from TFC fixtures shall validate under `alRamlahVendorSyncPayloadV2Schema`, `RemoteCore` shall proxy `push_alramlah`, and `tfc_format_quote` shall remain 100% client-redacted (`CONST-SEC-03`).

---

## Feature Design & Value Sourcing

### API / MCP Tool Surface
| Tool / Function | Inputs (Zod) | Outputs | Guards |
| :--- | :--- | :--- | :--- |
| `tfc_export_alramlah` | `shapes.export_alramlah` | `AlRamlahVendorSyncPayloadV2` (`+ savedFilePath?`) | `CONST-SEC-04`, `CONST-DOM-01`, `OD-07` |
| `tfc_push_alramlah` | `shapes.push_alramlah` | `PushAlRamlahSyncResult` (or dry-run preview) | `CONST-SEC-01`, `CONST-SEC-02`, `OD-07` |

### Value Sourcing
| Surface / Field | Value Produced | Authoritative Source |
| :--- | :--- | :--- |
| `packages[].upstreamSource` | `"local-db"` / `"upsky"` | `GET /api/umrahpackages/` (`packageSource`) |
| `packages[].trueNetPkr` | `packageTotals.<tier> - incentive` (`<= 0` -> `null`) | `src/site/packages.ts` (`CONST-DOM-01`) |
| `tickets[].upstreamSource` | `"tfc-own"` / `"mct"` / `"al-haider"` | `GET /api/group-ticketing` & `GET /api/sector/getUnifiedGroups` |
| `tickets[].trueNetPkr` | `sellingAdultPriceB2B` / `sale_price` (`<= 0` -> `null`) | `src/site/tickets.ts` |

### Security & Redaction Check
- `CONST-SEC-01`: `src/site/` remains strictly read-only; `validateAlRamlahSyncUrl()` blocks `tfctours.com` and non-allowlisted hosts before `fetch()`.
- `CONST-SEC-02`: `ALRAMLAH_SYNC_TOKEN` and `Bearer` headers are read from `process.env` / `~/.tfctours-mcp/.env` and scrubbed in `src/logger.ts`.
- `CONST-SEC-03`: `tfc_format_quote` remains 100% wholesale- and supplier-redacted per `OD-07`.
- `CONST-SEC-04`: `alRamlahVendorSyncPayloadV2Schema` validates every v2 payload via Zod; `0` `any`, `@ts-ignore`, or stdout logs.

---

## Build Plan

- [x] **Milestone 1**: Upgrade aliases/IATA resolver (`aliases.ts`), sync config vault (`auth-vault.ts`), token/Bearer scrubbing (`logger.ts`), and multi-leg one-way ticket routing (`tickets.ts`) — satisfies **AC-2**, **AC-3**
- [x] **Milestone 2**: Implement `AlRamlahVendorSyncPayloadV2` Zod schemas, `buildAlRamlahVendorSyncV2`, URL allowlist + `pushAlRamlahVendorSync` (`alramlah-studio.ts`), and wire `tfc_export_alramlah` v2 + `tfc_push_alramlah` across `core.ts`, `remote.ts`, `index.ts`, `playbook.ts`, `cli.ts` — satisfies **AC-1**, **AC-2**, **AC-3**
- [x] **Milestone 3**: Add hermetic + empirical fixture tests (`vendor-sync-v2.test.ts`, `owner-and-timeout.test.ts`, `logger-and-readonly.test.ts`), ratify `OD-07`, and pass all 5 verification gates (`typecheck`, `lint`, `test`, `build`, `cdd:check`) — satisfies **AC-1**..**AC-4**

---

## Verification & Traceability Matrix

| Criterion | Constitutional Rule | Automated Test (`covers: AC-N`) | Gate |
| :--- | :--- | :--- | :--- |
| **AC-1** | `CONST-DOM-01`, `OD-07` | `tests/formatters/vendor-sync-v2.test.ts` | `npm test` + `npm run cdd:check` |
| **AC-2** | `CONST-SEC-04`, `OD-07` | `tests/formatters/vendor-sync-v2.test.ts` | `npm test` |
| **AC-3** | `CONST-SEC-01`, `CONST-SEC-02` | `tests/formatters/vendor-sync-v2.test.ts`, `tests/security/logger-and-readonly.test.ts` | `npm test` + `npm run lint` |
| **AC-4** | `CONST-SEC-03`, `CONST-SEC-05` | `tests/formatters/vendor-sync-v2.test.ts`, `tests/coordinator/owner-and-timeout.test.ts`, `tests/security/quote-redaction.test.ts` | `npm test` + `npm run build` |
