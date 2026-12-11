import assert from "assert";

import { BENCH_WEIGHTS, CASH_MAX, DINOS_MAX } from "../src/constants.js";
import { leaderboardFields, sanitizeProgress } from "../src/sanitize.js";

describe("sanitizeProgress", () => {
  it("rejects non-objects, bounds numbers and drops unknown fields", () => {
    assert.strictEqual(sanitizeProgress(null), null);
    assert.strictEqual(sanitizeProgress([1]), null);
    const out = sanitizeProgress({ money: 1e40, power: -5, playTime: NaN, slots: 3.7, autoOwned: "yes", hack: "x", harpoons: ["rusty"], spins: 9, dailyDay: 7, best: 1e9 })!;
    assert.strictEqual(out.money, CASH_MAX);
    assert.strictEqual(out.power, 0);
    assert.strictEqual(out.playTime, undefined);
    assert.strictEqual(out.slots, 3);
    assert.strictEqual(out.autoOwned, undefined);
    for (const k of ["hack", "harpoons", "spins", "dailyDay", "best"]) assert.ok(!(k in out), `${k} is not the client's to write`);
  });

  it("keeps well-formed trails and only equips an owned one", () => {
    const out = sanitizeProgress({ trails: ["basic", "spark", "spark", "Bad Id!", 7], trail: "comet" })!;
    assert.deepStrictEqual(out.trails, ["basic", "spark"]);
    assert.strictEqual(out.trail, undefined);
    assert.strictEqual(sanitizeProgress({ trail: "spark" })!.trail, "spark");
  });

  it("keeps well-formed dinos, one per plot spot, and a carried one from the backpack", () => {
    const out = sanitizeProgress({
      slots: 3,
      nextUid: 2,
      carry: 4,
      dinos: [
        { uid: 1, id: "mud-runner", slot: 0 },
        { uid: 1, id: "mud-runner", slot: null }, // duplicate uid
        { uid: 2, id: "Bad Id!", slot: 1 },
        { uid: 3, id: "honker", slot: 0 }, // spot taken
        { uid: 4, id: "lanky-lou", slot: 9 }, // past the plot
        "x",
      ],
    })!;
    assert.deepStrictEqual(out.dinos, [
      { uid: 1, id: "mud-runner", slot: 0 },
      { uid: 3, id: "honker", slot: null },
      { uid: 4, id: "lanky-lou", slot: null },
    ]);
    assert.strictEqual(out.carry, 4);
    assert.strictEqual(out.nextUid, 5, "uids are never reused");
    assert.strictEqual(sanitizeProgress({ dinos: [{ uid: 1, id: "a", slot: 0 }], carry: 1 })!.carry, null, "a placed dino can't be carried");
    const many = Array.from({ length: DINOS_MAX + 5 }, (_, i) => ({ uid: i, id: "a", slot: null as number | null }));
    assert.strictEqual(sanitizeProgress({ dinos: many })!.dinos!.length, DINOS_MAX);
  });

  it("bounds the egg progress, perks and auto-delete", () => {
    const out = sanitizeProgress({
      eggs: { hatched: 12.6, zones: { mud: 9, swamp: -2, "bad id!": 4 }, lucky: -1, triple: false, octo: true, fast: "yes", auto: false, autoOn: true, fastOn: false, del: [0, 1, 1, 7, -1, 2.5] },
    })!;
    assert.deepStrictEqual(out.eggs, { hatched: 12, zones: { mud: 9 }, lucky: 0, triple: false, octo: false, fast: false, auto: false, fastOn: false, autoOn: false, del: [0, 1] });
    assert.strictEqual(sanitizeProgress({ eggs: [1] })!.eggs, undefined);
    const owned = sanitizeProgress({ eggs: { triple: true, octo: true, auto: true, autoOn: true } })!.eggs!;
    assert.strictEqual(owned.octo, true);
    assert.strictEqual(owned.autoOn, true);
    assert.strictEqual(owned.fastOn, true);
  });

  it("bounds the Index, boosts, bench, stats and settings", () => {
    const out = sanitizeProgress({
      found: { "mud-runner": 2.9, "bad id": 1, honker: 0, rex: "x" },
      boosts: [
        { id: "wheel-luck", label: "+50% LUCK", kind: "luck", mult: 1.5, left: 30 },
        { id: "wheel-xp", label: "2X", kind: "xp", luck: 2, left: 10 },
        { id: "gone", kind: "luck", mult: 2, left: 0 },
        { id: "odd", kind: "weird", mult: 0.1, left: 5 },
      ],
      bench: { weight: 99, level: 0, xp: -1, fast: true },
      stats: { throws: 3.5, best: 120, bestOdds: 40, earned: 900, perfect: -1 },
      settings: { music: 2, sfx: 0.5, graphics: "High" },
    })!;
    assert.deepStrictEqual(out.found, { "mud-runner": 2 });
    assert.deepStrictEqual(out.boosts, [
      { id: "wheel-luck", label: "+50% LUCK", kind: "luck", mult: 1.5, left: 30 },
      { id: "wheel-xp", label: "2X", kind: "xp", mult: 2, left: 10 },
      { id: "odd", label: "", kind: "luck", mult: 1, left: 5 },
    ]);
    assert.deepStrictEqual(out.bench, { weight: BENCH_WEIGHTS - 1, level: 1, xp: 0, fast: true });
    assert.deepStrictEqual(out.stats, { throws: 3, best: 120, bestOdds: 40, earned: 900, perfect: 0 });
    assert.deepStrictEqual(out.settings, { music: 1, sfx: 0.5, graphics: "High" });
    assert.deepStrictEqual(leaderboardFields(out), { best: 120, bestOdds: 40, earned: 900, dinosFound: 1 });
  });
});
