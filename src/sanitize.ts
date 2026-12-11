import {
  BENCH_LEVEL_MAX, BENCH_WEIGHTS, EGG_DELETE_MAX, EGG_ZONES_MAX, BOOST_SECONDS_MAX, BOOSTS_MAX, CASH_MAX, COUNT_MAX, DINOS_MAX, DISTANCE_MAX,
  FOUND_MAX, ID_PATTERN, LABEL_MAX, MULT_MAX, ODDS_MAX, OWNED_MAX, PLAY_SECONDS_MAX, POWER_MAX, SLOTS_MAX, TUTORIAL_MAX,
} from "./constants.js";
import type { PlayerDoc, SavedBench, SavedEggs, SavedBoost, SavedDino, SavedSettings, SavedStats } from "./db.js";

export function finite(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}
export function clampNum(v: number, max: number, min = 0): number {
  return Math.min(max, Math.max(min, v));
}
export function clampInt(v: number, max: number, min = 0): number {
  return Math.min(max, Math.max(min, Math.floor(v)));
}
function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
const isId = (v: unknown): v is string => typeof v === "string" && ID_PATTERN.test(v);
const num = (v: unknown, max: number, min = 0) => (finite(v) ? clampNum(v, max, min) : min);
const int = (v: unknown, max: number, min = 0) => (finite(v) ? clampInt(v, max, min) : min);

// Catalog ids (trails): slug strings, no duplicates, bounded count.
export function sanitizeIds(raw: unknown, max = OWNED_MAX): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter(isId))].slice(0, max);
}

// Owned dinos { uid, id, slot }: slug ids, unique uids, at most DINOS_MAX, and at most one dino
// per plot spot below `slots` (a clashing or out-of-range spot goes back to the backpack).
export function sanitizeDinos(raw: unknown, slots = SLOTS_MAX): SavedDino[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedDino[] = [];
  const uids = new Set<number>();
  const spots = new Set<number>();
  for (const d of raw) {
    if (out.length >= DINOS_MAX) break;
    if (!isObject(d) || !isId(d.id) || !Number.isInteger(d.uid) || (d.uid as number) < 0 || uids.has(d.uid as number)) continue;
    uids.add(d.uid as number);
    let slot: number | null = Number.isInteger(d.slot) && (d.slot as number) >= 0 && (d.slot as number) < slots ? (d.slot as number) : null;
    if (slot !== null && spots.has(slot)) slot = null;
    if (slot !== null) spots.add(slot);
    out.push({ uid: d.uid as number, id: d.id, slot });
  }
  return out;
}

// The Index { dinoId: times pulled }: slug ids, whole positive counts, bounded size.
export function sanitizeFound(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isObject(raw)) return out;
  let n = 0;
  for (const [id, c] of Object.entries(raw)) {
    if (n >= FOUND_MAX) break;
    if (isId(id) && finite(c) && c >= 1) {
      out[id] = clampInt(c, COUNT_MAX, 1);
      n++;
    }
  }
  return out;
}

function sanitizeBoosts(raw: unknown): SavedBoost[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedBoost[] = [];
  for (const b of raw) {
    if (out.length >= BOOSTS_MAX) break;
    if (!isObject(b) || !isId(b.id) || !finite(b.left) || b.left <= 0) continue;
    const kind = b.kind === "xp" || b.kind === "dist" ? b.kind : "luck";
    const label = typeof b.label === "string" ? b.label.slice(0, LABEL_MAX) : "";
    const mult = finite(b.mult) ? b.mult : finite(b.luck) ? b.luck : 1;
    out.push({ id: b.id, label, kind, mult: clampNum(mult, MULT_MAX, 1), left: clampNum(b.left, BOOST_SECONDS_MAX) });
  }
  return out;
}

function sanitizeBench(raw: Record<string, unknown>): SavedBench {
  return {
    weight: int(raw.weight, BENCH_WEIGHTS - 1, -1),
    level: int(raw.level, BENCH_LEVEL_MAX, 1),
    xp: num(raw.xp, CASH_MAX),
    fast: raw.fast === true,
  };
}

function sanitizeStats(raw: Record<string, unknown>): SavedStats {
  return {
    throws: int(raw.throws, COUNT_MAX),
    best: num(raw.best, DISTANCE_MAX),
    bestOdds: num(raw.bestOdds, ODDS_MAX),
    earned: num(raw.earned, CASH_MAX),
    perfect: int(raw.perfect, COUNT_MAX),
  };
}

function sanitizeEggs(raw: Record<string, unknown>): SavedEggs {
  const zones: Record<string, number> = {};
  if (isObject(raw.zones)) {
    let n = 0;
    for (const [id, c] of Object.entries(raw.zones)) {
      if (n >= EGG_ZONES_MAX) break;
      if (isId(id) && finite(c) && c >= 1) {
        zones[id] = clampInt(c, COUNT_MAX);
        n++;
      }
    }
  }
  const del = Array.isArray(raw.del) ? [...new Set(raw.del.filter((r): r is number => Number.isInteger(r) && (r as number) >= 0 && (r as number) <= EGG_DELETE_MAX))] : [];
  const triple = raw.triple === true;
  const auto = raw.auto === true;
  return {
    hatched: int(raw.hatched, COUNT_MAX),
    zones,
    lucky: int(raw.lucky, COUNT_MAX),
    triple,
    octo: triple && raw.octo === true,
    fast: raw.fast === true,
    auto,
    fastOn: raw.fastOn !== false,
    autoOn: auto && raw.autoOn === true,
    del,
  };
}

