/** Pure capture save/update/dedupe decision (no chrome APIs). */

export type CaptureDecision =
  | { action: "none" }
  | { action: "need_unlock" }
  | { action: "save"; title: string }
  | { action: "update"; uuid: string; title: string };

export type CaptureMatch = {
  uuid: string;
  title: string;
  username: string;
  password: string;
};

export function titleFromUrl(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "") || "Login";
  } catch {
    return "Login";
  }
}

function sameUsername(existing: string, captured: string): boolean {
  return existing.trim().toLowerCase() === captured.trim().toLowerCase();
}

function updateOrNone(
  target: CaptureMatch,
  password: string,
  url: string,
): CaptureDecision {
  if (target.password === password) return { action: "none" };
  return {
    action: "update",
    uuid: target.uuid,
    title: target.title || titleFromUrl(url),
  };
}

/**
 * Decide whether a password capture should save, update, or no-op.
 * Matches are expected to already be filtered and ranked for the page.
 */
export function resolveCaptureDecision(
  input: { username: string; password: string; url: string },
  options: { unlocked: boolean; matches: CaptureMatch[] },
): CaptureDecision {
  if (!input.password) return { action: "none" };
  if (!options.unlocked) {
    return { action: "need_unlock" };
  }

  const user = input.username.trim().toLowerCase();

  if (user) {
    const sameUser = options.matches.filter((e) =>
      sameUsername(e.username, user),
    );
    if (sameUser.length) {
      const stored = sameUser.find((e) => e.password === input.password);
      if (stored) return { action: "none" };
      return updateOrNone(sameUser[0]!, input.password, input.url);
    }

    const blankUser = options.matches.filter((e) => !e.username.trim());
    if (blankUser.length === 1) {
      return updateOrNone(blankUser[0]!, input.password, input.url);
    }

    return { action: "save", title: titleFromUrl(input.url) };
  }

  const blankUser = options.matches.filter((e) => !e.username.trim());
  if (blankUser.length) {
    const stored = blankUser.find((e) => e.password === input.password);
    if (stored) return { action: "none" };
    return updateOrNone(blankUser[0]!, input.password, input.url);
  }

  if (options.matches.length === 1) {
    return updateOrNone(options.matches[0]!, input.password, input.url);
  }

  return { action: "save", title: titleFromUrl(input.url) };
}
