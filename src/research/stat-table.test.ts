import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { compute, DOC, load, render, splice, type Cell, type Data } from "../../scripts/stat-table";

const data = load(), cells = compute(data);
const find = (cs: Cell[], key: string, stat: string) => cs.find((c) => c.key === key && c.stat === stat)!;
const values = (stat: string) => Object.fromEntries(cells.filter((c) => c.stat === stat && c.status === "calc").map((c) => [c.key, c.value]));
// 입력 하나를 바꾼 사본
const withInput = (unit: string, name: string, input: unknown): Data => {
  const d = structuredClone(data);
  d.inputs.units[unit] = { ...d.inputs.units[unit], [name]: input as Data["inputs"]["units"][string][string] };
  return d;
};

test("문서의 생성 구간은 스크립트 출력과 글자 그대로 같다", () => {
  const doc = readFileSync(DOC, "utf8");
  expect(splice(doc, render(data, cells))).toBe(doc);
});

test("생성 구간 표지가 없거나 둘 이상이면 거절한다", () => {
  const pair = "<!-- stat-table:begin -->\n<!-- stat-table:end -->\n";
  expect(() => splice("글", "표")).toThrow("표지");
  expect(() => splice(pair + pair, "표")).toThrow("표지");
});

describe("모든 칸에 근거가 있거나 게임 규칙 값이다", () => {
  test("부대 38종마다 표시 능력치 10칸과 내부 값 5칸", () => {
    expect(new Set(cells.map((c) => c.key)).size).toBe(38);
    expect(cells).toHaveLength(38 * 15);
  });
  test("계산값은 식과 실제로 있는 기록 id를, 게임 규칙 값은 데모 값과 이유를 가진다", () => {
    for (const c of cells) {
      if (c.status === "calc") {
        expect(c.formula, `${c.key} ${c.stat}`).toBeTruthy();
        expect(c.records.length, `${c.key} ${c.stat}`).toBeGreaterThan(0);
        for (const id of c.records) expect(data.records, id).toHaveProperty(id);
      } else {
        expect(c.value).toBe(c.demo);
        expect(c.why, `${c.key} ${c.stat}`).toBeTruthy();
      }
    }
  });
});

describe("입력 대조", () => {
  test("없는 기록, 기록에 없는 인용, 인용에 없는 수, value 없는 기록은 거절한다", () => {
    expect(() => compute(withInput("kpa/hq", "men", { record: "kpa-999", read: "value" }))).toThrow("kpa-999");
    expect(() => compute(withInput("kpa/hq", "men", { record: "kpa-054", number: 255, quote: "장교 84" }))).toThrow("인용");
    expect(() => compute(withInput("kpa/hq", "men", { record: "kpa-054", number: 25, quote: "사병 172(255명)" }))).toThrow("수 25");
    expect(() => compute(withInput("rok/hq", "men", { record: "rok-018", read: "value" }))).toThrow("value");
  });
});

describe("조사자가 손으로 적은 값(unit-data.md)과 같다", () => {
  test("사거리 13칸", () => {
    expect(values("rng")).toEqual({
      "rok/m3": 14, "rok/m2": 22, "rok/h155": 29, "rok/mor": 8, "kpa/a76": 26, "kpa/a122": 23, "kpa/mor": 12,
      "pva/pack": 16, "pva/mor": 6, "pva/a76": 26, "pva/a122": 23, "ija/fa75": 23, "ija/h105": 22,
    });
  });
  test("병력 15칸", () => {
    expect(values("men")).toEqual({
      "rok/reg": 859, "kpa/hq": 255, "kpa/reg": 622, "kpa/a76": 292, "kpa/a122": 292, "kpa/mor": 68, "kpa/su76": 110, "kpa/at": 226, "kpa/eng": 333,
      "pva/reg": 850, "ija/hq": 300, "ija/reg": 1099, "ija/fa75": 540, "ija/rec": 730, "ija/eng": 900,
    });
  });
  test("보유 상한 13칸", () => {
    expect(values("max")).toEqual({
      "rok/reg": 3, "rok/m3": 1, "rok/m2": 3, "rok/h155": 1, "rok/eng": 1, "rok/tank": 1,
      "kpa/reg": 3, "kpa/a76": 2, "kpa/a122": 1, "kpa/mor": 3, "kpa/su76": 1, "ija/reg": 3, "ija/fa75": 3,
    });
  });
});

test("미정 입력은 두 값을 모두 낸다", () => {
  const men = find(cells, "pva/reg", "men");
  expect([men.value, men.records, men.alt?.value, men.alt?.records]).toEqual([850, ["pva-009"], 1000, ["pva-003"]]);
  expect(men.flags).toContain("C등급만");
  expect(men.alt?.flags).not.toContain("C등급만");
});
