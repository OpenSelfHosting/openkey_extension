/**
 * Real-time vault sync helpers: WebSocket URL + cheap revision poll.
 */
import type { Settings } from "../shared/types";
import { saveSettings } from "../db/store";

export function syncLiveWebSocketUrl(serverUrl: string): string {
  const trimmed = serverUrl.replace(/\/$/, "");
  const url = new URL(trimmed);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = `${url.pathname.replace(/\/$/, "")}/sync/live`;
  url.search = "";
  url.hash = "";
  return url.toString();
}

async function rawGet(
  settings: Settings,
  path: string,
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const root = settings.serverUrl.replace(/\/$/, "");
  const headers: Record<string, string> = { Accept: "application/json" };
  if (settings.accessToken) {
    headers.Authorization = `Bearer ${settings.accessToken}`;
  }
  const res = await fetch(`${root}${path}`, { method: "GET", headers });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = { detail: text };
    }
  }
  return { ok: res.ok, status: res.status, data };
}

async function tryRefresh(settings: Settings): Promise<Settings | null> {
  if (!settings.refreshToken) return null;
  const root = settings.serverUrl.replace(/\/$/, "");
  const res = await fetch(`${root}/auth/refresh`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: settings.refreshToken }),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
  };
  if (!data.access_token || !data.refresh_token) return null;
  return saveSettings({
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
  });
}

/** Returns the server vault cursor, or `null` when the endpoint is missing. */
export async function fetchServerRevision(
  settings: Settings,
): Promise<number | null> {
  let current = settings;
  let result = await rawGet(current, "/sync/revision");
  if (result.status === 401) {
    const refreshed = await tryRefresh(current);
    if (!refreshed) return null;
    current = refreshed;
    result = await rawGet(current, "/sync/revision");
  }
  if (result.status === 404) return null;
  if (!result.ok) {
    throw new Error(
      typeof result.data.detail === "string"
        ? result.data.detail
        : `HTTP ${result.status}`,
    );
  }
  const revision = result.data.server_revision;
  return typeof revision === "number" && revision >= 0 ? revision : 0;
}
