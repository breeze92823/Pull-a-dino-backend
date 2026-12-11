import { boxityEnv, boxityPost, hosted, legionId } from "./env.js";

// Profile stats ("Only in this game") and the Boxity leaderboards, reported by this server every
// ~30-60 s and on shutdown for the signed-in players it holds. No-op without Boxity hosting.
//
// Stats read SERVER-OWNED state only (the harpoon ladder, the daily streak, wheel spins the server
// rolled): Boxity missions can pay real currency from these numbers. The leaderboards rank the
// player's saved records (furthest throw, rarest pull, cash earned, dinos found). Dino Harpoon's
// gameplay runs in the browser, so those come from the bounded save (sanitize.ts), not from a
// server simulation: see the root BLOXITY_CODE_METADATA.md.

export const STAT_DEFS = [
  { key: "harpoon_tier", label: "Harpoon tier", type: "number", sortOrder: 1 },
  { key: "daily_streak", label: "Daily streak", type: "number", sortOrder: 2 },
  { key: "wheel_spins", label: "Wheel spins", type: "number", sortOrder: 3 },
] as const;
const STAT_MAX = 1_000_000_000; // type number ceiling (above it Boxity rejects, never clamps)

export const BOARDS = [
  { id: "furthest-throw", label: "Furthest throw (m)", order: "desc", mode: "best", format: "number", reset: "none" },
  { id: "rarest-pull", label: "Rarest pull (1 in N)", order: "desc", mode: "best", format: "compact", reset: "none" },
  { id: "cash-earned", label: "Cash earned", order: "desc", mode: "best", format: "compact", reset: "none" },
  { id: "dinos-found", label: "Dinos found", order: "desc", mode: "best", format: "number", reset: "none" },
] as const;

export interface Reportable {
  stats: { harpoon_tier: number; daily_streak: number; wheel_spins: number };
  scores: { "furthest-throw": number; "rarest-pull": number; "cash-earned": number; "dinos-found": number };
}

// accountId -> latest values, kept by WorldRoom for every signed-in player it holds.
const online = new Map<string, Reportable>();
const dirty = new Set<string>();
export function track(accountId: string, r: Reportable) {
  if (!accountId) return;
  online.set(accountId, r);
  dirty.add(accountId);
}
export function untrack(accountId: string) {
  // One last report for a player who left (flush below picks them up first).
  if (dirty.has(accountId)) void flush().finally(() => online.delete(accountId));
  else online.delete(accountId);
}

const ok = (v: unknown, max: number): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max;

async function reportStats(ids: string[]) {
  const e = boxityEnv();
  for (let i = 0; i < ids.length; i += 200) {
    const players = ids.slice(i, i + 200).map((id) => {
      const values: Record<string, number> = {};
      for (const [k, v] of Object.entries(online.get(id)!.stats)) if (ok(v, STAT_MAX)) values[k] = Math.floor(v);
      return { userId: legionId(id), values };
    });
    const r = await boxityPost(`/v1/games/${e.gameId}/stats`, { definitions: STAT_DEFS, players });
    if (r) console.log("[stats]", r.status, JSON.stringify(r.json));
  }
}

async function reportScores(ids: string[]) {
  const e = boxityEnv();
  const scores = ids.flatMap((id) =>
    Object.entries(online.get(id)!.scores)
      .filter(([, v]) => ok(v, Number.MAX_SAFE_INTEGER) && v > 0)
      .map(([board, score]) => ({ board, userId: legionId(id), score })),
  );
  for (let i = 0; i < scores.length; i += 200) {
    const r = await boxityPost(`/v1/leaderboards/hosted/${e.gameId}/report`, { boards: BOARDS, scores: scores.slice(i, i + 200) });
    if (r) console.log("[leaderboards]", r.status, JSON.stringify(r.json?.dropped ?? r.json));
  }
}

let flushing: Promise<void> | null = null;
export function flush(): Promise<void> {
  if (!hosted() || !dirty.size) return Promise.resolve();
  return (flushing ??= (async () => {
    const ids = [...dirty].filter((id) => online.has(id));
    dirty.clear();
    try {
      await reportStats(ids);
      await reportScores(ids);
    } catch (err) {
      console.warn("[reports] flush failed", err);
    }
  })().finally(() => (flushing = null)));
}

export function installReports(): void {
  if (!hosted()) return;
  setInterval(() => void flush(), 30_000).unref();
  const last = (): void => void flush();
  process.once("SIGTERM", last);
  process.once("beforeExit", last);
}

// Rewarded ads: a reward the server grants (an extra wheel spin) needs Boxity's one-time reward
// token, verified here. True only for a valid token for this game.
let rewardVerifier: ((token: string) => Promise<boolean>) | null = null;
export function __setRewardVerifierForTest(fn: ((token: string) => Promise<boolean>) | null) {
  rewardVerifier = fn;
}
export async function verifyReward(token: unknown): Promise<boolean> {
  if (typeof token !== "string" || !token || token.length > 4096) return false;
  if (rewardVerifier) return rewardVerifier(token);
  const e = boxityEnv();
  try {
    const res = await fetch(`${e.apiUrl}/v1/ads/reward/verify`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(e.reportToken ? { authorization: `Bearer ${e.reportToken}` } : {}) },
      body: JSON.stringify({ gameSlug: e.gameSlug, rewardToken: token }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return false;
    const json: any = await res.json();
    return json?.valid === true;
  } catch {
    return false;
  }
}
