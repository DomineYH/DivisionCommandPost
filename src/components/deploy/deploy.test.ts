import { expect, test } from "vitest";
import type { DeploySync, DeployUnit, Hex, MapId, MatchId, MatchKind, Side, UnitId } from "@/api";
import { clock, mapInput, notice, place, remove, serverPlaced } from "@/components/deploy/deploy";

const zone: Hex[] = [{ q: 40, r: 1 }, { q: 41, r: 1 }, { q: 40, r: 2 }];
const a = "u1" as UnitId, b = "u2" as UnitId;
const unit = (id: UnitId, hex: Hex | null) => ({ id, hex }) as DeployUnit;

function sync(o: { kind?: MatchKind; mySide?: Side; turn?: Side; hexes?: (Hex | null)[] } = {}): DeploySync {
  const hexes = o.hexes ?? [null, null];
  return {
    matchId: "m" as MatchId, kind: o.kind ?? "friendly", mySide: o.mySide ?? "defender", mapId: "drill" as MapId, rev: 1, opponent: null, acks: [],
    phase: "deploy", turn: o.turn ?? "defender", remainingMs: 300_000, zone, myUnits: [unit(a, hexes[0]), unit(b, hexes[1])],
  };
}

test("a unit goes only on a free hex of the zone the server sent, can be moved and taken back", () => {
  expect(place({}, zone, a, { q: 20, r: 1 })).toBe("out_of_zone");
  const one = place({}, zone, a, zone[0]);
  expect(one).toEqual({ [a]: zone[0] });
  expect(place(one as object, zone, b, zone[0])).toBe("occupied");
  expect(place(one as object, zone, a, zone[0])).toEqual({ [a]: zone[0] }); // 제자리에 다시 놓기
  const moved = place(one as object, zone, a, zone[1]);
  expect(moved).toEqual({ [a]: zone[1] });
  expect(remove(moved as object, a)).toEqual({});
});

test("the units the server already placed start as placed", () => {
  expect(serverPlaced(sync({ hexes: [zone[2], null] }))).toEqual({ [a]: zone[2] });
});

test("notices come only from server state: external AI turn, placed without my submit, or my submit done", () => {
  expect(notice(sync(), false)).toBeNull();
  expect(notice(sync({ kind: "league" }), false)).toBe("external");
  expect(notice(sync({ kind: "practice" }), false)).toBe("external");
  expect(notice(sync({ hexes: [zone[0], zone[1]] }), false)).toBe("auto"); // 내 차례가 시작될 때 이미 다 놓임
  expect(notice(sync({ turn: "attacker", hexes: [zone[0], zone[1]] }), false)).toBe("auto"); // 차례가 이미 넘어감(시간 초과)
  expect(notice(sync({ turn: "attacker", hexes: [zone[0], zone[1]] }), true)).toBe("submitted");
  expect(notice(sync({ mySide: "attacker", turn: "defender" }), false)).toBeNull(); // 상대 배치 중
  expect(notice(sync({ kind: "friendly" }), false)).toBeNull(); // 친선전 외부 AI는 지금 수동 차례
});

test("the map input holds only my placed units and shows the zone as the visible area", () => {
  const view = mapInput(sync(), { [b]: zone[1] }, 44);
  expect(view.myUnits.map((u) => [u.id, u.hex])).toEqual([[b, zone[1]]]);
  expect(view.visibleHexes).toEqual([1 * 44 + 40, 1 * 44 + 41, 2 * 44 + 40]);
  expect([view.contacts, view.ghosts, view.events, view.pending]).toEqual([[], [], [], []]);
  expect(view.pace.paused).toBe(true);
});

test("the countdown shows minutes and seconds, rounding up and never below zero", () => {
  expect([clock(300_000), clock(59_001), clock(1), clock(0), clock(-5)]).toEqual(["5:00", "1:00", "0:01", "0:00", "0:00"]);
});
