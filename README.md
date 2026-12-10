# tfctours-mcp

**Al Ramlah Travels (`سفريات الرملة`) · The Flight Centre B2B Agent Portal MCP Server & CLI**

`tfctours-mcp` is a strictly **read-only** local TypeScript MCP server and CLI that automates **The Flight Centre Travel & Tours B2B Agent Portal** (`https://groups.tfctours.com`) over a dedicated Chrome DevTools Protocol (CDP) session. It enables AI agents (Antigravity, Claude Code, Claude Desktop, Codex, Cursor) and agency consultants to search, filter, compare, calculate, and quote **Full Umrah Packages**, **Group Air Tickets & Umrah Seats**, **Live Flights (LCC/GDS/NDC)**, **Umrah & Tour Calculators**, and **Bookings** in seconds — with zero booking/financial mutation risk and automatic wholesale/supplier redaction on client quotes.

```text
AI Agent (Antigravity / Claude / Codex) ──stdio──> tfctours-mcp (127.0.0.1:8790 owner lock)
                                                        │  Playwright over CDP (127.0.0.1:9336)
                                                        ▼
                                                   Isolated Chrome (~/.tfctours-mcp/chrome-profile)
                                                        │  Read-only allowlisted GET APIs & Search
                                                        ▼
                                                   https://groups.tfctours.com
```

---

## Requirements

- **Node.js 22+ LTS** (`node --version`)
- **Google Chrome** installed locally (Windows, macOS, or Linux)
- An active **The Flight Centre (`groups.tfctours.com`)** B2B agent account

---

## Installation & Build

```bash
npm install
npm run build
```

---

## Authentication (`OD-01`, `CONST-SEC-02`)

Your credentials and session cookies **never** enter Git or chat. Choose either option:

1. **Manual Sign-In (Dedicated Chrome Profile)**
   ```bash
   npm run login
   ```
   Opens an isolated Chrome window (`CDP :9336`, profile `~/.tfctours-mcp/chrome-profile`) on `https://groups.tfctours.com/auth/login`. Sign in once manually and leave the session active.

2. **Optional External Auto-Login Vault (`~/.tfctours-mcp/.env`)**
   Create `~/.tfctours-mcp/.env` (outside this repository; on Windows `C:\Users\<you>\.tfctours-mcp\.env`):
   ```env
   TFC_EMAIL=your-agent-email@example.com
   TFC_PASSWORD=your-agent-password
   ```
   When sessions or `frontend_token` JWTs expire, `tfctours-mcp` performs a single-shot auto-login and immediately aborts (falling back to manual `npm run login`) if any CAPTCHA, 2FA/OTP challenge, or login error appears.

---

## Connect to Your AI Client

### Antigravity (`mcp_config.json`)
```json
{
  "mcpServers": {
    "tfctours": {
      "command": "node",
      "args": ["C:/dev/tfctours-mcp/dist/index.js"]
    }
  }
}
```

### Claude Code
```bash
claude mcp add --scope user tfctours -- node C:/dev/tfctours-mcp/dist/index.js
```

### Claude Desktop (`claude_desktop_config.json`)
```json
{
  "mcpServers": {
    "tfctours": {
      "command": "node",
      "args": ["C:\\dev\\tfctours-mcp\\dist\\index.js"]
    }
  }
}
```

### Codex (`~/.codex/config.toml`)
```toml
[mcp_servers.tfctours]
command = "node"
args = ["C:/dev/tfctours-mcp/dist/index.js"]
```

> Multiple MCP clients can run simultaneously without collision: the first process binds `127.0.0.1:8790` (protected by `Host` allowlisting and `X-Tfc-Token` in `~/.tfctours-mcp/token`) and owns the Chrome tab; sibling processes automatically proxy through `RemoteCore`.

### Ecosystem Port Isolation (`CONST-SEC-05`)
| MCP Server | Coordinator HTTP | Chrome CDP | Profile Directory |
| :--- | :--- | :--- | :--- |
| `flow-mcp` | `127.0.0.1:8787` | `127.0.0.1:9333` | `~/.flow-mcp/` |
| `upsky-mcp` | `127.0.0.1:8788` | `127.0.0.1:9334` | `~/.upsky-mcp/` |
| `saer-mcp` | `127.0.0.1:8789` | `127.0.0.1:9335` | `~/.saer-mcp/` |
| **`tfctours-mcp`** | **`127.0.0.1:8790`** | **`127.0.0.1:9336`** | **`~/.tfctours-mcp/`** |

---

## MCP Tools (16 Tools + `tfc://playbook`)

