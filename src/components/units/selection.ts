import type { Catalog, FactionId, UnitType } from "@/api/types";

export function selectEntry(_catalog: Catalog, _unit: string | null, _faction: string | null): { faction: FactionId; unit: UnitType } {
  throw new Error("not implemented");
}
