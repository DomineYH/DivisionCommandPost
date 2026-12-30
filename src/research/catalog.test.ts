import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { generate } from "../../scripts/gen-core-data.mjs";
import { compute, grade, load } from "../../scripts/stat-table";
import scenarios from "../../docs/research/data/scenarios.json";

type Cell = { value: number | string | null; status: string; why?: string; records: string[]; estimated: boolean; onlyC: boolean; flags: string[] };
type Notes = {
  factions: Record<string, {
    periods: { id: string; label: string; units: Record<string, { from: string | null }> }[]; // from 말고는 모두 칸
    traits: Record<string, Cell>;
    doctrine: { guidance: { text: string; records: string[] }[] }; // guidance 말고는 모두 칸
    balance: Record<string, Cell>;
  }>;
  sources: Record<string, { grade: string; cite: string; page: string }>;
  summary: { calc: number; rule: Record<string, number> };
};

const notes: Notes = JSON.parse(readFileSync(new URL("../api/core/catalog-notes.json", import.meta.url), "utf8"));
const data = load();
const WHY = ["구조 값", "식 없음", "입력 기록 없음", "게임 규칙 값에서 계산", "미정", "균형 보정"];

const cellsOf = (x: object) => Object.entries(x).filter(([k]) => k !== "from" && k !== "guidance") as [string, Cell][];
// 근거 JSON의 모든 칸. 이름은 "진영/부대 능력치"나 "진영 매개변수", "진영 보정값"이다
const cells = Object.entries(notes.factions).flatMap(([k, f]) => [
  ...f.periods.flatMap((p) => Object.entries(p.units).flatMap(([id, unit]) => cellsOf(unit).map(([stat, c]) => ({ name: `${k}/${id} ${stat}`, c })))),
  ...cellsOf(f.traits).map(([stat, c]) => ({ name: `${k} ${stat}`, c })),
  ...cellsOf(f.doctrine).map(([stat, c]) => ({ name: `${k} ${stat}`, c })),
  ...cellsOf(f.balance).map(([stat, c]) => ({ name: `${k} ${stat}`, c })),
]);
const cell = (name: string) => cells.find((x) => x.name === name)!.c;

test("칸은 산정식 결과표의 칸과 진영 보정 전부이고 값·기록·표시·상태·사유가 결과표와 같다", () => {
  const table = [...compute(data), ...grade(data)].map((c) => {
    const bare = c.status === "calc" && !c.records.length; // 식은 있으나 입력이 모두 게임 규칙 값이다
    return [`${c.key} ${c.stat}`, c.value, c.records, c.flags, ...(bare ? ["rule", "게임 규칙 값에서 계산"] : [c.status, c.why])];
  });
  table.push(["ija def_credit_pct", 115, [], [], "rule", "균형 보정"], ["pva atk_points", 6, [], [], "rule", "균형 보정"]); // #88
  const shown = cells.map(({ name, c }) => [name, c.value, c.records, c.flags, c.status, c.why]);
  const sorted = (rows: unknown[][]) => rows.sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1));
  expect(sorted(shown)).toEqual(sorted(table));
});

describe("모든 칸에 근거가 있거나 게임 규칙 값이다", () => {
  test("계산값에는 실제로 있는 기록이, 게임 규칙 값에는 정해진 사유가 있다", () => {
    for (const { name, c } of cells) {
      if (c.status === "calc") expect([c.records.length > 0, c.why], name).toEqual([true, undefined]);
      else expect([c.status, WHY.includes(c.why!)], name).toEqual(["rule", true]);
    }
  });
  test("쓰인 기록마다 기록 파일의 등급·출처 제목·쪽이 있고, 쓰이지 않은 기록은 없다", () => {
    const used = new Set(Object.values(notes.factions).flatMap((f) => f.doctrine.guidance.flatMap((g) => g.records)).concat(cells.flatMap(({ c }) => c.records)));
    expect(new Set(Object.keys(notes.sources))).toEqual(used);
    for (const [id, s] of Object.entries(notes.sources)) {
      const r = data.records[id] as (typeof data.records)[string] & { source_title: string; page: string };
      expect(s, id).toEqual({ grade: r.grade, cite: r.source_title, page: r.page });
      expect(["A", "B", "C"], id).toContain(s.grade);
    }
  });
  test("요약의 개수는 칸을 다시 센 값이다", () => {
    const count = (why: string) => cells.filter(({ c }) => c.why === why).length;
    expect(notes.summary).toEqual({ calc: cells.filter(({ c }) => c.status === "calc").length, rule: Object.fromEntries(WHY.map((w) => [w, count(w)])) });
  });
  test("기록 없이 계산한 비용은 게임 규칙 값이다", () => {
    const why = "게임 규칙 값에서 계산";
    expect(cells.filter(({ c }) => c.why === why).map((x) => x.name).sort()).toEqual(
      ["ija/at", "kpa/rec", "pva/at", "pva/eng", "pva/kat", "pva/rec", "rok/at", "rok/eng", "rok/rec"].map((k) => `${k} cost`),
    );
  });
});

