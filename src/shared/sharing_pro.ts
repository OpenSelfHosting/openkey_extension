import { nativeRequest } from "../native/bridge";

const CACHE_KEY = "okSharingPro";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export const SHARING_PRO_ERROR =
  "Sharing and organizations require OpenKey Pro. Open the official OpenKey app to subscribe or start a trial.";

type SharingProCache = {
  pro: boolean;
  sharingRequiresPro: boolean;
  at: number;
};

async function readCache(): Promise<SharingProCache | null> {
  try {
    if (typeof chrome === "undefined" || !chrome.storage?.local) return null;
    const stored = await chrome.storage.local.get(CACHE_KEY);
    const value = stored[CACHE_KEY] as SharingProCache | undefined;
    if (!value || typeof value.at !== "number") return null;
    return value;
  } catch {
    return null;
  }
}

async function writeCache(value: SharingProCache): Promise<void> {
  try {
    if (typeof chrome === "undefined" || !chrome.storage?.local) return;
    await chrome.storage.local.set({ [CACHE_KEY]: value });
  } catch {
    // Cache is a convenience for standalone mode.
  }
}

/// Sharing writes stay behind OpenKey Pro. Recipients can still accept shares.
export async function sharingWriteAllowed(): Promise<
  { ok: true } | { ok: false; error: string }
> {
  const ping = await nativeRequest({ type: "ping" });
  if (ping.ok) {
    const pro = "pro" in ping && ping.pro === true;
    const sharingRequiresPro =
      !("sharingRequiresPro" in ping) || ping.sharingRequiresPro !== false;
    await writeCache({
      pro,
      sharingRequiresPro,
      at: Date.now(),
    });
    if (!sharingRequiresPro || pro) return { ok: true };
    return { ok: false, error: SHARING_PRO_ERROR };
  }

  const cached = await readCache();
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    if (!cached.sharingRequiresPro || cached.pro) return { ok: true };
  }
  return { ok: false, error: SHARING_PRO_ERROR };
}
