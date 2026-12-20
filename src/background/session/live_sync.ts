/**
 * Keep the unlocked extension vault aligned with the API / desktop app.
 */
import { getServerRevision, getSettings } from "../../db/store";
import { nativeRequest } from "../../native/bridge";
import { fetchServerRevision, syncLiveWebSocketUrl } from "../../sync/live";
import { sessionLooksUnlocked } from "../../shared/types";
import { getSession } from "./state";
import { syncNow } from "./sync";

async function unlocked(): Promise<boolean> {
  return sessionLooksUnlocked(await getSession());
}

const POLL_MS = 1500;
const NATIVE_POLL_MS = 800;
const RECONNECT_MS = 2000;
const ALARM_NAME = "live-sync";

let wanted = false;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let nativeTimer: ReturnType<typeof setInterval> | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let socket: WebSocket | null = null;
let lastNativeGeneration = -1;
let pullInflight: Promise<void> | null = null;
let lastStandalonePullAt = 0;

async function broadcastVaultUpdated(): Promise<void> {
  try {
    await chrome.runtime.sendMessage({ type: "VAULT_UPDATED" });
  } catch {
    /* popup closed */
  }
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (tab.id == null) continue;
      try {
        await chrome.tabs.sendMessage(tab.id, { type: "VAULT_UPDATED" });
      } catch {
        /* no content script */
      }
    }
  } catch {
    /* ignore */
  }
}

async function pullStandalone(force = false): Promise<void> {
  if (!(await unlocked())) return;
  const session = await getSession();
  if (session.mode === "native") return;
  const settings = await getSettings();
  if (!settings.accessToken || !settings.serverUrl) return;
  if (!force && Date.now() - lastStandalonePullAt < 800) return;
  if (pullInflight) return pullInflight;
  pullInflight = (async () => {
    try {
      if (!force) {
        const remote = await fetchServerRevision(settings);
        const local = await getServerRevision();
        if (remote != null && remote <= local) return;
      }
      await syncNow();
      lastStandalonePullAt = Date.now();
      await broadcastVaultUpdated();
    } catch {
      /* offline / locked — next tick retries */
    } finally {
      pullInflight = null;
    }
  })();
  return pullInflight;
}

function closeSocket(): void {
  const current = socket;
  socket = null;
  if (!current) return;
  try {
    current.close();
  } catch {
    /* ignore */
  }
}

function scheduleReconnect(): void {
  if (!wanted) return;
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connectSocket();
  }, RECONNECT_MS);
}

async function connectSocket(): Promise<void> {
  if (!wanted || socket) return;
  const session = await getSession();
  if (session.mode === "native") return;
  const settings = await getSettings();
  if (!settings.serverUrl || !settings.accessToken) return;
  try {
    const ws = new WebSocket(syncLiveWebSocketUrl(settings.serverUrl));
    socket = ws;
    ws.addEventListener("open", () => {
      ws.send(
        JSON.stringify({
          type: "auth",
          access_token: settings.accessToken,
        }),
      );
    });
    ws.addEventListener("message", (event) => {
      try {
        const message = JSON.parse(String(event.data)) as {
          type?: string;
          server_revision?: number;
        };
        if (message.type === "pong") return;
        void pullStandalone(message.type === "vault");
      } catch {
        void pullStandalone(true);
      }
    });
    ws.addEventListener("close", () => {
      if (socket === ws) socket = null;
      scheduleReconnect();
    });
    ws.addEventListener("error", () => {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    });
  } catch {
    scheduleReconnect();
  }
}

async function pollNativeGeneration(): Promise<void> {
  if (!(await unlocked())) return;
  const session = await getSession();
  if (session.mode !== "native") return;
  const res = await nativeRequest({ type: "ping" });
  if (!res.ok) return;
  const generation =
    "vaultGeneration" in res && typeof res.vaultGeneration === "number"
      ? res.vaultGeneration
      : 0;
  const appUnlocked = "unlocked" in res && res.unlocked === true;
  if (!appUnlocked) return;
  if (lastNativeGeneration < 0) {
    lastNativeGeneration = generation;
    return;
  }
  if (generation !== lastNativeGeneration) {
    lastNativeGeneration = generation;
    await broadcastVaultUpdated();
  }
}

function startTimers(mode: "native" | "standalone" | null | undefined): void {
  stopTimers();
  if (mode === "native") {
    nativeTimer = setInterval(() => {
      void pollNativeGeneration();
    }, NATIVE_POLL_MS);
    void pollNativeGeneration();
    return;
  }
  pollTimer = setInterval(() => {
    void pullStandalone();
  }, POLL_MS);
  void connectSocket();
  void pullStandalone(true);
}

function stopTimers(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (nativeTimer) {
    clearInterval(nativeTimer);
    nativeTimer = null;
  }
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  closeSocket();
}

/** Begin live updates after unlock. Safe to call repeatedly. */
export async function startLiveSync(): Promise<void> {
  wanted = true;
  lastNativeGeneration = -1;
  try {
    await chrome.alarms.create(ALARM_NAME, { periodInMinutes: 1 });
  } catch {
    /* alarms unavailable */
  }
  const session = await getSession();
  startTimers(session.mode);
}

/** Stop live updates on lock. */
export async function stopLiveSync(): Promise<void> {
  wanted = false;
  lastNativeGeneration = -1;
  stopTimers();
  try {
    await chrome.alarms.clear(ALARM_NAME);
  } catch {
    /* ignore */
  }
}

/** Service-worker restart: resume if the vault is still unlocked. */
export async function resumeLiveSyncIfUnlocked(): Promise<void> {
  if (await unlocked()) await startLiveSync();
}

/** Pull remote changes before serving vault reads when the SW just woke. */
export async function syncIfStale(): Promise<void> {
  if (!(await unlocked())) return;
  const session = await getSession();
  if (session.mode === "native") {
    await pollNativeGeneration();
    return;
  }
  await pullStandalone();
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== ALARM_NAME) return;
  void (async () => {
    if (!(await unlocked())) {
      await stopLiveSync();
      return;
    }
    if (!wanted) await startLiveSync();
    else await syncIfStale();
  })();
});
