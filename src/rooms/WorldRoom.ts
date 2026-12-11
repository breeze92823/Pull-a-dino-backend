import { Room, Client, CloseCode } from "colyseus";
import { WorldState, PlayerState } from "./schema/WorldState.js";
import { EVICTED_CLOSE_CODE, HARPOON_IDS, LEADERBOARD_EVERY_MS, NAME_MAX, PFP_MAX_LEN, RECONNECT_SECONDS, ROOM_MAX_CLIENTS } from "../constants.js";
import { getPlayers, type PlayerDoc } from "../db.js";
import { leaderboardFields, sanitizeProgress } from "../sanitize.js";
import { accrue, rollWedge, spinStateFrom, type SpinState } from "../spin.js";
import { claimDaily, dailyFields, dailyView, readDaily, type DailyState } from "../daily.js";
import { ranksOf, topBoards } from "../leaderboard.js";
import { buyHarpoon, equipHarpoon, harpoonFields, harpoonStateFrom, harpoonView, type HarpoonState } from "../harpoons.js";
import { applyEmote, applyLook, applyPlotDinos, applyPose, freePlot, setHeldHarpoon } from "../presence.js";
import { resolveIdentity } from "../boxity/identity.js";
import { knobsMessage, onKnobsChange } from "../boxity/events.js";
import { checkBadges, forgetBadges, loadBadges, type BadgeFacts } from "../boxity/badges.js";
import { track, untrack, verifyReward, type Reportable } from "../boxity/reports.js";

function sanitizeName(raw: unknown): string {
  return typeof raw === "string" ? raw.slice(0, NAME_MAX) : "";
}

function sanitizePfp(raw: unknown): string {
  return typeof raw === "string" && raw.length <= PFP_MAX_LEN && /^https?:\/\//i.test(raw) ? raw : "";
}

type JoinOptions = { token?: unknown; userId?: unknown; username?: unknown; pfp?: unknown; pose?: unknown; look?: unknown };

/**
 * The hub room every Dino Harpoon client joins: `joinOrCreate("world", { token, username, pfp,
 * pose, look })` through the Boxity matchmaker. The account is whoever Boxity says the token
 * belongs to (boxity/identity.ts), never an id the client claims. Loads and saves each signed-in
 * player's progress (MongoDB, db.ts; the browser keeps a copy as the offline fallback), owns the
 * harpoon ladder, the wheel and the daily streak, relays presence (presence.ts) so everyone sees
 * everyone with their Bloxity look, and feeds Boxity (events, ribbons, stats, leaderboards).
 * Gameplay itself is client-authoritative: saves are only bounded (sanitize.ts).
 */
export class WorldRoom extends Room<{ state: WorldState }> {
  state = new WorldState();
  maxClients = ROOM_MAX_CLIENTS;

  // sessionId -> account id (Boxity user._id). Deliberately NOT part of WorldState: it only gates
  // this room's own Mongo reads/writes. Guests have no entry.
  userIds = new Map<string, string>();

  // sessionIds that already got a progress/noProgress answer for their current identity.
  private identified = new Set<string>();
  // sessionIds whose current identity's save has been read: only these may write. A save sent
  // before the load answered would overwrite the stored progress with a fresh player's defaults.
  private loaded = new Set<string>();
  // sessionId -> wheel state (spin.ts), set once the session's save has been read. Kept for
  // guests and serverless sessions too (it then lasts the connection).
  private spinStates = new Map<string, SpinState>();
  // sessionId -> daily streak (daily.ts), read with the save.
  private dailies = new Map<string, DailyState>();
  // sessionId -> harpoon ladder (harpoons.ts), read with the save.
  private harpoons = new Map<string, HarpoonState>();
  // sessionId -> what Boxity is told about this player (stats + leaderboard scores).
  private reports = new Map<string, Reportable>();
  // sessionId -> identity request counter: a slow verify never overrides a newer identify.
  private identitySeq = new Map<string, number>();
  private offKnobs: (() => void) | null = null;

