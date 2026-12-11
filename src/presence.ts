import { ANIMS, EMOTE_ID_MAX, HARPOON_IDS, ID_PATTERN, LOOK_MAX_LEN, PLOT_COUNT, PLOT_DINOS_MAX, POSE_BOUNDS } from "./constants.js";
import type { MapSchema } from "@colyseus/schema";
import type { PlayerState } from "./rooms/schema/WorldState.js";

// Presence: what the other clients need to draw a player in the hub (client remotePlayers.js).
// Relayed through the roster as sent, only bounded: it is purely cosmetic.

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const harpoons: readonly string[] = HARPOON_IDS;
const anims: readonly string[] = ANIMS;

// `pose` { x, y, z, yaw, speed, grounded, anim }: feet position (m), facing (rad), speed (m/s),
// on the ground, and what the player is doing ("" walk/idle | aim | windup | throw | bench | carry).
export function applyPose(p: PlayerState, msg: unknown): void {
  if (!msg || typeof msg !== "object") return;
  const m = msg as Record<string, unknown>;
  const b = POSE_BOUNDS;
  if (finite(m.x)) p.x = clamp(m.x, -b.xz, b.xz);
  if (finite(m.y)) p.y = clamp(m.y, -b.y, b.y);
  if (finite(m.z)) p.z = clamp(m.z, -b.xz, b.xz);
  if (finite(m.yaw)) p.yaw = Math.atan2(Math.sin(m.yaw), Math.cos(m.yaw));
  if (finite(m.speed)) p.speed = clamp(m.speed, 0, b.speed);
  if (typeof m.grounded === "boolean") p.grounded = m.grounded;
  if (typeof m.anim === "string" && anims.includes(m.anim)) p.anim = m.anim;
}

// `look` { look }: the Bloxity look as an opaque JSON string (ids only), "" = the default avatar.
export function applyLook(p: PlayerState, msg: unknown): void {
  const l = (msg as { look?: unknown })?.look;
  if (typeof l === "string" && l.length <= LOOK_MAX_LEN) p.look = l;
}

// `emote` { id }: a Boxity emote catalogue id ("" = stop). emoteSeq ticks so the same emote
// played twice still reaches everyone.
export function applyEmote(p: PlayerState, msg: unknown): void {
  const id = (msg as { id?: unknown })?.id;
  if (typeof id !== "string" || id.length > EMOTE_ID_MAX || !/^[A-Za-z0-9_-]*$/.test(id)) return;
  p.emote = id;
  p.emoteSeq = (p.emoteSeq + 1) % 1_000_000;
}

// The harpoon the player holds (the server's own ladder decides it).
export function setHeldHarpoon(p: PlayerState, id: string): void {
  if (harpoons.includes(id)) p.harpoon = id;
}

// `plotDinos` { dinos: [{ id, slot }] }: the dinos set down on the sender's plot (dino catalogue
// ids, plot spots 0..PLOT_DINOS_MAX-1, one dino per spot), drawn there for everyone.
export function applyPlotDinos(p: PlayerState, msg: unknown): void {
  const list = (msg as { dinos?: unknown })?.dinos;
  if (!Array.isArray(list)) return;
  const spots = new Set<number>();
  const out: string[] = [];
  for (const d of list) {
    if (out.length >= PLOT_DINOS_MAX) break;
    const id = (d as { id?: unknown })?.id;
    const slot = (d as { slot?: unknown })?.slot;
    if (typeof id !== "string" || !ID_PATTERN.test(id) || !Number.isInteger(slot)) continue;
    if ((slot as number) < 0 || (slot as number) >= PLOT_DINOS_MAX || spots.has(slot as number)) continue;
    spots.add(slot as number);
    out.push(`${id}:${slot}`);
  }
  p.plotDinos = out.join(",");
}

// The lowest plot nobody in the room holds (-1 when all are taken: the room is full anyway).
export function freePlot(players: MapSchema<PlayerState> | Map<string, PlayerState>): number {
  const taken = new Set<number>();
  players.forEach((p) => taken.add(p.plot));
  for (let i = 0; i < PLOT_COUNT; i++) if (!taken.has(i)) return i;
  return -1;
}
