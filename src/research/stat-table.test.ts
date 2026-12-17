import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { ALL_RULE, compute, DOC, grade, load, render, splice, type Cell, type Data } from "../../scripts/stat-table";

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
  expect(splice(doc, render(data))).toBe(doc);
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
        if (!c.records.length) expect([c.stat, c.flags], c.key).toEqual(["cost", [ALL_RULE]]);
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
  test("오타 난 입력 이름·부대·매개변수는 조용히 넘어가지 않는다", () => {
    const value = { record: "kpa-054", read: "value" };
    expect(() => compute(withInput("kpa/hq", "mens", value))).toThrow("mens");
    expect(() => compute(withInput("kpa/hqq", "men", value))).toThrow("kpa/hqq");
    const d = structuredClone(data);
    d.inputs.factions.kpa.nigth = { level: 2, evidence: [] };
    expect(() => grade(d)).toThrow("nigth");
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

// 기대값은 식의 글과 기록의 수로 손으로 계산했다
describe("식마다 손 계산 한 건", () => {
  test.each([
    ["ija/reg", "sa", 10], // 소총 677 + 경기 37×5 + 중기 12×10 + 척탄통 36×3 + 보병포 2×10 = 1,110 → ×0.00901
    ["pva/reg", "sa", 5], // (614 + 168 + 94×5 + 27×10 + 28×3 + 12×8 + 3×10) ÷ 3 = 577.3 → ×0.00901 = 5.2
    ["kpa/su76", "sa", 12], // 3.92 × 0.76 × √16 = 11.9
    ["kpa/at", "ha", 9], // 3.2인치 = 81.28mm, 3.12 × 0.8128 × √12 = 8.78
    ["kpa/eng", "df", 5], // 2.7 × √3.33 = 4.93
    ["kpa/su76", "df", 7], // 1.15 × √36 = 6.9
    ["ija/h105", "mv", "horse"],
    ["kpa/t34", "mv", "track"],
    ["kpa/t34", "arm", 2],
    ["kpa/su76", "arm", 1],
    ["kpa/su76", "vr", 20], // 25mph = 40.2km/h의 절반
    ["kpa/su76", "vo", 12], // 15mph = 24.1km/h의 절반
    ["kpa/a122", "fp", 6], // 0.363 × 12 × 1.22² = 6.48
    ["ija/fa75", "fp", 2], // 0.363 × (4 × 3) × 0.75² = 2.45
    ["ija/reg", "cost", 23], // 3 × (0.65×10 + 0.57×2 + 0.01×9) = 23.2
    ["rok/m3", "cost", 7], // 0.65 + 0.57 + 0.02 + 0.62×6 + 0.15×14 = 7.06
  ])("%s %s = %s", (key, stat, value) => expect(find(cells, key, stat)).toMatchObject({ status: "calc", value }));

  test("척도의 기준 부대는 계산값이 데모 값과 같다", () => {
    for (const [key, stat] of [["ija/reg", "sa"], ["kpa/t34", "sa"], ["kpa/t34", "ha"], ["ija/reg", "df"], ["kpa/t34", "df"], ["rok/m3", "fp"]]) {
      const c = find(cells, key, stat);
      expect(c, `${key} ${stat}`).toMatchObject({ status: "calc", value: c.demo });
    }
  });
});

describe("입력만 바꿔도 다시 계산된다", () => {
  const changed = (d: Data) => compute(d).filter((c, i) => c.value !== cells[i].value).map((c) => `${c.key} ${c.stat}`);
  test("입력이 빠지면 그 입력에 기대는 칸이 데모 값으로 돌아간다", () => {
    const d = structuredClone(data);
    delete d.inputs.units["kpa/eng"].men;
    const after = compute(d);
    for (const stat of ["men", "df"]) expect(find(after, "kpa/eng", stat)).toMatchObject({ status: "rule", value: find(cells, "kpa/eng", stat).demo, why: "입력 기록 없음" });
  });
  test("지금 입력이 없는 탄약도 휴대량과 발사 속도를 넣으면 계산된다", () => {
    const d = withInput("rok/m2", "carried_rounds", { record: "kpa-100", number: 60, quote: "문당 탄약 60발" });
    d.inputs.units["rok/m2"].sustained_rpm = { record: "rok-086", number: 4, quote: "발사 속도 분당 4발" };
    expect(find(compute(d), "rok/m2", "ammo")).toMatchObject({ status: "calc", value: 3, records: ["kpa-100", "rok-086"] }); // 60 ÷ (4 × 5분)
    expect(changed(d)).toEqual(["rok/m2 ammo"]);
  });
  test("입력 하나를 바꾸면 그 칸과 거기서 나오는 비용만 바뀐다", () => {
    const d = withInput("rok/m3", "range_yd", { record: "rok-086", read: "value" }); // 8,200 → 12,500야드
    expect(changed(d)).toEqual(["rok/m3 rng", "rok/m3 cost"]);
    expect(find(compute(d), "rok/m3", "rng").value).toBe(22);
  });
});

test("비용은 본부를 뺀 34칸을 계산하고, 기록이 하나도 없는 비용은 그렇다고 표시한다", () => {
  const cost = cells.filter((c) => c.stat === "cost");
  expect(cost.filter((c) => c.status === "calc")).toHaveLength(34);
  expect(cost.filter((c) => c.status === "rule").map((c) => [c.key, c.value])).toEqual([["rok/hq", 0], ["kpa/hq", 0], ["pva/hq", 0], ["ija/hq", 0]]);
  expect(cost.filter((c) => c.flags.includes(ALL_RULE)).every((c) => c.records.length === 0)).toBe(true);
});

describe("진영 성향값과 행동 매개변수", () => {
  const grades = grade(data);
  test("진영마다 성향값 6칸과 행동 매개변수 6칸이 등급이거나 게임 규칙 값이다", () => {
    expect(grades).toHaveLength(48);
    for (const c of grades) {
      if (c.status === "calc") expect(c.records.length, `${c.key} ${c.stat}`).toBeGreaterThan(0);
      else expect([c.value, !!c.why], `${c.key} ${c.stat}`).toEqual([c.demo, true]);
    }
  });
  test("기준 시점 기록으로 등급을 준 칸", () => {
    expect(Object.fromEntries(grades.filter((c) => c.status === "calc").map((c) => [`${c.key} ${c.stat}`, c.value]))).toEqual({
      "rok supply": 0.18,
      "kpa night": 1.25, "kpa mtnf": 0.75, "kpa night_attack": 2, "kpa infiltration": 2,
      "pva supply": 0.18, "pva stealth": 1, "pva nmove": 1, "pva night_attack": 2, "pva infiltration": 2,
      "ija hold": 15, "ija night_attack": 2, "ija infiltration": 2, "ija collapse": 0,
    });
  });
  const withGrade = (g: Data["inputs"]["factions"][string][string], name = "collapse") => {
    const d = structuredClone(data);
    d.inputs.factions.rok[name] = g;
    return d;
  };
  test("변화 시점 기록, C등급 기록, 사례 한 건으로는 등급을 줄 수 없다", () => {
    expect(() => grade(withGrade({ level: 2, evidence: [{ record: "rok-106", quote: "did not stop" }] }))).toThrow("변화 시점");
    expect(() => grade(withGrade({ level: 2, evidence: [{ record: "pva-009", quote: "850" }] }))).toThrow("C등급");
    expect(() => grade(withGrade({ level: 2, evidence: [{ record: "rok-102", quote: "panicked" }] }))).toThrow("사례 한 건");
    expect(() => grade(withGrade({ level: 2, evidence: [{ record: "rok-094", quote: "없는 글" }] }))).toThrow("인용");
  });
  test("등급 대신 수를 쓰는 매개변수는 기록의 수가 그대로 나온다", () => {
    const d = withGrade({ number: 4, evidence: [{ record: "rok-041", quote: "a few days of combat" }] }, "offensive_days");
    expect(find(grade(d), "rok", "offensive_days")).toMatchObject({ status: "calc", value: 4, records: ["rok-041"] });
  });
});
