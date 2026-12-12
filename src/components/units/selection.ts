import type { Catalog, FactionId, UnitType } from "@/api/types";

// 쿼리의 unit이 가장 앞선다. 없거나 모르는 값이면 faction의 첫 부대, 그것도 모르면 첫 진영의 첫 부대.
export function selectEntry(catalog: Catalog, unit: string | null, faction: string | null): { faction: FactionId; unit: UnitType } {
  const picked = catalog.unitTypes.find((u) => u.id === unit);
  if (picked) return { faction: picked.faction, unit: picked };
  const f = catalog.factions.find((x) => x.id === faction)?.id ?? catalog.factions[0].id;
  return { faction: f, unit: catalog.unitTypes.find((u) => u.faction === f)! };
}
