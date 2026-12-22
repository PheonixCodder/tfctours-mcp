import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiCalls: string[] = [];

vi.mock("../src/site/api.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/site/api.js")>();
  return {
    ...actual,
    tfcApiGetJson: vi.fn(async (apiPath: string) => {
      apiCalls.push(apiPath);
      if (apiPath === "/api/group-ticketing") {
        return {
          success: true,
          data: [
            {
              _id: "own-block-1",
              sector: "LHE-JED-LHE",
              airline: "Saudia",
              groupCategory: "Umrah Groups",
              groupType: "Umrah Groups",
              internalStatus: "Public",
              showSeat: true,
              totalSeats: 25,
              totalSeatsAfterPartial: 14,
              flights: [
                {
                  airline: "Saudia",
                  flightNo: "SV 735",
                  depDate: "2027-12-20T00:00:00.000Z",
                  depTime: "11:00",
                  sectorFrom: "LHE",
                  sectorTo: "JED",
                  baggage: "46kg",
                  meal: "Yes",
                },
                {
                  airline: "Saudia",
                  flightNo: "SV 738",
                  depDate: "2028-01-04T00:00:00.000Z",
                  depTime: "17:00",
                  sectorFrom: "JED",
                  sectorTo: "LHE",
                  baggage: "46kg",
                  meal: "Yes",
                },
              ],
              price: {
                sellingAdultPriceB2B: 178000,
                sellingChildPriceB2B: 158000,
                sellingInfantPriceB2B: 35000,
              },
            },
          ],
        };
      }
      if (apiPath === "/api/sector/getUnifiedGroups") {
        return {
          success: true,
          data: [
            {
              id: 5001,
              source: "mct",
              isOwnGroup: false,
              internalStatus: "Public",
              showSeat: true,
              sector: "ISB-JED",
              type: "KSA ONEWAY",
              available_no_of_pax: 9,
              price: 92000,
              sale_price: 92000,
              dept_date: "2027-12-22",
              arv_date: null,
              details: [
                {
                  flight_no: "SV 727",
                  dep_date: "2027-12-22",
                  dept_time: "08:15",
                  origin: "ISB",
                  destination: "JED",
                  baggage: "46kg",
                  meal: "Yes",
                },
              ],
              airline: { airline_name: "Saudia", short_name: "SV" },
            },
          ],
        };
      }
      if (apiPath === "/api/sector/getMargin") {
        return {
          success: true,
          data: { value: 3000, type: "amount" },
        };
      }
      if (apiPath === "/api/umrahpackages/") {
        return {
          success: true,
          data: [
            {
              _id: "pkg-stage1-1",
              packageName: "TFC 801 Saudia LHE",
              packageSource: "ecrm",
              selectedGroupTicketId: "own-block-1",
              days: 16,
              availableRooms: 30,
              internalStatus: "Public",
              flights: [
                {
                  airline: "Saudia",
                  flightNo: "SV 735",
                  depDate: "2027-12-20T00:00:00.000Z",
                  depTime: "11:00",
                  sectorFrom: "LHE",
                  sectorTo: "JED",
                  baggage: "46kg",
                  meal: "Yes",
                },
                {
                  airline: "Saudia",
                  flightNo: "SV 738",
                  depDate: "2028-01-04T00:00:00.000Z",
                  depTime: "17:00",
                  sectorFrom: "JED",
                  sectorTo: "LHE",
                  baggage: "46kg",
                  meal: "Yes",
                },
              ],
              hotels: [
                {
                  name: "EMAAR GRAND HOTEL MAKKAH",
                  rating: 4,
                  nights: 8,
                  location: { city: "Makkah", distance: "650", mapUrl: null },
                },
                {
                  name: "EMAAR ELITE HOTEL MADINAH",
                  rating: 4,
                  nights: 7,
                  location: { city: "Madinah", distance: "250", mapUrl: null },
                },
              ],
              transports: [{ route: "JED-MAK-MED-JED", transportType: "Bus" }],
              visa: { visaType: "01 PAX", withTransport: true },
              packageTotals: {
                shared: 295000,
                quad: 310000,
                triple: 335000,
                double: 375000,
                quint: 0,
                childWithoutBed: 210000,
                infant: 65000,
                incentive: 0,
              },
              rooms: null,
            },
          ],
        };
      }
      throw new Error(`Unexpected mocked API path: ${apiPath}`);
    }),
  };
});

