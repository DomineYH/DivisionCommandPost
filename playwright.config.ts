import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.E2E_PORT ?? 3100);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "e2e",
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // 기본은 개발용 자동 로그인(표시 이름 있는 개발 사용자). 로그아웃에서 시작할 스펙은 빈 storageState를 명시한다
  use: {
    baseURL,
    storageState: { cookies: [], origins: [{ origin: baseURL, localStorage: [{ name: "dcp.dev.signIn", value: "1" }] }] },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: `npm run build && npm run start -- -p ${port} -H 127.0.0.1`,
    url: baseURL,
    timeout: 180_000,
    env: { DEV_UI: "1", NEXT_PUBLIC_GAME_API: "fake" },
  },
});
