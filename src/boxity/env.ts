// Every Boxity URL and credential comes from the environment Boxity hosting injects on each
// deploy (prod or stage), never from a hostname or a hard-coded host. Falls back to prod only
// when a variable is missing. Without BLOXITY_GAME_ID / BLOXITY_REPORT_TOKEN (local dev and
// tests) every reporter below is a no-op.
const trim = (u: string) => u.replace(/\/$/, "");

export const boxityEnv = () => ({
  env: process.env.BLOXITY_ENV || "prod",
  apiUrl: trim(process.env.BLOXITY_API_URL || "https://api.bloxity.io"),
  matchmakerUrl: trim(process.env.BLOXITY_MATCHMAKER_URL || "https://play.bloxity.io"),
  portalUrl: trim(process.env.BLOXITY_PORTAL_URL || "https://bloxity.io"),
  staticUrl: trim(process.env.BLOXITY_STATIC_URL || "https://static.bloxity.io"),
  gameId: process.env.BLOXITY_GAME_ID || "",
  gameSlug: process.env.BLOXITY_GAME_SLUG || process.env.BLOXITY_GAME_ID || "dino-harpoon",
  reportToken: process.env.BLOXITY_REPORT_TOKEN || "",
});

// Deployed by Boxity hosting (the reporters run only then).
export const hosted = () => {
  const e = boxityEnv();
  return !!(e.gameId && e.reportToken);
}

// Local development only: no Boxity deploy and not a production build. Then (and only then) the
// server takes the client's own `dev-...` id, so a local Mongo keeps a test save. Never on Boxity.
export const localDev = () => !process.env.BLOXITY_GAME_ID && process.env.NODE_ENV !== "production";

// The Boxity identity for reports: "legion_<accountId>".
export const legionId = (accountId: string) => `legion_${accountId}`;

// POST JSON to a Boxity endpoint with the report token. Never throws: null on any failure.
export async function boxityPost(path: string, body: unknown, timeoutMs = 8000): Promise<{ status: number; json: any } | null> {
  const e = boxityEnv();
  if (!e.reportToken) return null;
  try {
    const res = await fetch(`${e.apiUrl}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${e.reportToken}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    let json: any = null;
    try {
      json = await res.json();
    } catch {
      // Empty body.
    }
    return { status: res.status, json };
  } catch (err) {
    console.warn(`[boxity] POST ${path} failed`, (err as Error)?.message ?? err);
    return null;
  }
}
