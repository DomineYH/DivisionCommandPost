import { describe, expect, test } from "vitest";
import { fixtureSync } from "@/components/map/fixture";
import { fixtureQuery } from "@/components/map/fixtureQuery";

describe("/battle?fixture=N is a development tool only", () => {
  const prod = { NODE_ENV: "production" };

  test("in production it is ignored unless DEV_UI=1 at request time", () => {
    expect(fixtureQuery({ fixture: "200" }, prod)).toBeNull();
    expect(fixtureQuery({ fixture: "200" }, { ...prod, DEV_UI: "1" })).toEqual({ n: 200, night: false, mode: "select" });
    expect(fixtureQuery({ fixture: "200" }, { NODE_ENV: "development" })).not.toBeNull();
  });

  test("N outside 1..1000, or not a whole number, falls back to the real battle", () => {
    const dev = { NODE_ENV: "development" };
    for (const n of ["0", "-3", "1001", "2.5", "abc", undefined]) expect(fixtureQuery({ fixture: n }, dev)).toBeNull();
    expect(fixtureQuery({ fixture: "1" }, dev)?.n).toBe(1);
    expect(fixtureQuery({ fixture: "1000" }, dev)?.n).toBe(1000);
  });

  test("night and a known command mode are read; an unknown mode means select", () => {
    const dev = { NODE_ENV: "development" };
    expect(fixtureQuery({ fixture: "5", night: "1", mode: "patrol" }, dev)).toEqual({ n: 5, night: true, mode: "patrol" });
    expect(fixtureQuery({ fixture: "5", mode: "nuke" }, dev)?.mode).toBe("select");
  });

  test("every allowed N builds without errors and has exactly N markers", () => {
    for (const n of [1, 2, 3, 6, 7, 200, 1000]) {
      const s = fixtureSync(n);
      expect(s.myUnits.length + s.contacts.length + s.ghosts.length).toBe(n);
    }
  });
});
