import { boxityEnv, boxityPost, hosted } from "./env.js";

// Boxity events (docs.bloxity.io/#game-events): this server declares the knobs an event may turn
// (each with a range the game handles), polls the live values, and relays them to every client
// (`knobs` message), which applies the look and the rules. Boxity plans the events and draws all
// of their UI. No-op without Boxity hosting (env.ts hosted()).
// Dino Harpoon's economy is client-side, so the reward multipliers (coins, xp, luck) are applied
// by the client to the cash / bench XP / luck it earns in play (net.js -> state.js knobs).
export interface Knob {
  key: string;
  label: string;
  describe: string;
  type: "multiplier" | "number" | "color" | "choice";
  group?: "reward" | "look" | "rules";
  role?: string;
  min?: number;
  max?: number;
  step?: number;
  default: number | string;
  choices?: string[];
  visible?: boolean;
  tags: string[];
}

export const KNOBS: Knob[] = [
  { key: "coinsMultiplier", label: "Cash", describe: "Multiplies the cash every dino earns per second and every cash reward.", type: "multiplier", group: "reward", role: "coins", min: 1, max: 3, step: 0.5, default: 1, visible: true, tags: ["generous", "any", "weekend"] },
  { key: "xpMultiplier", label: "Training XP", describe: "Multiplies the bench-press XP that levels up throw power.", type: "multiplier", group: "reward", role: "xp", min: 1, max: 3, step: 0.5, default: 1, visible: true, tags: ["generous", "any", "weekend"] },
  { key: "luckMultiplier", label: "Luck", describe: "Multiplies the luck of every throw, so rarer dinos are pulled more often.", type: "multiplier", group: "reward", min: 1, max: 3, step: 0.5, default: 1, visible: true, tags: ["generous", "any", "weekend", "festive"] },
  { key: "skyColor", label: "Sky colour", describe: "Tints the sky dome.", type: "color", group: "look", role: "skyColor", default: "", tags: ["festive", "spooky", "cozy", "any"] },
  { key: "fogColor", label: "Fog colour", describe: "Colour of the distance fog.", type: "color", group: "look", role: "fogColor", default: "", tags: ["spooky", "cozy", "winter", "halloween"] },
  { key: "lightTint", label: "Light tint", describe: "Tints the sunlight.", type: "color", group: "look", role: "lightTint", default: "", tags: ["festive", "spooky", "cozy", "any"] },
  { key: "fogDensity", label: "Fog", describe: "How thick the fog is (0 = the normal view distance).", type: "number", group: "look", min: 0, max: 1, step: 0.1, default: 0, tags: ["spooky", "cozy", "halloween", "winter"] },
  { key: "lightIntensity", label: "Brightness", describe: "Overall light level of the world.", type: "number", group: "look", min: 0.4, max: 1.4, step: 0.1, default: 1, tags: ["spooky", "cozy", "any"] },
  { key: "timeOfDay", label: "Time of day", describe: "Day, sunset or night sky and lighting.", type: "choice", group: "look", role: "timeOfDay", choices: ["day", "sunset", "night"], default: "day", tags: ["spooky", "cozy", "halloween", "any"] },
  { key: "moveSpeed", label: "Run speed", describe: "How fast players walk and sprint around the hub.", type: "number", group: "rules", min: 0.8, max: 1.5, step: 0.1, default: 1, visible: true, tags: ["chaotic", "easier", "any"] },
  { key: "jumpPower", label: "Jump", describe: "How high players jump.", type: "number", group: "rules", min: 0.8, max: 1.5, step: 0.1, default: 1, visible: true, tags: ["chaotic", "any"] },
  { key: "gravity", label: "Gravity", describe: "Lower = floatier jumps.", type: "number", group: "rules", min: 0.5, max: 1, step: 0.1, default: 1, visible: true, tags: ["chaotic", "any", "summer"] },
];

type Values = Record<string, number | string>;
const defaults = (): Values => Object.fromEntries(KNOBS.map((k) => [k.key, k.default]));
let values: Values = defaults();
let events: { id: string; name: string; emoji?: string; endsAt?: string | number }[] = [];
let version: unknown = null;
const listeners = new Set<() => void>();

export const knob = (key: string) => values[key] ?? KNOBS.find((k) => k.key === key)?.default;
export const knobValues = () => ({ ...values });
export const liveEvents = () => events.slice();
export function onKnobsChange(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
// What clients get (`knobs` message).
export const knobsMessage = () => ({ knobs: knobValues(), events: liveEvents() });

// Adds a reward through the event multiplier: max(base, round(base x <field>Multiplier)).
export function reward(target: Record<string, number>, field: string, base: number): number {
  const m = Number(knob(`${field}Multiplier`)) || 1;
  const add = Math.max(base, Math.round(base * m));
  target[field] = (target[field] ?? 0) + add;
  return add;
}

const path = (p: string) => `/v1/game-events/hosted/${boxityEnv().gameId}/${p}`;

async function declare(): Promise<boolean> {
  const r = await boxityPost(path("declare"), { gameSlug: boxityEnv().gameSlug, knobs: KNOBS });
  if (!r) return false;
  if (r.status === 401 || r.status === 403) {
    console.warn(`[events] declare refused (${r.status}); events stay off`);
    return true; // stop retrying
  }
  if (r.status >= 300) return false;
  const rejected = r.json?.rejected;
  console.log("[events] knobs declared", rejected && Object.keys(rejected).length ? { rejected } : "(none rejected)");
  return true;
}

async function poll(): Promise<number> {
  const e = boxityEnv();
  try {
    const res = await fetch(`${e.apiUrl}${path("active")}?gameSlug=${encodeURIComponent(e.gameSlug)}`, {
      headers: { authorization: `Bearer ${e.reportToken}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return 60;
    const json: any = await res.json();
    if (json?.version !== version) {
      version = json?.version;
      const next = defaults();
      for (const k of KNOBS) if (json?.knobs?.[k.key] !== undefined) next[k.key] = json.knobs[k.key];
      values = next;
      events = Array.isArray(json?.events) ? json.events : [];
      for (const fn of listeners) {
        try {
          fn();
        } catch {
          // A listener never stops the loop.
        }
      }
    }
    return Math.max(15, Number(json?.pollSeconds) || 60);
  } catch {
    return 60;
  }
}

export function installEvents(): void {
  if (!hosted()) return;
  const start = async (): Promise<void> => {
    if (!(await declare())) return void setTimeout(start, 30_000).unref();
    const loop = async (): Promise<void> => void setTimeout(loop, (await poll()) * 1000).unref();
    void loop();
  };
  void start();
}
