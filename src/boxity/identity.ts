import { boxityEnv, localDev } from "./env.js";

// Server identity: the client sends Legion.SDK.auth.getToken() in its join / identify options and
// the server asks Boxity who it belongs to (POST {apiUrl}/v1/auth/game-token/verify). Only the
// returned user._id is ever used as an account id (saves, stats, ribbons, leaderboards). No token
// or a refused one = a guest, whatever id the client claims. The one exception is local
// development (env.ts localDev): there the client's `dev-...` id is taken so a local Mongo can
// keep a test save.
export interface Verified {
  accountId: string; // Boxity user._id ("" = guest)
  username?: string;
  outfitKey?: string; // the platform-verified outfit key, when Boxity sends one
}

const cache = new Map<string, { at: number; v: Verified }>();
const CACHE_MS = 5 * 60 * 1000;

// Test seam: replace the verify call.
let verifier: ((token: string) => Promise<Verified>) | null = null;
export function __setVerifierForTest(fn: ((token: string) => Promise<Verified>) | null) {
  verifier = fn;
  cache.clear();
}

async function verifyWithBoxity(token: string): Promise<Verified> {
  const e = boxityEnv();
  try {
    const res = await fetch(`${e.apiUrl}/v1/auth/game-token/verify`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ gameSlug: e.gameSlug }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return { accountId: "" };
    const json: any = await res.json();
    const user = json?.user;
    const id = json?.valid !== false && typeof user?._id === "string" ? user._id : "";
    // A Boxity guest has no account to save to here (the browser keeps its progress).
    if (!id || user?.isGuest === true || user?.guest === true) return { accountId: "" };
    return {
      accountId: id.slice(0, 128),
      username: typeof user.displayName === "string" ? user.displayName : typeof user.username === "string" ? user.username : undefined,
      outfitKey: typeof user.outfitKey === "string" ? user.outfitKey : undefined,
    };
  } catch (err) {
    console.warn("[identity] verify failed", (err as Error)?.message ?? err);
    return { accountId: "" };
  }
}

// Who a join / identify belongs to. `token` = the client's Boxity token; `clientId` = the id the
// client claims (used only in local development, never on Boxity).
export async function resolveIdentity(token: unknown, clientId: unknown): Promise<Verified> {
  if (typeof token === "string" && token && token.length < 8192) {
    const hit = cache.get(token);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.v;
    const v = await (verifier ?? verifyWithBoxity)(token);
    cache.set(token, { at: Date.now(), v });
    if (cache.size > 2000) cache.delete(cache.keys().next().value!);
    return v;
  }
  if (localDev() && typeof clientId === "string" && clientId && !clientId.startsWith("guest-")) return { accountId: clientId.slice(0, 128) };
  return { accountId: "" };
}
