import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    env: { NEXT_PUBLIC_GAME_API: "fake" },
    setupFiles: "./vitest.setup.ts",
    // 글루는 Node가 직접 싣는다. 그래야 vi.resetModules() 뒤에도 setup이 실은 그 인스턴스를 쓴다.
    server: { deps: { external: [/\/src\/api\/core\/pkg\//] } },
  },
});
