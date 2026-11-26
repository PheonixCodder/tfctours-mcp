# 0002. Auth Vault, Read-Only Session Guard & Empirical Portal Discovery

**Date**: 2026-11-26
**Status**: Accepted
**Tier**: Beta
**Scope**: [scope.md](../../scope/scope.md) Feature #3
**Constitutional Invariants**: `CONST-SEC-01`, `CONST-SEC-02`, `CONST-SEC-04`, `CONST-SEC-05`, `CONST-CDD-01`
**Owned Paths (Touch Boundary)**:
- `src/auth-vault.ts`, `src/login.ts`, `src/discover.ts`
- `src/site/selectors.ts`, `src/site/session.ts`
- `tests/security/auth-vault.test.ts`, `tests/security/logger-and-readonly.test.ts`
- `.agents/skills/tfc-portal-dom/SKILL.md`

---

## Summary

Provide safe authentication and empirical portal discovery for `https://groups.tfctours.com`. Supports manual one-time login (`npm run login`) and optional external `~/.tfctours-mcp/.env` (`TFC_EMAIL` / `TFC_PASSWORD`) single-attempt auto-login (immediately aborting on CAPTCHA, 2FA, or errors), read-only session/balance checks, and a passive read-only crawler (`npm run discover`) that maps every non-Finance route, DOM selector, and JSON/XHR API endpoint before building Slices 2–7.

---

## Requirements & Acceptance Criteria (EARS)

**User stories**:
- As an **Al Ramlah Travels Operator**, I want `tfctours-mcp` to authenticate safely without exposing my password in Git or chat, and empirically map all non-Finance pages of `groups.tfctours.com` without ever clicking a booking or financial button.

**Acceptance criteria**:
- **AC-1**: When `~/.tfctours-mcp/.env` contains `TFC_EMAIL` and `TFC_PASSWORD`, `loadAutoLoginCredentials()` shall read them strictly from outside the repo without ever logging or returning secrets in status payloads.
- **AC-2**: When `ensureAuthenticated()` encounters `/auth/login` and local credentials exist, it shall perform at most one login attempt and immediately abort (falling back to manual `npm run login`) if any CAPTCHA, 2FA/OTP challenge, or login error appears.
- **AC-3**: When `npm run discover` runs against an authenticated session on `groups.tfctours.com`, it shall crawl all non-Finance navigation routes (Dashboard, Flight Search, Flight Bookings, Group Tickets, Umrah Seats, Umrah Packages, Umrah Bookings, Umrah Calculator, Tour Calculator, Calculator Bookings/Queries), capture scrubbed DOM snapshots and XHR/JSON API responses to `tests/fixtures/tfc/raw/` (gitignored), and never visit `/finance` or trigger any mutation.
- **AC-4**: Static security tests shall assert that `src/` contains zero forbidden booking/hold/confirm/cancel/finance mutation clicks (`CONST-SEC-01`).

---

## Feature Design & Value Sourcing

### API / MCP Tool Surface
| Script / Module | Inputs | Outputs | Errors / Guards |
| :--- | :--- | :--- | :--- |
| `npm run login` | Dedicated Chrome `:9336` | Opens `https://groups.tfctours.com/auth/login` | `CONST-SEC-02` |
| `npm run discover` | Authenticated CDP session | Scrubbed `tests/fixtures/tfc/raw/discovery-report.json` + HTML/XHR captures | `CONST-SEC-01`, `CONST-SEC-02` |
| `getTfcSessionState()` | `{ detailed?: boolean }` | `{ url, signedIn, balanceText, balancePkr, hasAutoLoginVault, hint }` | `CONST-SEC-01` |

### Value Sourcing
| Surface / Field | Value Produced | Authoritative Source |
| :--- | :--- | :--- |
| `auth.credentials` | `TFC_EMAIL`, `TFC_PASSWORD` | `~/.tfctours-mcp/.env` (`src/auth-vault.ts`) |
| `session.signedIn` | Boolean | URL not matching `/auth/login` + dashboard shell presence (`src/site/session.ts`) |
| `session.balanceText` | e.g. `"Dr 0.00 PKR"` | Topbar balance badge (`src/site/session.ts`) |

### Security & Redaction Check
- Enforces `CONST-SEC-01` (hard-ban on `Finance` and all mutating actions during discovery and runtime) and `CONST-SEC-02` (all raw discovery captures live in gitignored `tests/fixtures/tfc/raw/` and are scrubbed of cookies, tokens, emails, and passwords).

---

## Build Plan

- [x] **Milestone 1**: Implement `src/auth-vault.ts`, `src/login.ts`, `src/site/selectors.ts`, `src/site/session.ts`, `src/discover.ts` — satisfies **AC-1**, **AC-2**, **AC-3**
- [x] **Milestone 2**: Add `tests/security/auth-vault.test.ts` and `CONST-SEC-01` read-only guard tests — satisfies **AC-1**, **AC-4**
- [x] **Milestone 3**: Run live `npm run login` + `npm run discover` against `groups.tfctours.com` and populate `.agents/skills/tfc-portal-dom/SKILL.md` — satisfies **AC-3**

---

## Verification & Traceability Matrix

| Criterion | Constitutional Rule | Automated Test (`covers: AC-N`) | Gate |
| :--- | :--- | :--- | :--- |
| **AC-1** | `CONST-SEC-02` | `tests/security/auth-vault.test.ts` | `npm test` |
| **AC-2** | `CONST-SEC-02` | `src/site/session.ts` + live login check | `npm run typecheck` |
| **AC-3** | `CONST-SEC-01`, `CONST-SEC-02` | `npm run discover` live verification | Live CDP |
| **AC-4** | `CONST-SEC-01` | `tests/security/logger-and-readonly.test.ts` | `npm test` + `npm run cdd:check` |
