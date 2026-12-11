// Dino Harpoon game server. Keep in step with the client's src/config.js by hand: a contract
// change goes in both projects.
// Players per room = the hub's plots (client config.js PLOTS): every player gets their own plot.
// Boxity parties (up to 6) fit one room. Also the deploy's roomSize.
export const ROOM_MAX_CLIENTS = 6;
export const PLOT_COUNT = 6;
// Dinos set down on a plot (client PENS.max spots), relayed so the others see them.
export const PLOT_DINOS_MAX = 16;

// Longest accepted strings.
export const NAME_MAX = 64;
// Profile picture URL (Bloxity `pfp`), shown in the roster.
export const PFP_MAX_LEN = 512;

// Presence (presence.ts): what the others draw. Pose bounds (|x|, |z| up to `xz` m, y from -`y`
// to `y` m; the canyon runs ~10 km north of the hub), speed m/s, the Bloxity look JSON
// { equipped, proportions, outfitKey, characterId } (ids only, never URLs) and the emote id.
export const POSE_BOUNDS = { xz: 20000, y: 500, speed: 200 };
export const LOOK_MAX_LEN = 4000;
export const EMOTE_ID_MAX = 64;
// The animation a remote player shows besides walking (client remotePlayers.js).
export const ANIMS = ["", "aim", "windup", "throw", "bench", "carry"] as const;

// Colyseus drops the whole connection for a WebSocket message above this (default 4 KB).
// saveProgress carries every owned dino and the found map.
export const MAX_PAYLOAD_BYTES = 512 * 1024;

// Close code for a session evicted because its account joined again elsewhere. Not CONSENTED
// (4000): Colyseus also closes with that on a shutdown / redeploy, after which the client must
// rejoin, while an evicted client must not (it would evict the other tab in turn). Client net.js.
export const EVICTED_CLOSE_CODE = 4100;

// How long a dropped connection (WiFi blip, backgrounded tab) may reconnect with the same session.
export const RECONNECT_SECONDS = 20;

// Upper bounds for saved values, so a forged payload cannot store a bogus number. Generous
// ceilings, not game rules (the client's prices reach ~1e15 by zone 30).
export const CASH_MAX = 1e33; // money, cash earned
export const POWER_MAX = 1e30; // throw power
export const DISTANCE_MAX = 1e9; // furthest throw, m
export const ODDS_MAX = 1e18; // rarest pull, "1 in N"
export const COUNT_MAX = 1e12; // throws, perfect throws, times a dino was pulled, uids
export const PLAY_SECONDS_MAX = 31_536_000 * 10; // ~10 years
export const MULT_MAX = 1e6; // a boost / next-throw luck multiplier
export const BOOST_SECONDS_MAX = 86_400 * 30;

// Collections (client config.js): owned dinos (each { uid, id, slot }), dino ids in the found
// map (30 zones x 8 + exclusives), owned trails, running boosts, plot spots (PENS.max), bench
// weights (BENCH.weights), tutorial steps.
export const DINOS_MAX = 3000;
export const FOUND_MAX = 512;
export const EGG_ZONES_MAX = 64; // eggs.zones entries (the client has 30 zones)
export const EGG_DELETE_MAX = 5; // = client config.js EGG_DELETE_MAX (auto-delete up to mythic)
export const OWNED_MAX = 64;
export const BOOSTS_MAX = 32;
export const LABEL_MAX = 48;
export const SLOTS_MAX = 64;
export const BENCH_WEIGHTS = 7;
export const BENCH_LEVEL_MAX = 1e7;
export const TUTORIAL_MAX = 99;

// Lucky wheel (client WHEEL; spin.ts): one free spin every SPIN_EVERY_MS of real time, stored up
// to SPIN_CAP; a new player starts with SPIN_START. SPINS_MAX bounds a saved count.
export const SPIN_EVERY_MS = 15 * 60 * 1000; // WHEEL.freeEvery
export const SPIN_CAP = 3; // WHEEL.cap
export const SPIN_START = 1;
export const SPINS_MAX = 1e6;
// The prizes and their chances (%), the client's WHEEL.prizes ids in order. The client decides
// what each prize gives, the server only which one is won.
export const SPIN_WEDGES = [
  { id: "phantom", weight: 4 },
  { id: "cash", weight: 16 },
  { id: "training", weight: 17 },
  { id: "luck100", weight: 9 },
  { id: "luck", weight: 17 },
  { id: "strength", weight: 16 },
  { id: "range", weight: 17 },
  { id: "server", weight: 4 },
] as const;

// Daily login streak (client DAILY, daily.ts): days in one streak cycle.
export const DAILY_DAYS = 7;

// Leaderboards (leaderboard.ts; client records board): the saved doc fields ranked (furthest
// throw, rarest pull, cash earned, dinos found), rows per board and how often they are re-read.
export const LEADERBOARD_STATS = ["best", "bestOdds", "earned", "dinosFound"] as const;
export type LeaderboardStat = (typeof LEADERBOARD_STATS)[number];
export const LEADERBOARD_SIZE = 10;
export const LEADERBOARD_EVERY_MS = 60 * 1000;

// Catalog ids from the client (dinos like `mud-runner`, trails, boost ids like `wheel-luck`):
// slugs, so nothing odd is stored.
export const ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;

// The client's per-browser fallback id for players who are not signed in to Bloxity.
// Guests are never persisted.
export const GUEST_ID_PREFIX = "guest-";

// Harpoons (harpoons.ts; client config.js HARPOONS, same order): tier 1 first, owned from the
// start; the rest are bought one tier at a time, in this order. Keep in step with the client.
export const HARPOON_IDS = [
  "rusty", "wooden", "bone", "stone", "iron", "gold", "obsidian", "crystal", "amber", "lava",
  "meteor", "thunder", "cosmic", "frost", "rainbow", "void", "sun", "dragon", "shark", "galaxy",
  "angel", "omega", "aurora", "atlantis", "nebula", "royal", "samurai", "phoenix", "sovereign", "celestial",
  "eclipse", "seraph", "rift", "genesis", "infinity", "worldroot", "thunderbolt", "hades", "kraken", "emerald",
  "magma", "glacier", "storm", "venom", "jungle", "pharaoh", "viking", "ninja", "pirate", "sakura",
  "candy", "toxic", "reaper", "prism", "inferno", "titan", "lunar", "solarflare", "abyss", "diamond",
  "chrono", "cyber", "plasma", "demon", "archangel", "quasar", "leviathan", "starforge", "primordial", "omniverse",
] as const;
