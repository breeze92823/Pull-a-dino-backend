import assert from "assert";
import type { ColyseusTestServer } from "@colyseus/testing";

import type appConfig from "../src/app.config.js";
import { WorldState } from "../src/rooms/schema/WorldState.js";
import { __setPlayersForTest } from "../src/db.js";
import { HARPOON_IDS } from "../src/constants.js";
import { buyHarpoon, equipHarpoon, harpoonStateFrom } from "../src/harpoons.js";
import { testServer } from "./server.js";
import { fakePlayers, sleep } from "./fakePlayers.js";

describe("harpoons", () => {
  let colyseus: ColyseusTestServer<typeof appConfig>;
  before(async () => (colyseus = await testServer()));
  beforeEach(async () => await colyseus.cleanup());
  afterEach(() => __setPlayersForTest(null));

  it("reads a saved ladder as the longest owned prefix", () => {
    assert.deepStrictEqual(harpoonStateFrom(null), { owned: 1, equipped: "rusty" });
    assert.deepStrictEqual(harpoonStateFrom({ harpoons: ["wooden", "bone", "gold", "bogus"], harpoon: "gold" }), { owned: 3, equipped: "bone" });
    assert.deepStrictEqual(harpoonStateFrom({ harpoons: ["rusty", "wooden", "bone"], harpoon: "wooden" }), { owned: 3, equipped: "wooden" });
  });

  it("sells tiers in order only and equips owned ones", () => {
    const s = harpoonStateFrom(null);
    assert.strictEqual(buyHarpoon(s, "bone"), "order");
    assert.strictEqual(buyHarpoon(s, "nope"), "unknown");
    assert.strictEqual(buyHarpoon(s, "wooden"), null);
    assert.deepStrictEqual(s, { owned: 2, equipped: "wooden" });
    assert.strictEqual(buyHarpoon(s, "rusty"), "owned");
    assert.strictEqual(equipHarpoon(s, "rusty"), null);
    assert.strictEqual(equipHarpoon(s, "bone"), "order");
    assert.strictEqual(s.equipped, "rusty");
    for (const id of HARPOON_IDS.slice(2)) assert.strictEqual(buyHarpoon(s, id), null);
    assert.deepStrictEqual(s, { owned: HARPOON_IDS.length, equipped: "omniverse" });
  });

  it("loads, buys and equips over the room, saving only the ladder", async () => {
    const fake = fakePlayers([{ _id: "h1", money: 7, harpoons: ["rusty", "wooden"], harpoon: "wooden", version: 1, updatedAt: new Date() }]);
    __setPlayersForTest(fake);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { userId: "h1" });
    let ladder: any = null;
    const got: any[] = [];
    for (const t of ["progress", "spins", "daily", "leaderboard"]) c.onMessage(t, () => {});
    c.onMessage("harpoons", (m: any) => (ladder = m));
    c.onMessage("harpoonResult", (m: any) => got.push(m));
    fake.release();
    await sleep(150);
    assert.deepStrictEqual(ladder, { owned: ["rusty", "wooden"], equipped: "wooden" });

    c.send("buyHarpoon", { id: "stone" }); // skips bone
    c.send("buyHarpoon", { id: "bone" });
    c.send("equipHarpoon", { id: "rusty" });
    await sleep(200);
    assert.deepStrictEqual([got[0].ok, got[0].reason], [false, "order"]);
    assert.deepStrictEqual([got[1].ok, got[1].owned], [true, ["rusty", "wooden", "bone"]]);
    assert.deepStrictEqual([got[2].ok, got[2].equipped], [true, "rusty"]);
    const doc = fake.docs.get("h1");
    assert.deepStrictEqual(doc?.harpoons, ["rusty", "wooden", "bone"]);
    assert.strictEqual(doc?.harpoon, "rusty");
    assert.strictEqual(doc?.money, 7, "the rest of the save is untouched");

    // saveProgress can't hand itself harpoons.
    c.send("saveProgress", { harpoons: HARPOON_IDS, harpoon: "omniverse" });
    await sleep(150);
    assert.deepStrictEqual(fake.docs.get("h1")?.harpoons, ["rusty", "wooden", "bone"]);
  });

  it("keeps a guest's ladder for the connection without saving it", async () => {
    const fake = fakePlayers();
    __setPlayersForTest(fake);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { userId: "guest-h" });
    let res: any = null;
    for (const t of ["noProgress", "spins", "daily", "leaderboard", "harpoons"]) c.onMessage(t, () => {});
    c.onMessage("harpoonResult", (m: any) => (res = m));
    fake.release();
    await sleep(150);
    c.send("buyHarpoon", { id: "wooden" });
    await sleep(150);
    assert.deepStrictEqual([res?.ok, res?.equipped], [true, "wooden"]);
    assert.strictEqual(fake.docs.size, 0);
  });
});
