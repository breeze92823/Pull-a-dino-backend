import assert from "assert";
import type { ColyseusTestServer } from "@colyseus/testing";

import type appConfig from "../src/app.config.js";
import { WorldState } from "../src/rooms/schema/WorldState.js";
import { ROOM_MAX_CLIENTS } from "../src/constants.js";
import { reportRooms } from "../src/boxity/rooms.js";
import { sleep } from "./fakePlayers.js";
import { testServer } from "./server.js";

describe("room directory + plots", () => {
  let colyseus: ColyseusTestServer<typeof appConfig>;
  before(async () => (colyseus = await testServer()));
  beforeEach(async () => await colyseus.cleanup());

  it("reports each room with its players, cap and lock to the matchmaker", async () => {
    const room = await colyseus.createRoom<WorldState>("world", {});
    await colyseus.connectTo(room, { userId: "guest-r1" });
    await colyseus.connectTo(room, { userId: "guest-r2" });
    await sleep(50);
    const real = globalThis.fetch;
    let sent: any = null;
    let to = "";
    let auth = "";
    globalThis.fetch = (async (url: string, init: any) => {
      to = url;
      auth = init.headers.authorization;
      sent = JSON.parse(init.body);
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    try {
      assert.ok(await reportRooms("https://mm.test/v1/report/dino-harpoon/rooms", "tok", "pod-a"));
    } finally {
      globalThis.fetch = real;
    }
    assert.strictEqual(to, "https://mm.test/v1/report/dino-harpoon/rooms");
    assert.strictEqual(auth, "Bearer tok");
    assert.strictEqual(sent.podName, "pod-a");
    const r = sent.rooms.find((x: any) => x.colyseusRoomId === room.roomId);
    assert.deepStrictEqual([r.name, r.clients, r.maxClients, r.locked, r.private], ["world", 2, ROOM_MAX_CLIENTS, false, false]);
    assert.strictEqual(sent.players, 2);
  });

  it("says when the directory refuses a report", async () => {
    const real = globalThis.fetch;
    globalThis.fetch = (async () => new Response("nope", { status: 401 })) as typeof fetch;
    try {
      assert.strictEqual(await reportRooms("https://mm.test/x", "bad", ""), false);
    } finally {
      globalThis.fetch = real;
    }
  });

  it("gives every player their own plot, frees it on leave, and relays their dinos", async () => {
    assert.strictEqual(ROOM_MAX_CLIENTS, 6);
    const room = await colyseus.createRoom<WorldState>("world", {});
    const cs = [];
    for (let i = 0; i < ROOM_MAX_CLIENTS; i++) cs.push(await colyseus.connectTo(room, { userId: `guest-p${i}` }));
    await sleep(50);
    const plots = cs.map((c) => room.state.players.get(c.sessionId)!.plot).sort();
    assert.deepStrictEqual(plots, [0, 1, 2, 3, 4, 5]);
    await assert.rejects(colyseus.connectTo(room, { userId: "guest-7" }), "a 7th player gets another room");

    const gone = room.state.players.get(cs[2].sessionId)!.plot;
    await cs[2].leave(true);
    await sleep(100);
    const late = await colyseus.connectTo(room, { userId: "guest-late" });
    await sleep(50);
    assert.strictEqual(room.state.players.get(late.sessionId)!.plot, gone, "the freed plot is reused");

    cs[0].send("plotDinos", { dinos: [{ id: "mud-runner", slot: 0 }, { id: "honker", slot: 0 }, { id: "Bad Id!", slot: 1 }, { id: "rex", slot: 3 }, { id: "x", slot: 99 }] });
    await sleep(80);
    assert.strictEqual(room.state.players.get(cs[0].sessionId)!.plotDinos, "mud-runner:0,rex:3");
  });
});
