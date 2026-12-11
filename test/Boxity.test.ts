import assert from "assert";
import type { ColyseusTestServer } from "@colyseus/testing";

import type appConfig from "../src/app.config.js";
import { WorldState } from "../src/rooms/schema/WorldState.js";
import { __setPlayersForTest } from "../src/db.js";
import { POSE_BOUNDS } from "../src/constants.js";
import { __setVerifierForTest, resolveIdentity } from "../src/boxity/identity.js";
import { __setRewardVerifierForTest } from "../src/boxity/reports.js";
import { earned } from "../src/boxity/badges.js";
import { KNOBS, reward } from "../src/boxity/events.js";
import { fakePlayers, sleep } from "./fakePlayers.js";
import { testServer } from "./server.js";

describe("boxity identity", () => {
  afterEach(() => {
    __setVerifierForTest(null);
    delete process.env.BLOXITY_GAME_ID;
  });

  it("uses only the account Boxity verifies, never a client id once deployed", async () => {
    __setVerifierForTest(async (t) => (t === "good" ? { accountId: "acc1", username: "Ann" } : { accountId: "" }));
    assert.deepStrictEqual(await resolveIdentity("good", "someone-else"), { accountId: "acc1", username: "Ann" });
    assert.strictEqual((await resolveIdentity("bad", "acc1")).accountId, "", "a refused token is a guest");
    process.env.BLOXITY_GAME_ID = "dino-harpoon";
    assert.strictEqual((await resolveIdentity(undefined, "acc1")).accountId, "", "no token on Boxity = guest, whatever id is claimed");
    delete process.env.BLOXITY_GAME_ID;
    assert.strictEqual((await resolveIdentity(undefined, "dev-abc")).accountId, "dev-abc", "local development keeps its test id");
    assert.strictEqual((await resolveIdentity(undefined, "guest-abc")).accountId, "");
  });
});

describe("boxity rules", () => {
  it("awards ribbons from server-owned facts", () => {
    assert.deepStrictEqual(earned({ harpoons: 1, streakDay: 0, wonShadeRex: false }), ["welcome"]);
    assert.deepStrictEqual(earned({ harpoons: 70, streakDay: 7, wonShadeRex: true }), ["welcome", "first-upgrade", "harpoon-10", "harpoon-30", "harpoon-70", "streak-7", "shade-rex"]);
  });

  it("declares knobs with unique keys and multiplies rewards", () => {
    assert.strictEqual(new Set(KNOBS.map((k) => k.key)).size, KNOBS.length);
    const t: Record<string, number> = {};
    assert.strictEqual(reward(t, "coins", 10), 10, "default multiplier 1");
    assert.strictEqual(t.coins, 10);
  });
});

describe("boxity room", () => {
  let colyseus: ColyseusTestServer<typeof appConfig>;
  before(async () => (colyseus = await testServer()));
  beforeEach(async () => await colyseus.cleanup());
  afterEach(() => {
    __setPlayersForTest(null);
    __setVerifierForTest(null);
    __setRewardVerifierForTest(null);
  });

  it("loads the verified account, relays bounded presence and sends knobs on join", async () => {
    const fake = fakePlayers([{ _id: "acc9", money: 77, harpoons: ["rusty", "wooden"], harpoon: "wooden", version: 1, updatedAt: new Date() }]);
    __setPlayersForTest(fake);
    __setVerifierForTest(async (t) => (t === "tok" ? { accountId: "acc9", username: "Verified" } : { accountId: "" }));
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { token: "tok", userId: "spoofed", username: "Claimed", look: '{"equipped":{}}' });
    let got: any = null;
    let knobs: any = null;
    for (const t of ["spins", "harpoons", "daily", "leaderboard"]) c.onMessage(t, () => {});
    c.onMessage("progress", (m: any) => (got = m));
    c.onMessage("knobs", (m: any) => (knobs = m));
    fake.release();
    await sleep(200);
    assert.strictEqual(got?.money, 77);
    assert.strictEqual(knobs?.knobs?.coinsMultiplier, 1);
    const p = room.state.players.get(c.sessionId)!;
    assert.deepStrictEqual([p.uid, p.username, p.signedIn, p.harpoon, p.look], ["acc9", "Verified", true, "wooden", '{"equipped":{}}']);

    c.send("pose", { x: 1e9, y: 2, z: -3, yaw: 7, speed: 4, grounded: false, anim: "aim" });
    c.send("emote", { id: "abc123" });
    c.send("emote", { id: "<script>" });
    c.send("look", { look: "x".repeat(10000) });
    await sleep(100);
    assert.strictEqual(p.x, POSE_BOUNDS.xz);
    assert.ok(Math.abs(p.yaw) <= Math.PI);
    assert.deepStrictEqual([p.grounded, p.anim, p.emote, p.emoteSeq], [false, "aim", "abc123", 1]);
    assert.strictEqual(p.look, '{"equipped":{}}', "an oversized look is dropped");
  });

  it("grants a wheel spin for a rewarded ad only with a verified token", async () => {
    const fake = fakePlayers();
    __setPlayersForTest(fake);
    __setRewardVerifierForTest(async (t) => t === "ok");
    fake.release();
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { userId: "guest-ad" });
    const got: any[] = [];
    for (const t of ["noProgress", "spins", "harpoons", "daily", "leaderboard", "knobs"]) c.onMessage(t, () => {});
    c.onMessage("spinResult", (m: any) => got.push(m));
    await sleep(150);
    c.send("spin", { adToken: "forged" });
    await sleep(100);
    c.send("spin", { adToken: "ok" });
    await sleep(100);
    assert.deepStrictEqual([got[0].ok, got[0].reason], [false, "ad"]);
    assert.deepStrictEqual([got[1].ok, got[1].ad, got[1].spins], [true, true, 1], "the free spin is kept");
  });
});
