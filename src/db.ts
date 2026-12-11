import { MongoClient, type Collection } from "mongodb";

import { LEADERBOARD_STATS } from "./constants.js";

// Bloxity Legion hosting injects MONGODB_URI per game+channel -- an isolated database with
// scoped credentials. A local `npm start` normally has no Mongo reachable, so a missing or
// unreachable URI must degrade to "no persistence" rather than crash the room.

// The persisted client state: the Dino Harpoon save (client state.js `S`), sent whole by
// `saveProgress` and bounded by sanitize.ts. The browser keeps a copy only as an offline
// fallback; for a signed-in player this document is the save.
export interface PlayerDoc {
  _id: string; // Bloxity user id -- see WorldRoom.ts (guests are never saved)
  username?: string; // display name as of the last save
  savedAt?: number; // client epoch ms of the snapshot (the newer of browser / server save wins)
  money?: number; // cash
  power?: number; // throw power
  trail?: string; // equipped trail (owned)
  trails?: string[]; // owned trail ids (client TRAILS)
  dinos?: SavedDino[]; // owned dinos, at most DINOS_MAX
  carry?: number | null; // uid of the dino in the player's arms (one in the backpack)
  nextUid?: number;
  found?: Record<string, number>; // dino id -> times pulled (the Index)
  slots?: number; // plot spots
  bench?: SavedBench;
  superCount?: number; // Super Throw bar
  superReady?: boolean;
  autoOwned?: boolean; // AUTO throw bought
  autoOn?: boolean;
  playTime?: number; // s played
  boosts?: SavedBoost[]; // running timed boosts
  nextLuck?: number; // luck multiplier saved for the next throw
  giftAt?: number; // play-time s when the next free gift is ready
  chestAt?: number; // epoch ms the chest opens
  tutorial?: number; // tutorial step (5+ = done)
  stats?: SavedStats;
  settings?: SavedSettings;
  eggs?: SavedEggs; // egg progress, hatch perks and switches
  // Leaderboard fields (leaderboard.ts), derived from the save by the server and only ever raised ($max).
  best?: number; // furthest throw, m
  bestOdds?: number; // rarest pull, 1 in N
  earned?: number; // cash earned
  dinosFound?: number; // distinct dinos found
  lastSeen?: number; // epoch ms of the last activity
  // Lucky wheel (spin.ts): written only by the server's `spin` handler, never by saveProgress.
  spins?: number; // free spins ready to use
  spinAt?: number; // epoch ms the next free spin arrives
  spinsTotal?: number; // wheel spins ever rolled (profile stat)
  // Harpoons (harpoons.ts): written only by the buyHarpoon / equipHarpoon handlers.
  harpoons?: string[]; // owned harpoon ids, tiers 1..n of HARPOON_IDS in order
  harpoon?: string; // the equipped one (owned)
  // Daily login streak (daily.ts): written by the server only, never by saveProgress.
  dailyDay?: number; // streak day claimed last (1..DAILY_DAYS), 0 = never
  dailyLast?: number; // UTC day index of that claim, -1 = never
  version: number;
  updatedAt: Date;
}

export interface SavedDino {
  uid: number;
  id: string; // client dino id (zone pools + EXCLUSIVE_DINOS)
  slot: number | null; // plot spot, null = in the backpack
}
export interface SavedBench {
  weight: number; // index in BENCH.weights, -1 = locked
  level: number;
  xp: number;
  fast: boolean; // FAST LIFT bought
}
export interface SavedBoost {
  id: string;
  label: string;
  kind: "luck" | "xp" | "dist";
  mult: number;
  left: number; // s
}
export interface SavedStats {
  throws: number;
  best: number;
  bestOdds: number;
  earned: number;
  perfect: number;
}
export interface SavedEggs {
  hatched: number; // eggs hatched, all time
  zones: Record<string, number>; // eggs hatched per zone id (unlocks the Golden / Rainbow eggs)
  lucky: number; // eggs toward the next lucky hatch
  triple: boolean; // hatch perks bought with cash
  octo: boolean;
  fast: boolean;
  auto: boolean;
  fastOn: boolean; // their switches
  autoOn: boolean;
  del: number[]; // RARITIES indices auto-sold on hatch (0..EGG_DELETE_MAX)
}
export interface SavedSettings {
  music: number; // 0..1
  sfx: number; // 0..1
  graphics?: string; // graphics preset name
}

let client: MongoClient | null = null;
let players: Collection<PlayerDoc> | null = null;

export async function connectDb(): Promise<void> {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.warn("[db] MONGODB_URI not set -- player progress will not persist");
    return;
  }
  try {
    client = new MongoClient(uri);
    await client.connect();
    // No dbName passed to .db() -- the injected URI already points at this game+channel's database.
    players = client.db().collection<PlayerDoc>("players");
    console.log("[db] connected to MongoDB");
    // The leaderboards sort and count by these (leaderboard.ts).
    for (const stat of LEADERBOARD_STATS) {
      players.createIndex({ [stat]: -1 }).catch((err) => console.warn(`[db] index on ${stat} failed`, err));
    }
  } catch (err) {
    console.warn("[db] connect failed -- player progress will not persist:", err);
    client = null;
    players = null;
  }
}

// Null whenever Mongo is unset/unreachable -- every caller must treat that as "skip persistence".
export function getPlayers(): Collection<PlayerDoc> | null {
  return players;
}

// Test-only seam: exercise the save/load logic against an in-memory fake collection.
export function __setPlayersForTest(fake: Collection<PlayerDoc> | null): void {
  players = fake;
}
