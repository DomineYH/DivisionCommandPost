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
const fakeImports = ["@/api/fake/server", "../../src/api/fake/server", "@/api/fake"];

test.each(outside.flatMap((file) => fakeImports.map((source) => [file, source])))(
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
