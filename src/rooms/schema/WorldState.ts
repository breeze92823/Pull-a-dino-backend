import { schema, t, type SchemaType } from "@colyseus/schema";

// The live roster: who is in the room and what the others draw of them (presence.ts). Durable
// progress lives in Mongo (src/db.ts). To sync something new about a player, add a field here
// and accept it in a WorldRoom message.
export const PlayerState = schema(
  {
    username: t.string().default(""), // display name (the verified Boxity name when signed in)
    signedIn: t.boolean().default(false), // has a verified Boxity account: only those are saved
    uid: t.string().default(""), // Boxity account id ("" = guest): chat bubbles are keyed by it
    pfp: t.string().default(""), // Bloxity profile picture URL ("" = none)
    // Presence (pose / look / emote messages).
    x: t.float32().default(0), // feet, m
    y: t.float32().default(0),
    z: t.float32().default(0),
    yaw: t.float32().default(0), // facing, rad
    speed: t.float32().default(0), // m/s, drives the walk cycle
    grounded: t.boolean().default(true),
    anim: t.string().default(""), // "" | aim | windup | throw | bench | carry
    harpoon: t.string().default("rusty"), // held harpoon (the server's ladder)
    look: t.string().default(""), // Bloxity look JSON (ids only), "" = default avatar
    emote: t.string().default(""), // Boxity emote id playing ("" = none)
    emoteSeq: t.number().default(0), // ticks on every emote, so a repeat still plays
    // The player's own plot in the hub (0..PLOT_COUNT-1, -1 = none yet), given by the server, and
    // the dinos set down on it: "dinoId:spot,dinoId:spot" (presence.ts applyPlotDinos).
    plot: t.int8().default(-1),
    plotDinos: t.string().default(""),
  },
  "PlayerState",
);
export type PlayerState = SchemaType<typeof PlayerState>;

export const WorldState = schema(
  {
    players: t.map(PlayerState), // keyed by sessionId
  },
  "WorldState",
);
export type WorldState = SchemaType<typeof WorldState>;
