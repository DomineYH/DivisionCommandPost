import type { Branch, OwnUnit, UnitId } from "@/api";

export type Sort = "org" | "morale" | "strength" | "manual";
export type Row = { kind: "group"; group: string; ids: UnitId[] } | { kind: "unit"; unit: OwnUnit };
export type Summary = {
  men: number;
  lost: number;
  morale: number | null;
  ready: number;
  maneuver: number;
  ammo: number | null; // 포병·박격포 탄약 남은 비율(0~1)
  manual: number;
};

export const SORTS: Sort[] = ["org", "morale", "strength", "manual"];
export const LOW_MORALE = 35; // 지도 표지의 사기 막대가 붉어지는 값과 같다
const MANEUVER: Branch[] = ["inf", "arm", "rec", "eng"];
const GUNS: Branch[] = ["art", "mor"];
const sum = (xs: OwnUnit[], f: (u: OwnUnit) => number) => xs.reduce((a, u) => a + f(u), 0);

// 와해된 부대도 표에 넣되 맨 아래(편제 순에서는 그룹 안 맨 아래)에 두고, 그룹 머리줄로 고르지 않는다.
// 편제 순은 sync의 순서이고, 그룹이 처음 나온 자리에 머리줄을 둔다. 나머지 정렬은 같은 값이면 편제 순을 지킨다.
export function rows(units: OwnUnit[], sort: Sort): Row[] {
  const gone = (u: OwnUnit) => (u.status === "destroyed" ? 1 : 0);
  if (sort === "org") {
    const groups = [...new Set(units.map((u) => u.group))];
    return groups.flatMap((g) => {
      const members = units.filter((u) => u.group === g).toSorted((a, b) => gone(a) - gone(b));
      const ids = members.filter((u) => !gone(u)).map((u) => u.id);
      return [{ kind: "group" as const, group: g, ids }, ...members.map((unit) => ({ kind: "unit" as const, unit }))];
    });
  }
  const key = (u: OwnUnit) => (sort === "morale" ? u.morale : sort === "strength" ? u.strength : u.manual ? 0 : 1);
  return units.toSorted((a, b) => gone(a) - gone(b) || key(a) - key(b)).map((unit) => ({ kind: "unit", unit }));
}

export function summary(units: OwnUnit[]): Summary {
  const alive = units.filter((u) => u.status !== "destroyed");
  const guns = alive.filter((u) => GUNS.includes(u.branch) && u.ammoMax !== null);
  const ammoMax = sum(guns, (u) => u.ammoMax ?? 0);
  return {
    men: sum(alive, (u) => u.strength),
    lost: sum(units, (u) => u.strengthMax) - sum(alive, (u) => u.strength),
    morale: alive.length ? Math.round(sum(alive, (u) => u.morale) / alive.length) : null,
    ready: alive.filter((u) => MANEUVER.includes(u.branch) && u.status === "ok").length,
    maneuver: units.filter((u) => MANEUVER.includes(u.branch)).length,
    ammo: ammoMax ? sum(guns, (u) => u.ammo ?? 0) / ammoMax : null,
    manual: alive.filter((u) => u.manual).length,
  };
}
