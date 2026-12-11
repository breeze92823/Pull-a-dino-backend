import { matchMaker } from "colyseus";

// Boxity cross-pod room directory: pushes this pod's live rooms to the matchmaker every ~2s so
// "Open Rooms" on the game page, friend joins and join-by-id work across pods (hosting docs:
// "Cross-pod room directory"; the Boxity starter's legion-room-reporter.ts, plus logging).
// No-op unless deployed by Boxity hosting (BLOXITY_REPORT_TOKEN, MATCHMAKER_REPORT_URL,
// BLOXITY_GAME_ID), so it is safe locally. Call installRoomReporter() after listen().
// The matchmaker lists public, unlocked rooms; a full room (maxClients = ROOM_MAX_CLIENTS)
// reports locked, and Colyseus locks it by itself.

export interface RoomReport {
  podName: string;
  players: number;
  rooms: {
    colyseusRoomId: string;
    name?: string;
    clients: number;
    maxClients: number;
    locked: boolean;
    private: boolean;
    started: boolean;
    metadata?: unknown;
  }[];
}

// This pod's rooms right now.
export async function snapshot(podName: string): Promise<RoomReport> {
  const listings = await matchMaker.query({});
  const rooms = listings.map((listing) => {
    const metadata = (listing.metadata || {}) as Record<string, unknown>;
    return {
      colyseusRoomId: listing.roomId,
      name: listing.name || undefined,
      clients: listing.clients ?? 0,
      maxClients: listing.maxClients ?? 0,
      locked: !!listing.locked,
      private: !!listing.private,
      started: !!metadata.started,
      metadata: listing.metadata || undefined,
    };
  });
  const players = rooms.reduce((total, room) => total + (room.clients || 0), 0);
  return { podName, players, rooms };
}

let lastWarn = 0;
function warn(msg: string) {
  // At most once a minute: a broken directory must show up in the logs without flooding them.
  if (Date.now() - lastWarn < 60_000) return;
  lastWarn = Date.now();
  console.warn(`[rooms] ${msg}`);
}

// One report. True when the matchmaker accepted it.
export async function reportRooms(url: string, token: string, podName: string): Promise<boolean> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(await snapshot(podName)),
      signal: AbortSignal.timeout(4_000),
    });
    if (!res.ok) warn(`room directory refused the report: HTTP ${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}`);
    return res.ok;
  } catch (err) {
    warn(`room report failed: ${(err as Error)?.message ?? err}`);
    return false; // best-effort; the directory tolerates gaps
  }
}

export function installRoomReporter(): void {
  const base = process.env.MATCHMAKER_REPORT_URL;
  const token = process.env.BLOXITY_REPORT_TOKEN;
  const gameId = process.env.BLOXITY_GAME_ID;
  const podName = process.env.POD_NAME || process.env.HOSTNAME || "";
  if (!base || !token || !gameId) {
    // Expected locally; on Boxity hosting this means Open Rooms stays empty.
    const missing = [!base && "MATCHMAKER_REPORT_URL", !token && "BLOXITY_REPORT_TOKEN", !gameId && "BLOXITY_GAME_ID"].filter(Boolean);
    if (gameId) console.warn(`[rooms] room reporter OFF (missing ${missing.join(", ")}): Open Rooms will stay empty`);
    return;
  }

  const url = `${base.replace(/\/$/, "")}/${gameId}/rooms`;
  console.log(`[rooms] reporting this pod's rooms to ${url} every 2 s (pod ${podName || "?"})`);
  let first = true;
  const tick = async (): Promise<void> => {
    const ok = await reportRooms(url, token, podName);
    if (first && ok) console.log("[rooms] first room report accepted");
    if (ok) first = false;
  };

  setInterval(() => void tick(), 2000).unref();
  void tick();
}
