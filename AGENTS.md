# tfctours-mcp (`Al Ramlah Travels · The Flight Centre B2B Agent Portal MCP`)

## Workspace Topology

- **Root (`c:\dev\tfctours-mcp`)**: Primary TypeScript ESM repository root (`src/`, `tests/`, `scripts/`, `docs/`, `.agents/skills/`).
- **`services/`**: Gitignored local reference clones (`services/flow-mcp/`).
- **`.agents/` & `.mcp.json`**: Workspace skill mount ([.agents/skills.json](.agents/skills.json) -> `.agents/skills/` with 11 skills) and multi-harness MCP configs (`.mcp.json`, `.gemini/settings.json`, `.agents/plugins/tfctours-workspace/`).
- **`~/.tfctours-mcp/` (Outside Git)**: Isolated Chrome user profile (`chrome-profile/`), optional local auto-login credentials (`.env` with `TFC_EMAIL` / `TFC_PASSWORD`), per-run owner coordinator token (`token`, `0600`), and native export downloads (`exports/`).

## Stack

- **Language / Runtime**: TypeScript 5 (`strict: true`, `NodeNext` ESM), Node.js 22+ LTS
- **MCP Protocol**: `@modelcontextprotocol/sdk` (`McpServer` over `StdioServerTransport` + 45s `patient()` timeout shield)
- **Browser Automation**: `playwright-core` connected via Chrome DevTools Protocol (`127.0.0.1:9336`) to a dedicated local Google Chrome window with FIFO page mutex
- **Single-Owner Coordinator**: Node `node:http` server on `127.0.0.1:8790` (`Host` allowlist + `X-Tfc-Token`) electing first process as `"owner"` and sibling processes as `RemoteCore` `"client"` proxies
- **Validation & Testing**: `zod` (100% entrypoint, coordinator, and portal-record validation), `vitest` (hermetic HTML/JSON fixture tests), `eslint` (`typescript-eslint`)
- **Package manager**: `npm`

## Build approach

**Tracer Bullet** (vertical slices built end to end from Playwright CDP / empirical DOM+XHR capture through Zod domain math, MCP tools, and Vitest verification).
**Workflow tier**: **Beta** (`/architect` -> `/develop` -> `/check verify` -> `/test` -> `/sync`).

## Context-Driven & Spec-Driven Orchestration (CDD + SDD)

1. **Ground Truth First**:
   - Check [docs/CONSTITUTION.md](docs/CONSTITUTION.md) (`CONST-*` non-negotiables), [docs/OWNER_DECISIONS.md](docs/OWNER_DECISIONS.md) (`OD-01`–`OD-06`), [docs/INDEX.md](docs/INDEX.md) (Capability Atlas), [PRODUCT.md](PRODUCT.md), and [docs/journal/PROMPT_LEDGER.md](docs/journal/PROMPT_LEDGER.md).
2. **Lifecycle & Deterministic Gates**:
   - **Prompt Recording (`CONST-CDD-01`)**: Record every user prompt and task outcome in [docs/journal/PROMPT_LEDGER.md](docs/journal/PROMPT_LEDGER.md) via [prompt-ledger](.agents/skills/prompt-ledger/).
   - `/scope` -> Tracks ordered vertical slices in [docs/scope/scope.md](docs/scope/scope.md).
   - `/architect` -> Authors directory specs in `docs/specs/NNNN-slug/index.md` from [docs/specs/_TEMPLATE.md](docs/specs/_TEMPLATE.md) with EARS `AC-N` criteria, `Owned Paths`, and `Value Sourcing`.
   - `/develop` -> Executes the spec's `## Build Plan` (`satisfies AC-N`).
   - `/check verify` -> Proves runtime behavior against live `groups.tfctours.com` over CDP (`:9336`).
   - `/test` -> Locks `AC-N` criteria into Vitest suites (`covers: AC-N`) using [test-preferences.json](test-preferences.json).
   - `/sync` & `npm run cdd:check` -> Reconciles `AGENTS.md`, `scope.md`, spec statuses, and prompt ledger, verified by [scripts/verify-cdd.mjs](scripts/verify-cdd.mjs).

## Commands

