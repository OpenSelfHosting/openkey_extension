import { describe, expect, it } from "vitest";
import { matchAndRankLogins, scoreLoginMatch } from "./vault_match";

describe("vault_match", () => {
  const github = "https://github.com/login";

  it("ranks an exact URL match above a title-only recovery", () => {
    const ranked = matchAndRankLogins(
      [
        { id: "title", urls: [], title: "GitHub", username: "a" },
        {
          id: "url",
          urls: ["https://github.com/login"],
          title: "Work",
          username: "b",
        },
      ],
      github,
    );
    expect(ranked.map((r) => r.id)).toEqual(["url", "title"]);
  });

  it("recovers a login that has no URL when the title names the site", () => {
    expect(
      scoreLoginMatch({ urls: [], title: "GitHub personal" }, { href: github }),
    ).toBeGreaterThan(0);
    expect(
      matchAndRankLogins(
        [{ id: "gh", urls: [], title: "GitHub personal" }],
        github,
      ).map((r) => r.id),
    ).toEqual(["gh"]);
  });

  it("recovers a login from a URL stored in notes", () => {
    const ranked = matchAndRankLogins(
      [
        {
          id: "notes",
          urls: [],
          title: "Lab",
          notes: "Use https://git.example.com:8444/ for the staging box",
        },
      ],
      "https://git.example.com:8444/login",
    );
    expect(ranked.map((r) => r.id)).toEqual(["notes"]);
  });

  it("does not recover a notes URL on a different port", () => {
    expect(
      scoreLoginMatch(
        {
          urls: [],
          title: "Lab",
          notes: "https://git.example.com:5678/",
        },
        { href: "https://git.example.com:8444/login" },
      ),
    ).toBe(0);
  });

  it("does not suggest an unrelated vault item", () => {
    expect(
      scoreLoginMatch(
        { urls: ["https://bank.example/"], title: "Bank", notes: "savings" },
        { href: github },
      ),
    ).toBe(0);
  });

  it("does not treat a short generic title as a site match", () => {
    expect(
      scoreLoginMatch({ urls: [], title: "Mail" }, { href: "https://mail.google.com/" }),
    ).toBe(0);
  });

  it("prefers the account whose username is already typed", () => {
    const ranked = matchAndRankLogins(
      [
        {
          id: "other",
          urls: ["https://github.com/"],
          username: "bob",
          title: "GitHub",
        },
        {
          id: "typed",
          urls: ["https://github.com/"],
          username: "alice",
          title: "GitHub",
        },
      ],
      { href: github, username: "alice" },
    );
    expect(ranked.map((r) => r.id)).toEqual(["typed", "other"]);
  });

  it("matches a tag that contains the hostname", () => {
    expect(
      scoreLoginMatch(
        { urls: [], title: "Ops", tags: ["github.com"] },
        { href: github },
      ),
    ).toBeGreaterThan(0);
  });

  it("keeps port isolation for URL matches", () => {
    const ranked = matchAndRankLogins(
      [
        {
          id: "wrong",
          urls: ["https://main-worker-01.tail319662.ts.net:5678/"],
          title: "NAS",
        },
        {
          id: "right",
          urls: ["https://main-worker-01.tail319662.ts.net:8444/"],
          title: "NAS",
        },
      ],
      "https://main-worker-01.tail319662.ts.net:8444/#/lock",
    );
    expect(ranked.map((r) => r.id)).toEqual(["right"]);
  });
});