import {
  resolveCdpWebSocketUrl,
  unstickWaitingDebuggerTargets,
} from "../src/chrome.js";
import { LocalCore } from "../src/core.js";
import {
  AlRamlahVendorSyncCatalogHotelV2Schema,
  AlRamlahVendorSyncHotelOptionV2Schema,
  AlRamlahVendorSyncPackageV2Schema,
  AlRamlahVendorSyncTicketV2Schema,
  buildAlRamlahVendorSyncV2,
  type AlRamlahVendorSyncPayloadV2,
} from "../src/formatters/alramlah-studio.js";
import { normalizeRawPackage } from "../src/site/packages.js";
import {
  clearGroupTicketsCache,
  fetchRawGroupTickets,
  fetchRawOwnGroupTickets,
  normalizeGroupTicket,
} from "../src/site/tickets.js";

const serversToClose: Server[] = [];
const socketsToDestroy: Socket[] = [];

function encodeServerTextFrame(text: string): Buffer {
  const payload = Buffer.from(text, "utf8");
  if (payload.length < 126) {
    return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  }
  const header = Buffer.alloc(4);
  header[0] = 0x81;
  header[1] = 126;
  header.writeUInt16BE(payload.length, 2);
  return Buffer.concat([header, payload]);
}

function decodeClientFrames(input: Buffer): {
  messages: string[];
  rest: Buffer;
} {
  const messages: string[] = [];
  let buf = input;
  while (buf.length >= 2) {
    const b0 = buf[0] ?? 0;
    const b1 = buf[1] ?? 0;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let offset = 2;
    if (len === 126) {
      if (buf.length < 4) break;
      len = buf.readUInt16BE(2);
      offset = 4;
    } else if (len === 127) {
      if (buf.length < 10) break;
      len = Number(buf.readBigUInt64BE(2));
      offset = 10;
    }
    const maskBytes = masked ? 4 : 0;
    if (buf.length < offset + maskBytes + len) break;
    const data = Buffer.from(
      buf.subarray(offset + maskBytes, offset + maskBytes + len),
    );
    if (masked) {
      const mask = buf.subarray(offset, offset + 4);
      for (let i = 0; i < data.length; i++) {
        data[i] = (data[i] ?? 0) ^ (mask[i & 3] ?? 0);
      }
    }
    buf = buf.subarray(offset + maskBytes + len);
    if (opcode === 0x1) {
      messages.push(data.toString("utf8"));
    }
  }
  return { messages, rest: buf };
}

beforeEach(() => {
  apiCalls.length = 0;
  clearGroupTicketsCache();
});