  messages = {
    // Debounced push of the client's whole progress. Upserts, so a first save creates the document.
    saveProgress: async (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      const patch = sanitizeProgress(msg);
      if (!p || !patch || !this.loaded.has(client.sessionId)) return;

      const userId = this.userIds.get(client.sessionId);
      if (!userId) return;
      // The leaderboard copies only ever go up ($max), so a stale or replayed save can't lower them.
      const top = leaderboardFields(patch);
      this.raiseScores(client.sessionId, top);
      const players = getPlayers();
      if (!players) return; // Mongo unset/unreachable -- degrade silently
      try {
        await players.updateOne(
          { _id: userId },
          {
            // Display name comes from this connection's own PlayerState, not `msg`.
            $set: { ...patch, username: p.username || "Player", updatedAt: new Date() },
            ...(Object.keys(top).length && { $max: top }),
            $setOnInsert: { version: 1 },
          },
          { upsert: true },
        );
      } catch (err) {
        console.warn("[WorldRoom] saveProgress failed", err);
      }
    },
    // Claims today's daily streak reward (server UTC day). Answers `dailyResult`
    // { ok, day (the streak day claimed), reason?: "loading" | "claimed" | "save", ...view };
    // the client only grants the reward on ok.
    claimDaily: async (client: Client) => {
      const s = this.dailies.get(client.sessionId);
      if (!s || !this.loaded.has(client.sessionId)) return client.send("dailyResult", { ok: false, reason: "loading" });
      const before = { ...s };
      const day = claimDaily(s);
      if (!day) return client.send("dailyResult", { ok: false, reason: "claimed", ...dailyView(s) });
      if (!(await this.saveDaily(client.sessionId, s))) {
        Object.assign(s, before); // not stored: not claimed
        return client.send("dailyResult", { ok: false, day, reason: "save", ...dailyView(s) });
      }
      if (this.dailies.get(client.sessionId) !== s) return;
      client.send("dailyResult", { ok: true, day, ...dailyView(s) });
      this.boxityUpdate(client.sessionId);
    },
    // Harpoons: buys the next tier / equips an owned one. Answers `harpoonResult`
    // { ok, id, owned, equipped, reason?: "loading" | "unknown" | "order" | "owned" | "save" }.
    buyHarpoon: (client: Client, msg: { id?: unknown }) => this.harpoonChange(client, msg?.id, buyHarpoon),
    equipHarpoon: (client: Client, msg: { id?: unknown }) => this.harpoonChange(client, msg?.id, equipHarpoon),
    // The client's countdown reached the next UTC day: answer `daily` with the new day's status.
    dailyRefresh: (client: Client) => {
      const s = this.dailies.get(client.sessionId);
      if (!s || !this.loaded.has(client.sessionId)) return;
      client.send("daily", dailyView(s));
    },
    // Lucky wheel: rolls the prize here, so the client can't choose it. A free spin ({}) uses one
    // stored spin; `{ paid: true }` is a spin the client paid for in cash (its own save);
    // `{ adToken }` is a spin earned by watching a rewarded ad, granted only when Boxity verifies
    // the token. Answers `spinResult` { ok, id (SPIN_WEDGES id), paid, ad, spins, nextAt,
    // serverTime } or { ok: false, reason: "loading" | "none" | "ad" }.
    spin: async (client: Client, msg?: { paid?: unknown; adToken?: unknown }) => {
      const s = this.spinStates.get(client.sessionId);
      if (!s) return client.send("spinResult", { ok: false, reason: "loading" });
      const ad = msg?.adToken !== undefined;
      if (ad && !(await verifyReward(msg?.adToken))) return client.send("spinResult", { ok: false, reason: "ad", ad, ...this.spinView(s, Date.now()) });
      const now = Date.now();
      accrue(s, now);
      const paid = msg?.paid === true;
      if (!paid && !ad) {
        if (s.spins < 1) return client.send("spinResult", { ok: false, reason: "none", paid, ...this.spinView(s, now) });
        s.spins--;
        accrue(s, now); // dropping below the cap starts the free-spin clock
      }
      s.total = (s.total ?? 0) + 1;
      const wedge = rollWedge();
      client.send("spinResult", { ok: true, id: wedge.id, paid, ad, ...this.spinView(s, now) });
      this.boxityUpdate(client.sessionId, wedge.id === "phantom");
      await this.saveSpins(client.sessionId, s);
    },
    // Re-states identity after a sign-in / sign-out AFTER join (a guest who signs in mid-session):
    // { token, username, pfp }. Answers progress / noProgress for the new identity. Stays in the
    // same room (CrazyGames players who sign in mid-game keep their friends' room).
    identify: (client: Client, msg: JoinOptions) => {
      const p = this.state.players.get(client.sessionId);
      if (!p) return;
      if (typeof msg?.username === "string") p.username = sanitizeName(msg.username);
      if (typeof msg?.pfp === "string") p.pfp = sanitizePfp(msg.pfp);
      if ("token" in (msg ?? {}) || "userId" in (msg ?? {})) void this.identifyFrom(client, p, msg);
    },
    // Presence (presence.ts): pose ~10x/s, the Bloxity look, emotes.
    pose: (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      if (p) applyPose(p, msg);
    },
    look: (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      if (p) applyLook(p, msg);
    },
    emote: (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      if (p) applyEmote(p, msg);
    },
    // The dinos set down on the sender's plot (presence.ts), sent whenever they change.
    plotDinos: (client: Client, msg: unknown) => {
      const p = this.state.players.get(client.sessionId);
      if (p) applyPlotDinos(p, msg);
    },
  };

