import assert from "assert";
import type { ColyseusTestServer } from "@colyseus/testing";

import type appConfig from "../src/app.config.js";
import { WorldState } from "../src/rooms/schema/WorldState.js";
import { __setPlayersForTest } from "../src/db.js";
import { DAILY_DAYS } from "../src/constants.js";
import { claimDaily, dailyStatus, readDaily, utcDay } from "../src/daily.js";
import { fakePlayers, sleep } from "./fakePlayers.js";
import { testServer } from "./server.js";

describe("daily streak rules", () => {
  it("moves on one day per consecutive UTC day, loops after the last and starts over after a miss", () => {
    const s = readDaily(null);
    assert.deepStrictEqual(dailyStatus(s, 100), { today: 1, claimed: false });
    assert.strictEqual(claimDaily(s, 100), 1);
    assert.strictEqual(claimDaily(s, 100), 0, "once per day");
    assert.deepStrictEqual(dailyStatus(s, 100), { today: 1, claimed: true });
    for (let d = 101; d < 100 + DAILY_DAYS; d++) assert.strictEqual(claimDaily(s, d), d - 99);
    assert.strictEqual(s.day, DAILY_DAYS);
    assert.strictEqual(claimDaily(s, 100 + DAILY_DAYS), 1, "after the last day it loops");
    assert.strictEqual(claimDaily(s, 100 + DAILY_DAYS + 1), 2);
    assert.strictEqual(claimDaily(s, 100 + DAILY_DAYS + 3), 1, "a missed day starts over");
  });

  it("bounds a stored state and ignores a clock going back", () => {
    assert.deepStrictEqual(readDaily({ dailyDay: 99, dailyLast: 5 }), { day: DAILY_DAYS, last: 5 });
    assert.deepStrictEqual(readDaily({ dailyDay: 1.5 }), { day: 0, last: -1 });
    const s = readDaily({ dailyDay: 3, dailyLast: 50 });
    assert.deepStrictEqual(dailyStatus(s, 40), { today: 3, claimed: true });
    assert.strictEqual(claimDaily(s, 40), 0);
  });
});

describe("daily streak room", () => {
  let colyseus: ColyseusTestServer<typeof appConfig>;
  before(async () => (colyseus = await testServer()));
  beforeEach(async () => await colyseus.cleanup());
  afterEach(() => __setPlayersForTest(null));

  it("sends today's status, stores a claim and refuses a second one", async () => {
    const today = utcDay();
    const fake = fakePlayers([{ _id: "d1", dailyDay: 2, dailyLast: today - 1, version: 1, updatedAt: new Date() }]);
    __setPlayersForTest(fake);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { userId: "d1" });
    let daily: any = null;
    const results: any[] = [];
    c.onMessage("progress", () => {});
    c.onMessage("daily", (m: any) => (daily = m));
    c.onMessage("dailyResult", (m: any) => results.push(m));
    fake.release();
    await sleep(150);
    assert.deepStrictEqual([daily?.today, daily?.claimed], [3, false]);
    assert.strictEqual(daily?.nextAt, (today + 1) * 86_400_000);

    c.send("claimDaily");
    c.send("claimDaily");
    await sleep(150);
    assert.strictEqual(results.length, 2);
    assert.deepStrictEqual(results.filter((r) => r.ok).map((r) => r.day), [3]);
    assert.ok(results.some((r) => !r.ok && r.reason === "claimed"));
    assert.deepStrictEqual([(fake.docs.get("d1") as any).dailyDay, (fake.docs.get("d1") as any).dailyLast], [3, today]);

    // saveProgress can't touch the server-owned fields.
    c.send("saveProgress", { money: 1, dailyDay: 7, dailyLast: 0 });
    await sleep(150);
    assert.strictEqual((fake.docs.get("d1") as any).dailyDay, 3);
  });

  it("gives a guest a session-only streak", async () => {
    const fake = fakePlayers();
    __setPlayersForTest(fake);
    fake.release();
    const room = await colyseus.createRoom<WorldState>("world", {});
    const c = await colyseus.connectTo(room, { userId: "guest-q" });
    let result: any = null;
    c.onMessage("noProgress", () => {});
    c.onMessage("daily", () => {});
    c.onMessage("dailyResult", (m: any) => (result = m));
    await sleep(150);
    c.send("claimDaily");
    await sleep(150);
    assert.deepStrictEqual([result?.ok, result?.day], [true, 1]);
    assert.strictEqual(fake.docs.size, 0, "a guest is never written");
  });
});
