import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, join } from "node:path";

export const IS_MAC = process.platform === "darwin";
export const IS_WIN = process.platform === "win32";

export const HOME_DIR =
  process.env.TFC_MCP_HOME ?? join(homedir(), ".tfctours-mcp");
export const OUTPUT_ROOT =
  process.env.TFC_MCP_OUTPUT ?? join(HOME_DIR, "exports");

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function formatPktTimestamp(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const pick = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "00";
  const rawHour = Number(pick("hour"));
  const hour = Number.isFinite(rawHour)
    ? String(rawHour % 24).padStart(2, "0")
    : "00";
  return `${pick("year")}-${pick("month")}-${pick("day")} ${hour}:${pick("minute")}:${pick("second")} PKT`;
}

export function getPktTodayIso(date: Date = new Date()): string {
  return formatPktTimestamp(date).slice(0, 10);
}

export function isValidIsoCalendarDate(dateStr: string): boolean {
  const match = ISO_DATE_RE.exec(dateStr.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
  );
}

export function diffIsoCalendarDays(startIso: string, endIso: string): number | null {
  if (!isValidIsoCalendarDate(startIso) || !isValidIsoCalendarDate(endIso)) {
    return null;
  }
  const startMs = Date.parse(`${startIso.trim()}T00:00:00Z`);
  const endMs = Date.parse(`${endIso.trim()}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;
  return Math.round((endMs - startMs) / 86_400_000);
}

export function atomicWriteFileSync(
  filePath: string,
  content: string,
  mode: number = 0o600,
): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  writeFileSync(tmpPath, content, { encoding: "utf8", mode });
  try {
    renameSync(tmpPath, filePath);
  } catch (err: unknown) {
    const code =
      err && typeof err === "object" && "code" in err
        ? String((err as { code?: unknown }).code)
        : "";
    if (
      code === "EPERM" ||
      code === "EACCES" ||
      code === "EBUSY" ||
      code === "EXDEV"
    ) {
      try {
        copyFileSync(tmpPath, filePath);
      } finally {
        rmSync(tmpPath, { force: true });
      }
      return;
    }
    rmSync(tmpPath, { force: true });
    throw err;
  }
}

export function chromeExecutable(): string {
  const candidates = [
    process.env.TFC_MCP_CHROME,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    process.env.LOCALAPPDATA
      ? `${process.env.LOCALAPPDATA}\\Google\\Chrome\\Application\\chrome.exe`
      : undefined,
  ].filter((p): p is string => Boolean(p));

  const found = candidates.find((p) => existsSync(p));
  if (!found) {
    throw new Error(
      "Google Chrome executable not found. Set TFC_MCP_CHROME to your chrome.exe path.",
    );
  }
  return found;
}

const psQuote = (s: string) => `'${s.replace(/'/g, "''")}'`;

export function moveToSystemBin(target: string): string {
  if (!existsSync(target)) return target;
  if (IS_MAC) {
    const bin = join(homedir(), ".Trash");
    const name = basename(target);
    const ext = extname(name);
    const dest = existsSync(join(bin, name))
      ? join(bin, `${name.slice(0, name.length - ext.length)}-${Date.now()}${ext}`)
      : join(bin, name);
    renameSync(target, dest);
    return dest;
  }
  if (IS_WIN) {
    const kind = statSync(target).isDirectory()
      ? "DeleteDirectory"
      : "DeleteFile";
    execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        `Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::${kind}(${psQuote(target)}, 'OnlyErrorDialogs', 'SendToRecycleBin')`,
      ],
      { encoding: "utf8", timeout: 30_000, windowsHide: true },
    );
    return "Recycle Bin";
  }
  const bin = join(homedir(), ".local", "share", "Trash", "files");
  mkdirSync(bin, { recursive: true });
  const dest = join(bin, `${basename(target)}-${Date.now()}`);
  renameSync(target, dest);
  return dest;
}
