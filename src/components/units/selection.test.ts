import { describe, expect, it } from "vitest";
import { catalog } from "@/api/fake/data";
import { selectEntry } from "@/components/units/selection";

describe("selectEntry", () => {
  it("opens the unit named in the query and its faction", () => {
    expect(selectEntry(catalog, "kpa-art", null)).toMatchObject({ faction: "kpa", unit: { id: "kpa-art" } });
  });

  it("the unit wins over a different faction in the query", () => {
    expect(selectEntry(catalog, "pva-rec", "rok")).toMatchObject({ faction: "pva", unit: { id: "pva-rec" } });
  });

  it("falls back to the first unit of the queried faction", () => {
    expect(selectEntry(catalog, null, "ija")).toMatchObject({ faction: "ija", unit: { id: "ija-hq" } });
    expect(selectEntry(catalog, "no-such-unit", "ija")).toMatchObject({ faction: "ija", unit: { id: "ija-hq" } });
  });

  it("falls back to the first faction when the query names nothing known", () => {
    expect(selectEntry(catalog, null, null)).toMatchObject({ faction: "rok", unit: { id: "rok-hq" } });
    expect(selectEntry(catalog, null, "usa")).toMatchObject({ faction: "rok", unit: { id: "rok-hq" } });
  });
});
