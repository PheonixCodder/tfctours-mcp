# 0001. Stack, Single-Owner Coordinator & MCP Timeout Shield

**Date**: 2026-11-26
**Status**: Accepted
**Tier**: Beta
**Scope**: [scope.md](../../scope/scope.md) Feature #2
**Constitutional Invariants**: `CONST-SEC-02`, `CONST-SEC-04`, `CONST-SEC-05`, `CONST-CDD-01`
**Owned Paths (Touch Boundary)**:
- `package.json`, `tsconfig.json`, `eslint.config.mjs`, `vitest.config.ts`
- `src/platform.ts`, `src/logger.ts`, `src/chrome.ts`, `src/patience.ts`, `src/server.ts`, `src/remote.ts`, `src/playbook.ts`, `src/core.ts`, `src/index.ts`
- `tests/coordinator/owner-and-timeout.test.ts`, `tests/security/logger-and-readonly.test.ts`

---

## Summary

Stand up the strict TypeScript 5 ESM runtime for `tfctours-mcp` with a non-colliding single-owner localhost coordinator (`127.0.0.1:8790` + `X-Tfc-Token`), a dedicated Chrome CDP connector (`127.0.0.1:9336` + FIFO page mutex + 0-tab `/json/new` auto-recovery), a PII-redacting stderr-only logger, and a 45-second `patient()` timeout shield exposing `tfc_status`, `tfc_wait`, and `tfc://playbook`.

---

## Requirements & Acceptance Criteria (EARS)

**User stories**:
- As an **Al Ramlah Travels AI Agent / Operator**, I want multiple concurrent MCP clients to safely share one Chrome session on `groups.tfctours.com` without port collisions, timeouts, or stdout corruption.

**Acceptance criteria**:
- **AC-1**: When the first `tfctours-mcp` process starts, the coordinator shall bind strictly to `127.0.0.1:8790`, write a random hex token to `~/.tfctours-mcp/token` (`0600`), reject requests with invalid `Host` headers (`403`) or missing/mismatched `X-Tfc-Token` (`401`), and elect sibling processes as `RemoteCore` `"client"` proxies.
- **AC-2**: When an MCP tool call runs longer than `PATIENCE_MS` (default `45_000` ms), `patient()` shall return `{ still_working: true, task_id }` before MCP client timeouts while continuing execution in the background, and `tfc_wait` shall collect the completed result.
- **AC-3**: When Chrome CDP (`:9336`) has zero open tabs, `getTfcPage()` shall auto-recover via `/json/new` instead of hanging, and all page operations shall execute sequentially through a FIFO mutex.
- **AC-4**: When logging diagnostics, `src/logger.ts` shall emit exclusively to `process.stderr` (never `process.stdout`) and scrub passwords, emails, phone numbers, cookies, and auth tokens.

---

## Feature Design & Value Sourcing

### API / MCP Tool Surface
| Tool / Resource | Inputs (Zod) | Outputs | Errors / Guards |
| :--- | :--- | :--- | :--- |
| `tfc_status` | `{ detailed?: boolean }` | Session state, balance, coordinator role, playbook hint | `CONST-SEC-01`, `CONST-SEC-04` |
| `tfc_wait` | `{ task_ids?: string[], timeout_seconds?: number }` | `{ finished, tasks }` | `CONST-SEC-04` |
| `tfc://playbook` | Resource URI | Operational guidance markdown | `CONST-SEC-01` |

### Value Sourcing
| Surface / Field | Value Produced | Authoritative Source |
| :--- | :--- | :--- |
| `coordinator.port` | `8790` (or `TFC_MCP_PORT`) | `CONST-SEC-05` (`src/server.ts`) |
| `cdp.port` | `9336` (or `TFC_MCP_CDP_PORT`) | `CONST-SEC-05` (`src/chrome.ts`) |
| `task.task_id` | `task-<8-hex>` | `src/patience.ts` |

### Security & Redaction Check
- Enforces `CONST-SEC-02` (token `0600` outside Git, stderr PII redaction), `CONST-SEC-04` (100% Zod validation, strict TS, clean stdout), and `CONST-SEC-05` (non-colliding `:8790` / `:9336`).

---

## Build Plan

- [x] **Milestone 1**: Configure strict TypeScript ESM, ESLint, and Vitest — satisfies **AC-4**
- [x] **Milestone 2**: Implement `platform.ts`, `logger.ts`, `chrome.ts`, `patience.ts`, `server.ts`, `remote.ts`, `playbook.ts`, `core.ts`, `index.ts` — satisfies **AC-1**, **AC-2**, **AC-3**, **AC-4**
- [x] **Milestone 3**: Lock with hermetic coordinator & security tests — satisfies **AC-1**..**AC-4**

---

## Verification & Traceability Matrix

| Criterion | Constitutional Rule | Automated Test (`covers: AC-N`) | Gate |
| :--- | :--- | :--- | :--- |
| **AC-1** | `CONST-SEC-05` | `tests/coordinator/owner-and-timeout.test.ts` | `npm test` + `npm run cdd:check` |
| **AC-2** | `CONST-SEC-04` | `tests/coordinator/owner-and-timeout.test.ts` | `npm test` |
| **AC-3** | `CONST-SEC-05` | `src/chrome.ts` + live CDP check | `npm run typecheck` |
| **AC-4** | `CONST-SEC-02`, `CONST-SEC-04` | `tests/security/logger-and-readonly.test.ts` | `npm test` + `npm run lint` |
