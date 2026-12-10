# Scope: tfctours-mcp

A local TypeScript MCP server and CLI for Al Ramlah Travels that drives **The Flight Centre Travel & Tours B2B Agent Portal** (`https://groups.tfctours.com`) in an isolated Chrome CDP session (`:9336`) to search, compare, calculate, and format Full Umrah Packages, Group Tickets & Umrah Seats, Live Flights (LCC/GDS/NDC), Umrah/Tour Calculators, and read-only Bookings/Queries with full CDD + SDD traceability.

**Build approach:** Tracer Bullet (vertical slices built end to end through Playwright CDP / empirical DOM+XHR fixtures, Zod domain math, MCP tools, and Vitest verification).
**Workflow:** Beta (`/architect` -> `/develop` -> `/check verify` -> `/test` -> `/sync`, gated by `npm run cdd:check`).

## At a glance

| # | Feature | Phase | Status |
| --- | --- | --- | --- |
| 1 | CDD/SDD governance, 11 skills & verbatim prompt ledger | Foundation | done |
| 2 | Stack, single-owner coordinator & MCP timeout shield | Foundation | done |
| 3 | Auth vault, read-only session guard & empirical TFC portal discovery | Slice 1 | done |
| 4 | Full Umrah Packages search, deep filters, true-net & family math | Slice 2 | done |
| 5 | Group Tickets & Umrah Seats (all 6 Destination Group categories) | Slice 3 | done |
| 6 | Live Flight Search (LCC, GDS & NDC) | Slice 4 | done |
| 7 | Read-only Umrah & Tour Calculators + DIY arbitrage comparison | Slice 5 | done |
| 8 | Read-only Bookings & Queries inspection | Slice 6 | done |
| 9 | Al Ramlah WhatsApp & Studio formatters, CLI, wiring & certification | Slice 7 | done |
| 10 | Production hardening, TFC own groups merge, smart calculator & query parity | Slice 8 | done |
| 11 | Operational polish, Special Deals, Studio file export, full playbook & baseline commit | Slice 9 | done |
| 12 | Al Ramlah Vendor Sync v2 (`packages[]` + `tickets[]`) & `tfc_push_alramlah` | Slice 10 | done |
| 13 | Anti-burst pacing, 60-minute circuit breaker & sequential API execution | Slice 11 | done |

## Foundations

### 1. CDD/SDD governance, 11 skills & verbatim prompt ledger · done

Bootstrap `AGENTS.md`, `CLAUDE.md`, `PRODUCT.md`, `CONSTITUTION.md`, `OWNER_DECISIONS.md`, `INDEX.md`, `PROMPT_LEDGER.md`, the 9 `jsmastery-pro/skills` + 2 domain skills (`tfc-portal-dom`, `prompt-ledger`), multi-harness MCP configs, and the 8-gate `scripts/verify-cdd.mjs` verifier.

### 2. Stack, single-owner coordinator & MCP timeout shield · done

Stand up the TypeScript ESM package, cross-platform Chrome CDP launcher (`:9336`) with FIFO page mutex and 0-tab recovery, single-owner localhost coordinator (`127.0.0.1:8790` + `X-Tfc-Token`), `RemoteCore` sibling proxy, PII-redacting stderr logger, and 45s `patient()` timeout shield (`tfc_status`, `tfc_wait`, `tfc://playbook`).
spec [0001](docs/specs/0001-stack-and-mcp-coordinator/index.md) · code in `src/index.ts`, `src/server.ts`, `src/chrome.ts`, `src/patience.ts`

## Slice 1: Auth vault, read-only session guard & empirical TFC portal discovery

### 3. Auth vault, read-only session guard & empirical TFC portal discovery · done

Implement `~/.tfctours-mcp/.env` auto-login vault (`src/auth-vault.ts`), manual login (`npm run login`), read-only session & balance checker (`src/site/session.ts`), `CONST-SEC-01` read-only guard, and `npm run discover` capturing live scrubbed DOM & XHR/JSON payloads across 23 routes and 31 TFC API endpoints.
spec [0002](docs/specs/0002-session-and-portal-discovery/index.md) · code in `src/auth-vault.ts`, `src/login.ts`, `src/discover.ts`, `src/site/session.ts`, `src/site/selectors.ts`

