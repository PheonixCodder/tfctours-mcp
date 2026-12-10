# `tfctours-mcp` — Constitutional Invariants & Non-Negotiable Ground Truth

**Version**: `1.2.0`
**Owner Decisions Baseline**: [`OWNER_DECISIONS.md`](OWNER_DECISIONS.md) (`OD-01`–`OD-07`, plus `Al Ramlah Spec 0044` / `OD-13` anti-burst pacing)
**Enforcement Gate**: `node scripts/verify-cdd.mjs` (`npm run cdd:check`)

> [!IMPORTANT]
> **Constitutional Supremacy**: No specification (`0001+`), `/develop` build task, `/check` verification, or refactor may violate any invariant in this registry unless explicitly amended by a ratified Owner Decision (`OD-*`) and reconciled across code, tests, and `npm run cdd:check`. Every spec MUST cite its applicable `CONST-*` IDs in its header and trace them into `AC-N` acceptance criteria and automated tests.

---

## 1. Security, Safety & Isolation Invariants (`CONST-SEC-01`..`CONST-SEC-05`)

| ID | Rule | Enforced Invariants & Authoritative Anchors |
| :--- | :--- | :--- |
| **`CONST-SEC-01`** | **Zero Booking & Zero Financial Mutation Hard-Ban (`OD-02`, `OD-07`)** | Runtime code in `src/` MUST NEVER click, submit, or invoke `Book`, `Book Now`, `Hold`, `Confirm`, `Cancel`, `Pay`, `Save Query`, `Create Booking`, or any `Finance` mutation endpoints on `groups.tfctours.com` (`src/site/` has zero mutating HTTP methods). Outbound `POST` pushes from `pushAlRamlahVendorSync()` in `src/formatters/alramlah-studio.ts` are strictly URL-allowlisted to `http://localhost:*`, `http://127.0.0.1:*`, or `https://alramlahtravels.com/*` and hard-block `tfctours.com`. Enforced by static source assertions in `tests/security/logger-and-readonly.test.ts`. |
| **`CONST-SEC-02`** | **Zero Credential, Cookie, or Token Leakage (`OD-01`, `OD-07`)** | `TFC_EMAIL`, `TFC_PASSWORD`, `ALRAMLAH_SYNC_TOKEN`, 2FA/OTP codes, cookies, session tokens, and `~/.tfctours-mcp/token` MUST live strictly outside Git (`~/.tfctours-mcp/.env` or `process.env`). `src/logger.ts` and `src/discover.ts` scrub credentials, cookies, emails, phone numbers, `Bearer` headers, and authorization/session tokens before writing stderr logs or saving test fixtures. If CAPTCHA, 2FA, or login errors appear, auto-login aborts immediately without retrying. |
| **`CONST-SEC-03`** | **Client-Facing Wholesale & Supplier Redaction (`OD-05`, `OD-07`)** | Client-facing quote formatters (`tfc_format_quote` and v1 `buildAlRamlahStudioExport`) MUST strip `100%` of TFC wholesale net rates (`tfcNetPkr`), commissions/markups, and `tfctours.com` / `The Flight Centre` supplier identifiers, emitting only retail PKR figures and Al Ramlah Travels branding (`+92 327 4029701`). Per `OD-07`, authenticated agency-internal B2B sync tools (`tfc_export_alramlah` v2 & `tfc_push_alramlah`) emit `al-ramlah-vendor-sync/v2` `trueNetPkr` (`packages[]` + `tickets[]`) exclusively for Al Ramlah Travels' admin-gated `/api/admin/vendor-sync`. |
| **`CONST-SEC-04`** | **100% Entrypoint & Parser Zod Validation + Strict TS (`OD-06`)** | Every MCP tool input, HTTP coordinator request, and parsed portal/XHR record validates via `zod` schemas. Source and test files MUST contain `0` `any`, `@ts-ignore`, `@ts-expect-error`, or `eslint-disable`, and runtime modules MUST never write non-JSON-RPC text to `process.stdout`. |
| **`CONST-SEC-05`** | **Non-Colliding Localhost Single-Owner Lock (`OD-05`)** | Coordinator binds strictly to `127.0.0.1:8790` (`TFC_MCP_PORT`) enforcing `Host` header allowlisting (`127.0.0.1:8790`, `localhost:8790`) and constant-time `X-Tfc-Token` validation (`~/.tfctours-mcp/token`, `0600`). Dedicated Chrome uses `~/.tfctours-mcp/chrome-profile` on CDP `127.0.0.1:9336` (`TFC_MCP_CDP_PORT`), preventing collisions with `flow-mcp` (`:8787`/`:9333`), `upsky-mcp` (`:8788`/`:9334`), and `saer-mcp` (`:8789`/`:9335`). |