  onCreate() {
    // Leaderboards (leaderboard.ts): everyone gets the top lists + their own ranks every
    // LEADERBOARD_EVERY_MS, and once right after their save loads.
    this.clock.setInterval(() => {
      for (const c of this.clients) void this.sendLeaderboard(c);
    }, LEADERBOARD_EVERY_MS);
    // Boxity events: every client follows the live knob values.
    this.offKnobs = onKnobsChange(() => this.broadcast("knobs", knobsMessage()));
  }

  onDispose() {
    this.offKnobs?.();
  }

  // `leaderboard` { boards: { best|bestOdds|earned|dinosFound: [{ name, value }] }, ranks: { stat: n | null } }.
  private async sendLeaderboard(client: Client) {
    const userId = this.userIds.get(client.sessionId) ?? "";
    const [boards, ranks] = await Promise.all([topBoards(), ranksOf(userId)]);
    if (!this.state.players.has(client.sessionId)) return;
    try {
      client.send("leaderboard", { boards, ranks });
    } catch {
      // Gone meanwhile.
    }
  }

  async onJoin(client: Client, options?: JoinOptions) {
    const p = new PlayerState();
    p.username = sanitizeName(options?.username);
    p.pfp = sanitizePfp(options?.pfp);
    // Presence from the join options, so the others draw the newcomer right away.
    applyPose(p, options?.pose);
    applyLook(p, options);
    // Every player gets their own plot for as long as they stay (freed when they leave).
    p.plot = freePlot(this.state.players);
    this.state.players.set(client.sessionId, p);
    await this.identifyFrom(client, p, options ?? {});
  }

  // A deliberate `room.leave()` closes with CONSENTED, an eviction with EVICTED_CLOSE_CODE: drop
  // the player at once. Anything else (WiFi blip, backgrounded tab) gets RECONNECT_SECONDS to
  // reconnect with the same session.
  async onLeave(client: Client, code?: number) {
    if (code === CloseCode.CONSENTED || code === EVICTED_CLOSE_CODE) {
      void this.stampLastSeen(client.sessionId);
      this.forgetSession(client.sessionId);
      return;
    }
    try {
      await this.allowReconnection(client, RECONNECT_SECONDS);
    } catch {
      void this.stampLastSeen(client.sessionId);
      this.forgetSession(client.sessionId);
    }
  }

  // Server-clock "last seen" for a player who has really gone. Call before forgetSession.
  private async stampLastSeen(sessionId: string) {
    const userId = this.userIds.get(sessionId);
    const players = getPlayers();
    if (!userId || !players) return;
    try {
      await players.updateOne({ _id: userId }, { $set: { lastSeen: Date.now() } });
    } catch (err) {
      console.warn("[WorldRoom] stampLastSeen failed", err);
    }
  }

  // Drops a session's per-connection bookkeeping.
  private forgetSession(sessionId: string) {
    const userId = this.userIds.get(sessionId);
    if (userId) {
      untrack(userId);
      forgetBadges(userId);
    }
    this.state.players.delete(sessionId);
    this.userIds.delete(sessionId);
    this.identified.delete(sessionId);
    this.loaded.delete(sessionId);
    this.dailies.delete(sessionId);
    this.spinStates.delete(sessionId);
    this.harpoons.delete(sessionId);
    this.reports.delete(sessionId);
    this.identitySeq.delete(sessionId);
  }

  private async harpoonChange(client: Client, id: unknown, apply: (s: HarpoonState, id: unknown) => string | null) {
    const s = this.harpoons.get(client.sessionId);
    if (!s || !this.loaded.has(client.sessionId)) return client.send("harpoonResult", { ok: false, id, reason: "loading" });
    const before = { ...s };
    const reason = apply(s, id);
    if (reason) return client.send("harpoonResult", { ok: false, id, reason, ...harpoonView(s) });
    if (!(await this.saveHarpoons(client.sessionId, s))) {
      Object.assign(s, before); // not stored: not bought
      return client.send("harpoonResult", { ok: false, id, reason: "save", ...harpoonView(s) });
    }
    if (this.harpoons.get(client.sessionId) !== s) return;
    client.send("harpoonResult", { ok: true, id, ...harpoonView(s) });
    const p = this.state.players.get(client.sessionId);
    if (p) setHeldHarpoon(p, s.equipped);
    this.boxityUpdate(client.sessionId);
  }

