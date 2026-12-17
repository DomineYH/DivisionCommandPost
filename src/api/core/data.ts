import type { BattleMap, Branch, Catalog, DeployUnit, FactionId, LoadoutLine, MapId, Replay, Side, Stat, UnitType, UnitTypeId } from "@/api/types";
import { aiPick, toUnit, type CoreUnit } from "@/api/core";
import { dataJson, deployUnits as deployUnitsJson } from "@/api/core/pkg/rules_wasm";

// 코어의 자료로 도감·전장을 만든다(ready() 뒤에 부른다). 이름과 설명은 코어의 것, 진영 이름과 기동 표기는 화면의 것이다.
type CoreItem = {
  id: string;
  name: string;
  unit: string;
  branch: Branch;
  size: string;
  count: number;
  men: number;
  // 소수 자료는 100배 정수로 온다. 셋째 자리가 생기면 crates/wasm/tests/data.rs가 실패한다
  softAttack100: number;
  hardAttack100: number;
  defense100: number;
  mobility: keyof typeof MOBILITY;
  spot: number;
  range: number;
  ammo: number;
  cost: number;
  max: number;
  description: string;
};
type CoreData = { nations: { id: FactionId; era: string; description: string; items: CoreItem[] }[]; maps: BattleMap[] };

const NAMES: Record<FactionId, string> = { rok: "국군", kpa: "북한군", pva: "중국군", ija: "일본군" };
const MOBILITY = { foot: "도보", truck: "차량", horse: "마필", track: "궤도" };
const LEAGUE_CREDITS = 100; // 리그전 표준 편성은 내장 AI가 이만큼으로 사는 편성이다
const stat = <T>(value: T): Stat<T> => ({ value, estimated: false, sources: [] });

function unitType(faction: FactionId, it: CoreItem): UnitType {
  return {
    id: `${faction}-${it.id}` as UnitTypeId,
    faction,
    name: it.name,
    branch: it.branch,
    size: it.size,
    organization: it.count > 1 ? `${it.unit} ${it.count}개` : it.unit,
    description: it.description,
    cost: it.cost,
    cap: it.max,
    units: it.count,
    stats: {
      strength: stat(it.men),
      softAttack: stat(it.softAttack100 / 100),
      hardAttack: stat(it.hardAttack100 / 100),
      defense: stat(it.defense100 / 100),
      mobility: stat(MOBILITY[it.mobility]),
      detection: stat(it.spot),
      range: stat(it.range),
      ammo: it.ammo > 0 ? stat(it.ammo) : null,
    },
  };
}

export function coreData(): { catalog: Catalog; maps: BattleMap[] } {
  const { nations, maps }: CoreData = JSON.parse(dataJson());
  const standard = (n: CoreData["nations"][number]): LoadoutLine[] => {
    const picks = aiPick(n.id, LEAGUE_CREDITS);
    return n.items.flatMap((it, i) => (picks[i] ? [{ typeId: `${n.id}-${it.id}` as UnitTypeId, count: picks[i] }] : []));
  };
  const catalog: Catalog = {
    factions: nations.map((n) => ({ id: n.id, name: NAMES[n.id], era: n.era, description: n.description })),
    unitTypes: nations.flatMap((n) => n.items.map((it) => unitType(n.id, it))),
    standardLoadouts: nations.map((n) => ({ faction: n.id, units: standard(n) })),
  };
  return { catalog, maps };
}

// 전투 전 한 진영의 부대. 놓지 않은 부대의 칸은 null이다.
export function deployUnits(mapId: MapId, side: Side, own: Pick<Replay["sides"][Side], "faction" | "loadout" | "deployment">): DeployUnit[] {
  const units: (Omit<DeployUnit, "ammo"> & CoreUnit)[] = JSON.parse(deployUnitsJson(mapId, side, JSON.stringify(own)));
  return units.map(toUnit);
}