## Slice 2: Full Umrah Packages search, deep filters, true-net & family math

### 4. Full Umrah Packages search, deep filters, true-net & family math · done

Extract, cache (`180s` TTL), filter, normalize, and rank Full Umrah Packages (`tfc_packages_search`, `tfc_packages_compare`, `tfc_package_details`, `tfc_inventory_summary`) from `GET /api/umrahpackages/` with Haramain family math and near-miss diagnostics.
spec [0003](docs/specs/0003-umrah-packages-search/index.md) · code in `src/site/api.ts`, `src/site/packages.ts`, `src/domain/aliases.ts`, `src/domain/pricing.ts`, `src/domain/ranking.ts`

## Slice 3: Group Tickets & Umrah Seats (all 6 Destination Group categories)

### 5. Group Tickets & Umrah Seats (all 6 Destination Group categories) · done

Extract and filter Group Tickets and Umrah Seats across all categories (`ALL`, `UMRAH`, `KSA`, `UAE`, `KUWAIT`, `OMAN`, `BAHRAIN`) from `GET /api/sector/getUnifiedGroups` + `GET /api/sector/getMargin` via `tfc_group_tickets_search`.
spec [0004](docs/specs/0004-group-tickets-and-umrah-seats/index.md) · code in `src/site/tickets.ts`

## Slice 4: Live Flight Search (LCC, GDS & NDC)

### 6. Live Flight Search (LCC, GDS & NDC) · done

Automate strictly read-only `Flight Search` (`One Way`, `Round Trip`, direct-only, cabin, pax) on `/dashboard/flights` via `tfc_flights_search`.
spec [0005](docs/specs/0005-live-flight-search/index.md) · code in `src/site/flights.ts`

## Slice 5: Read-only Umrah & Tour Calculators + DIY arbitrage comparison

### 7. Read-only Umrah & Tour Calculators + DIY arbitrage comparison · done

Compute custom Umrah land cost (`tfc_umrah_calculator`), tour package cost (`tfc_tour_calculator`), and Full Package vs DIY arbitrage (`tfc_package_vs_diy`) from live TFC rate tables (`/api/hotels/all`, `/api/ummrah-visa`, `/api/transport-route-rates`, `/api/tour-visa-rates`) with zero portal mutation.
spec [0006](docs/specs/0006-calculators-and-diy-arbitrage/index.md) · code in `src/site/calculators.ts`

## Slice 6: Read-only Bookings & Queries inspection

### 8. Read-only Bookings & Queries inspection · done

Provide strictly read-only inspection of Flight Bookings, Group Ticket Bookings, Umrah Bookings, and Calculator Bookings/Queries via `tfc_bookings_list`.
spec [0007](docs/specs/0007-readonly-bookings-inspection/index.md) · code in `src/site/bookings.ts`

## Slice 7: Al Ramlah WhatsApp & Studio formatters, CLI, wiring & certification

### 9. Al Ramlah WhatsApp & Studio formatters, CLI, wiring & certification · done

Deliver wholesale-redacted WhatsApp quotes (`tfc_format_quote`, `CONST-SEC-03`), `al-ramlah-studio/v1` JSON export (`tfc_export_alramlah`), terminal CLI (`npm run cli`), full 14-tool MCP wiring, Vitest + live certification, and `walkthrough.md`.
spec [0008](docs/specs/0008-formatters-cli-and-certification/index.md) · code in `src/formatters/whatsapp-quote.ts`, `src/formatters/alramlah-studio.ts`, `src/cli.ts`, `src/core.ts`, `src/remote.ts`, `src/index.ts`

## Slice 8: Production hardening, TFC own groups merge, smart calculator & query parity

