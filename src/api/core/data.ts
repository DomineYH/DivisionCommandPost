import type { Basis, BattleMap, Branch, Catalog, Citation, DeployUnit, FactionId, LoadoutLine, MapId, Replay, RuleReason, Side, Stat, UnitType, UnitTypeId } from "@/api/types";
import { aiPick, toUnit, type CoreUnit } from "@/api/core";
import notes from "@/api/core/catalog-notes.json";
import { dataJson, deployUnits as deployUnitsJson } from "@/api/core/pkg/rules_wasm";

// 코어의 자료로 도감·전장을 만든다(ready() 뒤에 부른다). 값과 이름, 설명은 코어의 것, 출처는 근거 JSON의 것, 진영 이름과 기동 표기는 화면의 것이다.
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
type CoreNation = { id: FactionId; era: string; description: string; defenderCreditPct: number; attackerPoints: number; items: CoreItem[] };
type CoreData = { nations: CoreNation[]; maps: BattleMap[] };

const NAMES: Record<FactionId, string> = { rok: "국군", kpa: "북한군", pva: "중국군", ija: "일본군" };
const MOBILITY = { foot: "도보", truck: "차량", horse: "마필", track: "궤도" };
const LEAGUE_CREDITS = 100; // 리그전 표준 편성은 내장 AI가 이만큼으로 사는 편성이다
type Note = { status: "calc" | "rule"; why?: string; records: string[]; estimated: boolean }; // rule은 게임 규칙 값이다. 기록이 있어도 값의 출처가 아니다
type UnitNotes = Record<"men" | "sa" | "ha" | "df" | "mv" | "spot" | "rng" | "ammo" | "cost" | "max", Note>;
const SOURCES = notes.sources as Record<string, Citation>;
// 근거 JSON이 적는 사유. 화면 문구는 ko.ts의 것이다
const RULE_REASONS = new Map<string | undefined, RuleReason>([["구조 값", "structure"], ["식 없음", "no_formula"], ["입력 기록 없음", "no_record"], ["게임 규칙 값에서 계산", "from_rules"]]);

export function basis({ status, why, records, estimated }: Note): Basis {
  if (status === "calc") return { estimated, sources: records.map((id) => SOURCES[id]), rule: null };
  const rule = RULE_REASONS.get(why);
  if (!rule) throw new Error(`모르는 게임 규칙 값의 사유: ${why}`);
  return { estimated, sources: [], rule };
}
const stat = <T>(value: T, note: Note): Stat<T> => ({ value, ...basis(note) });

function unitType(faction: FactionId, it: CoreItem): UnitType {
  const note = (notes.factions[faction].periods[0].units as Record<string, UnitNotes>)[it.id];
  return {
    id: `${faction}-${it.id}` as UnitTypeId,
    faction,
    name: it.name,
    branch: it.branch,
    size: it.size,
    organization: it.count > 1 ? `${it.unit} ${it.count}개` : it.unit,
    description: it.description,
    cost: it.cost,
    costBasis: basis(note.cost),
    cap: it.max,
    capBasis: basis(note.max),
    units: it.count,
    stats: {
      strength: stat(it.men, note.men),
      softAttack: stat(it.softAttack100 / 100, note.sa),
      hardAttack: stat(it.hardAttack100 / 100, note.ha),
      defense: stat(it.defense100 / 100, note.df),
      mobility: stat(MOBILITY[it.mobility], note.mv),
      detection: stat(it.spot, note.spot),
      range: stat(it.range, note.rng),
      ammo: it.ammo > 0 ? stat(it.ammo, note.ammo) : null,
    },
  };
}

export function coreData(): { catalog: Catalog; maps: BattleMap[] } {
  const { nations, maps }: CoreData = JSON.parse(dataJson());
  const standard = (n: CoreNation): LoadoutLine[] => {
    const picks = aiPick(n.id, LEAGUE_CREDITS);
    return n.items.flatMap((it, i) => (picks[i] ? [{ typeId: `${n.id}-${it.id}` as UnitTypeId, count: picks[i] }] : []));
  };
  const catalog: Catalog = {
    factions: nations.map(({ id, era, description, defenderCreditPct, attackerPoints }) => ({ id, name: NAMES[id], era, description, defenderCreditPct, attackerPoints })),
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
