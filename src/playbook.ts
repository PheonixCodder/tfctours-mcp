export const TFC_PLAYBOOK = `# tfctours-mcp Operational Playbook (Al Ramlah Travels · groups.tfctours.com)

## 1. Golden Rules (Constitutional)
- **Strictly Read-Only (\`CONST-SEC-01\`)**: Never click or submit \`Book\`, \`Hold\`, \`Confirm\`, \`Cancel\`, \`Pay\`, \`Save Query\`, or any \`Finance\` mutation.
- **Zero Secrets in Chat (\`CONST-SEC-02\`)**: Never ask for passwords in chat. Sign in via \`npm run login\` (dedicated Chrome CDP \`:9336\`) or place \`TFC_EMAIL\` / \`TFC_PASSWORD\` in \`~/.tfctours-mcp/.env\` outside Git.
- **Client Quote Redaction (\`CONST-SEC-03\`, \`OD-07\`)**: Always use \`tfc_format_quote\` for client-facing WhatsApp quotes — strips 100% of TFC wholesale net PKR, incentives, and \`tfctours.com\` / \`The Flight Centre\` branding. Agency-internal \`tfc_export_alramlah\` / \`tfc_push_alramlah\` emit \`al-ramlah-vendor-sync/v2\` \`trueNetPkr\` exclusively for Al Ramlah Travels' admin-gated \`/api/admin/vendor-sync\`.
- **Slow Calls**: If any tool returns \`{ still_working: true, task_id }\`, poll \`tfc_wait\` until \`finished: true\`. Never re-invoke the original tool.

## 2. Recommended 16-Tool Decision Tree
1. **Session & Balance**: Call \`tfc_status\` first (live agency name, ledger balance, booking counts, PSF margin).
2. **Explore Inventory**:
   - \`tfc_inventory_summary\` — 1-call catalog of live gateways, airlines, dates, durations, Makkah/Madinah hotels, and **Special Deals**.
   - \`tfc_calculator_catalog\` — 1-call catalog of all 30 calculator hotels (with \`Sharing\` vs \`Standard Seprate Room\` rates), Umrah visas, 62 private transport routes/vehicles, and 10 tour visa countries/durations.
3. **Full Umrah Packages**:
   - \`tfc_packages_search\` — Supports \`gateways[]\`, \`airlines[]\`, \`distanceBandsMeters: [500, 600, 800]\`, \`excludeShuttle\`, \`madinahWalkingOnly\`, \`departureWeekdays[]\`, \`minOutboundBaggageKg\`, \`minReturnBaggageKg\`, \`departureTimeWindow\`, \`excludeLateNightReturn\`, \`roomAllocations[]\` (e.g. 1 Triple + 1 Double), and \`groupByFlight: true\`.
   - \`tfc_packages_compare\` / \`tfc_package_details\` — Side-by-side comparison and full flight/hotel/visa/transport detail.
4. **Group Air Tickets & Umrah Seats**:
   - \`tfc_group_tickets_search\` — Scans **all 335+ seats** (21 TFC own blocks + 314 unified supplier seats). Pass \`ownGroupsOnly: true\` when you need TFC's own blocks with explicit B2B **Child & Infant** fares.
5. **Live Flights (LCC/GDS/NDC)**:
   - \`tfc_flights_search\` — Strictly read-only live search on \`/dashboard/flights\`.
6. **Calculators & DIY Arbitrage**:
   - \`tfc_umrah_calculator\` — Pass \`roomMode: "sharing"\` (per-bed) or \`"separate"\` (whole room) + optional \`vehicleType\` (\`Private Car\`, \`Staria 6 Person\`, \`Hiace 09 Seater\`, \`Private Gmc\`, \`Sharing By Bus\`).
   - \`tfc_tour_calculator\` — Pass \`country\` + optional \`visaDurationDays\` (e.g. Dubai \`30\` vs \`60\` days).
   - \`tfc_package_vs_diy\` — Instant savings verdict: Full Umrah Package vs Umrah Calculator Land + Group Ticket.
7. **Bookings, Client Quotes & Al Ramlah Vendor Sync**:
   - \`tfc_bookings_list\` — Strictly read-only inspection of Flight, Group, Umrah, and Calculator bookings.
   - \`tfc_format_quote\` — Wholesale-redacted WhatsApp quotes for \`packageIds[]\` OR \`ticketIds[]\`.
   - \`tfc_export_alramlah\` — \`al-ramlah-vendor-sync/v2\` JSON export (\`packages[]\` preserving \`upstreamSource\` + optional \`tickets[]\`; supports \`saveToFile: true\`).
   - \`tfc_push_alramlah\` — Builds \`al-ramlah-vendor-sync/v2\` (\`packages[]\` + \`tickets[]\`) and POSTs to \`ALRAMLAH_SYNC_URL\` (\`http://localhost:3000/api/admin/vendor-sync\` or \`https://alramlahtravels.com/...\`) with Bearer \`ALRAMLAH_SYNC_TOKEN\` (supports \`dryRun: true\`).
`;