```bash
npm install           # Install dependencies
npm run cdd:check     # Deterministic 8-gate CDD, SDD, Skills, Link, Spec & Prompt Ledger verifier
npm run typecheck     # Strict TypeScript check (tsc --noEmit)
npm run lint          # ESLint check (0 errors, 0 any/@ts-ignore)
npm test              # Hermetic Vitest suite against scrubbed TFC fixtures
npm run build         # Compile TypeScript ESM to dist/
npm run login         # Open dedicated Chrome (:9336) on https://groups.tfctours.com/auth/login
npm run discover      # Read-only empirical DOM/XHR capture of logged-in TFC portal pages
npm start             # Start tfctours-mcp stdio server (MCP tools + tfc://playbook)
```

## MCP Tool Surface (`src/index.ts` -> `src/core.ts`)

- `tfc_status`, `tfc_wait`, `tfc_inventory_summary`, `tfc_calculator_catalog`, `tfc_packages_search`, `tfc_packages_compare`, `tfc_package_details`, `tfc_group_tickets_search`, `tfc_flights_search`, `tfc_umrah_calculator`, `tfc_tour_calculator`, `tfc_package_vs_diy`, `tfc_bookings_list`, `tfc_format_quote`, `tfc_export_alramlah`, and resource `tfc://playbook`.

## Specs, Journal & Governance Artifacts

- **Constitution & Invariants (`CONST-*`)**: [docs/CONSTITUTION.md](docs/CONSTITUTION.md)
- **Ratified Owner Decisions (`OD-01`–`OD-06`)**: [docs/OWNER_DECISIONS.md](docs/OWNER_DECISIONS.md)
- **Capability-to-Code-to-Test Atlas**: [docs/INDEX.md](docs/INDEX.md)
- **Product Truth**: [PRODUCT.md](PRODUCT.md)
- **Living Scope & Spec Template**: [docs/scope/scope.md](docs/scope/scope.md) & [docs/specs/_TEMPLATE.md](docs/specs/_TEMPLATE.md)
- **Verbatim Prompt & Task Ledger**: [docs/journal/PROMPT_LEDGER.md](docs/journal/PROMPT_LEDGER.md)

## Core Rules (Summary — Full Registry in `docs/CONSTITUTION.md`)

- **Zero Booking / Financial Mutation (`CONST-SEC-01`)**: Never click or submit `Book`, `Hold`, `Confirm`, `Cancel`, `Pay`, `Save Query`, or any `Finance` mutation on `groups.tfctours.com`.
- **Zero Credential / Cookie / Token Leakage (`CONST-SEC-02`)**: Store optional auto-login secrets strictly in `~/.tfctours-mcp/.env` outside Git; scrub passwords, cookies, emails, phone numbers, and tokens from logs and discovery captures.
- **Client Wholesale & Supplier Redaction (`CONST-SEC-03`)**: Strip TFC wholesale net PKR, commissions/markups, and `tfctours.com` / `The Flight Centre` branding from all client-facing WhatsApp quotes.
- **100% Zod & Strict TypeScript (`CONST-SEC-04`)**: Validate every MCP input, HTTP payload, and scraped record with `zod`; `0` `any`, `@ts-ignore`, `@ts-expect-error`, or `eslint-disable`. Clean `stdout` (stderr logging only).
- **True-Net Normalization & Family Math (`CONST-DOM-01`..`02`)**: Normalize TFC wholesale net PKR cleanly, preserve `0` / missing / `"On Request"` tiers as `null`, and apply Haramain `Adults + Children` seat/bed math (`Infants = 0` seats/beds).

## Agent skills (`.agents/skills/`)

- **SDD & CDD Workflow (`jsmastery-pro/skills`)**: [scope](.agents/skills/scope/), [architect](.agents/skills/architect/), [audit](.agents/skills/audit/), [develop](.agents/skills/develop/), [check](.agents/skills/check/), [test](.agents/skills/test/), [debug](.agents/skills/debug/), [document](.agents/skills/document/), [sync](.agents/skills/sync/)
- **TFC Domain & Governance**: [tfc-portal-dom](.agents/skills/tfc-portal-dom/), [prompt-ledger](.agents/skills/prompt-ledger/)

_Synchronized through Slices 1–9 (`Specs 0001–0010`, Session 01)._
