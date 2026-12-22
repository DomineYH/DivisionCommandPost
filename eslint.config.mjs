import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const doubles = ["testkit", "scripted", "script", "fromTruth", "fog"]; // src/api/fake의 테스트 대역

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // 화면은 GameApi(@/api)만 본다. 가짜 서버와 WASM 코어를 직접 import하는 곳은 src/api 안뿐이다 (#23, #49). 해시 스크립트는 engines 검사의 것이다.
    ignores: ["src/api/**", "scripts/wasm-hashes.mjs"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/api/fake", "@/api/fake/**", "**/api/fake", "**/api/fake/**"],
              message: "가짜 서버는 @/api(GameApi)로만 쓴다.",
            },
            {
              group: ["@/api/core", "@/api/core/**", "**/api/core", "**/api/core/**"],
              message: "규칙 코어는 @/api(GameApi)로만 쓴다.",
            },
          ],
        },
      ],
    },
  },
  {
    // 각본 대역은 테스트 전용이다. 운영 경로는 WasmSim만 만든다 (#24 계획 7장 K2, #49).
    files: ["src/api/**"],
    ignores: ["src/api/**/*.test.ts", ...doubles.map((name) => `src/api/fake/${name}.ts`)],
    rules: {
      "no-restricted-imports": ["error", { patterns: [{ group: doubles.map((name) => `**/${name}`), message: "대역은 테스트에서만 쓴다." }] }],
    },
  },
  {
    // M1의 TS 규칙 엔진은 걷어냈다 (#55). 같은 이름의 규칙은 뒤의 블록이 앞의 것을 덮으므로 위의 no-restricted-imports와 다른 규칙을 쓴다.
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        { patterns: [{ group: ["@/engine", "@/engine/**", "**/engine", "**/engine/**"], message: "TS 규칙 엔진은 없다. 규칙은 crates/core다." }] },
      ],
    },
  },
  globalIgnores([".next/**", "next-env.d.ts", "target/**", "src/api/core/pkg/**", "test-results/**", "playwright-report/**"]),
]);