| Tool | Purpose |
| :--- | :--- |
| `tfc_status` | Live API-backed session check: agency name, ledger balance, booking counts, PSF margin, CDP & vault status |
| `tfc_wait` | Poll `task_id` values returned when a slow call exceeds 45s (`still_working: true`) |
| `tfc_inventory_summary` | 1-call catalog of live Umrah gateways, airlines, departure dates, durations, Makkah/Madinah hotels & **Special Deals** |
| `tfc_calculator_catalog` | 1-call catalog of all calculator hotels (`Sharing` vs `Separate Room` nightly rates), Umrah visas, private transport routes/vehicles & tour visa countries/durations |
| `tfc_packages_search` | Deep Full Umrah Package search: `gateways[]`, `airlines[]`, dates, days, night splits, `firstCity`, `departureWeekdays[]`, `distanceBandsMeters`, `excludeShuttle`, `madinahWalkingOnly`, hotel/road queries, directional baggage (`minOutboundBaggageKg`/`minReturnBaggageKg`), time windows, family party & split-room `roomAllocations[]`, markup, `groupByFlight`, and `nearMisses` |
| `tfc_packages_compare` | Side-by-side comparison of selected Umrah packages with optional family or split-room pricing |
| `tfc_package_details` | Complete flight legs, Makkah/Madinah hotel stays, transport, visa & room matrix for one package |
| `tfc_group_tickets_search` | Merged search across all **335+ live group seats** (`21` TFC own Umrah blocks with B2B Adult/Child/Infant fares + `314` unified supplier seats across `ALL`, `UMRAH`, `KSA`, `UAE`, `KUWAIT`, `OMAN`, `BAHRAIN`), directional baggage, `mealIncluded`, `ownGroupsOnly`, and `nearMisses` |
| `tfc_flights_search` | Strictly read-only Live Flight Search (LCC/GDS/NDC) on `/dashboard/flights` (`One Way`, `Round Trip`, `directOnly`) |
| `tfc_umrah_calculator` | Zero-mutation live Umrah land cost calculator (`roomMode: "sharing" | "separate"`, date-slab hotel rates, visa & `vehicleType` private transport) |
| `tfc_tour_calculator` | Zero-mutation international tour visa + hotel calculator with `visaDurationDays` disambiguation (e.g. Dubai `30` vs `60` days) |
| `tfc_package_vs_diy` | Instant arbitrage verdict comparing cheapest Full Umrah Package vs DIY (`Umrah Calculator` + `Group Ticket`) |
| `tfc_bookings_list` | Strictly read-only inspection of Flight, Group Ticket, Umrah, and Calculator bookings/queries |
| `tfc_format_quote` | Client-safe **Al Ramlah Travels** WhatsApp quote formatter for Umrah Packages (`packageIds[]`) or Group Tickets (`ticketIds[]`) — `100%` wholesale & supplier redacted (`CONST-SEC-03`) |
| `tfc_export_alramlah` | Exports `al-ramlah-vendor-sync/v2` wholesale-net JSON (`packages[]` preserving `upstreamSource` + optional `tickets[]` across `tfc-own`/`mct`/`al-haider`; supports `saveToFile: true`) |
| `tfc_push_alramlah` | Builds `al-ramlah-vendor-sync/v2` (`packages[]` + `tickets[]`) and POSTs to Al Ramlah Travels (`/api/admin/vendor-sync`) using `ALRAMLAH_SYNC_TOKEN` (URL-allowlisted, `OD-07`) |
| `tfc://playbook` | MCP resource containing the full 16-tool operational guide and safety rules |

---

## Terminal CLI

```bash
npm run cli -- status
npm run cli -- inventory
npm run cli -- calc-catalog --city Makkah
npm run cli -- packages --gateway LHE --from 2026-12-01 --to 2026-12-12 --max-distance 800 --walking-only --markup 10000
npm run cli -- tickets --category UMRAH --origin LHE --own-only --limit 10
npm run cli -- umrah-calc --adults 2 --makkah-nights 7 --madinah-nights 7 --room-mode sharing --markup 10000
npm run cli -- tour-calc --country DUBAI --visa-days 60 --adults 2
npm run cli -- vs-diy --gateway LHE --makkah-nights 10 --madinah-nights 10 --adults 1 --room-type sharing
npm run cli -- bookings --scope all --status all
npm run cli -- quote --packages "TFC 798" --markup 10000 --name "Haji Ahmed"
npm run cli -- export --packages "TFC 798" --include-tickets --save
npm run cli -- push --dry-run
```

