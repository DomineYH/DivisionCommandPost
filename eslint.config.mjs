import { builtinModules } from "node:module";
import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const engineGlobals = ["window", "document", "navigator", "localStorage", "sessionStorage", "Date", "performance", "setTimeout", "setInterval", "requestAnimationFrame", "fetch", "console", "crypto"];
const transcendental = ["pow", "sin", "cos", "tan", "exp", "log", "sqrt", "hypot", "atan", "atan2"];
const doubles = ["testkit", "scripted", "script", "engineSim", "fromTruth"]; // src/api/fake의 테스트 대역
const engineMessage = "규칙 엔진은 자기 폴더의 모듈만 import한다.";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // 화면은 GameApi(@/api)만 본다. 가짜 서버·엔진·WASM 코어를 직접 import하는 곳은 src/api 안뿐이다 (#23, #24, #49). 해시 스크립트는 engines 검사의 것이다.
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
            {
              group: ["@/engine", "@/engine/**", "**/engine", "**/engine/**"],
              message: "규칙 엔진은 @/api(GameApi)로만 쓴다.",
            },
          ],
        },
      ],
    },
  },
  {
    // 각본 대역과 TS 엔진 대역은 테스트 전용이다. 운영 경로는 WasmSim만 만든다 (#24 계획 7장 K2, #49).
    files: ["src/api/**"],
    ignores: ["src/api/**/*.test.ts", ...doubles.map((name) => `src/api/fake/${name}.ts`)],
    rules: {
      "no-restricted-imports": ["error", { patterns: [{ group: doubles.map((name) => `**/${name}`), message: "대역은 테스트에서만 쓴다." }] }],
    },
  },
  {
    // TS 엔진은 테스트와 대역 engineSim.ts만 가져온다 (#49). 실행 경로는 규칙 코어(@/api/core)다. 엔진과 함께 지운다 (#55).
    files: ["src/api/**"],
    ignores: ["src/api/**/*.test.ts", "src/api/fake/engineSim.ts"],
    rules: {
      "import/no-restricted-paths": ["error", { zones: [{ target: "./src/api", from: "./src/engine", message: "TS 엔진은 테스트와 fake/engineSim.ts만 쓴다." }] }],
    },
  },
  {
    // 규칙 엔진: DOM·현재 시각·무작위·앱 코드 없이 상대 경로로만 (#24). 초월함수는 num.ts 한 곳.
    files: ["src/engine/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/*", "@/**", "**/api", "**/api/**", "react", "react/**", "react-dom", "react-dom/**", "next", "next/**", "pixi.js", "node:*"],
              message: engineMessage,
            },
          ],
          paths: builtinModules.map((name) => ({ name, message: engineMessage })),
        },
      ],
      "import/no-restricted-paths": ["error", { zones: [{ target: "./src/engine", from: ".", except: ["./src/engine"], message: engineMessage }] }],
      "no-restricted-globals": ["error", ...engineGlobals],
      "no-restricted-properties": [
        "error",
        { object: "Math", property: "random", message: "난수는 rng.ts의 시드 난수만 쓴다." },
        ...transcendental.map((property) => ({ object: "Math", property, message: "초월함수는 num.ts에만 둔다." })),
      ],
    },
  },
  {
    files: ["src/engine/num.ts"],
    rules: {
      "no-restricted-properties": ["error", { object: "Math", property: "random", message: "난수는 rng.ts의 시드 난수만 쓴다." }],
    },
  },
  {
    // 오라클과 테스트는 node에서 데모 HTML을 읽고 시간을 잰다.
    files: ["src/engine/testkit/**", "src/engine/**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [{ group: ["@/*", "@/**", "**/api", "**/api/**"], message: engineMessage }] },
      ],
      "import/no-restricted-paths": "off",
      "no-restricted-globals": "off",
      "no-restricted-properties": "off",
    },
  },
  globalIgnores([".next/**", "next-env.d.ts", "target/**", "src/api/core/pkg/**", "test-results/**", "playwright-report/**"]),
]);
