import { describe, expect, test } from "vitest";
import type { BattleSync, CommandId, ContactId, EnemyContact, OwnUnit, UnitId } from "@/api";
import { center, hexAt, HEX_STEP, neighbors } from "@/components/map/hex";
import { animated, trackPoint, unitPoint, updateSteps, updateTracks } from "@/components/map/motion";

const contact = (id: string, q: number, r: number) =>
  ({ level: "unidentified", contactId: id as ContactId, hex: { q, r } }) as EnemyContact;

describe("hex grid (odd-r, pointy-top, same as the demo engine)", () => {
  test("first hex centre and odd-row offset follow the demo's hexCenter", () => {
    expect(center({ q: 0, r: 0 })).toEqual({ x: HEX_STEP / 2, y: 16 });
    expect(center({ q: 0, r: 1 }).x).toBeCloseTo(HEX_STEP);
  });

  test("every neighbour is exactly one hex step away and every centre maps back to its hex", () => {
    for (let r = 0; r < 6; r++)
      for (let q = 0; q < 6; q++) {
        const h = { q, r }, c = center(h);
        expect(hexAt(c, 6, 6)).toEqual(h);
        for (const n of neighbors(h, 6, 6)) {
          const d = center(n);
          expect(Math.hypot(d.x - c.x, d.y - c.y)).toBeCloseTo(HEX_STEP);
        }
      }
    expect(hexAt({ x: -40, y: 10 }, 6, 6)).toBeNull();
  });
});

describe("enemy interpolation uses only the two received positions", () => {
  test("a moved contact slides from its previous hex to the new one in 0.3 s", () => {
    const t0 = updateTracks(new Map(), [contact("c1", 2, 2)], 0);
    const t1 = updateTracks(t0, [contact("c1", 3, 2)], 1000);
    const track = t1.get("c1" as ContactId)!;
    expect(trackPoint(track, 1000)).toEqual(center({ q: 2, r: 2 }));
    expect(trackPoint(track, 1150).x).toBeCloseTo((center({ q: 2, r: 2 }).x + center({ q: 3, r: 2 }).x) / 2);
    expect(trackPoint(track, 1300)).toEqual(center({ q: 3, r: 2 }));
    expect(trackPoint(track, 5000)).toEqual(center({ q: 3, r: 2 }));
  });

  test("a new contact appears in place, and a dropped contact is forgotten", () => {
    const t0 = updateTracks(new Map(), [contact("c1", 2, 2)], 0);
    expect(trackPoint(t0.get("c1" as ContactId)!, 0)).toEqual(center({ q: 2, r: 2 }));
    const t1 = updateTracks(t0, [contact("c2", 5, 5)], 1000);
    expect([...t1.keys()]).toEqual(["c2"]);
  });
});

describe("own units move every frame along path / nextHexAt", () => {
  const unit = (q: number, nextHexAt: number | null, path = [{ q: q + 1, r: 0 }]) =>
    ({ id: "u1" as UnitId, hex: { q, r: 0 }, path, nextHexAt }) as OwnUnit;

  test("position goes from the current hex to path[0] by nextHexAt", () => {
    const steps = updateSteps(new Map(), [unit(0, 13)], 10);
    const step = steps.get("u1" as UnitId)!;
    expect(unitPoint(unit(0, 13), step, 10)).toEqual(center({ q: 0, r: 0 }));
    expect(unitPoint(unit(0, 13), step, 11.5).x).toBeCloseTo((center({ q: 0, r: 0 }).x + center({ q: 1, r: 0 }).x) / 2);
    expect(unitPoint(unit(0, 13), step, 20)).toEqual(center({ q: 1, r: 0 }));
  });

  test("a stopped unit stays on its hex, and entering a new hex restarts the step", () => {
    const s0 = updateSteps(new Map(), [unit(0, null, [])], 10);
    expect(unitPoint(unit(0, null, []), s0.get("u1" as UnitId)!, 99)).toEqual(center({ q: 0, r: 0 }));
    const s1 = updateSteps(s0, [unit(1, 16)], 13);
    expect(s1.get("u1" as UnitId)).toEqual({ hex: { q: 1, r: 0 }, start: 13 });
  });
});

describe("animated: is anything on the map changing with time", () => {
  const standing = { id: "u1" as UnitId, hex: { q: 0, r: 0 }, path: [], nextHexAt: null, status: "ok" } as unknown as OwnUnit;
  const moving = { ...standing, path: [{ q: 1, r: 0 }], nextHexAt: 12 } as OwnUnit;
  const sync = (o: Partial<BattleSync> = {}) =>
    ({ gameTime: 10, pace: { speed: 1, paused: false, fixed: false }, myUnits: [standing], events: [], pending: [], ...o }) as BattleSync;
  const none = new Map();

  test("a flowing battle with standing units is still", () => expect(animated(sync(), none, 0, 500)).toBe(false));
  test("a unit on its way to the next hex moves, until it gets there", () => {
    expect(animated(sync({ myUnits: [moving] }), none, 0, 1900)).toBe(true);
    expect(animated(sync({ myUnits: [moving] }), none, 0, 2000)).toBe(false);
  });
  test("a paused battle does not move its units", () =>
    expect(animated(sync({ myUnits: [moving], pace: { speed: 1, paused: true, fixed: false } }), none, 0, 500)).toBe(false));
  test("a pending command counts down until it applies, paused or not", () => {
    const pending = [{ command: { id: "p" as CommandId, unitId: "u1" as UnitId, type: "stop" as const }, appliesInMs: 1000 }];
    const paused = { speed: 1 as const, paused: true, fixed: false };
    expect(animated(sync({ pending, pace: paused }), none, 0, 900)).toBe(true);
    expect(animated(sync({ pending, pace: paused }), none, 0, 1000)).toBe(false);
  });
  test("an enemy marker is animated while it slides", () => {
    const tracks = updateTracks(updateTracks(new Map(), [contact("c1", 2, 2)], 0), [contact("c1", 3, 2)], 1000);
    expect(animated(sync(), tracks, 1000, 1299)).toBe(true);
    expect(animated(sync(), tracks, 1000, 1300)).toBe(false);
  });
  test("a shell burst is animated while it fades", () => {
    const events = [{ seq: 1, at: 6, kind: "shelling" as const, hex: { q: 0, r: 0 }, by: "mine" as const }];
    expect(animated(sync({ events }), none, 0, 900)).toBe(true); // 게임 10.9분, 4.9분 지남
    expect(animated(sync({ events }), none, 0, 1100)).toBe(false);
  });
});
