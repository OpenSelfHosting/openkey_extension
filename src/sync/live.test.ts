import { describe, expect, it } from "vitest";
import { syncLiveWebSocketUrl } from "./live";

describe("syncLiveWebSocketUrl", () => {
  it("maps http(s) API roots to the live socket", () => {
    expect(syncLiveWebSocketUrl("http://localhost:8000")).toBe(
      "ws://localhost:8000/sync/live",
    );
    expect(syncLiveWebSocketUrl("https://vault.example/api/")).toBe(
      "wss://vault.example/api/sync/live",
    );
  });
});
