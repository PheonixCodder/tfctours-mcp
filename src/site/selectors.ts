/**
 * Centralized selectors and read-only route guards for groups.tfctours.com (CONST-SEC-01).
 * Populated initially from dashboard screenshots and enriched empirically after `npm run discover`.
 */

export const TFC_SELECTORS = {
  login: {
    emailInput: 'input[type="email"], input[name="email"], input[placeholder*="company.com" i]',
    passwordInput: 'input[type="password"], input[name="password"]',
    rememberCheckbox: 'input[type="checkbox"]',
    submitButton: 'button[type="submit"], button:has-text("Sign in")',
    captchaOr2fa:
      'iframe[src*="recaptcha" i], iframe[src*="turnstile" i], iframe[src*="hcaptcha" i], input[name*="otp" i], input[name*="code" i], input[name*="2fa" i]',
  },
  dashboard: {
    balanceText: /Balance:\s*(?:Dr|Cr)?\s*[\d,]+(?:\.\d+)?\s*PKR/i,
    topbarDropdownTriggers: [
      "Flight Bookings",
      "Group Tickets",
      "Umrah",
      "Calculators",
    ] as const,
  },
} as const;

/**
 * Hard-banned route patterns that tfctours-mcp MUST NEVER navigate to or invoke (CONST-SEC-01).
 */
export const FORBIDDEN_ROUTE_PATTERNS: readonly RegExp[] = [
  /\/finance\b/i,
  /\/logout\b/i,
  /\/sign-?out\b/i,
  /\/pay(?:ment)?\b/i,
  /\/deposit\b/i,
  /\/cancel\b/i,
  /\/confirm\b/i,
  /\/hold\b/i,
  /\/book(?:ing)?\/(?:create|new|store|submit)\b/i,
];

export function isAllowedReadOnlyUrl(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    if (!/^groups\.tfctours\.com$/i.test(u.hostname)) return false;
    return !FORBIDDEN_ROUTE_PATTERNS.some((re) => re.test(u.pathname));
  } catch {
    return false;
  }
}

export function assertReadOnlyUrl(urlStr: string): void {
  if (!isAllowedReadOnlyUrl(urlStr)) {
    throw new Error(
      `Blocked by CONST-SEC-01 read-only guard: navigation to "${urlStr}" is not permitted.`,
    );
  }
}
