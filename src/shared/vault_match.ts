/**
 * Rank vault logins for a page using URL plus stored title, notes, tags,
 * extra fields, and an optional username already typed on the page.
 *
 * URL matches stay strongest. Title / notes / tags can recover logins that
 * have no URL, or boost the right account when several URLs match.
 * Unrelated vault items are never dumped into the suggestion list.
 */

import {
  bestEntryScore,
  effectivePort,
  type UrlMatchScore,
} from "./url_match";

export type LoginMatchFields = {
  urls?: string[];
  title?: string;
  notes?: string;
  tags?: string[];
  username?: string;
  fields?: Array<{ type?: string; value?: string }>;
};

export type PageMatchContext = {
  href: string;
  pageTitle?: string;
  username?: string;
};

const GENERIC_SITE_TOKENS = new Set([
  "www",
  "app",
  "mail",
  "login",
  "account",
  "accounts",
  "home",
  "user",
  "auth",
  "secure",
  "portal",
  "admin",
  "web",
  "online",
  "signin",
  "signup",
  "live",
  "cloud",
]);

const HOST_TOKEN_RE =
  /(?:https?:\/\/)?(?:www\.)?([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)(?::(\d{2,5}))?/gi;

function parsePage(href: string): URL | null {
  try {
    return new URL(href.startsWith("http") ? href : `https://${href}`);
  } catch {
    return null;
  }
}

function stripWww(host: string): string {
  return host.toLowerCase().replace(/^www\./, "");
}

function siteLabel(host: string): string {
  const parts = stripWww(host).split(".").filter(Boolean);
  if (parts.length >= 2) return parts[parts.length - 2] ?? "";
  return parts[0] ?? "";
}

function isIpHost(host: string): boolean {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(":");
}

function extraFieldText(
  fields: LoginMatchFields["fields"],
): string {
  if (!fields?.length) return "";
  return fields
    .map((f) => `${f.type ?? ""} ${f.value ?? ""}`.trim())
    .filter(Boolean)
    .join(" ");
}

function vaultText(entry: LoginMatchFields): {
  title: string;
  notes: string;
  tags: string;
  extras: string;
  all: string;
} {
  const title = (entry.title ?? "").trim();
  const notes = (entry.notes ?? "").trim();
  const tags = (entry.tags ?? []).join(" ");
  const extras = extraFieldText(entry.fields);
  return {
    title,
    notes,
    tags,
    extras,
    all: [title, notes, tags, extras].filter(Boolean).join("\n"),
  };
}

function hostMentioned(text: string, host: string, port: number): boolean {
  if (!text || !host) return false;
  const hay = text.toLowerCase();
  const needle = stripWww(host);
  if (!needle) return false;

  HOST_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  let sawHost = false;
  while ((match = HOST_TOKEN_RE.exec(hay))) {
    const found = stripWww(match[1] ?? "");
    if (found !== needle && !found.endsWith(`.${needle}`) && !needle.endsWith(`.${found}`)) {
      continue;
    }
    sawHost = true;
    const mentionedPort = match[2] ? Number(match[2]) : null;
    if (mentionedPort != null && mentionedPort !== port) {
      return false;
    }
    if (mentionedPort == null || mentionedPort === port) return true;
  }
  if (sawHost) return false;

  const bounded = new RegExp(
    `(^|[^a-z0-9.-])${needle.replace(/\./g, "\\.")}([^a-z0-9.-]|$)`,
    "i",
  );
  return bounded.test(hay);
}

function titleHasSiteToken(title: string, host: string): boolean {
  const label = siteLabel(host);
  if (label.length < 4 || GENERIC_SITE_TOKENS.has(label) || isIpHost(host)) {
    return false;
  }
  const re = new RegExp(`(^|[^a-z0-9])${label}([^a-z0-9]|$)`, "i");
  return re.test(title);
}

function pageTitleBoost(entryTitle: string, pageTitle: string | undefined): number {
  const a = entryTitle.trim().toLowerCase();
  const b = (pageTitle ?? "").trim().toLowerCase();
  if (!a || !b || a.length < 3 || b.length < 3) return 0;
  if (a === b) return 8;
  if (b.includes(a) || a.includes(b)) return 4;
  return 0;
}

function usernameBoost(entryUser: string | undefined, pageUser: string | undefined): number {
  const a = (entryUser ?? "").trim().toLowerCase();
  const b = (pageUser ?? "").trim().toLowerCase();
  if (!a || !b) return 0;
  if (a === b) return 40;
  if (a.startsWith(b) || b.startsWith(a)) return 12;
  return 0;
}

/**
 * Combined score. 0 = do not suggest.
 * URL quality occupies the high bits so a real URL match always outranks
 * a title/notes-only recovery.
 */
export function scoreLoginMatch(
  entry: LoginMatchFields,
  page: PageMatchContext,
): number {
  const parsed = parsePage(page.href);
  if (!parsed || !parsed.hostname) return 0;

  const urlScore: UrlMatchScore = bestEntryScore(entry.urls ?? [], page.href);
  const host = parsed.hostname;
  const port = effectivePort(parsed);
  const text = vaultText(entry);

  let textScore = 0;
  if (hostMentioned(text.title, host, port) || titleHasSiteToken(text.title, host)) {
    textScore = Math.max(textScore, 3);
  }
  if (hostMentioned(text.tags, host, port) || titleHasSiteToken(text.tags, host)) {
    textScore = Math.max(textScore, 2);
  }
  if (hostMentioned(text.notes, host, port) || hostMentioned(text.extras, host, port)) {
    textScore = Math.max(textScore, 2);
  }

  if (urlScore === 0 && textScore === 0) return 0;

  let score = urlScore * 100 + textScore * 10;
  if (urlScore > 0) {
    if (hostMentioned(text.title, host, port) || titleHasSiteToken(text.title, host)) {
      score += 6;
    }
    if (hostMentioned(text.notes, host, port)) score += 3;
  }
  score += pageTitleBoost(text.title, page.pageTitle);
  score += usernameBoost(entry.username, page.username);
  return score;
}

export function matchAndRankLogins<T extends LoginMatchFields>(
  items: T[],
  page: PageMatchContext | string,
): T[] {
  const ctx: PageMatchContext =
    typeof page === "string" ? { href: page } : page;
  const scored: Array<{ item: T; score: number }> = [];
  for (const item of items) {
    const score = scoreLoginMatch(item, ctx);
    if (score > 0) scored.push({ item, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.map((s) => s.item);
}
