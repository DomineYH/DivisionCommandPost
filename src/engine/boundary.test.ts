import { ESLint } from "eslint";
import { beforeAll, expect, test } from "vitest";

const eslint = new ESLint();

// 첫 lint는 설정과 플러그인을 싣느라 기본 시간 제한을 넘는다.
beforeAll(() => eslint.lintText("", { filePath: "src/engine/battle.ts" }), 60_000);

async function messages(filePath: string, code: string, ruleId: string) {
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages.filter((m) => m.ruleId === ruleId);
}
const importOf = (source: string) => `import { x } from "${source}";\nexport { x };\n`;
const restrictedImports = (file: string, source: string) => messages(file, importOf(source), "no-restricted-imports");

const screens = ["app/battle/page.tsx", "src/components/X.tsx", "src/routes.ts"];
const engineImports = ["@/engine", "@/engine/battle", "../../src/engine", "../engine/battle"];

test.each(screens.flatMap((file) => engineImports.map((source) => [file, source])))(
  "%s may not import %s",
  async (file, source) => {
    expect(await restrictedImports(file, source)).toHaveLength(1);
  },
);

test("the fake server may import the engine", async () => {
  expect(await restrictedImports("src/api/fake/server.ts", "@/engine")).toHaveLength(0);
});

test.each(["@/api", "@/api/fake/sim", "../api/fake/sim", "@/messages/ko", "react", "next/link", "pixi.js", "node:fs"])(
  "engine code may not import %s",
  async (source) => {
    expect(await restrictedImports("src/engine/battle.ts", source)).toHaveLength(1);
  },
);

test.each([
  ["src/engine/battle.ts", "fs"],
  ["src/engine/battle.ts", "fs/promises"],
  ["src/engine/battle.ts", "crypto"],
  ["src/engine/battle.ts", "../components/Nav"],
  ["src/engine/battle.ts", "../api/fake/sim"],
  ["src/engine/data/maps.ts", "../../messages/ko"],
])("%s may not import %s (Node 내장, 폴더 밖 상대 경로)", async (file, source) => {
  const found = [...(await restrictedImports(file, source)), ...(await messages(file, importOf(source), "import/no-restricted-paths"))];
  expect(found.length).toBeGreaterThan(0);
});

test("engine code may import its own modules", async () => {
  expect(await restrictedImports("src/engine/battle.ts", "./hex")).toHaveLength(0);
  expect(await restrictedImports("src/engine/data/maps.ts", "../types")).toHaveLength(0);
});

test.each(["src/engine/testkit/demo.ts", "src/engine/parity.test.ts"])("%s may import node modules", async (file) => {
  expect(await restrictedImports(file, "node:vm")).toHaveLength(0);
});

test.each([
  ["Math.random()", "no-restricted-properties"],
  ["Math.pow(2, 3)", "no-restricted-properties"],
  ["Math.cos(1)", "no-restricted-properties"],
  ["Date.now()", "no-restricted-globals"],
  ["performance.now()", "no-restricted-globals"],
  ["window.name", "no-restricted-globals"],
  ["document.title", "no-restricted-globals"],
])("engine code may not use %s", async (expr, rule) => {
  expect(await messages("src/engine/battle.ts", `export const v = ${expr};\n`, rule)).toHaveLength(1);
});

test("only num.ts may use transcendental functions", async () => {
  expect(await messages("src/engine/num.ts", "export const v = Math.pow(2, 3) + Math.cos(1);\n", "no-restricted-properties")).toHaveLength(0);
  expect(await messages("src/engine/num.ts", "export const v = Math.random();\n", "no-restricted-properties")).toHaveLength(1);
});