test("C등급만은 기록이 모두 C인 칸이고, 추정은 기록이나 산정 과정이 추정인 칸이다", () => {
  for (const { name, c } of cells) {
    const recs = c.records.map((id) => data.records[id]);
    expect(c.onlyC, name).toBe(recs.length > 0 && recs.every((r) => r.grade === "C"));
    expect(c.estimated, name).toBe(recs.some((r) => r.estimated) || c.flags.includes("추정"));
  }
  expect(cell("pva/reg men")).toMatchObject({ value: 850, onlyC: true });
  expect(cell("rok/reg men")).toMatchObject({ value: 859, estimated: true });
});

test("미정 칸은 기록과 사유를 지우지 않고, 비움은 등급 0과 다르다", () => {
  expect(cell("rok collapse")).toMatchObject({ value: null, status: "rule", why: "미정", records: ["rok-102", "rok-094"] });
  expect(cell("rok collapse").flags[0]).toContain("엇갈린다");
  expect(cell("ija collapse")).toMatchObject({ value: 0, status: "calc" });
});

test("진영마다 기준 시점 하나이고 변화 시점 부대에는 시작 연도가 있다", () => {
  expect(Object.values(notes.factions).map((f) => f.periods.map((p) => p.label))).toEqual([["1950-06"], ["1950-06"], ["1950-10"], ["1940년대"]]);
  const from = Object.entries(notes.factions).flatMap(([k, f]) => Object.entries(f.periods[0].units).flatMap(([id, u]) => (u.from ? [[`${k}/${id}`, u.from]] : [])));
  expect(Object.fromEntries(from)).toEqual({
    "rok/m2": "1950", "rok/h155": "1952", "rok/mor": "1951", "rok/tank": "1951", "pva/a76": "1951", "pva/a122": "1952", "pva/kat": "1951",
  });
});

test("지침문은 등급이 있는 행동 매개변수마다 한 문장이고 그 칸의 기록을 단다", () => {
  for (const [k, { doctrine }] of Object.entries(notes.factions)) {
    expect(doctrine.guidance.map((g) => g.records), k).toEqual(cellsOf(doctrine).filter(([, c]) => c.value !== null).map(([, c]) => c.records));
    for (const g of doctrine.guidance) expect([g.text.length > 0, g.records.length > 0], k).toEqual([true, true]);
  }
});

describe("생성기는 코어의 가정을 어기는 자료를 거절한다", () => {
  const broken = (change: (nations: ReturnType<typeof load>["nations"]) => void) => () => {
    const d = structuredClone(data);
    change(d.nations);
    return generate(d);
  };
  const item = (n: ReturnType<typeof load>["nations"], k: string, id: string) => n[k].items.find((it) => it.id === id)!;
  test("지금 자료는 통과한다", () => expect(broken(() => {})).not.toThrow());
  test.each<[string, string, string, number, string]>([
    ["rok", "rec", "men", 0, "rok/rec men"],
    ["rok", "rec", "df", 0, "rok/rec df"],
    ["rok", "rec", "max", 0, "rok/rec max"],
    ["rok", "rec", "max", 1.5, "max: 정수가 아니다: 1.5"],
    ["rok", "rec", "sa", 3.125, "sa: 1/100 단위가 아니다: 3.125"],
  ])("%s/%s %s = %s", (k, id, stat, value, message) => {
    expect(broken((n) => { item(n, k, id)[stat] = value; })).toThrow(message);
  });
  test("연대 수보다 큰 보병연대 상한, 겹친 부대 id", () => {
    expect(broken((n) => { (n.ija.regs as string[]).pop(); })).toThrow("ija/reg max");
    expect(broken((n) => { n.kpa.items.push({ ...item(n, "kpa", "rec") }); })).toThrow("kpa/rec");
  });
  test("게임 규칙 값이라는 표시가 없는 진영 보정(#88)", () => {
    const cell = (n: ReturnType<typeof load>["nations"], k: string, id: string) => n[k][id] as { status: string };
    expect(broken((n) => { cell(n, "ija", "def_credit_pct").status = "calc"; })).toThrow("ija def_credit_pct: 게임 규칙 값");
    expect(broken((n) => { cell(n, "pva", "atk_points").status = "calc"; })).toThrow("pva atk_points: 게임 규칙 값");
    for (const bare of [6, 0, null]) expect(broken((n) => { n.pva.atk_points = bare; }), String(bare)).toThrow("pva atk_points: 게임 규칙 값");
  });
  test("진영의 모르는 칸: 이름이 틀린 보정을 없는 것으로 보지 않는다", () => {
    expect(broken((n) => { n.pva.atk_point = n.pva.atk_points; delete n.pva.atk_points; })).toThrow("pva: 모르는 칸 atk_point");
  });
  test("고칠 문구가 원본에 없으면 조용히 넘어가지 않는다", () => {
    expect(broken((n) => { item(n, "kpa", "su76").d = "다른 글"; })).toThrow("kpa/su76");
  });
  const starting = (start: number) => () => generate(data, { ...scenarios, hoeng: { ...scenarios.hoeng, start } });
  test.each([20, 24, -3, 7.5])("전장의 시작 시각 %s", (start) => expect(starting(start)).toThrow(`hoeng start: 0~21의 3의 배수가 아니다: ${start}`));
  test.each([0, 6, 21])("시작 시각 %s은 통과한다", (start) => expect(starting(start)).not.toThrow());
});
