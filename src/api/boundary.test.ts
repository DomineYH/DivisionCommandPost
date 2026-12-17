import { ESLint } from "eslint";
import { expect, test, vi } from "vitest";

// 부하가 큰 기계에서 ESLint 첫 lintText가 5초를 넘긴다(CI는 통과).
vi.setConfig({ testTimeout: 30_000 });

const eslint = new ESLint();

async function restrictedImports(filePath: string, source: string) {
  const [result] = await eslint.lintText(`import { x } from "${source}";\nexport { x };\n`, { filePath });
  return result.messages.filter((m) => m.ruleId === "no-restricted-imports");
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

// 각본 대역(ScriptedSim과 그 각본)은 테스트 전용이다. 운영 경로(방·시드·서버)는 EngineSim만 만든다 (#24 계획 7장 K2).
const production = ["src/api/fake/rooms.ts", "src/api/fake/seed.ts", "src/api/fake/battle.ts", "src/api/index.ts"];
const scriptedImports = ["@/api/fake/scripted", "./scripted", "@/api/fake/script", "./script"];
test.each(production.flatMap((file) => scriptedImports.map((source) => [file, source])))("%s may not import %s", async (file, source) => {
  expect(await restrictedImports(file, source)).toHaveLength(1);
});
test.each(["src/api/fake/testkit.ts", "src/api/fake/leaks.test.ts", "src/api/fake/script.ts"])("%s may import the scripted double", async (file) => {
  expect(await restrictedImports(file, "@/api/fake/scripted")).toHaveLength(0);
});
