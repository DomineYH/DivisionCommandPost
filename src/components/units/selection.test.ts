import { describe, expect, it } from "vitest";
import type { Catalog, FactionId, UnitType } from "@/api/types";
import { selectEntry } from "@/components/units/selection";

const unit = (faction: FactionId, key: string) => ({ id: `${faction}-${key}`, faction }) as unknown as UnitType;
const catalog = {
  factions: [{ id: "rok" }, { id: "kpa" }],
  unitTypes: [unit("rok", "hq"), unit("rok", "inf"), unit("kpa", "hq"), unit("kpa", "art")],
  standardLoadouts: [],
} as unknown as Catalog;

describe("selectEntry", () => {
  it("opens the unit named in the query and its faction", () => {
    expect(selectEntry(catalog, "kpa-art", null)).toMatchObject({ faction: "kpa", unit: { id: "kpa-art" } });
  });

  it("the unit wins over a different faction in the query", () => {
    expect(selectEntry(catalog, "kpa-art", "rok")).toMatchObject({ faction: "kpa", unit: { id: "kpa-art" } });
  });

  it("falls back to the first unit of the queried faction", () => {
    expect(selectEntry(catalog, null, "kpa")).toMatchObject({ faction: "kpa", unit: { id: "kpa-hq" } });
    expect(selectEntry(catalog, "no-such-unit", "kpa")).toMatchObject({ faction: "kpa", unit: { id: "kpa-hq" } });
  });

  it("falls back to the first faction when the query names nothing known", () => {
    expect(selectEntry(catalog, null, null)).toMatchObject({ faction: "rok", unit: { id: "rok-hq" } });
    expect(selectEntry(catalog, null, "usa")).toMatchObject({ faction: "rok", unit: { id: "rok-hq" } });
  });
});