function sanitizeSettings(raw: Record<string, unknown>): SavedSettings {
  const out: SavedSettings = { music: finite(raw.music) ? clampNum(raw.music, 1) : 0.7, sfx: finite(raw.sfx) ? clampNum(raw.sfx, 1) : 0.9 };
  if (isId(raw.graphics)) out.graphics = raw.graphics;
  return out;
}

// The game is client-authoritative -- no server-side gameplay validation. What IS enforced:
// shape and bounds, so a malformed payload can never corrupt this player's own Mongo document.
// A forged number can only ever affect the sender's own save. Fields the client does not own
// (harpoons, wheel spins, daily streak, leaderboard copies) are never taken from here.
export function sanitizeProgress(raw: unknown): Partial<PlayerDoc> | null {
  if (!isObject(raw)) return null;
  const out: Partial<PlayerDoc> = {};

  if (finite(raw.savedAt)) out.savedAt = clampInt(raw.savedAt, Date.now() + 10 * 60 * 1000);
  if (finite(raw.money)) out.money = clampNum(raw.money, CASH_MAX);
  if (finite(raw.power)) out.power = clampNum(raw.power, POWER_MAX);
  if (finite(raw.playTime)) out.playTime = clampNum(raw.playTime, PLAY_SECONDS_MAX);
  if (finite(raw.slots)) out.slots = clampInt(raw.slots, SLOTS_MAX, 1);
  if (finite(raw.nextUid)) out.nextUid = clampInt(raw.nextUid, COUNT_MAX, 1);
  if (finite(raw.superCount)) out.superCount = clampInt(raw.superCount, 1000);
  if (typeof raw.superReady === "boolean") out.superReady = raw.superReady;
  if (typeof raw.autoOwned === "boolean") out.autoOwned = raw.autoOwned;
  if (typeof raw.autoOn === "boolean") out.autoOn = raw.autoOn;
  if (finite(raw.nextLuck)) out.nextLuck = clampNum(raw.nextLuck, MULT_MAX, 1);
  if (finite(raw.giftAt)) out.giftAt = clampNum(raw.giftAt, PLAY_SECONDS_MAX * 2);
  if (finite(raw.chestAt)) out.chestAt = clampInt(raw.chestAt, 1e15);
  if (finite(raw.tutorial)) out.tutorial = clampInt(raw.tutorial, TUTORIAL_MAX);
  if (finite(raw.lastSeen)) out.lastSeen = clampInt(raw.lastSeen, Date.now() + 10 * 60 * 1000);

  // Trails: the equipped one must be owned; when this save doesn't carry the list, trust the id's shape only.
  if (raw.trails !== undefined) out.trails = sanitizeIds(raw.trails);
  if (isId(raw.trail) && (!out.trails || out.trails.includes(raw.trail))) out.trail = raw.trail;

  if (raw.dinos !== undefined) {
    out.dinos = sanitizeDinos(raw.dinos, out.slots ?? SLOTS_MAX);
    // The carried dino must be one in the backpack.
    const c = raw.carry;
    out.carry = Number.isInteger(c) && out.dinos.some((d) => d.uid === c && d.slot === null) ? (c as number) : null;
    // uids are never reused.
    const top = out.dinos.reduce((m, d) => Math.max(m, d.uid + 1), 1);
    if (out.nextUid !== undefined && out.nextUid < top) out.nextUid = top;
  }
  if (raw.found !== undefined) out.found = sanitizeFound(raw.found);
  if (raw.boosts !== undefined) out.boosts = sanitizeBoosts(raw.boosts);
  if (isObject(raw.bench)) out.bench = sanitizeBench(raw.bench);
  if (isObject(raw.stats)) out.stats = sanitizeStats(raw.stats);
  if (isObject(raw.settings)) out.settings = sanitizeSettings(raw.settings);
  if (isObject(raw.eggs)) out.eggs = sanitizeEggs(raw.eggs);
  return out;
}

// The leaderboard copies of a sanitized save (leaderboard.ts), stored with $max.
export function leaderboardFields(p: Partial<PlayerDoc>): Partial<Record<"best" | "bestOdds" | "earned" | "dinosFound", number>> {
  const out: Partial<Record<"best" | "bestOdds" | "earned" | "dinosFound", number>> = {};
  if (p.stats) {
    out.best = p.stats.best;
    out.bestOdds = p.stats.bestOdds;
    out.earned = p.stats.earned;
  }
  if (p.found) out.dinosFound = Object.keys(p.found).length;
  return out;
}
