import { describe, expect, test } from "vitest";
import type { Command, CommandAck, CommandId, ContactId, OwnUnit } from "@/api";
import { ableFor, commandsFor, gameClock, realMinutesLeft, settle, spread } from "@/components/battle/orders";
import { fixtureMap, fixtureSync } from "@/components/map/fixture";

const map = fixtureMap();
// 고정 자료의 부대는 병과가 보병·포병·박격포·기갑·정찰·공병·대전차·본부 순서로 돈다
const units = fixtureSync(16).myUnits.slice(0, 8);
const byBranch = (b: OwnUnit["branch"]) => units.find((u) => u.branch === b)!;
const ids = () => {
  let n = 0;
  return () => `c${++n}`;
};
const cube = (h: { q: number; r: number }) => ({ x: h.q - ((h.r - (h.r & 1)) >> 1), z: h.r });
const dist = (a: { q: number; r: number }, b: { q: number; r: number }) => {
  const p = cube(a), q = cube(b);
  return Math.max(Math.abs(p.x - q.x), Math.abs(p.z - q.z), Math.abs(p.x - q.x + p.z - q.z));
};

describe("which branches take which order (BT-1)", () => {
  test.each([
    ["move", ["inf", "art", "mor", "arm", "rec", "eng", "at", "hq"]],
    ["stop", ["inf", "art", "mor", "arm", "rec", "eng", "at", "hq"]],
    ["attack", ["inf", "arm", "rec", "eng", "at"]],
    ["fire", ["art", "mor"]],
    ["patrol", ["inf", "rec"]],
  ] as const)("%s", (kind, branches) => {
    expect(ableFor(units, kind).map((u) => u.branch)).toEqual(branches);
  });

  test("a destroyed unit takes no order", () => {
    expect(ableFor([{ ...byBranch("inf"), status: "destroyed" }], "move")).toEqual([]);
  });

  test("of several selected units only some may take an order: N of M", () => {
    const sel = [byBranch("inf"), byBranch("art"), byBranch("mor")];
    expect(ableFor(sel, "fire")).toHaveLength(2);
    expect(ableFor(sel, "attack")).toHaveLength(1);
  });
});

describe("moving several units spreads them around the target (BT-2)", () => {
  const to = { q: 20, r: 20 };

  test("one unit goes to the target itself", () => {
    expect(commandsFor("move", [units[0]], { hex: to }, map, ids())).toEqual([{ id: "c1", unitId: units[0].id, type: "move", to }]);
  });

  test("each unit gets its own hex, the target first and then the nearest ring", () => {
    const cmds = commandsFor("move", units.slice(0, 7), { hex: to }, map, ids());
    const dests = cmds.map((c) => (c.type === "move" ? c.to : null)!);
    expect(dests[0]).toEqual(to);
    expect(new Set(dests.map((h) => `${h.q},${h.r}`)).size).toBe(7);
    expect(dests.slice(1).every((h) => dist(h, to) === 1)).toBe(true);
    expect(cmds.map((c) => c.unitId)).toEqual(units.slice(0, 7).map((u) => u.id));
  });

  test("spread skips river hexes other than the target and stays on the map", () => {
    const river = map.terrain.findIndex((t) => t === "river");
    const at = { q: river % map.width, r: Math.floor(river / map.width) };
    const spots = spread(map, at, 12);
    expect(spots[0]).toEqual(at);
    for (const h of spots.slice(1)) {
      expect(map.terrain[h.r * map.width + h.q]).not.toBe("river");
      expect(h.q >= 0 && h.q < map.width && h.r >= 0 && h.r < map.height).toBe(true);
    }
    expect(spread(map, { q: 0, r: 0 }, 5)).toHaveLength(5);
  });
});

test("fire requests concentrate every gun on one hex; attack, stop and patrol carry their target", () => {
  const guns = [byBranch("art"), byBranch("mor")], at = { q: 30, r: 10 };
  expect(commandsFor("fire", guns, { hex: at }, map, ids()).map((c) => c.type === "fire" && c.at)).toEqual([at, at]);
  const enemy = "contact-1" as ContactId;
  expect(commandsFor("attack", [units[0]], { hex: at, contactId: enemy }, map, ids())[0]).toMatchObject({ type: "attack", target: enemy });
  expect(commandsFor("stop", [units[0]], null, map, ids())[0]).toEqual({ id: "c1", unitId: units[0].id, type: "stop" });
  expect(commandsFor("patrol", [byBranch("rec")], { hex: at }, map, ids())[0]).toMatchObject({ type: "patrol", to: at });
});

test("a sent command leaves the outbox only when the server answered for it", () => {
  const cmd = (id: string): Command => ({ id: id as CommandId, unitId: units[0].id, type: "stop" });
  const acks: CommandAck[] = [
    { id: "a" as CommandId, accepted: true, appliesInMs: 3000 },
    { id: "b" as CommandId, accepted: false, reason: "wrong_branch" },
  ];
  expect(settle([cmd("a"), cmd("b"), cmd("c")], acks)).toEqual({ left: [cmd("c")], rejected: [acks[1]] });
  expect(settle([cmd("a")], [])).toEqual({ left: [cmd("a")], rejected: [] });
});

test("game clock counts from 06:00 of day 1, and real time left follows the speed", () => {
  expect(gameClock(0)).toEqual({ day: 1, hhmm: "06:00" });
  expect(gameClock(475)).toEqual({ day: 1, hhmm: "13:55" });
  expect(gameClock(18 * 60 + 5)).toEqual({ day: 2, hhmm: "00:05" });
  expect(realMinutesLeft(180, 1)).toBe(3); // 게임 180분 = 현실 180초
  expect(realMinutesLeft(180, 2)).toBe(2);
  expect(realMinutesLeft(0, 5)).toBe(0);
});
