import { HARPOON_IDS } from "./constants.js";

// The harpoon ladder is server-authoritative for ORDER: a player owns tiers 1..n of HARPOON_IDS
// and may only buy tier n + 1 next, and only equip one they own. Cash lives in the client's own
// save, so the price is not checked here; the order and the catalog are. saveProgress never
// carries these fields: only the buyHarpoon / equipHarpoon handlers write them.

export interface HarpoonState {
  owned: number; // tiers owned (1 = just the starter)
  equipped: string; // an owned HARPOON_IDS id
}

const ids: readonly string[] = HARPOON_IDS;
export const isHarpoon = (id: unknown): id is string => typeof id === "string" && ids.includes(id);

// A saved doc's ladder: the longest owned prefix of the catalog (never below the starter), and an
// owned equipped id (else the best owned one).
export function harpoonStateFrom(doc: { harpoons?: unknown; harpoon?: unknown } | null): HarpoonState {
  const have = new Set(Array.isArray(doc?.harpoons) ? doc.harpoons.filter(isHarpoon) : []);
  have.add(ids[0]);
  let owned = 0;
  while (owned < ids.length && have.has(ids[owned])) owned++;
  const eq = doc?.harpoon;
  const equipped = isHarpoon(eq) && ids.indexOf(eq) < owned ? eq : ids[owned - 1];
  return { owned, equipped };
}

export type HarpoonRefusal = "unknown" | "order" | "owned";

// Buys `id`: it must be the next tier. Buying equips it.
export function buyHarpoon(s: HarpoonState, id: unknown): HarpoonRefusal | null {
  if (!isHarpoon(id)) return "unknown";
  const tier = ids.indexOf(id);
  if (tier < s.owned) return "owned";
  if (tier !== s.owned) return "order";
  s.owned++;
  s.equipped = id;
  return null;
}

// Equips an owned `id`.
export function equipHarpoon(s: HarpoonState, id: unknown): HarpoonRefusal | null {
  if (!isHarpoon(id)) return "unknown";
  if (ids.indexOf(id) >= s.owned) return "order";
  s.equipped = id;
  return null;
}

// What the client gets (`harpoons` / `harpoonResult`) and what is stored.
export const harpoonView = (s: HarpoonState) => ({ owned: ids.slice(0, s.owned), equipped: s.equipped });
export const harpoonFields = (s: HarpoonState) => ({ harpoons: ids.slice(0, s.owned), harpoon: s.equipped });
