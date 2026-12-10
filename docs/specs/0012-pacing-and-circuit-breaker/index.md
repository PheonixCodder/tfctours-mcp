# 0012. Anti-Burst Pacing, 60-Minute Circuit Breaker & Sequential API Execution

**Date**: 2026-12-08
**Status**: Accepted
**Tier**: Beta
**Scope**: [scope.md](../../scope/scope.md) Feature #13 (Slice 11)
**Constitutional Invariants**: `CONST-SEC-01`, `CONST-SEC-02`, `CONST-SEC-04`, `CONST-SYNC-02`, `CONST-CDD-01`
**Ratified Decisions**: `OD-01`, `OD-07`, `Al Ramlah Spec 0044 / OD-13`
**Owned Paths (Touch Boundary)**:
- `src/site/pacing.ts`, `src/site/api.ts`, `src/site/session.ts`, `src/site/tickets.ts`, `src/site/calculators.ts`, `src/site/bookings.ts`, `src/site/packages.ts`, `src/site/flights.ts`
- `tests/pacing.test.ts`

---

## Summary

Hardens `tfctours-mcp` to satisfy Al Ramlah `Spec 0044` (`CONST-SYNC-02` / `OD-13`) with strict `concurrency = 1` human-jittered pacing (`4,000–8,000ms` between consecutive `tfcApiGetJson` requests), sequential `await` execution eliminating all `Promise.all` API bursts, and a persistent 60-minute anti-ban circuit breaker (`~/.tfctours-mcp/cooldown.json`) tripping with `0` retries on HTTP `429`/`403`/`502`/`503`/`504` or CAPTCHA/2FA challenges.

---

## Requirements & Acceptance Criteria (EARS)

**User stories**:
- As an **Al Ramlah Travels Operator**, I want `tfctours-mcp` to pace every TFC API call sequentially with randomized human jitter and halt immediately for 60 minutes on rate limits or CAPTCHA/2FA challenges so our TFC agent account never suffers automated-burst lockouts.

**Acceptance criteria**:
- **AC-1 (`4–8s` Jitter & `concurrency = 1` Pacing)**: `src/site/pacing.ts` shall export `TfcCooldownError`, `assertTfcCircuitClosed`, `tripTfcCircuitBreaker`, `waitForTfcPacingSlot`, and `readTfcCooldownState`, persisting state in `join(HOME_DIR, "cooldown.json")` and enforcing `4,000..8,000ms` randomized jitter between consecutive `tfcApiGetJson` calls (`0ms` default under `VITEST` / `NODE_ENV === "test"` unless explicitly testing pacing).
- **AC-2 (Zero-Retry 60-Minute Circuit Breaker & `getTfcSessionState` Exposure)**: `tfcApiGetJson` (`src/site/api.ts`) shall call `assertTfcCircuitClosed` before acquiring/running browser work and inside `withBrowserPageLock`, call `await waitForTfcPacingSlot()` right before `executeBrowserGet`, preserve single `401` session refresh, and immediately trip a 60-minute `cooldown.json` + throw `TfcCooldownError` with `0` retries on HTTP `429`, `403`, `502`, `503`, or `504`. `src/site/session.ts` shall trip `status: "challenge"` when `TFC_SELECTORS.login.captchaOr2fa` is detected and expose `cooldown: readTfcCooldownState()` on `getTfcSessionState`.
- **AC-3 (Eliminate All `Promise.all` API Bursts)**: `fetchRawGroupTickets` (`src/site/tickets.ts`), `fetchCalculatorCatalogs` & `comparePackageVsDiy` (`src/site/calculators.ts`), `listReadOnlyBookings` (`src/site/bookings.ts`), `getInventorySummary` (`src/site/packages.ts`), and `getTfcSessionState` (`src/site/session.ts`) shall execute API requests strictly sequentially via `await` with `0` `Promise.all` bursts and rethrow `TfcCooldownError` without swallowing it.
- **AC-4 (Hermetic Verification)**: `tests/pacing.test.ts` shall verify 4–8s jitter spacing, 60-minute circuit breaker trips on HTTP `429`/`503` and `"challenge"`, `getTfcSessionState.cooldown` exposure, and sequential `concurrency = 1` order across multi-endpoint fetches hermetically with `0` live network calls or Chrome launches.

