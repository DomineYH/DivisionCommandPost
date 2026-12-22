import { existsSync, globSync, readFileSync } from "node:fs";
import { ESLint } from "eslint";
import { expect, test, vi } from "vitest";

// 부하가 큰 기계에서 ESLint 첫 lintText가 5초를 넘긴다(CI는 통과).
vi.setConfig({ testTimeout: 30_000 });

const eslint = new ESLint();

async function restrictedImports(filePath: string, source: string, rule = "no-restricted-imports") {
  const [result] = await eslint.lintText(`import { x } from "${source}";\nexport { x };\n`, { filePath });
  return result.messages.filter((m) => m.ruleId === rule);
}

const outside = ["app/battle/page.tsx", "src/components/X.tsx"];
const hiddenImports = ["@/api/fake/server", "../../src/api/fake/server", "@/api/fake", "@/api/core", "../../src/api/core", "@/api/core/pkg/rules_wasm"];

test.each(outside.flatMap((file) => hiddenImports.map((source) => [file, source])))(
  "%s may not import %s",
  async (file, source) => {
    expect(await restrictedImports(file, source)).toHaveLength(1);
  },
);

test("src/api/index.ts may import the fake server", async () => {
  expect(await restrictedImports("src/api/index.ts", "./fake/server")).toHaveLength(0);
  expect(await restrictedImports("src/api/index.ts", "@/api/fake/server")).toHaveLength(0);
});

test.each([...outside, "src/api/index.ts"])("%s may import @/api", async (file) => {
  expect(await restrictedImports(file, "@/api")).toHaveLength(0);
});

// 각본 대역은 테스트 전용이다. 운영 경로(방·시드·서버·재생기)는 WasmSim만 만든다 (#24 계획 7장 K2, #49).
const production = ["src/api/fake/rooms.ts", "src/api/fake/seed.ts", "src/api/fake/battle.ts", "src/api/fake/wasmSim.ts", "src/api/index.ts", "src/api/replayPlayer.ts", "src/api/core/data.ts"];
const doubles = ["@/api/fake/scripted", "./scripted", "@/api/fake/script", "./script", "@/api/fake/testkit", "@/api/fake/fromTruth", "./fromTruth", "@/api/fake/fog", "./fog"];
test.each(production.flatMap((file) => doubles.map((source) => [file, source])))("%s may not import %s", async (file, source) => {
  expect(await restrictedImports(file, source)).toHaveLength(1);
});
test.each(["src/api/fake/testkit.ts", "src/api/fake/leaks.test.ts", "src/api/fake/script.ts"])("%s may import the doubles", async (file) => {
  for (const source of doubles) expect(await restrictedImports(file, source), source).toHaveLength(0);
});

// 근거 JSON에는 외부 AI에게 줄 진영 지침문도 들어 있다. 도감만 읽고, 명령을 처리하는 쪽은 읽지 않는다 (#53).
test("only the catalog reads the notes, and nothing that runs reads the guidance", () => {
  const files = globSync(["src/**/*.{ts,tsx}", "app/**/*.{ts,tsx}"]).filter((file) => !/\.test\.tsx?$/.test(file));
  const naming = (word: string) => files.filter((file) => readFileSync(file, "utf8").includes(word));
  expect(naming("catalog-notes")).toEqual(["src/api/core/data.ts"]);
  expect(naming("guidance")).toEqual([]);
});

// M1의 데모와 그 TS 규칙 엔진은 걷어냈다 (#55). 규칙은 crates/core에만 있다.
test.each(["src/engine", "Demo", "scripts/extract-demo-data.mjs", "src/api/fake/engineSim.ts"])("%s is gone", (path) => {
  expect(existsSync(path)).toBe(false);
});
test.each(["src/api/fake/wasmSim.ts", "src/api/fake/leaks.test.ts", "src/components/X.tsx", "e2e/x.spec.ts", "scripts/x.mjs"])("%s may not import a TypeScript engine", async (file) => {
  for (const source of ["@/engine", "@/engine/battle", "../engine", "../../src/engine/data/maps"])
    expect(await restrictedImports(file, source, "@typescript-eslint/no-restricted-imports"), source).toHaveLength(1);
});
