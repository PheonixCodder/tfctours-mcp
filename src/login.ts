#!/usr/bin/env node
import {
  CDP_PORT,
  PROFILE_DIR,
  TFC_LOGIN_URL,
  getTfcPage,
} from "./chrome.js";
import { credentialsFilePath, hasAutoLoginCredentials } from "./auth-vault.js";

process.stderr.write(
  `Opening dedicated Chrome (CDP :${CDP_PORT}, profile ${PROFILE_DIR}) on ${TFC_LOGIN_URL}...\n`,
);

const page = await getTfcPage(TFC_LOGIN_URL);
await page.bringToFront().catch(() => undefined);

process.stderr.write(
  [
    "Chrome is open.",
    "1. Sign in to The Flight Centre Agent Portal manually (your password never enters chat or Git).",
    `   (Optional: you can also store TFC_EMAIL and TFC_PASSWORD in ${credentialsFilePath()} — currently ${hasAutoLoginCredentials() ? "configured" : "not configured"}.)`,
    "2. Once you land on https://groups.tfctours.com/dashboard, leave Chrome open and run `npm run discover`.",
    "",
  ].join("\n"),
);
process.exit(0);