### 10. Production hardening, TFC own groups merge, smart calculator & query parity · done

Merge TFC's 21 own Umrah group blocks (`GET /api/group-ticketing` with B2B Adult/Child/Infant fares) into `tfc_group_tickets_search`, fix `tfc_umrah_calculator` `roomMode` (`sharing` vs `separate`), add 15th tool `tfc_calculator_catalog`, add 401 `frontend_token` auto-recovery, upgrade `tfc_status` to live API-backed balance/counts/margin, add full query intelligence + mixed-room allocations to `tfc_packages_search`, add Group Ticket WhatsApp quotes to `tfc_format_quote`, and bring CLI + static `CONST-SEC-01` tests to full parity.
spec [0009](docs/specs/0009-production-hardening-and-query-parity/index.md) · code in `src/site/api.ts`, `src/site/session.ts`, `src/site/tickets.ts`, `src/site/packages.ts`, `src/site/calculators.ts`, `src/domain/pricing.ts`, `src/domain/ranking.ts`, `src/formatters/whatsapp-quote.ts`, `src/cli.ts`

## Slice 9: Operational polish, Special Deals, Studio file export, full playbook & baseline commit

### 11. Operational polish, Special Deals, Studio file export, full playbook & baseline commit · done

Expand `tfc://playbook` across all 15 MCP tools, preserve `\n\n` paragraph breaks in WhatsApp quotes, surface live `specialOffers` in `tfc_inventory_summary`, add `saveToFile` disk export to `tfc_export_alramlah`, and create the clean initial Git baseline commit.
spec [0010](docs/specs/0010-operational-polish-and-baseline-commit/index.md) · code in `src/playbook.ts`, `src/formatters/whatsapp-quote.ts`, `src/site/packages.ts`, `src/core.ts`

## Slice 10: Al Ramlah Vendor Sync v2 & Direct Push

### 12. Al Ramlah Vendor Sync v2 (`packages[]` + `tickets[]`) & `tfc_push_alramlah` · done

Ratify `OD-07`, upgrade `tfc_export_alramlah` to emit `al-ramlah-vendor-sync/v2` (`packages[]` preserving `upstreamSource` + optional `tickets[]` across `tfc-own`/`mct`/`al-haider` with true wholesale `trueNetPkr`), add `tfc_push_alramlah` pushing via `ALRAMLAH_SYNC_TOKEN` to URL-allowlisted `/api/admin/vendor-sync`, scrub sync tokens/Bearer headers in `src/logger.ts`, and lock with hermetic + empirical fixture tests.
spec [0011](docs/specs/0011-alramlah-vendor-sync-v2/index.md) · code in `src/formatters/alramlah-studio.ts`, `src/auth-vault.ts`, `src/logger.ts`, `src/domain/aliases.ts`, `src/site/tickets.ts`, `src/core.ts`, `src/remote.ts`, `src/index.ts`

## Slice 11: Anti-burst pacing, 60-minute circuit breaker & sequential API execution

### 13. Anti-burst pacing, 60-minute circuit breaker & sequential API execution · done

Harden `tfctours-mcp` for `Spec 0044` (`CONST-SYNC-02` / `OD-13`) via `src/site/pacing.ts` (`concurrency = 1`, `4–8s` randomized human jitter between consecutive `tfcApiGetJson` calls, persistent 60-minute `~/.tfctours-mcp/cooldown.json` circuit breaker with `0` retries on `429/403/502/503/504` or CAPTCHA/2FA challenges), expose `cooldown` on `getTfcSessionState`, and convert every `Promise.all` API burst (`tickets.ts`, `calculators.ts`, `bookings.ts`, `packages.ts`, `session.ts`) to sequential `await` calls.
spec [0012](docs/specs/0012-pacing-and-circuit-breaker/index.md) · code in `src/site/pacing.ts`, `src/site/api.ts`, `src/site/session.ts`, `src/site/tickets.ts`, `src/site/calculators.ts`, `src/site/bookings.ts`, `src/site/packages.ts`
