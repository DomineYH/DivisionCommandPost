import { describe, expect, test } from "vitest";
import type { OwnUnit, UnitId } from "@/api";
import { rows, summary } from "@/components/battle/roster/rows";
import { fixtureSync } from "@/components/map/fixture";

const base = fixtureSync(1).myUnits[0];
const unit = (id: string, o: Partial<OwnUnit>): OwnUnit => ({ ...base, id: id as UnitId, name: id, manual: false, status: "ok", ...o });

// 편제 순(sync 순서): 1연대 a, 와해된 1연대 f, 1연대 b, 직할 c, 1연대 d, 와해된 직할 e
const units = [
  unit("a", { group: "1연대", branch: "inf", strength: 600, strengthMax: 800, morale: 70, manual: true }),
  unit("f", { group: "1연대", branch: "inf", strength: 0, strengthMax: 800, morale: 0, status: "destroyed", manual: true }),
  unit("b", { group: "1연대", branch: "inf", strength: 300, strengthMax: 800, morale: 20 }),
  unit("c", { group: "", branch: "art", strength: 400, strengthMax: 400, morale: 70, ammo: 30, ammoMax: 100 }),
  unit("d", { group: "1연대", branch: "eng", strength: 300, strengthMax: 500, morale: 50, status: "retreating", manual: true }),
  unit("e", { group: "", branch: "mor", strength: 0, strengthMax: 200, morale: 0, ammo: 0, ammoMax: 50, status: "destroyed" }),
];
const names = (sort: Parameters<typeof rows>[1]) => rows(units, sort).map((r) => (r.kind === "group" ? `[${r.group}]` : r.unit.name));

describe("roster rows (BT-5)", () => {
  test("by organization: a group head row first where the group first appears, then its units; destroyed units last in their group and not picked by the head row", () => {
    expect(names("org")).toEqual(["[1연대]", "a", "b", "d", "f", "[]", "c", "e"]);
    expect(rows(units, "org")[0]).toMatchObject({ kind: "group", ids: ["a", "b", "d"] });
  });

  test("lowest morale first, destroyed units last", () => {
    expect(names("morale")).toEqual(["b", "d", "a", "c", "f", "e"]);
  });

  test("fewest men first, ties keep the organization order, destroyed units last", () => {
    expect(names("strength")).toEqual(["b", "d", "c", "a", "f", "e"]);
  });

  test("manual units first, each part in organization order, destroyed units last", () => {
    expect(names("manual")).toEqual(["a", "d", "b", "c", "f", "e"]);
  });
});

describe("roster summary tiles (BT-5)", () => {
  test("survivors and losses, average morale, combat-ready maneuver units, gun ammo and manual count", () => {
    expect(summary(units)).toEqual({
      men: 1600,
      lost: 3500 - 1600,
      morale: 53, // (70+20+70+50)/4 = 52.5
      ready: 2, // a·b: d는 후퇴 중, c는 포병
      maneuver: 4, // 와해된 f도 센다
      ammo: 0.3, // 와해된 박격포는 빼고 포병 30/100
      manual: 2,
    });
  });

  test("no guns left: ammo is unknown, not zero", () => {
    expect(summary(units.slice(0, 2)).ammo).toBeNull();
  });
});