afterEach(async () => {
  while (socketsToDestroy.length > 0) {
    socketsToDestroy.pop()?.destroy();
  }
  while (serversToClose.length > 0) {
    const srv = serversToClose.pop();
    if (srv) {
      srv.closeAllConnections();
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }
  clearGroupTicketsCache();
});

describe("Stage 1 Hardening: Chrome 158 CDP, Corrupt Ticket Guards, 160-Char Hotels & Single /api/group-ticketing Fetch", () => {
  it("resolves direct ws:// browser endpoint and resumes Chrome 158 page + browser_ui targets waiting for debugger", async () => {
    const receivedRpc: Array<{
      method: string;
      params?: Record<string, unknown>;
      sessionId?: string;
    }> = [];

    const server = createServer((req, res) => {
      if (req.url === "/json/version") {
        const addr = server.address() as AddressInfo;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            Browser: "Chrome/158.0.8127.108",
            webSocketDebuggerUrl: `ws://127.0.0.1:${addr.port}/devtools/browser/chrome-158-uuid`,
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    server.on("upgrade", (req, socket) => {
      socketsToDestroy.push(socket);
      const key = req.headers["sec-websocket-key"];
      const accept = createHash("sha1")
        .update(`${String(key)}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
        .digest("base64");
      socket.write(
        [
          "HTTP/1.1 101 Switching Protocols",
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Accept: ${accept}`,
          "\r\n",
        ].join("\r\n"),
      );

      let recv: Buffer = Buffer.alloc(0);
      socket.on("data", (chunk: Buffer) => {
        recv = Buffer.concat([recv, chunk]);
        const decoded = decodeClientFrames(recv);
        recv = Buffer.from(decoded.rest);
        for (const raw of decoded.messages) {
          const msg = JSON.parse(raw) as {
            id: number;
            method: string;
            params?: Record<string, unknown>;
            sessionId?: string;
          };
          receivedRpc.push({
            method: msg.method,
            params: msg.params,
            sessionId: msg.sessionId,
          });

          if (msg.method === "Target.getTargets") {
            socket.write(
              encodeServerTextFrame(
                JSON.stringify({
                  id: msg.id,
                  result: {
                    targetInfos: [
                      {
                        targetId: "omnibox-ui-1",
                        type: "browser_ui",
                        url: "chrome://omnibox-popup.top-chrome/omnibox_popup_aim.html",
                      },
                      {
                        targetId: "tfc-dashboard-page",
                        type: "page",
                        url: "https://groups.tfctours.com/dashboard",
                      },
                      {
                        targetId: "sw-ignored",
                        type: "service_worker",
                        url: "https://groups.tfctours.com/sw.js",
                      },
                    ],
                  },
                }),
              ),
            );
          } else if (msg.method === "Target.attachToTarget") {
            const targetId = String(msg.params?.targetId ?? "");
            socket.write(
              encodeServerTextFrame(
                JSON.stringify({
                  id: msg.id,
                  result: { sessionId: `sess-${targetId}` },
                }),
              ),
            );
          } else {
            socket.write(
              encodeServerTextFrame(JSON.stringify({ id: msg.id, result: {} })),
            );
          }
        }
      });
    });

    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", () => resolve()),
    );
    serversToClose.push(server);
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    const wsUrl = await resolveCdpWebSocketUrl(baseUrl);
    expect(wsUrl).toBe(
      `ws://127.0.0.1:${port}/devtools/browser/chrome-158-uuid`,
    );

    const resumed = await unstickWaitingDebuggerTargets(wsUrl);
    expect(resumed).toBe(2);
    expect(receivedRpc.map((r) => r.method)).toEqual([
      "Target.getTargets",
      "Target.attachToTarget",
      "Runtime.runIfWaitingForDebugger",
      "Target.detachFromTarget",
      "Target.attachToTarget",
      "Runtime.runIfWaitingForDebugger",
      "Target.detachFromTarget",
    ]);
    expect(receivedRpc[2]?.sessionId).toBe("sess-omnibox-ui-1");
    expect(receivedRpc[5]?.sessionId).toBe("sess-tfc-dashboard-page");

    expect(await unstickWaitingDebuggerTargets("http://127.0.0.1:9336")).toBe(0);
    expect(
      await unstickWaitingDebuggerTargets("ws://example.com/devtools/browser/1"),
    ).toBe(0);
  });

  it("drops 2-leg year-rollover round-trip tickets (returnDate < outboundDate) instead of misclassifying them as ksa_one_way", () => {
    const amaar1261 = normalizeGroupTicket(
      {
        id: 1261,
        source: "amaar-shoaib",
        isOwnGroup: false,
        sector: "MUX-JED-MUX",
        type: "UMRAH GROUP",
        available_no_of_pax: 7,
        price: 192000,
        sale_price: 192000,
        dept_date: "2026-12-24",
        arv_date: "2026-01-08",
        details: [
          {
            flight_no: "SV 801",
            dep_date: "2026-12-24",
            dept_time: "05:10",
            origin: "MUX",
            destination: "JED",
          },
          {
            flight_no: "SV 800",
            dep_date: "2026-01-08",
            dept_time: "21:30",
            origin: "JED",
            destination: "MUX",
          },
        ],
        airline: { airline_name: "Saudia", short_name: "SV" },
      },
      3000,
    );

    const amaar1208 = normalizeGroupTicket(
      {
        id: 1208,
        source: "amaar-shoaib",
        isOwnGroup: false,
        sector: "MUX-JED-MUX",
        type: "UMRAH GROUP",
        available_no_of_pax: 7,
        price: 195000,
        sale_price: 195000,
        dept_date: "2026-12-26",
        arv_date: "2026-01-22",
        details: [
          {
            flight_no: "SV 801",
            dep_date: "2026-12-26",
            dept_time: "05:10",
            origin: "MUX",
            destination: "JED",
          },
          {
            flight_no: "SV 800",
            dep_date: "2026-01-22",
            dept_time: "21:30",
            origin: "JED",
            destination: "MUX",
          },
        ],
        airline: { airline_name: "Saudia", short_name: "SV" },
      },
      3000,
    );

    expect(amaar1261.isRoundTrip).toBe(true);
    expect(amaar1261.returnDate).toBe("2026-01-08");
    expect(amaar1208.isRoundTrip).toBe(true);
    expect(amaar1208.returnDate).toBe("2026-01-22");

    const synced = buildAlRamlahVendorSyncV2({
      tickets: [amaar1261, amaar1208],
    });
    expect(synced.tickets).toHaveLength(0);
  });

  it("drops corrupt self-loop sectors (origin === destination, e.g. LHE-LHE-0) and non-IATA codes instead of falling through to uk_other", () => {
    const amaar1267 = normalizeGroupTicket(
      {
        id: 1267,
        source: "amaar-shoaib",
        isOwnGroup: false,
        sector: "LHE-LHE-0",
        type: "UMRAH GROUP",
        available_no_of_pax: 3,
        price: 189000,
        sale_price: 189000,
        dept_date: "2026-12-20",
        arv_date: "2027-01-09",
        details: [
          {
            flight_no: "PK 747",
            dep_date: "2026-12-20",
            dept_time: "09:00",
            origin: "LHE",
            destination: "LHE",
          },
          {
            flight_no: "PK 748",
            dep_date: "2027-01-09",
            dept_time: "18:00",
            origin: "JED",
            destination: "0",
          },
        ],
        airline: { airline_name: "PIA", short_name: "PK" },
      },
      3000,
    );

    const corruptZeroDest = normalizeGroupTicket(
      {
        id: 1268,
        source: "amaar-shoaib",
        isOwnGroup: false,
        sector: "LHE-0",
        type: "ONE WAY",
        available_no_of_pax: 2,
        price: 99000,
        sale_price: 99000,
        dept_date: "2026-12-21",
        arv_date: null,
        details: [
          {
            flight_no: "PK 747",
            dep_date: "2026-12-21",
            dept_time: "09:00",
            origin: "LHE",
            destination: "0",
          },
        ],
        airline: { airline_name: "PIA", short_name: "PK" },
      },
      3000,
    );

    const synced = buildAlRamlahVendorSyncV2({
      tickets: [amaar1267, corruptZeroDest],
    });
    expect(synced.tickets).toHaveLength(0);

    const schemaCheck = AlRamlahVendorSyncTicketV2Schema.safeParse({
      vendorExternalRef: "tfc-tix:amaar-shoaib:1267",
      upstreamSource: "amaar-shoaib",
      category: "uk_other",
      isRoundTrip: true,
      originCode: "LHE",
      destinationCode: "lhe",
      sector: "LHE-LHE-0",
      airlineName: "PIA",
      airlineIataCode: "PK",
      outboundFlightNumber: "PK 747",
      outboundDate: "2026-12-20",
      outboundTime: "09:00",
      returnFlightNumber: "PK 748",
      returnDate: "2027-01-09",
      returnTime: "18:00",
      baggage: null,
      mealIncluded: false,
      seatsAvailable: 3,
      trueNetPkr: { adult: 192000, child: null, infant: null },
    });
    expect(schemaCheck.success).toBe(false);
  });

  it("clamps and validates synced hotel names to <= 160 chars across packages, hotelOptions, and calculatorCatalog", () => {
    const longHotelName = `${"AL HARAMAIN ROYAL GRAND TOWER RESIDENCE ".repeat(5)}MAKKAH`;
    expect(longHotelName.length).toBeGreaterThan(180);

    const pkg = normalizeRawPackage({
      _id: "pkg-long-hotel",
      packageName: "Long Hotel Stay",
      packageSource: "ecrm",
      days: 15,
      availableRooms: 6,
      internalStatus: "Public",
      flights: [],
      hotels: [
        {
          name: longHotelName,
          rating: 4,
          nights: 8,
          location: { city: "Makkah", distance: "450", mapUrl: null },
        },
        {
          name: `${"DAR AL TAQWA GRAND ".repeat(10)}MADINAH`,
          rating: 5,
          nights: 7,
          location: { city: "Madinah", distance: "120", mapUrl: null },
        },
      ],
      transports: [],
      visa: null,
      packageTotals: {
        shared: 250000,
        quad: 265000,
        triple: 290000,
        double: 330000,
        quint: 0,
        childWithoutBed: 0,
        infant: 0,
        incentive: 0,
      },
      rooms: null,
    });

    const payload = buildAlRamlahVendorSyncV2({
      packages: [pkg],
      groupByFlightMatrix: true,
      calculatorCatalog: {
        hotels: [
          {
            _id: "cat-long-1",
            hotelName: longHotelName,
            city: "Makkah",
            distance: 450,
            rating: 4,
            isActive: true,
            roomOptions: [{ name: "Sharing", sellingPricePerNight: 7500, capacity: 1 }],
          },
        ],
      },
    });

    expect(payload.packages).toHaveLength(1);
    const syncedPkg = payload.packages[0];
    expect(syncedPkg?.makkahHotel.name.length).toBeLessThanOrEqual(160);
    expect(syncedPkg?.madinahHotel?.name.length).toBeLessThanOrEqual(160);
    expect(syncedPkg?.hotelOptions?.[0]?.makkahHotel.name.length).toBeLessThanOrEqual(160);
    expect(syncedPkg?.hotelOptions?.[0]?.madinahHotel?.name.length).toBeLessThanOrEqual(160);
    expect(payload.calculatorCatalog?.hotels?.[0]?.name.length).toBeLessThanOrEqual(160);

    const over160 = "H".repeat(161);
    expect(
      AlRamlahVendorSyncHotelOptionV2Schema.safeParse({
        optionRef: "opt-1",
        title: "Option",
        makkahNights: 7,
        madinahNights: 7,
        makkahHotel: {
          name: over160,
          stars: 4,
          distanceMeters: 400,
          isShuttle: false,
          road: null,
        },
        madinahHotel: null,
        trueNetPkr: {
          sharing: 200000,
          quint: null,
          quad: null,
          triple: null,
          double: null,
          childWithoutBed: null,
          infant: null,
        },
      }).success,
    ).toBe(false);

    expect(
      AlRamlahVendorSyncCatalogHotelV2Schema.safeParse({
        vendorHotelRef: "tfc-hotel:1",
        name: over160,
        city: "makkah",
        stars: 4,
        distanceMeters: 400,
        isShuttle: false,
        road: null,
      }).success,
    ).toBe(false);

    expect(
      AlRamlahVendorSyncPackageV2Schema.safeParse({
        ...syncedPkg,
        makkahHotel: {
          name: over160,
          stars: 4,
          distanceMeters: 400,
          isShuttle: false,
          road: null,
        },
      }).success,
    ).toBe(false);
  });

  it("shares ownGroups cache so /api/group-ticketing is fetched only once per export even with refresh: true", async () => {
    await fetchRawOwnGroupTickets(false);
    await fetchRawGroupTickets(false);
    expect(apiCalls.filter((p) => p === "/api/group-ticketing")).toHaveLength(1);

    apiCalls.length = 0;
    clearGroupTicketsCache();

    const core = new LocalCore();
    const exported = (await core.export_alramlah({
      includePackages: true,
      includeTickets: true,
      refresh: true,
    })) as AlRamlahVendorSyncPayloadV2;

    expect(apiCalls.filter((p) => p === "/api/group-ticketing")).toHaveLength(1);
    expect(apiCalls.filter((p) => p === "/api/sector/getUnifiedGroups")).toHaveLength(1);
    expect(apiCalls.filter((p) => p === "/api/sector/getMargin")).toHaveLength(1);
    expect(apiCalls.filter((p) => p === "/api/umrahpackages/")).toHaveLength(1);
    expect(exported.packages).toHaveLength(1);
    expect(exported.packages[0]?.seatsAvailable).toBe(14);
    expect(exported.tickets).toHaveLength(2);
  });
});