---

## Decision & Implementation Skills

**Chosen option**: Option 1 — `src/site/pacing.ts` + `tfcApiGetJson` circuit guard + strict sequential `await` conversion (`CONST-SYNC-02` / `OD-13`).

**Implementation skills**: `architect` · `develop` · `test` · `sync` · `prompt-ledger`

---

## Feature Design & Value Sourcing

### API / MCP Tool Surface
| Tool / Module | Inputs (Zod) | Outputs | Errors / Guards |
| :--- | :--- | :--- | :--- |
| `src/site/pacing.ts` | `TfcPacingOptions`, `cooldownFilePath` | `TfcCooldownState \| null`, waited `ms` | `TfcCooldownError` on open 60m circuit |
| `src/site/api.ts` | `apiPath`, `TfcApiGetOptions` | Parsed JSON `<T>` | `CONST-SEC-01` allowlist + `429/403/5xx` zero-retry breaker |
| `tfc_status` | `{ detailed?: boolean }` | `TfcSessionState` (`+ cooldown`) | Returns cached `cooldown` without launching Chrome when open |

### Value Sourcing
| Surface / Field | Value Produced | Authoritative Source |
| :--- | :--- | :--- |
| `cooldown.json` | Persisted `status`, `reason`, `trippedAtIso`, `cooldownUntilIso` | `join(HOME_DIR, "cooldown.json")` via `src/site/pacing.ts` |
| `TfcSessionState.cooldown` | `{ active, status, reason, trippedAtIso, cooldownUntilIso, remainingSeconds } \| null` | `readTfcCooldownState()` |
| Pacing Interval | `4_000..8_000ms` (`0ms` under test env unless pacing test) | `waitForTfcPacingSlot()` |

### Security & Redaction Check
- Confirm `CONST-SEC-01` (zero mutating HTTP methods in `src/site/`), `CONST-SEC-02` (`redactSecrets` applied to `cooldown.json` reasons and stderr logs), `CONST-SEC-04` (100% Zod + strict TS, zero `any`/`@ts-ignore`/`eslint-disable`, zero `console.log`), and `CONST-SYNC-02` (zero `Promise.all` bursts and zero retries on `429/403/5xx/CAPTCHA/2FA`).

---

## Build Plan

- [x] **Milestone 1**: Implement `src/site/pacing.ts` (`TfcCooldownError`, persistent 60-minute `cooldown.json`, 4–8s jitter slot reservation) — satisfies **AC-1**
- [x] **Milestone 2**: Wire pacing and circuit breaking into `src/site/api.ts`, `session.ts`, and `flights.ts`, and convert all `Promise.all` API bursts in `tickets.ts`, `calculators.ts`, `bookings.ts`, `packages.ts`, and `session.ts` to sequential `await`s — satisfies **AC-2**, **AC-3**
- [x] **Milestone 3**: Lock behavior in hermetic `tests/pacing.test.ts` and reconcile CDD/SDD governance — satisfies **AC-4**

---

## Verification & Traceability Matrix

| Criterion | Constitutional Rule | Automated Test (`covers: AC-N`) | Gate |
| :--- | :--- | :--- | :--- |
| **AC-1**..**AC-4** | `CONST-SYNC-02`, `CONST-SEC-01`, `CONST-SEC-02`, `CONST-SEC-04`, `CONST-CDD-01` | `tests/pacing.test.ts` + `tests/security/logger-and-readonly.test.ts` | `npm run typecheck && npm run lint && npm test && npm run build && npm run cdd:check` |