  // Stores a session's harpoon ladder. True when stored, or when there is nowhere to store it.
  private async saveHarpoons(sessionId: string, s: HarpoonState): Promise<boolean> {
    const userId = this.userIds.get(sessionId);
    const players = getPlayers();
    if (!userId || !players) return true;
    try {
      await players.updateOne(
        { _id: userId },
        { $set: { ...harpoonFields(s), updatedAt: new Date() }, $setOnInsert: { version: 1 } },
        { upsert: true },
      );
      return true;
    } catch (err) {
      console.warn("[WorldRoom] saveHarpoons failed", err);
      return false;
    }
  }

  private spinView(s: SpinState, now: number) {
    return { spins: s.spins, nextAt: s.nextAt, serverTime: now };
  }

  // The spin fields go straight to Mongo (saveProgress never carries them).
  private async saveSpins(sessionId: string, s: SpinState) {
    const userId = this.userIds.get(sessionId);
    const players = getPlayers();
    if (!userId || !players) return;
    try {
      await players.updateOne(
        { _id: userId },
        { $set: { spins: s.spins, spinAt: s.nextAt, spinsTotal: s.total ?? 0, updatedAt: new Date() }, $setOnInsert: { version: 1 } },
        { upsert: true },
      );
    } catch (err) {
      console.warn("[WorldRoom] saveSpins failed", err);
    }
  }

  // Stores a session's daily streak. True when stored, or when there is nowhere to store it
  // (guest / no database: it lives in `dailies` for the session).
  private async saveDaily(sessionId: string, s: DailyState): Promise<boolean> {
    const userId = this.userIds.get(sessionId);
    const players = getPlayers();
    if (!userId || !players) return true;
    try {
      await players.updateOne(
        { _id: userId },
        { $set: { ...dailyFields(s), updatedAt: new Date() }, $setOnInsert: { version: 1 } },
        { upsert: true },
      );
      return true;
    } catch (err) {
      console.warn("[WorldRoom] saveDaily failed", err);
      return false;
    }
  }

  // --- Boxity (stats, leaderboards, ribbons) ------------------------------------------------
  private facts(sessionId: string, wonShadeRex = false): BadgeFacts {
    return {
      harpoons: this.harpoons.get(sessionId)?.owned ?? 1,
      streakDay: this.dailies.get(sessionId)?.day ?? 0,
      wonShadeRex,
    };
  }

  // Server-owned values changed (harpoon ladder, streak, a wheel spin): update the reports and
  // award any ribbon they reach.
  private boxityUpdate(sessionId: string, wonShadeRex = false) {
    const userId = this.userIds.get(sessionId);
    const r = this.reports.get(sessionId);
    if (!userId || !r) return;
    r.stats.harpoon_tier = this.harpoons.get(sessionId)?.owned ?? 1;
    r.stats.daily_streak = this.dailies.get(sessionId)?.day ?? 0;
    r.stats.wheel_spins = this.spinStates.get(sessionId)?.total ?? 0;
    track(userId, r);
    void checkBadges(userId, this.facts(sessionId, wonShadeRex));
  }

  // The saved records only ever go up (like the $max in saveProgress).
  private raiseScores(sessionId: string, top: ReturnType<typeof leaderboardFields>) {
    const userId = this.userIds.get(sessionId);
    const r = this.reports.get(sessionId);
    if (!userId || !r) return;
    const s = r.scores;
    s["furthest-throw"] = Math.max(s["furthest-throw"], Math.floor(top.best ?? 0));
    s["rarest-pull"] = Math.max(s["rarest-pull"], Math.floor(top.bestOdds ?? 0));
    s["cash-earned"] = Math.max(s["cash-earned"], Math.floor(top.earned ?? 0));
    s["dinos-found"] = Math.max(s["dinos-found"], top.dinosFound ?? 0);
    track(userId, r);
  }

  // --- Identity -------------------------------------------------------------------------------
  // Verifies the join / identify token with Boxity, then loads that account (or a guest).
  private async identifyFrom(client: Client, p: PlayerState, options: JoinOptions) {
    const seq = (this.identitySeq.get(client.sessionId) ?? 0) + 1;
    this.identitySeq.set(client.sessionId, seq);
    const v = await resolveIdentity(options?.token, options?.userId);
    if (this.identitySeq.get(client.sessionId) !== seq || this.state.players.get(client.sessionId) !== p) return;
    if (v.accountId && v.username) p.username = sanitizeName(v.username);
    this.setUserId(client, p, v.accountId);
  }

