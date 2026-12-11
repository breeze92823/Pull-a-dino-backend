import { boxityEnv, boxityPost, hosted, legionId } from "./env.js";

// Game Ribbons (Boxity badges): declared once at start, each player's owned set read when they
// join, awards sent when they earn one. Every rule reads SERVER-OWNED state only (the harpoon
// ladder the server orders, the daily streak on the server clock, the wheel prize the server
// rolls), never a client message. Boxity draws the popup and the lists. No-op without hosting.
export const BADGES = [
  { key: "welcome", name: "Welcome, Hunter", description: "Join Dino Harpoon.", icon: "🦖", rarity: "common" },
  { key: "first-upgrade", name: "Sharper Point", description: "Buy your first harpoon upgrade.", icon: "🔱", rarity: "common" },
  { key: "harpoon-10", name: "Harpoon Collector", description: "Own 10 harpoon tiers.", icon: "🏹", rarity: "uncommon" },
  { key: "harpoon-30", name: "Harpoon Master", description: "Own 30 harpoon tiers.", icon: "⚔️", rarity: "rare" },
  { key: "harpoon-70", name: "Omniverse", description: "Own every harpoon tier.", icon: "🌌", rarity: "legendary" },
  { key: "streak-7", name: "Full Week", description: "Claim day 7 of the daily login streak.", icon: "📅", rarity: "rare" },
  { key: "shade-rex", name: "Wheel of Shadows", description: "Win the Shade Rex on the Lucky Wheel.", icon: "🎡", rarity: "epic" },
] as const;
export type BadgeKey = (typeof BADGES)[number]["key"];

// What a player has reached, from server-owned state.
export interface BadgeFacts {
  harpoons: number; // tiers owned
  streakDay: number; // daily streak day claimed last
  wonShadeRex: boolean; // the wheel rolled "phantom" for them (just now)
}
export function earned(f: BadgeFacts): BadgeKey[] {
  const out: BadgeKey[] = ["welcome"];
  if (f.harpoons >= 2) out.push("first-upgrade");
  if (f.harpoons >= 10) out.push("harpoon-10");
  if (f.harpoons >= 30) out.push("harpoon-30");
  if (f.harpoons >= 70) out.push("harpoon-70");
  if (f.streakDay >= 7) out.push("streak-7");
  if (f.wonShadeRex) out.push("shade-rex");
  return out;
}

const path = (p: string) => `/v1/game-badges/hosted/${boxityEnv().gameId}/${p}`;
const body = (b: object) => ({ ...b, ...(process.env.BLOXITY_GAME_SLUG ? { gameSlug: process.env.BLOXITY_GAME_SLUG } : {}) });
let stopped = false;
const owned = new Map<string, Set<string>>(); // accountId -> keys (null until "owned" answered)

function refused(status: number) {
  if (status !== 401 && status !== 403) return false;
  if (!stopped) console.warn(`[badges] refused (${status}); ribbons stay off on this deploy`);
  stopped = true;
  return true;
}

export function installBadges(): void {
  if (!hosted()) return;
  const declare = async (): Promise<void> => {
    const r = await boxityPost(path("declare"), body({ badges: BADGES }));
    if (r && refused(r.status)) return;
    if (!r || r.status >= 300) return void setTimeout(declare, 30_000).unref();
    console.log("[badges] declared", BADGES.length);
  };
  void declare();
}

// A player joined: read their owned set, then award what they already reached.
export async function loadBadges(accountId: string, facts: BadgeFacts): Promise<void> {
  if (!hosted() || stopped || !accountId) return;
  const r = await boxityPost(path("owned"), body({ userIds: [legionId(accountId)] }));
  if (!r || refused(r.status) || r.status >= 300) return;
  const list = r.json?.owned?.[accountId] ?? r.json?.owned?.[legionId(accountId)] ?? [];
  owned.set(accountId, new Set(Array.isArray(list) ? list : []));
  await checkBadges(accountId, facts);
}

// Awards every badge the facts reach that the player does not have yet.
export async function checkBadges(accountId: string, facts: BadgeFacts): Promise<void> {
  const have = owned.get(accountId);
  if (!hosted() || stopped || !have) return;
  const fresh = earned(facts).filter((k) => !have.has(k));
  if (!fresh.length) return;
  for (const k of fresh) have.add(k); // sent once
  const r = await boxityPost(path("award"), body({ awards: fresh.map((key) => ({ userId: legionId(accountId), key })) }));
  if (!r || r.status >= 300) {
    if (r) refused(r.status);
    for (const k of fresh) have.delete(k); // retried next time
  }
}

export const forgetBadges = (accountId: string) => owned.delete(accountId);
