# `tfctours-mcp` — Evergreen Capability Atlas & Traceability Index

**Governance Anchors**: [`CONSTITUTION.md`](CONSTITUTION.md) · [`OWNER_DECISIONS.md`](OWNER_DECISIONS.md) · [`scope.md`](scope/scope.md) · [`_TEMPLATE.md`](specs/_TEMPLATE.md) · [`PROMPT_LEDGER.md`](journal/PROMPT_LEDGER.md) · [`test-preferences.json`](../test-preferences.json) · [`verify-cdd.mjs`](../scripts/verify-cdd.mjs)

> [!NOTE]
> Every relative path in this atlas resolves from `docs/` and maps each of `tfctours-mcp`'s 5 core capabilities to its governing specs, `CONST-*` invariants, `OD-*` owner decisions, runtime code, and verification suites.

---

## Capability Atlas (`1`–`5`)

### 1. CDD/SDD Governance, 11-Skill Pack & Verbatim Prompt Ledger
- **Scope**: Constitutional invariants, owner decision log (`OD-01`–`OD-07`), 9 `jsmastery-pro/skills` + `tfc-portal-dom` + `prompt-ledger`, append-only `PROMPT_LEDGER.md`, multi-harness MCP configs, and deterministic 8-gate `verify-cdd.mjs`.
- **Authoritative Paths**: [`CONSTITUTION.md`](CONSTITUTION.md) · [`OWNER_DECISIONS.md`](OWNER_DECISIONS.md) · [`journal/PROMPT_LEDGER.md`](journal/PROMPT_LEDGER.md) · [`../scripts/verify-cdd.mjs`](../scripts/verify-cdd.mjs) · [`../.agents/skills.json`](../.agents/skills.json)

### 2. Core MCP Server, Single-Owner Coordinator & 45s Timeout Shield
- **Scope**: Stdio MCP server (`16` `tfc_*` tools + `tfc://playbook`), `127.0.0.1:8790` owner/client port election (`X-Tfc-Token`), `patient()` 45s task handoff, stderr PII-redacted logger, and cross-platform Chrome CDP launcher (`:9336`) with FIFO page mutex and 0-tab recovery.
- **Authoritative Code Paths**: [`../src/index.ts`](../src/index.ts) · [`../src/core.ts`](../src/core.ts) · [`../src/server.ts`](../src/server.ts) · [`../src/remote.ts`](../src/remote.ts) · [`../src/patience.ts`](../src/patience.ts) · [`../src/chrome.ts`](../src/chrome.ts) · [`../src/logger.ts`](../src/logger.ts) · [`../src/platform.ts`](../src/platform.ts) · [`../src/playbook.ts`](../src/playbook.ts)
- **Verification Suites**: [`../tests/coordinator/owner-and-timeout.test.ts`](../tests/coordinator/owner-and-timeout.test.ts) · [`../tests/security/logger-and-readonly.test.ts`](../tests/security/logger-and-readonly.test.ts)
- **Governing Specs & Invariants**: [`0001`](specs/0001-stack-and-mcp-coordinator/index.md) · [`0008`](specs/0008-formatters-cli-and-certification/index.md) · `CONST-SEC-02`, `CONST-SEC-04`, `CONST-SEC-05` · `OD-05`, `OD-06`

### 3. Auth Vault, Read-Only Session Guard, Pacing & Live TFC Portal Discovery
- **Scope**: External `~/.tfctours-mcp/.env` vault (`TFC_EMAIL`/`TFC_PASSWORD`), manual login (`npm run login`), single-attempt auto-login with CAPTCHA/2FA abort, `4–8s` jittered `concurrency = 1` sequential pacing & persistent 60-minute `cooldown.json` circuit breaker (`CONST-SYNC-02`), read-only balance/session reader (`ensureAuthenticated()`), allowlisted `src/site/api.ts`, and passive DOM/XHR crawler (`npm run discover`).
- **Authoritative Code Paths**: [`../src/auth-vault.ts`](../src/auth-vault.ts) · [`../src/login.ts`](../src/login.ts) · [`../src/discover.ts`](../src/discover.ts) · [`../src/site/api.ts`](../src/site/api.ts) · [`../src/site/pacing.ts`](../src/site/pacing.ts) · [`../src/site/selectors.ts`](../src/site/selectors.ts) · [`../src/site/session.ts`](../src/site/session.ts)
- **Verification Suites**: [`../tests/security/auth-vault.test.ts`](../tests/security/auth-vault.test.ts) · [`../tests/security/logger-and-readonly.test.ts`](../tests/security/logger-and-readonly.test.ts) · [`../tests/pacing.test.ts`](../tests/pacing.test.ts)
- **Governing Specs & Invariants**: [`0002`](specs/0002-session-and-portal-discovery/index.md) · [`0012`](specs/0012-pacing-and-circuit-breaker/index.md) · `CONST-SEC-01`, `CONST-SEC-02`, `CONST-SEC-05`, `CONST-SYNC-02` · `OD-01`, `OD-02`

