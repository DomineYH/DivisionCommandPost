import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // 화면은 GameApi(@/api)만 본다. 가짜 서버를 직접 import하는 곳은 src/api 안뿐이다 (#23).
    ignores: ["src/api/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/api/fake", "@/api/fake/**", "**/api/fake", "**/api/fake/**"],
              message: "가짜 서버는 @/api(GameApi)로만 쓴다.",
            },
          ],
        },
      ],
    },
  },
  globalIgnores([".next/**", "next-env.d.ts", "target/**", "test-results/**", "playwright-report/**"]),
]);