---

## 2. Domain & Commercial Invariants (`CONST-DOM-01`..`CONST-DOM-03`)

| ID | Rule | Enforced Invariants & Authoritative Anchors |
| :--- | :--- | :--- |
| **`CONST-DOM-01`** | **True-Net Normalization & `"On Request"` Integrity (`OD-04`)** | Normalize true `tfcNetPkr` (stripping any empirically discovered portal markup/commission) and apply Al Ramlah `markupPkr` / `markupPercent` cleanly on top of `tfcNetPkr`. Any `0`, `null`, missing room tier, or `"On Request"` rate MUST remain `null` (`"On Request"`), NEVER `0 + markupPkr`. |
| **`CONST-DOM-02`** | **Haramain Family, Bed & Seat Math (`OD-04`)** | `billableSeats = Adults (12+) + Children (2–11)`. `Infants (<2)` consume `0` flight seats and `0` hotel beds while adding infant fare when quoted (or `null` when TBC/on request). Seat capacity filters enforce `seatsAvailable >= billableSeats`. |
| **`CONST-DOM-03`** | **Empirical Provenance & Explicit Cache Freshness** | Every search and comparison output MUST include `fetchedAtPkt` (`Asia/Karachi`), `cacheHit`, `cacheAgeSeconds` (default `180s` TTL, bypassable with `refresh: true`), and `sourceUrl`. Missing optional fields return `null` rather than fabricated defaults. |

---

## 3. Context & Spec-Driven Governance Invariants (`CONST-CDD-01`)

| ID | Rule | Enforced Invariants & Authoritative Anchors |
| :--- | :--- | :--- |
| **`CONST-CDD-01`** | **Verbatim Prompt, Decision & Task Ledger Supremacy (`OD-06`)** | Every user prompt from `P-001` onward, every ratified `OD-*` decision, every `Spec NNNN`, and every slice/task outcome MUST be recorded in [`journal/PROMPT_LEDGER.md`](journal/PROMPT_LEDGER.md) and linked to its session entry in `docs/journal/sessions/`. Enforced deterministically by Gate 8 of `scripts/verify-cdd.mjs` (`npm run cdd:check`). |

---

## 4. Anti-Burst Pacing & Circuit-Breaker Invariants (`CONST-SYNC-02`)

| ID | Rule | Enforced Invariants & Authoritative Anchors |
| :--- | :--- | :--- |
| **`CONST-SYNC-02`** | **Single-Concurrency Human Jitter, Sequential Execution & 60-Minute Cooldown (`Spec 0044` / `OD-13`)** | All `groups.tfctours.com` API calls (`tfcApiGetJson`) MUST execute sequentially at `concurrency = 1` with zero `Promise.all` API bursts (`src/site/tickets.ts`, `calculators.ts`, `bookings.ts`, `packages.ts`, `session.ts`) and enforce `4,000–8,000ms` randomized human jitter via `waitForTfcPacingSlot()` (`src/site/pacing.ts`; `0ms` default under `VITEST`/`NODE_ENV=test` unless testing pacing). HTTP `429`, `403`, `502`, `503`, `504`, or CAPTCHA/2FA challenges (`TFC_SELECTORS.login.captchaOr2fa`) MUST execute `0` retries, persist a 60-minute `cooldown.json` under `HOME_DIR`, and throw `TfcCooldownError` (`status: number | "challenge"`). |
