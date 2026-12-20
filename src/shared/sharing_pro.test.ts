import { afterEach, describe, expect, it, vi } from "vitest";
import { SHARING_PRO_ERROR, sharingWriteAllowed } from "./sharing_pro";

vi.mock("../native/bridge", () => ({
  nativeRequest: vi.fn(),
}));

import { nativeRequest } from "../native/bridge";

const ping = vi.mocked(nativeRequest);

describe("sharingWriteAllowed", () => {
  afterEach(() => {
    ping.mockReset();
  });

  it("allows sharing when the desktop app reports Pro", async () => {
    ping.mockResolvedValue({
      ok: true,
      pro: true,
      sharingRequiresPro: true,
    });
    await expect(sharingWriteAllowed()).resolves.toEqual({ ok: true });
  });

  it("blocks sharing when the desktop app is free", async () => {
    ping.mockResolvedValue({
      ok: true,
      pro: false,
      sharingRequiresPro: true,
    });
    await expect(sharingWriteAllowed()).resolves.toEqual({
      ok: false,
      error: SHARING_PRO_ERROR,
    });
  });

  it("blocks standalone sharing without a recent Pro ping", async () => {
    ping.mockResolvedValue({ ok: false, error: "Native messaging unavailable" });
    await expect(sharingWriteAllowed()).resolves.toEqual({
      ok: false,
      error: SHARING_PRO_ERROR,
    });
  });
});