---

## Safety & Constitutional Guardrails

Full registry in [docs/CONSTITUTION.md](docs/CONSTITUTION.md):

- **Zero Booking / Financial Mutation (`CONST-SEC-01`)**: Hard-banned from clicking or submitting `Book`, `Hold`, `Confirm`, `Cancel`, `Pay`, `Save Query`, or any `Finance` mutation. Enforced via allowlisted read-only paths in [src/site/api.ts](src/site/api.ts) and static Vitest assertions in [tests/security/logger-and-readonly.test.ts](tests/security/logger-and-readonly.test.ts).
- **Zero Credential / Token Leakage (`CONST-SEC-02`)**: Secrets live strictly outside Git (`~/.tfctours-mcp/`); [src/logger.ts](src/logger.ts) and [src/discover.ts](src/discover.ts) scrub passwords, cookies, JWTs, emails, and tokens before writing stderr logs or fixtures.
- **Client Wholesale & Supplier Redaction (`CONST-SEC-03`)**: [src/formatters/whatsapp-quote.ts](src/formatters/whatsapp-quote.ts) and [src/formatters/alramlah-studio.ts](src/formatters/alramlah-studio.ts) strip all wholesale net PKR, incentives, and `tfctours.com` / `The Flight Centre` branding.
- **True-Net & Family Math (`CONST-DOM-01`..`02`)**: Preserves `0`/missing/`"On Request"` room tiers strictly as `null` (never `0 + markupPkr`) and enforces Haramain `Adults + Children` seat/bed math (`Infants = 0` seats/beds).

---

## Environment Variables

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `TFC_MCP_PORT` | `8790` | Single-owner localhost coordinator HTTP port |
| `TFC_MCP_CDP_PORT` | `9336` | Dedicated Chrome DevTools Protocol port |
| `TFC_MCP_HOME` | `~/.tfctours-mcp` | Isolated profile, `.env` vault, and coordinator token directory |
| `TFC_MCP_OUTPUT` | `~/.tfctours-mcp/exports` | Disk export directory for `tfc_export_alramlah` (`saveToFile: true`) |
| `TFC_MCP_CREDENTIALS_FILE` | `~/.tfctours-mcp/.env` | Optional override path for `TFC_EMAIL` / `TFC_PASSWORD` |
| `TFC_MCP_CHROME` | Auto-detected | Explicit Chrome executable path |
| `TFC_MCP_PATIENCE_MS` | `45000` | Timeout shield threshold before handing off a `task_id` |
| `TFC_MCP_DEBUG` | `0` | Set to `1` for verbose PII-scrubbed stderr debug logs |
| `ALRAMLAH_SYNC_URL` | `http://localhost:3000/api/admin/vendor-sync` | Al Ramlah Travels vendor-sync v2 POST target (`localhost`, `127.0.0.1`, or `https://alramlahtravels.com`) |
| `ALRAMLAH_SYNC_TOKEN` | — | Bearer secret for `POST /api/admin/vendor-sync` (stored in `process.env` or `~/.tfctours-mcp/.env`) |

---

## Verification & CDD/SDD Governance

```bash
npm run cdd:check     # Deterministic 8-gate CDD, SDD, Skills, MCP Parity & Prompt Ledger verifier
npm run typecheck     # Strict TypeScript check (tsc --noEmit)
npm run lint          # ESLint check (0 errors, 0 any / @ts-ignore)
npm test              # Hermetic Vitest suite
npm run build         # Compile TypeScript ESM to dist/
npm run discover      # Re-run strictly read-only live DOM/XHR discovery into gitignored raw/
```

### Governance Docs
- [AGENTS.md](AGENTS.md) — Workspace rules, commands, and skill index
- [PRODUCT.md](PRODUCT.md) — Product truth and hard constraints
- [docs/CONSTITUTION.md](docs/CONSTITUTION.md) — Constitutional invariants (`CONST-*`)
- [docs/OWNER_DECISIONS.md](docs/OWNER_DECISIONS.md) — Ratified owner decisions (`OD-01`–`OD-07`)
- [docs/INDEX.md](docs/INDEX.md) — Capability-to-Code-to-Test Atlas
- [docs/scope/scope.md](docs/scope/scope.md) — Living vertical-slice scope (Slices 1–10)
- [docs/specs/](docs/specs/) — Numbered specifications (`0001`–`0011`)
- [docs/journal/PROMPT_LEDGER.md](docs/journal/PROMPT_LEDGER.md) — Append-only verbatim prompt & task ledger (`CONST-CDD-01`)