### 4. Umrah Packages, Group Tickets, Live Flights, Calculators & Read-Only Bookings
- **Scope**: `180s`-TTL cached extraction for `/api/umrahpackages/`, `/api/sector/getUnifiedGroups` + `/api/sector/getMargin`, live `/dashboard/flights` search, read-only Umrah & Tour Calculators (`/api/hotels/all`, `/api/ummrah-visa`, `/api/transport-route-rates`, `/api/tour-visa-rates`), DIY arbitrage (`tfc_package_vs_diy`), and read-only bookings (`tfc_bookings_list`).
- **Authoritative Code Paths**: [`../src/domain/aliases.ts`](../src/domain/aliases.ts) · [`../src/domain/pricing.ts`](../src/domain/pricing.ts) · [`../src/domain/ranking.ts`](../src/domain/ranking.ts) · [`../src/site/packages.ts`](../src/site/packages.ts) · [`../src/site/tickets.ts`](../src/site/tickets.ts) · [`../src/site/flights.ts`](../src/site/flights.ts) · [`../src/site/calculators.ts`](../src/site/calculators.ts) · [`../src/site/bookings.ts`](../src/site/bookings.ts)
- **Verification Suites**: [`../tests/domain/pricing-and-ranking.test.ts`](../tests/domain/pricing-and-ranking.test.ts) · [`../tests/domain/slice8-production-hardening.test.ts`](../tests/domain/slice8-production-hardening.test.ts) · [`../tests/security/logger-and-readonly.test.ts`](../tests/security/logger-and-readonly.test.ts)
- **Governing Specs & Invariants**: [`0003`](specs/0003-umrah-packages-search/index.md) · [`0004`](specs/0004-group-tickets-and-umrah-seats/index.md) · [`0005`](specs/0005-live-flight-search/index.md) · [`0006`](specs/0006-calculators-and-diy-arbitrage/index.md) · [`0007`](specs/0007-readonly-bookings-inspection/index.md) · [`0009`](specs/0009-production-hardening-and-query-parity/index.md) · `CONST-SEC-01`, `CONST-DOM-01`–`03` · `OD-03`, `OD-04`

### 5. Client-Safe Al Ramlah Formatters, Vendor Sync v2, CLI & Multi-Harness Wiring
- **Scope**: Wholesale-redacted Al Ramlah Travels WhatsApp quote formatter (`tfc_format_quote`, `CONST-SEC-03`), `al-ramlah-vendor-sync/v2` wholesale-net export & URL-allowlisted Bearer push (`tfc_export_alramlah`, `tfc_push_alramlah`, `OD-07`), terminal CLI (`npm run cli`), and portable `.mcp.json` / `.gemini/settings.json` / Antigravity plugin configs.
- **Authoritative Code Paths**: [`../src/formatters/whatsapp-quote.ts`](../src/formatters/whatsapp-quote.ts) · [`../src/formatters/alramlah-studio.ts`](../src/formatters/alramlah-studio.ts) · [`../src/auth-vault.ts`](../src/auth-vault.ts) · [`../src/cli.ts`](../src/cli.ts) · [`../.mcp.json`](../.mcp.json) · [`../.gemini/settings.json`](../.gemini/settings.json)
- **Verification Suites**: [`../tests/security/quote-redaction.test.ts`](../tests/security/quote-redaction.test.ts) · [`../tests/formatters/vendor-sync-v2.test.ts`](../tests/formatters/vendor-sync-v2.test.ts) · [`../tests/stage1-chrome158-and-sync-guards.test.ts`](../tests/stage1-chrome158-and-sync-guards.test.ts)
- **Governing Specs & Invariants**: [`0008`](specs/0008-formatters-cli-and-certification/index.md) · [`0010`](specs/0010-operational-polish-and-baseline-commit/index.md) · [`0011`](specs/0011-alramlah-vendor-sync-v2/index.md) · `CONST-SEC-01`..`03` · `OD-05`, `OD-07`