  // `userId` is a VERIFIED account id ("" = guest). Answers with progress / noProgress / serverError.
  private setUserId(client: Client, p: PlayerState, userId: string) {
    const prev = this.userIds.get(client.sessionId) || "";
    // No change (e.g. a username-only identify) -- but the very first call must still answer.
    if (userId === prev && this.identified.has(client.sessionId)) return;
    if (prev) {
      untrack(prev);
      forgetBadges(prev);
    }
    this.identified.add(client.sessionId);
    this.loaded.delete(client.sessionId); // no writes until the new identity's save is read
    this.spinStates.delete(client.sessionId); // nor spins
    this.harpoons.delete(client.sessionId); // nor harpoons
    this.reports.delete(client.sessionId);
    p.signedIn = !!userId;
    p.uid = userId;

    if (userId) {
      // Evict any OTHER live session already claiming this account, so one account never has
      // two racing Mongo writers (a crashed tab lingers up to RECONNECT_SECONDS via
      // allowReconnection in onLeave).
      for (const [sid, uid] of this.userIds) {
        if (sid === client.sessionId || uid !== userId) continue;
        this.forgetSession(sid);
        const stale = this.clients.find((c) => c.sessionId === sid);
        if (stale) {
          try {
            stale.leave(EVICTED_CLOSE_CODE);
          } catch {
            // Already gone -- nothing to clean up.
          }
        }
      }
      this.userIds.set(client.sessionId, userId);
    } else {
      // No identity: stop persisting for this connection. (The client flushes a final
      // saveProgress under the OLD identity before sending `identify`.)
      this.userIds.delete(client.sessionId);
    }

    void this.loadProgress(client, userId, p);
  }

  // Sends the saved doc to just this client so it can hydrate its state ("progress"), or
  // "noProgress" when there is nothing to load (new account, guest, or Mongo unset). A failed read
  // sends "serverError" and keeps saving off, so a save that could not be read is never overwritten.
  private async loadProgress(client: Client, userId: string, p: PlayerState) {
    const players = getPlayers();
    let doc: PlayerDoc | null = null;
    if (userId && players) {
      try {
        doc = await players.findOne({ _id: userId });
      } catch (err) {
        console.warn("[WorldRoom] loadProgress failed", err);
        client.send("serverError", {});
        return;
      }
    }
    // The player may have left, or switched identity again, while the read was in flight.
    if (this.state.players.get(client.sessionId) !== p || (this.userIds.get(client.sessionId) ?? "") !== userId) return;

    this.loaded.add(client.sessionId);
    const now = Date.now();
    const spin = spinStateFrom(doc, now);
    spin.total = Number.isInteger(doc?.spinsTotal) ? doc!.spinsTotal! : 0;
    this.spinStates.set(client.sessionId, spin);
    if (!doc) client.send("noProgress", { serverTime: now });
    else client.send("progress", { ...(sanitizeProgress(doc) ?? {}), serverTime: now });
    client.send("spins", this.spinView(spin, now));
    const ladder = harpoonStateFrom(doc);
    this.harpoons.set(client.sessionId, ladder);
    client.send("harpoons", harpoonView(ladder));
    setHeldHarpoon(p, ladder.equipped ?? HARPOON_IDS[0]);

    // Daily streak: the client gets today's status (server clock).
    const daily = readDaily(doc);
    this.dailies.set(client.sessionId, daily);
    client.send("daily", dailyView(daily));
    client.send("knobs", knobsMessage()); // Boxity events: the live look and rules
    void this.sendLeaderboard(client);

    // Boxity: report this player and give them the ribbons they already reached.
    if (userId) {
      this.reports.set(client.sessionId, {
        stats: { harpoon_tier: ladder.owned, daily_streak: daily.day, wheel_spins: spin.total },
        scores: {
          "furthest-throw": Math.floor(doc?.best ?? 0),
          "rarest-pull": Math.floor(doc?.bestOdds ?? 0),
          "cash-earned": Math.floor(doc?.earned ?? 0),
          "dinos-found": doc?.dinosFound ?? 0,
        },
      });
      track(userId, this.reports.get(client.sessionId)!);
      void loadBadges(userId, this.facts(client.sessionId));
    }
  }
}
